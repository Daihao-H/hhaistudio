import { sampleTimeRemap } from './time-remap.mjs';

const TIME_EPSILON = 1e-9;
const MODES = new Set(['nearest', 'blend', 'optical']);
const isFinite = (value) => typeof value === 'number' && Number.isFinite(value);
const isRecord = (value) => value !== null && typeof value === 'object';
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** @param {unknown} value @returns {value is Record<string, any>} */
function record(value) {
  return isRecord(value) && !Array.isArray(value);
}

/**
 * Copy, sort and deduplicate decoded frames without changing the caller's table. A duplicate PTS keeps the later
 * decoded ordinal; malformed entries are dropped. Negative PTS are allowed because source-file timestamps may be
 * negative even though clip-local remap coordinates are not.
 * @param {unknown} value
 */
function normalizeFrameTable(value) {
  if (!Array.isArray(value)) return { frames: [], tableValid: false };
  const frames = [];
  for (const entry of value) {
    if (!record(entry)) continue;
    const { frame, time, duration } = entry;
    if (!Number.isSafeInteger(frame) || frame < 0 || !isFinite(time) || !isFinite(duration) || duration <= 0) continue;
    frames.push({ frame, time, duration });
  }
  frames.sort((a, b) => a.time - b.time || a.frame - b.frame);
  const unique = [];
  for (const entry of frames) {
    const previous = unique.at(-1);
    if (previous && previous.time === entry.time) unique[unique.length - 1] = entry;
    else unique.push(entry);
  }
  const valid = value.valid;
  const nominalFps = value.nominalFps;
  const metadataValid = (valid === undefined || typeof valid === 'boolean')
    && (nominalFps === undefined || (isFinite(nominalFps) && nominalFps > 0))
    && valid !== false;
  return { frames: unique, tableValid: true, metadataValid };
}

/** @param {number} value @param {number} low @param {number} high */
function blendFraction(value, low, high) {
  const width = high - low;
  const position = value - low;
  if (isFinite(width) && isFinite(position)) return clamp(position / width, 0, 1);
  const scale = Math.max(Math.abs(value), Math.abs(low), Math.abs(high), 1);
  const scaled = ((value / scale) - (low / scale)) / ((high / scale) - (low / scale));
  return isFinite(scaled) ? clamp(scaled, 0, 1) : 0;
}

/**
 * Select actual decoded frames around a source-file PTS. At the held tail there is no later decoded frame, so both
 * neighbors collapse to the last frame. Exact PTS matches similarly collapse to one frame.
 * @param {ReturnType<typeof normalizeFrameTable>['frames']} frames
 * @param {number} lookup
 */
function selectFrames(frames, lookup) {
  if (!frames.length) return { nearest: null, prev: null, next: null, mix: 0 };
  let low = 0;
  let high = frames.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (frames[middle].time < lookup) low = middle + 1;
    else high = middle;
  }
  if (low < frames.length && Math.abs(frames[low].time - lookup) <= TIME_EPSILON) {
    const exact = frames[low];
    return { nearest: exact, prev: exact, next: exact, mix: 0 };
  }
  if (low === 0) {
    const first = frames[0];
    return { nearest: first, prev: first, next: first, mix: 0 };
  }
  if (low === frames.length) {
    const last = frames.at(-1);
    return { nearest: last, prev: last, next: last, mix: 0 };
  }
  const prev = frames[low - 1];
  const next = frames[low];
  const mix = blendFraction(lookup, prev.time, next.time);
  return { nearest: mix < 0.5 ? prev : next, prev, next, mix };
}

/**
 * Plan one output picture frame. `span` is the wrapper form; `span.outTime` is contextual only, while the picture
 * clock is `outFrame / fps`, or an exact `options.outTime` for an arbitrary preview sample. Source offsets affect
 * frame-table lookup, never the returned clip-local `y`.
 *
 * @param {{ outTime: number, sourceLength: number, remap: import('./time-remap.d.mts').ClipTimeRemap | null }} span
 * @param {number} outFrame
 * @param {number} fps
 * @param {readonly { frame: number, time: number, duration: number }[] & { nominalFps?: number, valid?: boolean }} frameTable
 * @param {{ sourceOffset?: number, opticalAvailable?: boolean, outTime?: number }} [options]
 */
