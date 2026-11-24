// @ts-check
/**
 * 多机位（Multicam）：把同一场戏的几个机位对齐成一条组时间线，在上面切角，再把每一段变成时间线能直接吃的普通片段。
 *
 * 组里有什么：
 *   · 机位（angle）：一条素材 `src`，粗放置 `startMs`，可用长度 `durationMs`；可选绝对时间码 `timecodeMs` 与
 *     波形包络 `waveform`。`offsetMs` 是同步算出来的修正量，`offsetSource` 说它是怎么来的。
 *   · 切点（cut）：组时间 `atMs` 从这里起切到 `angleId` 这个机位。0 处必有一个切点，它就是第一段的机位。
 * 组时间线上的位置：机位实际从 `startMs + offsetMs` 开始出画面，素材内的 `inMs = 组时间 - 起点`。
 *
 * 三条规矩，所有函数都守着：
 *   1. 纯函数：不改入参，永远返回新对象（数组、机位都复制）。
 *   2. 片段无重叠、按时间有序、覆盖整条组时间线：机位不够长时，超出的部分冻结在它的最后一帧（见 fillSpan）。
 *   3. 切点与机位选择分开存：移动、拆分、合并切点都不会丢掉某一段选的是哪个机位，重开工程也是原样。
 *
 * 时间码优先同步：两边都有 `timecodeMs` 时直接相减；否则用波形归一化互相关估计滞后（限制搜索窗口，长度不同
 * 时只比重叠部分）。都没有就是 `none`，偏移 0。人工偏移（setManualOffset）在 syncAngles 之后仍然保留。
 *
 * 不碰文件、不读磁盘：`node --test` 直接可用。
 */

/** 波形包络的采样间隔（毫秒）：waveform 每 20ms 一个值（50 Hz），从机位素材起点算起。 */
export const WAVEFORM_STEP_MS = 20;
/** 切点相距不到 1ms 就当同一个切点（同一帧上）。 */
export const TOUCH_MS = 1;
/** 序列化格式的版本号。 */
export const GROUP_VERSION = 1;
/** 波形互相关默认的搜索窗口：两侧各 2 秒。 */
export const SYNC_WINDOW_MS = 2000;

/** 浮点比较的容差：半毫秒。 */
const EPS = 0.5;

/**
 * 一个机位（同步后的样子）。
 * @typedef {{
 *   id: string,
 *   name: string,
 *   src: string,
 *   startMs: number,
 *   durationMs: number,
 *   timecodeMs?: number,
 *   waveform?: number[],
 *   offsetMs: number,
 *   offsetSource: 'timecode' | 'waveform' | 'none' | 'manual',
 * }} Angle
 */

/**
 * 创建机位时给的描述：`offsetMs` / `offsetSource` 由组自己管，这里不用给。
 * @typedef {{
 *   id: string,
 *   name?: string,
 *   src: string,
 *   startMs?: number,
 *   durationMs: number,
 *   timecodeMs?: number,
 *   waveform?: number[],
 * }} AngleSpec
 */

/**
 * 一个切点：组时间 atMs 起切到 angleId 这个机位。
 * @typedef {{ atMs: number, angleId: string }} Cut
 */

/**
 * 多机位组。
 * @typedef {{
 *   id: string,
 *   name: string,
 *   activeAngle: string,
 *   angles: Angle[],
 *   cuts: Cut[],
 * }} Group
 */

/**
 * 切出来的一段：组时间 [startMs, endMs)，用 angleId 这个机位，从素材的 inMs 开始。
 * @typedef {{ startMs: number, endMs: number, angleId: string, src: string, inMs: number }} Segment
 */

/**
 * 给时间线用的普通片段描述（对齐 timeline-edit 的 EditClip 语义）。
 * @typedef {{
 *   id: string,
 *   src: string,
 *   startMs: number,
 *   endMs: number,
 *   inMs: number,
 *   speed: number,
 *   sourceMs: number,
 * }} MulticamClip
 */

