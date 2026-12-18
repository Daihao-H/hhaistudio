// @ts-check

/** 片段的通道处理（E-09）：与不加混音链的路径（shared.mjs）同源，见 audio-channel.mjs。 */
import { channelStagesOf } from './audio-channel.mjs';
import { SPEED_MAX, SPEED_MIN, clipSpan } from './film-doc.mjs';
import { audioFxFilters, normalizeCompressor, normalizeEq, normalizeGate, normalizeLimiter } from './audio-fx.mjs';
import { audioSectionGraph, fadeFilter, panStageOf, tempoCurveGraph, volumeStageOf } from './shared.mjs';
import { timeRemapAudioSegments } from './time-remap.mjs';

/**
 * HHAiStudio 的完整音频混音链：轨道（track）→ 总线（bus）→ 主输出（master）。
 *
 * 这里只生成数据模型与 ffmpeg 的参数、字符串，不启动 ffmpeg、不写文件：调用方（导出、渲染、预听）把
 * `buildMixGraph()` 的 `args` 交给 ffmpeg，把 `stemPlan()` 的分组当作多轨导出的计划。混音链本身是可 JSON
 * 往返的普通对象（数字/字符串/布尔/数组），因此能直接进项目文件、撤销历史和 IPC，不需要额外的序列化层。
 *
 * 与现有模块的关系：
 *  - `src/shared.mjs` 负责把 film 的声音 clip 变成一次 amix（`mixGraph`）；本模块在它之上加通道条、总线和
 *    自动化，不改动它。
 *  - `src/loudness.mjs` 负责整片的 LUFS 目标与 true-peak 限制；本模块的 master 只做链路内的电平与动态，
 *    导出时仍由 `toLoudness()` 在编码前施加最终整体增益（见 `MASTER_LOUDNESS_NOTE`）。
 *  - `src/stem-separation.mjs` 分离出四轨素材；本模块的 `stemPlan()` 决定这些素材在导出时如何分组、送到哪
 *    个输出标签，不负责写文件。
 *
 * 参数范围都做了规范化（`normalizeChain`）：非法值回落到默认值并给出 `{ path, text }` 问题，而不是抛异常，
 * 这样读一个旧项目或手改过的 JSON 时，界面可以逐条提示，混音仍能打开。
 */

/** 混音内部统一采样率（与 loudness.mjs 的 RATE 一致）。 */
export const MIX_RATE = 48000;

/**
 * master 末尾为什么没有 LUFS 增益：混音图只负责轨道/总线/master 内部的电平与动态；整片的响度归一（EBU R128）
 * 由 `loudness.mjs` 的 `toLoudness()` 在编码前做——它测量整片、施加整体增益，再用 4× 过采样的 alimiter 压住
 * true peak。若在 master 里再加一次 LUFS 增益，导出会响两遍，并让 true-peak 余量失效。
 */
export const MASTER_LOUDNESS_NOTE =
  'master 输出不做 LUFS 归一：导出时由 loudness.mjs 的 toLoudness() 统一施加整体增益与 true-peak 限制，混音图末尾不要再加响度增益。';

/** @typedef {{ path: string, text: string }} Problem */
/** @typedef {import('./audio-fx.mjs').EqBand} EqBand */
/** @typedef {import('./audio-fx.mjs').Compressor} Compressor */
/** @typedef {import('./audio-fx.mjs').Gate} Gate */
/** @typedef {import('./audio-fx.mjs').Limiter} Limiter */
/** @typedef {{ busId: string, levelDb: number, preFader: boolean }} Send */
/** @typedef {{ atMs: number, value: number }} AutomationPoint */
/**
 * 一条通道条（轨道、总线、master 共用）：推子、声像、静音/独奏、EQ、压缩、噪声门、限制器、发送与自动化。
 * @typedef {{
 *   id: string, gainDb: number, pan: number, mute: boolean, solo: boolean,
 *   eq: EqBand[], compressor: Compressor | null, gate: Gate | null, limiter: Limiter | null,
 *   sends: Send[], gainAutomation: AutomationPoint[], panAutomation: AutomationPoint[],
 * }} Channel
 */
/** @typedef {Channel} Track */
/** @typedef {Channel} Bus */
/** @typedef {{ tracks: Track[], buses: Bus[], master: Channel, duration: number | null }} MixChain */
/**
 * 一个进入混音的音源。`trackId` 决定它进哪条轨道；同一轨道可以有多条 input（会被 amix 成一条轨道源）。
 * `at`/`from`/`to` 单位是秒；`channels: 1` 时按单声道复制到左右（与 shared.mjs 的处理一致）。
 * `speed` 是片段的播放速率（保持音高），`fade` 是裁剪后按影片秒计的淡入/淡出（`skip` 为被 `from` 切掉的开头秒数），
 * 两者都由 `shared.mjs` 的 `audioClips()` 算好，这里只负责还原成滤镜。
 * `channelVolume` / `panner` 是片段的通道处理（E-09），与 `shared.mjs` 走同一条纯函数（`audio-channel.mjs`），
 * 因此走混音链与不走混音链导出同一工程时听感一致。
 * @typedef {{
 *   trackId: string, file: string, at?: number, from?: number, to?: number, volume?: number, channels?: number,
 *   volumeCurve?: { at: number, gainDb: number }[],
 *   panCurve?: { at: number, value: number, interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[],
 *   speed?: number, speedCurve?: { at: number, speed: number }[], speedCurveOffset?: number,
 *   timeRemap?: import('./time-remap.mjs').ClipTimeRemap, timeRemapOffset?: number, timeRemapLength?: number,
 *   fade?: { in: number, out: number, length: number, skip: number },
 *   audioFx?: import('./audio-fx.mjs').AudioFx[],
 *   channelVolume?: { left?: number, right?: number }, panner?: { balance?: number, mode?: 'balance' | 'pan' },
 * }} MixInput
 */
/** @typedef {{ id: string, kind: 'track' | 'bus', name: string, label: string, trackIds: string[] }} StemGroup */

/** 分贝 → 线性增益。-Infinity 得到 0。 @param {number} db @returns {number} */
export const dbToGain = (db) => 10 ** (db / 20);

