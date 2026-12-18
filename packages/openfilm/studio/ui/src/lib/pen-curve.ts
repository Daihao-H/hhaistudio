/** Pen-tool curves adapt the existing motion.opacity and volumeCurve models; they never introduce a new document shape. */
import { declarations } from '../../../../src/film-doc.mjs';
import { GAIN_DB_MAX, GAIN_DB_MIN } from '../../../../src/volume-curve.mjs';
import {
  channelSecondsOf, filmSecondsOf, motionChannels, volumeChannelOf,
  type ChannelClip, type KeyframeChannel, type KeyframePoint,
} from './keyframe-model.ts';
import { curveFilmMs, curveSourceMs, type CurveBlock } from './curve-timing.ts';

export type PenCurveKind = 'opacity' | 'volume';
export type PenCurveEase = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold';

const sourceInMs = (block: CurveBlock): number => block.inMs ?? Math.round((block.anchor?.trimFrom ?? 0) * 1000);

/** A channel whose seconds are the clip's own source seconds (volume and pan), not its output seconds. */
const sourceClocked = (channel: KeyframeChannel): boolean => channel.kind === 'volume' || channel.kind === 'pan';

/** Channel seconds under a film millisecond. Volume and pan use the block timing adapter so timeRemap is honoured. */
export function penSecondsAtFilmMs(
  block: CurveBlock, clip: ChannelClip, channel: KeyframeChannel, filmMs: number,
): number {
  if (!sourceClocked(channel)) return channelSecondsOf(clip, channel.clock, filmMs / 1000);
  const sourceMs = curveSourceMs(block, filmMs);
  return sourceMs == null
    ? channelSecondsOf(clip, channel.clock, filmMs / 1000)
    : Math.max(0, (sourceMs - sourceInMs(block)) / 1000);
}

