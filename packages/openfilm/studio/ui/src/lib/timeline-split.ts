/**
 * Where a split cuts a clip, as film.html writes its halves: the left one's trim end, the right one's trim and place.
 *
 * film.html writes moments to the millisecond (ops.mjs rounds them), and a clip's length on the film is its trim over
 * its speed. So the cut is taken on a whole millisecond of the source, and the right half starts where that puts the
 * left one's end: worked out the other way round (the film moment rounded, the trim from it), a clip at speed 0.5
 * ends a millisecond past where the rest starts, and the two overlap.
 */
import { curveDuration, curveSourceAtTime, curveWindow, type SpeedCurvePoint } from './clip-speed.ts';
import { cropTimeRemap, timeRemapDuration, timeRemapSourceRange, type ClipTimeRemap } from '../../../../src/time-remap.mjs';

export type SplitHalves = {
  left: { start?: number; end: number; speedCurve?: SpeedCurvePoint[]; timeRemap?: ClipTimeRemap };
  /** `end` only when the clip writes one: without, the rest plays to the end of its file */
  right: { start: number; end?: number; at: number; speedCurve?: SpeedCurvePoint[]; timeRemap?: ClipTimeRemap };
};

export function splitHalves(
  block: {
    startMs: number; endMs: number; speed?: number; speedCurve?: readonly SpeedCurvePoint[]; timeRemap?: ClipTimeRemap; trimTo?: number;
    anchor?: { trimFrom?: number; parentStartMs: number };
  },
  atMs: number,
  /** the clip's own trim end in film.html (source seconds), when it writes one */
  sourceEnd?: number,
): SplitHalves | null {
  const k = block.speed && block.speed > 0 ? block.speed : 1;
  const startMs = Math.round(block.startMs);
  const fromMs = Math.round((block.anchor?.trimFrom ?? 0) * 1000);
  const ends = sourceEnd != null && Number.isFinite(sourceEnd);
  if (block.timeRemap?.enable && !block.speedCurve?.length) {
    const lastSource = block.timeRemap.keyframes.at(-1)?.srcTime ?? 0;
    const sourceLength = ends ? sourceEnd * 1000 - fromMs
      : block.trimTo != null ? block.trimTo * 1000 - fromMs
        : Math.round(Math.max(lastSource, ...block.timeRemap.keyframes.map((point) => point.srcTime)) * 1000);
    const duration = timeRemapDuration(block.timeRemap);
    const cut = Math.round(atMs - startMs) / 1000;
    if (!(sourceLength > 0 && duration > 0 && cut > 0 && cut < duration && atMs > startMs && atMs < startMs + (block.endMs - block.startMs))) return null;
    const leftRemap = cropTimeRemap(block.timeRemap, 0, cut, sourceLength / 1000);
    const rightRemap = cropTimeRemap(block.timeRemap, cut, duration, sourceLength / 1000);
    const leftRange = timeRemapSourceRange(block.timeRemap, 0, cut, sourceLength / 1000);
    const rightRange = timeRemapSourceRange(block.timeRemap, cut, duration, sourceLength / 1000);
    if (!leftRemap || !rightRemap || !leftRange || !rightRange) return null;
    const leftMs = Math.round(timeRemapDuration(leftRemap) * 1000);
    return {
      left: {
        ...(leftRange.from > 0 ? { start: (fromMs + Math.round(leftRange.from * 1000)) / 1000 } : {}),
        end: (fromMs + Math.round(leftRange.to * 1000)) / 1000,
        timeRemap: leftRemap,
      },
      right: {
        start: (fromMs + Math.round(rightRange.from * 1000)) / 1000,
        ...(ends ? { end: (fromMs + Math.round(rightRange.to * 1000)) / 1000 } : {}),
        at: (startMs - (block.anchor?.parentStartMs ?? 0) + leftMs) / 1000,
        timeRemap: rightRemap,
      },
    };
  }
  if (block.speedCurve?.length) {
    const speedCurve = block.speedCurve;
    const total = ends ? sourceEnd! * 1000 - fromMs : (block.trimTo ?? 0) * 1000 - fromMs;
    if (!(total > 0 && atMs > startMs && atMs < startMs + (block.endMs - block.startMs))) return null;
    const cut = Math.round(curveSourceAtTime(speedCurve, total / 1000, (atMs - startMs) / 1000) * 1000);
    if (!(cut > 0 && cut < total)) return null;
    const wanted = Math.round(block.endMs - startMs);
    const candidates = [0, -1, 1, -2, 2].map((offset) => {
      const source = cut + offset;
      if (!(source > 0 && source < total)) return null;
      const leftCurve = curveWindow(speedCurve, 0, source / 1000);
      const rightCurve = curveWindow(speedCurve, source / 1000, total / 1000);
      if (!leftCurve || !rightCurve) return null;
      const leftMs = Math.round(curveDuration(leftCurve, source / 1000) * 1000);
      const rightMs = Math.round(curveDuration(rightCurve, (total - source) / 1000) * 1000);
      return { source, leftCurve, rightCurve, leftMs, sum: leftMs + rightMs, offset: Math.abs(offset) };
    }).filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate));
    candidates.sort((a, b) => {
      const exact = Number(a.sum !== wanted) - Number(b.sum !== wanted);
      if (exact) return exact;
      const under = Number(a.sum <= wanted) - Number(b.sum <= wanted);
      if (under) return -under;
      const room = a.sum <= wanted ? b.sum - a.sum : a.sum - b.sum;
      return room || a.offset - b.offset;
    });
    const picked = candidates[0];
    if (!picked) return null;
    const end = (fromMs + picked.source) / 1000;
    return {
      left: { end, speedCurve: picked.leftCurve },
      right: {
        start: end,
        ...(ends ? { end: (fromMs + total) / 1000 } : {}),
        at: (startMs - (block.anchor?.parentStartMs ?? 0) + picked.leftMs) / 1000,
        speedCurve: picked.rightCurve,
      },
    };
  }
  /* source ms after the clip's in point: to the cut, and to its end */
  const cut = Math.round((atMs - startMs) * k);
  const total = ends ? Math.round(sourceEnd * 1000) - fromMs : Math.round((block.endMs - startMs) * k);
  if (!(cut > 0 && cut < total)) return null;
  const parentMs = block.anchor?.parentStartMs ?? 0;
  const end = (fromMs + cut) / 1000;
  /* the first half's length on the film, worked out as the timeline does from film.html (clipSpan's (to − from) /
     speed, to the ms): the rest starts there, not at its own rounding of the cut (450.5 ms is 450 one way, 451 the other) */
  const leftMs = Math.round(((end - fromMs / 1000) / k) * 1000);
  return {
    left: { end },
    /* no end written when the clip has none: worked out from its length on the film (to the ms), it could land past
       the file's own length (10.010667 s → 10.011) and the film would refuse to play */
    right: { start: end, ...(ends ? { end: (fromMs + total) / 1000 } : {}), at: (startMs - parentMs + leftMs) / 1000 },
  };
}