/** 线性增益 → 分贝。0（或负数）得到 -Infinity。 @param {number} gain @returns {number} */
export const gainToDb = (gain) => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);

/**
 * 等功率声像：pan = -1 全左、0 居中、1 全右，左右增益的平方和恒为 1。
 * @param {number} pan @returns {[number, number]}
 */
export function panGains(pan) {
  const value = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
  const angle = ((value + 1) * Math.PI) / 4;
  return [Math.cos(angle), Math.sin(angle)];
}

/**
 * 自动化点在 `atMs` 的线性插值；第一个点之前保持首值，最后一个点之后保持末值，没有点时为 0。
 * 点不要求预先排序（内部会按时间排序），同一时刻以最后出现的为准。
 * @param {ReadonlyArray<AutomationPoint>} points @param {number} atMs @returns {number}
 */
export function valueAt(points, atMs) {
  if (!Array.isArray(points) || !points.length) return 0;
  const sorted = points
    .filter((point) => Number.isFinite(point?.atMs) && Number.isFinite(point?.value))
    .slice()
    .sort((a, b) => a.atMs - b.atMs);
  if (!sorted.length) return 0;
  if (!Number.isFinite(atMs)) return sorted[sorted.length - 1].value;
  if (atMs <= sorted[0].atMs) return sorted[0].value;
  for (let i = 1; i < sorted.length; i++) {
    const right = sorted[i];
    if (atMs > right.atMs) continue;
    const left = sorted[i - 1];
    const span = right.atMs - left.atMs;
    if (span <= 0) return right.value;
    return left.value + ((right.value - left.value) * (atMs - left.atMs)) / span;
  }
  return sorted[sorted.length - 1].value;
}

/** 一个数字写成 ffmpeg 能读、又不会拖一长串小数的样子。 @param {number} value */
const fmt = (value) => String(Number(value.toFixed(4)) || 0);

/**
 * 变速的 atempo 链（保持音高）：每一级只接受 0.5–2 倍，超出就拆成多级。
 * 与 `shared.mjs` 的 `tempo()` 一致，声音才和不用混音链时导出得一样。
 * @param {number} speed @returns {string}
 */
