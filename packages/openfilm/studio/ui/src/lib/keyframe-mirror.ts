/**
 * Reverse a clip's keyframes (反转关键帧): every channel's points mirrored in time across the clip, so the animation plays
 * as it did, backwards.
 *
 * The mirror is done **on the film's clock**, not on each model's own: a point is turned into the film second it shows
 * (`filmSecondsOf`), mirrored around the clip's window, and turned back (`channelSecondsOf`). That is the one place the
 * three clocks are already reconciled, so a `source` effect point, a `source-local` volume curve and a `clip` motion
 * point all land where the picture has them — and a clip at a speed, on a curve or with a remap mirrors as correctly as
 * one at 1×.
 *
 * What cannot be mirrored is a rule that only runs one way (`hold` repeats a value, it has no direction). Eases do turn
 * over: `ease-in` leaving a point is what `ease-out` arriving at it is, and a cubic-bezier is reflected through its own
 * box. Mirroring twice gives the points back, to the millisecond — for a curve film.html stores on the clip, the two
 * ends are first carried out to the clip's own window (see `paddedForStorage`), so those gain a point each.
 *
 * Pure: it reads a clip and its channels and says what to write (`withChannel`'s own writes, chained as the models they
 * come from); the caller makes it one undo step.
 */
import type { Op } from '@/api';
import {
  channelSecondsOf, channelsOf, clipStartOf, filmSecondsOf, withChannel,
  type ChannelClip, type KeyframeChannel, type KeyframeClock, type KeyframePoint,
} from './keyframe-model.ts';
import { filmTimeOf, type KeyframeClip } from './effects/keyframes.ts';

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Channels film.html stores as a curve on the clip, held to its source's first frame and never past its end. */
const STORED_CURVES = new Set<KeyframeChannel['kind']>(['volume', 'pan', 'speed']);

/** Of those, the ones whose curve has to stop short of the source's out point (they name frames, not film seconds). */
const END_EXCLUSIVE = new Set<KeyframeChannel['kind']>(['volume', 'pan']);

/** The clip's window on the film, in seconds: where it starts, where the source it plays runs out. */
export function clipWindowOf(clip: KeyframeClip): { start: number; end: number } | null {
  const start = clipStartOf(clip);
  const sourceOut = clip.time?.[1];
  if (typeof sourceOut !== 'number' || !Number.isFinite(sourceOut)) return null;
  const end = filmTimeOf(clip, sourceOut);
  return end > start ? { start, end } : null;
}

/** A rule turned over: an ease that leaves a point becomes one that arrives at it, and the other way round. */
export function flipEase(ease: string | undefined): string | undefined {
  if (!ease) return ease;
  const named = ease.trim();
  if (named === 'ease-in') return 'ease-out';
  if (named === 'ease-out') return 'ease-in';
  if (named === 'ease-in-out' || named === 'linear' || named === 'hold') return named;
  const curve = /^cubic-bezier\(\s*([^)]+)\)$/.exec(named);
  if (!curve) return ease;
  const numbers = curve[1]!.split(',').map((part) => Number(part.trim()));
  if (numbers.length !== 4 || !numbers.every(Number.isFinite)) return ease;
  const [x1, y1, x2, y2] = numbers as [number, number, number, number];
  /* the same curve reflected in the box: each control point crosses to the other corner, and the two swap ends */
  return `cubic-bezier(${round3(1 - x2)}, ${round3(1 - y2)}, ${round3(1 - x1)}, ${round3(1 - y1)})`;
}

/** One channel's points, mirrored in time across the clip and turned over in their rules. */
export function mirrorChannelPoints(clip: KeyframeClip, channel: KeyframeChannel): KeyframePoint[] {
  const window = clipWindowOf(clip);
  if (!window) return [...channel.points];
  const mid = window.start + window.end;
  const mirror = (clock: KeyframeClock, at: number): number => {
    const film = filmSecondsOf(clip, clock, at);
    /* a film second keeps its own clock: there is nothing to turn it through */
    if (clock === 'film') return round3(mid - film);
    return round3(channelSecondsOf(clip, clock, mid - film));
  };
  return channel.points
    .map((point) => ({ ...point, at: mirror(channel.clock, point.at), ease: flipEase(point.ease) }))
    .sort((a, b) => a.at - b.at);
}

