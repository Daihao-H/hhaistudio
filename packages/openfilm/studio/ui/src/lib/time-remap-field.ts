/** Pure geometry and edits for the Inspector's output-time -> source-time graph. */
import {
  addTimeRemapPoint,
  moveTimeRemapHandle,
  moveTimeRemapPoint,
  normalizeTimeRemap,
  removeTimeRemapPoints,
  sampleTimeRemap,
  timeRemapDuration,
  type ClipTimeRemap,
  type TimeRemapKeyframe,
} from '../../../../src/time-remap.mjs';

export const TIME_REMAP_GRAPH = {
  width: 240,
  height: 104,
  left: 20,
  top: 10,
  graphWidth: 212,
  graphHeight: 74,
} as const;

export interface TimeRemapAxes { xMax: number; yMax: number }
export interface TimeRemapGraphPoint { px: number; py: number }
export interface TimeRemapCurveSample extends TimeRemapGraphPoint { outTime: number; srcTime: number }

type SettingsPatch = Partial<Pick<ClipTimeRemap, 'enable' | 'interpMode' | 'audioFollow'>>;

const positive = (value: number, fallback: number) => Number.isFinite(value) && value > 0 ? value : fallback;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const modelOf = (remap: ClipTimeRemap | null | undefined, sourceLength: number) =>
  normalizeTimeRemap(remap, sourceLength);

export function enableTimeRemapField(
  remap: ClipTimeRemap | null | undefined,
  enable: boolean,
  sourceLength: number,
  outputLength = sourceLength,
): ClipTimeRemap {
  const model = modelOf(remap, sourceLength);
  if (remap == null) {
    const duration = positive(outputLength, positive(sourceLength, 0.001));
    model.keyframes = model.keyframes.map((point, index) => index === model.keyframes.length - 1 ? { ...point, outTime: duration } : point);
  }
  return normalizeTimeRemap({ ...model, enable }, sourceLength);
}

/** Change only Inspector settings; core normalization retains the clip and its complete curve. */
export function updateTimeRemapField(remap: ClipTimeRemap | null | undefined, patch: SettingsPatch, sourceLength: number): ClipTimeRemap {
  return normalizeTimeRemap({ ...modelOf(remap, sourceLength), ...patch }, sourceLength);
}

/** Actual playback duration: a disabled remap is the clip's current 100% duration. */
export function timeRemapFieldDuration(remap: ClipTimeRemap | null | undefined, lengthMs: number): number {
  if (!remap) return Math.max(0, Number.isFinite(lengthMs) ? lengthMs / 1000 : 0);
  return remap.enable ? timeRemapDuration(remap) : Math.max(0, Number.isFinite(lengthMs) ? lengthMs / 1000 : 0);
}

/** X follows output duration (including a local drag preview); Y always follows source length. */
export function timeRemapFieldAxes(remap: ClipTimeRemap | null | undefined, sourceLength: number, lengthMs: number): TimeRemapAxes {
  const model = modelOf(remap, sourceLength);
  return {
    xMax: Math.max(0.001, timeRemapDuration(model), Number.isFinite(lengthMs) && lengthMs > 0 ? lengthMs / 1000 : 0),
    yMax: positive(sourceLength, 0.001),
  };
}

export function timeRemapFieldPointPosition(outTime: number, srcTime: number, axes: TimeRemapAxes): TimeRemapGraphPoint {
  const xMax = positive(axes.xMax, 0.001);
  const yMax = positive(axes.yMax, 0.001);
  return {
    px: TIME_REMAP_GRAPH.left + clamp(outTime / xMax, 0, 1) * TIME_REMAP_GRAPH.graphWidth,
    py: TIME_REMAP_GRAPH.top + (1 - clamp(srcTime / yMax, 0, 1)) * TIME_REMAP_GRAPH.graphHeight,
  };
}

