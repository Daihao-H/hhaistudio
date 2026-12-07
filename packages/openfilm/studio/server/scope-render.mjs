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
 * （画布自己的 `ctx.filter` 也画得出同一幅画，但那是软件光栅那条路：遇到产生半透明的滤镜（色键）再接一个把 alpha
 * 拉回不透明的矩阵（LUT）时，它与浏览器合成器的结果会有 1/255 的舍入差。走合成这条路就没有这层差。）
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
 * `accepted` is false when the browser refused the value, so nothing was applied and the caller must say so.
 * @param {Uint8Array} frame RGBA, `width * height * 4` bytes
 * @param {number} width @param {number} height @param {string} filter a CSS `filter` value
 * @returns {Promise<{ pixels: Uint8Array, accepted: boolean }>}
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
 * @returns {Promise<boolean>} whether the browser took the filter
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
  element.style.filter = css;
  /* two frames: the first commits the style and the layout, the second lets the filter finish rasterizing — the
     screenshot must not catch the picture before the browser has composed it (as host.mjs does for a film's frame) */
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined))));
  /* a value the browser refuses leaves the element's own `none` in place */
  return element.style.filter !== '' && element.style.filter !== 'none';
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
    const accepted = await on.evaluate(paintInPage, { frame: Buffer.from(frame).toString('base64'), width, height, filter });
    if (!accepted) return { pixels: new Uint8Array(0), accepted: false };
    const shot = await on.locator('#of-scope').screenshot();
    const back = await on.evaluate(readBack, { png: shot.toString('base64'), width, height });
    return { pixels: new Uint8Array(Buffer.from(back, 'base64')), accepted: true };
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
