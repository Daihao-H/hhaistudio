/**
 * E-13: effect parameters over time. Pure, and the only place a keyframed value is read — the inspector's `valueAt`,
 * the preview's evaluation at the playhead and the export's keyframe CSS all go through here, so none of them can drift.
 *
 * A keyframe's `t` is the clip's **source** second (the same clock `time` names), so trimming or moving a clip keeps
 * every keyframe on the frame it was placed on, with no shifting pass to forget.
 */
import { clipSpan, filmAt, sourceAt } from '../../../../../src/film-doc.mjs';
import { defaultOf } from './defaults.ts';
import { effectDefOf } from './registry.ts';
import type {
  EaseCurve, EffectChain, EffectInstance, EffectParamValue, Keyframe, KeyframeMap, ParamSpec,
} from './model.ts';

/** Two keyframes closer than this are the same frame: the inspector writes frame-rounded seconds, a stored one is 1e-3. */
const SAME_T = 1e-3;

/**
 * Whether one parameter can be keyframed: a number (or percent/angle), not opted out with `animatable: false`.
 * The single source of this rule — `animatableParams` and the inspector's keyframe controls both read it, so the
 * diamond shown beside a parameter cannot drift from the ones the dock knows how to read.
 */
export function isAnimatableParam(spec: ParamSpec): boolean {
  return (spec.kind === 'number' || spec.kind === 'percent' || spec.kind === 'angle')
    && spec.animatable !== false;
}

/** The parameters that can be keyframed: numeric, and not opted out with `animatable: false`. */
export function animatableParams(effectId: string): ParamSpec[] {
  const def = effectDefOf(effectId);
  if (!def) return [];
  return def.params.filter(isAnimatableParam);
}

/** Whether a stored keyframe names a parameter this build knows how to animate; unknown fields survive round-trips. */
function isAnimatableKey(inst: EffectInstance, key: string): boolean {
  const spec = effectDefOf(inst.effectId)?.params.find((param) => param.key === key);
  return !spec || isAnimatableParam(spec);
}

/** A copy of one animatable parameter's keyframes, oldest first. Never the stored array itself. */
export function keyframesOf(inst: EffectInstance, key: string): Keyframe[] {
  return isAnimatableKey(inst, key) ? [...(inst.keyframes?.[key] ?? [])].sort((a, b) => a.t - b.t) : [];
}

/**
 * Whether the parameter's animation switch is off (plan M1-4): its frames are still stored and drawn, and only stop
 * driving the value. A parameter with no frames is not off — there is nothing to switch.
 */
export function isKeyframeOff(inst: EffectInstance, key: string): boolean {
  return (inst.keyframesOff?.includes(key) ?? false) && (inst.keyframes?.[key]?.length ?? 0) > 0;
}

/** Every stored keyframe list, the switched-off ones included: what an editor draws. */
export function keyframeEntries(inst: EffectInstance): [string, Keyframe[]][] {
  return Object.entries(inst.keyframes ?? {}).filter(([key, points]) => points.length > 0 && isAnimatableKey(inst, key));
}

/** The stored keyframe entries that can affect preview and export. */
export function animatableKeyframeEntries(inst: EffectInstance): [string, Keyframe[]][] {
  return keyframeEntries(inst).filter(([key]) => !isKeyframeOff(inst, key));
}

export function hasKeyframes(inst: EffectInstance): boolean {
  return animatableKeyframeEntries(inst).length > 0;
}

export function chainHasKeyframes(chain: EffectChain): boolean {
  return chain.effects.some((inst) => inst.enabled && hasKeyframes(inst));
}

