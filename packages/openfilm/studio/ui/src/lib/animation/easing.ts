/**
 * One easing vocabulary for every keyframed value (plan 4.1, M1-5): the four kinds the editor offers, the names a
 * person reads, the CSS a stored film writes, and the handle constraints a curve editor drags within.
 *
 * A segment is shaped by its left point's `out` handle and its right point's `in` handle (see `property-channel.ts`).
 * Handles are control points in the unit square, so a linked pair is the mirror of the other about (0.5, 0.5) — the
 * smooth S a person gets by dragging one side of an easy-ease keyframe.
 *
 * Pure: no DOM, no React.
 */
import { EASE_CURVES } from '../effects/keyframes.ts';
import {
  HOLD_EASING, LINEAR_EASING, bezierEasing, presetEasing,
  type Easing, type EasingPreset, type Handle2D,
} from './types.ts';

/** The names the inspector offers; `Custom` is a hand-shaped curve, not a choice. */
export type EasingLabel = 'Linear' | 'Hold' | 'Ease In' | 'Ease Out' | 'Ease In Out' | 'Easy Ease' | 'Custom';

const PRESET_OF_LABEL: Record<string, EasingPreset> = {
  'ease in': 'ease-in',
  'ease out': 'ease-out',
  'ease in out': 'ease-in-out',
};

/** The easy-ease curve both sides of a keyframe share when its handles are linked. */
const EASY_EASE = { out: { dx: 0.42, dy: 0 }, in: { dx: 0.58, dy: 1 } } as const;

/** A name as a person types it, folded: case, spaces, dashes and underscores do not matter. */
const fold = (name: string): string => name.trim().toLowerCase().replace(/[\s_-]+/g, ' ');

/** The easing a name stands for; null when it is not one the editor offers. */
export function easingFromLabel(label: string): Easing | null {
  const key = fold(label);
  if (key === 'linear') return LINEAR_EASING;
  if (key === 'hold') return HOLD_EASING;
  if (key === 'easy ease') return bezierEasing(EASY_EASE.in, EASY_EASE.out, true);
  const preset = PRESET_OF_LABEL[key];
  return preset ? presetEasing(preset) : null;
}

/** What a person calls this easing, in the same vocabulary. */
export function easingLabel(easing: Easing): EasingLabel {
  if (easing.kind === 'linear') return 'Linear';
  if (easing.kind === 'hold') return 'Hold';
  if (easing.kind === 'preset') {
    return easing.preset === 'ease-in' ? 'Ease In' : easing.preset === 'ease-out' ? 'Ease Out' : 'Ease In Out';
  }
  return near(easing.out, EASY_EASE.out) && near(easing.in, EASY_EASE.in) && easing.linked ? 'Easy Ease' : 'Custom';
}

/**
 * The easing a stored film's CSS name stands for: `hold`, a named preset, or a hand-shaped `cubic-bezier(...)`, whose
 * two control points become the segment's out and in handles. Anything else reads as linear, as the film always did.
 */
export function easingFromCss(ease: string | undefined): Easing {
  const text = ease?.trim();
  if (!text || text === 'linear') return LINEAR_EASING;
  if (text === 'hold' || text === 'steps(1, end)') return HOLD_EASING;
  const preset = (['ease-in', 'ease-out', 'ease-in-out'] as const).find((name) => name === text);
  if (preset) return presetEasing(preset);
  const m = /^cubic-bezier\(([^)]+)\)$/.exec(text);
  if (!m) return LINEAR_EASING;
  const numbers = m[1]!.split(',').map((n) => Number.parseFloat(n.trim()));
  if (numbers.length !== 4 || !numbers.every(Number.isFinite)) return LINEAR_EASING;
  return bezierEasing({ dx: numbers[2]!, dy: numbers[3]! }, { dx: numbers[0]!, dy: numbers[1]! });
}

/** The CSS name a film stores for this easing: a preset's own name, `hold`'s step, or the curve's four numbers. */
export function easingToCss(easing: Easing): string {
  if (easing.kind === 'linear') return 'linear';
  if (easing.kind === 'hold') return 'steps(1, end)';
  if (easing.kind === 'preset') {
    const curve = EASE_CURVES[easing.preset]!;
    return `cubic-bezier(${curve.join(', ')})`;
  }
  const { out, in: incoming } = easing;
  return `cubic-bezier(${[out.dx, out.dy, incoming.dx, incoming.dy].map(round).join(', ')})`;
}

/** Handles kept in the unit square's x range and within a unit of it vertically: CSS's own reach, no further. */
export function constrainEasing(easing: Easing): Easing {
  if (easing.kind !== 'bezier') return easing;
  return { ...easing, in: constrainHandle(easing.in), out: constrainHandle(easing.out) };
}

/**
 * One handle moved, the other following when the pair is linked: the mirrored point about (0.5, 0.5), which is the
 * smooth tangent a person expects from a linked keyframe. Unlinked, only the side dragged changes.
 */
export function withHandle(easing: Easing, side: 'in' | 'out', handle: Handle2D, linked = easing.kind === 'bezier' ? easing.linked : true): Easing {
  if (easing.kind !== 'bezier') return easing;
  const moved = constrainHandle(handle);
  const mirrored = constrainHandle({ dx: 1 - moved.dx, dy: 1 - moved.dy });
  return side === 'out'
    ? { ...easing, linked, out: moved, ...(linked ? { in: mirrored } : {}) }
    : { ...easing, linked, in: moved, ...(linked ? { out: mirrored } : {}) };
}

function constrainHandle(handle: Handle2D): Handle2D {
  return { dx: round(clamp(finiteOr(handle.dx, 0), 0, 1)), dy: round(clamp(finiteOr(handle.dy, 0), -1, 1)) };
}

const finiteOr = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const round = (value: number): number => Math.round(value * 1000) / 1000;
const near = (a: Handle2D, b: { dx: number; dy: number }): boolean => Math.abs(a.dx - b.dx) < 1e-9 && Math.abs(a.dy - b.dy) < 1e-9;
