// @ts-check
// 示波器（波形、RGB 分量、矢量、直方图）：只读取最终合成的 RGBA 画面，绝不修改输入帧。
// 所有统计统一换算到 8 bit 显示参考（Rec.709）后再计数：
//   rec709  输入即显示参考（gamma 编码值），只做 range 展开；
//   hlg     BT.2100 HLG 逆 OETF → 场景线性 → OOTF（γ=1.2，1000 nit）→ 以 203 nit 参考白归一到 SDR；
//   pq      ST.2084 反量化到绝对亮度（cd/m²）→ 以 203 nit 参考白归一到 SDR；
//   最后统一过 Rec.709 OETF 得到显示参考的 8 bit 码值。
// 零依赖、纯函数；播放时按 downsampleStep 降采样（列 ≤256、隔行），暂停时更精细（列 ≤512），
// 每帧不做全分辨率分析。已知简化：HLG/PQ 的 OOTF 按通道施加（而非先算亮度），且高光硬切到参考白，
// 不做 tone mapping——示波器要看的正是剪辑点。

/** 显示参考白的亮度（BT.2408 HDR 参考白），单位 cd/m²；HLG/PQ 以此归一到 SDR 白。 */
export const REFERENCE_WHITE_NITS = 203;
/** 播放时波形最大列数（降采样目标）。 */
export const PLAYING_COLUMNS = 256;
/** 暂停时波形最大列数（更高精度）。 */
export const PAUSED_COLUMNS = 512;
/** 波形/分量/直方图的默认桶数。 */
export const BINS = 256;
/** 矢量示波器默认网格边长。 */
export const VECTOR_SIZE = 128;

/* BT.2100 HLG：逆 OETF 的常数（a, b = 1-4a, c = 0.5-a·ln(4a)），以及系统伽马与参考峰值。 */
const HLG_A = 0.17883277;
const HLG_B = 0.28466892;
const HLG_C = 0.55991073;
const HLG_OOTF = 1.2;
const HLG_PEAK_NITS = 1000;
/* ST.2084 (PQ)：m1 = 2610/16384，m2 = 2523/4096×128，c1 = 3424/4096，c2 = 2413/4096×32，c3 = 2392/4096×32。 */
const PQ_M1 = 2610 / 16384;
const PQ_M2 = (2523 / 4096) * 128;
const PQ_C1 = 3424 / 4096;
const PQ_C2 = (2413 / 4096) * 32;
const PQ_C3 = (2392 / 4096) * 32;
const PQ_PEAK_NITS = 10000;
/* Rec.709 亮度系数（用于亮度波形与 Cb/Cr）。 */
const KR = 0.2126;
const KG = 0.7152;
const KB = 0.0722;
/** Rec.709 色差归一化分母：Cb = (B'-Y')/1.8556，Cr = (R'-Y')/1.5748。 */
const CB_SCALE = 1.8556;
const CR_SCALE = 1.5748;

/** @typedef {'rec709' | 'hlg' | 'pq'} ColorSpace */
/** @typedef {'full' | 'video'} InputRange */
/** @typedef {{ colorSpace?: ColorSpace, inputRange?: InputRange }} DisplayOptions */
/** @typedef {{ bins: number, columns: number, data: Uint16Array }} Waveform */
/** @typedef {{ bins: number, columns: number, r: Uint16Array, g: Uint16Array, b: Uint16Array }} Parade */
/** @typedef {{ size: number, data: Uint32Array }} Vectorscope */
/** @typedef {{ r: Uint32Array, g: Uint32Array, b: Uint32Array, luma: Uint32Array }} Histogram */
/** @typedef {{ width: number, height: number, playing?: boolean, colorSpace?: ColorSpace, inputRange?: InputRange, bins?: number, vectorSize?: number }} AnalyzeOptions */
/**
 * @typedef {object} ScopeFrame
 * @property {number} width 源画面宽度
 * @property {number} height 源画面高度
 * @property {number} step 列采样步长（像素）
 * @property {number} rowStep 行采样步长（像素）
 * @property {number} sampled 实际统计的像素数
 * @property {number} columns 波形列数
 * @property {Waveform} waveform 亮度波形：data[col * bins + bin]
 * @property {Parade} rgbParade R/G/B 分量：data[col * bins + bin]
 * @property {Vectorscope} vectorscope Cb/Cr 密度：data[y * size + x]，x=Cb、y=Cr
 * @property {Histogram} histogram R/G/B/亮度各 256 桶
 * @property {ColorSpace} colorSpace 解读输入时用的色彩空间
 * @property {InputRange} inputRange 解读输入时用的 range
 * @property {'rec709'} reference 统计所依据的显示参考
 */

