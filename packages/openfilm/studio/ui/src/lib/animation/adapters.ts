/**
 * The bridge between the stored keyframe models and an editable channel (plan M1-2).
 *
 * `keyframe-model.ts` already reads every model into `KeyframeChannel`s, whose points carry the model's own easing name
 * (`hold`, `ease-out`, `cubic-bezier(…)`). An `EditableChannel` works on `Easing` objects. This file converts one into
 * the other and back, so a curve editor edits a channel and commits the result through the writer that model already
 * has — no serialization is duplicated and old films keep reading exactly as they did.
 *
 * Easing placement: a stored segment's curve is named on its left point. A bezier point therefore takes the segment's
 * two control points as its `out` handle, and its `in` handle from the previous point's curve, which is the pair the
 * segment evaluator reads. Committing turns the pair back into the one name the model stores.
 *
 * Pure: no DOM, no React, no writes to the clip or the film.
 */
import { EASE_CURVES } from '../effects/keyframes.ts';
import {
  withChannel, type ChannelClip, type ChannelWrite, type KeyframeChannel, type KeyframePoint,
} from '../keyframe-model.ts';
import { createChannel, type EditableChannel } from './property-channel.ts';
import {
  HOLD_EASING, bezierEasing,
  type Easing, type EasingPreset,
} from './types.ts';

/** A stored channel and the same channel as the curve editor edits it. */
export interface AdaptedChannel {
  /** The channel as the model reads it: its kind, range, unit and clock stay the write's template. */
  readonly source: KeyframeChannel;
  readonly editable: EditableChannel<number>;
  /** The clip fields (and film `@keyframes`) that now carry the edited points. */
  commit(clip: ChannelClip, keyframes?: Record<string, string>): ChannelWrite | null;
}

/** One stored channel, editable; `clip` is only needed for a channel that must convert its own seconds to film time. */
export function adaptChannel(source: KeyframeChannel, clip?: ChannelClip): AdaptedChannel {
  const points = source.points.map((point, index) => ({
    t: point.at,
    value: point.value,
    easing: easingAt(source.points, index),
  }));
  const editable = createChannel<number>({ prop: source.key, enabled: source.enabled !== false, keyframes: points, clock: source.clock, clip });
  return {
    source,
    editable,
    commit(clipIn, keyframesIn) {
      const written: KeyframePoint[] = editable.keyframes.map((point, index) => {
        const ease = easeAt(editable.keyframes, index);
        return { at: point.t, value: point.value, ...(ease ? { ease } : {}) };
      });
      return withChannel(clipIn, keyframesIn, {
        ...source, points: written, enabled: editable.enabled,
      });
    },
  };
}

/** Every channel of a clip, editable, in the order a curve editor shows them. */
export function adaptChannels(channels: readonly KeyframeChannel[], clip?: ChannelClip): AdaptedChannel[] {
  return channels.map((channel) => adaptChannel(channel, clip));
}

/* ── a stored easing name ↔ an easing object ──────────────────────────────── */

/** The curve a stored point's name stands for: a preset's four numbers, or the one a hand-shaped curve writes. */
function curveOfName(ease: string | undefined): readonly [number, number, number, number] {
  if (ease?.startsWith('cubic-bezier(')) {
    const numbers = ease.slice(ease.indexOf('(') + 1, -1).split(',').map((n) => Number.parseFloat(n.trim()));
    if (numbers.length === 4 && numbers.every(Number.isFinite)) return numbers as unknown as readonly [number, number, number, number];
  }
  return EASE_CURVES[ease ?? ''] ?? EASE_CURVES.linear!;
}

/**
 * The easing of point `index`: its own stored curve becomes the out handle; its in handle is the previous point's
 * curve end, because a stored segment names the whole curve on its left point. Linear is the bezier (0, 0) → (1, 1),
 * so every segment reconstructs exactly the curve it was read from, and the commit can name it again.
 */
function easingAt(points: readonly KeyframePoint[], index: number): Easing {
  const before = index > 0 ? curveOfName(points[index - 1]!.ease) : null;
  if (points[index]!.ease === 'hold') {
    return before ? { kind: 'hold', in: { dx: before[2], dy: before[3] } } : HOLD_EASING;
  }
  const curve = curveOfName(points[index]!.ease);
  return bezierEasing(
    { dx: before ? before[2] : 0, dy: before ? before[3] : 1 },
    { dx: curve[0], dy: curve[1] },
  );
}

/** The name point `index` stores, its out-handle paired with the next point's in-handle into one curve. */
function easeAt(points: readonly { easing: Easing }[], index: number): string | undefined {
  const easing = points[index]!.easing;
  if (index >= points.length - 1) return undefined;
  if (easing.kind === 'hold') return 'hold';
  if (easing.kind === 'linear') return undefined;
  if (easing.kind === 'preset') return easing.preset;
  const next = points[index + 1]!.easing;
  const curve: readonly [number, number, number, number] = [
    easing.out.dx, easing.out.dy,
    next.kind === 'bezier' ? next.in.dx : next.kind === 'hold' && next.in ? next.in.dx : 1,
    next.kind === 'bezier' ? next.in.dy : next.kind === 'hold' && next.in ? next.in.dy : 1,
  ];
  if (isLinear(curve)) return undefined;
  return presetOf(curve) ?? `cubic-bezier(${curve.join(', ')})`;
}

function isLinear(curve: readonly [number, number, number, number]): boolean {
  return curve[0] === 0 && curve[1] === 0 && curve[2] === 1 && curve[3] === 1;
}

function presetOf(curve: readonly [number, number, number, number]): EasingPreset | null {
  for (const preset of ['ease-in', 'ease-out', 'ease-in-out'] as const) {
    const known = EASE_CURVES[preset]!;
    if (known.every((value, i) => value === curve[i])) return preset;
  }
  return null;
}
