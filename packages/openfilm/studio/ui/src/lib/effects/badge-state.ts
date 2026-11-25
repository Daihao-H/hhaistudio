/**
 * FX badge state and the data behind its hover popover. Metadata comes from the registry only; effect names are
 * never hardcoded here. Nothing in this build writes an upstream effect onto a clip, so `hasSourceEffect()` stays a
 * constant false and the source branch is reachable through an injected context (and its tests) only.
 */
import { filmClipKind, type FilmClipKind } from '../film.ts';
import { FIXED_IDS, nonDefaultFixedOf } from './fixed-mapping.ts';
import { effectDefOf, unknownDefOf } from './registry.ts';
import type { EffectChain, EffectInstance, FxBadgeTab } from './model.ts';

export type FxBadgeState = 'none' | 'active' | 'source';
export type FxBadgeSection = 'video-fixed' | 'video-standard' | 'audio-fixed' | 'audio-standard' | 'source';

export type FxBadgeItem = {
  id: string;
  effectId: string;
  labelKey: string;
  enabled: boolean;
  section: FxBadgeSection;
  tab: FxBadgeTab;
  sectionId: string;
  instId?: string;
};

export type FxBadgeInfo = {
  state: FxBadgeState;
  enabledCount: number;
  groups: { section: FxBadgeSection; items: FxBadgeItem[] }[];
};

export type FxBadgeContext = { hasSourceEffect?: boolean };

const SECTIONS: readonly FxBadgeSection[] = ['video-fixed', 'video-standard', 'audio-fixed', 'audio-standard', 'source'];
const SOURCE_EFFECT_ID = 'source.effect';

/** Nothing upstream writes an effect onto a clip in this build, so the badge's source state has no producer yet. */
export function hasSourceEffect(): false {
  return false;
}

/** Whether an instance is a user-added (standard or unknown) effect rather than a fixed field mirror. */
function isStandard(inst: EffectInstance): boolean {
  return effectDefOf(inst.effectId)?.fixed !== true;
}

/** Count enabled standard effects; disabled cards do not light the badge. */
export function enabledEffectCount(chain: EffectChain): number {
  return chain.effects.filter((inst) => inst.enabled && isStandard(inst)).length;
}

/** three-state badge: source wins, then active, then none. */
export function badgeStateOf(chain: EffectChain, ctx?: FxBadgeContext): FxBadgeState {
  if (ctx?.hasSourceEffect === true || hasSourceEffect()) return 'source';
  return enabledEffectCount(chain) > 0 ? 'active' : 'none';
}

/**
 * The fixed items a clip of each medium carries. A sound (and a video, which has a sound of its own) gets the three
 * audio items; pictures get the four picture/timing ones. Keeping this as a set rather than a per-id if-chain is what
 * keeps the badge's groups and the inspector's cards in step as items are added.
 */
const AUDIO_FIXED: ReadonlySet<string> = new Set([FIXED_IDS.volume, FIXED_IDS.channelVolume, FIXED_IDS.panner]);

/** Where a fixed item's card lives, from its id (no effect-name string literals). */
function fixedPlacement(id: string): { section: FxBadgeSection; tab: FxBadgeTab; sectionId: string } {
  if (AUDIO_FIXED.has(id)) return { section: 'audio-fixed', tab: 'sound', sectionId: 'fx-sound' };
  return { section: 'video-fixed', tab: 'motion', sectionId: 'fx-motion' };
}

/** Where a standard instance's card lives, from the clip's medium. */
function standardPlacement(kind: FilmClipKind): { section: FxBadgeSection; tab: FxBadgeTab; sectionId: string } {
  return kind === 'audio'
    ? { section: 'audio-standard', tab: 'sound', sectionId: 'fx-sound' }
    : { section: 'video-standard', tab: 'effects', sectionId: 'fx-chain' };
}

/** Build the five groups shown in the hover popover; every group is always present, even when empty. */
export function badgeInfoOf(
  clip: Readonly<Record<string, unknown>>,
  chain: EffectChain,
  ctx?: FxBadgeContext,
): FxBadgeInfo {
  const kind = filmClipKind(typeof clip.src === 'string' ? clip.src : 'a.mp4');
  const groups = new Map<FxBadgeSection, FxBadgeItem[]>(SECTIONS.map((section) => [section, []]));

  for (const id of nonDefaultFixedOf(clip)) {
    /* a video has a sound of its own, so it shows the audio items beside the picture ones; a sound shows only those;
       a picture, a page or a still has no level to show, and a sound has no picture to place */
    const audible = kind === 'audio' || kind === 'video';
    if (AUDIO_FIXED.has(id) ? !audible : kind === 'audio') continue;
    const def = effectDefOf(id) ?? unknownDefOf(id);
    const place = fixedPlacement(id);
    groups.get(place.section)!.push({
      id,
      effectId: id,
      labelKey: def.title,
      enabled: true,
      section: place.section,
      tab: place.tab,
      sectionId: place.sectionId,
    });
  }

  for (const inst of chain.effects) {
    if (!isStandard(inst)) continue;
    const def = effectDefOf(inst.effectId) ?? unknownDefOf(inst.effectId);
    const place = standardPlacement(kind);
    groups.get(place.section)!.push({
      id: inst.id,
      effectId: inst.effectId,
      labelKey: def.title,
      enabled: inst.enabled,
      section: place.section,
      tab: place.tab,
      sectionId: place.sectionId,
      instId: inst.id,
    });
  }

  if (ctx?.hasSourceEffect === true) {
    groups.get('source')!.push({
      id: SOURCE_EFFECT_ID,
      effectId: SOURCE_EFFECT_ID,
      labelKey: 'effects.source.title',
      enabled: true,
      section: 'source',
      tab: 'effects',
      sectionId: 'fx-chain',
    });
  }

  return {
    state: badgeStateOf(chain, ctx),
    enabledCount: enabledEffectCount(chain),
    groups: SECTIONS.map((section) => ({ section, items: groups.get(section)! })),
  };
}
