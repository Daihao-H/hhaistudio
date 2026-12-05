/**
 * The effect catalogue (E-08), P1. One popover, two doors, both inside the effects section: the `+` in the section's
 * title bar and the dashed row at the foot of the effect stack open this panel and show the very same list —
 * `addableEffectsOf(kind)` narrowed by the search box and the category tabs. Nothing here writes the document: adding
 * goes through `actions.addEffect`, which is one edit and one undo step.
 *
 * Every piece of state is local: the query, the chosen category and the "show empty categories" switch are this
 * component's `useState` and are reset on close (Q4), never kept in the app store, the document or the undo stack.
 *
 * The list is computed by the pure functions in `lib/effects/catalog.ts`; the words a search matches come from i18n
 * through an injected resolver, so Chinese, English and the effect id all find the same effect.
 */
import * as React from 'react';
import { Search, X } from 'lucide-react';
import { phrasesUnder, useLanguage, useT } from '@/i18n';
import { Popover } from '../Popover';
import { CatalogEffectCard, CatalogPlaceholderCard } from './CatalogEffectCard';
import { EffectAddMenu } from './EffectAddMenu';
import {
  CATEGORY_ORDER, canAddEffectTo, categoryCounts, groupByCategory, initialCatalogState, searchEffects,
} from '@/lib/effects/index.ts';
import { addableEffectsOf } from '@/lib/effects/registry.ts';
import type { CategoryBucket, CatalogUiState, SearchTextResolver } from '@/lib/effects/index.ts';
import type { EffectCategory, EffectDef, MediaKind } from '@/lib/effects/model.ts';
import { favoriteEffectIds, recentEffectIds, subscribeCatalogPrefs, toggleFavoriteEffect } from '@/lib/effects/catalog-prefs.ts';
import type { FxPanelActions } from './EffectChainPanel';

/** The columns of the tile grid: the arrow keys walk by this many when moving up and down. */
const COLUMNS = 2;

