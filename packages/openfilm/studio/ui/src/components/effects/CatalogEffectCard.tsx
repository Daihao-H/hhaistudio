/**
 * One tile of the effect catalogue: an icon tinted with the category's colour, the effect's name, the category it lives
 * in and what it can be put on. A tile is the source of a drag (the payload is `catalog-drag.ts`) and adds its effect
 * on double-click or Enter; the catalog panel owns the list and decides which tiles exist.
 *
 * No thumbnails: `def.icon` is an i18n key whose words name a lucide icon (`Sun`, `Contrast`, …). Rendering a real
 * picture per effect would need assets this milestone does not have (Q6), so the tile is icon + category colour.
 *
 * An empty category's placeholder tile has no drag source and cannot be added: `data-fx-cat-card` is absent, so both the
 * keyboard walk and the drop targets skip it.
 */
import * as React from 'react';
import {
  CircleDashed, Contrast, Droplet, Palette, Sparkles, Star, Sun, type LucideIcon,
} from 'lucide-react';
import { useT } from '@/i18n';
import { clearEffectDrag, setEffectDragData } from '@/lib/effects/catalog-drag.ts';
import type { EffectCategory, EffectDef } from '@/lib/effects/model.ts';

/**
 * The icons the builtins name (`en.ts` calls them `Sun`, `Contrast`, …), plus the one every other effect falls back to.
 * Names lucide-react does not have (or a future effect introduces) land on the fallback rather than breaking the tile,
 * which is why this is a table and not a dynamic lookup.
 */
const ICONS: Readonly<Record<string, LucideIcon>> = {
  Sun, Contrast, Droplet, Palette, CircleHalf: CircleDashed, Sparkles,
};

const FALLBACK_ICON = Sparkles;

/** The tile a placeholder draws: a muted square, no icon. */
export function CatalogPlaceholderCard({ category, label }: { category: EffectCategory; label: string }) {
  const t = useT();
  return (
    <div data-fx-cat={category} data-fx-cat-placeholder="true" aria-disabled="true"
      className="flex items-center gap-1.5 rounded-[6px] border border-dashed border-[var(--border)] px-1.5 py-2 opacity-55">
      <span aria-hidden className="h-6 w-6 shrink-0 rounded-[6px] border border-dashed border-[var(--border-strong)]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11px] text-[var(--text-muted)]">{t(`effects.category.${category}`)}</span>
        <span className="block truncate text-[10px] text-[var(--text-faint)]">{label}</span>
      </span>
    </div>
  );
}

/**
 * A catalogue tile. Dragging it carries `{ effectId, source: 'catalog' }`; double-click or Enter adds the effect to the
 * clip the panel is open for.
 */
export function CatalogEffectCard({
  def, added = false, favorite = false, disabled = false, onAdd, onToggleFavorite, onHover, onToggleBin, inBin = false,
}: {
  def: EffectDef;
  /** The clip already carries this effect (it may still be added again: effects stack). */
  added?: boolean;
  /** Whether this effect is in the local favorites list. */
  favorite?: boolean;
  disabled?: boolean;
  onAdd: () => void;
  onToggleFavorite?: () => void;
  /** T04's hover preview hook: called with the effect under the pointer, and with null when it leaves. */
  onHover?: (def: EffectDef | null) => void;
  /** On the open custom bin or off it (M2-6); absent when no bin is open. */
  onToggleBin?: () => void;
  /** Whether the open bin already holds this card. */
  inBin?: boolean;
}) {
  const t = useT();
  const name = t(def.title);
  const iconName = def.icon ? t(def.icon) : '';
  const Icon = ICONS[iconName] ?? FALLBACK_ICON;
  const kinds = def.appliesTo?.map((kind) => t(`effects.catalog.kind.${kind}`)).join(' · ') ?? '';
  const addsTo = kinds ? t('effects.catalog.appliesTo').replace('{kinds}', kinds) : '';

  const add = () => {
    if (disabled) return;
    onAdd();
  };

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      /* the name, and what pressing it does: "Sun · Add", or "Sun · Added" once the clip carries it */
      aria-label={added
        ? `${name} · ${t('effects.catalog.added')}`
        : `${name} · ${t('effects.catalog.add')}`}
      data-fx-cat={def.category}
      data-fx-cat-card={def.id}
      draggable={!disabled}
      title={`${t('effects.catalog.hint.dblclick')} · ${t('effects.catalog.hint.drag')}`}
      onDragStart={(event: React.DragEvent<HTMLDivElement>) => {
        if (disabled) { event.preventDefault(); return; }
        event.dataTransfer.effectAllowed = 'copy';
        setEffectDragData(event.dataTransfer, { effectId: def.id, source: 'catalog' });
        /* the tile follows the pointer — its icon tinted with the category colour and the effect's name */
        if (typeof event.dataTransfer.setDragImage === 'function') {
          event.dataTransfer.setDragImage(event.currentTarget, 16, 16);
        }
      }}
      onDragEnd={clearEffectDrag}
      onDoubleClick={add}
      onKeyDown={(event) => {
        /* Enter adds, as the mouse's double-click does: a drag is not available to a keyboard */
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        add();
      }}
      onMouseEnter={() => onHover?.(def)}
      onMouseLeave={() => onHover?.(null)}
      className={`flex cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] p-1.5 text-left transition hover:bg-[var(--bg-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
      /* the category colour, when the theme defines one for it; the accent otherwise (T05 themes the palette) */
      style={{ ['--fx-cat' as string]: `var(--fx-cat-${def.category}, var(--accent))` }}
    >
      <span aria-hidden
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-white"
        style={{ background: 'var(--fx-cat)' }}>
        <Icon size={13} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1">
          <span className="truncate text-[11px] font-medium text-[var(--text)]">{name}</span>
          {added ? (
            <span className="shrink-0 rounded-[6px] border border-[var(--accent)] px-1 text-[10px] leading-[13px] text-[var(--accent)]">
              {t('effects.catalog.added')}
            </span>
          ) : null}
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
          {t(`effects.category.${def.category}`)}
        </span>
        {addsTo ? <span className="block truncate text-[10px] text-[var(--text-faint)]">{addsTo}</span> : null}
      </span>
      {onToggleBin ? (
        <button type="button" data-fx-cat-bin-toggle={def.id}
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
