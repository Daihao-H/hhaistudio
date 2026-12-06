/**
 * Parameter normalisation: clamp to a spec's range and step, validate enums, and keep default values out of the
 * document. The registered schema is the single source of truth; unknown effects keep every primitive value they
 * carry so a project written by a newer plugin never loses data.
 */
import { effectDefOf } from './registry.ts';
import type { EffectDef, EffectInstance, EffectParamValue, ParamSpec } from './model.ts';

const round = (n: number, digits = 3): number => {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
};

const isPrimitive = (v: unknown): v is EffectParamValue =>
  typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';

const has = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

const sameValue = (a: EffectParamValue, b: EffectParamValue): boolean =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b;

/** Clamp one value to a spec. Invalid values fall back to the spec's default; never throws. */
export function clampParam(value: unknown, spec: ParamSpec): EffectParamValue {
  /* an imported file is one opaque string: no range to clamp, and an empty string is a legitimate "none" */
  if (spec.kind === 'file') return typeof value === 'string' ? value : spec.default;
  if (spec.kind === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return spec.default;
  }
  if (spec.kind === 'enum') {
    const options = spec.options?.map((o) => o.value) ?? [];
    return typeof value === 'string' && options.includes(value) ? value : spec.default;
  }
  if (spec.kind === 'color') {
    const text = typeof value === 'string' ? value.trim() : '';
    return text && (!spec.validateColor || spec.validateColor(text)) ? text : spec.default;
  }
  /* M3-3: a grading curve is one opaque point string. The empty string is a legitimate identity; a validator rejects
     a malformed string rather than silently replacing a user's curve on the next read/write (chain.ts updateParam). */
  if (spec.kind === 'curve') {
    if (typeof value !== 'string') return spec.default;
    const text = value.trim();
    return !spec.validateCurve || spec.validateCurve(text) ? text : spec.default;
  }
  const n = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return spec.default;
  let out = n;
  if (typeof spec.min === 'number') out = Math.max(spec.min, out);
  if (typeof spec.max === 'number') out = Math.min(spec.max, out);
  if (typeof spec.step === 'number' && spec.step > 0) {
    const base = typeof spec.min === 'number' ? spec.min : 0;
    out = base + Math.round((out - base) / spec.step) * spec.step;
    if (typeof spec.min === 'number') out = Math.max(spec.min, out);
    if (typeof spec.max === 'number') out = Math.min(spec.max, out);
  }
  return round(out);
}

/**
 * Normalise a raw params object. Known keys follow the spec (including its default when absent); unknown keys are
 * kept in sorted order so serialisation is deterministic.
 */
export function normalizeParams(raw: unknown, def?: EffectDef): Record<string, EffectParamValue> {
  const source: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const specs = def?.params ?? [];
  const out: Record<string, EffectParamValue> = {};
  const known = new Set<string>();
  for (const spec of specs) {
    if (!has(source, spec.key)) continue;
    out[spec.key] = clampParam(source[spec.key], spec);
    known.add(spec.key);
  }
  for (const key of Object.keys(source).sort()) {
    if (known.has(key) || !isPrimitive(source[key])) continue;
    out[key] = source[key];
  }
  return out;
}

/** Only values that differ from the registered default. This is what goes into film.html. */
export function paramsForWrite(inst: EffectInstance, def?: EffectDef): Record<string, EffectParamValue> {
  const resolved = def ?? effectDefOf(inst.effectId);
  const all = normalizeParams(inst.params, resolved);
  const out: Record<string, EffectParamValue> = {};
  const specs = resolved?.params ?? [];
  for (const spec of specs) {
    if (!has(all, spec.key) || sameValue(all[spec.key]!, spec.default)) continue;
    out[spec.key] = all[spec.key]!;
  }
  const known = new Set(specs.map((spec) => spec.key));
  for (const key of Object.keys(all).sort()) {
    if (!known.has(key)) out[key] = all[key]!;
  }
  return out;
}

/** Every parameter filled with its default, for controls that must show a concrete value. */
export function paramsWithDefaults(inst: EffectInstance, def?: EffectDef): Record<string, EffectParamValue> {
  const resolved = def ?? effectDefOf(inst.effectId);
  const all = normalizeParams(inst.params, resolved);
  const out: Record<string, EffectParamValue> = {};
  const specs = resolved?.params ?? [];
  for (const spec of specs) {
    out[spec.key] = has(all, spec.key) ? all[spec.key]! : clampParam(spec.default, spec);
  }
  const known = new Set(specs.map((spec) => spec.key));
  for (const key of Object.keys(all).sort()) {
    if (!known.has(key)) out[key] = all[key]!;
  }
  return out;
}

/** A numeric parameter as a number, with a fallback for missing or unreadable values. */
export function numberParam(params: Record<string, EffectParamValue>, key: string, fallback = 0): number {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A string parameter with a fallback. */
export function stringParam(params: Record<string, EffectParamValue>, key: string, fallback: string): string {
  const value = params[key];
  return typeof value === 'string' ? value : fallback;
}

/** A boolean parameter with a fallback. */
export function booleanParam(params: Record<string, EffectParamValue>, key: string, fallback = false): boolean {
  const value = params[key];
  return typeof value === 'boolean' ? value : fallback;
}

/** `-100…100` as the CSS factor `0…2` used by withAdjust's brightness/contrast/saturate. */
export function percentToFactor(percent: number): number {
  return round(1 + percent / 100, 3);
}