function tempoChain(speed) {
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('atempo needs a positive finite speed.');
  /** @type {string[]} */
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${s}`);
  return out.join(',');
}

/**
 * 淡入淡出写成逐样本增益表达式：`t` 从裁剪后的流 0 起算，`skip` 是被切掉的开头秒数，
 * `length` 是片段在影片上的秒数（已按 speed 折算）。唯一实现是 `shared.mjs` 的 `fadeFilter()`，
 * 走混音链与不走混音链导出听到的是同一条表达式。
 */

/** @param {unknown} value @returns {value is Record<string, any>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 问题文本里把收到的值写清楚。 @param {unknown} value */
function shown(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (Array.isArray(value)) return '数组';
  if (typeof value === 'object') return '对象';
  return String(value);
}

/**
 * 可选数字：缺省用默认值；给了但不是有限数字、或超出范围，记一条问题并回落。
 * @param {any} value @param {string} path @param {number} fallback @param {number} min @param {number} max
 * @param {Problem[]} problems @returns {number}
 */
function readNumber(value, path, fallback, min, max, problems) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    problems.push({ path, text: `必须是有限数字（收到 ${shown(value)}）` });
    return fallback;
  }
  if (value < min || value > max) {
    problems.push({ path, text: `必须在 ${min} 到 ${max} 之间（收到 ${value}）` });
    return fallback;
  }
  return value;
}

/**
 * 必填数字：缺省、非法或越界都记问题并返回 null（调用方据此丢弃这一项）。
 * @param {any} value @param {string} path @param {number} min @param {number} max
 * @param {Problem[]} problems @returns {number | null}
 */
function readRequiredNumber(value, path, min, max, problems) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    problems.push({ path, text: `必须是有限数字（收到 ${shown(value)}）` });
    return null;
  }
  if (value < min || value > max) {
    problems.push({ path, text: `必须在 ${min} 到 ${max} 之间（收到 ${value}）` });
    return null;
  }
  return value;
}

/**
 * 可选布尔：缺省用默认值；给了非布尔值记问题并回落。
 * @param {any} value @param {string} path @param {boolean} fallback @param {Problem[]} problems @returns {boolean}
 */
function readBoolean(value, path, fallback, problems) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') {
    problems.push({ path, text: `必须是 true 或 false（收到 ${shown(value)}）` });
    return fallback;
  }
  return value;
}

/** @param {import('./audio-fx.mjs').AudioFxProblem} problem @returns {Problem} */
function localizedAudioProblem(problem) {
  const text = problem.text
    .replace('must be a finite number (received ', '必须是有限数字（收到 ')
    .replace('must be from ', '必须在 ')
    .replace(' to ', ' 到 ')
    .replace('(received ', '（收到 ')
    .replace('must be an array of EQ bands', '必须是 EQ 频段数组')
    .replace('must be an EQ band object', '必须是 EQ 频段对象')
    .replace('must be one of ', '必须是 ')
    .replaceAll(', ', ' / ')
    .replace('must be a compressor object', '必须是压缩器对象')
    .replace('must be a gate object', '必须是噪声门对象')
    .replace('must be a limiter object', '必须是限制器对象')
    .replace('takes at most 6 EQ bands', '最多 6 个 EQ 频段');
  return { path: problem.path, text: text.replace(/\)$/, '）') };
}

/**
 * @template T
 * @param {unknown} value @param {string} path @param {Problem[]} problems
 * @param {(value: unknown, path: string, problems: import('./audio-fx.mjs').AudioFxProblem[]) => T} read
 * @returns {T}
 */
function readAudioPart(value, path, problems, read) {
  /** @type {import('./audio-fx.mjs').AudioFxProblem[]} */
  const found = [];
  const result = read(value, path, found);
  problems.push(...found.map(localizedAudioProblem));
  return result;
}

/** @param {unknown} value @param {string} path @param {Problem[]} problems */
const readEq = (value, path, problems) => readAudioPart(value, path, problems,
  (raw, at, found) => normalizeEq(raw, at, found, Infinity));
/** @param {unknown} value @param {string} path @param {Problem[]} problems */
const readCompressor = (value, path, problems) => readAudioPart(value, path, problems, normalizeCompressor);
/** @param {unknown} value @param {string} path @param {Problem[]} problems */
const readGate = (value, path, problems) => readAudioPart(value, path, problems, normalizeGate);
/** @param {unknown} value @param {string} path @param {Problem[]} problems */
const readLimiter = (value, path, problems) => readAudioPart(value, path, problems, normalizeLimiter);

/**
 * 发送：目标总线必须存在；同一轨道对同一总线只保留第一条（发送/返回只加一次）。电平 -96…24 dB。
 * @param {any} value @param {string} path @param {Set<string>} busIds @param {Problem[]} problems @returns {Send[]}
 */
function readSends(value, path, busIds, problems) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push({ path, text: '必须是发送数组' });
    return [];
  }
  /** @type {Send[]} */
  const sends = [];
  const seen = new Set();
  value.forEach((raw, i) => {
    const at = `${path}[${i}]`;
    if (!isRecord(raw)) {
      problems.push({ path: at, text: '必须是发送对象' });
      return;
    }
    if (typeof raw.busId !== 'string' || !raw.busId) {
      problems.push({ path: `${at}.busId`, text: '必须是非空字符串' });
      return;
    }
    if (!busIds.has(raw.busId)) {
      problems.push({ path: `${at}.busId`, text: `没有「${raw.busId}」这条总线` });
      return;
    }
    /* 一条轨道到一条总线只加一次：重复的发送不会把电平叠加两遍 */
    if (seen.has(raw.busId)) return;
    seen.add(raw.busId);
    sends.push({
      busId: raw.busId,
      levelDb: readNumber(raw.levelDb, `${at}.levelDb`, 0, -96, 24, problems),
      preFader: readBoolean(raw.preFader, `${at}.preFader`, false, problems),
    });
  });
  return sends;
}

/**
 * 自动化点：时间非负，值在给定范围内。按时间排序，同一时刻保留最后一个。
 * @param {any} value @param {string} path @param {number} min @param {number} max
 * @param {Problem[]} problems @returns {AutomationPoint[]}
 */
function readAutomation(value, path, min, max, problems) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push({ path, text: '必须是自动化点数组（[{ atMs, value }]）' });
    return [];
  }
  /** @type {AutomationPoint[]} */
  const points = [];
  value.forEach((raw, i) => {
    const at = `${path}[${i}]`;
    if (!isRecord(raw)) {
      problems.push({ path: at, text: '必须是 { atMs, value } 对象' });
      return;
    }
    const atMs = readRequiredNumber(raw.atMs, `${at}.atMs`, 0, Number.MAX_SAFE_INTEGER, problems);
    const pointValue = readRequiredNumber(raw.value, `${at}.value`, min, max, problems);
    if (atMs == null || pointValue == null) return;
    points.push({ atMs, value: pointValue });
  });
  points.sort((a, b) => a.atMs - b.atMs);
  /** @type {AutomationPoint[]} */
  const merged = [];
  for (const point of points) {
    if (merged.length && merged[merged.length - 1].atMs === point.atMs) merged[merged.length - 1] = point;
    else merged.push(point);
  }
  return merged;
}

/**
 * 读取一条通道条。`automation` 既可以是 gain 的点数组（`[{ atMs, value }]`），也可以是
 * `{ gain, pan }`；显式的 `gainAutomation` / `panAutomation` 优先。
 * @param {any} raw @param {string} path
 * @param {{ id: string, busIds: Set<string>, allowSends: boolean }} shape
 * @param {Problem[]} problems @returns {Channel}
 */
function readChannel(raw, path, { id, busIds, allowSends }, problems) {
  /** @type {Record<string, any>} */
  let source = {};
  if (raw === undefined || raw === null) source = {};
  else if (isRecord(raw)) source = raw;
  else problems.push({ path, text: '必须是对象' });

  const gainDb = readNumber(source.gainDb, `${path}.gainDb`, 0, -96, 24, problems);
  const pan = readNumber(source.pan, `${path}.pan`, 0, -1, 1, problems);
  const mute = readBoolean(source.mute, `${path}.mute`, false, problems);
  const solo = readBoolean(source.solo, `${path}.solo`, false, problems);
  const eq = readEq(source.eq, `${path}.eq`, problems);
  const compressor = readCompressor(source.compressor, `${path}.compressor`, problems);
  const gate = readGate(source.gate, `${path}.gate`, problems);
  const limiter = readLimiter(source.limiter, `${path}.limiter`, problems);

  let sends = /** @type {Send[]} */ ([]);
  if (allowSends) sends = readSends(source.sends, `${path}.sends`, busIds, problems);
  else if (source.sends !== undefined && source.sends !== null
    && (!Array.isArray(source.sends) || source.sends.length > 0)) {
    problems.push({ path: `${path}.sends`, text: 'master 不支持发送' });
  }

  const auto = source.automation;
  let gainRaw = source.gainAutomation;
  let panRaw = source.panAutomation;
  if (gainRaw === undefined) {
    if (Array.isArray(auto)) gainRaw = auto;
    else if (isRecord(auto)) gainRaw = auto.gain;
    else if (auto !== undefined && auto !== null) {
      problems.push({ path: `${path}.automation`, text: '必须是点数组或 { gain, pan }' });
    }
  }
  if (panRaw === undefined && isRecord(auto)) panRaw = auto.pan;

  const gainAutomation = readAutomation(gainRaw, `${path}.${gainRaw === auto ? 'automation' : 'gainAutomation'}`, -96, 24, problems);
  const panAutomation = readAutomation(panRaw, `${path}.panAutomation`, -1, 1, problems);

  return { id, gainDb, pan, mute, solo, eq, compressor, gate, limiter, sends, gainAutomation, panAutomation };
}

/**
 * 规范化并校验一条混音链：非法值回落到默认值，每个问题给出 `{ path, text }`。返回值可以直接 JSON 往返。
 * @param {unknown} raw @returns {{ chain: MixChain, problems: Problem[] }}
 */
export function normalizeChain(raw) {
  /** @type {Problem[]} */
  const problems = [];
  /** @type {Record<string, any>} */
  let root = {};
  if (isRecord(raw)) root = raw;
  else if (raw !== undefined && raw !== null) problems.push({ path: 'chain', text: '必须是对象' });

  const rawBuses = root.buses;
  if (rawBuses !== undefined && rawBuses !== null && !Array.isArray(rawBuses)) {
    problems.push({ path: 'buses', text: '必须是数组' });
  }
  const busList = Array.isArray(rawBuses) ? rawBuses : [];
  /** @type {Set<string>} */
  const busIds = new Set();
  /** 被保留的总线下标（id 缺失或重复的会被跳过）。 @type {Set<number>} */
  const keptBusIndexes = new Set();
  busList.forEach((item, i) => {
    if (!isRecord(item)) {
      problems.push({ path: `buses[${i}]`, text: '必须是对象' });
      return;
    }
    if (typeof item.id !== 'string' || !item.id) {
      problems.push({ path: `buses[${i}].id`, text: '必须是非空字符串' });
      return;
    }
    if (busIds.has(item.id)) {
      problems.push({ path: `buses[${i}].id`, text: `id「${item.id}」重复，后一条已忽略` });
      return;
    }
    busIds.add(item.id);
    keptBusIndexes.add(i);
  });
  /** @type {Bus[]} */
  const buses = [];
  busList.forEach((item, i) => {
    if (!keptBusIndexes.has(i)) return;
    const id = /** @type {Record<string, any>} */ (item).id;
    buses.push(readChannel(item, `buses[${i}]`, { id, busIds, allowSends: true }, problems));
  });

  const rawTracks = root.tracks;
  if (rawTracks !== undefined && rawTracks !== null && !Array.isArray(rawTracks)) {
    problems.push({ path: 'tracks', text: '必须是数组' });
  }
  const trackList = Array.isArray(rawTracks) ? rawTracks : [];
  /** @type {Set<string>} */
  const trackIds = new Set();
  /** @type {Set<number>} */
  const keptTrackIndexes = new Set();
  trackList.forEach((item, i) => {
    if (!isRecord(item)) {
      problems.push({ path: `tracks[${i}]`, text: '必须是对象' });
      return;
    }
    if (typeof item.id !== 'string' || !item.id) {
      problems.push({ path: `tracks[${i}].id`, text: '必须是非空字符串' });
      return;
    }
    if (trackIds.has(item.id)) {
      problems.push({ path: `tracks[${i}].id`, text: `id「${item.id}」重复，后一条已忽略` });
      return;
    }
    trackIds.add(item.id);
    keptTrackIndexes.add(i);
  });
  /** @type {Track[]} */
  const tracks = [];
  trackList.forEach((item, i) => {
    if (!keptTrackIndexes.has(i)) return;
    const id = /** @type {Record<string, any>} */ (item).id;
    tracks.push(readChannel(item, `tracks[${i}]`, { id, busIds, allowSends: true }, problems));
  });

  const master = readChannel(root.master, 'master', { id: 'master', busIds, allowSends: false }, problems);
  const duration = readNumber(root.duration, 'duration', 0, 0.001, 86400, problems) || null;

  return { chain: { tracks, buses, master, duration }, problems };
}

/**
 * 从 `{ tracks, buses, master, duration }` 建一条规范化后的混音链。
 * 非法值会回落到默认值（具体问题由 `normalizeChain` 报告）；这是程序内构造链的便利入口。
 * @param {Partial<MixChain>} [raw] @returns {MixChain}
 */
export function createMixChain(raw = {}) {
  return normalizeChain(raw).chain;
}

/**
 * 把自动化点写成关于 `t`（秒）的分段线性表达式。`offset` 加到每个点的值上（静态推子电平）。
 * @param {ReadonlyArray<AutomationPoint>} points @param {number} [offset]
 */
function piecewiseExpr(points, offset = 0) {
  const ps = points.map((point) => ({ t: point.atMs / 1000, value: point.value + offset }));
  if (ps.length === 1) return fmt(ps[0].value);
  let expr = fmt(ps[ps.length - 1].value);
  for (let i = ps.length - 2; i >= 0; i--) {
    const left = ps[i];
    const right = ps[i + 1];
    const span = right.t - left.t;
    const segment = span > 0
      ? `${fmt(left.value)}+(${fmt(right.value - left.value)})*(t-${fmt(left.t)})/${fmt(span)}`
      : fmt(right.value);
    expr = `if(lt(t,${fmt(right.t)}),${segment},${expr})`;
  }
  /* 第一个点之前保持首值 */
  return `if(lt(t,${fmt(ps[0].t)}),${fmt(ps[0].value)},${expr})`;
}

/**
 * 推子自动化 → 增益（逐样本求值：每个样本按自己那一秒的推子值缩放，表达式是 dB）。
 * `volume` 滤镜每个帧只求值一次，ffmpeg 没有逐样本模式；先把帧切成单样本（`asetnsamples=n=1`），
 * 一个样本的帧就只读一次，表达式本身不变。
 * @param {AutomationPoint[]} points @param {number} offsetDb
 */
function volumeAutomationFilter(points, offsetDb) {
  return `asetnsamples=n=1:p=0,volume=eval=frame:volume='pow(10,(${piecewiseExpr(points, offsetDb)})/20)'`;
}

/**
 * 静态声像 → pan（等功率增益；pan 为 0 时直通，避免立体声中心再低 3 dB）。
 * pan 滤波器只接受常量增益，声像自动化走 `faderStage` 的左右声道拆分。
 * @param {Channel} channel
 */
function panFilter(channel) {
  if (channel.pan === 0) return '';
  const [left, right] = panGains(channel.pan);
  return `pan=stereo|c0=${fmt(left)}*c0|c1=${fmt(right)}*c1`;
}

/**
 * 推子前的动态/EQ 段（顺序：EQ → 压缩 → 噪声门 → 限制器）。
 * @param {Channel} channel
 */
function preFilters(channel) {
  return audioFxFilters([
    ...(channel.eq.length ? [{ type: 'eq', params: { bands: channel.eq } }] : []),
    ...(channel.compressor ? [{ type: 'compressor', params: channel.compressor }] : []),
    ...(channel.gate ? [{ type: 'gate', params: channel.gate }] : []),
    ...(channel.limiter ? [{ type: 'limiter', params: channel.limiter }] : []),
  ]);
}

/** 推子段的音量（静态或自动化）。 @param {Channel} channel */
function volumeFilters(channel) {
  if (channel.gainAutomation.length) return [volumeAutomationFilter(channel.gainAutomation, channel.gainDb)];
  if (channel.gainDb !== 0) return [`volume=${fmt(channel.gainDb)}dB`];
  return [];
}

/**
 * 推子段（顺序：音量 → 声像），输出标签总是 `[<key>main]`。
 * 静态声像用 pan；声像自动化时把立体声拆成左右声道、各乘一条关于 t 的增益表达式，再用 join 合回
 * （pan 滤波器只接受常量增益，不接受函数表达式）。
 * @param {string} key @param {string} src @param {Channel} channel
 * @returns {{ lines: string[], out: string }}
 */
function faderStage(key, src, channel) {
  const lines = [];
  const volume = volumeFilters(channel);
  if (!channel.panAutomation.length) {
    const stages = [...volume, panFilter(channel)].filter(Boolean);
    lines.push(`${src}${stages.length ? stages.join(',') : 'anull'}[${key}main]`);
    return { lines, out: `[${key}main]` };
  }
  let panIn = src;
  if (volume.length) {
    lines.push(`${src}${volume.join(',')}[${key}panin]`);
    panIn = `[${key}panin]`;
  }
  const panExpr = piecewiseExpr(channel.panAutomation);
  lines.push(`${panIn}channelsplit=channel_layout=stereo[${key}L][${key}R]`);
  lines.push(`[${key}L]asetnsamples=n=1:p=0,volume=eval=frame:volume='cos((${panExpr}+1)*PI/4)'[${key}L2]`);
  lines.push(`[${key}R]asetnsamples=n=1:p=0,volume=eval=frame:volume='sin((${panExpr}+1)*PI/4)'[${key}R2]`);
  lines.push(`[${key}L2][${key}R2]join=inputs=2:channel_layout=stereo[${key}main]`);
  return { lines, out: `[${key}main]` };
}

/** 一条发送的电平。 @param {number} levelDb */
const sendGainFilter = (levelDb) => `volume=${fmt(levelDb)}dB`;

/**
 * 接受哪些发送：目标总线存在、同一总线只取一次；总线发送只能发往声明在它后面的总线（避免环路）。
 * @param {Send[]} sends @param {Map<string, number>} busIndex @param {number | null} fromBus
 * @returns {Send[]}
 */
function acceptSends(sends, busIndex, fromBus) {
  /** @type {Send[]} */
  const accepted = [];
  const seen = new Set();
  for (const send of sends) {
    const index = busIndex.get(send.busId);
    if (index === undefined || seen.has(send.busId)) continue;
    if (fromBus !== null && index <= fromBus) continue;
    seen.add(send.busId);
    accepted.push(send);
  }
  return accepted;
}

/**
 * 一条通道条的滤波器与发送分支：
 *   src → EQ/压缩/门/限制器 → (pre-fader 发送) → 推子/声像 → (post-fader 发送) → main
 * 有多个消费者时用 asplit 分叉；静音/未独奏的通道以 volume=0 输出静音，且不产生发送。
 * @param {string} key 标签前缀
 * @param {string} src 输入标签（带方括号）
 * @param {Channel} channel
 * @param {boolean} audible
 * @param {Send[]} sends
 * @returns {{ lines: string[], main: string, sends: { label: string, busId: string }[] }}
 */
function channelGraph(key, src, channel, audible, sends) {
  if (!audible) {
    return { lines: [`${src}volume=0[${key}main]`], main: `[${key}main]`, sends: [] };
  }
  /** @type {string[]} */
  const lines = [];
  const pre = preFilters(channel);
  const preSends = sends.filter((send) => send.preFader);
  const postSends = sends.filter((send) => !send.preFader);
  /** @type {{ label: string, busId: string }[]} */
  const made = [];

  let main;
  if (preSends.length) {
    lines.push(`${src}${pre.length ? pre.join(',') : 'anull'}[${key}pre]`);
    lines.push(`[${key}pre]asplit=${preSends.length + 1}[${key}fader]${preSends.map((_, i) => `[${key}ps${i}]`).join('')}`);
    const fader = faderStage(key, `[${key}fader]`, channel);
    lines.push(...fader.lines);
    main = fader.out;
    preSends.forEach((send, i) => {
      lines.push(`[${key}ps${i}]${sendGainFilter(send.levelDb)}[${key}s${i}]`);
      made.push({ label: `[${key}s${i}]`, busId: send.busId });
    });
  } else if (pre.length) {
    lines.push(`${src}${pre.join(',')}[${key}pre]`);
    const fader = faderStage(key, `[${key}pre]`, channel);
    lines.push(...fader.lines);
    main = fader.out;
  } else {
    const fader = faderStage(key, src, channel);
    lines.push(...fader.lines);
    main = fader.out;
  }
  if (postSends.length) {
    lines.push(`${main}asplit=${postSends.length + 1}[${key}keep]${postSends.map((_, i) => `[${key}ms${i}]`).join('')}`);
    main = `[${key}keep]`;
    postSends.forEach((send, i) => {
      const label = `[${key}s${preSends.length + i}]`;
      lines.push(`[${key}ms${i}]${sendGainFilter(send.levelDb)}${label}`);
      made.push({ label, busId: send.busId });
    });
  }

  return { lines, main, sends: made };
}

/**
 * 音源输入：每个 input 一条 `-i`，切出 `from`/`to`，延迟到 `at`，统一成 48 kHz 立体声浮点。
 * @param {MixChain} chain @param {unknown} inputs @param {Problem[]} problems
 */
function buildSources(chain, inputs, problems) {
  const known = new Set(chain.tracks.map((track) => track.id));
  /** @type {Map<string, string[]>} */
  const byTrack = new Map();
  /** @type {string[]} */
  const args = [];
  /** @type {string[]} */
  const lines = [];
  if (inputs !== undefined && inputs !== null && !Array.isArray(inputs)) {
    problems.push({ path: 'inputs', text: '必须是输入数组' });
  }
  const list = Array.isArray(inputs) ? inputs : [];
  let count = 0;
  for (const [i, item] of list.entries()) {
    if (!isRecord(item) || typeof item.file !== 'string' || !item.file) {
      problems.push({ path: `inputs[${i}].file`, text: '必须是非空路径' });
      continue;
    }
    if (typeof item.trackId !== 'string' || !known.has(item.trackId)) {
      problems.push({ path: `inputs[${i}].trackId`, text: '没有对应的轨道' });
      continue;
    }
    const from = typeof item.from === 'number' && Number.isFinite(item.from) && item.from > 0 ? item.from : 0;
    const to = typeof item.to === 'number' && Number.isFinite(item.to) && item.to > from ? item.to : null;
    const at = typeof item.at === 'number' && Number.isFinite(item.at) && item.at > 0 ? item.at : 0;
    const volume = typeof item.volume === 'number' && Number.isFinite(item.volume) ? item.volume : 1;
    const channels = typeof item.channels === 'number' ? item.channels : null;
    /** @type {import('./audio-fx.mjs').AudioFxProblem[]} */
    const effectProblems = [];
    const effects = audioFxFilters(item.audioFx, effectProblems, `inputs[${i}].audioFx`);
    problems.push(...effectProblems);
    if (effectProblems.length) continue;
    /* 变速与淡入淡出：和 shared.mjs 的 mixGraph() 同一顺序——先变速与片段效果，再按影片秒算淡入淡出 */
    const speed = typeof item.speed === 'number' && Number.isFinite(item.speed) && item.speed > 0 ? item.speed : 1;
    const rawFade = item.fade;
    const fade = isRecord(rawFade) && ['in', 'out', 'length', 'skip'].every((k) => typeof rawFade[k] === 'number' && Number.isFinite(rawFade[k]))
      ? { in: rawFade.in, out: rawFade.out, length: rawFade.length, skip: rawFade.skip,
        ...(Array.isArray(rawFade.curve) && rawFade.curve.length === 2 && rawFade.curve.every((v) => typeof v === 'number' && Number.isFinite(v))
          ? { curve: /** @type {[number, number]} */ ([rawFade.curve[0], rawFade.curve[1]]) } : {}) }
      : undefined;
    const curveOffset = item.speedCurveOffset ?? 0;
    if (!Number.isFinite(curveOffset) || curveOffset < 0) {
      problems.push({ path: `inputs[${i}].speedCurveOffset`, text: '必须是非负数' });
      continue;
    }
    /* 音量关键帧（film-doc 的 volumeCurve）：与 shared.mjs 的 mixGraph() 同一来源、同一换算（见 volumeStageOf） */
    const volumeCurve = Array.isArray(item.volumeCurve) ? item.volumeCurve : undefined;
    if (volumeCurve && !(volumeCurve.length >= 2 && volumeCurve.every((p) => isRecord(p)
      && typeof p.at === 'number' && Number.isFinite(p.at) && typeof p.gainDb === 'number' && Number.isFinite(p.gainDb)))) {
      problems.push({ path: `inputs[${i}].volumeCurve`, text: '必须是至少两个 { at, gainDb } 点' });
      continue;
    }
    /** @type {import('./time-remap.mjs').TimeRemapAudioSegment[] | undefined} */
    let remapParts;
    if (item.timeRemap?.audioFollow === true) {
      if (to == null) {
        problems.push({ path: `inputs[${i}].timeRemap`, text: '时间重映射需要片段源结束时间' });
        continue;
      }
      if (item.speedCurve !== undefined) {
        problems.push({ path: `inputs[${i}].timeRemap`, text: 'timeRemap 与 speedCurve 不能同时启用' });
        continue;
      }
      const offset = item.timeRemapOffset ?? 0;
      const length = item.timeRemapLength;
      if (!Number.isFinite(offset) || offset < 0 || (length !== undefined && (!Number.isFinite(length) || length < 0))) {
        problems.push({ path: `inputs[${i}].timeRemapOffset`, text: '输出时间偏移与长度必须是非负有限数字' });
        continue;
      }
      try {
        remapParts = timeRemapAudioSegments(item.timeRemap, to - from, { offset, duration: length })
          .map((part) => ({ ...part, from: part.from + from, to: part.to + from }));
        audioSectionGraph(`[${count}:a]`, `curve${count}`, remapParts);
      } catch (error) {
        problems.push({ path: `inputs[${i}].timeRemap`, text: error instanceof Error ? error.message : '时间重映射无效' });
        continue;
      }
    }
    /** @type {{ at: number, speed: number }[] | undefined} */
    let curve;
    if (item.speedCurve !== undefined) {
      if (to == null) {
        problems.push({ path: `inputs[${i}].speedCurve`, text: '速度曲线需要片段源结束时间' });
        continue;
      }
      try {
        curve = item.speedCurve;
        if (!Array.isArray(curve) || curve.length < 2 || curve.length > 128) {
          throw new Error('speedCurve has to be a list of at least 2 points, at most 128.');
        }
        let previous = -1;
        for (const point of curve) {
          if (!isRecord(point) || Object.keys(point).some((key) => key !== 'at' && key !== 'speed')
            || !Number.isFinite(point.at) || !Number.isFinite(point.speed)
            || point.at < 0 || point.at <= previous || point.speed < SPEED_MIN || point.speed > SPEED_MAX) {
            throw new Error(`speedCurve points need increasing at values and speeds from ${SPEED_MIN} to ${SPEED_MAX}.`);
          }
          previous = point.at;
        }
        clipSpan({ src: item.file, time: [from, to], speed, speedCurve: curve }, to);
        tempoCurveGraph(`[${count}:a]`, `curve${count}`, curve, curveOffset);
      } catch (error) {
        problems.push({ path: `inputs[${i}].speedCurve`, text: error instanceof Error ? error.message : '速度曲线无效' });
        continue;
      }
    }

    const index = count++;
    args.push(...(!remapParts && from > 0 ? ['-ss', String(from)] : []), ...(!remapParts && to != null ? ['-t', String(to - from)] : []), '-vn', '-i', item.file);

    const steps = [];
    let input = `[${index}:a]`;
    if (remapParts) {
      const rate = audioSectionGraph(input, `curve${index}`, remapParts);
      lines.push(...rate.lines);
      input = rate.out;
    } else if (curve) {
      const rate = tempoCurveGraph(input, `curve${index}`, curve, curveOffset);
      lines.push(...rate.lines);
      input = rate.out;
    } else {
      steps.push('asetpts=PTS-STARTPTS');
      const tempo = tempoChain(speed);
      if (tempo) steps.push(tempo);
    }
    steps.push(...effects);
    const ramp = fadeFilter(fade);
    if (ramp) steps.push(ramp);
    /* 单声道复制到左右（ffmpeg 自身上混会低 3 dB，和 shared.mjs 的处理一致） */
    if (channels === 1) steps.push('pan=stereo|c0=c0|c1=c0');
    steps.push(`aresample=${MIX_RATE}`, 'aformat=sample_fmts=fltp:channel_layouts=stereo');
    /* 片段自己的通道处理（E-09），与 shared.mjs 的 mixGraph() 同源：立体声已就位，再按左右增益/声像缩放 */
    if (volumeCurve) {
      steps.push(volumeStageOf({
        src: item.file, from, to: to ?? undefined, speed, volume, volumeCurve,
        ...(item.speedCurve?.length ? { speedCurve: item.speedCurve } : {}),
        ...(curveOffset ? { speedCurveOffset: curveOffset } : {}),
        ...(item.timeRemap?.audioFollow === true ? { timeRemap: item.timeRemap, timeRemapOffset: item.timeRemapOffset ?? 0 } : {}),
      }));
    } else if (volume !== 1) steps.push(`volume=${fmt(volume)}`);
    /* 声像关键帧（film-doc 的 panCurve）：与 shared.mjs 的 mixGraph() 同一换算（见 panStageOf）；有曲线时静态 panner 让位 */
    const panCurve = Array.isArray(item.panCurve) && item.panCurve.length >= 2 ? item.panCurve : undefined;
    const pan = panCurve ? panStageOf({
      src: item.file, from, to: to ?? undefined, speed, panCurve,
      ...(item.speedCurve?.length ? { speedCurve: item.speedCurve } : {}),
      ...(curveOffset ? { speedCurveOffset: curveOffset } : {}),
      ...(item.timeRemap?.audioFollow === true ? { timeRemap: item.timeRemap, timeRemapOffset: item.timeRemapOffset ?? 0 } : {}),
    }) : '';
    if (pan) steps.push(pan);
    steps.push(...channelStagesOf(pan ? { channelVolume: item.channelVolume } : item));
    if (at > 0) steps.push(`adelay=${Math.round(at * 1000)}:all=1`);

    const label = `[in${index}]`;
    lines.push(`${input}${steps.join(',')}${label}`);
    byTrack.set(item.trackId, [...(byTrack.get(item.trackId) ?? []), label]);
  }
  return { args, lines, byTrack };
}

/**
 * 组装一张滤波图。`mode`：
 *  - `master`：所有轨道 + 总线返回 → master → `[out]`（整片混音）；
 *  - `track`：每条轨道自己的推子后信号 → 各自的 stem 标签（发送与总线不参与）；
 *  - `bus`：按总线汇总发送 → 每条总线自己的推子后信号 → 各自的 stem 标签（轨道的干声丢弃）。
 * @param {MixChain} chain @param {unknown} inputs @param {'master' | 'track' | 'bus'} mode
 */
function compose(chain, inputs, mode) {
  /** @type {Problem[]} */
  const problems = [];
  const sources = buildSources(chain, inputs, problems);
  /** @type {string[]} */
  const lines = [...sources.lines];

  /** @type {Map<string, number>} */
  const busIndex = new Map(chain.buses.map((bus, i) => [bus.id, i]));
  const soloBuses = new Set(chain.buses.filter((bus) => bus.solo).map((bus) => bus.id));
  const anySolo = chain.tracks.some((track) => track.solo) || chain.buses.some((bus) => bus.solo);
  /**
   * 静音优先；有独奏时只有独奏轨/独奏总线（以及送往独奏总线的轨道）可听。
   * @param {Channel} channel @param {boolean} isBus
   */
  const audible = (channel, isBus) => {
    if (channel.mute) return false;
    if (!anySolo) return true;
    if (channel.solo) return true;
    if (isBus) return false;
    return channel.sends.some((send) => soloBuses.has(send.busId));
  };

  /** 每条总线收到的发送标签。 @type {Map<string, string[]>} */
  const busSends = new Map(chain.buses.map((bus) => [bus.id, []]));
  /** 每条总线被哪些轨道发送。 @type {Map<string, string[]>} */
  const busSenders = new Map(chain.buses.map((bus) => [bus.id, []]));
  /** @type {string[]} */
  const trackMains = [];
  /** @type {StemGroup[]} */
  const stems = [];

  chain.tracks.forEach((track, i) => {
    const labels = sources.byTrack.get(track.id) ?? [];
    if (!labels.length) return;
    let src = labels[0];
    if (labels.length > 1) {
      lines.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0[tsum${i}]`);
      src = `[tsum${i}]`;
    }
    /* 轨道导出不经过发送/总线：每条轨道就是一条 stem */
    const sends = mode === 'track' ? [] : acceptSends(track.sends, busIndex, null);
    const graph = channelGraph(`t${i}`, src, track, audible(track, false), sends);
    lines.push(...graph.lines);
    if (mode === 'track') {
      trackMains.push(graph.main);
      stems.push({ id: track.id, kind: 'track', name: track.id, label: graph.main, trackIds: [track.id] });
    } else if (mode === 'bus') {
      /* 总线导出时轨道干声不导出，但仍要消费掉，滤波图里不能有悬空的标签 */
      lines.push(`${graph.main}anullsink`);
    } else {
      trackMains.push(graph.main);
    }
    for (const send of graph.sends) {
      (busSends.get(send.busId) ?? []).push(send.label);
      (busSenders.get(send.busId) ?? []).push(track.id);
    }
  });

  /** @type {string[]} */
  const busMains = [];
  if (mode !== 'track') {
    chain.buses.forEach((bus, i) => {
      const returns = busSends.get(bus.id) ?? [];
      /* 没有发送的总线没有声音，也就不需要一条空的 stem */
      if (!returns.length) return;
      let src;
      if (returns.length === 1) src = returns[0];
      else {
        lines.push(`${returns.join('')}amix=inputs=${returns.length}:normalize=0[bsum${i}]`);
        src = `[bsum${i}]`;
      }
      const sends = mode === 'master' ? acceptSends(bus.sends, busIndex, i) : [];
      const graph = channelGraph(`b${i}`, src, bus, audible(bus, true), sends);
      lines.push(...graph.lines);
      for (const send of graph.sends) {
        (busSends.get(send.busId) ?? []).push(send.label);
        for (const trackId of busSenders.get(bus.id) ?? []) {
          if (!busSenders.get(send.busId)?.includes(trackId)) busSenders.get(send.busId)?.push(trackId);
        }
      }
      if (mode === 'bus') {
        stems.push({
          id: bus.id, kind: 'bus', name: bus.id, label: graph.main,
          trackIds: [...(busSenders.get(bus.id) ?? [])],
        });
      } else {
        busMains.push(graph.main);
      }
    });
  }

  /** @type {string[]} */
  const outputs = [];
  if (mode === 'master') {
    const inputsToMaster = [...trackMains, ...busMains];
    let sum;
    if (!inputsToMaster.length) {
      lines.push(`anullsrc=r=${MIX_RATE}:cl=stereo[sum]`);
      sum = '[sum]';
    } else {
      lines.push(`${inputsToMaster.join('')}amix=inputs=${inputsToMaster.length}:normalize=0:dropout_transition=0,asetpts=N/SR/TB[sum]`);
      sum = '[sum]';
    }
    const pre = preFilters(chain.master);
    let current = sum;
    if (pre.length) {
      lines.push(`${sum}${pre.join(',')}[masterpre]`);
      current = '[masterpre]';
    }
    const fader = faderStage('m', current, chain.master);
    lines.push(...fader.lines);
    if (chain.duration != null) {
      lines.push(`${fader.out}apad=whole_dur=${fmt(chain.duration)},atrim=0:${fmt(chain.duration)}[out]`);
    } else {
      lines.push(`${fader.out}anull[out]`);
    }
    outputs.push('[out]');
  } else {
    for (const stem of stems) outputs.push(stem.label);
  }

  return { filter: lines.join(';'), inputs: sources.args, outputs, stems, problems };
}

