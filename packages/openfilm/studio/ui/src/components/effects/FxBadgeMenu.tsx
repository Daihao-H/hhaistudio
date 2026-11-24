/**
 * Shortcut menu behind the badge's right click / Menu key. ProjectView feeds these entries into Timeline's existing
 * `blockMenuExtra`, so there is one context menu per clip rather than two stacked ones.
 *
 * Two ways in: when the caller passes `onOpenCatalog` (pictures, videos, pages — the clips whose inspector has a chain
 * panel) the first entry opens E-08's catalogue, and the plain submenu stays below it as the quick path; sounds pass no
 * opener and keep the submenu alone.
 *
 * The three audio items (volume, channel volume, panner — the last two wired in E-09) are offered only for a clip that
 * has a sound of its own: a sound, or a video (its own track is heard). A picture, a page or a still has no level to
 * set, so their menu never shows them.
 */
import { useT } from '@/i18n';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { addableEffectsOf, effectDefOf, unknownDefOf } from '@/lib/effects/registry.ts';
import type { EffectChain, MediaKind } from '@/lib/effects/model.ts';

export function fxBadgeMenuEntries({
  chain, kind, t, onAdd, onToggle, onNavigate, onVolume, onChannelVolume, onPanner, onOpenCatalog, disabled = false,
}: {
  chain: EffectChain;
  kind: MediaKind;
  /** Translator from the caller's render, so this helper stays a pure function. */
  t: (key: string) => string;
  onAdd: (effectId: string) => void;
  onToggle: (instId: string) => void;
  onNavigate: (instId: string) => void;
  onVolume?: () => void;
  /** E-09: unfold the channel volume item; absent means this caller has no sound panel to point at. */
  onChannelVolume?: () => void;
  /** E-09: unfold the panner item. */
  onPanner?: () => void;
  /**
   * Opens the effect catalogue (E-08's second door). Given for clips whose inspector has one (picture, video, page);
   * sounds pass nothing and keep the plain submenu, which is their only way in.
   */
  onOpenCatalog?: () => void;
  disabled?: boolean;
}): ContextMenuEntry[] {
  const addable = addableEffectsOf(kind);
  const appendEntries: ContextMenuEntry[] = addable.map((def) => ({
    id: `fx-add-${def.id}`,
    label: t(def.title),
    onSelect: () => onAdd(def.id),
  }));
  const entries: ContextMenuEntry[] = onOpenCatalog
    /* the catalogue first — it searches and explains; the bare list stays underneath as the quick path */
    ? [
      { id: 'fx-add', label: t('effects.catalog.title'), disabled, onSelect: onOpenCatalog },
      { id: 'fx-add-list', label: t('effects.menu.add'), disabled, submenu: appendEntries },
    ]
    : [{ id: 'fx-add', label: t('effects.menu.add'), disabled, submenu: appendEntries }];

  if (chain.effects.length) {
    entries.push({
      id: 'fx-added',
      label: t('effects.menu.added'),
      submenu: chain.effects.map((inst) => {
        const def = effectDefOf(inst.effectId) ?? unknownDefOf(inst.effectId);
        return {
          id: `fx-item-${inst.id}`,
          label: t(def.title),
          checked: inst.enabled,
          note: t(inst.enabled ? 'effects.menu.enabled' : 'effects.menu.disabled'),
          onSelect: () => onToggle(inst.id),
          submenu: [{
            id: `fx-edit-${inst.id}`,
            label: t('effects.menu.edit'),
            onSelect: () => onNavigate(inst.id),
          }],
        };
      }),
    });
  }

  /* The three audio items, in the sound panel's own order: level, each channel, then placement. */
  const audible = kind === 'audio' || kind === 'video';
  if (audible && onVolume) entries.push({ id: 'fx-volume', label: t('effects.menu.volume'), onSelect: onVolume });
  if (audible && onChannelVolume) {
    entries.push({ id: 'fx-channel-volume', label: t('effects.menu.channelVolume'), onSelect: onChannelVolume });
  }
  if (audible && onPanner) entries.push({ id: 'fx-panner', label: t('effects.menu.panner'), onSelect: onPanner });
  return entries;
}

/** Standalone menu, for a badge that is used outside Timeline's own context menu. */
export function FxBadgeMenu({
  x, y, chain, kind, onClose, onAdd, onToggle, onNavigate, onVolume, onChannelVolume, onPanner, onOpenCatalog,
}: {
  x: number;
  y: number;
  chain: EffectChain;
  kind: MediaKind;
  onClose: () => void;
  onAdd: (effectId: string) => void;
  onToggle: (instId: string) => void;
  onNavigate: (instId: string) => void;
  onVolume?: () => void;
  onChannelVolume?: () => void;
  onPanner?: () => void;
  onOpenCatalog?: () => void;
}) {
  const t = useT();
  const entries = fxBadgeMenuEntries({
    chain, kind, t, onAdd, onToggle, onNavigate,
    ...(onVolume ? { onVolume } : {}),
    ...(onChannelVolume ? { onChannelVolume } : {}),
    ...(onPanner ? { onPanner } : {}),
    ...(onOpenCatalog ? { onOpenCatalog } : {}),
  });
  return <ContextMenu x={x} y={y} items={entries} onClose={onClose} dense align="end" />;
}
