const EPSILON = 0.001;
const MAX_POINTS = 128;
let nextId = 0;

/** @typedef {{ dx: number, dy: number }} TimeRemapHandle */
/** @typedef {{ id: string, outTime: number, srcTime: number, inHandle: TimeRemapHandle, outHandle: TimeRemapHandle,
 *   inType: 'linear' | 'bezier', outType: 'linear' | 'bezier' }} TimeRemapPoint */
/** @typedef {{ clipId: string, enable: boolean, interpMode: 'nearest' | 'blend' | 'optical', reverse: boolean,
 *   audioFollow: boolean, keyframes: TimeRemapPoint[] }} ClipTimeRemap */
/** @typedef {{ from: number, to: number, at: number, length: number, speed: number }} TimeRemapAudioSegment */

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const millis = (value) => Math.round(value * 1000) / 1000;
const newId = () => globalThis.crypto?.randomUUID?.() ?? `remap-${Date.now().toString(36)}-${(nextId += 1)}`;

function cleanPoint(raw, index) {
  if (!raw || !finite(raw.outTime) || !finite(raw.srcTime)) return null;
  const handle = (value) => ({
    dx: finite(value?.dx) ? Math.max(0, value.dx) : 0,
    dy: finite(value?.dy) ? value.dy : 0,
  });
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `remap-${index}`,
    outTime: raw.outTime,
    srcTime: raw.srcTime,
    inHandle: handle(raw.inHandle),
    outHandle: handle(raw.outHandle),
    inType: raw.inType === 'bezier' ? 'bezier' : 'linear',
    outType: raw.outType === 'bezier' ? 'bezier' : 'linear',
  };
}

export function makeTimeRemap(sourceLength, speed = 1) {
  const length = Math.max(EPSILON, finite(sourceLength) ? sourceLength : 1);
  const rate = clamp(finite(speed) && speed > 0 ? speed : 1, 0.001, 1000);
  return {
    clipId: '', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      { id: 'end', outTime: millis(length / rate), srcTime: millis(length), inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    ],
  };
}

export function normalizeTimeRemap(value, sourceLength) {
  const fallback = makeTimeRemap(sourceLength);
  if (!value || typeof value !== 'object') return fallback;
  const length = Math.max(EPSILON, finite(sourceLength) ? sourceLength : 1);
  const points = (Array.isArray(value.keyframes) ? value.keyframes : [])
    .map(cleanPoint)
    .filter(Boolean)
    .sort((a, b) => a.outTime - b.outTime)
    .filter((point, index, all) => index === all.length - 1 || point.outTime !== all[index + 1].outTime)
    .slice(0, MAX_POINTS)
    .map((point) => ({ ...point, outTime: millis(point.outTime), srcTime: clamp(millis(point.srcTime), 0, length) }));
  if (!points.length) return fallback;
  points[0].outTime = 0;
  if (points.length === 1) points.push({ ...fallback.keyframes[1] });
  if (points[1].outTime <= 0) points[1].outTime = millis(length);
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    const before = points[index - 1];
    const after = points[index + 1];
    point.inHandle.dx = before ? clamp(point.inHandle.dx, 0, point.outTime - before.outTime) : 0;
    point.outHandle.dx = after ? clamp(point.outHandle.dx, 0, after.outTime - point.outTime) : 0;
    point.inHandle.dy = before ? clamp(point.inHandle.dy, point.srcTime - length, point.srcTime) : 0;
    point.outHandle.dy = after ? clamp(point.outHandle.dy, -point.srcTime, length - point.srcTime) : 0;
  }
  return {
    clipId: typeof value.clipId === 'string' ? value.clipId : '',
    enable: value.enable !== false,
    interpMode: ['nearest', 'blend', 'optical'].includes(value.interpMode) ? value.interpMode : 'nearest',
    reverse: points.some((point, index) => index > 0 && point.srcTime < points[index - 1].srcTime),
    audioFollow: value.audioFollow === true,
    keyframes: points,
  };
}