/** @param {unknown} v @returns {v is number} */
function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** @param {number} ms */
function roundMs(ms) {
  return Math.round(ms);
}

/**
 * 在组里找一个机位。
 * @param {Group} group @param {string} id @returns {Angle | null}
 */
export function angleById(group, id) {
  return group.angles.find((a) => a.id === id) ?? null;
}

/**
 * 机位在组时间线上的实际起点：粗放置 + 同步偏移（毫秒）。
 * @param {Angle} angle
 */
export function angleStartMs(angle) {
  return angle.startMs + angle.offsetMs;
}

/**
 * 机位在组时间线上能出画面的区间 [startMs, endMs)。
 * @param {Angle} angle
 */
export function angleSpan(angle) {
  const startMs = angleStartMs(angle);
  return { startMs, endMs: startMs + angle.durationMs };
}

/**
 * 组的长度：所有机位在组时间线上最远的那一端。
 * @param {Group} group
 */
export function groupDurationMs(group) {
  let total = 0;
  for (const angle of group.angles) total = Math.max(total, angleStartMs(angle) + angle.durationMs);
  return total;
}

/**
 * 建一个多机位组：第一个机位是默认机位，0 处放一个切点。
 * @param {{ id: string, name?: string, angles: AngleSpec[] }} spec
 * @returns {Group}
 */
export function createGroup(spec) {
  if (!spec || typeof spec.id !== 'string' || !spec.id) throw new TypeError('多机位组要有 id');
  if (!Array.isArray(spec.angles) || !spec.angles.length) throw new TypeError('多机位组至少要有 1 个机位');
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {Angle[]} */
  const angles = spec.angles.map((a, i) => {
    if (!a || typeof a.id !== 'string' || !a.id) throw new TypeError(`第 ${i + 1} 个机位没有 id`);
    if (seen.has(a.id)) throw new TypeError(`机位 id 重复：${a.id}`);
    seen.add(a.id);
    if (typeof a.src !== 'string' || !a.src) throw new TypeError(`机位 ${a.id} 没有 src`);
    if (!isFiniteNumber(a.durationMs) || a.durationMs <= 0) throw new TypeError(`机位 ${a.id} 的 durationMs 必须大于 0`);
    const startMs = isFiniteNumber(a.startMs) ? a.startMs : 0;
    /** @type {Angle} */
    const angle = {
      id: a.id,
      name: typeof a.name === 'string' && a.name ? a.name : a.id,
      src: a.src,
      startMs,
      durationMs: a.durationMs,
      offsetMs: 0,
      offsetSource: 'none',
    };
    if (isFiniteNumber(a.timecodeMs)) angle.timecodeMs = a.timecodeMs;
    if (Array.isArray(a.waveform) && a.waveform.length) {
      angle.waveform = a.waveform.map((w) => (isFiniteNumber(w) ? w : 0));
    }
    return angle;
  });
  const first = angles[0].id;
  return {
    id: spec.id,
    name: typeof spec.name === 'string' && spec.name ? spec.name : spec.id,
    activeAngle: first,
    angles,
    cuts: [{ atMs: 0, angleId: first }],
  };
}

/**
 * 整组复制一份（含机位的波形数组），所有改组的函数都从这里出发。
 * @param {Group} group
 * @returns {Group}
 */
function copyGroup(group) {
  return {
    id: group.id,
    name: group.name,
    activeAngle: group.activeAngle,
    angles: group.angles.map((a) => ({
      ...a,
      ...(a.waveform ? { waveform: [...a.waveform] } : {}),
    })),
    cuts: group.cuts.map((c) => ({ atMs: c.atMs, angleId: c.angleId })),
  };
}

/* ── 同步：时间码优先，其次波形 ── */

