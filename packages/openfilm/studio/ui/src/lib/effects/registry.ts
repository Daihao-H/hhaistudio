/**
 * The effect registry. Every consumer (add menu, effect cards, badge, preview composer, export skeleton) reads
 * metadata here — there is no second list of effect names anywhere in the UI.
 */
import type { EffectCategory, EffectDef, MediaKind } from './model.ts';

/** A registry with direct Map semantics, plus the queries the UI needs. */
export class EffectRegistry extends Map<string, EffectDef> {
  /** Add or replace a definition. Replacement is allowed so a hot reload cannot leave a stale effect behind. */
  register(def: EffectDef): void {
    if (!def?.id) throw new Error('an effect needs an id');
    if (this.has(def.id)) console.warn(`[effects] replacing registered effect "${def.id}"`);
    this.set(def.id, def);
  }

  defOf(id: string): EffectDef | undefined {
    return this.get(id);
  }

  /** All definitions of a category, in registration order. Fixed items are included; the add menu filters them. */
  byCategory(cat: EffectCategory): EffectDef[] {
    return [...this.values()].filter((def) => def.category === cat);
  }

  /** What can be added to a clip of this medium. Fixed items never appear here. */
  addable(kind: MediaKind): EffectDef[] {
    return [...this.values()].filter((def) => def.fixed !== true && effectAppliesTo(def, kind));
  }
}

/** The one shared registry instance. Builtins self-register from index.ts. */
export const effectRegistry = new EffectRegistry();

/** Register one effect definition. */
export function registerEffect(def: EffectDef): void {
  effectRegistry.register(def);
}

/** Look up a definition; undefined means an unknown effect id. */
export function effectDefOf(id: string): EffectDef | undefined {
  return effectRegistry.defOf(id);
}

/** Definitions of a category, in registration order. */
export function effectsByCategory(cat: EffectCategory): EffectDef[] {
  return effectRegistry.byCategory(cat);
}

/** Addable definitions for a medium (fixed excluded). */
export function addableEffectsOf(kind: MediaKind): EffectDef[] {
  return effectRegistry.addable(kind);
}

/** Whether a definition declares itself suitable for a medium. */
export function effectAppliesTo(def: EffectDef, kind: MediaKind): boolean {
  return !def.appliesTo || def.appliesTo.includes(kind);
}

/** A read-only fallback for unknown ids: data is kept, preview and export are skipped. */
export function unknownDefOf(id: string): EffectDef {
  return {
    id,
    category: 'adjust',
    title: 'effects.unknown.title',
    description: 'effects.unknown.description',
    params: [],
    preview: { supported: false, toPreview: () => null },
    export: { supported: false, toExport: () => null },
  };
}

/** Whether the id has no definition (and should therefore be shown as an unknown, read-only card). */
export function isUnknownEffect(id: string): boolean {
  return effectDefOf(id) === undefined;
}
