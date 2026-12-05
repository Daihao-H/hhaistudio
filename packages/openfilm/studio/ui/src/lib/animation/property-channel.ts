/**
 * One editable keyframe channel (plan 4.1, §7.1–7.2): the operations a curve editor, a keyframe lane and a paste
 * command need, over the vocabulary in `types.ts`.
 *
 * It is not a second document. A channel is points on one clock; `keyframe-model.ts` reads and writes the models that
 * already hold them (`motion`, `volumeCurve`, `speedCurve`, `timeRemap`, effect keyframes). This file only owns the
 * arithmetic between points, so a value read here and a value the renderer samples there can be compared directly.
 *
 * Clocks: `t` is a second on the channel's own clock (`clip` by default). When the channel is given the clip it belongs
 * to, `toFilm`/`fromFilm` are the only places a channel second and a film second are converted — the same conversion
 * `keyframe-model.ts` uses, so a keyframe dropped at the playhead lands on the frame the user saw.
 *
 * Pure: no DOM, no React, no writes to the clip or the film.
 */
import { bezierAt, EASE_CURVES, type KeyframeClip } from '../effects/keyframes.ts';
import { channelSecondsOf, filmSecondsOf, type KeyframeClock } from '../keyframe-model.ts';
import {
  HOLD_EASING, LINEAR_EASING,
  type Easing, type PropertyChannel, type PropertyKeyframePoint,
} from './types.ts';

/** Points closer than this are the same frame: stored times round to the millisecond. */
export const SAME_T = 1e-3;

/** What a channel is built from: its name, its points, and the clip whose clock they are on. */
export interface ChannelInit<V> {
  /** Stable property name (`translate.x`, `scale`, `opacity`, `effect.<id>.<param>`…). */
  prop: string;
  /** The animation switch; false keeps the points and only stops them driving the value. Default true. */
  enabled?: boolean;
  /** Oldest first, on `clock`. Copied, so the caller's array is never written. */
  keyframes?: readonly PropertyKeyframePoint<V>[];
  /** Which second `t` names. Default `clip`, the clock `motion` keyframes are stored on. */
  clock?: KeyframeClock;
  /** The clip the channel belongs to, for `toFilm` / `fromFilm`. Without it the two clocks are the same. */
  clip?: KeyframeClip;
}

/**
 * What a clear takes away (plan M1-4): the points and the animation switch, copied rather than shared, so one undo — or
 * switching an animation back on — can put the channel back exactly as it was. Clearing is its own operation: the
 * switch never takes points away.
 */
export interface ChannelSnapshot<V> {
  enabled: boolean;
  keyframes: PropertyKeyframePoint<V>[];
}

/**
 * An editable channel of one property. Every operation is in place, as `PropertyChannel` declares; `clone` is the
 * copy that a clipboard, an undo snapshot or a second clip holds.
 */
export class EditableChannel<V> implements PropertyChannel<V> {
  prop: string;
  enabled: boolean;
  keyframes: PropertyKeyframePoint<V>[];
  readonly clock: KeyframeClock;
  private readonly clip?: KeyframeClip;

  constructor(init: ChannelInit<V>) {
    this.prop = init.prop;
    this.enabled = init.enabled ?? true;
    this.clock = init.clock ?? 'clip';
    this.clip = init.clip;
    this.keyframes = [...(init.keyframes ?? [])]
      .map((point) => ({ t: point.t, value: point.value, easing: cloneEasing(point.easing) }))
      .sort((a, b) => a.t - b.t);
  }