/**
 * 两条波形之间的滞后（采样数）：找到 L 让 `waveform[i]` 最像 `reference[i + L]`。
 * L 为正，说明这条波形比参考晚 L 个采样开始（它第 0 个采样对应参考的第 L 个）。
 *
 * 归一化互相关（去均值后除以两边能量），所以音量不同也能对上；只在重叠部分比，长度不同没问题；
 * 重叠少于 `min(24, 较短长度/2)` 个采样的滞后直接跳过（太短的对齐不可信）。
 * 搜索窗口由 `maxLagSamples` 限定，避免对整条素材做 O(n²) 的滑动。
 * @param {readonly number[]} reference
 * @param {readonly number[]} waveform
 * @param {number} maxLagSamples
 * @returns {number | null} 没有可信的对齐时返回 null
 */
export function estimateWaveformLag(reference, waveform, maxLagSamples) {
  if (!reference.length || !waveform.length) return null;
  const maxLag = Math.max(0, Math.floor(maxLagSamples));
  const shortest = Math.min(reference.length, waveform.length);
  const minOverlap = Math.max(4, Math.min(24, Math.floor(shortest / 2)));
  /** @type {number | null} */
  let best = null;
  let bestScore = -Infinity;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const start = Math.max(0, -lag);
    const end = Math.min(waveform.length, reference.length - lag);
    const n = end - start;
    if (n < minOverlap) continue;
    let meanA = 0;
    let meanB = 0;
    for (let i = start; i < end; i++) {
      meanA += reference[i + lag];
      meanB += waveform[i];
    }
    meanA /= n;
    meanB /= n;
    let dot = 0;
    let energyA = 0;
    let energyB = 0;
    for (let i = start; i < end; i++) {
      const a = reference[i + lag] - meanA;
      const b = waveform[i] - meanB;
      dot += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const denom = Math.sqrt(energyA * energyB);
    /* 两边都是常量（没有起伏）：这一对没有信息，跳过 */
    if (!(denom > 1e-9)) continue;
    const score = dot / denom;
    /* 分数一样时取更小的 |lag|：对齐在窗口里更稳 */
    if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && (best == null || Math.abs(lag) < Math.abs(best)))) {
      bestScore = score;
      best = lag;
    }
  }
  return best;
}

/**
 * 对齐所有机位，返回新的组：每个机位拿到 `offsetMs` 与 `offsetSource`。
 *
 *   · 两边都有 `timecodeMs`：偏移 = 这个机位的时间码 − 参考机位的时间码，`timecode`；
 *   · 否则两边都有波形：互相关估计滞后（采样数 × WAVEFORM_STEP_MS），加到参考偏移上，`waveform`；
 *   · 都没有：偏移 0，`none`。
 *
 * 参考机位默认取第一个有时间码的机位（没有就是第一个机位）；也可以用 `reference` 指定。
 * 人工偏移（`offsetSource === 'manual'`）不会被覆盖：那是人按自己的判断定的。
 * @param {Group} group
 * @param {{ reference?: string, windowMs?: number }} [options]
 * @returns {Group}
 */
export function syncAngles(group, options = {}) {
  const next = copyGroup(group);
  const refId = options.reference ?? next.angles.find((a) => a.timecodeMs != null)?.id ?? next.angles[0].id;
  const ref = angleById(next, refId);
  if (!ref) throw new Error(`没有这个参考机位：${refId}`);
  const windowMs = isFiniteNumber(options.windowMs) && options.windowMs >= 0 ? options.windowMs : SYNC_WINDOW_MS;
  /* 参考机位自己的偏移：人工的留着，否则清零（时间码/波形都是相对它算的） */
  ref.offsetMs = ref.offsetSource === 'manual' ? ref.offsetMs : 0;
  if (ref.offsetSource !== 'manual') ref.offsetSource = ref.timecodeMs != null ? 'timecode' : 'none';
  for (const angle of next.angles) {
    if (angle.id === ref.id) continue;
    /* 人工偏移是这个机位自己的判断，同步不动它 */
    if (angle.offsetSource === 'manual') continue;
    if (angle.timecodeMs != null && ref.timecodeMs != null) {
      angle.offsetMs = angle.timecodeMs - ref.timecodeMs;
      angle.offsetSource = 'timecode';
      continue;
    }
    if (angle.waveform && ref.waveform) {
      const lag = estimateWaveformLag(ref.waveform, angle.waveform, Math.round(windowMs / WAVEFORM_STEP_MS));
      if (lag != null) {
        angle.offsetMs = ref.offsetMs + lag * WAVEFORM_STEP_MS;
        angle.offsetSource = 'waveform';
        continue;
      }
    }
    angle.offsetMs = 0;
    angle.offsetSource = 'none';
  }
  return next;
}

