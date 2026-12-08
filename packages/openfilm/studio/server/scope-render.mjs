// @ts-check
/**
 * 示波器读「画面上实际显示的那一帧」：把 ffmpeg 解出的一帧交给真正的浏览器，按片段的 CSS `filter` 画出来，再把
 * 画出来的像素读回来分析。
 *
 * 为什么是浏览器：M3 的全部调色（primary / wheels / curves / hsl / look / 参数化晕影 / 色键 / LUT）都是 SVG filter
 * part（`filter: url("data:image/svg+xml,…")`），只有浏览器知道怎么画它们。把 CSS 翻译成 ffmpeg 滤镜只认得六个
 * 常用函数，其余一律落空——示波器于是读的是未调色的源帧，前后对比成了空操作。
 *
 * 怎么读：这一帧画进页面里的一块画布（页面底色是黑：片段下面什么都没有时，画面就是黑底，与 pageframes 画页面帧的
 * 口径一致），画布带着同一份 CSS 的滤镜被浏览器合成，然后把这块画布合成出来的像素截下来、读回（浏览器自己的 PNG
 * 编码与解码，无损）。这与播放器画那一帧走的是同一条路（同一个合成器、同一份 CSS、同一种合成），所以示波器读到的
 * 就是画面上那一幅：实测与「同一 filter 画在页面元素上、再截图读回」的像素逐字节相同。
 *
 * （为什么不用画布自己的 `ctx.filter`：那是**另一条光栅器**，与合成器不保证一致。本机实测（256×144 = 147456 字节，
 * 应用自己合成的调色）：画布路径确实套上了滤镜（`ctx.filter` 读回原值），但**完整 8 段**的 M3 调色画出来仍与合成器
 * 差 85 字节（最大通道差 1）；单段 SVG、单段色键 + LUT、纯 CSS 函数则差 0 字节——所以差 1/255 的不是「色键 + LUT」
 * 这一对（`c966b9c` 的提交说明那样写，复现不出来），而是整条链走画布光栅器时的累积舍入。而独立 QA 在另一套调用
 * 方式下测到画布路径**根本没有套用**滤镜——与合成器差 108440/147456 字节、最大通道差 255。两种结果都指向同一件事：
 * 画布路径不能被当成「画面上那一幅」，只有合成器这条路是画面自己的画法。测量见
 * `apps/desktop/.release/artifacts/q-m3-scopes-rework-canvas-vs-compositor.log`。
 *
 * 滤镜是**逐帧清空再赋值**的：浏览器拒绝一个新值时，`style.filter` 会留着上一个值，若不清空就会把上一帧的滤镜
 * 悄悄带进这一帧，还误判为「已套用」（QA 的 I-1）。这里先置 `none`，再赋值，再把浏览器自己的话带回去给服务端判断
 * （服务端拿它与自己要的各部分逐一对：浏览器说 `none`、或说的不是要的那几段，就是没套上，如实报「未读取」）。
 *
 * 一个浏览器、一块页面，一帧一帧地画（播放时调用方每 500 ms 只要一格）；一分钟没有请求就关掉。
 */
import { launch } from '../../src/host.mjs';

const IDLE_MS = 60_000;

/** @type {Promise<import('playwright-core').Browser> | null} */
let browser = null;
/** @type {import('playwright-core').Page | null} */
let page = null;
/** @type {NodeJS.Timeout | null} */
let idle = null;
let queue = Promise.resolve();

/** The browser that draws the scopes' frames could not be started, or went away while a frame was drawn. */
export class ScopeRenderError extends Error {}

/** The browser, started when there is none. One that disconnects is let go; one that could not start is tried again next time. */
function started() {
  if (browser) return browser;
  const starting = launch().then((b) => {
    b.on('disconnected', () => {
      if (browser !== starting) return;
      browser = null;
      page = null;
    });
    return b;
  }, (e) => {
    if (browser === starting) browser = null;
    throw new ScopeRenderError(`the browser that draws the picture is not available: ${e instanceof Error ? e.message : String(e)}`);
  });
  browser = starting;
  return starting;
}

function touch() {
  if (idle) clearTimeout(idle);
  /* the browser goes only when nothing is being drawn: a frame in flight is waited for */
  idle = setTimeout(() => { void queue.then(() => closeScopeRenderer()); }, IDLE_MS);
  idle.unref?.();
}

/**
 * The page the frames are painted in: black, with one canvas at its top left. The canvas is the frame itself, so the
 * filter's region is the frame's own box — the same region the player's element has.
 */
