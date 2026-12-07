// @ts-check
/**
 * 示波器的服务端采样：把一帧画面（视频的某一秒、或一张图片）解码成 RGBA，交给 `src/scopes.mjs` 只读分析，
 * 再把结果按小端打包成 base64 的 JSON 给界面。示波器只读最终画面，绝不改动源文件或渲染结果。
 *
 * 色彩管理：`colorSpace`（rec709 / hlg / pq）与 `inputRange`（full / video）直接交给 `analyzeFrame`，
 * 由它把 HDR 与 limited range 统一换算到 Rec.709 显示参考。
 *
 * 片段的调色（`style` 里的 CSS `filter:`）：**不再翻译成 ffmpeg 滤镜**——那只会六种常用函数，M3 的全部调色
 * （primary / wheels / curves / hsl / look / 参数化晕影 / 色键 / LUT）都是 SVG filter part，一律落空，示波器读到的
 * 于是是未调色的源帧。现在这一帧交给真正的浏览器按同一份 CSS 画出来（`scope-render.mjs`），示波器分析的是浏览器
 * 合成出来的那一幅像素：预览怎么画，示波器就分析同一幅画面。没有 `filter` 的片段不启动浏览器，直接分析解码出的那一帧。
 *
 * 播放时由调用方传 `playing: true`：`downsampleStep` 会降到 ≤256 列并隔行采样；暂停时 ≤512 列逐行，
 * 且结果写进 `.film/cache/scopes/`，同一帧不重复解码。
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { declarations } from '../../src/film-doc.mjs';
import { analyzeFrame } from '../../src/scopes.mjs';
import { writeAtomic } from './atomic.mjs';
import { MediaError } from './derived.mjs';
import { readable } from './files.mjs';
import { TOOL_DIR } from './projects.mjs';
import { renderLook } from './scope-render.mjs';

/** 默认分析宽度：够画 256 列波形，又不让整帧读回拖慢界面。 */
export const SCOPE_WIDTH = 480;
export const SCOPE_MIN_WIDTH = 96;
export const SCOPE_MAX_WIDTH = 640;
export const SCOPE_SPACES = ['rec709', 'hlg', 'pq'];
export const SCOPE_RANGES = ['full', 'video'];

/** 图片没有时间轴：`-ss` 对静帧没有意义，按扩展名跳过。 */
const STILL = /\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$/i;

/**
 * 能改变画面、示波器却读不到的声明：它们不是 `filter`，所以这一帧不带它们。布局声明（position / left / top /
 * width / height …）不在其中：它们决定片段在画面里放在哪里，不改变示波器读的这一帧像素。
 */
const UNREAD = new Set([
  'opacity', 'box-shadow', 'outline', 'outline-offset', 'mix-blend-mode', 'clip-path', 'mask', 'mask-image',
  'backdrop-filter', 'background', 'background-image', 'background-blend-mode',
]);

/** 把定长数组按小端编码成 base64：与机器的字节序无关，界面能直接还原。 @param {Uint8Array | Uint16Array | Uint32Array} array */
export function encodeSamples(array) {
  if (array instanceof Uint32Array) {
    const bytes = Buffer.alloc(array.length * 4);
    for (let i = 0; i < array.length; i += 1) bytes.writeUInt32LE(array[i], i * 4);
    return bytes.toString('base64');
  }
  if (array instanceof Uint16Array) {
    const bytes = Buffer.alloc(array.length * 2);
    for (let i = 0; i < array.length; i += 1) bytes.writeUInt16LE(array[i], i * 2);
    return bytes.toString('base64');
  }
  return Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString('base64');
}

/**
 * `analyzeFrame` 的结果 → 可 JSON 传输的对象（计数数组走 base64）。
 * @param {import('../../src/scopes.mjs').ScopeFrame} analysis
 */
export function packScopes(analysis) {
  return {
    width: analysis.width,
    height: analysis.height,
    step: analysis.step,
    rowStep: analysis.rowStep,
    sampled: analysis.sampled,
    columns: analysis.columns,
    colorSpace: analysis.colorSpace,
    inputRange: analysis.inputRange,
    reference: analysis.reference,
    waveform: { bins: analysis.waveform.bins, columns: analysis.waveform.columns, data: encodeSamples(analysis.waveform.data) },
    rgbParade: {
      bins: analysis.rgbParade.bins,
      columns: analysis.rgbParade.columns,
      r: encodeSamples(analysis.rgbParade.r),
      g: encodeSamples(analysis.rgbParade.g),
      b: encodeSamples(analysis.rgbParade.b),
    },
    vectorscope: { size: analysis.vectorscope.size, data: encodeSamples(analysis.vectorscope.data) },
    histogram: {
      r: encodeSamples(analysis.histogram.r),
      g: encodeSamples(analysis.histogram.g),
      b: encodeSamples(analysis.histogram.b),
      luma: encodeSamples(analysis.histogram.luma),
    },
  };
}

