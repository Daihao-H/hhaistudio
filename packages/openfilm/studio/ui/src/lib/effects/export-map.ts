/**
 * Export capability (E-10): a chain read as the steps a backend can run, and the list of what it cannot — so an export
 * that will differ from the preview says so instead of quietly dropping it.
 *
 * Two halves, deliberately apart:
 * - `ffmpeg-map.ts` knows how one effect becomes a filter (the numbers, the units, the reasons).
 * - this module knows how a *chain* becomes an export: disabled instances skipped, order kept, filters joined in that
 *   order, and every enabled instance with no step reported by id with the reason.
 *
 * Order matters and is the preview's order: the clip's own look (grade, mask stroke, box) is baked into the frames by
 * the renderer before these filters run, and the steps below are appended in chain order — the same sequence the
 * catalogue cards show. Fixed items are clip fields, so they are already in the pixels and never appear here.
 */
import { effectDefOf } from './registry.ts';
import { unsupportedReasonOf } from './ffmpeg-map.ts';
import type { EffectChain, EffectInstance, ExportAdapter, ExportStep } from './model.ts';

export type FxExportCapability = 'unsupported' | 'planned' | 'supported';

/** Shared no-op adapter for the effects no filter can express, and for unknown ids. */
const NO_EXPORT: ExportAdapter = { supported: false, toExport: () => null };

/** The adapter to use when an effect has no export implementation. */
export function noExportAdapter(): ExportAdapter {
  return NO_EXPORT;
}

/**
 * An effect the exported frames already carry: the renderer injects the same CSS the editor previews (E-10b), so there
 * is no filter step to run — and nothing to warn about. Used by the alpha-compositing effects (shadow/stroke/inner
 * shadow), which no filter over finished frames can express.
 */
export function cssBakedAdapter(): ExportAdapter {
  return { supported: true, baked: 'css', toExport: () => null };
}

/** The export adapter registered for an effect, or the no-op adapter for unknown ids. */
export function exportAdapterOf(effectId: string): ExportAdapter {
  return effectDefOf(effectId)?.export ?? NO_EXPORT;
}

/** A readable capability status, for the card's marker and for anything that needs to ask before promising a result. */
export function exportCapabilityOf(effectId: string): FxExportCapability {
  return exportAdapterOf(effectId).supported ? 'supported' : 'unsupported';
}

/** One instance's export step, or null when no filter can express it. */
export function toExport(inst: EffectInstance): ExportStep | null {
  return exportAdapterOf(inst.effectId).toExport(inst);
}

/**
 * The steps of a whole chain, in processing order. A disabled card is not "unsupported": it is off, so nothing is
 * written about it — the same rule the preview composer follows.
 */
export function mapChainToExport(chain: EffectChain): ExportStep[] {
  const out: ExportStep[] = [];
  for (const inst of chain.effects) {
    if (!inst.enabled) continue;
    const step = exportAdapterOf(inst.effectId).toExport(inst);
    if (step) out.push(step);
  }
  return out;
}

/** An enabled instance the export cannot run, with the reason as an i18n key (`effects.export.note.*`). */
export type FxExportNote = { instId: string; effectId: string; note: string };

/** Everything enabled in the chain that will not be in the picture, in chain order. Disabled cards are not listed. */
export function unsupportedNotesOf(chain: EffectChain): FxExportNote[] {
  const notes: FxExportNote[] = [];
  for (const inst of chain.effects) {
    if (!inst.enabled) continue;
    /* `supported` covers both a filter step and CSS baked into the frames; a null step alone is not "missing". */
    if (exportAdapterOf(inst.effectId).supported) continue;
    notes.push({ instId: inst.id, effectId: inst.effectId, note: unsupportedReasonOf(inst.effectId) });
  }
  return notes;
}

/** A note as the export job carries it: which effect, and why (the instance no longer matters across a whole film). */
export type FxEffectNote = { effectId: string; note: string };

/**
 * The notes of a whole film, one per effect id: three clips with the same unsupported effect are one line in the
 * export's log and one sentence in the tray, not three.
 */
export function notesAcross(chains: readonly EffectChain[]): FxEffectNote[] {
  const seen = new Set<string>();
  const out: FxEffectNote[] = [];
  for (const chain of chains) {
    for (const note of unsupportedNotesOf(chain)) {
      if (seen.has(note.effectId)) continue;
      seen.add(note.effectId);
      out.push({ effectId: note.effectId, note: note.note });
    }
  }
  return out;
}

/** The chain as one ffmpeg filter argument ('' when nothing in it becomes a filter). */
export function exportFilterOf(chain: EffectChain): string {
  return mapChainToExport(chain)
    .map((step) => step.filter)
    .filter((filter): filter is string => typeof filter === 'string' && filter.length > 0)
    .join(',');
}

/** One chain's whole export reading: the steps, their joined filter, and what will not be in the picture. */
export type FxExportPlan = {
  steps: ExportStep[];
  filter: string;
  notes: FxExportNote[];
  /** How many enabled effects do reach the export — the number a log line reports. */
  applied: number;
};

/** Read a chain once for the export: steps, filter, and the unsupported list. */
export function exportPlanOf(chain: EffectChain): FxExportPlan {
  const steps = mapChainToExport(chain);
  return {
    steps,
    filter: steps
      .map((step) => step.filter)
      .filter((filter): filter is string => typeof filter === 'string' && filter.length > 0)
      .join(','),
    notes: unsupportedNotesOf(chain),
    applied: steps.length,
  };
}
