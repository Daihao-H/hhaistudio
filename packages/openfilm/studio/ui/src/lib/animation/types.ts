/**
 * The animation vocabulary every animated value shares (plan §4.1–4.2): easing, typed keyframe points, a property
 * channel contract, and the transform a clip's motion works on.
 *
 * Pure data and types only: no DOM, no React, no document writes. Existing models keep their own serialization —
 * `lib/keyframe-model.ts` adapts them to channels — so this file adds a shared vocabulary rather than a second
 * document. `PropertyChannel` is the contract M1 implements over those adapters.
 */

/** One side of a cubic-bezier handle, in normalized curve space. */
export interface Handle2D {
  dx: number;
  dy: number;
}

export type EasingPreset = 'ease-in' | 'ease-out' | 'ease-in-out';

/** How a segment leaves a keyframe. Absent easing means `linear`, as the document already reads it. */
export type Easing =
  | { kind: 'linear' }
  | {
      kind: 'hold';
      /**
       * Only when a stored segment arriving at this keyframe has a curve of its own: the handle it ends on. A hold
       * still holds its value — the handle shapes the segment before it, which `hold` does not speak for.
       */
      in?: Handle2D;
    }
  | { kind: 'preset'; preset: EasingPreset }
  | { kind: 'bezier'; in: Handle2D; out: Handle2D; linked: boolean };

export const LINEAR_EASING: Easing = Object.freeze({ kind: 'linear' });
export const HOLD_EASING: Easing = Object.freeze({ kind: 'hold' });

export function presetEasing(preset: EasingPreset): Easing {
  return { kind: 'preset', preset };
}

export function bezierEasing(inHandle: Handle2D, outHandle: Handle2D, linked = true): Easing {
  return { kind: 'bezier', in: { ...inHandle }, out: { ...outHandle }, linked };
}

/** One keyframe of any value type, on its channel's clock (seconds). */
export interface PropertyKeyframePoint<V> {
  t: number;
  value: V;
  easing: Easing;
}

/**
 * One animated property. `enabled` is the animation switch: false keeps the keyframes and stops them driving the
 * value, so turning animation back on restores the curve instead of silently clearing it.
 *
 * The operations mirror the document edits M1 needs: evaluate, shift, trim, clone and paste. They are declared here
 * so the UI, tests and export share one contract; M1 supplies the implementation over the existing models.
 */
export interface PropertyChannel<V> {
  /** Stable property name (`translate.x`, `scale`, `opacity`…). */
  prop: string;
  enabled: boolean;
  /** Oldest first, on this channel's clock. */
  keyframes: readonly PropertyKeyframePoint<V>[];
  valueAt(t: number): V;
  shift(dt: number): void;
  trim(start: number, end: number): void;
  clone(): PropertyChannel<V>;
  /** Paste a copy of `source`'s keyframes, offset to `at`; `pinToClip` keeps it relative to the clip start. */
  pasteAt(at: number, source: PropertyChannel<V>, opts: { pinToClip: boolean }): void;
}

/** A clip's transform. Anchors are 0..1 of the clip box, so 0.5/0.5 is the old center. */
export interface Transform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  uniformScale: boolean;
  rotation: number;
  anchorX: number;
  anchorY: number;
  opacity: number;
}

/** The identity transform: center anchor, no offset, unit scale, no rotation, fully opaque. */
export const DEFAULT_TRANSFORM: Readonly<Transform> = Object.freeze({
  x: 0,
  y: 0,
  scaleX: 1,
  scaleY: 1,
  uniformScale: true,
  rotation: 0,
  anchorX: 0.5,
  anchorY: 0.5,
  opacity: 1,
});

/** A fresh, mutable copy of the identity transform. */
export function defaultTransform(overrides: Partial<Transform> = {}): Transform {
  return { ...DEFAULT_TRANSFORM, ...overrides };
}
