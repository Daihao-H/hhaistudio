/**
 * The clip transform model (plan 4.2): where a clip sits, how it is scaled, turned and faded, and the anchor it does
 * that about. One model feeds the preview CSS and the numbers an export maps, so a canvas and an exported frame cannot
 * disagree about an anchor or a non-uniform scale.
 *
 * Coordinates: `x` / `y` are offsets from the clip box's own top-left, as film.html's `box` writes them. `anchorX` /
 * `anchorY` are fractions of the box (0..1), so 0.5 / 0.5 is the center rotation the old editor already had. A local
 * point is a pixel in the box's own size; `stagePointOf` is the one place scale, turn and anchor are combined.
 *
 * Pure: no DOM, no React, no document writes.
 */
import { DEFAULT_TRANSFORM, type Transform } from './types.ts';

export { DEFAULT_TRANSFORM, type Transform };

/** A clip's box in its own picture's pixels, at its place on the stage. */
export interface TransformBox {
  w: number;
  h: number;
  x?: number;
  y?: number;
}

/** A point on the stage, in stage px. */
export interface StagePoint {
  x: number;
  y: number;
}

/** The identity transform, with any fields given laid over it. */
export function resolveTransform(overrides: Partial<Transform> = {}): Transform {
  return { ...DEFAULT_TRANSFORM, ...overrides };
}

/** The anchor in the box's own pixels, from the box's top-left. */
export function anchorInBox(t: Transform, box: TransformBox): StagePoint {
  return { x: t.anchorX * box.w, y: t.anchorY * box.h };
}

/** Where the anchor is on the stage: the one point scaling and turning do not move (only `x` / `y` do). */
export function anchorOnStage(t: Transform, box: TransformBox): StagePoint {
  return { x: (box.x ?? 0) + t.anchorX * box.w + t.x, y: (box.y ?? 0) + t.anchorY * box.h + t.y };
}

/**
 * A point of the box (its own pixels, from its top-left) as it shows on the stage: taken from the anchor, scaled per
 * axis, turned clockwise about the anchor, then moved by `x` / `y`. The anchor itself always lands on
 * `anchorOnStage`, whichever way and however much the clip is scaled.
 */
export function stagePointOf(t: Transform, box: TransformBox, point: StagePoint): StagePoint {
  const anchor = anchorOnStage(t, box);
  const dx = (point.x - t.anchorX * box.w) * t.scaleX;
  const dy = (point.y - t.anchorY * box.h) * t.scaleY;
  const rad = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: anchor.x + dx * cos - dy * sin, y: anchor.y + dx * sin + dy * cos };
}

/** The box's four corners as they show on the stage, clockwise from its top-left. */
export function cornersOnStage(t: Transform, box: TransformBox): [StagePoint, StagePoint, StagePoint, StagePoint] {
  return [
    stagePointOf(t, box, { x: 0, y: 0 }),
    stagePointOf(t, box, { x: box.w, y: 0 }),
    stagePointOf(t, box, { x: box.w, y: box.h }),
    stagePointOf(t, box, { x: 0, y: box.h }),
  ];
}

/** The size the box shows at, before turning: its own size scaled per axis. */
export function scaledSize(t: Transform, box: TransformBox): { w: number; h: number } {
  return { w: box.w * t.scaleX, h: box.h * t.scaleY };
}

/* ── writing the model ────────────────────────────────────────────────────── */

/** A scale set on one axis. With `uniformScale` the other axis follows it, which is what the lock means. */
export function withScale(t: Transform, axis: 'x' | 'y', value: number): Transform {
  const next = Number.isFinite(value) ? value : 1;
  return t.uniformScale
    ? { ...t, scaleX: next, scaleY: next }
    : axis === 'x' ? { ...t, scaleX: next } : { ...t, scaleY: next };
}

