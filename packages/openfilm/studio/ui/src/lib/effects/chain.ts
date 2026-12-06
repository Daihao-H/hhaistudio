/**
 * Immutable operations on an effect chain. Every function returns a new chain and leaves its input untouched, so a
 * panel draft can be previewed freely and only an explicit commit reaches the document.
 */
import { paramsForWrite } from './params.ts';
import { effectDefOf } from './registry.ts';
import type { EffectChain, EffectInstance, EffectParamValue } from './model.ts';

let fallbackId = 0;

/** A new instance id. crypto.randomUUID when available, a monotonic fallback otherwise. */
export function newInstanceId(effectId: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  fallbackId += 1;
  return `${effectId}-${Date.now()}-${fallbackId}`;
}

/** A fresh enabled instance with no persisted parameters (defaults live in defaults.ts). */
export function newInstance(effectId: string, id?: string): EffectInstance {
  return { id: id ?? newInstanceId(effectId), effectId, params: {}, enabled: true };
}

/** Append an effect to the chain. An explicit `id` makes tests and state-bridge calls deterministic. */
export function add(chain: EffectChain, effectId: string, id?: string): EffectChain {
  return { effects: [...chain.effects, newInstance(effectId, id)] };
}

/**
 * Insert an effect at `index`, clamped to `[0, effects.length]` (an index past the end appends, a negative one goes
 * first). Built on `newInstance`, so the instance carries no persisted parameters either; an explicit `id` lets the
 * panel expand the new card at once. Immutable, like the rest of this module.
 */
export function insertAt(chain: EffectChain, effectId: string, index: number, id?: string): EffectChain {
  const effects = chain.effects.slice();
  const at = Number.isInteger(index) ? Math.max(0, Math.min(effects.length, index)) : effects.length;
  effects.splice(at, 0, newInstance(effectId, id));
  return { effects };
}

/** Remove one instance by its unique id. */
export function remove(chain: EffectChain, id: string): EffectChain {
  return { effects: chain.effects.filter((inst) => inst.id !== id) };
}

/** Flip one instance's enabled flag; unknown ids leave the chain unchanged (but still produce a new chain). */
export function toggle(chain: EffectChain, id: string): EffectChain {
  return { effects: chain.effects.map((inst) => inst.id === id ? { ...inst, enabled: !inst.enabled } : { ...inst }) };
}

/** Reset parameters of the given instances (all of them when no ids are given) to their defaults. */
export function reset(chain: EffectChain, ids?: readonly string[]): EffectChain {
  const target = ids == null ? null : new Set(ids);
  return {
    effects: chain.effects.map((inst) =>
      target == null || target.has(inst.id) ? { ...inst, params: {} } : { ...inst, params: { ...inst.params } }),
  };
}

/** Move an instance from one index to another; out-of-range positions are clamped. */
export function reorder(chain: EffectChain, from: number, to: number): EffectChain {
  const effects = chain.effects.slice();
  if (!Number.isInteger(from) || from < 0 || from >= effects.length) return { effects };
  const dest = Math.max(0, Math.min(effects.length - 1, Number.isInteger(to) ? to : from));
  const [moved] = effects.splice(from, 1);
  if (!moved) return { effects };
  effects.splice(dest, 0, moved);
  return { effects };
}

/** Set one parameter, dropping it again when it returns to its registered default. */
export function updateParam(chain: EffectChain, id: string, key: string, value: EffectParamValue): EffectChain {
  return {
    effects: chain.effects.map((inst) => {
      if (inst.id !== id) return { ...inst, params: { ...inst.params } };
      const next: EffectInstance = { ...inst, params: { ...inst.params, [key]: value } };
      return { ...next, params: paramsForWrite(next, effectDefOf(inst.effectId)) };
    }),
  };
}

/**
 * Rename one instance without giving it a new identity. A blank name clears the label (the card falls back to the
 * effect's own name); surrounding whitespace is not stored. Labels are descriptions, not ids, so two instances may
 * share one — uniqueness is deliberately not imposed here or by serialization.
 */
export function setLabel(chain: EffectChain, id: string, label: string): EffectChain {
  const name = typeof label === 'string' ? label.trim() : '';
  let changed = false;
  const effects = chain.effects.map((inst) => {
    if (inst.id !== id) return { ...inst, params: { ...inst.params } };
    if ((inst.label ?? '') === name) return { ...inst, params: { ...inst.params } };
    changed = true;
    const next: EffectInstance = { ...inst, params: { ...inst.params } };
    if (name) next.label = name;
    else delete next.label;
    return next;
  });
  return changed ? { effects } : chain;
}

/** Find one instance by id. */
export function effectOf(chain: EffectChain, id: string): EffectInstance | undefined {
  return chain.effects.find((inst) => inst.id === id);
}

/**
 * Immutable card-expansion helper for the panel. Expansion is UI state and never becomes part of EffectInstance or
 * the document; the caller keeps the returned id list in local component state.
 */
export function withExpanded(expanded: readonly string[], id: string, open: boolean): string[] {
  const set = new Set(expanded);
  if (open) set.add(id);
  else set.delete(id);
  return [...set];
}

/** An empty chain (fresh array each time). */
export function emptyChain(): EffectChain {
  return { effects: [] };
}