const numberOr = (value: EffectParamValue | undefined, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const defaultNumber = (effectId: string, key: string): number => {
  const value = defaultOf(effectId, key);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

/**
 * The curves the easing names stand for, as the cubic-bezier control points CSS uses for them (E-13). Keeping the
 * preview's arithmetic and the export's `cubic-bezier(...)` on these four numbers is what makes a scrubbed segment
 * and an exported one the same shape; arbitrary curves arrive with E-15.
 */
export const EASE_CURVES: Record<string, readonly [number, number, number, number]> = {
  linear: [0, 0, 1, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

/** The CSS timing function of an easing name, for the keyframe CSS an export writes. */
export function easeCss(ease: string | undefined): string {
  const curve = EASE_CURVES[ease ?? ''] ?? EASE_CURVES.linear!;
  return curve[0] === 0 && curve[1] === 0 && curve[2] === 1 && curve[3] === 1
    ? 'linear'
    : `cubic-bezier(${curve.join(', ')})`;
}

/** A cubic-bezier's y at x: x is the progress we have, y the progress its curve gives (the CSS definition). */
export function bezierAt(curve: readonly [number, number, number, number], p: number): number {
  const [x1, y1, x2, y2] = curve;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const at = (t: number): number => ((ay * t + by) * t + cy) * t;
  const slope = (t: number): number => (3 * ax * t + 2 * bx) * t + cx;
  const xOf = (t: number): number => ((ax * t + bx) * t + cx) * t;
  const x = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
  if (x === 0 || x === 1) return x;
  /* Newton first (the curve is monotone in x for every curve above), bisection when its slope is flat */
  let t = x;
  for (let i = 0; i < 8; i += 1) {
    const err = xOf(t) - x;
    if (Math.abs(err) < 1e-6) return at(t);
    const d = slope(t);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
    if (t < 0 || t > 1) break;
  }
  let lo = 0;
  let hi = 1;
  t = x;
  for (let i = 0; i < 24; i += 1) {
    const value = xOf(t);
    if (Math.abs(value - x) < 1e-6) break;
    if (value < x) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  return at(t);
}

/** The easing name a keyframe may carry, evaluated at progress `p` in [0, 1]. */
export function easeAt(ease: string | undefined, p: number): number {
  const x = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
  return bezierAt(EASE_CURVES[ease ?? ''] ?? EASE_CURVES.linear!, x);
}

/**
 * The curve a keyframe animates out with: its own (E-15) when it has one, else the one its name stands for. A keyframe
 * written before curves existed has only a name, so it reads exactly as it did.
 */
export function curveOf(point: Keyframe): EaseCurve {
  return point.curve ?? EASE_CURVES[point.ease ?? ''] ?? EASE_CURVES.linear!;
}

/** Whether a curve draws a straight line: a segment on it needs no sampled stops in an export. */
export function isLinearCurve(curve: EaseCurve): boolean {
  return curve[0] === 0 && curve[1] === 0 && curve[2] === 1 && curve[3] === 1;
}

/**
 * A parameter's value at source second `t`: no keyframes means the default (what the instance would show anyway);
 * before/after the first/last keyframe the ends hold; inside a segment the left keyframe's ease shapes the mix.
 *
 * @deprecated Read through `adaptChannel(...).editable.valueAt` (`lib/animation/adapters.ts`), which is the one
 * evaluator the curve editor and export sampling share. Kept for old callers and the M1-2 dual-run snapshot.
 */
export function valueAt(inst: EffectInstance, key: string, t: number): number {
  /* the animation switch is off: the parameter holds its own value, its frames kept for when it is on again */
  if (isKeyframeOff(inst, key)) return numberOr(inst.params[key], defaultNumber(inst.effectId, key));
  const points = keyframesOf(inst, key);
  const fallback = defaultNumber(inst.effectId, key);
  if (!points.length) return fallback;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const moment = Number.isFinite(t) ? t : first.t;
  if (moment <= first.t) return numberOr(first.value, fallback);
  if (moment >= last.t) return numberOr(last.value, fallback);
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (moment >= b.t) continue;
    const span = b.t - a.t;
    const p = span > 0 ? (moment - a.t) / span : 1;
    const from = numberOr(a.value, fallback);
    const to = numberOr(b.value, fallback);
    /* a hold segment keeps the value it left, as the motion model and the channel evaluator already read it */
    if (a.ease === 'hold' && !a.curve) return from;
    return from + (to - from) * bezierAt(curveOf(a), p);
  }
  return numberOr(last.value, fallback);
}

/** The chain as it reads at `t`: every keyframed parameter replaced by its value there. Others are left untouched. */
export function chainAt(chain: EffectChain, t: number): EffectChain {
  if (!chainHasKeyframes(chain)) return chain;
  return {
    effects: chain.effects.map((inst) => {
      if (!inst.keyframes) return inst;
      const params: Record<string, EffectParamValue> = { ...inst.params };
      let changed = false;
      for (const [key] of animatableKeyframeEntries(inst)) {
        params[key] = valueAt(inst, key, t);
        changed = true;
      }
      return changed ? { ...inst, params } : inst;
    }),
  };
}

/** The instance with one keyframe written at `t` (or its value replaced); other keys and the ease already there stay. */
export function setKeyframe(inst: EffectInstance, key: string, t: number, value: EffectParamValue): EffectInstance {
  if (!isAnimatableKey(inst, key) || !Number.isFinite(t) || typeof value !== 'number' || !Number.isFinite(value)) return inst;
  const points = keyframesOf(inst, key);
  const hit = points.find((point) => Math.abs(point.t - t) <= SAME_T);
  const next = hit ? points.map((point) => (point === hit ? { ...point, value } : point)) : [...points, { t: Math.max(0, t), value }];
  next.sort((a, b) => a.t - b.t);
  return withPoints(inst, key, next);
}

/** The instance without the keyframe at `t`; a parameter with none left drops its key entirely. */
export function removeKeyframe(inst: EffectInstance, key: string, t: number): EffectInstance {
  const points = keyframesOf(inst, key);
  const next = points.filter((point) => Math.abs(point.t - t) > SAME_T);
  if (next.length === points.length) return inst;
  return withPoints(inst, key, next);
}

/** The keyframe before and after `t`, for the inspector's ◀ / ▶ buttons. Both are absent when there is none. */
export function neighborKeyframes(inst: EffectInstance, key: string, t: number): { prev?: Keyframe; next?: Keyframe } {
  const points = keyframesOf(inst, key);
  return {
    prev: points.filter((point) => point.t < t - SAME_T).pop(),
    next: points.find((point) => point.t > t + SAME_T),
  };
}

/**
 * The instance with every frame moved `dt` source seconds (a clip's in-point moved, in a document that stores frames on
 * a clip-local clock). Frames pushed before the material starts are dropped — they name a second it no longer has — and
 * a non-finite or zero `dt` hands the instance back untouched.
 */
export function shiftKeyframes(inst: EffectInstance, dt: number): EffectInstance {
  if (!inst.keyframes || !Number.isFinite(dt) || dt === 0) return inst;
  const keyframes: KeyframeMap = {};
  let changed = false;
  for (const [key, points] of Object.entries(inst.keyframes)) {
    const moved = points.filter((point) => point.t + dt >= 0).map((point) => ({ ...point, t: point.t + dt }));
    if (points.length) changed = true;
    if (moved.length) keyframes[key] = moved;
  }
  return changed ? { ...inst, keyframes: Object.keys(keyframes).length ? keyframes : undefined } : inst;
}

/**
 * The instance's frames limited to the source window [t0, t1]. Frames outside are dropped and the two edges become
 * frames carrying the value the parameter already read there (and the curve of the segment they fall in), so a trim
 * narrows a clip without losing what was on screen at the window's edges. A window that is not a window (t1 <= t0,
 * non-finite) hands the instance back untouched.
 */
export function trimKeyframes(inst: EffectInstance, t0: number, t1: number): EffectInstance {
  if (!inst.keyframes || !Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return inst;
  const keyframes: KeyframeMap = {};
  let changed = false;
  for (const [key, points] of Object.entries(inst.keyframes)) {
    if (!points.length) {
      keyframes[key] = points;
      continue;
    }
    const kept = points.filter((point) => point.t > t0 + SAME_T && point.t < t1 - SAME_T);
    const start = points.find((point) => Math.abs(point.t - t0) <= SAME_T) ?? edgePointAt(inst, key, points, t0);
    const end = points.find((point) => Math.abs(point.t - t1) <= SAME_T) ?? { t: t1, value: valueAt(inst, key, t1) };
    const next = [start, ...kept, end];
    if (samePoints(next, points)) {
      keyframes[key] = points;
      continue;
    }
    changed = true;
    keyframes[key] = next;
  }
  return changed ? { ...inst, keyframes } : inst;
}

/** A frame written at a trim edge: the value read there, shaped out by the curve of the segment it falls in. */
function edgePointAt(inst: EffectInstance, key: string, points: readonly Keyframe[], t: number): Keyframe {
  const left = points.filter((point) => point.t < t).pop();
  const point: Keyframe = { t, value: valueAt(inst, key, t) };
  if (left?.curve) point.curve = left.curve;
  else if (left?.ease) point.ease = left.ease;
  return point;
}

function samePoints(a: readonly Keyframe[], b: readonly Keyframe[]): boolean {
  return a.length === b.length && a.every((point, i) => {
    const other = b[i]!;
    return point.t === other.t && point.value === other.value
      && (point.ease ?? '') === (other.ease ?? '')
      && String(point.curve ?? '') === String(other.curve ?? '');
  });
}

function withPoints(inst: EffectInstance, key: string, points: Keyframe[]): EffectInstance {
  const keyframes = { ...(inst.keyframes ?? {}) };
  if (points.length) keyframes[key] = points;
  else delete keyframes[key];
  const off = inst.keyframesOff?.filter((each) => keyframes[each]?.length);
  const next: EffectInstance = Object.keys(keyframes).length ? { ...inst, keyframes } : { ...inst, keyframes: undefined };
  if (off?.length) next.keyframesOff = off;
  else delete next.keyframesOff;
  return next;
}

/** One instance replaced in a chain (the chain itself when that instance is not there or the change is a no-op). */
export function withInstance(chain: EffectChain, instId: string, change: (inst: EffectInstance) => EffectInstance): EffectChain {
  const index = chain.effects.findIndex((inst) => inst.id === instId);
  if (index < 0) return chain;
  const before = chain.effects[index]!;
  const after = change(before);
  if (after === before) return chain;
  const effects = [...chain.effects];
  effects[index] = after;
  return { effects };
}

/** A chain with one keyframe written on one instance's parameter — the same write the panel commits. */
export function setKeyframeInChain(chain: EffectChain, instId: string, key: string, t: number, value: EffectParamValue): EffectChain {
  return withInstance(chain, instId, (inst) => setKeyframe(inst, key, t, value));
}

/** A chain without that keyframe; the parameter keeps its static value once no keyframe is left. */
export function removeKeyframeInChain(chain: EffectChain, instId: string, key: string, t: number): EffectChain {
  return withInstance(chain, instId, (inst) => removeKeyframe(inst, key, t));
}

/**
 * One parameter's animation switched on or off (plan M1-4). Off keeps every frame, so switching it back on restores the
 * animation exactly; a parameter with no frames has nothing to switch and is handed back unchanged.
 */
export function setParamAnimation(inst: EffectInstance, key: string, enabled: boolean): EffectInstance {
  if (!isAnimatableKey(inst, key) || !(inst.keyframes?.[key]?.length)) return inst;
  const off = new Set(inst.keyframesOff ?? []);
  if (enabled) off.delete(key);
  else off.add(key);
  const next = [...off].filter((each) => (inst.keyframes?.[each]?.length ?? 0) > 0).sort();
  const before = [...(inst.keyframesOff ?? [])].sort();
  if (next.length === before.length && next.every((each, i) => each === before[i])) return inst;
  if (!next.length) {
    const copy: EffectInstance = { ...inst };
    delete copy.keyframesOff;
    return copy;
  }
  return { ...inst, keyframesOff: next };
}

/** A chain with one parameter's animation switched on or off — the write the inspector's switch makes. */
export function setParamAnimationInChain(chain: EffectChain, instId: string, key: string, enabled: boolean): EffectChain {
  return withInstance(chain, instId, (inst) => setParamAnimation(inst, key, enabled));
}

/**
 * One parameter's frames cleared (plan M1-4): a separate operation from the switch, so nothing is cleared by turning an
 * animation off. The parameter keeps its static value; the caller records the edit, which one undo takes back.
 */
export function clearKeyframes(inst: EffectInstance, key: string): EffectInstance {
  if (!inst.keyframes?.[key]?.length && !inst.keyframesOff?.includes(key)) return inst;
  const keyframes = { ...(inst.keyframes ?? {}) };
  delete keyframes[key];
  const off = (inst.keyframesOff ?? []).filter((each) => each !== key);
  const next: EffectInstance = { ...inst, keyframes: Object.keys(keyframes).length ? keyframes : undefined };
  if (off.length) next.keyframesOff = off;
  else delete next.keyframesOff;
  return next;
}

/** A chain with one parameter's frames cleared. */
export function clearKeyframesInChain(chain: EffectChain, instId: string, key: string): EffectChain {
  return withInstance(chain, instId, (inst) => clearKeyframes(inst, key));
}

/**
 * The instance with one keyframe's out-easing replaced: a named ease, or an arbitrary curve (E-15). Naming an ease
 * drops the curve, and a curve drops the name, so a point never carries two answers to the same question.
 */
export function setEasing(
  inst: EffectInstance, key: string, t: number, easing: { ease?: Keyframe['ease']; curve?: EaseCurve },
): EffectInstance {
  const points = keyframesOf(inst, key);
  const index = points.findIndex((point) => Math.abs(point.t - t) <= SAME_T);
  if (index < 0) return inst;
  const before = points[index]!;
  const after: Keyframe = easing.curve
    ? { t: before.t, value: before.value, curve: easing.curve }
    : { t: before.t, value: before.value, ease: easing.ease ?? 'linear' };
  const from = curveOf(before);
  const to = curveOf(after);
  if (from.every((value, i) => value === to[i])) return inst;
  return withPoints(inst, key, points.map((point, i) => (i === index ? after : point)));
}

/** A chain with one keyframe's easing replaced — the write the curve editor commits. */
export function setEasingInChain(
  chain: EffectChain, instId: string, key: string, t: number, easing: { ease?: Keyframe['ease']; curve?: EaseCurve },
): EffectChain {
  return withInstance(chain, instId, (inst) => setEasing(inst, key, t, easing));
}

/** Every source second a chain has a keyframe at (enabled instances only), oldest first. */
export function keyframeTimesOf(chain: EffectChain): number[] {
  const times = new Set<number>();
  for (const inst of chain.effects) {
    if (!inst.enabled) continue;
    for (const [, points] of animatableKeyframeEntries(inst)) {
      for (const point of points) times.add(point.t);
    }
  }
  return [...times].sort((a, b) => a - b);
}

export type KeyframeClip = Readonly<{
  at?: number; time?: readonly number[]; speed?: number; speedCurve?: readonly { at: number; speed: number }[];
}>;

function curveSpanOf(clip: KeyframeClip) {
  const from = typeof clip.time?.[0] === 'number' && Number.isFinite(clip.time[0]) ? clip.time[0]! : 0;
  const to = clip.time?.[1];
  if (!clip.speedCurve || typeof to !== 'number' || !Number.isFinite(to)) return null;
  return clipSpan({ src: 'keyframes.mp4', time: [from, to], speed: clip.speed, speedCurve: clip.speedCurve }, to);
}

/**
 * The source second a film second names on this clip: `at` moves the clip along the film, `time[0]` is the first source
 * second it shows, and `speed` or its curve stretches it. Scalar clips keep their historical pre-clip clamp at source 0.
 */
export function sourceTimeOf(clip: KeyframeClip, filmTime: number): number {
  if (!Number.isFinite(filmTime)) return 0;
  const start = typeof clip.at === 'number' && Number.isFinite(clip.at) ? clip.at : 0;
  const from = typeof clip.time?.[0] === 'number' && Number.isFinite(clip.time[0]) ? clip.time[0]! : 0;
  const speed = typeof clip.speed === 'number' && Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
  const span = curveSpanOf(clip);
  if (span) return sourceAt(span, filmTime - start, { src: 'keyframes.mp4' }, span.to);
  return Math.max(0, (filmTime - start) * speed + from);
}

/** The inverse: where on the film a clip's source second is shown (before its in-point the clip's own first frame). */
export function filmTimeOf(clip: KeyframeClip, sourceTime: number): number {
  const start = typeof clip.at === 'number' && Number.isFinite(clip.at) ? clip.at : 0;
  const from = typeof clip.time?.[0] === 'number' && Number.isFinite(clip.time[0]) ? clip.time[0]! : 0;
  const speed = typeof clip.speed === 'number' && Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
  const at = Number.isFinite(sourceTime) ? sourceTime : from;
  const span = curveSpanOf(clip);
  return start + (span ? filmAt(span, at) : Math.max(0, at - from) / speed);
}

/** The clip-local source second a film second names (volumeCurve / speedCurve are rebased to the clip's in point). */
export function localSourceTimeOf(clip: KeyframeClip, filmTime: number): number {
  const from = typeof clip.time?.[0] === 'number' && Number.isFinite(clip.time[0]) ? clip.time[0]! : 0;
  return Math.max(0, sourceTimeOf(clip, filmTime) - from);
}

/** The film second where a clip-local source second is shown. */
export function localSourceFilmTimeOf(clip: KeyframeClip, localSourceTime: number): number {
  const from = typeof clip.time?.[0] === 'number' && Number.isFinite(clip.time[0]) ? clip.time[0]! : 0;
  return filmTimeOf(clip, localSourceTime + from);
}

/** How many seconds into the clip (on the film's clock) a source second is: what a CSS animation's offset measures. */
export function localTimeOf(clip: KeyframeClip, sourceTime: number): number {
  const from = typeof clip.time?.[0] === 'number' && Number.isFinite(clip.time[0]) ? clip.time[0]! : 0;
  const speed = typeof clip.speed === 'number' && Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
  const at = Number.isFinite(sourceTime) ? sourceTime : from;
  const span = curveSpanOf(clip);
  return span ? filmAt(span, at) : (at - from) / speed;
}