/**
 * 人工给一个机位定偏移（毫秒，组时间正方向）：之后 syncAngles 不会覆盖它。
 * @param {Group} group @param {string} angleId @param {number} offsetMs
 * @returns {Group}
 */
export function setManualOffset(group, angleId, offsetMs) {
  if (!angleById(group, angleId)) throw new Error(`没有这个机位：${angleId}`);
  if (!isFiniteNumber(offsetMs)) throw new TypeError('偏移必须是有限数字');
  const next = copyGroup(group);
  const angle = angleById(next, angleId);
  if (!angle) throw new Error(`没有这个机位：${angleId}`);
  angle.offsetMs = offsetMs;
  angle.offsetSource = 'manual';
  return next;
}

/**
 * 把一条波形重采样到 WAVEFORM_STEP_MS 的网格上（线性插值）。
 *
 * 服务器给的是 `/media?what=wave` 的 `peaks`：每秒 40 格（25ms），而这里的同步按 20ms 一格算偏移。
 * 直接混用会让偏移差一倍，所以先搬到同一个网格上。空数组还是空；只有一个采样时整条都取它。
 * @param {readonly number[]} peaks
 * @param {number} [peaksPerSecond] 源波形的采样率（默认 40）
 * @param {number} [stepMs] 目标网格（默认 WAVEFORM_STEP_MS）
 * @returns {number[]}
 */
export function resampleWaveform(peaks, peaksPerSecond = 40, stepMs = WAVEFORM_STEP_MS) {
  if (!Array.isArray(peaks) || !peaks.length) return [];
  const rate = isFiniteNumber(peaksPerSecond) && peaksPerSecond > 0 ? peaksPerSecond : 40;
  const step = isFiniteNumber(stepMs) && stepMs > 0 ? stepMs : WAVEFORM_STEP_MS;
  const count = Math.max(1, Math.ceil(((peaks.length / rate) * 1000) / step));
  /** @type {number[]} */
  const out = [];
  for (let i = 0; i < count; i++) {
    const at = ((i * step) / 1000) * rate;
    const lo = Math.min(peaks.length - 1, Math.floor(at));
    const hi = Math.min(peaks.length - 1, lo + 1);
    const a = isFiniteNumber(peaks[lo]) ? peaks[lo] : 0;
    const b = isFiniteNumber(peaks[hi]) ? peaks[hi] : a;
    out.push(a + (b - a) * (at - lo));
  }
  return out;
}

/* ── 切角：切点与片段 ── */

/** 这个机位在组时间 `ms` 上有没有画面（含起点，不含终点）。 @param {Angle} angle @param {number} ms */
function covers(angle, ms) {
  const start = angleStartMs(angle);
  return ms >= start - EPS && ms < start + angle.durationMs - EPS;
}

/**
 * 把 [from, to) 铺满片段：先让 preferred 这个机位出，它覆盖不到的地方交给别的机位（按组的顺序），
 * 谁都覆盖不到就冻结 preferred 的最后一帧（保证不留黑洞）。相邻同机位的片段最后会被合并。
 * @param {Group} group @param {number} from @param {number} to @param {string} preferredId
 * @returns {Segment[]}
 */