function segmentOf(remap, index) {
  const left = remap.keyframes[index];
  const right = remap.keyframes[index + 1];
  const width = Math.max(EPSILON, right.outTime - left.outTime);
  const inDy = clamp(right.inHandle.dy, right.srcTime - (right.sourceLength ?? 0), right.srcTime);
  const outDy = clamp(left.outHandle.dy, -left.srcTime, (right.sourceLength ?? 0) - left.srcTime);
  return {
    p0: { x: left.outTime, y: left.srcTime },
    p3: { x: right.outTime, y: right.srcTime },
    c1: left.outType === 'bezier'
      ? { x: left.outTime + clamp(left.outHandle.dx, 0, width), y: clamp(left.srcTime + outDy, 0, right.sourceLength ?? left.srcTime) }
      : { x: left.outTime, y: left.srcTime },
    c2: right.inType === 'bezier'
      ? { x: right.outTime - clamp(right.inHandle.dx, 0, width), y: clamp(right.srcTime - inDy, 0, right.sourceLength ?? right.srcTime) }
      : { x: right.outTime, y: right.srcTime },
  };
}

function bezierPoint(segment, u) {
  const v = 1 - u;
  const a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
  return { x: a * segment.p0.x + b * segment.c1.x + c * segment.c2.x + d * segment.p3.x, y: a * segment.p0.y + b * segment.c1.y + c * segment.c2.y + d * segment.p3.y };
}

function bezierTangent(segment, u) {
  const v = 1 - u;
  return {
    x: 3 * v * v * (segment.c1.x - segment.p0.x) + 6 * v * u * (segment.c2.x - segment.c1.x) + 3 * u * u * (segment.p3.x - segment.c2.x),
    y: 3 * v * v * (segment.c1.y - segment.p0.y) + 6 * v * u * (segment.c2.y - segment.c1.y) + 3 * u * u * (segment.p3.y - segment.c2.y),
  };
}