/** 把值夹到 [0, 1]。 @param {number} v @returns {number} */
const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * BT.2100 HLG 逆 OETF：编码值 E' → 场景线性光（0..1，1 为参考峰值）。
 * @param {number} e 编码值（0..1）
 * @returns {number} 场景线性光（0..1）
 */
export function hlgToScene(e) {
  const v = clamp01(e);
  if (v < 0.5) return (v * v) / 3;
  return (Math.exp((v - HLG_C) / HLG_A) + HLG_B) / 12;
}

/**
 * BT.2100 HLG 的显示亮度：逆 OETF 后施加系统伽马（1000 nit 参考显示 γ=1.2）。
 * @param {number} e HLG 编码值（0..1）
 * @returns {number} 绝对亮度（cd/m²，0..1000）
 */
export function hlgToNits(e) {
  return HLG_PEAK_NITS * Math.pow(hlgToScene(e), HLG_OOTF);
}

/**
 * ST.2084 (PQ) 反量化：编码值 E' → 绝对亮度。
 * @param {number} e PQ 编码值（0..1）
 * @returns {number} 绝对亮度（cd/m²，0..10000）
 */
export function pqToNits(e) {
  const p = Math.pow(clamp01(e), 1 / PQ_M2);
  const numerator = Math.max(p - PQ_C1, 0);
  const denominator = PQ_C2 - PQ_C3 * p;
  return denominator <= 0 ? PQ_PEAK_NITS : PQ_PEAK_NITS * Math.pow(numerator / denominator, 1 / PQ_M1);
}

/**
 * Rec.709 OETF：线性光 → 编码值（显示参考）。
 * @param {number} linear 线性光（0..1）
 * @returns {number} 编码值（0..1）
 */
export function linearToRec709(linear) {
  const l = clamp01(linear);
  return l < 0.018 ? 4.5 * l : 1.099 * Math.pow(l, 0.45) - 0.099;
}

/**
 * 某个色彩空间 / range 下，8 bit 输入码值 → 显示参考（Rec.709）8 bit 码值的查找表。
 * 分析整帧时只建一次表，逐像素只做一次查表，避免大中间数组与逐像素浮点运算。
 * @param {DisplayOptions} [options]
 * @returns {Uint8Array} 长度 256 的查找表
 */
export function displayLut(options = {}) {
  const colorSpace = options.colorSpace ?? 'rec709';
  const inputRange = options.inputRange ?? 'full';
  if (colorSpace !== 'rec709' && colorSpace !== 'hlg' && colorSpace !== 'pq') throw new TypeError(`displayLut: 未知色彩空间 ${colorSpace}`);
  if (inputRange !== 'full' && inputRange !== 'video') throw new TypeError(`displayLut: 未知 range ${inputRange}`);
  const lut = new Uint8Array(256);
  for (let code = 0; code < 256; code += 1) {
    // full：0..255 即 0..1；video（limited）：16..235 展开到 0..1（HDR 的 8 bit narrow range 同样如此）
    const encoded = inputRange === 'video' ? clamp01((code - 16) / 219) : code / 255;
    const display = colorSpace === 'hlg'
      ? linearToRec709(hlgToNits(encoded) / REFERENCE_WHITE_NITS)
      : colorSpace === 'pq'
        ? linearToRec709(pqToNits(encoded) / REFERENCE_WHITE_NITS)
        : encoded;
    lut[code] = Math.round(clamp01(display) * 255);
  }
  return lut;
}

