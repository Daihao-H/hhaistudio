import { normalizeTimeRemap } from './time-remap.mjs';

let nextId = 0;
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** Preset templates describe output-to-source curves, never animated speed values. */
export const TIME_REMAP_PRESETS = Object.freeze([
  Object.freeze({ id: 'linear', label: 'Linear', description: 'Constant speed across the current output duration.' }),
  Object.freeze({ id: 'easeInSlowToFast', label: 'Ease in', description: 'Source speed rises from slow to fast.' }),
  Object.freeze({ id: 'easeOutFastToSlow', label: 'Ease out', description: 'Source speed falls from fast to slow.' }),
  Object.freeze({ id: 'sCarpet', label: 'S carpet', description: 'Fast, slow, then fast motion.' }),
  Object.freeze({ id: 'freezeHold', label: 'Freeze hold', description: 'A horizontal hold followed by a fast advance.' }),
]);

function freshIds(count, reserved) {
  const ids = [];
  while (ids.length < count) {
    const id = globalThis.crypto?.randomUUID?.()
      ?? `remap-enhancement-${Date.now().toString(36)}-${(nextId += 1)}`;
    if (!id || reserved.has(id)) continue;
    reserved.add(id);
    ids.push(id);
  }
  return ids;
}

function point(id, outTime, srcTime, extra = {}) {
  return {
    id, outTime, srcTime, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 },
    inType: 'linear', outType: 'linear', ...extra,
  };
}

export function applyTimeRemapPreset(value, presetId, sourceLength, outputLength = sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const length = Math.max(0.001, finite(sourceLength) ? sourceLength : 1);
  const duration = Math.max(0.001, finite(outputLength) && outputLength > 0 ? outputLength : length);
  if (!TIME_REMAP_PRESETS.some(({ id }) => id === presetId)) return remap;
  const count = presetId === 'sCarpet' ? (duration >= 0.002 ? 3 : 2)
    : presetId === 'freezeHold' ? (duration >= 0.003 ? 4 : 2) : 2;
  const ids = freshIds(count, new Set(remap.keyframes.map(({ id }) => id)));
  const start = ids[0];
  const end = ids.at(-1);
  let keyframes = [point(start, 0, 0), point(end, duration, length)];
  if (presetId === 'easeInSlowToFast') {
    keyframes = [
      point(start, 0, 0, { outType: 'bezier', outHandle: { dx: 0.42 * duration, dy: 0 } }),
      point(end, duration, length, { inType: 'bezier', inHandle: { dx: 0.42 * duration, dy: length } }),
    ];
  } else if (presetId === 'easeOutFastToSlow') {
    keyframes = [
      point(start, 0, 0, { outType: 'bezier', outHandle: { dx: 0.42 * duration, dy: length } }),
      point(end, duration, length, { inType: 'bezier', inHandle: { dx: 0.42 * duration, dy: 0 } }),
    ];
  } else if (presetId === 'sCarpet' && ids.length === 2) {
    keyframes = [
      point(start, 0, 0, { outType: 'bezier', outHandle: { dx: 0.2 * duration, dy: 0.4 * length } }),
      point(end, duration, length, { inType: 'bezier', inHandle: { dx: 0.2 * duration, dy: 0.4 * length } }),
    ];
  } else if (presetId === 'sCarpet') {
    const middle = ids[1];
    const dx = duration / 6;
    keyframes = [
      point(start, 0, 0, { outType: 'bezier', outHandle: { dx, dy: 1.4 * dx } }),
      point(middle, duration / 2, 0.3 * length, {
        inType: 'bezier', inHandle: { dx, dy: 0.3 * dx },
        outType: 'bezier', outHandle: { dx, dy: 0.3 * dx },
      }),
      point(end, duration, length, { inType: 'bezier', inHandle: { dx, dy: 1.4 * dx } }),
    ];
  } else if (presetId === 'freezeHold' && ids.length === 4) {
    const holdStart = ids[1];
    const holdEnd = ids[2];
    keyframes = [
      point(start, 0, 0),
      point(holdStart, 0.4 * duration, 0.4 * length),
      point(holdEnd, 0.8 * duration, 0.4 * length),
      point(end, duration, length),
    ];
  }
  return normalizeTimeRemap({ ...remap, enable: true, keyframes }, length);
}