export function timeRemapFieldGraphPosition(px: number, py: number, axes: TimeRemapAxes, allowOutsideX = false): { outTime: number; srcTime: number } {
  const xMax = positive(axes.xMax, 0.001);
  const yMax = positive(axes.yMax, 0.001);
  const rawX = (px - TIME_REMAP_GRAPH.left) / TIME_REMAP_GRAPH.graphWidth;
  const x = allowOutsideX ? rawX : clamp(rawX, 0, 1);
  const y = clamp((TIME_REMAP_GRAPH.top + TIME_REMAP_GRAPH.graphHeight - py) / TIME_REMAP_GRAPH.graphHeight, 0, 1);
  return { outTime: x * xMax, srcTime: y * yMax };
}

/** Sample the stored curve even while disabled, so the line, handles and tooltip describe the same curve. */
export function timeRemapFieldReadout(remap: ClipTimeRemap | null | undefined, outTime: number, sourceLength: number) {
  const model = { ...modelOf(remap, sourceLength), enable: true };
  return { outTime, ...sampleTimeRemap(model, outTime, sourceLength) };
}

export function timeRemapFieldCurveSamples(
  remap: ClipTimeRemap | null | undefined,
  axes: TimeRemapAxes,
  sourceLength: number,
  steps = 64,
): TimeRemapCurveSample[] {
  const count = Math.max(1, Math.floor(steps));
  const curveEnd = Math.min(positive(axes.xMax, 0.001), Math.max(0.001, timeRemapDuration(modelOf(remap, sourceLength))));
  return Array.from({ length: count + 1 }, (_, index) => {
    const outTime = curveEnd * index / count;
    const { srcTime } = timeRemapFieldReadout(remap, outTime, sourceLength);
    return { outTime, srcTime, ...timeRemapFieldPointPosition(outTime, srcTime, axes) };
  });
}

export function timeRemapFieldHandlePosition(point: TimeRemapKeyframe, side: 'in' | 'out', axes: TimeRemapAxes): TimeRemapGraphPoint {
  const handle = side === 'in' ? point.inHandle : point.outHandle;
  const sign = side === 'in' ? -1 : 1;
  return timeRemapFieldPointPosition(point.outTime + sign * handle.dx, point.srcTime + sign * handle.dy, axes);
}

export function timeRemapFieldHandleOffset(
  point: TimeRemapKeyframe,
  side: 'in' | 'out',
  position: TimeRemapGraphPoint,
  axes: TimeRemapAxes,
) {
  const at = timeRemapFieldGraphPosition(position.px, position.py, axes);
  const sign = side === 'in' ? -1 : 1;
  return { dx: sign * (at.outTime - point.outTime), dy: sign * (at.srcTime - point.srcTime) };
}

export function addTimeRemapFieldPoint(remap: ClipTimeRemap, outTime: number, sourceLength: number) {
  const before = normalizeTimeRemap(remap, sourceLength);
  const next = addTimeRemapPoint(before, outTime, sourceLength);
  const ids = new Set(before.keyframes.map(({ id }) => id));
  const selectedId = next.keyframes.length > before.keyframes.length
    ? next.keyframes.find(({ id }) => !ids.has(id))?.id ?? null
    : null;
  return { remap: next, selectedId };
}

export function moveTimeRemapFieldPoint(
  remap: ClipTimeRemap,
  index: number,
  patch: Partial<Pick<TimeRemapKeyframe, 'outTime' | 'srcTime'>>,
  sourceLength: number,
) {
  return moveTimeRemapPoint(remap, index, patch, sourceLength);
}

export function moveTimeRemapFieldHandle(
  remap: ClipTimeRemap,
  index: number,
  side: 'in' | 'out',
  position: TimeRemapGraphPoint,
  axes: TimeRemapAxes,
  sourceLength: number,
) {
  return moveTimeRemapHandle(remap, index, side, timeRemapFieldHandleOffset(remap.keyframes[index], side, position, axes), sourceLength);
}

export function removeTimeRemapFieldPoint(remap: ClipTimeRemap, id: string, sourceLength: number) {
  const normalized = normalizeTimeRemap(remap, sourceLength);
  const index = normalized.keyframes.findIndex((point) => point.id === id);
  if (index <= 0 || index >= normalized.keyframes.length - 1) return { remap: normalized, selectedId: null };
  return { remap: removeTimeRemapPoints(normalized, [id], sourceLength), selectedId: null };
}