async function opened() {
  if (page) return page;
  const b = await started();
  const made = await b.newPage({ viewport: { width: 72, height: 72 }, deviceScaleFactor: 1 });
  await made.setContent('<!doctype html><meta charset="utf-8"><title>scopes</title>'
    + '<style>html,body{margin:0;padding:0;background:#000}canvas{display:block}</style>'
    + '<canvas id="of-scope" width="1" height="1"></canvas>');
  page = made;
  return made;
}

/**
 * One frame as the browser draws it with `filter`, read back as RGBA (`width` × `height`).
 * `said` is the browser's own words for the filter it will draw: `none` when it refused the value, otherwise the
 * value it took. The caller compares it with what it asked for — a filter it did not take is not applied.
 * @param {Uint8Array} frame RGBA, `width * height * 4` bytes
 * @param {number} width @param {number} height @param {string} filter a CSS `filter` value
 * @returns {Promise<{ pixels: Uint8Array, said: string }>}
 */
export function renderLook(frame, width, height, filter) {
  const run = queue.then(() => draw(frame, width, height, filter));
  queue = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * The page's own work, as plain JS: this function is serialised and run in the browser, so it may not use TypeScript
 * syntax (only JSDoc casts, which are comments).
 * @param {{ frame: string, width: number, height: number, filter: string }} ask
 * @returns {Promise<string>} the browser's own words for the filter
 */
async function paintInPage({ frame: data, width: w, height: h, filter: css }) {
  const bin = atob(data);
  const px = new Uint8ClampedArray(bin.length);
  for (let i = 0; i < bin.length; i += 1) px[i] = bin.charCodeAt(i);
  const element = /** @type {HTMLCanvasElement} */ (document.getElementById('of-scope'));
  element.width = w;
  element.height = h;
  element.style.width = `${w}px`;
  element.style.height = `${h}px`;
  const ctx = element.getContext('2d');
  if (!ctx) throw new Error('no 2d context for the frame');
  ctx.putImageData(new ImageData(px, w, h), 0, 0);
  /* the last frame's filter goes first: a value the browser refuses would otherwise stay in place (and be read as
     this frame's filter) — QA's I-1. What the browser says about a value it took or refused is measured in
     `apps/desktop/.release/artifacts/q-m3-scopes-rework-browser-words.log` */
  element.style.filter = 'none';
  element.style.filter = css;
  /* two frames: the first commits the style and the layout, the second lets the filter finish rasterizing — the
     screenshot must not catch the picture before the browser has composed it (as host.mjs does for a film's frame) */
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined))));
  /* what the browser says it will draw: `none` when it refused the value */
  return element.style.filter;
}

/**
 * The screenshot of the painted canvas, read back as pixels: the browser's own PNG decoder, so nothing is lost on the
 * way. Plain JS (it runs in the browser).
 * @param {{ png: string, width: number, height: number }} ask
 * @returns {Promise<string>} the pixels as base64
 */
async function readBack({ png: data, width: w, height: h }) {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no 2d context for the drawn frame');
  ctx.drawImage(bitmap, 0, 0);
  const read = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(read.buffer, read.byteOffset, read.byteLength);
  let text = '';
  for (let i = 0; i < out.length; i += 0x8000) {
    text += String.fromCharCode.apply(null, /** @type {any} */ (out.subarray(i, i + 0x8000)));
  }
  return btoa(text);
}

/** @param {Uint8Array} frame @param {number} width @param {number} height @param {string} filter */
async function draw(frame, width, height, filter) {
  touch();
  let on;
  try {
    on = await opened();
    /* the frame's own box has to be on the page, so the browser can composite it */
    await on.setViewportSize({ width: width + 8, height: height + 8 });
    /* the browser's own words for the filter: it refused the value when it says `none` (or something else than we
       asked for). The picture is read either way: a refused filter leaves the frame as it was, which is what the
       player shows too — the caller decides what to report */
    const said = await on.evaluate(paintInPage, { frame: Buffer.from(frame).toString('base64'), width, height, filter });
    const shot = await on.locator('#of-scope').screenshot();
    const back = await on.evaluate(readBack, { png: shot.toString('base64'), width, height });
    return { pixels: new Uint8Array(Buffer.from(back, 'base64')), said };
  } catch (e) {
    /* a page that went away is not drawn on again: the next frame opens another */
    if (on && page === on) { page = null; await on.close().catch(() => {}); }
    if (e instanceof ScopeRenderError) throw e;
    throw new ScopeRenderError(`the frame could not be drawn with its look: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Close the browser, and draw no more frames (Studio is stopping). */
export async function closeScopeRenderer() {
  if (idle) { clearTimeout(idle); idle = null; }
  const b = browser;
  browser = null;
  const open = page;
  page = null;
  if (open) await open.close().catch(() => {});
  if (b) await (await b).close().catch(() => {});
}
