/**
 * The keyframe lane's editing arithmetic (plan M1-7): snapping, box selection, group moves, deletion and multi-paste.
 * Pure, so the lane and its tests share one definition of what a drag or a paste does, and every result is a channel the
 * caller commits once — one undo.
 */
import type { KeyframeChannel, KeyframePoint } from '../keyframe-model.ts';

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));
const round = (value: number): number => Math.round(value * 1000) / 1000;

/** The second a point is snapped to: the nearest target inside the threshold, else the second asked for. */
export function snapAt(at: number, targets: readonly number[], threshold: number): number {
  let best: number | null = null;
  let distance = threshold;
  for (const target of targets) {
    const gap = Math.abs(target - at);
    if (gap <= threshold && (best == null || gap < distance)) { distance = gap; best = target; }
  }
  return round(best ?? at);
}

/** The frames a box from one second to another touches (either direction). */
export function boxIndexes(points: readonly KeyframePoint[], from: number, to: number): number[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const out: number[] = [];
  points.forEach((point, index) => { if (point.at >= lo && point.at <= hi) out.push(index); });
  return out;
}

/**
 * Every picked frame moved by the same number of seconds: spacing is kept, and the move stops where the nearest unpicked
 * neighbour (or the clip's own end) stops it. A selection that cannot move at all comes back as the channel it was.
 */
export function moveGroup(
  channel: KeyframeChannel, indexes: readonly number[], dt: number, bounds: { minAt?: number; maxAt?: number } = {},
): KeyframeChannel {
  const picked = new Set(indexes.filter((index) => index >= 0 && index < channel.points.length));
  if (!picked.size || !Number.isFinite(dt)) return channel;
  const points = channel.points;
  let lo = -Infinity;
  let hi = Infinity;
  for (let index = 0; index < points.length; index += 1) {
    if (!picked.has(index)) continue;
    let end = index;
    while (end + 1 < points.length && picked.has(end + 1)) end += 1;
    const before = points[index - 1]?.at;
    const after = points[end + 1]?.at;
    lo = Math.max(lo, (before != null ? before + 0.001 : bounds.minAt ?? 0) - points[index]!.at);
    hi = Math.min(hi, (after != null ? after - 0.001 : bounds.maxAt ?? Infinity) - points[end]!.at);
    index = end;
  }
  if (lo > hi) return channel;
  const shift = round(clamp(dt, lo, hi));
  if (shift === 0) return channel;
  return { ...channel, points: points.map((point, index) => (picked.has(index) ? { ...point, at: round(point.at + shift) } : point)) };
}

/**
 * The picked frames taken away. Null when there is nothing picked or the channel would fall below its floor: a channel
 * with fewer points than its model can hold is not an edit the lane makes.
 */
export function deleteSelection(channel: KeyframeChannel, indexes: readonly number[], floor = 2): KeyframeChannel | null {
  const picked = new Set(indexes.filter((index) => index >= 0 && index < channel.points.length));
  if (!picked.size || channel.points.length - picked.size < floor) return null;
  return { ...channel, points: channel.points.filter((_, index) => !picked.has(index)) };
}

/** A copy of the picked frames, oldest first: what the clipboard holds and a paste writes again. */
export function copySelection(channel: KeyframeChannel, indexes: readonly number[]): KeyframePoint[] {
  const picked = new Set(indexes);
  return channel.points.filter((_, index) => picked.has(index)).map((point) => ({ ...point }));
}

/**
 * Frames pasted at a second, keeping the spacing they had: the oldest lands on `at`, the rest follow at their own
 * offsets, clamped inside the channel's span. A frame already at a landing second is replaced, as a single paste is.
 */
export function pastePoints(
  channel: KeyframeChannel, points: readonly KeyframePoint[], at: number, bounds: { minAt?: number; maxAt?: number } = {},
): KeyframeChannel {
  if (!points.length) return channel;
  const sorted = [...points].sort((a, b) => a.at - b.at);
  const anchor = sorted[0]!.at;
  const lo = bounds.minAt ?? 0;
  const hi = bounds.maxAt ?? Infinity;
  const landed = sorted.map((point) => ({ ...point, at: round(clamp(at + point.at - anchor, lo, hi)) }));
  const moments = new Set(landed.map((point) => point.at));
  const kept = channel.points.filter((point) => ![...moments].some((moment) => Math.abs(point.at - moment) <= 0.001));
  const next = [...kept, ...landed].sort((a, b) => a.at - b.at);
  if (next.length > 128) {
    /* the lane's ceiling: the closest pairs go first, the ends stay */
    while (next.length > 128) {
      let worst = 1;
      let gap = Infinity;
      for (let index = 1; index < next.length - 1; index += 1) {
        const nearest = Math.min(next[index]!.at - next[index - 1]!.at, next[index + 1]!.at - next[index]!.at);
        if (nearest < gap) { gap = nearest; worst = index; }
      }
      next.splice(worst, 1);
    }
  }
  return { ...channel, points: next };
}

/** The next frame's second after `at` (or before it, going back), across every frame the lane draws. */
export function neighborAt(points: readonly KeyframePoint[], at: number, direction: 1 | -1): number | null {
  const times = points.map((point) => point.at).sort((a, b) => a - b);
  if (direction > 0) return times.find((time) => time > at + 1e-6) ?? null;
  for (let index = times.length - 1; index >= 0; index -= 1) {
    if (times[index]! < at - 1e-6) return times[index]!;
  }
  return null;
}