function fillSpan(group, from, to, preferredId) {
  const preferred = angleById(group, preferredId) ?? group.angles[0];
  const order = [preferred, ...group.angles.filter((a) => a !== preferred)];
  /** @type {Segment[]} */
  const out = [];
  let at = from;
  /* 每段至少前进半毫秒，防止浮点原地打转；1000 段足够长，真到不了就是数据有问题 */
  for (let guard = 0; to - at > EPS && guard < 1000; guard++) {
    const angle = order.find((a) => covers(a, at)) ?? preferred;
    const available = angleStartMs(angle) + angle.durationMs;
    const stop = available > at + EPS ? Math.min(to, available) : to;
    out.push({
      startMs: roundMs(at),
      endMs: roundMs(stop),
      angleId: angle.id,
      src: angle.src,
      inMs: Math.max(0, Math.min(roundMs(angle.durationMs), roundMs(at - angleStartMs(angle)))),
    });
    at = stop;
  }
  return out;
}

/**
 * 合并相邻、同机位、时间上接得上的片段（四舍五入可能留下 1ms 的缝）。
 * @param {Segment[]} segments
 * @returns {Segment[]}
 */
function mergeSegments(segments) {
  /** @type {Segment[]} */
  const out = [];
  for (const segment of segments) {
    const last = out.at(-1);
    if (last && last.angleId === segment.angleId && Math.abs(last.endMs - segment.startMs) <= TOUCH_MS) {
      last.endMs = segment.endMs;
      continue;
    }
    out.push({ ...segment });
  }
  return out;
}

/**
 * 组的片段：按时间有序、无重叠、覆盖整条组时间线。
 * 每一段都是可再编辑的：它的机位由切点决定，`inMs` 由组时间与机位偏移算出。
 * @param {Group} group
 * @returns {Segment[]}
 */
export function segmentsOf(group) {
  const total = groupDurationMs(group);
  const cuts = [...group.cuts].sort((a, b) => a.atMs - b.atMs);
  /** @type {Segment[]} */
  const out = [];
  for (let i = 0; i < cuts.length; i++) {
    const from = Math.max(0, cuts[i].atMs);
    const to = i + 1 < cuts.length ? Math.min(total, cuts[i + 1].atMs) : total;
    if (to - from <= EPS) continue;
    out.push(...fillSpan(group, from, to, cuts[i].angleId));
  }
  return mergeSegments(out);
}

/**
 * 在组时间 `atMs` 切到 `angleId` 这个机位。
 *   · `atMs <= 0`：改第一个切点（也就是整组的开头）；
 *   · 已经有一个切点落在同一毫秒（TOUCH_MS 内）：只改那一段的机位；
 *   · `atMs` 超出组长度：什么也不切，只改 activeAngle；
 *   · 否则插入一个新切点，把它右边的片段交给 angleId。
 * 无论哪种，activeAngle 都变成 angleId。
 * @param {Group} group @param {number} atMs @param {string} angleId
 * @returns {Group}
 */
export function cutAt(group, atMs, angleId) {
  if (!angleById(group, angleId)) throw new Error(`没有这个机位：${angleId}`);
  if (!isFiniteNumber(atMs)) throw new TypeError('切点必须是有限数字');
  const next = copyGroup(group);
  next.cuts.sort((a, b) => a.atMs - b.atMs);
  next.activeAngle = angleId;
  const at = roundMs(atMs);
  const total = groupDurationMs(next);
  if (at <= 0) {
    next.cuts[0].angleId = angleId;
    return next;
  }
  if (at >= total) return next;
  const near = next.cuts.find((c) => Math.abs(c.atMs - at) <= TOUCH_MS);
  if (near) {
    near.angleId = angleId;
    return next;
  }
  next.cuts.push({ atMs: at, angleId });
  next.cuts.sort((a, b) => a.atMs - b.atMs);
  return next;
}

/**
 * 在 `atMs` 切开，但沿用包含它的那一段的机位（干净的一刀，不换机位）。
 * @param {Group} group @param {number} atMs
 * @returns {Group}
 */