/** `filter` 的声明值 → 它的各个部分（括号与引号里的空白不算分隔）。 @param {string} value */
function filterParts(value) {
  /** @type {string[]} */
  const out = [];
  let depth = 0;
  let quote = '';
  let from = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (/\s/.test(ch) && depth === 0) {
      const part = value.slice(from, i).trim();
      if (part) out.push(part);
      from = i + 1;
    }
  }
  const last = value.slice(from).trim();
  if (last) out.push(last);
  return out;
}

/**
 * 一份 data URL 里带着的 SVG：它是不是一幅 SVG，它有没有那份被引用的滤镜。
 * 浏览器遇到画不出来的滤镜引用时，是**照常画、只是不套滤镜**——所以示波器若照着它读，读到的会是未调色的帧，
 * 却报成调过了。这里先替浏览器看一眼：画不出来的引用如实报成读不到，绝不把未调色的帧当成调过的读数。
 * @param {string} inner the whole url (without the `url(` … `)`)
 * @param {string} id the filter the url names (may be empty)
 * @returns {boolean}
 */
function svgCarries(inner, id) {
  const at = inner.search(/data:image\/svg\+xml/i);
  if (at < 0) return false;
  const comma = inner.indexOf(',', at);
  if (comma < 0) return false;
  const head = inner.slice(at, comma);
  /* the fragment (`#openfilm-fx-color`) is not part of the data: it names the filter inside it */
  let payload = inner.slice(comma + 1).split('#')[0];
  if (/;base64/i.test(head)) {
    try { payload = Buffer.from(payload, 'base64').toString('utf8'); } catch { return false; }
  } else {
    try { payload = decodeURIComponent(payload); } catch { /* a stray % is not a reason to give the SVG up */ }
  }
  if (!/<svg[\s>]/i.test(payload)) return false;
  return !id || payload.includes(id);
}

/**
 * 一个 filter 部分 → 给人看的名字（**绝不带 data URL 原文**）。`readable: false` 是画不出来的滤镜引用
 * （页面里没有的 `url(#lut)`，或一份不是 SVG 的 data URL）：示波器的页面里没有那份滤镜，整条声明都不能画。
 * @param {string} part
 * @returns {{ name: string, readable: boolean }}
 */
function partOf(part) {
  /* `url(` first: it is a function name too, and it is the one that decides whether the page can draw it at all */
  const url = /^url\(\s*([\s\S]*)\s*\)$/i.exec(part);
  if (url) {
    const inner = url[1].trim().replace(/^["']|["']$/g, '');
    const hash = inner.lastIndexOf('#');
    if (!/^data:/i.test(inner)) return { name: `url(${hash >= 0 ? inner.slice(hash) : '…'})`, readable: false };
    let id = hash >= 0 ? inner.slice(hash + 1) : '';
    try { id = decodeURIComponent(id); } catch { /* the id stays as it is written */ }
    const name = id ? `svg filter ${id}` : 'svg filter';
    return { name, readable: svgCarries(inner, id) };
  }
  const fn = /^([a-z-]+)\s*\(/i.exec(part);
  if (fn) return { name: fn[1].toLowerCase(), readable: true };
  return { name: part.slice(0, 40), readable: true };
}

/**
 * 片段 `style` 里示波器要读的东西：`filter` 的声明值（`null`：没有要画的），它各个部分的名字（`applied`），
 * 以及读不到的东西的名字（`skipped`：不是 `filter` 却能改变画面的声明，和画不出来的滤镜引用）。
 * 这里只给名字——界面把它们放进悬停提示，所以绝不返回 data URL 原文。
 * @param {string | null | undefined} style
 * @returns {{ filter: string | null, applied: string[], skipped: string[] }}
 */
export function readLookOf(style) {
  /** @type {{ filter: string | null, applied: string[], skipped: string[] }} */
  const out = { filter: null, applied: [], skipped: [] };
  if (typeof style !== 'string' || !style) return out;
  const decls = declarations(style);
  for (const [prop] of decls) if (prop !== 'filter' && UNREAD.has(prop)) out.skipped.push(prop);
  const filter = decls.filter(([prop]) => prop === 'filter').pop()?.[1] ?? null;
  if (!filter || filter.trim().toLowerCase() === 'none') return out;
  const parts = filterParts(filter).map(partOf);
  /* 一份画不出来的滤镜引用，浏览器是照常画、只是不套滤镜：不读它，也不把未调色的帧报成调过的 */
  const unread = parts.filter((part) => !part.readable);
  if (unread.length) { out.skipped.push(...unread.map((part) => part.name)); return out; }
  out.filter = filter;
  out.applied = parts.map((part) => part.name);
  return out;
}

/** 跑一次 ffmpeg，把 stdout 整个收下（最大 64 MiB）。 @param {string[]} args @returns {Promise<Buffer>} */
function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      const code = /** @type {NodeJS.ErrnoException} */ (error).code;
      if (code === 'ENOENT') {
        return reject(new MediaError('ffmpeg is not installed (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg)', 501));
      }
      const said = stderr.toString().trim().split('\n').pop();
      reject(new MediaError(said || error.message, 422));
    });
  });
}