function solveU(segment, outTime) {
  if (outTime <= segment.p0.x) return 0;
  if (outTime >= segment.p3.x) return 1;
  let low = 0, high = 1;
  for (let index = 0; index < 32; index += 1) {
    const middle = (low + high) / 2;
    if (bezierPoint(segment, middle).x < outTime) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

function tangentSpeed(segment, u) {
  if (Math.abs(segment.p3.y - segment.p0.y) < 1e-12) return 0;
  const tangent = bezierTangent(segment, u);
  if (Math.abs(tangent.x) > 1e-9) return tangent.y / tangent.x;
  const delta = 1e-6;
  const a = bezierPoint(segment, clamp(u - delta, 0, 1));
  const b = bezierPoint(segment, clamp(u + delta, 0, 1));
  return Math.abs(b.x - a.x) > 1e-12 ? (b.y - a.y) / (b.x - a.x) : 0;
}

export function sampleTimeRemap(value, outTime, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  if (!remap.enable) return { srcTime: clamp(outTime, 0, sourceLength), speedPercent: 100 };
  const points = remap.keyframes;
  let index = points.length - 2;
  for (let i = 0; i < points.length - 1; i += 1) {
    if (outTime <= points[i + 1].outTime) { index = i; break; }
  }
  const segment = segmentOf({ ...remap, keyframes: points.map((point) => ({ ...point, sourceLength })) }, index);
  const u = solveU(segment, outTime);
  const sampled = bezierPoint(segment, u);
  const outside = outTime < points[0].outTime || outTime > points.at(-1).outTime;
  const speed = tangentSpeed(segment, outTime < points[0].outTime ? 0 : u);
  return {
    srcTime: clamp(outside ? sampled.y + (outTime - (outTime < points[0].outTime ? points[0].outTime : points.at(-1).outTime)) * speed : sampled.y, 0, sourceLength),
    speedPercent: clamp(speed * 100, -1e8, 1e8),
  };
}

export function timeRemapDuration(value, sourceLength) {
  const raw = value?.keyframes;
  if (!Array.isArray(raw)) return 0;
  const points = raw.map(cleanPoint).filter(Boolean);
  if (points.length < 2) return 0;
  const length = finite(sourceLength) && sourceLength >= 0
    ? sourceLength : Math.max(EPSILON, ...points.map((point) => point.srcTime));
  const remap = normalizeTimeRemap(value, length);
  return Math.max(0, remap.keyframes.at(-1).outTime - remap.keyframes[0].outTime);
}

export function timeRemapAtSource(value, sourceTime, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const target = clamp(sourceTime, 0, sourceLength);
  const points = remap.keyframes;
  for (let index = 0; index < points.length - 1; index += 1) {
    const segment = segmentOf({ ...remap, keyframes: points.map((point) => ({ ...point, sourceLength })) }, index);
    const low = Math.min(segment.p0.y, segment.p3.y), high = Math.max(segment.p0.y, segment.p3.y);
    if (target < low - 1e-9 || target > high + 1e-9) continue;
    let a = segment.p0.x, b = segment.p3.x;
    const rising = segment.p3.y >= segment.p0.y;
    for (let step = 0; step < 36; step += 1) {
      const middle = (a + b) / 2;
      const y = bezierPoint(segment, solveU(segment, middle)).y;
      if ((y < target) === rising) a = middle;
      else b = middle;
    }
    return (a + b) / 2;
  }
  const sample = sampleTimeRemap(remap, target >= points.at(-1).srcTime ? points.at(-1).outTime : points[0].outTime, sourceLength);
  const speed = sample.speedPercent / 100;
  if (Math.abs(speed) < 1e-9) return target >= points.at(-1).srcTime ? points.at(-1).outTime : points[0].outTime;
  return clamp((target >= points.at(-1).srcTime ? points.at(-1).outTime : points[0].outTime) + (target - (target >= points.at(-1).srcTime ? points.at(-1).srcTime : points[0].srcTime)) / speed, 0, timeRemapDuration(remap));
}

/** Maximum source-time error of the piecewise-linear audio approximation (1 ms, half film.html's time precision). */
export const TIME_REMAP_AUDIO_SOURCE_EPSILON = 0.001;

/**
 * An output-to-source remap as adjacent constant-rate audio sections. `from`/`to` are source-local seconds, `at` is
 * film-local output time, `length` is output duration and `speed` is signed source seconds per output second. A zero
 * speed holds one source sample. `offset` and optional `duration` crop the output clock, never the source trim.
 *
 * Editors and FFmpeg's atempo cannot carry a cubic (or reverse/frozen motion) directly. Approximate each cubic chord by
 * chords whose sampled source-time error is at most `sourceTolerance`; output boundaries and total duration stay exact.
 * Preview samples the original shared curve, so this is the bounded export/NLE representation of that same mapping.
 *
 * @param {unknown} value @param {number} sourceLength
 * @param {{ offset?: number, duration?: number, sourceTolerance?: number }} [options]
 */
export function timeRemapAudioSegments(value, sourceLength, options = {}) {
  if (!finite(sourceLength) || sourceLength <= 0) throw new Error('time remap audio needs a positive finite source length.');
  const offset = options.offset ?? 0;
  const tolerance = options.sourceTolerance ?? TIME_REMAP_AUDIO_SOURCE_EPSILON;
  if (!finite(offset) || offset < 0) throw new Error('time remap audio offset has to be a non-negative finite number.');
  if (!finite(tolerance) || tolerance <= 0) throw new Error('time remap audio sourceTolerance has to be a positive finite number.');
  const remap = normalizeTimeRemap(value, sourceLength);
  const endOfRemap = remap.enable ? timeRemapDuration(remap) : sourceLength;
  const wantedEnd = options.duration == null ? endOfRemap : offset + options.duration;
  if (!finite(wantedEnd)) throw new Error('time remap audio duration has to be finite.');
  const start = Math.min(offset, endOfRemap);
  const end = Math.min(wantedEnd, endOfRemap);
  if (!(end > start)) return [];
  const sourceAtOutput = (outTime) => sampleTimeRemap(remap, outTime, sourceLength).srcTime;
  /** @type {{ from: number, to: number, at: number, length: number, speed: number }[]} */
  const parts = [];
  const append = (a, b, sourceA, sourceB) => {
    if (!(b > a)) return;
    const delta = sourceB - sourceA;
    /* Exact holds need a sample loop, not an infinite/zero atempo. Do not snap merely slow motion into a hold. */
    const speed = Math.abs(delta) <= 1e-12 ? 0 : delta / (b - a);
    parts.push({ from: sourceA, to: speed === 0 ? sourceA : sourceB, at: a - start, length: b - a, speed });
  };
  const approximate = (a, b, sourceA, sourceB, depth) => {
    let error = 0;
    for (let step = 1; step < 8; step += 1) {
      const fraction = step / 8;
      const outTime = a + (b - a) * fraction;
      error = Math.max(error, Math.abs(sourceA + (sourceB - sourceA) * fraction - sourceAtOutput(outTime)));
    }
    if (error <= tolerance || depth >= 24 || b - a <= 1e-6) { append(a, b, sourceA, sourceB); return; }
    const middle = (a + b) / 2;
    const sourceMiddle = sourceAtOutput(middle);
    approximate(a, middle, sourceA, sourceMiddle, depth + 1);
    approximate(middle, b, sourceMiddle, sourceB, depth + 1);
  };
  /* Keep keyframe joins as section boundaries: their one-sided rates may differ even when the chord is exact. */
  let a = start;
  let sourceA = sourceAtOutput(a);
  for (const point of remap.keyframes.slice(1)) {
    const b = Math.min(point.outTime, end);
    if (!(b > a)) continue;
    const sourceB = sourceAtOutput(b);
    approximate(a, b, sourceA, sourceB, 0);
    a = b;
    sourceA = sourceB;
    if (a >= end) break;
  }
  return parts;
}

/**
 * The ordered source-local range visited by an output-clock window, including cubic extrema and held-edge
 * extrapolation. Reverse playback still returns `{ from: low, to: high }`, suitable for a clip's source trim.
 *
 * @param {unknown} value @param {number} outFrom @param {number} outTo @param {number} sourceLength
 */
export function timeRemapSourceRange(value, outFrom, outTo, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const from = finite(outFrom) ? outFrom : 0;
  const to = finite(outTo) ? outTo : from;
  if (!(to > from)) return null;
  if (!remap.enable) {
    const a = clamp(from, 0, sourceLength);
    const b = clamp(to, 0, sourceLength);
    return { from: millis(Math.min(a, b)), to: millis(Math.max(a, b)) };
  }
  const duration = timeRemapDuration(remap);
  const first = remap.keyframes[0];
  const last = remap.keyframes.at(-1);
  const headRate = sampleTimeRemap(remap, 0, sourceLength).speedPercent / 100;
  const tailRate = sampleTimeRemap(remap, duration, sourceLength).speedPercent / 100;
  const sourceAt = (outTime) => outTime < 0 ? first.srcTime + outTime * headRate
    : outTime > duration ? last.srcTime + (outTime - duration) * tailRate
      : sampleTimeRemap(remap, outTime, sourceLength).srcTime;
  let low = Infinity;
  let high = -Infinity;
  const add = (sourceTime) => { low = Math.min(low, sourceTime); high = Math.max(high, sourceTime); };
  add(sourceAt(from));
  add(sourceAt(to));
  const a = clamp(from, 0, duration);
  const b = clamp(to, 0, duration);
  for (let index = 0; index < remap.keyframes.length - 1; index += 1) {
    const left = remap.keyframes[index];
    const right = remap.keyframes[index + 1];
    if (right.outTime < a || left.outTime > b) continue;
    const segment = segmentOf({ ...remap, keyframes: remap.keyframes.map((point) => ({ ...point, sourceLength })) }, index);
    const u0 = solveU(segment, Math.max(a, left.outTime));
    const u1 = solveU(segment, Math.min(b, right.outTime));
    add(bezierPoint(segment, u0).y);
    add(bezierPoint(segment, u1).y);
    /* Interior extrema of the cubic's source coordinate: derivative = 3A·u² + 6B·u + 3C. */
    const qa = -segment.p0.y + 3 * segment.c1.y - 3 * segment.c2.y + segment.p3.y;
    const qb = segment.p0.y - 2 * segment.c1.y + segment.c2.y;
    const qc = segment.c1.y - segment.p0.y;
    const roots = [];
    if (Math.abs(qa) < 1e-12) {
      if (Math.abs(qb) >= 1e-12) roots.push(-qc / (2 * qb));
    } else {
      const discriminant = qb * qb - qa * qc;
      if (discriminant >= 0) {
        const root = Math.sqrt(discriminant);
        roots.push((-qb - root) / qa, (-qb + root) / qa);
      }
    }
    for (const u of roots) if (u > u0 + 1e-9 && u < u1 - 1e-9) add(bezierPoint(segment, u).y);
  }
  return { from: millis(low), to: millis(high) };
}

/**
 * Keep an output-clock window of a remap and rebase both clocks to zero. Cubic segments are subdivided with de
 * Casteljau's algorithm, so a cut preserves the original output-to-source curve rather than replacing it by a chord.
 * Source coordinates are local to the lowest source time in the cut, so reverse and non-monotone slices stay non-negative.
 *
 * @param {unknown} value @param {number} outFrom @param {number} outTo @param {number} sourceLength
 */
export function cropTimeRemap(value, outFrom, outTo, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const duration = remap.enable ? timeRemapDuration(remap) : sourceLength;
  const from = finite(outFrom) ? outFrom : 0;
  const to = finite(outTo) ? outTo : from;
  if (!(to > from)) return null;
  if (!remap.enable) return { ...makeTimeRemap(to - from), ...remap, enable: false, keyframes: makeTimeRemap(to - from).keyframes };
  const first = remap.keyframes[0];
  const last = remap.keyframes.at(-1);
  const headRate = sampleTimeRemap(remap, 0, sourceLength).speedPercent / 100;
  const tailRate = sampleTimeRemap(remap, duration, sourceLength).speedPercent / 100;
  const sourceAt = (outTime) => outTime < 0 ? first.srcTime + outTime * headRate
    : outTime > duration ? last.srcTime + (outTime - duration) * tailRate
      : sampleTimeRemap(remap, outTime, sourceLength).srcTime;
  const sourceFrom = millis(sourceAt(from));
  const sourceTo = millis(sourceAt(to));
  const a = clamp(from, 0, duration);
  const b = clamp(to, 0, duration);
  const points = [];
  const add = (point) => {
    if (point.outTime >= from - 1e-9 && point.outTime <= to + 1e-9) points.push(point);
  };
  const split = (segment, u) => {
    const a = { x: segment.p0.x + (segment.c1.x - segment.p0.x) * u, y: segment.p0.y + (segment.c1.y - segment.p0.y) * u };
    const b = { x: segment.c1.x + (segment.c2.x - segment.c1.x) * u, y: segment.c1.y + (segment.c2.y - segment.c1.y) * u };
    const c = { x: segment.c2.x + (segment.p3.x - segment.c2.x) * u, y: segment.c2.y + (segment.p3.y - segment.c2.y) * u };
    const d = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
    const e = { x: b.x + (c.x - b.x) * u, y: b.y + (c.y - b.y) * u };
    const f = { x: d.x + (e.x - d.x) * u, y: d.y + (e.y - d.y) * u };
    return {
      left: { p0: segment.p0, c1: a, c2: d, p3: f },
      right: { p0: f, c1: e, c2: c, p3: segment.p3 },
    };
  };
  const curved = (segment) => segment.p0.x !== segment.c1.x || segment.p0.y !== segment.c1.y
    || segment.p3.x !== segment.c2.x || segment.p3.y !== segment.c2.y;
  for (let index = 0; index < remap.keyframes.length - 1; index += 1) {
    const left = remap.keyframes[index];
    const right = remap.keyframes[index + 1];
    if (right.outTime < a || left.outTime > b) continue;
    let segment = segmentOf({ ...remap, keyframes: remap.keyframes.map((point) => ({ ...point, sourceLength })) }, index);
    if (left.outTime >= a) add({ ...left, inHandle: { ...left.inHandle }, outHandle: { ...left.outHandle } });
    let first = null;
    if (a > left.outTime + 1e-9 && a < right.outTime - 1e-9) {
      const part = split(segment, solveU(segment, a)).right;
      first = {
        id: newId(), outTime: part.p0.x, srcTime: part.p0.y,
        inHandle: { dx: 0, dy: 0 }, outHandle: { dx: part.c1.x - part.p0.x, dy: part.c1.y - part.p0.y },
        inType: 'linear', outType: curved(part) ? 'bezier' : 'linear',
      };
      segment = part;
    }
    if (b > left.outTime + 1e-9 && b < right.outTime - 1e-9) {
      const part = split(segment, solveU(segment, b)).left;
      if (first) {
        first.outHandle = { dx: part.c1.x - part.p0.x, dy: part.c1.y - part.p0.y };
        first.outType = curved(part) ? 'bezier' : 'linear';
      }
      if (first) add(first);
      add({
        id: newId(), outTime: part.p3.x, srcTime: part.p3.y,
        inHandle: { dx: part.p3.x - part.c2.x, dy: part.p3.y - part.c2.y }, outHandle: { dx: 0, dy: 0 },
        inType: curved(part) ? 'bezier' : 'linear', outType: 'linear',
      });
    } else if (first) add(first);
    if (right.outTime <= b + 1e-9 && right.outTime >= a - 1e-9) {
      add({ ...right, inHandle: { ...right.inHandle }, outHandle: { ...right.outHandle } });
    }
  }
  if (from < 0 || from > duration) add({
    id: newId(), outTime: from, srcTime: sourceFrom,
    inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear',
  });
  if (to < 0 || to > duration) add({
    id: newId(), outTime: to, srcTime: sourceTo,
    inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear',
  });
  points.sort((a, b) => a.outTime - b.outTime);
  const unique = points.filter((point, index) => index === 0 || Math.abs(point.outTime - points[index - 1].outTime) > 1e-9);
  const range = timeRemapSourceRange(remap, from, to, sourceLength);
  if (!range) return null;
  const sourceOrigin = range.from;
  const rebased = unique.map((point) => ({
    ...point,
    outTime: point.outTime - from,
    srcTime: point.srcTime - sourceOrigin,
  }));
  const localLength = Math.max(EPSILON, range.to - range.from, ...rebased.map((point) => point.srcTime));
  return normalizeTimeRemap({ ...remap, keyframes: rebased }, localLength);
}

export function addTimeRemapPoint(value, outTime, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  if (remap.keyframes.length >= MAX_POINTS || outTime <= 0 || outTime >= timeRemapDuration(remap)) return remap;
  const srcTime = sampleTimeRemap(remap, outTime, sourceLength).srcTime;
  remap.keyframes.push({ id: newId(), outTime: millis(outTime), srcTime: millis(srcTime), inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' });
  return normalizeTimeRemap(remap, sourceLength);
}

export function moveTimeRemapPoint(value, index, patch, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const point = remap.keyframes[index];
  if (!point) return remap;
  const before = remap.keyframes[index - 1];
  const after = remap.keyframes[index + 1];
  const low = before ? before.outTime + EPSILON : 0;
  const high = after ? after.outTime - EPSILON : Number.POSITIVE_INFINITY;
  point.outTime = millis(clamp(finite(patch.outTime) ? patch.outTime : point.outTime, low, high));
  point.srcTime = clamp(millis(finite(patch.srcTime) ? patch.srcTime : point.srcTime), 0, sourceLength);
  return normalizeTimeRemap(remap, sourceLength);
}

export function moveTimeRemapHandle(value, index, side, offset, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const point = remap.keyframes[index];
  if (!point || (side !== 'in' && side !== 'out')) return remap;
  const neighbour = side === 'in' ? remap.keyframes[index - 1] : remap.keyframes[index + 1];
  if (!neighbour) return remap;
  const width = Math.abs(point.outTime - neighbour.outTime);
  const dx = clamp(finite(offset?.dx) ? offset.dx : 0, 0, width);
  const dy = finite(offset?.dy) ? offset.dy : 0;
  const handle = side === 'in'
    ? { dx, dy: clamp(dy, point.srcTime - sourceLength, point.srcTime) }
    : { dx, dy: clamp(dy, -point.srcTime, sourceLength - point.srcTime) };
  point[`${side}Handle`] = handle;
  point[`${side}Type`] = dx > 0 || dy !== 0 ? 'bezier' : 'linear';
  return normalizeTimeRemap(remap, sourceLength);
}

function clipboardPoint(raw, index) {
  if (!raw || typeof raw.id !== 'string' || !raw.id
    || !raw.inHandle || !finite(raw.inHandle.dx) || !finite(raw.inHandle.dy)
    || !raw.outHandle || !finite(raw.outHandle.dx) || !finite(raw.outHandle.dy)
    || !['linear', 'bezier'].includes(raw.inType) || !['linear', 'bezier'].includes(raw.outType)) return null;
  return cleanPoint(raw, index);
}

function clipboardPoints(payload) {
  if (!payload || typeof payload !== 'object' || payload.version !== 1
    || !finite(payload.sourceLength) || payload.sourceLength <= 0
    || !Array.isArray(payload.keyframes) || !payload.keyframes.length || payload.keyframes.length > MAX_POINTS) return null;
  const points = payload.keyframes.map(clipboardPoint);
  return points.some((point) => !point) ? null : points.sort((a, b) => a.outTime - b.outTime);
}

function scaleClipboardPoint(point, ratio) {
  return {
    ...point,
    srcTime: point.srcTime * ratio,
    inHandle: { dx: point.inHandle.dx, dy: point.inHandle.dy * ratio },
    outHandle: { dx: point.outHandle.dx, dy: point.outHandle.dy * ratio },
  };
}

export function copyTimeRemapPoints(value, ids, sourceLength) {
  if (!Array.isArray(ids) || !ids.length || !finite(sourceLength) || sourceLength <= 0) return null;
  const selected = new Set(ids);
  const keyframes = normalizeTimeRemap(value, sourceLength).keyframes.filter((point) => selected.has(point.id));
  if (!keyframes.length) return null;
  return { version: 1, sourceLength, keyframes };
}

export function pasteTimeRemapPoints(value, payload, sourceLength, options = {}) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const points = clipboardPoints(payload);
  if (!points) return { remap, addedIds: [] };
  const ratio = sourceLength / payload.sourceLength;
  const firstOutTime = points[0].outTime;
  const shift = finite(options?.atOutTime) ? options.atOutTime - firstOutTime : 0;
  const end = timeRemapDuration(remap);
  const occupied = new Set(remap.keyframes.map((point) => point.outTime));
  const addedIds = [];
  for (const point of points) {
    if (remap.keyframes.length >= MAX_POINTS) break;
    const outTime = millis(point.outTime + shift);
    if (outTime <= 0 || outTime >= end || occupied.has(outTime)) continue;
    const id = newId();
    remap.keyframes.push({ ...scaleClipboardPoint(point, ratio), id, outTime });
    occupied.add(outTime);
    addedIds.push(id);
  }
  return { remap: normalizeTimeRemap(remap, sourceLength), addedIds };
}

export function copyTimeRemap(value, sourceLength) {
  if (!finite(sourceLength) || sourceLength <= 0) return null;
  return { version: 1, sourceLength, ...normalizeTimeRemap(value, sourceLength) };
}

export function pasteTimeRemap(value, payload, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const points = clipboardPoints(payload);
  if (!points || typeof payload.clipId !== 'string' || typeof payload.enable !== 'boolean'
    || typeof payload.reverse !== 'boolean' || typeof payload.audioFollow !== 'boolean'
    || !['nearest', 'blend', 'optical'].includes(payload.interpMode)) return remap;
  const ratio = sourceLength / payload.sourceLength;
  const keyframes = points.map((point) => ({ ...scaleClipboardPoint(point, ratio), id: newId() }));
  return normalizeTimeRemap({ ...payload, clipId: remap.clipId, keyframes }, sourceLength);
}

export function resetTimeRemap(value, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  return normalizeTimeRemap({ ...remap, keyframes: makeTimeRemap(sourceLength).keyframes }, sourceLength);
}

export function resetTimeRemapSegment(value, index, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const left = remap.keyframes[index];
  const right = remap.keyframes[index + 1];
  if (!Number.isInteger(index) || !left || !right) return remap;
  left.outHandle = { dx: 0, dy: 0 };
  left.outType = 'linear';
  right.inHandle = { dx: 0, dy: 0 };
  right.inType = 'linear';
  return normalizeTimeRemap(remap, sourceLength);
}

export function removeTimeRemapPoints(value, ids, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const removed = new Set(ids);
  const kept = remap.keyframes.filter((point, index) => index === 0 || index === remap.keyframes.length - 1 || !removed.has(point.id));
  for (let index = 1; index < kept.length - 1; index += 1) {
    if (removed.has(remap.keyframes[index - 1]?.id) || removed.has(remap.keyframes[index + 1]?.id)) {
      kept[index - 1].outType = 'linear';
      kept[index - 1].outHandle = { dx: 0, dy: 0 };
      kept[index].inType = 'linear';
      kept[index].inHandle = { dx: 0, dy: 0 };
    }
  }
  remap.keyframes = kept;
  return normalizeTimeRemap(remap, sourceLength);
}

/**
 * The same curve played the other way: every point's source second mirrored inside the window the curve already uses,
 * its handles turned with it, `outTime` left where it is — so the clip keeps the length it has on the film.
 *
 * It is a switch, not a drift: mirroring twice is the remap it was, to the millisecond. The `reverse` flag is not copied
 * but read again from the mirrored points, as `normalizeTimeRemap` always does.
 *
 * @param {ClipTimeRemap} value
 * @param {number} sourceLength the clip's source second the point's `srcTime` counts to
 * @returns {ClipTimeRemap}
 */
export function reverseTimeRemap(value, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const length = Math.max(EPSILON, finite(sourceLength) ? sourceLength : 1);
  const points = remap.keyframes;
  const low = Math.min(...points.map((point) => point.srcTime));
  const high = Math.max(...points.map((point) => point.srcTime));
  const mirror = (second) => clamp(millis(low + high - second), 0, length);
  return normalizeTimeRemap({
    ...remap,
    keyframes: points.map((point) => ({
      ...point,
      srcTime: mirror(point.srcTime),
      /* x (out time) is untouched and only y is turned over: the handles keep their sides and their dx, their dy flips */
      inHandle: { dx: point.inHandle.dx, dy: -point.inHandle.dy },
      outHandle: { dx: point.outHandle.dx, dy: -point.outHandle.dy },
    })),
  }, sourceLength);
}

/**
 * A clip played backwards from its end to its start: the remap an editor's Reverse switch writes on a clip that had no
 * mapping of its own. Its length on the film is the clip's, and its sound is turned with its picture when asked to.
 *
 * @param {number} sourceLength
 * @param {{ speed?: number, clipId?: string, audioFollow?: boolean, interpMode?: 'nearest' | 'blend' | 'optical' }} [options]
 * @returns {ClipTimeRemap}
 */
export function makeReverseTimeRemap(sourceLength, options = {}) {
  const straight = makeTimeRemap(sourceLength, finite(options.speed) && options.speed > 0 ? options.speed : 1);
  const reversed = reverseTimeRemap(straight, sourceLength);
  return {
    ...reversed,
    clipId: typeof options.clipId === 'string' ? options.clipId : '',
    audioFollow: options.audioFollow !== false,
    interpMode: ['nearest', 'blend', 'optical'].includes(options.interpMode) ? options.interpMode : 'nearest',
  };
}