  /**
   * The value at a second on this channel's clock: the ends hold outside the first and last point, a `hold` segment
   * keeps the left value, and every other segment mixes with the curve its two ends describe. A value that is not a
   * number cannot be mixed, so its segment holds the left value instead of inventing one.
   */
  valueAt(t: number): V {
    const points = this.keyframes;
    if (!points.length) return undefined as unknown as V;
    const moment = Number.isFinite(t) ? t : points[0]!.t;
    const first = points[0]!;
    if (moment <= first.t) return first.value;
    const last = points[points.length - 1]!;
    if (moment >= last.t) return last.value;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1]!;
      const b = points[i]!;
      if (moment > b.t) continue;
      if (a.easing.kind === 'hold') return a.value;
      const span = b.t - a.t;
      const progress = span > 0 ? (moment - a.t) / span : 1;
      const mixed = mix(a.value, b.value, bezierAt(segmentCurve(a, b), progress));
      return mixed === undefined ? a.value : mixed;
    }
    return last.value;
  }

  /**
   * Every point moved `dt` seconds on this channel's clock. Keys pushed before the channel starts are dropped — they
   * name a second the clip no longer has — and a zero or non-finite `dt` changes nothing.
   */
  shift(dt: number): void {
    if (!Number.isFinite(dt) || dt === 0) return;
    this.keyframes = this.keyframes
      .filter((point) => Number.isFinite(point.t) && point.t + dt >= -SAME_T)
      .map((point) => ({ ...point, t: Math.max(0, point.t + dt) }));
  }

  /**
   * The points limited to the window [start, end] on this channel's clock. Points outside are dropped and the two
   * edges become points carrying the value the channel already read there, shaped out by the segment they fall in, so
   * a trim narrows the curve without changing what was on screen at the window's edges.
   */
  trim(start: number, end: number): void {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    const points = this.keyframes;
    if (!points.length) return;
    const startPoint = points.find((point) => Math.abs(point.t - start) <= SAME_T) ?? this.edgeAt(points, start);
    const endPoint = points.find((point) => Math.abs(point.t - end) <= SAME_T) ?? this.edgeAt(points, end);
    const kept = points.filter((point) => point.t > start + SAME_T && point.t < end - SAME_T);
    this.keyframes = [startPoint, ...kept, endPoint];
  }

  /** A copy that shares nothing mutable with this channel: points, easing and object values are all copied. */
  clone(): EditableChannel<V> {
    return new EditableChannel<V>({
      prop: this.prop,
      enabled: this.enabled,
      clock: this.clock,
      clip: this.clip,
      keyframes: this.keyframes.map((point) => ({
        t: point.t,
        value: cloneValue(point.value),
        easing: cloneEasing(point.easing),
      })),
    });
  }

  /**
   * Paste a copy of `source`'s points onto this channel.
   *
   * `at` is on this channel's clock. With `pinToClip` the copied block starts there (its first point lands on `at`,
   * so the curve stays relative to the clip start however the clip is moved); without it `at` is a plain shift and the
   * block keeps its own spacing. Pasting replaces this channel's points, as a paste of a curve does; the animation
   * switch is this channel's own and is not taken from the source.
   */
  pasteAt(at: number, source: PropertyChannel<V>, opts: { pinToClip: boolean }): void {
    if (!Number.isFinite(at) || !source.keyframes.length) return;
    const first = source.keyframes[0]!;
    const offset = opts.pinToClip ? at - first.t : at;
    this.keyframes = sortUnique(source.keyframes.map((point) => ({
      t: point.t + offset,
      value: cloneValue(point.value),
      easing: cloneEasing(point.easing),
    })));
  }

  /**
   * The animation switch (plan M1-4): false keeps every point and only stops them driving the value, so switching it
   * back on restores the animation exactly. A caller that evaluates a channel checks this before it reads `valueAt`.
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled !== false;
  }

  /** What this channel holds, as a copy: the snapshot a clear hands back and an undo keeps. */
  snapshot(): ChannelSnapshot<V> {
    return {
      enabled: this.enabled,
      keyframes: this.keyframes.map((point) => ({ t: point.t, value: cloneValue(point.value), easing: cloneEasing(point.easing) })),
    };
  }

  /**
   * Take every point away and hand back what was there. Its own operation, never a side effect of the switch: a clear
   * is an edit a caller records, so one undo puts the points back.
   */
  clear(): ChannelSnapshot<V> {
    const snapshot = this.snapshot();
    this.keyframes = [];
    return snapshot;
  }

  /** Put a snapshot back, switch and points alike; a later point at the same time wins, as a paste does. */
  restore(snapshot: ChannelSnapshot<V>): void {
    this.enabled = snapshot.enabled !== false;
    this.keyframes = sortUnique(snapshot.keyframes.map((point) => ({
      t: point.t,
      value: cloneValue(point.value),
      easing: cloneEasing(point.easing),
    })));
  }

  /** The film second a channel second is shown at (identity when the channel has no clip). */
  toFilm(t: number): number {    return this.clip ? filmSecondsOf(this.clip, this.clock, t) : t;
  }

  /** The channel second a film second names, the inverse of `toFilm`. */
  fromFilm(filmSeconds: number): number {
    return this.clip ? channelSecondsOf(this.clip, this.clock, filmSeconds) : filmSeconds;
  }

  /** The points against the timeline's axis, for drawing them where the playhead can reach them. */
  pointsOnFilm(): { t: number; value: V; easing: Easing }[] {
    return this.keyframes.map((point) => ({ t: this.toFilm(point.t), value: point.value, easing: point.easing }));
  }

  /** A point at a trim edge: the value read there, shaped out by the segment it falls in. */
  private edgeAt(points: readonly PropertyKeyframePoint<V>[], t: number): PropertyKeyframePoint<V> {
    const left = points.filter((point) => point.t < t).pop();
    return { t, value: this.valueAt(t), easing: cloneEasing(left?.easing ?? LINEAR_EASING) };
  }
}

