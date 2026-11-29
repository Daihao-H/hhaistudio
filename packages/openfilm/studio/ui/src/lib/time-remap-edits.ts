import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';
import type { ClipEdit } from './film-clip-edits.ts';
import type { TimelineBlock } from './timeline-layout.ts';

export function timeRemapForBlock(
  block: Pick<TimelineBlock, 'clipId'>,
  next: ClipTimeRemap | null,
): ClipTimeRemap | null {
  return next ? { ...next, clipId: block.clipId ?? next.clipId } : null;
}

export function timeRemapClipEdits(
  block: Pick<TimelineBlock, 'loc' | 'timeRemap' | 'speedCurve' | 'speed'>,
  next: ClipTimeRemap | null,
): ClipEdit[] {
  if (!block.loc) return [];
  const previous = block.timeRemap;
  if (next && JSON.stringify(previous) === JSON.stringify(next)) return [];
  if (!next) return previous ? [{ loc: block.loc, prop: 'timeRemap', value: null, from: previous }] : [];
  return [
    { loc: block.loc, prop: 'timeRemap', value: next, ...(previous ? { from: previous } : {}) },
    ...(block.speedCurve?.length ? [{ loc: block.loc, prop: 'speedCurve', value: null }] : []),
    ...(block.speed != null ? [{ loc: block.loc, prop: 'speed', value: null }] : []),
  ];
}
