/**
 * What a clip draws inside itself: which keyframe curves, and what a row's height lets them show.
 *
 * A curve now lives in its own clip (as Premiere Pro draws clip curves), so the row's height decides what a glance can
 * read: below 24 px a line says nothing, 24–40 px draws the line only, and from 40 px the keyframes (and, where the
 * format has them, their handles) are drawn and can be edited. The channels are the same `KeyframeChannel`s the rest of
 * the editor reads; nothing new is stored in film.html.
 */
import { channelsOf, type ChannelClip, type KeyframeChannel } from './keyframe-model.ts';
import { penChannelOf, type PenCurveKind } from './pen-curve.ts';

/** Below this track height no curve is drawn: a line in a 12 px row cannot be read. */
export const CURVE_MIN_TRACK_H = 24;
/** From this height the curve shows its keyframe points (and the handles the format supports). */
export const CURVE_FULL_TRACK_H = 40;
/** A selected clip on a shorter track is drawn this tall while its curve is edited (a view height, never written). */
export const CURVE_EDIT_TRACK_H = 40;

export function curveLineVisible(trackHeight: number): boolean {
  return trackHeight >= CURVE_MIN_TRACK_H;
}

export function curvePointsVisible(trackHeight: number): boolean {
  return trackHeight >= CURVE_FULL_TRACK_H;
}

/**
 * The curves a clip shows inside itself: its animated opacity, its volume curve and its speed curve.
 *
 * With `penKinds` the clip is the pen's target: each of those kinds gets a channel even when the clip has no curve yet
 * (a flat line at the value it plays at), so a click can put the first keyframe there. Without it, only the curves the
 * clip already has are shown, as display.
 */
export function clipCurveChannels(
  clip: ChannelClip,
  keyframes: Record<string, string> | undefined,
  durationSec: number,
  penKinds: readonly PenCurveKind[] | null,
): KeyframeChannel[] {
  const out: KeyframeChannel[] = [];
  const add = (channel: KeyframeChannel | null): void => {
    if (!channel || out.some((each) => each.key === channel.key)) return;
    out.push(channel);
  };
  const all = channelsOf(clip, keyframes);
  const speed = all.find((channel) => channel.key === 'speed' && channel.kind === 'speed') ?? null;
  if (penKinds) {
    for (const kind of penKinds) add(penChannelOf(clip, keyframes, kind, durationSec));
    add(speed);
    return out;
  }
  add(all.find((channel) => channel.key === 'opacity') ?? null);
  add(all.find((channel) => channel.key === 'gainDb') ?? null);
  add(speed);
  return out;
}
