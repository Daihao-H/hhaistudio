/**
 * fx ↔ document field conversion. Core film-doc only allows a plain JSON object through; every decision about
 * versions, defaults, unknown ids and malformed instances belongs here (UI layer, never in core).
 *
 * Instances are written with a fixed key order (`id, effectId, enabled, params, keyframes?, label?`) so the
 * filmHtml() JSON comparison converges instead of rewriting the same clip forever.
 */
import { effectDefOf } from './registry.ts';
import { normalizeParams, paramsForWrite } from './params.ts';
import type { EffectChain, EffectInstance, EffectParamValue, Keyframe, KeyframeMap } from './model.ts';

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
      const list = raw.keyframes[key];
      if (!Array.isArray(list)) continue;
      const points: Keyframe[] = [];
      for (const item of list) {
        if (!isObject(item) || typeof item.t !== 'number' || !Number.isFinite(item.t) || !isPrimitive(item.value)) continue;
        const point: Keyframe = { t: item.t, value: item.value };
        if (typeof item.ease === 'string' && EASES.includes(item.ease as Keyframe['ease'])) point.ease = item.ease as Keyframe['ease'];
        points.push(point);
      }
      if (points.length) keyframes[key] = points;
    }
    if (Object.keys(keyframes).length) inst.keyframes = keyframes;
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
      if (inst.label) out.label = inst.label;
      return out as EffectInstance;
    }),
  };
}

/** Whether a field would survive serialisation (used to decide if a write is needed at all). */
export function hasEffects(chain: EffectChain | null | undefined): boolean {
  return normalizeChain(chain).effects.length > 0;
}