export function splitAt(group, atMs) {
  const segment = segmentsOf(group).find((s) => atMs >= s.startMs && atMs < s.endMs);
  return cutAt(group, atMs, segment?.angleId ?? group.activeAngle);
}

/**
 * 去掉 `atMs` 处的切点（与左邻合并）。0 处的切点去不掉，只能改机位。
 * @param {Group} group @param {number} atMs
 * @returns {Group}
 */
export function removeCut(group, atMs) {
  const next = copyGroup(group);
  next.cuts.sort((a, b) => a.atMs - b.atMs);
  const index = next.cuts.findIndex((c) => Math.abs(c.atMs - atMs) <= TOUCH_MS);
  if (index <= 0) return next;
  next.cuts.splice(index, 1);
  return next;
}

/**
 * 移动 `atMs` 处的切点到 `toMs`，机位选择跟着切点走；越不过左右相邻的切点。
 * @param {Group} group @param {number} atMs @param {number} toMs
 * @returns {Group}
 */
export function moveCut(group, atMs, toMs) {
  if (!isFiniteNumber(toMs)) throw new TypeError('切点必须是有限数字');
  const next = copyGroup(group);
  next.cuts.sort((a, b) => a.atMs - b.atMs);
  const index = next.cuts.findIndex((c) => Math.abs(c.atMs - atMs) <= TOUCH_MS);
  if (index < 0) return next;
  const cut = next.cuts[index];
  /* 0 处的切点是组的开头，移动它就会在开头留黑洞：只允许改它的机位，位置钉在 0 */
  if (index === 0) {
    cut.atMs = 0;
    return next;
  }
  const total = groupDurationMs(next);
  const left = next.cuts[index - 1].atMs + TOUCH_MS;
  const right = index + 1 < next.cuts.length ? next.cuts[index + 1].atMs - TOUCH_MS : total;
  cut.atMs = roundMs(Math.min(Math.max(toMs, left), Math.max(left, right)));
  return next;
}

/**
 * 把片段变成时间线能直接吃的普通 clip：id / src / startMs / endMs / inMs / speed / sourceMs，
 * 与 timeline-edit 的 EditClip 是同一套语义（这里是 1 倍速、普通素材，所以 speed 恒为 1）。
 * 每段的 id 由组、机位、起点拼成（`组~机位~起点`），同一组里唯一，便于落成可逐段编辑的 clip。
 * @param {Group} group
 * @param {readonly Segment[]} segments
 * @returns {MulticamClip[]}
 */
export function segmentsToClips(group, segments) {
  return segments.map((segment) => {
    const angle = angleById(group, segment.angleId);
    if (!angle) throw new Error(`片段指向不存在的机位：${segment.angleId}`);
    const startMs = roundMs(segment.startMs);
    const endMs = roundMs(segment.endMs);
    return {
      id: `${group.id}~${angle.id}~${startMs}`,
      src: angle.src,
      startMs,
      endMs,
      inMs: Math.max(0, Math.min(roundMs(angle.durationMs), roundMs(startMs - angleStartMs(angle)))),
      speed: 1,
      sourceMs: angle.durationMs,
    };
  });
}

/* ── 保存与重开 ── */

/** `offsetSource` 允许的四个值。 */
const OFFSET_SOURCES = new Set(['timecode', 'waveform', 'none', 'manual']);

/**
 * 把一个机位写成可序列化的样子（波形的拷贝，不共享引用）。
 * @param {Angle} angle
 */
function writeAngle(angle) {
  return {
    id: angle.id,
    name: angle.name,
    src: angle.src,
    startMs: angle.startMs,
    durationMs: angle.durationMs,
    ...(angle.timecodeMs != null ? { timecodeMs: angle.timecodeMs } : {}),
    ...(angle.waveform ? { waveform: [...angle.waveform] } : {}),
    offsetMs: angle.offsetMs,
    offsetSource: angle.offsetSource,
  };
}

