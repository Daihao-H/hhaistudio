/** UI adapters over film.html's shared clip timing. Scalar clips keep their existing local formulas. */
import { clipSpan, filmAt, sourceAt, speedCurvePlayback } from '../../../../src/film-doc.mjs';
import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';

export interface CurveBlock {
  startMs: number;
  endMs: number;
  inMs?: number;
  speed?: number;
  speedCurve?: readonly { at: number; speed: number }[];
  timeRemap?: ClipTimeRemap;
  trimTo?: number;
  sourceDurMs?: number;
  anchor?: { trimFrom?: number };
}

function spanOf(block: CurveBlock) {
  const curve = block.speedCurve;
  const remap = block.timeRemap;
  if ((!curve || curve.length < 2) && !remap) return null;
  const from = (block.inMs ?? Math.round((block.anchor?.trimFrom ?? 0) * 1000)) / 1000;
  const duration = (block.endMs - block.startMs) / 1000;
  const sourceLength = block.trimTo != null ? block.trimTo / 1000 - from
    : block.sourceDurMs != null ? block.sourceDurMs / 1000 - from
    : remap ? Math.max(0, ...remap.keyframes.map((point) => point.srcTime))
    : curveSourceLength(curve!, duration);
  const clip = {
    src: 'curve.mp4', time: [from, from + sourceLength] as [number, number],
    speed: block.speed ?? 1,
    ...(remap ? { timeRemap: remap } : { speedCurve: curve }),
  };
  return clipSpan(clip, from + sourceLength);
}

function curveSourceLength(curve: NonNullable<CurveBlock['speedCurve']>, duration: number) {
  /* Layout normally carries trimTo; older blocks may know only their film duration. */
  const last = curve.at(-1)!;
  const beforeLast = speedCurvePlayback({ from: 0, to: last.at, speedCurve: curve })
    .reduce((total, part) => total + part.length, 0);
  return last.at + Math.max(0, duration - beforeLast) * last.speed;
}

/** Source ms at a film-local ms, or null for a scalar block. */
export function curveSourceMs(block: CurveBlock, filmMs: number): number | null {
  const span = spanOf(block);
  return span ? sourceAt(span, (filmMs - block.startMs) / 1000, { src: 'curve.mp4' }, span.to) * 1000 : null;
}

/** Film-local ms at a source ms, or null for a scalar block. */
export function curveFilmMs(block: CurveBlock, sourceMs: number): number | null {
  const span = spanOf(block);
  return span ? block.startMs + filmAt(span, sourceMs / 1000) * 1000 : null;
}

/** The source ms at the end of a curved block, or null for a scalar block. */
export function curveSourceEndMs(block: CurveBlock): number | null {
  const span = spanOf(block);
  return span ? span.to * 1000 : null;
}
