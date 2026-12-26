/**
 * One tile of the catalogue's **transitions** group (M2-6).
 *
 * A transition is not an effect: it is placed at a cut, not added to a clip's chain. So this tile is a drag source of
 * its own kind (`setTransitionDragData`, the `application/x-hhaistudio-transition` payload) and has no double-click
 * action — the catalogue holds no cut, and pretending it did would put a transition on whatever the pointer last
 * touched. What it does offer is the two things the effects' tiles offer: a favorite star and, when the panel has a bin
 * open, a way on and off that bin.
 *
 * The name and the "already used on N cuts" line come from the model: `entry.title` is the timeline's own word for the
 * kind (`transitions.dissolve`) and `entry.used` counts the film's transitions of that kind (M2-3's `transitionsOf`
 * output, read by `transitionEntriesOf`). Nothing about a transition is copied into the tile.
 */
import * as React from 'react';
import { Blend, Star } from 'lucide-react';
import { useT } from '@/i18n';
import { clearCatalogDrag, setTransitionDragData } from '@/lib/effects/catalog-drag.ts';
import type { TransitionEntry } from '@/lib/effects/catalog.ts';

/** The tile's colour: the catalogue's transitions group has its own swatch (`--fx-cat-transitions`). */
const TINT = 'var(--fx-cat-transitions, var(--accent))';

export function CatalogTransitionCard({
  entry, favorite = false, disabled = false, onToggleFavorite, onToggleBin, inBin = false,
}: {
  entry: TransitionEntry;
  /** Whether this kind is in the local favorites list. */
  favorite?: boolean;
  /** True when there is nowhere to place a transition right now (no timeline, or a read-only film). */
  disabled?: boolean;
  onToggleFavorite?: () => void;
  /** On the bin or off it, when a bin is open; absent otherwise (no bin to put it on). */
  onToggleBin?: () => void;
  /** Whether the open bin already holds this card. */
  inBin?: boolean;
}) {
  const t = useT();
  const name = t(entry.title);
  const used = entry.used > 0 ? t('effects.catalog.transition.used').replace('{n}', String(entry.used)) : '';

  return (
    <div
      role="button"
      /* not in the Tab order, like the timeline's own transition marks: a card with no press action would be a trap.
         The arrow-key walk still reaches it (`data-fx-cat-card`), and the star inside is a real button. */
      tabIndex={-1}
      aria-disabled={disabled || undefined}
      aria-label={`${name} · ${t('effects.catalog.transition.hint')}`}
      data-fx-cat="transitions"
      data-fx-cat-card={entry.id}
      data-fx-transition-card={entry.kind}
      draggable={!disabled}
      title={`${t('effects.catalog.transition.hint')}${used ? ` · ${used}` : ''}`}
      onDragStart={(event: React.DragEvent<HTMLDivElement>) => {
        if (disabled) { event.preventDefault(); return; }
        event.dataTransfer.effectAllowed = 'copy';
        setTransitionDragData(event.dataTransfer, { transitionId: entry.id, kind: entry.kind, source: 'catalog' });
        if (typeof event.dataTransfer.setDragImage === 'function') {
          event.dataTransfer.setDragImage(event.currentTarget, 16, 16);
        }
      }}
      onDragEnd={clearCatalogDrag}
      className={`flex cursor-grab items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] p-1.5 text-left transition hover:bg-[var(--bg-hover)] ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
      style={{ ['--fx-cat' as string]: TINT }}
    >
      <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-white"
        style={{ background: TINT }}>
        <Blend size={13} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1">
          <span className="truncate text-[11px] font-medium text-[var(--text)]">{name}</span>
          {onToggleFavorite ? (
            <button type="button" aria-label={t(favorite ? 'effects.catalog.unfavorite' : 'effects.catalog.favorite')}
              title={t(favorite ? 'effects.catalog.unfavorite' : 'effects.catalog.favorite')}
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
              onClick={(event) => { event.stopPropagation(); onToggleFavorite(); }}
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[6px] ${favorite ? 'text-[var(--accent)]' : 'text-[var(--text-faint)] hover:text-[var(--text)]'}`}>
              <Star size={9} fill={favorite ? 'currentColor' : 'none'} />
            </button>
          ) : null}
        </span>
        <span className="mt-0.5 block truncate text-[10px] text-[var(--text-faint)]">
          {used || t('effects.catalog.transition.group')}
        </span>
      </span>
      {onToggleBin ? (
        <button type="button" data-fx-cat-bin-toggle={entry.id}
          aria-pressed={inBin}
          aria-label={t(inBin ? 'effects.catalog.bin.removeCard' : 'effects.catalog.bin.addCard')}
          title={t(inBin ? 'effects.catalog.bin.removeCard' : 'effects.catalog.bin.addCard')}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); onToggleBin(); }}
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[6px] text-[10px] leading-none ${inBin ? 'text-[var(--accent)]' : 'text-[var(--text-faint)] hover:text-[var(--text)]'}`}>
          {inBin ? '−' : '+'}
        </button>
      ) : null}
    </div>
  );
}
