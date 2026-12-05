/**
 * A clip's volume curve on the timeline: the points of `volumeCurve` drawn across the clip's sound, dragged like the
 * speed curve's are in the inspector — a drag previews locally and writes the whole curve once, in one step.
 *
 * The curve's `at` is a second of the clip's source, counted from its in point (the same origin as `speedCurve`'s);
 * a point sits over the clip at the film time that source second plays at (lib/curve-timing `curveFilmMs`, the scalar
 * clip's own `speed` otherwise). Gain is read and written in dB across the full band, −60…+12, a straight line up the
 * band. Pure: the timeline draws a drag's draft from here, and writes it on release (src/volume-curve.mjs checks the
 * same limits again where the edit lands).
 */
import { curveFilmMs } from './curve-timing.ts';
import { GAIN_DB_MAX, GAIN_DB_MIN, volumeDbAt } from '../../../../src/film-doc.mjs';
import { VOLUME_INTERPS } from '../../../../src/volume-curve.mjs';

/** The rules a curve point may carry, straight from the kernel so the two vocabularies cannot drift. */
export type CurveInterp = typeof VOLUME_INTERPS[number];

/** A block the curve overlay can read: the timeline block's timing fields and its curve. */
export interface VolumeCurveBlock {
  startMs: number;
  endMs: number;
  inMs?: number;
  speed?: number;
  speedCurve?: readonly { at: number; speed: number }[];
  timeRemap?: import('../../../../src/time-remap.mjs').ClipTimeRemap;
  trimTo?: number;
  sourceDurMs?: number;
  anchor?: { trimFrom?: number };
  volumeCurve?: readonly { at: number; gainDb: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[];
}

export interface VolumeCurvePoint {
  at: number;
  gainDb: number;
  /** The segment leaving this point: hold jumps, the eases approach, absent is a straight dB line. */
  interp?: CurveInterp;
}

/** The dB a point may not go past (src/volume-curve.mjs's own limits, imported so the two cannot drift). */
export const CURVE_DB_MIN = GAIN_DB_MIN;
export const CURVE_DB_MAX = GAIN_DB_MAX;

/** A curve the overlay can work with: at least two points, ordered. */
export const isVolumeCurve = (curve: unknown): curve is readonly VolumeCurvePoint[] =>
  Array.isArray(curve) && curve.length >= 2 && curve.every((p) => p != null && Number.isFinite(p.at) && Number.isFinite(p.gainDb));

/** The clip's source span the curve's `at` runs across, in seconds: the trim's `[in, out)` (the curve's origin is the in point). */
export function curveSourceLenSec(block: VolumeCurveBlock): number {
  const fromMs = block.inMs ?? Math.round((block.anchor?.trimFrom ?? 0) * 1000);
  const outMs = block.trimTo ?? (block.sourceDurMs != null ? block.sourceDurMs : fromMs + (block.endMs - block.startMs) * (block.speed && block.speed > 0 ? block.speed : 1));
  return Math.max(0.001, (outMs - fromMs) / 1000);
}

/** The film ms (absolute) a curve point at source `atSec` sits at: the curved block's own mapping, else its speed. */
export function curvePointFilmMs(block: VolumeCurveBlock, atSec: number): number {
  const fromMs = block.inMs ?? Math.round((block.anchor?.trimFrom ?? 0) * 1000);
  const mapped = curveFilmMs(block, fromMs + atSec * 1000);
  if (mapped != null) return mapped;
  const speed = block.speed && block.speed > 0 ? block.speed : 1;
  return block.startMs + (atSec * 1000) / speed;
}

/** The band px down from the band's top a gain sits at (`areaPx` the band's height): dB straight across the band. */
export function curveYOf(gainDb: number, areaPx: number): number {
  const span = CURVE_DB_MAX - CURVE_DB_MIN;
  return Math.max(0, Math.min(areaPx, areaPx * (1 - (Math.min(CURVE_DB_MAX, Math.max(CURVE_DB_MIN, gainDb)) - CURVE_DB_MIN) / span)));
}

/** The gain in dB at `y` px down the band, on 0.1 dB steps (what a drag writes). */
export function curveDbAtY(y: number, areaPx: number): number {
  const span = CURVE_DB_MAX - CURVE_DB_MIN;
  const db = CURVE_DB_MAX - Math.max(0, Math.min(areaPx, y)) / areaPx * span;
  return Math.round(db * 10) / 10;
}

/** The gain the curve asks for at source `atSec` (the point a new point takes when it is added). */
export function curveDbAt(curve: readonly VolumeCurvePoint[], atSec: number): number {
  return volumeDbAt(curve, atSec);
}

const clampDb = (gainDb: number): number => Math.min(CURVE_DB_MAX, Math.max(CURVE_DB_MIN, Math.round(gainDb * 10) / 10));

/** Millisecond-rounded seconds, and never past the source span (`sourceLenSec`): what `checkVolumeCurve` accepts. */
const clampAt = (atSec: number, sourceLenSec: number): number => Math.max(0, Math.min(sourceLenSec - 0.001, Math.round(atSec * 1000) / 1000));

/**
 * One point moved: its `at` clamped between its neighbours (the first stays at 0, the last before the source end),
 * its gain clamped to the band. Nothing else changes; the callers pass the result to `normalizeVolumeCurve` before
 * writing.
 */
export function moveVolumeCurvePoint(curve: readonly VolumeCurvePoint[], index: number, atSec: number, gainDb: number, sourceLenSec: number): VolumeCurvePoint[] {
  if (!isVolumeCurve(curve) || index < 0 || index >= curve.length) return [...curve];
  const points = curve.map((point) => ({ ...point }));
  const min = index === 0 ? 0 : points[index - 1]!.at + 0.001;
  const max = index === points.length - 1 ? sourceLenSec - 0.001 : points[index + 1]!.at - 0.001;
  const at = index === 0 ? 0 : Math.max(min, Math.min(Math.max(min, max), clampAt(atSec, sourceLenSec)));
  points[index] = { ...points[index]!, at, gainDb: clampDb(gainDb) };
  return points;
}

/** A point added at source `atMs` with the gain the curve has there; null when it cannot (outside the span or no room). */
export function insertVolumeCurvePoint(curve: readonly VolumeCurvePoint[], atSec: number, sourceLenSec: number): VolumeCurvePoint[] | null {
  if (!isVolumeCurve(curve) || curve.length >= 128) return null;
  /* between the ends as the hand says it (a rounding cannot sneak past them), then ms-rounded */
  if (atSec <= curve[0]!.at || atSec >= curve.at(-1)!.at) return null;
  const at = clampAt(atSec, sourceLenSec);
  const after = curve.findIndex((point) => point.at > at);
  if (after <= 0) return null;
  const before = curve[after - 1]!;
  if (at - before.at < 0.001 || curve[after]!.at - at < 0.001) return null;
  const points = curve.map((point) => ({ ...point }));
  /* a new point inherits its segment's rule: splitting a hold or an ease must not change the envelope it draws */
  points.splice(after, 0, {
    at, gainDb: clampDb(curveDbAt(curve, at)),
    ...(before.interp && before.interp !== 'linear' ? { interp: before.interp } : {}),
  });
  return points;
}

/** A point taken out; null for the first (it holds 0) and the last, or when fewer than two would stay. */
export function removeVolumeCurvePoint(curve: readonly VolumeCurvePoint[], index: number): VolumeCurvePoint[] | null {
  if (!isVolumeCurve(curve) || index <= 0 || index >= curve.length - 1 || curve.length - 1 < 2) return null;
  return curve.filter((_, i) => i !== index).map((point) => ({ ...point }));
}

/**
 * A curve as the film accepts it: ms-rounded `at`, 0.1 dB gains, no two points closer than a ms, still at least two
 * and at most 128 points. Null when a drag has left it unspeakable — the caller then writes nothing.
 */
export function normalizeVolumeCurve(curve: readonly VolumeCurvePoint[], sourceLenSec: number): VolumeCurvePoint[] | null {
  if (!Array.isArray(curve) || curve.length < 2 || curve.length > 128) return null;
  /* the last point before the source end, as the hand wrote it (a rounding cannot make it legal) */
  if (curve.at(-1)!.at >= sourceLenSec) return null;
  const rounded = curve.map((point) => ({ ...point, at: clampAt(point.at, sourceLenSec), gainDb: clampDb(point.gainDb) }));
  const merged: VolumeCurvePoint[] = [];
  for (const point of rounded) {
    const last = merged.at(-1);
    if (last && point.at - last.at < 0.001) {
      /* the hand left two points on the same ms: keep the later point — gain and segment rule alike, what the
         pointer last said */
      last.gainDb = point.gainDb;
      if (point.interp && point.interp !== 'linear') last.interp = point.interp;
      else delete last.interp;
      continue;
    }
    merged.push({ ...point });
  }
  if (merged.length < 2) return null;
  merged[0]!.at = 0;
  return merged;
}

/** The edit a write sends, batched like the fades are: null deletes the curve (the constant `volume` is back). */
export function volumeCurveEdit(clipId: string, curve: readonly VolumeCurvePoint[] | null): { clip: string; prop: 'volumeCurve'; value: readonly VolumeCurvePoint[] | null } {
  return { clip: clipId, prop: 'volumeCurve', value: curve ? curve.map((point) => ({ ...point })) : null };
}

/**
 * The segment leaving one point switches between a straight dB line and a hold (a step to the next point). The
 * first point may carry it too — its segment is what the clip starts with — but the last has no segment to rule.
 * `linear` is the default and is written as no marker, so a film gains no bytes for the default.
 */
export function setVolumeCurveInterp(curve: readonly VolumeCurvePoint[], index: number, interp: CurveInterp): VolumeCurvePoint[] {
  if (!isVolumeCurve(curve) || index < 0 || index >= curve.length - 1) return curve.map((point) => ({ ...point }));
  return curve.map((point, i) => {
    const next = { ...point };
    if (i === index) {
      if (interp === 'linear') delete next.interp;
      else next.interp = interp;
    }
    return next;
  });
}

/** The curve's dB range, for the disc panel's one-line summary. */
export function curveDbRangeOf(curve: readonly VolumeCurvePoint[]): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const point of curve) {
    min = Math.min(min, point.gainDb);
    max = Math.max(max, point.gainDb);
  }
  return { min, max };
}
