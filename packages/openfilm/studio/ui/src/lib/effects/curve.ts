/**
 * E-15: the curve editor's arithmetic. A curve is the four cubic-bezier control points CSS spells; the preview, the
 * animation and the editor all evaluate it through `bezierAt` in keyframes.ts, so what the editor draws is what plays.
 * Pure on purpose: dragging is clamped here, and a test can hold a handle without a DOM.
 */
import { bezierAt, curveOf, EASE_CURVES, isLinearCurve } from './keyframes.ts';
import type { EaseCurve, Keyframe } from './model.ts';

/** The names the editor offers as one-click curves; the same four CSS defines. */
export const CURVE_PRESETS: readonly ('linear' | 'ease-in' | 'ease-out' | 'ease-in-out')[] =
  ['linear', 'ease-in', 'ease-out', 'ease-in-out'];

/** The curve a keyframe animates out with (its own, or the one its name stands for). */
export function curveOfPoint(point: Keyframe): EaseCurve {
  return curveOf(point);
}

/** The preset a curve is exactly, when it is one; null for a curve the user shaped. */
export function presetOf(curve: EaseCurve): (typeof CURVE_PRESETS)[number] | null {
  for (const name of CURVE_PRESETS) {
    const preset = EASE_CURVES[name]!;
    if (preset.every((value, i) => value === curve[i])) return name;
  }
  return null;
}

/**
 * A curve with one handle moved. The x of a handle stays inside its own half (0–1 overall) so the curve can always be
 * read left to right; y is allowed outside the box, as CSS allows an overshoot. Handle 1 starts the segment, handle 2
 * ends it.
 */
export function withHandle(curve: EaseCurve, handle: 1 | 2, x: number, y: number): EaseCurve {
  const clamp = (value: number, low: number, high: number): number =>
    Math.max(low, Math.min(high, Number.isFinite(value) ? value : low));
  const next: [number, number, number, number] = [curve[0], curve[1], curve[2], curve[3]];
  if (handle === 1) {
    next[0] = clamp(x, 0, 1);
    next[1] = clamp(y, -0.5, 1.5);
  } else {
    next[2] = clamp(x, 0, 1);
    next[3] = clamp(y, -0.5, 1.5);
  }
  return next;
}

/** Points along a curve for the editor's path, from (0,0) to (1,1); `steps` segments, so `steps + 1` points. */
export function sampleCurve(curve: EaseCurve, steps = 24): { x: number; y: number }[] {
  const count = Math.max(1, Math.floor(steps));
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i <= count; i += 1) {
    const x = i / count;
    points.push({ x, y: bezierAt(curve, x) });
  }
  return points;
}

/** The curve as CSS writes it, for anything that needs to print an easing. */
export function curveCss(curve: EaseCurve): string {
  return isLinearCurve(curve) ? 'linear' : `cubic-bezier(${curve.map((value) => round(value)).join(', ')})`;
}

/** Three decimals are as much as a handle drag can mean, and keep the written curve short. */
function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