/**
 * 给 ffmpeg 的参数（不含 ffmpeg 本体、编解码器和输出文件）：输入 → filter_complex → 每个输出的 -map。
 * @param {string[]} inputArgs @param {string} filter @param {string[]} outputs
 */
const commandArgs = (inputArgs, filter, outputs) => [
  ...inputArgs,
  '-filter_complex', filter,
  ...outputs.flatMap((label) => ['-map', label]),
];

/**
 * 生成整片混音的滤波图：
 *   track → bus（发送/返回，只加一次）→ master → `[out]`
 * 返回值：
 *  - `filter`：filter_complex 的字符串；
 *  - `inputs`：给 ffmpeg 的输入参数（`-ss … -i …`）；
 *  - `outputs`：要 `-map` 的输出标签（这里是 `['[out]']`）；
 *  - `args`：把前两者拼好的完整参数（调用方再补编解码器与输出路径）；
 *  - `problems`：无法生成输入的片段问题，调用方应在执行 ffmpeg 前检查。
 * master 末尾不做 LUFS 归一（见 `MASTER_LOUDNESS_NOTE`）。
 * @param {MixChain | unknown} chain @param {unknown} [inputs]
 * @returns {{ filter: string, inputs: string[], outputs: string[], args: string[], problems: Problem[] }}
 */