/**
 * 存成 JSON 文本：版本号 + 组名 + 机位（含同步偏移、波形）+ 切点。
 * 保存再重开，机位和每一个切点都原样回来。
 * @param {Group} group
 * @returns {string}
 */
export function serializeGroup(group) {
  return JSON.stringify({
    v: GROUP_VERSION,
    id: group.id,
    name: group.name,
    activeAngle: group.activeAngle,
    angles: group.angles.map(writeAngle),
    cuts: group.cuts.map((c) => ({ atMs: c.atMs, angleId: c.angleId })),
  });
}

/**
 * 读一个机位；坏数据返回 null。
 * @param {unknown} raw
 * @returns {Angle | null}
 */
function readAngle(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const a = /** @type {Record<string, unknown>} */ (raw);
  if (typeof a.id !== 'string' || !a.id) return null;
  if (typeof a.name !== 'string') return null;
  if (typeof a.src !== 'string' || !a.src) return null;
  if (!isFiniteNumber(a.startMs)) return null;
  if (!isFiniteNumber(a.durationMs) || a.durationMs <= 0) return null;
  if (!isFiniteNumber(a.offsetMs)) return null;
  if (typeof a.offsetSource !== 'string' || !OFFSET_SOURCES.has(a.offsetSource)) return null;
  if (a.timecodeMs !== undefined && !isFiniteNumber(a.timecodeMs)) return null;
  if (a.waveform !== undefined) {
    if (!Array.isArray(a.waveform) || !a.waveform.every(isFiniteNumber)) return null;
  }
  /** @type {Angle} */
  const angle = {
    id: a.id,
    name: a.name,
    src: a.src,
    startMs: a.startMs,
    durationMs: a.durationMs,
    offsetMs: a.offsetMs,
    offsetSource: /** @type {Angle['offsetSource']} */ (a.offsetSource),
  };
  if (isFiniteNumber(a.timecodeMs)) angle.timecodeMs = a.timecodeMs;
  if (Array.isArray(a.waveform)) angle.waveform = a.waveform.map((w) => Number(w));
  return angle;
}

/**
 * 读回一个多机位组；任何一处不对（版本、字段类型、机位重复、切点乱序/指向不存在的机位）都返回 null。
 * @param {string} text
 * @returns {Group | null}
 */
export function deserializeGroup(text) {
  if (typeof text !== 'string') return null;
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const g = /** @type {Record<string, unknown>} */ (raw);
  if (g.v !== GROUP_VERSION) return null;
  if (typeof g.id !== 'string' || !g.id) return null;
  if (typeof g.name !== 'string') return null;
  if (typeof g.activeAngle !== 'string') return null;
  if (!Array.isArray(g.angles) || !g.angles.length) return null;
  /** @type {Angle[]} */
  const angles = [];
  /** @type {Set<string>} */
  const ids = new Set();
  for (const item of g.angles) {
    const angle = readAngle(item);
    if (!angle || ids.has(angle.id)) return null;
    ids.add(angle.id);
    angles.push(angle);
  }
  if (!ids.has(g.activeAngle)) return null;
  if (!Array.isArray(g.cuts) || !g.cuts.length) return null;
  /** @type {Cut[]} */
  const cuts = [];
  for (const item of g.cuts) {
    if (!item || typeof item !== 'object') return null;
    const c = /** @type {Record<string, unknown>} */ (item);
    if (!isFiniteNumber(c.atMs) || c.atMs < 0) return null;
    if (typeof c.angleId !== 'string' || !ids.has(c.angleId)) return null;
    if (cuts.length && c.atMs <= cuts[cuts.length - 1].atMs) return null;
    cuts.push({ atMs: c.atMs, angleId: c.angleId });
  }
  if (cuts[0].atMs !== 0) return null;
  return { id: g.id, name: g.name, activeAngle: g.activeAngle, angles, cuts };
}