/**
 * 0..1 编码值 RGB 的 Cb/Cr 与相位。相位从 +Cb 轴（蓝向）起算、向 +Cr 轴（红向）为正，单位度。
 * @param {number} r @param {number} g @param {number} b
 * @returns {{ cb: number, cr: number, phase: number }}
 */
function phaseOf(r, g, b) {
  const y = KR * r + KG * g + KB * b;
  const cb = (b - y) / CB_SCALE;
  const cr = (r - y) / CR_SCALE;
  return { cb, cr, phase: ((Math.atan2(cr, cb) * 180) / Math.PI + 360) % 360 };
}

/**
 * 显示参考（Rec.709）8 bit RGB 的 Cb/Cr 与相位，供 UI 画十字/游标与测试比对。
 * Cb/Cr 在 [-0.5, 0.5]，相位 0..360 度（从 +Cb 轴起算，向 +Cr 轴为正）。
 * @param {number} r @param {number} g @param {number} b 0..255
 * @returns {{ cb: number, cr: number, phase: number }}
 */
export function vectorPoint(r, g, b) {
  return phaseOf(r / 255, g / 255, b / 255);
}

/**
 * 75% 彩条的目标色在 Cb/Cr 平面上的参考值（含相位）。向量示波器的十字/刻度以此为准。
 * @param {string} name @param {number} r @param {number} g @param {number} b
 */
const target = (name, r, g, b) => Object.freeze({ name, ...phaseOf(r, g, b) });

/** 常用目标色（75% 彩条，gamma 编码值）的 Cb/Cr 与相位参考。 */
export const VECTOR_TARGETS = Object.freeze([
  target('red', 0.75, 0, 0),
  target('yellow', 0.75, 0.75, 0),
  target('green', 0, 0.75, 0),
  target('cyan', 0, 0.75, 0.75),
  target('blue', 0, 0, 0.75),
  target('magenta', 0.75, 0, 0.75),
]);

/** 肤色线参考相位（约 123°，向量示波器上用来看肤色是否偏黄/偏红）。 */
export const SKIN_TONE_PHASE = phaseOf(0.75, 0.55, 0.45).phase;

/**
 * 一帧该怎样降采样：播放时目标列数 ≤256 并隔行采样，暂停时 ≤512 且逐行。
 * 纯函数，供 UI 与测试直接使用。
 * @param {number} width @param {number} height @param {boolean} playing
 * @returns {{ step: number, rowStep: number, columns: number, rows: number }}
 */
export function downsampleStep(width, height, playing) {
  if (!(width > 0) || !(height > 0)) return { step: 1, rowStep: 1, columns: 0, rows: 0 };
  const target = playing ? PLAYING_COLUMNS : PAUSED_COLUMNS;
  const step = Math.max(1, Math.ceil(width / target));
  // 播放时按行再隔开采样；暂停时逐行，避免漏掉细线
  const rowStep = playing ? Math.max(2, step) : 1;
  return { step, rowStep, columns: Math.ceil(width / step), rows: Math.ceil(height / rowStep) };
}

/**
 * 取整并夹到 [lo, hi]。
 * @param {number | undefined} v @param {number} lo @param {number} hi @param {number} fallback
 * @returns {number}
 */
function intIn(v, lo, hi, fallback) {
  return typeof v === 'number' && Number.isInteger(v) ? Math.min(Math.max(v, lo), hi) : fallback;
}

/**
 * 分析一帧 RGBA 画面（只读，不改动 frame）：先经显示参考查找表换算，再分桶计数。
 * 逐像素只写桶计数与直方图，不分配与像素数同规模的中间数组。
 * @param {Uint8Array | Uint8ClampedArray} frame RGBA 字节，长度 ≥ width*height*4
 * @param {AnalyzeOptions} options width/height 必填
 * @returns {ScopeFrame}
 */
