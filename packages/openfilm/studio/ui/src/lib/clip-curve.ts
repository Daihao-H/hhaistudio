/**
 * What a clip draws inside itself: one keyframe curve at a time, and what a row's height lets it show.
 *
 * A clip has a single curve slot (the clip menu's "show clip keyframes"): opacity, one axis of position, scale,
 * rotation, volume, pan, or its time remap seen as the speed it plays at. Showing one at a time keeps curves of different
 * scales from sharing a rectangle. A property with no keyframes still draws a flat line at the value it plays at
 * (`idle`), so a click can put the first keyframe there and a drag can move the whole static value; that line is the
 * only thing `idle` changes. The time remap's speed line is the same slot: a clip with no remap draws one flat line at
 * the speed it plays at, never a diagonal across the clip.
 *
 * The row's height decides what a glance can read: below 24 px a line says nothing, 24–40 px draws the line only, and
 * from 40 px the keyframes are drawn and can be edited. The channels are the same `KeyframeChannel`s the rest of the
 * editor reads; nothing new is stored in film.html.
 */
import { channelsOf, timeRemapSpeedChannelOf, type ChannelClip, type KeyframeChannel } from './keyframe-model.ts';
import { penChannelOf } from './pen-curve.ts';
import type { ClipCurveKey } from './timeline-prefs.ts';

/** Below this track height no curve is drawn: a line in a 12 px row cannot be read. */
export const CURVE_MIN_TRACK_H = 24;
/** From this height the curve shows its keyframe points. */
export const CURVE_FULL_TRACK_H = 40;
/**
 * How far (px) the plot keeps its top and bottom values off the clip's edges: a value at the channel's end (opacity 100%,
 * a 200% speed) sits just inside the clip instead of on the edge, where the SVG would clip half of its line and its point
 * and a press on it would fall through to the clip. A view inset only; the channel's numbers are untouched.
 */
export const CURVE_EDGE_INSET = 4;

/**
 * The value of a channel at a press `y` px down the plot (0 at its top edge, `plotHeight` at its bottom): the same
 * reading the curve overlay's own gestures use, so a right press on the clip body and a drag on the line cannot
 * disagree. `y` outside the plot clamps to the channel's ends.
 */
export function curveValueAtY(y: number, plotHeight: number, min: number, max: number): number {
  const height = Math.max(1, plotHeight);
  const inset = Math.min(CURVE_EDGE_INSET, height / 4);
  const span = Math.max(1, height - inset * 2);
  const range = max - min;
  const down = Math.min(1, Math.max(0, (y - inset) / span));
  return min + (1 - down) * range;
}

/** The y of a channel value in a plot `plotHeight` px tall: `curveValueAtY`'s inverse (the overlay draws with it). */
export function curveYOfValue(value: number, plotHeight: number, min: number, max: number): number {
  const height = Math.max(1, plotHeight);
  const inset = Math.min(CURVE_EDGE_INSET, height / 4);
  const span = Math.max(1, height - inset * 2);
  const range = max - min || 1;
  const up = Math.min(1, Math.max(0, (value - min) / range));
  return inset + (1 - up) * span;
}

export function curveLineVisible(trackHeight: number): boolean {
  return trackHeight >= CURVE_MIN_TRACK_H;
}

export function curvePointsVisible(trackHeight: number): boolean {
  return trackHeight >= CURVE_FULL_TRACK_H;
}

/**
 * The x of every sample of a curve across a clip `width` px wide: the first on its left edge and the last **on its right
 * edge**, so the line's length is the clip's length and not up to one sample shorter. A view width, never a document
 * value.
 */
export function curveSampleXs(width: number, step = 3): number[] {
  const plotW = Math.max(1, width);
  const xs: number[] = [];
  for (let x = 0; x < plotW; x += step) xs.push(x);
  xs.push(plotW);
  return xs;
}

/** One clip's shown curve: the channel to draw, and whether it is a flat stand-in for a property with no keyframes. */
export interface ClipCurveView {
  channel: KeyframeChannel;
  idle: boolean;
}

/** The value a motion property plays at with no keyframes (the clip's own rest), and how a channel holds it. */
const MOTION_FLAT: Partial<Record<ClipCurveKey, { label: string; min: number; max: number; unit: string; value: number }>> = {
  'translate.x': { label: 'translate x', min: -10_000, max: 10_000, unit: 'px', value: 0 },
  'translate.y': { label: 'translate y', min: -10_000, max: 10_000, unit: 'px', value: 0 },
  scale: { label: 'scale', min: 0, max: 10, unit: '', value: 1 },
  rotate: { label: 'rotate', min: -3600, max: 3600, unit: 'deg', value: 0 },
};

/**
 * The one curve a clip shows for `key`: its channel when the property is keyframed, else a flat channel at the value
 * the clip plays at (`idle`). Null when the clip cannot name a channel (no id, no length).
 */
export function clipCurveChannel(
  clip: ChannelClip,
  keyframes: Record<string, string> | undefined,
  key: ClipCurveKey,
  durationSec: number,
): ClipCurveView | null {
  if (!clip.id || !(durationSec > 0)) return null;
  if (key === 'timeRemap') {
    /* the speed band reads the same `timeRemap` model the player uses: a clip with no remap is one flat line at the
       speed it plays at, a remapped one is the speed its curve has at each output second */
    const speed = timeRemapSpeedChannelOf(clip);
    return speed ? { channel: speed, idle: (clip.timeRemap?.keyframes?.length ?? 0) < 2 } : null;
  }
  const found = channelsOf(clip, keyframes).find((channel) => channel.key === key) ?? null;
  if (found) return { channel: found, idle: false };
  if (key === 'balance') {
    /* a clip at the centre has no channel of its own (panChannelOf says nothing at 0): the slot still draws its flat
       line, at the centre, so the hand can move the whole clip's pan and the menu row has something to show. It runs on
       the source's clock, as a written panCurve does (its points stop one millisecond before the source ends). */
    const time = clip.time ?? [];
    const sourceLength = time.length === 2 && Number.isFinite(time[1]!) && Number.isFinite(time[0]!)
      ? Math.max(0.002, time[1]! - time[0]!)
      : durationSec;
    const balance = typeof clip.panner?.balance === 'number' && Number.isFinite(clip.panner.balance) ? clip.panner.balance : 0;
    const value = Math.max(-1, Math.min(1, balance));
    return {
      channel: {
        clipId: clip.id, kind: 'pan', key: 'balance', label: 'pan', min: -1, max: 1, unit: '', clock: 'source-local',
        points: [{ at: 0, value }, { at: Math.max(0.001, sourceLength - 0.001), value }],
      },
      idle: true,
    };
  }
  if (key === 'opacity' || key === 'gainDb') {
    /* the pen's flat channel already reads the clip's static opacity or loudness (and the volume source length) */
    const flat = penChannelOf(clip, keyframes, key === 'opacity' ? 'opacity' : 'volume', durationSec);
    return flat ? { channel: flat, idle: true } : null;
  }
  const spec = MOTION_FLAT[key];
  if (!spec) return null;
  return {
    channel: {
      clipId: clip.id, kind: 'transform', key, label: spec.label,
      min: spec.min, max: spec.max, unit: spec.unit, clock: 'clip',
      points: [{ at: 0, value: spec.value }, { at: durationSec, value: spec.value }],
    },
    idle: true,
  };
}