/**
 * A stored curve (`volumeCurve`, `speedCurve`, `panCurve`, a time remap) starts on the source's very first frame: its
 * first point has to sit at the window's start; a volume or pan curve has to stop *inside* the end, one millisecond
 * short of it. Turning a curve over swaps its two ends, so a curve that does not reach both ends has to be carried out
 * to them flat — the value its nearest point holds — or the model refuses the write.
 */
function paddedForStorage(clip: KeyframeClip, channel: KeyframeChannel, points: KeyframePoint[]): KeyframePoint[] {
  if (!STORED_CURVES.has(channel.kind) || !points.length) return points;
  const window = clipWindowOf(clip);
  if (!window) return points;
  const start = round3(channelSecondsOf(clip, channel.clock, window.start));
  const end = round3(channelSecondsOf(clip, channel.clock, window.end));
  /* a gain or a balance names the source up to, but not including, its out point */
  const last = END_EXCLUSIVE.has(channel.kind) ? round3(Math.max(start + 0.001, end - 0.001)) : end;
  const out = points.map((point) => ({ ...point }));
  const tail = out[out.length - 1]!;
  if (tail.at > last) tail.at = last;
  if (out[0]!.at > start + 0.001) out.unshift({ ...out[0]!, at: start });
  if (tail.at < last - 0.001) out.push({ ...tail, at: last });
  return out;
}

/** One channel mirrored, if it has points and its model takes them back. */
export function mirrorChannel(clip: ChannelClip, channel: KeyframeChannel, keyframes?: Record<string, string>) {
  if (!channel.points.length) return null;
  const points = paddedForStorage(clip, channel, mirrorChannelPoints(clip, channel));
  return withChannel(clip, keyframes, { ...channel, points });
}

/**
 * A clip's keyframes reversed: the film's `@keyframes` to set and the clip's own fields to write, as one write, or null
 * when the clip keys nothing.
 *
 * The channels are written one after another on a working copy of the clip — a motion clip's four properties share the
 * one `style` and its `@keyframes`, so each write has to see the one before it, exactly as the inspector's own commit
 * does them one at a time.
 */
export function mirrorClipKeyframes(
  clip: ChannelClip,
  keyframes?: Record<string, string>,
): { set: Record<string, string | null>; fields: Record<string, unknown> } | null {
  const channels = channelsOf(clip, keyframes);
  if (!channels.length) return null;
  let working: ChannelClip = { ...clip };
  const set: Record<string, string | null> = {};
  const fields: Record<string, unknown> = {};
  let written = 0;
  for (const channel of channels) {
    const write = mirrorChannel(working, channel, { ...(keyframes ?? {}), ...(set as Record<string, string>) });
    if (!write) continue;
    working = { ...working, ...write.clip };
    for (const [name, body] of Object.entries(write.keyframes ?? {})) set[name] = body;
    for (const [field, value] of Object.entries(write.clip)) if (field !== 'id') fields[field] = value;
    written += 1;
  }
  if (!written) return null;
  return { set, fields };
}

/** The undo operations for one clip's reversed keyframes: the film's keyframes and the clip's fields, one step. */
export function mirrorClipOps(clip: ChannelClip, keyframes?: Record<string, string>): Op[] {
  const mirror = mirrorClipKeyframes(clip, keyframes);
  if (!mirror || !clip.id) return [];
  const ops: Op[] = [];
  if (Object.keys(mirror.set).length) ops.push({ op: 'keyframes', set: mirror.set } as Op);
  const edits = Object.entries(mirror.fields)
    /* a cleared animation leaves no declarations: the attribute goes, an empty style is not a style */
    .map(([prop, value]) => ({ clip: clip.id!, prop, value: (prop === 'style' && value === '' ? null : value) as never }));
  if (edits.length) ops.push({ op: 'props', edits } as Op);
  return ops;
}