export function analyzeFrame(frame, options) {
  const width = options?.width;
  const height = options?.height;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new TypeError('analyzeFrame: width 与 height 必须是正整数');
  }
  if (!frame || frame.length < width * height * 4) {
    throw new TypeError(`analyzeFrame: 帧数据不足（需要 ${width * height * 4} 字节）`);
  }
  const colorSpace = options.colorSpace ?? 'rec709';
  const inputRange = options.inputRange ?? 'full';
  if (colorSpace !== 'rec709' && colorSpace !== 'hlg' && colorSpace !== 'pq') throw new TypeError(`analyzeFrame: 未知色彩空间 ${colorSpace}`);
  if (inputRange !== 'full' && inputRange !== 'video') throw new TypeError(`analyzeFrame: 未知 range ${inputRange}`);
  const playing = options.playing === true;
  const bins = intIn(options.bins, 16, 1024, BINS);
  const vecN = intIn(options.vectorSize, 16, 512, VECTOR_SIZE);
  const { step, rowStep, columns } = downsampleStep(width, height, playing);
  const lut = displayLut({ colorSpace, inputRange });

  const waveform = new Uint16Array(columns * bins);
  const paradeR = new Uint16Array(columns * bins);
  const paradeG = new Uint16Array(columns * bins);
  const paradeB = new Uint16Array(columns * bins);
  const vector = new Uint32Array(vecN * vecN);
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const histLuma = new Uint32Array(256);

  // 码值 → 桶号（256 桶时退化为一对一）；一次建表，逐像素只查表
  const binOf = new Int32Array(256);
  for (let v = 0; v < 256; v += 1) binOf[v] = Math.min(bins - 1, (v * bins) >> 8);

  // Cb/Cr 差值（-255..255）→ 矢量网格坐标；网格里 x=Cb、y=Cr，中心为中性灰
  const half = vecN / 2;
  const kCb = vecN / (255 * CB_SCALE);
  const kCr = vecN / (255 * CR_SCALE);
  const cbIndex = new Int32Array(511);
  const crIndex = new Int32Array(511);
  for (let d = -255; d <= 255; d += 1) {
    const ix = Math.round(half + d * kCb);
    const iy = Math.round(half + d * kCr);
    cbIndex[d + 255] = ix < 0 ? 0 : ix > vecN - 1 ? vecN - 1 : ix;
    crIndex[d + 255] = iy < 0 ? 0 : iy > vecN - 1 ? vecN - 1 : iy;
  }

  let sampled = 0;
  for (let y = 0; y < height; y += rowStep) {
    let i = y * width * 4;
    let col = 0;
    for (let x = 0; x < width; x += step) {
      const r = lut[frame[i]];
      const g = lut[frame[i + 1]];
      const b = lut[frame[i + 2]];
      // Rec.709 亮度，整数系数（0.2126/0.7152/0.0722 × 256 = 54/183/19）
      const luma = (54 * r + 183 * g + 19 * b) >> 8;
      const base = col * bins;
      waveform[base + binOf[luma]] += 1;
      paradeR[base + binOf[r]] += 1;
      paradeG[base + binOf[g]] += 1;
      paradeB[base + binOf[b]] += 1;
      histR[r] += 1;
      histG[g] += 1;
      histB[b] += 1;
      histLuma[luma] += 1;
      const ix = cbIndex[b - luma + 255];
      const iy = crIndex[r - luma + 255];
      vector[iy * vecN + ix] += 1;
      sampled += 1;
      i += step * 4;
      col += 1;
    }
  }

  return {
    width,
    height,
    step,
    rowStep,
    sampled,
    columns,
    waveform: { bins, columns, data: waveform },
    rgbParade: { bins, columns, r: paradeR, g: paradeG, b: paradeB },
    vectorscope: { size: vecN, data: vector },
    histogram: { r: histR, g: histG, b: histB, luma: histLuma },
    colorSpace,
    inputRange,
    reference: 'rec709',
  };
}