/** Lock or unlock the axes. Locking adopts the x scale for both, so the next edit cannot silently skew the clip. */
export function withUniformScale(t: Transform, uniform: boolean): Transform {
  return uniform && t.scaleX !== t.scaleY ? { ...t, uniformScale: true, scaleY: t.scaleX } : { ...t, uniformScale: uniform };
}

/** Anchors kept inside the box, in a tenth of a percent. */
export function withAnchor(t: Transform, x: number, y: number): Transform {
  return {
    ...t,
    anchorX: clamp01(x, t.anchorX),
    anchorY: clamp01(y, t.anchorY),
  };
}

const clamp01 = (value: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;

/** Every numeric field mixed as numbers; the uniform lock comes from the start, the place a change happens. */
export function interpolateTransforms(from: Transform, to: Transform, progress: number): Transform {
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const mix = (a: number, b: number): number => a + (b - a) * p;
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    scaleX: mix(from.scaleX, to.scaleX),
    scaleY: mix(from.scaleY, to.scaleY),
    uniformScale: from.uniformScale,
    rotation: mix(from.rotation, to.rotation),
    anchorX: mix(from.anchorX, to.anchorX),
    anchorY: mix(from.anchorY, to.anchorY),
    opacity: mix(from.opacity, to.opacity),
  };
}

/* ── the two readings of one model ────────────────────────────────────────── */

/** The CSS declarations a preview draws the transform with: its turn and scale about its anchor, its offset and fade. */
export function transformCss(t: Transform): {
  transform: string;
  transformOrigin: string;
  opacity: string;
} {
  return {
    transform: cssTransform(t),
    transformOrigin: `${percent(t.anchorX)} ${percent(t.anchorY)}`,
    opacity: String(t.opacity),
  };
}

/** The CSS `transform` alone: offset, then turn, then scale, all about `transform-origin`. */
export function cssTransform(t: Transform): string {
  const parts: string[] = [];
  if (t.x !== 0 || t.y !== 0) parts.push(`translate(${number(t.x)}px, ${number(t.y)}px)`);
  if (t.rotation !== 0) parts.push(`rotate(${number(t.rotation)}deg)`);
  if (t.scaleX !== 1 || t.scaleY !== 1) parts.push(`scale(${number(t.scaleX)}, ${number(t.scaleY)})`);
  return parts.length ? parts.join(' ') : 'none';
}

/**
 * The same model as an exporter reads it: the numbers, under the names a render map uses. `transformCss` is written
 * from these fields, never from a second set of values, so a preview and an exported frame share an anchor and a
 * non-uniform scale.
 */
export interface TransformExport {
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

export function transformExport(t: Transform): TransformExport {
  return {
    x: t.x,
    y: t.y,
    scaleX: t.scaleX,
    scaleY: t.scaleY,
    uniformScale: t.uniformScale,
    rotation: t.rotation,
    anchorX: t.anchorX,
    anchorY: t.anchorY,
    opacity: t.opacity,
  };
}

/** The stage's five numbers (see `stage-types`' `MgTransform`), so existing gestures keep reading the same model. */
export function toStageTransform(t: Transform): { x: number; y: number; scaleX: number; scaleY: number; rotate: number } {
  return { x: t.x, y: t.y, scaleX: t.scaleX, scaleY: t.scaleY, rotate: t.rotation };
}

/** A stage transform read back, the anchor left at the old center and the fade untouched. */
export function fromStageTransform(stage: { x: number; y: number; scaleX: number; scaleY: number; rotate: number }): Transform {
  return resolveTransform({ x: stage.x, y: stage.y, scaleX: stage.scaleX, scaleY: stage.scaleY, rotation: stage.rotate });
}

const number = (value: number): number => Math.round((Number.isFinite(value) ? value : 0) * 1000) / 1000;

/** A fraction of the box as CSS: 0.5 → 50%, 0.333 → 33.3%. */
const percent = (value: number): string => `${number(value * 100)}%`;
