/**
 * Project-wide effect presets (E-11): pure CRUD and the two rules that make a preset safe to reuse.
 *
 * Storage is a diff, exactly like the document's effect params: a parameter that equals the registered default is
 * never written, so changing a default in a later build moves every preset that never overrode it, while an explicit
 * value keeps its own. `version` is the schema version of the preset object; this build writes and applies v1, keeps a
 * newer field intact (film-doc), and refuses to apply it instead of guessing at its parameters.
 *
 * Applies merge into an existing chain. The match is the nth instance of an effect id: the first preset entry for
 * `adjust.contrast` updates the first contrast instance, the second entry updates the second one, and a missing
 * instance is appended. That makes applying the same preset twice idempotent even when a chain deliberately holds two
 * instances of one effect.
 *
 * Presets are not the clip's motion presets (`lib/clip-presets.ts`) and never touch a clip's `style`.
 */
import { newInstanceId } from './chain.ts';
import { effectDefOf } from './registry.ts';
import { normalizeParams, paramsForWrite } from './params.ts';
import { PRESET_VERSION, presetsOf } from './serialize.ts';
import type { EffectChain, EffectDef, EffectPreset, EffectPresets } from './model.ts';

export type PresetResolver = (effectId: string) => EffectDef | undefined;

let fallbackId = 0;

/** A new preset id; `crypto.randomUUID` when available, a monotonic fallback otherwise. */
export function newPresetId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  fallbackId += 1;
  return `preset-${Date.now()}-${fallbackId}`;
}

/** The presets a document holds, with defaults already dropped from every entry. */
export function readPresets(raw: unknown): EffectPresets {
  return presetsOf(raw);
}

/** Whether this build can apply presets of that schema version. */
export function presetsCompatible(version: number): boolean {
  return !Number.isInteger(version) || version <= PRESET_VERSION;
}

/** One preset by id, or undefined. */
export function presetById(presets: EffectPresets, id: string): EffectPreset | undefined {
  return presets.items.find((preset) => preset.id === id);
}

/** Capture a chain as a preset: each instance's enabled flag and its non-default params, in chain order. */
export function presetFromChain(
  presets: EffectPresets,
  chain: EffectChain,
  name: string,
  id: string = newPresetId(),
  resolve: PresetResolver = effectDefOf,
): EffectPresets {
  const preset: EffectPreset = {
    id,
    name: name.trim(),
    effects: chain.effects.map((inst) => {
      const def = resolve(inst.effectId);
      return {
        effectId: inst.effectId,
        enabled: inst.enabled !== false,
        params: paramsForWrite({ ...inst, params: normalizeParams(inst.params, def) }, def),
      };
    }),
  };
  return { version: PRESET_VERSION, items: [...presets.items, preset] };
}

/**
 * Save the current chain as a preset. A name already in the project updates that preset in place (same id, new
 * effects) instead of stacking two identically named entries; any other name appends. An empty name saves nothing.
 */
export function savePreset(
  presets: EffectPresets,
  chain: EffectChain,
  name: string,
  options: { id?: string; resolve?: PresetResolver } = {},
): EffectPresets {
  const trimmed = name.trim();
  if (!trimmed) return presets;
  const existing = presets.items.find((preset) => preset.name === trimmed);
  const saved = presetFromChain(
    { version: PRESET_VERSION, items: [] },
    chain,
    trimmed,
    existing?.id ?? options.id ?? newPresetId(),
    options.resolve ?? effectDefOf,
  );
  const [preset] = saved.items;
  if (!preset) return presets;
  const items = existing
    ? presets.items.map((item) => item.id === existing.id ? preset : item)
    : [...presets.items, preset];
  return { version: PRESET_VERSION, items };
}

/** Remove one preset; unknown ids leave the object as it was. */
export function deletePreset(presets: EffectPresets, id: string): EffectPresets {
  const items = presets.items.filter((preset) => preset.id !== id);
  return items.length === presets.items.length ? presets : { version: PRESET_VERSION, items };
}

/** Rename one preset; an empty name or unknown id leaves it unchanged. */
export function renamePreset(presets: EffectPresets, id: string, name: string): EffectPresets {
  const trimmed = name.trim();
  const existing = presets.items.find((preset) => preset.id === id);
  if (!trimmed || !existing || existing.name === trimmed) return presets;
  return {
    version: PRESET_VERSION,
    items: presets.items.map((preset) => preset.id === id ? { ...preset, name: trimmed } : preset),
  };
}

/** The chain after applying a preset: matched nth instances updated in place, missing ones appended at the end. */
export type PresetApply = {
  chain: EffectChain;
  /** False when the preset's schema is newer than this build; the chain is returned untouched. */
  applied: boolean;
  /** Effect ids the preset names but this build has no definition for (skipped, never appended). */
  skipped: string[];
};

/**
 * Apply a preset to a chain. `version` is the schema version of the preset list (defaults to this build's, so a lone
 * preset applies). Matching is by (effectId, occurrence): applying the same preset twice changes nothing the second
 * time. A newer schema is refused rather than applied with guessed parameters.
 */
export function applyPreset(
  chain: EffectChain,
  preset: EffectPreset,
  options: { version?: number; resolve?: PresetResolver } = {},
): PresetApply {
  const version = options.version ?? PRESET_VERSION;
  if (!presetsCompatible(version)) return { chain, applied: false, skipped: [] };
  const resolve = options.resolve ?? effectDefOf;
  const effects = chain.effects.map((inst) => ({ ...inst, params: { ...inst.params } }));
  const seen = new Map<string, number>();
  const skipped: string[] = [];

  for (const entry of preset.effects) {
    const def = resolve(entry.effectId);
    if (!def && !effectDefOf(entry.effectId)) {
      skipped.push(entry.effectId);
      continue;
    }
    const params = paramsForWrite(
      { id: '', effectId: entry.effectId, enabled: true, params: normalizeParams(entry.params, def) },
      def,
    );
    const occurrence = seen.get(entry.effectId) ?? 0;
    seen.set(entry.effectId, occurrence + 1);
    const index = nthIndex(effects, entry.effectId, occurrence);
    if (index >= 0) {
      const current = effects[index]!;
      effects[index] = { ...current, enabled: entry.enabled, params };
    } else {
      effects.push({
        id: newInstanceId(entry.effectId),
        effectId: entry.effectId,
        enabled: entry.enabled,
        params,
      });
    }
  }

  return { chain: { effects }, applied: true, skipped };
}

function nthIndex(chain: { effectId: string }[], effectId: string, n: number): number {
  let seen = 0;
  for (let i = 0; i < chain.length; i += 1) {
    if (chain[i]!.effectId !== effectId) continue;
    if (seen === n) return i;
    seen += 1;
  }
  return -1;
}