export function planRemapFrame(span, outFrame, fps, frameTable, options = {}) {
  const input = record(span) ? span : {};
  const sourceLengthValid = isFinite(input.sourceLength) && input.sourceLength >= 0;
  const sourceLength = sourceLengthValid ? input.sourceLength : 0;
  const fpsValid = isFinite(fps) && fps > 0;
  const outFrameValid = Number.isSafeInteger(outFrame) && outFrame >= 0;
  const direct = record(options) && options.outTime !== undefined;
  const directValid = isFinite(options.outTime) && options.outTime >= 0;
  const start = direct ? (directValid ? options.outTime : 0) : fpsValid && outFrameValid ? outFrame / fps : 0;
  const end = direct ? (fpsValid && directValid ? start + 1 / fps : 0) : fpsValid && outFrameValid ? (outFrame + 1) / fps : 0;
  const clockValid = fpsValid && (!direct ? outFrameValid : directValid) && isFinite(start) && isFinite(end);
  const remapProvided = input.remap !== undefined && input.remap !== null;
  const remapValid = record(input.remap);
  const rawRemap = remapValid ? input.remap : null;
  const requestedMode = MODES.has(rawRemap?.interpMode) ? rawRemap.interpMode : 'nearest';
  const disabled = rawRemap?.enable === false;
  const rawOffset = record(options) ? options.sourceOffset : undefined;
  const sourceOffsetValid = rawOffset === undefined || isFinite(rawOffset);
  const sourceOffset = sourceOffsetValid && rawOffset !== undefined ? rawOffset : 0;
  const opticalAvailable = record(options) && options.opticalAvailable === true;
  const table = normalizeFrameTable(frameTable);
  const decoded = table.frames;

  let primaryReason = null;
  if (!fpsValid) primaryReason = 'invalid-fps';
  else if (direct && !directValid) primaryReason = 'invalid-output-time';
  else if (!direct && !outFrameValid) primaryReason = 'invalid-out-frame';
  else if (!clockValid) primaryReason = 'invalid-output-clock';
  else if (!sourceLengthValid) primaryReason = 'invalid-source-length';
  else if (remapProvided && !remapValid) primaryReason = 'invalid-remap';
  else if (!table.tableValid) primaryReason = 'invalid-frame-table';
  else if (!decoded.length) primaryReason = 'no-valid-frames';
  else if (!sourceOffsetValid) primaryReason = 'invalid-source-offset';

  const sourceAt = (outTime) => {
    let value = outTime;
    if (!disabled && rawRemap) value = sampleTimeRemap(rawRemap, outTime, sourceLength).srcTime;
    return clamp(isFinite(value) ? value : outTime, 0, sourceLength);
  };

  let y = clockValid && sourceLengthValid ? sourceAt(start) : 0;
  const shifted = y + sourceOffset;
  const lookup = isFinite(shifted) ? shifted : sourceOffset < 0 ? -Number.MAX_VALUE : Number.MAX_VALUE;
  let selection = selectFrames(decoded, lookup);
  const forceFirst = decoded.length > 0 && (!clockValid || !sourceLengthValid || !table.tableValid);
  if (forceFirst) {
    y = 0;
    selection = selectFrames(decoded, decoded[0].time);
  }

  let monotonic = false;
  let frozen = false;
  if (clockValid && sourceLengthValid && decoded.length) {
    const times = [start, end];
    for (let step = 1; step < 8; step += 1) times.push(start + (end - start) * step / 8);
    if (Array.isArray(rawRemap?.keyframes)) {
      for (const keyframe of rawRemap.keyframes) {
        if (isFinite(keyframe?.outTime) && keyframe.outTime > start && keyframe.outTime < end) times.push(keyframe.outTime);
      }
    }
    times.sort((a, b) => a - b);
    const values = times.map(sourceAt);
    let increasing = true;
    let decreasing = true;
    for (let index = 1; index < values.length; index += 1) {
      const delta = values[index] - values[index - 1];
      if (delta < -TIME_EPSILON) increasing = false;
      if (delta > TIME_EPSILON) decreasing = false;
    }
    monotonic = increasing || decreasing;
    frozen = values.every((value) => Math.abs(value - values[0]) <= TIME_EPSILON);
  }

  let effectiveMode = 'nearest';
  let fallbackReason = primaryReason;
  if (!primaryReason) {
    if (disabled) fallbackReason = 'remap-disabled';
    else if (!table.metadataValid) fallbackReason = 'invalid-metadata';
    else if (requestedMode === 'blend') {
      if (selection.prev !== selection.next) effectiveMode = 'blend';
      else fallbackReason = 'insufficient-neighbors';
    } else if (requestedMode === 'optical') {
      if (!monotonic) {
        if (selection.prev !== selection.next) effectiveMode = 'blend';
        fallbackReason = 'nonmonotonic-mapping';
      } else if (frozen) {
        if (selection.prev !== selection.next) effectiveMode = 'blend';
        fallbackReason = 'frozen-mapping';
      } else if (selection.prev === selection.next) fallbackReason = 'insufficient-neighbors';
      else if (!opticalAvailable) {
        effectiveMode = 'blend';
        fallbackReason = 'optical-unavailable';
      } else effectiveMode = 'optical';
    }
  }

  let hold = false;
  if (decoded.length) {
    if (forceFirst) hold = true;
    else if (frozen) hold = true;
    else {
      const beforeShift = sourceAt(start) + sourceOffset;
      const afterShift = sourceAt(end) + sourceOffset;
      const before = selectFrames(decoded, isFinite(beforeShift) ? beforeShift : lookup);
      const after = selectFrames(decoded, isFinite(afterShift) ? afterShift : lookup);
      hold = effectiveMode === 'nearest'
        ? before.nearest === after.nearest
        : before.prev === after.prev && before.next === after.next
          && Math.abs(before.mix - after.mix) <= TIME_EPSILON;
    }
  }

  return {
    y,
    nearest: selection.nearest,
    prev: selection.prev,
    next: selection.next,
    mix: selection.mix,
    hold,
    monotonic,
    requestedMode,
    effectiveMode,
    fallbackReason,
    sourceOffset: sourceOffset === 0 ? 0 : sourceOffset,
  };
}