/** Film millisecond for a channel second, using the same remap-aware adapter in both directions. */
export function penFilmMsAtSecond(
  block: CurveBlock, clip: ChannelClip, channel: KeyframeChannel, second: number,
): number {
  if (!sourceClocked(channel)) return filmSecondsOf(clip, channel.clock, second) * 1000;
  return curveFilmMs(block, sourceInMs(block) + second * 1000)
    ?? block.startMs + second * 1000 / (block.speed && block.speed > 0 ? block.speed : 1);
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const ms = (value: number): number => Math.round(value * 1000) / 1000;

/** The clip-local source span a volume curve names; opacity uses the clip's output duration instead. */
function sourceLengthOf(clip: ChannelClip, fallback: number): number {
  const time = clip.time ?? [];
  return time.length === 2 && Number.isFinite(time[1]!) && Number.isFinite(time[0]!)
    ? Math.max(0.001, time[1]! - time[0]!)
    : Math.max(0.001, fallback);
}

/** The last legal point: volume and pan stop one millisecond before source end, opacity may sit on the clip end. */
export function penCurveEnd(channel: KeyframeChannel, durationSec: number, clip: ChannelClip): number {
  return sourceClocked(channel)
    ? Math.max(0.001, sourceLengthOf(clip, durationSec) - 0.001)
    : Math.max(0.001, durationSec);
}

/** The value a new flat curve starts from: the clip's static opacity, fader gain, or linear volume. */
function restValueOf(clip: ChannelClip, kind: PenCurveKind): number {
  if (kind === 'opacity') {
    const declared = declarations(clip.style ?? '').filter(([key]) => key === 'opacity').at(-1)?.[1];
    const value = Number.parseFloat(declared ?? '');
    return Number.isFinite(value) ? clamp(value, 0, 1) : 1;
  }
  if (typeof clip.gainDb === 'number' && Number.isFinite(clip.gainDb)) return clamp(clip.gainDb, GAIN_DB_MIN, GAIN_DB_MAX);
  if (clip.volume === 0) return GAIN_DB_MIN;
  if (typeof clip.volume === 'number' && Number.isFinite(clip.volume) && clip.volume > 0) {
    return clamp(20 * Math.log10(clip.volume), GAIN_DB_MIN, GAIN_DB_MAX);
  }
  return 0;
}

/** The selected pen channel, created flat when the clip has no curve yet. */
export function penChannelOf(
  clip: ChannelClip, keyframes: Record<string, string> | undefined, kind: PenCurveKind, durationSec: number,
): KeyframeChannel | null {
  if (!clip.id || !(durationSec > 0)) return null;
  if (kind === 'opacity') {
    const found = motionChannels(clip, keyframes).find((channel) => channel.key === 'opacity');
    const value = restValueOf(clip, kind);
    const channel: KeyframeChannel = {
      clipId: clip.id, kind: 'transform', key: 'opacity', label: 'opacity', min: 0, max: 1, unit: '', clock: 'clip',
      points: found?.points.length ? found.points : [{ at: 0, value }, { at: durationSec, value }],
    };
    return { ...channel, points: normalizePenPoints(channel, channel.points, durationSec, clip) };
  }
  const found = volumeChannelOf(clip);
  const value = restValueOf(clip, kind);
  const end = Math.max(0.001, sourceLengthOf(clip, durationSec) - 0.001);
  const channel: KeyframeChannel = {
    clipId: clip.id, kind: 'volume', key: 'gainDb', label: 'volume',
    min: GAIN_DB_MIN, max: GAIN_DB_MAX, unit: 'dB', clock: 'source-local',
    points: found?.points.length ? found.points : [{ at: 0, value }, { at: end, value }],
  };
  return { ...channel, points: normalizePenPoints(channel, channel.points, durationSec, clip) };
}

/** Ordered, bounded points with fixed endpoints. The endpoint values hold outward when a stroke starts or ends inside. */
export function normalizePenPoints(
  channel: KeyframeChannel, points: readonly KeyframePoint[], durationSec: number, clip: ChannelClip,
): KeyframePoint[] {
  const end = penCurveEnd(channel, durationSec, clip);
  const kept: KeyframePoint[] = [];
  for (const point of [...points].sort((a, b) => a.at - b.at)) {
    if (!Number.isFinite(point.at) || !Number.isFinite(point.value)) continue;
    const at = ms(clamp(point.at, 0, end));
    const prior = kept.at(-1);
    if (prior && at - prior.at < 0.001) continue;
    kept.push({ at, value: clamp(point.value, channel.min, channel.max), ...(point.ease ? { ease: point.ease } : {}) });
  }
  if (!kept.length) return [];
  if (kept[0]!.at > 0) kept.unshift({ at: 0, value: kept[0]!.value });
  else kept[0] = { ...kept[0]!, at: 0 };
  if (kept.length === 1) kept.push({ at: end, value: kept[0]!.value });
  else if (kept.at(-1)!.at < end) kept.push({ at: end, value: kept.at(-1)!.value });
  while (kept.length > 128) {
    let best = 1;
    let gap = Number.POSITIVE_INFINITY;
    for (let i = 1; i < kept.length - 1; i += 1) {
      const nearest = Math.min(kept[i]!.at - kept[i - 1]!.at, kept[i + 1]!.at - kept[i]!.at);
      if (nearest < gap) { gap = nearest; best = i; }
    }
    kept.splice(best, 1);
  }
  return kept;
}

/** A freehand stroke becomes one normalized curve; the first/last sampled values extend to the clip endpoints. */
export function penStrokePoints(
  channel: KeyframeChannel, samples: readonly KeyframePoint[], durationSec: number, clip: ChannelClip,
): KeyframePoint[] {
  return normalizePenPoints(channel, samples, durationSec, clip);
}

/** Drag one point; endpoints keep their time, interior points stay between their neighbours. A point dragged onto a
 *  neighbour takes its place: the two become one (the dragged point, with the neighbour's time), which is `index`. */
export function dragPenPoint(
  channel: KeyframeChannel, points: readonly KeyframePoint[], index: number, at: number, value: number,
  durationSec: number, clip: ChannelClip,
): { points: KeyframePoint[]; index: number } {
  if (index < 0 || index >= points.length) return { points: [...points], index };
  const end = penCurveEnd(channel, durationSec, clip);
  const nextValue = clamp(value, channel.min, channel.max);
  const last = points.length - 1;
  if (index === 0 || index === last) {
    return {
      points: points.map((point, i) => i === index ? { ...point, at: index === 0 ? 0 : end, value: nextValue } : point),
      index,
    };
  }
  const prev = points[index - 1]!;
  const next = points[index + 1]!;
  const target = clamp(at, prev.at, next.at);
  /* on top of a neighbour (a frame-snapped drag): the two points become one, where the neighbour was */
  if (target - prev.at <= 0.001) {
    const merged = points.filter((_, i) => i !== index && i !== index - 1).map((point) => ({ ...point }));
    merged.splice(index - 1, 0, { ...points[index]!, at: prev.at, value: nextValue });
    return { points: merged, index: index - 1 };
  }
  if (next.at - target <= 0.001) {
    const merged = points.filter((_, i) => i !== index && i !== index + 1).map((point) => ({ ...point }));
    merged.splice(index, 0, { ...points[index]!, at: next.at, value: nextValue });
    return { points: merged, index };
  }
  return {
    points: points.map((point, i) => i === index ? { ...point, at: ms(target), value: nextValue } : point),
    index,
  };
}

/** The whole curve moved up or down by `delta`: every point's value shifts, times and the point count stay put. */
export function shiftPenPoints(
  channel: KeyframeChannel, points: readonly KeyframePoint[], delta: number,
): KeyframePoint[] {
  return points.map((point) => ({ ...point, value: clamp(point.value + delta, channel.min, channel.max) }));
}

/** Ctrl/⌘-click adds an interior point; endpoints and the 128-point ceiling are protected. */
export function insertPenPoint(
  channel: KeyframeChannel, points: readonly KeyframePoint[], at: number, value: number,
  durationSec: number, clip: ChannelClip,
): KeyframePoint[] | null {
  const end = penCurveEnd(channel, durationSec, clip);
  const time = ms(clamp(at, 0, end));
  if (points.length >= 128 || time <= 0 || time >= end || points.some((point) => Math.abs(point.at - time) < 0.001)) return null;
  return normalizePenPoints(channel, [...points, { at: time, value }], durationSec, clip);
}

/** The first and last points are structural: Delete and the context menu never remove them. */
export function removePenPoint(points: readonly KeyframePoint[], index: number): KeyframePoint[] | null {
  if (index <= 0 || index >= points.length - 1 || points.length <= 2) return null;
  return points.filter((_, i) => i !== index).map((point) => ({ ...point }));
}

/** The interpolation vocabulary the clip's keyframe menu offers: linear, smooth, or a step. Handles are edited in the
 *  time-remap view only, never here. */
export const PEN_CURVE_EASES: readonly PenCurveEase[] = ['linear', 'ease-in-out', 'hold'];

export function setPenEase(points: readonly KeyframePoint[], index: number, ease: PenCurveEase): KeyframePoint[] {
  return points.map((point, i) => i === index ? { ...point, ease } : point);
}

/* ── the bend between two points ───────────────────────────────────────────── */

/** How far a segment has travelled at its middle: 0.5 is the straight line, more is a curve that gets there early. */
export const BEND_STRAIGHT = 0.5;
/** The bend the knob can reach, either way: past this the curve folds back on itself and stops being one curve. */
export const BEND_MIN = 0.125;
export const BEND_MAX = 0.875;

/**
 * A bend as one cubic bezier: its two handles sit on the same height, so the segment is a single smooth S that passes
 * through the middle at `fraction` of the way. With `y` the handle height, the middle of the curve is `3/4·y + 1/8`
 * (a cubic bezier at t = 0.5 with handles at x = 0.25/0.75), so `y = (8·fraction − 1) / 6`. Written in the same CSS
 * vocabulary the motion keys already carry, so film.html, the preview and an export all read the same curve.
 */
export function bezierOfBend(fraction: number): string {
  const f = clamp(fraction, BEND_MIN, BEND_MAX);
  const y = Math.round(clamp((8 * f - 1) / 6, 0, 1) * 1000) / 1000;
  return `cubic-bezier(0.25, ${y}, 0.75, ${y})`;
}

/**
 * The rule a bend becomes where the model only names its curves (volume and pan store `interp` — the ffmpeg mix and the
 * player both read those five names, not a bezier): up is a curve that arrives early, down one that arrives late, and
 * near the straight line stays straight.
 */
export function namedBendOf(fraction: number): PenCurveEase {
  if (fraction > BEND_STRAIGHT + 0.06) return 'ease-out';
  if (fraction < BEND_STRAIGHT - 0.06) return 'ease-in';
  return 'linear';
}

/**
 * Bend the segment leaving point `index` so that it passes through the middle at `fraction`: one rule on that point, the
 * points themselves untouched. `curve` is `'bezier'` where the model carries a rule of its own (motion, opacity, an
 * effect's parameter) and `'named'` where it only names one (volume, pan).
 */
export function bendPenSegment(
  points: readonly KeyframePoint[], index: number, fraction: number, curve: 'bezier' | 'named',
): KeyframePoint[] {
  if (index < 0 || index >= points.length - 1) return points.map((point) => ({ ...point }));
  const f = clamp(fraction, BEND_MIN, BEND_MAX);
  const ease = curve === 'named' ? namedBendOf(f)
    : Math.abs(f - BEND_STRAIGHT) < 0.01 ? 'linear' : bezierOfBend(f);
  return points.map((point, i) => {
    if (i !== index) return { ...point };
    const { ease: _was, ...rest } = point;
    return ease === 'linear' ? rest : { ...rest, ease };
  });
}

/** The rule a bend is read back as, so the knob can sit where the line it belongs to crosses the middle. */
export function bendOfEase(ease: string | undefined): number {
  if (!ease || ease === 'linear') return BEND_STRAIGHT;
  if (ease === 'ease-out') return 0.75;
  if (ease === 'ease-in') return 0.25;
  if (ease === 'ease-in-out') return BEND_STRAIGHT;
  const m = /^cubic-bezier\(([^)]+)\)$/.exec(ease.trim());
  if (!m) return BEND_STRAIGHT;
  const y = Number.parseFloat(m[1]!.split(',')[1] ?? '');
  return Number.isFinite(y) ? clamp((3 * y) / 4 + 1 / 8, BEND_MIN, BEND_MAX) : BEND_STRAIGHT;
}
