// @ts-check
/**
 * 示波器的服务端采样：把一帧画面（视频的某一秒、或一张图片）解码成 RGBA，交给 `src/scopes.mjs` 只读分析，
 * 再把结果按小端打包成 base64 的 JSON 给界面。示波器只读最终画面，绝不改动源文件或渲染结果。
 *
 * 色彩管理：`colorSpace`（rec709 / hlg / pq）与 `inputRange`（full / video）直接交给 `analyzeFrame`，
 * 由它把 HDR 与 limited range 统一换算到 Rec.709 显示参考。片段的调色（`style` 里的 CSS `filter:`）翻译成
 * 等价的 ffmpeg 滤镜，在解码这一帧时施加——预览怎么画，示波器就分析同一幅画面。
 *
 * 播放时由调用方传 `playing: true`：`downsampleStep` 会降到 ≤256 列并隔行采样；暂停时 ≤512 列逐行，
 * 且结果写进 `.film/cache/scopes/`，同一帧不重复解码。
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { analyzeFrame } from '../../src/scopes.mjs';
import { writeAtomic } from './atomic.mjs';
import { MediaError } from './derived.mjs';
import { readable } from './files.mjs';
import { TOOL_DIR } from './projects.mjs';

/** 默认分析宽度：够画 256 列波形，又不让整帧读回拖慢界面。 */
export const SCOPE_WIDTH = 480;
export const SCOPE_MIN_WIDTH = 96;
export const SCOPE_MAX_WIDTH = 640;
export const SCOPE_SPACES = ['rec709', 'hlg', 'pq'];
export const SCOPE_RANGES = ['full', 'video'];

/** 图片没有时间轴：`-ss` 对静帧没有意义，按扩展名跳过。 */
const STILL = /\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$/i;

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

/** 数字写成 ffmpeg 能读、又不拖一长串小数的样子。 @param {number} value */
const fmt = (value) => String(Number(value.toFixed(4)));

/**
 * 片段 `style` 里的 CSS `filter:` → ffmpeg 滤镜。只翻译能精确对应的常用子集：
 * grayscale / saturate / brightness / contrast / hue-rotate / sepia；其余原样放进 `skipped`，不猜。
 * @param {string | null | undefined} style
 * @returns {{ filters: string[], skipped: string[] }}
 */
export function cssFilterToFfmpeg(style) {
  /** @type {string[]} */
  const filters = [];
  /** @type {string[]} */
  const skipped = [];
  if (typeof style !== 'string' || !style) return { filters, skipped };
  const found = /(?:^|;)\s*filter\s*:\s*([^;]+)/i.exec(`;${style}`);
  if (!found) return { filters, skipped };

  const amount = (/** @type {string | undefined} */ raw, /** @type {number} */ fallback) => {
    if (raw === undefined || raw === '') return fallback;
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) ? value : fallback;
  };

  for (const match of found[1].matchAll(/([a-z-]+)\(([^)]*)\)/gi)) {
    const name = match[1].toLowerCase();
    const arg = match[2].trim();
    const raw = match[0];
    if (name === 'grayscale') {
      const a = Math.min(1, Math.max(0, amount(arg, 1)));
      filters.push(`hue=s=${fmt(1 - a)}`);
    } else if (name === 'saturate') {
      const a = Math.min(10, Math.max(0, amount(arg, 1)));
      filters.push(`hue=s=${fmt(a)}`);
    } else if (name === 'brightness') {
      /* CSS brightness(1) 是原样；ffmpeg eq=brightness 是 -1…1 的加法偏移 */
      const a = Math.min(10, Math.max(0, amount(arg, 1)));
      filters.push(`eq=brightness=${fmt(Math.min(1, Math.max(-1, a - 1)))}`);
    } else if (name === 'contrast') {
      const a = Math.min(10, Math.max(0, amount(arg, 1)));
      filters.push(`eq=contrast=${fmt(a)}`);
    } else if (name === 'hue-rotate') {
      filters.push(`hue=h=${fmt(amount(arg, 0))}`);
    } else if (name === 'sepia') {
      const a = Math.min(1, Math.max(0, amount(arg, 1)));
      /* 标准 sepia 矩阵与单位矩阵按 a 混合 */
      const mix = (/** @type {number} */ target) => (1 - a) + a * target;
      const m = [
        [mix(0.393), mix(0.769), mix(0.189)],
        [mix(0.349), mix(0.686), mix(0.168)],
        [mix(0.272), mix(0.534), mix(0.131)],
      ];
      filters.push(`colorchannelmixer=rr=${fmt(m[0][0])}:rg=${fmt(m[0][1])}:rb=${fmt(m[0][2])}`
        + `:gr=${fmt(m[1][0])}:gg=${fmt(m[1][1])}:gb=${fmt(m[1][2])}`
        + `:br=${fmt(m[2][0])}:bg=${fmt(m[2][1])}:bb=${fmt(m[2][2])}`);
    } else {
      skipped.push(raw);
    }
  }
  return { filters, skipped };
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
 * 一帧的示波器数据。路径不存在 404、ffmpeg 缺失 501、参数或解码失败 422；暂停时结果缓存。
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
  const { filters, skipped } = cssFilterToFfmpeg(style);

  const key = createHash('sha1')
    .update(`${rel}\0${info.size}\0${Math.round(info.mtimeMs)}\0${ms}\0${w}\0${colorSpace}\0${inputRange}\0${style ?? ''}`)
    .digest('hex')
    .slice(0, 20);
  const cacheFile = join(root, TOOL_DIR, 'cache', 'scopes', `${key}.json`);
  if (!playing) {
    const kept = await readFile(cacheFile, 'utf8').catch(() => null);
    if (kept) {
      try {
        return { ...JSON.parse(kept), applied: filters, skipped, cached: true };
      } catch { /* 坏缓存当没有，重新算 */ }
    }
  }

  const vf = [`scale=${w}:-2`, ...filters].join(',');
  const seek = ms > 0 && !STILL.test(rel) ? ['-ss', String(ms / 1000)] : [];
  const bytes = await ffmpeg(['-v', 'error', ...seek, '-i', abs, '-frames:v', '1', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  if (!bytes.length) throw new MediaError(`no frame in ${rel} at ${ms} ms`, 422);
  const height = Math.floor(bytes.length / (w * 4));
  if (height < 1 || height * w * 4 !== bytes.length) {
    throw new MediaError(`ffmpeg returned ${bytes.length} bytes for ${w}px wide (not a whole RGBA frame)`, 422);
  }

  const analysis = analyzeFrame(bytes, { width: w, height, colorSpace: /** @type {'rec709'|'hlg'|'pq'} */ (colorSpace), inputRange: /** @type {'full'|'video'} */ (inputRange), playing });
  /** @type {ScopeReport} */
  const report = { ...packScopes(analysis), applied: filters, skipped, elapsedMs: Date.now() - started };

  if (!playing) {
    const dir = join(root, TOOL_DIR, 'cache', 'scopes');
    await mkdir(dir, { recursive: true }).catch(() => null);
    await writeAtomic(cacheFile, Buffer.from(JSON.stringify(report))).catch(() => null);
  }
  return report;
}