/** A channel of one property, built from points that are copied rather than kept. */
export function createChannel<V>(init: ChannelInit<V>): EditableChannel<V> {
  return new EditableChannel<V>(init);
}

/* ── the curve between two points ─────────────────────────────────────────── */

/**
 * The cubic-bezier control points of the segment `a`→`b`, in the unit square CSS uses. The left point's `out` handle
 * and the right point's `in` handle are absolute normalized positions, so a pair of bezier points round-trips through
 * a segment without any offset arithmetic. A side that is not bezier takes its named curve's control point (linear
 * when it names nothing), and a bezier facing a linear end finishes at (1, 1).
 */
function segmentCurve(a: PropertyKeyframePoint<unknown>, b: PropertyKeyframePoint<unknown>): readonly [number, number, number, number] {
  const fallback = namedCurve(a.easing);
  const out = a.easing.kind === 'bezier' ? a.easing.out : null;
  const incoming = b.easing.kind === 'bezier' ? b.easing.in : b.easing.kind === 'hold' ? b.easing.in ?? null : null;
  return [
    out ? clamp01(out.dx) : fallback[0],
    out ? finiteOr(out.dy, fallback[1]) : fallback[1],
    incoming ? clamp01(incoming.dx) : out ? 1 : fallback[2],
    incoming ? finiteOr(incoming.dy, fallback[3]) : out ? 1 : fallback[3],
  ];
}

/** The controls a preset or unnamed easing stands for; `linear` when it names no curve. */
function namedCurve(easing: Easing): readonly [number, number, number, number] {
  return easing.kind === 'preset' ? EASE_CURVES[easing.preset]! : EASE_CURVES.linear!;
}

/* ── values, points and easing copies ─────────────────────────────────────── */

function mix<V>(a: V, b: V, progress: number): V | undefined {
  const from = finiteNumber(a);
  const to = finiteNumber(b);
  return from === null || to === null ? undefined : ((from + (to - from) * progress) as V);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

/** A point value that a clipboard or an undo can hold without aliasing the channel it came from. */
function cloneValue<V>(value: V): V {
  if (value === null || typeof value !== 'object') return value;
  return structuredClone(value);
}

/** An easing whose handles are its own; the linear and hold singletons are frozen and safely shared. */
function cloneEasing(easing: Easing): Easing {
  if (easing === LINEAR_EASING || easing === HOLD_EASING) return easing;
  if (easing.kind === 'linear') return LINEAR_EASING;
  if (easing.kind === 'hold') return easing.in ? { kind: 'hold', in: { ...easing.in } } : HOLD_EASING;
  if (easing.kind === 'preset') return { kind: 'preset', preset: easing.preset };
  return { kind: 'bezier', in: { ...easing.in }, out: { ...easing.out }, linked: easing.linked };
}

/** Oldest first, one point per frame; a later point replaces an earlier one at the same time. */
function sortUnique<V>(points: PropertyKeyframePoint<V>[]): PropertyKeyframePoint<V>[] {
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const out: PropertyKeyframePoint<V>[] = [];
  for (const point of sorted) {
    if (out.length && point.t - out[out.length - 1]!.t < SAME_T) out[out.length - 1] = point;
    else out.push(point);
  }
  return out;
}