/**
 * Give each interior join one shared source/output slope. `handleRatio` controls how much of each adjacent output
 * interval its tangent spans; endpoint positions and outer tangents are deliberately untouched.
 */
export function smoothTimeRemapHandles(value, sourceLength, options = {}) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const ratio = clamp(finite(options?.handleRatio) ? options.handleRatio : 1 / 3, 0.001, 1);
  for (let index = 1; index < remap.keyframes.length - 1; index += 1) {
    const before = remap.keyframes[index - 1];
    const point = remap.keyframes[index];
    const after = remap.keyframes[index + 1];
    const leftWidth = point.outTime - before.outTime;
    const rightWidth = after.outTime - point.outTime;
    const leftSlope = (point.srcTime - before.srcTime) / leftWidth;
    const rightSlope = (after.srcTime - point.srcTime) / rightWidth;
    let slope = (leftSlope + rightSlope) / 2;
    // A shared tangent must fit both chords; opposite-sign chords can only join continuously at a hold.
    if (leftSlope * rightSlope <= 0) slope = 0;
    else slope = Math.sign(leftSlope) * Math.min(Math.abs(slope), Math.abs(leftSlope), Math.abs(rightSlope));
    const inDx = leftWidth * ratio;
    const outDx = rightWidth * ratio;
    point.inHandle = { dx: inDx, dy: inDx * slope };
    point.outHandle = { dx: outDx, dy: outDx * slope };
    point.inType = 'bezier';
    point.outType = 'bezier';
  }
  return normalizeTimeRemap(remap, sourceLength);
}

const MAX_OUT_MS = Number.MAX_SAFE_INTEGER;
const toMillis = (value) => Math.round(value * 1000);
const fromMillis = (value) => value / 1000;

/** Move selected points as one constrained translation; normalization keeps the first point at output zero. */
export function moveTimeRemapPoints(value, ids, deltaOutTime, deltaSrcTime, sourceLength) {
  const remap = normalizeTimeRemap(value, sourceLength);
  const selected = new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
  const indexes = remap.keyframes.flatMap((point, index) => selected.has(point.id) ? [index] : []);
  if (!indexes.length || !finite(deltaOutTime) || !finite(deltaSrcTime)) return remap;
  const length = Math.max(0.001, finite(sourceLength) ? sourceLength : 1);
  const points = remap.keyframes;
  const selectedPoints = indexes.map((index) => points[index]);
  const minSource = Math.min(...selectedPoints.map(({ srcTime }) => srcTime));
  const maxSource = Math.max(...selectedPoints.map(({ srcTime }) => srcTime));
  const sourceDelta = clamp(deltaSrcTime, -minSource, length - maxSource);
  for (const point of selectedPoints) {
    point.srcTime = clamp(fromMillis(toMillis(point.srcTime + sourceDelta)), 0, length);
  }

  const outputDelta = clamp(toMillis(deltaOutTime), -MAX_OUT_MS, MAX_OUT_MS);
  let lowShift = -MAX_OUT_MS;
  let highShift = MAX_OUT_MS;
  for (let cursor = 1; cursor < points.length;) {
    if (!selected.has(points[cursor].id)) { cursor += 1; continue; }
    const start = cursor;
    while (cursor < points.length && selected.has(points[cursor].id)) cursor += 1;
    const end = cursor - 1;
    const before = points[start - 1];
    const after = points[end + 1];
    const low = before ? toMillis(before.outTime) + 1 : 0;
    const high = after ? toMillis(after.outTime) - 1 : MAX_OUT_MS;
    lowShift = Math.max(lowShift, low - toMillis(points[start].outTime));
    highShift = Math.min(highShift, high - toMillis(points[end].outTime));
  }
  // Disjoint runs share one translation so a neighbour cannot change selected spacing.
  const shift = clamp(outputDelta, lowShift, Math.max(lowShift, highShift));
  for (const index of indexes) {
    points[index].outTime = fromMillis(clamp(toMillis(points[index].outTime) + shift, 0, MAX_OUT_MS));
  }
  return normalizeTimeRemap(remap, sourceLength);
}
