/**
 * The diamond at the end of a parameter's row, as a value: the three states it draws, the keyframes on either side of
 * the playhead, and the points a press writes. Pure — `KeyframeDiamond` only draws what is decided here, and the
 * tests read the same decisions without a browser.
 *
 * A press is the whole of the parameter's animation: no channel makes one, a point on the playhead takes that point
 * away, and anywhere else adds one. The caller supplies the empty channel (the model's kind, key, range and clock) and
 * the value a new point takes, in that channel's own units — never the playhead's film second.
 */
import type { KeyframeChannel, KeyframePoint } from './keyframe-model.ts';

/** How close to the playhead two seconds have to be to be the same frame. */
export const KEYFRAME_EPS = 0.001;

/** What the diamond shows: none (no channel yet), some (a channel, not here), on (a point here). */
export type DiamondState = 'none' | 'some' | 'on';

const sorted = (points: readonly KeyframePoint[]): KeyframePoint[] => [...points].sort((a, b) => a.at - b.at);

/** The state of `channel` at `at` (one of its own clock's seconds). */
export function diamondState(channel: KeyframeChannel | null, at: number): DiamondState {
  if (!channel?.points.length) return 'none';
  return channel.points.some((point) => Math.abs(point.at - at) <= KEYFRAME_EPS) ? 'on' : 'some';
}

/**
 * The keyframes just before and just after `at`, for the arrows. A point sitting on the playhead is neither: the
 * arrows go to the frames around it, not to where it already is.
 */
export function neighbourPoints(
  channel: KeyframeChannel | null, at: number,
): { prev: KeyframePoint | null; next: KeyframePoint | null } {
  if (!channel) return { prev: null, next: null };
  let prev: KeyframePoint | null = null;
  let next: KeyframePoint | null = null;
  for (const point of sorted(channel.points)) {
    if (point.at < at - KEYFRAME_EPS) prev = point;
    else if (point.at > at + KEYFRAME_EPS) { next = point; break; }
  }
  return { prev, next };
}

/**
 * The points a press writes: the first keyframe of a parameter (one point at `at`), one added beside the others, or
 * the one on the playhead taken away. `firstPoints` lets a model that cannot keep a single point (a volume curve) pin
 * where its first point has to be before the new one goes in.
 */
export function pressedPoints(
  channel: KeyframeChannel | null, value: number, at: number, firstPoints?: readonly KeyframePoint[],
): KeyframePoint[] {
  const from = channel ? sorted(channel.points) : firstPoints ? sorted(firstPoints) : [];
  if (diamondState(channel, at) === 'on') return from.filter((point) => Math.abs(point.at - at) > KEYFRAME_EPS);
  return sorted([...from.filter((point) => Math.abs(point.at - at) > KEYFRAME_EPS), { at, value }]);
}

/**
 * The points a volume's first press writes. `volumeCurve` is read from the clip's source start (the writer forces its
 * first point to 0 and needs its last strictly before the source ends), so the level now is pinned at the source start
 * and the point the person asked for goes at the playhead. On the very first instant the two would be the same point,
 * so the asked-for one moves by a millisecond — the smallest second the curve writes.
 */
export function firstVolumePoints(at: number, value: number, sourceLength: number): KeyframePoint[] {
  const end = Number.isFinite(sourceLength) ? sourceLength : 0;
  const last = Math.max(KEYFRAME_EPS, end - KEYFRAME_EPS);
  return [{ at: 0, value }, { at: Math.min(Math.max(at, KEYFRAME_EPS), last), value }];
}

/**
 * Whether a volume keyframe may be added at `at`: the format's last point has to stay strictly before the source ends,
 * and the last frame of a source is where that end is reached. `fps` is the project's rate; a second is the fallback.
 */
export function volumeTailBlocked(at: number, sourceLength: number, fps: number): boolean {
  if (!Number.isFinite(sourceLength) || sourceLength <= 0) return true;
  if (!Number.isFinite(at)) return true;
  const frame = Number.isFinite(fps) && fps > 0 ? 1 / fps : 1;
  return at >= sourceLength - frame;
}