/** @typedef {{ ms?: number, width?: number, colorSpace?: string, inputRange?: string, playing?: boolean, style?: string | null }} ScopeAsk */
/** @typedef {ReturnType<typeof packScopes> & { applied: string[], skipped: string[], elapsedMs: number, cached?: boolean }} ScopeReport */

/**
 * 一帧的示波器数据。路径不存在 404、ffmpeg 缺失 501、参数或解码失败 422、画不出这一帧的画面 503；暂停时结果缓存。
 * @param {string} root @param {string} rel @param {ScopeAsk} [options]
 * @returns {Promise<ScopeReport>}
 */
export async function scopesOf(root, rel, options = {}) {
  const started = Date.now();
  const abs = readable(root, rel);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new MediaError(`${rel} is not there`, 404);
  if (info.size === 0) throw new MediaError(`${rel} is empty`, 422);

  const colorSpace = options.colorSpace ?? 'rec709';
  const inputRange = options.inputRange ?? 'full';
  if (!SCOPE_SPACES.includes(colorSpace)) throw new MediaError(`colorSpace: ${SCOPE_SPACES.join(' / ')}`, 400);
  if (!SCOPE_RANGES.includes(inputRange)) throw new MediaError(`range: ${SCOPE_RANGES.join(' / ')}`, 400);
  const asked = Number.isFinite(options.width) ? Math.round(/** @type {number} */ (options.width)) : SCOPE_WIDTH;
  const w = Math.max(SCOPE_MIN_WIDTH, Math.min(SCOPE_MAX_WIDTH, asked)) & ~1;
  const ms = Number.isFinite(options.ms) && /** @type {number} */ (options.ms) > 0 ? /** @type {number} */ (options.ms) : 0;
  const playing = options.playing === true;
  const style = typeof options.style === 'string' && options.style ? options.style : null;
  const look = readLookOf(style);

  const key = createHash('sha1')
    .update(`${rel}\0${info.size}\0${Math.round(info.mtimeMs)}\0${ms}\0${w}\0${colorSpace}\0${inputRange}\0${style ?? ''}`)
    .digest('hex')
    .slice(0, 20);
  const cacheFile = join(root, TOOL_DIR, 'cache', 'scopes', `${key}.json`);
  if (!playing) {
    const kept = await readFile(cacheFile, 'utf8').catch(() => null);
    if (kept) {
      try {
        /* 缓存里的读数与它的 applied/skipped 是同一次画出来的结果，一起取回 */
        return { ...JSON.parse(kept), cached: true };
      } catch { /* 坏缓存当没有，重新算 */ }
    }
  }

  /* 帧源不变：同一个文件、同一个毫秒、同一把尺子；调色不再进 ffmpeg，由浏览器画 */
  const seek = ms > 0 && !STILL.test(rel) ? ['-ss', String(ms / 1000)] : [];
  const bytes = await ffmpeg(['-v', 'error', ...seek, '-i', abs, '-frames:v', '1', '-vf', `scale=${w}:-2`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  if (!bytes.length) throw new MediaError(`no frame in ${rel} at ${ms} ms`, 422);
  const height = Math.floor(bytes.length / (w * 4));
  if (height < 1 || height * w * 4 !== bytes.length) {
    throw new MediaError(`ffmpeg returned ${bytes.length} bytes for ${w}px wide (not a whole RGBA frame)`, 422);
  }

  let pixels = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let applied = look.applied;
  let skipped = look.skipped;
  if (look.filter) {
    let drawn;
    try {
      drawn = await renderLook(pixels, w, height, look.filter);
    } catch (e) {
      /* 没有浏览器就画不出这一帧的画面：不拿未调色的帧冒充，如实报错 */
      throw new MediaError(e instanceof Error ? e.message : String(e), 503);
    }
    if (drawn.accepted) pixels = drawn.pixels;
    else { applied = []; skipped = [...skipped, 'filter']; }
  }

  const analysis = analyzeFrame(pixels, { width: w, height, colorSpace: /** @type {'rec709'|'hlg'|'pq'} */ (colorSpace), inputRange: /** @type {'full'|'video'} */ (inputRange), playing });
  /** @type {ScopeReport} */
  const report = { ...packScopes(analysis), applied, skipped, elapsedMs: Date.now() - started };

  if (!playing) {
    const dir = join(root, TOOL_DIR, 'cache', 'scopes');
    await mkdir(dir, { recursive: true }).catch(() => null);
    await writeAtomic(cacheFile, Buffer.from(JSON.stringify(report))).catch(() => null);
  }
  return report;
}