export function buildMixGraph(chain, inputs = []) {
  const normalized = normalizeChain(chain);
  const made = compose(normalized.chain, inputs, 'master');
  return {
    filter: made.filter,
    inputs: made.inputs,
    outputs: made.outputs,
    args: commandArgs(made.inputs, made.filter, made.outputs),
    problems: [...normalized.problems, ...made.problems],
  };
}

/**
 * 分轨导出的分组计划：默认每条轨道一条 stem，`{ by: 'bus' }` 时每条总线一条 stem（汇总送往它的发送）。
 * 只给分组、标签和一张可一次跑完的滤波图，不写文件；exports.mjs 可以把每个 `label` 映射成自己的输出文件。
 * @param {MixChain | unknown} chain @param {unknown} [inputs]
 * @param {{ by?: 'track' | 'bus' }} [options]
 * @returns {{
 *   by: 'track' | 'bus', filter: string, inputs: string[], outputs: string[], args: string[],
 *   stems: StemGroup[], problems: Problem[],
 * }}
 */
export function stemPlan(chain, inputs = [], { by = 'track' } = {}) {
  const normalized = normalizeChain(chain);
  const mode = by === 'bus' ? 'bus' : 'track';
  const made = compose(normalized.chain, inputs, mode);
  return {
    by: mode,
    filter: made.filter,
    inputs: made.inputs,
    outputs: made.outputs,
    /* 多输出不能把 -map 全放在文件名前面（一个容器会收到多条音轨）：这里只给到 filter_complex，
       调用方按 `-map <stem.label> <文件>` 逐个输出 */
    args: [...made.inputs, '-filter_complex', made.filter],
    stems: made.stems,
    problems: [...normalized.problems, ...made.problems],
  };
}
