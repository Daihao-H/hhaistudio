/** UI adapters over film.html's shared clip timing. Scalar clips keep their existing local formulas. */
import { clipSpan, filmAt, sourceAt, speedCurvePlayback } from '../../../../src/film-doc.mjs';

export interface CurveBlock {
  startMs: number;
  endMs: number;
  inMs?: number;
  speed?: number;
  speedCurve?: readonly { at: number; speed: number }[];
  trimTo?: number;
  sourceDurMs?: number;
  anchor?: { trimFrom?: number };
}

function spanOf(block: CurveBlock) {
  const curve = block.speedCurve;
  if (!curve || curve.length < 2) return null;
  const from = (block.inMs ?? Math.round((block.anchor?.trimFrom ?? 0) * 1000)) / 1000;
  const duration = (block.endMs - block.startMs) / 1000;
  let sourceLength: number;
  if (block.trimTo != null) sourceLength = block.trimTo / 1000 - from;
  else if (block.sourceDurMs != null) sourceLength = block.sourceDurMs / 1000 - from;
  else {
    /* The last curve rate is held after its last point. Layout normally carries trimTo; this also supports older
       blocks that know only their film duration, without inventing another curve integration. */
    const last = curve.at(-1)!;
    const beforeLast = speedCurvePlayback({ from: 0, to: last.at, speedCurve: curve })
      .reduce((total, part) => total + part.length, 0);
    sourceLength = last.at + Math.max(0, duration - beforeLast) * last.speed;
  }
  const clip = { src: 'curve.mp4', time: [from, from + sourceLength] as [number, number], speed: block.speed ?? 1, speedCurve: curve };
  return clipSpan(clip, from + sourceLength);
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