export function EffectCatalogPanel({
  open, onOpen, onClose, targetLoc, kind, actions, onAdded, onHover, disabled = false, anchor,
}: {
  /** Controlled from the chain panel: the title bar's `+` and the stack's add row open the same catalogue. */
  open: boolean;
  /**
   * The `+` was pressed while closed. Both halves of the toggle are needed: the `Popover` wrapper only reports what the
   * trigger asks for (`onOpenChange(!open)`), and this panel does not own the state — the chain panel does, so that the
   * add row at the foot of the stack and the trigger open the very same catalogue.
   */
  onOpen: () => void;
  onClose: () => void;
  /** The clip the catalogue adds to. Without it nothing can be added (no clip in hand). */
  targetLoc?: string;
  /** The medium of that clip: the list is exactly what can go on it. */
  kind: MediaKind;
  actions: FxPanelActions;
  /** Called after an effect was added, so the chain panel can open the new card and put the cursor in its first field. */
  onAdded?: () => void;
  /** T04's hook: the effect under the pointer, null when it leaves. Wired but painting nothing yet. */
  onHover?: (def: EffectDef | null) => void;
  disabled?: boolean;
  /**
   * The control the panel should sit against, when the catalogue was opened from somewhere other than the `+` in the
   * header — the add row at the foot of the stack. Empty falls back to the trigger.
   */
  anchor?: { readonly current: HTMLElement | null };
}) {
  const t = useT();
  const language = useLanguage();
  const [ui, setUi] = React.useState<CatalogUiState>(initialCatalogState);
  const [favorites, setFavorites] = React.useState<string[]>(favoriteEffectIds);
  const [recent, setRecent] = React.useState<string[]>(recentEffectIds);
  React.useEffect(() => subscribeCatalogPrefs(() => {
    setFavorites(favoriteEffectIds());
    setRecent(recentEffectIds());
  }), []);
  /* which tile the pointer is on: the panel says when that effect has no preview to show (T04) */
  const [hovered, setHovered] = React.useState<EffectDef | null>(null);
  const gridRef = React.useRef<HTMLDivElement | null>(null);

  /* The i18n bridge: every string a key stands for, in the language shown and in English. */
  const resolve = React.useMemo<SearchTextResolver>(() => ({
    locale: language,
    phrases: (key: string) => phrasesUnder(key, language),
  }), [language]);

  const addable = React.useMemo(() => addableEffectsOf(kind), [kind]);
  const collectionDefs = React.useMemo(() => {
    if (ui.collection === 'all') return addable;
    const ids = ui.collection === 'favorites' ? favorites : recent;
    const rank = new Map(ids.map((id, index) => [id, index]));
    return addable.filter((def) => rank.has(def.id)).sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  }, [addable, favorites, recent, ui.collection]);
  const list = React.useMemo(
    () => searchEffects(collectionDefs, ui.query, { resolve, category: ui.category, kind }),
    [collectionDefs, ui.query, ui.category, kind, resolve],
  );
  const buckets = React.useMemo(() => groupByCategory(list), [list]);
  const counts = React.useMemo(() => categoryCounts(collectionDefs), [collectionDefs]);
  /* what the clip already carries: read on every render so an add elsewhere shows up at once */
  const addedIds = new Set(targetLoc ? actions.getChain(targetLoc).effects.map((inst) => inst.effectId) : []);

  /* Q4: closing drops the query and the category, so the next opening starts clean. */
  React.useEffect(() => {
    if (!open) {
      setUi(initialCatalogState);
      setHovered(null);
    }
  }, [open]);

  /*
   * A tab pointing at nothing falls back to "All" (R2). Today it cannot happen from the tabs themselves — they only
   * accept a category with a count — but the switch can be turned back off while a category is chosen, and a future way
   * of choosing one must not be able to leave the grid empty with no tab to get out through.
   */
  React.useEffect(() => {
    if (ui.category === 'all' || ui.showAllCategories) return;
    if ((counts[ui.category] ?? 0) > 0) return;
    setUi((prev) => ({ ...prev, category: 'all' }));
  }, [counts, ui.category, ui.showAllCategories]);

  /* A tile's pointer enters and leaves: the panel keeps it for the simplified-preview note, and passes it up for the
     preview itself (the chain panel paints it through `previewFx`). */
  const hoverCard = React.useCallback((def: EffectDef | null) => {
    setHovered(def);
    onHover?.(def);
  }, [onHover]);

  const add = React.useCallback((def: EffectDef) => {
    if (!targetLoc || disabled) return;
    /* the second check, with the same rule the list was built from: known, not fixed, made for this medium */
    if (!canAddEffectTo(def.id, kind)) return;
    actions.addEffect(targetLoc, def.id);
    onAdded?.();
    onClose();
  }, [actions, disabled, kind, onAdded, onClose, targetLoc]);

  const query = ui.query.trim();
  /* Three empty states, each with its own way out: clear the words, turn the switch on, or close. */
  const emptyState: { text: string; action: { label: string; run: () => void } | null } | null = addable.length === 0
    ? { text: t('effects.catalog.empty.noEffects'), action: { label: t('effects.catalog.close'), run: onClose } }
    : collectionDefs.length === 0
      ? {
        text: t(`effects.catalog.empty.${ui.collection}`),
        action: { label: t('effects.catalog.collection.all'), run: () => setUi((prev) => ({ ...prev, collection: 'all' })) },
      }
      : list.length === 0
      ? query
        ? {
          text: t('effects.catalog.empty.search').replace('{query}', query),
          action: { label: t('effects.catalog.search.clear'), run: () => setUi((prev) => ({ ...prev, query: '' })) },
        }
        : {
          text: t('effects.catalog.empty.allHidden'),
          action: { label: t('effects.catalog.showAllCategories'), run: () => setUi((prev) => ({ ...prev, showAllCategories: true })) },
        }
      : null;

  /*
   * What the grid draws: the chosen category alone when a tab picked one, otherwise every category in the fixed order.
   * Empty buckets appear only while the switch is on (Q1) — and even then only in the category being looked at, so a
   * tab never shows another category's placeholders.
   */
  const shown = buckets.filter((bucket) => (
    (ui.category === 'all' || bucket.category === ui.category) && (bucket.count > 0 || ui.showAllCategories)
  ));

  /* Arrow keys walk the tiles by grid position; Home/End jump to the ends. Only real tiles take focus. */
  const walk = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1
      : event.key === 'ArrowUp' ? -COLUMNS : event.key === 'ArrowDown' ? COLUMNS : null;
    if (step == null && event.key !== 'Home' && event.key !== 'End') return;
    const root = gridRef.current;
    if (!root) return;
    const tiles = [...root.querySelectorAll<HTMLElement>('[data-fx-cat-card]')];
    if (!tiles.length) return;
    const at = tiles.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? tiles.length - 1
        : at < 0 ? 0 : Math.max(0, Math.min(tiles.length - 1, at + (step ?? 0)));
    if (next === at) return;
    event.preventDefault();
    tiles[next]?.focus();
  };

  const cardOf = (def: EffectDef) => (
    <CatalogEffectCard key={def.id} def={def} added={addedIds.has(def.id)} disabled={disabled || !targetLoc}
      favorite={favorites.includes(def.id)} onToggleFavorite={() => setFavorites(toggleFavoriteEffect(def.id))}
      onAdd={() => add(def)} onHover={hoverCard} />
  );

  const bucketBlock = (bucket: CategoryBucket) => (
    <section key={bucket.category} data-fx-cat-group={bucket.category} className="pt-1.5">
      <h4 className="flex items-center gap-1 pb-1 text-[10px] font-semibold text-[var(--text-muted)]">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full"
          style={{ background: `var(--fx-cat-${bucket.category}, var(--accent))` }} />
        <span className="truncate">{t(`effects.category.${bucket.category}`)}</span>
        <span className="text-[var(--text-faint)]">{bucket.count}</span>
      </h4>
      {bucket.count === 0 ? (
        <CatalogPlaceholderCard category={bucket.category} label={t('effects.catalog.soon')} />
      ) : (
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))` }}>
          {bucket.defs.map(cardOf)}
        </div>
      )}
    </section>
  );

  const tabClass = (active: boolean, unavailable: boolean) => [
    'shrink-0 rounded-[4px] px-1.5 py-0.5 text-[10.5px] transition',
    active ? 'bg-[var(--bg-hover)] font-semibold text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]',
    unavailable ? 'opacity-45' : '',
  ].join(' ');

  return (
    <Popover open={open && !disabled}
      onOpenChange={(next) => { if (next) { if (!disabled) onOpen(); } else onClose(); }}
      /*
       * Esc first takes back the words, then the panel. The popover listens for Esc on `window` in the **capture**
       * phase, so a handler inside the search field would never get the key; the hook it offers is the only place that
       * can decide to spend the key instead of closing (it has already called `preventDefault`, so nothing behind the
       * popover sees it either way).
       */
      onEscapeKeyDown={() => {
        if (ui.query) setUi((prev) => ({ ...prev, query: '' }));
        else onClose();
      }}
      placement="auto" align="end" clampToViewport layer={10000} {...(anchor ? { anchor } : {})}
      trigger={<EffectAddMenu open={open} disabled={disabled} />}>
      <div data-fx-catalog="" data-fx-catalog-kind={kind}
        className="flex w-[318px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg-panel)] shadow-lg"
        style={{ maxHeight: 'var(--popover-max-h, 460px)' }}>
        <div className="flex h-8 shrink-0 items-center gap-1 border-b border-[var(--border)] px-2">
          <span className="truncate text-[11px] font-semibold text-[var(--text)]">{t('effects.catalog.title')}</span>
          <span className="text-[10px] text-[var(--text-faint)]">{t(`effects.catalog.kind.${kind}`)}</span>
          <button type="button" aria-label={t('effects.catalog.close')} onClick={onClose}
            className="ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={12} />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 py-1.5">
          <Search size={11} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
          <input
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the catalogue is opened to search: typing goes here
            autoFocus
            type="text"
            value={ui.query}
            aria-label={t('effects.catalog.search.placeholder')}
            placeholder={t('effects.catalog.search.placeholder')}
            onChange={(event) => setUi((prev) => ({ ...prev, query: event.target.value }))}
            className="h-6 min-w-0 flex-1 bg-transparent text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          {ui.query ? (
            <button type="button" aria-label={t('effects.catalog.search.clear')}
              onClick={() => setUi((prev) => ({ ...prev, query: '' }))}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              <X size={10} />
            </button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 py-1">
          {(['all', 'favorites', 'recent'] as const).map((collection) => (
            <button key={collection} type="button" data-fx-collection={collection}
              aria-pressed={ui.collection === collection}
              onClick={() => setUi((prev) => ({ ...prev, collection }))}
              className={`rounded-[4px] px-1.5 py-0.5 text-[10px] transition ${ui.collection === collection ? 'bg-[var(--bg-hover)] font-semibold text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
              {t(`effects.catalog.collection.${collection}`)}
            </button>
          ))}
        </div>

        <div role="tablist" aria-label={t('effects.catalog.title')}
          className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-[var(--border)] px-2 py-1">
          <button type="button" role="tab" aria-selected={ui.category === 'all'}
            onClick={() => setUi((prev) => ({ ...prev, category: 'all' }))}
            className={tabClass(ui.category === 'all', false)}>
            {t('effects.catalog.category.all')} ({collectionDefs.length})
          </button>
          {CATEGORY_ORDER.map((category: EffectCategory) => {
            const count = counts[category];
            /* empty categories are hidden until the switch asks for them (Q1); then they are placeholders */
            if (count === 0 && !ui.showAllCategories) return null;
            const active = ui.category === category;
            return (
              <button key={category} type="button" role="tab" aria-selected={active}
                aria-disabled={count === 0 || undefined}
                onClick={() => { if (count > 0) setUi((prev) => ({ ...prev, category })); }}
                className={tabClass(active, count === 0)}>
                {t(`effects.category.${category}`)} ({count})
              </button>
            );
          })}
        </div>

        <label className="flex shrink-0 items-center gap-1 px-2 py-1 text-[10.5px] text-[var(--text-muted)]">
          <input type="checkbox" checked={ui.showAllCategories}
            onChange={() => setUi((prev) => ({ ...prev, showAllCategories: !prev.showAllCategories }))}
            className="h-3 w-3 accent-[var(--accent)]" />
          <span className="truncate">{t('effects.catalog.showAllCategories')}</span>
        </label>

        <div ref={gridRef} onKeyDown={walk} data-fx-catalog-grid="" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {emptyState ? (
            <div className="flex flex-col items-start gap-1.5 px-0.5 py-3">
              <p className="text-[10.5px] leading-4 text-[var(--text-muted)]">{emptyState.text}</p>
              {emptyState.action ? (
                <button type="button" data-fx-catalog-empty-action="" onClick={emptyState.action.run}
                  className="rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 text-[10.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
                  {emptyState.action.label}
                </button>
              ) : null}
            </div>
          ) : ui.collection === 'all' ? shown.map(bucketBlock) : (
            <div className="grid gap-1.5 pt-1.5" style={{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))` }}>
              {list.map(cardOf)}
            </div>
          )}
        </div>

        {/* an effect with no preview adapter: said plainly, rather than painting something that is not there */}
        {hovered && !hovered.preview.supported ? (
          <p data-fx-catalog-preview-note=""
            className="shrink-0 border-t border-[var(--border)] px-2 py-1 text-[10px] leading-3.5 text-[var(--text-muted)]">
            {t('effects.catalog.preview.simplified')}
          </p>
        ) : null}
      </div>
    </Popover>
  );
}
