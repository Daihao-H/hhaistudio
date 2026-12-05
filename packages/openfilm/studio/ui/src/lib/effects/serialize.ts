/**
 * fx ↔ document field conversion. Core film-doc only allows a plain JSON object through; every decision about
 * versions, defaults, unknown ids and malformed instances belongs here (UI layer, never in core).
 *
 * Instances are written with a fixed key order (`id, effectId, enabled, params, keyframes?, keyframesOff?, label?`) so the
 * filmHtml() JSON comparison converges instead of rewriting the same clip forever.
 */
import { effectDefOf } from './registry.ts';
import { isAnimatableParam } from './keyframes.ts';
import { normalizeParams, paramsForWrite } from './params.ts';
import type {
  EffectChain, EffectInstance, EffectParamValue, EffectPreset, EffectPresetEntry, EffectPresets, Keyframe, KeyframeMap,
} from './model.ts';

/** The preset schema this build writes. A document reading a newer one keeps it but refuses to apply it (presets.ts). */
export const PRESET_VERSION = 1;

const isObject = (v: unknown): v is Record<string, unknown> =>
  v != null && typeof v === 'object' && !Array.isArray(v);

const isPrimitive = (v: unknown): v is EffectParamValue =>
  typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';

const EASES: readonly Keyframe['ease'][] = ['linear', 'ease-in', 'ease-out', 'ease-in-out'];

/** One instance read from the document. Unknown effect ids are kept exactly as far as the type allows. */
function instanceOf(raw: unknown, index: number): EffectInstance | null {
  if (!isObject(raw) || typeof raw.effectId !== 'string' || !raw.effectId) return null;
  const effectId = raw.effectId;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `fx-${index}-${effectId}`;
  const inst: EffectInstance = {
    id,
    effectId,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    params: normalizeParams(raw.params, effectDefOf(effectId)),
  };
  if (isObject(raw.keyframes)) {
    const keyframes: KeyframeMap = {};
    for (const key of Object.keys(raw.keyframes).sort()) {
      const spec = effectDefOf(effectId)?.params.find((param) => param.key === key);
      if (spec && !isAnimatableParam(spec)) continue;
      const list = raw.keyframes[key];
      if (!Array.isArray(list)) continue;
      const points: Keyframe[] = [];
      for (const item of list) {
        if (!isObject(item) || typeof item.t !== 'number' || !Number.isFinite(item.t) || !isPrimitive(item.value)) continue;
        const point: Keyframe = { t: item.t, value: item.value };
        if (typeof item.ease === 'string' && EASES.includes(item.ease as Keyframe['ease'])) point.ease = item.ease as Keyframe['ease'];
        /* E-15: an arbitrary curve. A document written before it simply has none, and its `ease` still reads. */
        if (Array.isArray(item.curve) && item.curve.length === 4
          && item.curve.every((value) => typeof value === 'number' && Number.isFinite(value))) {
          point.curve = [item.curve[0], item.curve[1], item.curve[2], item.curve[3]] as const;
        }
        points.push(point);
      }
      if (points.length) keyframes[key] = points;
    }
    if (Object.keys(keyframes).length) inst.keyframes = keyframes;
  }
  /* the animation switch, kept beside the frames: a parameter whose switch is off still has its keyframes */
  if (Array.isArray(raw.keyframesOff)) {
    const off = raw.keyframesOff.filter((key): key is string => typeof key === 'string' && key.length > 0);
    if (off.length) inst.keyframesOff = [...new Set(off)].sort();
  }
  if (typeof raw.label === 'string') inst.label = raw.label;
  return inst;
}

/** Accept the v1 object form and the v0 bare-array form; never throw on a hand-edited document. */
export function migrate(raw: unknown): EffectChain {
  try {
    const list = Array.isArray(raw) ? raw : isObject(raw) && Array.isArray(raw.effects) ? raw.effects : [];
    const effects: EffectInstance[] = [];
    list.forEach((item: unknown, i: number) => {
      const inst = instanceOf(item, i);
      if (inst) effects.push(inst);
    });
    return { effects };
  } catch {
    return { effects: [] };
  }
}

/** Validate each instance in place; unknown effect ids survive and are only skipped by preview/export. */
export function normalizeChain(raw: unknown): EffectChain {
  return migrate(raw);
}

/** Read a clip's `fx` field, whatever shape an older project wrote. */
export function chainOf(clip: { fx?: unknown } | null | undefined): EffectChain {
  return migrate(clip?.fx);
}

/**
 * The write side. Empty chains become `null` (the field is removed); default parameters are dropped; instances keep
 * their order and their explicit enabled flag.
 */
export function chainToField(chain: EffectChain | null | undefined): { effects: EffectInstance[] } | null {
  const effects = normalizeChain(chain).effects;
  if (!effects.length) return null;
  return {
    effects: effects.map((inst) => {
      const params = paramsForWrite(inst, effectDefOf(inst.effectId));
      const out: Record<string, unknown> = {
        id: inst.id,
        effectId: inst.effectId,
        enabled: inst.enabled,
        params,
      };
      if (inst.keyframes && Object.keys(inst.keyframes).length) out.keyframes = inst.keyframes;
      const off = inst.keyframesOff?.filter((key) => inst.keyframes?.[key]?.length);
      if (off?.length) out.keyframesOff = off;
      if (inst.label) out.label = inst.label;
      return out as EffectInstance;
    }),
  };
}

/** Whether a field would survive serialisation (used to decide if a write is needed at all). */
export function hasEffects(chain: EffectChain | null | undefined): boolean {
  return normalizeChain(chain).effects.length > 0;
}

/** One saved preset read from the document: defaults dropped, known values clamped, unknown ids kept. */
function presetOf(raw: unknown, index: number): EffectPreset | null {
  if (!isObject(raw) || typeof raw.name !== 'string' || !raw.name.trim()) return null;
  if (!Array.isArray(raw.effects)) return null;
  const effects: EffectPresetEntry[] = [];
  raw.effects.forEach((item: unknown) => {
    if (!isObject(item) || typeof item.effectId !== 'string' || !item.effectId) return;
    const effectId = item.effectId;
    const def = effectDefOf(effectId);
    const params = paramsForWrite(
      { id: '', effectId, enabled: true, params: normalizeParams(item.params, def) },
      def,
    );
    effects.push({ effectId, enabled: item.enabled !== false, params });
  });
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `preset-${index}`;
  return { id, name: raw.name.trim(), effects };
}

/**
 * The write side of the project's presets. A shape an older or hand-edited document wrote is read as well as it can
 * be; a preset is kept only when it has a name and a list of effects (an empty one is a no-op, not a corruption).
 */
export function presetsOf(raw: unknown): EffectPresets {
  if (!isObject(raw) || !Array.isArray(raw.items)) return { version: PRESET_VERSION, items: [] };
  const version = typeof raw.version === 'number' && Number.isInteger(raw.version) && raw.version > 0
    ? raw.version : PRESET_VERSION;
  const items: EffectPreset[] = [];
  raw.items.forEach((item: unknown, i: number) => {
    const preset = presetOf(item, i);
    if (preset) items.push(preset);
  });
  return { version, items };
}
