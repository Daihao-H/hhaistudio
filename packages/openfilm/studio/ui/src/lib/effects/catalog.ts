/**
 * The effect catalogue: searching, grouping into category buckets and counting.
 *
 * Everything here is a pure function over definitions the caller already has (`addableEffectsOf(kind)` for the
 * catalogue list). There is no React, no DOM and no i18n import: the words a search should match are injected as a
 * `SearchTextResolver`, so production binds `phrasesUnder(key, language)` while a node:test binds a static map.
 *
 * Definitions carry i18n keys rather than text (`def.title` is `effects.adjust.brightness.title`), so a search cannot
 * compare strings on the definition alone. That is what the resolver is for: it returns every phrase the key stands
 * for (the current language and English), and the search lower-cases them and matches by substring. Effect ids are
 * plain English dotted paths, matched whole and by their last segment, so `adjust.brightness`, `brightness` and
 * `亮度` all find the same effect.
 */
import type { EffectCategory, EffectDef, EffectInstance, EffectParamValue, MediaKind, ParamKind } from './model.ts';
import { effectAppliesTo, effectDefOf } from './registry.ts';
import { newInstance, newInstanceId } from './chain.ts';

/**
 * The order categories are shown in: grading first, then the everyday correction groups, the reserved ones last. Fixed
 * order, never registration order, so tabs do not move when builtins self-register.
 */
export const CATEGORY_ORDER: readonly EffectCategory[] = [
  'color', 'adjust', 'blur-sharpen', 'perspective', 'motion', 'audio', 'keying', 'generate', 'ai',
];

/** The i18n key a category's display name lives at, unless the resolver says otherwise. */
export function defaultCategoryKeyOf(category: EffectCategory): string {
  return `effects.category.${category}`;
}

/**
 * The bridge to the UI's words. `phrases` is bound to `i18n.phrasesUnder(key, language)`: it returns the strings a
 * dotted key resolves to in the language shown and in English (a missing key simply yields nothing).
 */
export interface SearchTextResolver {
  /** The language shown. Only for display and stable ordering — never used for DOM work. */
  readonly locale: string;
  /** Every string `key` stands for, current language first. */
  phrases: (key: string) => readonly string[];
  /** How a category's label key is built. Defaults to `effects.category.<category>`. */
  categoryKeyOf?: (category: EffectCategory) => string;
}

/** What a search narrows on, besides the query itself. */
export interface SearchEffectsOptions {
  /** Language and word tables (injected: catalog.ts never imports i18n). */
  resolve: SearchTextResolver;
  /** `'all'` (default) or one category — an intersection with the query result. */
  category?: EffectCategory | 'all';
  /** When given, fixed items are dropped and only definitions that apply to this medium are kept. */
  kind?: MediaKind;
  /** Whether `def.description` also takes part in matching. Default true. */
  includeDescription?: boolean;
}

/** One category of the catalogue, including the empty ones (the panel decides whether to hide, grey or show them). */
export interface CategoryBucket {
  category: EffectCategory;
  /** The definitions of this category, in the order they were given. */
  defs: EffectDef[];
  /** How many can be added: equal to `defs.length` because the caller passes an addable list (fixed excluded). */
  count: number;
  /** `count === 0` — the panel's placeholder / hide rule. */
  empty: boolean;
}

/** The panel's own UI state. Local component state only: never written to the document or the undo stack. */
export interface CatalogUiState {
  /** The search box's text. */
  query: string;
  /** The selected tab; `'all'` is the default. */
  category: EffectCategory | 'all';
  /** The local collection shown beside the category tabs. */
  collection: 'all' | 'favorites' | 'recent';
  /** Q1's switch: when on, empty categories are shown greyed out instead of hidden. */
  showAllCategories: boolean;
}

/**
 * The state a panel opens with, and the state it is reset to every time it closes (Q4: the query is not kept). Frozen
 * because every close hands the very same object back to `setUi`, and a stray write would poison every later opening.
 */
export const initialCatalogState: CatalogUiState = Object.freeze({
  query: '', category: 'all', collection: 'all', showAllCategories: false,
});

/** `trim` and lower-case the query; anything that is not a string counts as empty. */
function normalizeQuery(query: string): string {
  return typeof query === 'string' ? query.trim().toLowerCase() : '';
}

/** Every lower-cased phrase a definition can be found by: its texts, its category's name and its ids. */
function phrasesOf(def: EffectDef, resolve: SearchTextResolver | undefined, includeDescription: boolean): string[] {
  const out: string[] = [];
  const collect = (key: string | undefined): void => {
    if (!key || !resolve) return;
    for (const phrase of resolve.phrases(key)) {
      if (typeof phrase === 'string' && phrase.length > 0) out.push(phrase.toLowerCase());
    }
  };
  collect(def.title);
  if (includeDescription) collect(def.description);
  if (def.category) collect((resolve?.categoryKeyOf ?? defaultCategoryKeyOf)(def.category));
  return out;
}

/** Whether one definition matches a normalized (non-empty) query, by any of its phrases or ids. */
function matchesQuery(
  def: EffectDef,
  query: string,
  resolve: SearchTextResolver | undefined,
  includeDescription: boolean,
): boolean {
  for (const phrase of phrasesOf(def, resolve, includeDescription)) {
    if (phrase.includes(query)) return true;
  }
  const id = def.id.toLowerCase();
  if (id.includes(query)) return true;
  /* the last segment alone finds the effect by its short name: `blur.gaussian` also answers to `gaussian` */
  const tail = id.slice(id.lastIndexOf('.') + 1);
  return tail.length > 0 && tail.includes(query);
}

/**
 * Search definitions by query, category and medium.
 *
 * - The query is trimmed and lower-cased; an empty query matches everything (no text filter at all) and the result is
 *   a shallow copy of what the category/medium filters let through.
 * - Matching is a literal `includes` on lower-cased phrases (never a regular expression), so brackets and dots typed
 *   into the search box cannot throw.
 * - `category` and `kind` are intersections applied before matching; `kind` also drops fixed items, the same way
 *   `addableEffectsOf` does.
 * - The order given is preserved (registration order), and the input array is never modified.
 */
export function searchEffects(
  defs: readonly EffectDef[],
  query: string,
  opts: SearchEffectsOptions,
): EffectDef[] {
  const resolve = opts?.resolve;
  const category = opts?.category ?? 'all';
  const kind = opts?.kind;
  const includeDescription = opts?.includeDescription !== false;
  const needle = normalizeQuery(query);

  const out: EffectDef[] = [];
  for (const def of defs) {
    if (category !== 'all' && def.category !== category) continue;
    if (kind !== undefined && (def.fixed === true || !effectAppliesTo(def, kind))) continue;
    if (needle.length > 0 && !matchesQuery(def, needle, resolve, includeDescription)) continue;
    out.push(def);
  }
  return out;
}

/**
 * Partition definitions into all nine categories, in `CATEGORY_ORDER` — empty buckets included, because the panel
 * hides or greys them and must not have to know which categories exist.
 *
 * The definitions are taken as given: the caller passes an addable list, so `count` really is the number of cards.
 * `opts` is accepted so the panel can pass the same options object it gives `searchEffects`; grouping needs no words.
 */
export function groupByCategory(
  defs: readonly EffectDef[],
  _opts?: { resolve?: SearchTextResolver },
): CategoryBucket[] {
  return CATEGORY_ORDER.map((category) => {
    const inCategory = defs.filter((def) => def.category === category);
    return { category, defs: inCategory, count: inCategory.length, empty: inCategory.length === 0 };
  });
}

/** How many definitions each category has; the key set is exactly `CATEGORY_ORDER`. */
export function categoryCounts(defs: readonly EffectDef[]): Record<EffectCategory, number> {
  const counts: Record<EffectCategory, number> = {
    color: 0, adjust: 0, 'blur-sharpen': 0, perspective: 0, motion: 0, audio: 0, keying: 0, generate: 0, ai: 0,
  };
  for (const def of defs) {
    if (Object.prototype.hasOwnProperty.call(counts, def.category)) counts[def.category] += 1;
  }
  return counts;
}

/**
 * Whether an effect may be added to a clip of this medium — the second check every drop target and double-click runs
 * before writing. Same rule as `addableEffectsOf`: known, not fixed, and applying to the medium.
 */
export function canAddEffectTo(effectId: string, kind: MediaKind): boolean {
  const def = effectDefOf(effectId);
  return !!def && def.fixed !== true && effectAppliesTo(def, kind);
}

/** A parameter that is a plain number on a range (what a sample strength can be worked out for). */
function isNumericKind(kind: ParamKind): boolean {
  return kind === 'number' || kind === 'percent' || kind === 'angle';
}

/**
 * The instance a hover paints (T04, R6). It is what adding the effect would give — the registered defaults — with one
 * exception: an effect whose defaults are a no-op (every numeric parameter at 0, as most corrections are) is previewed
 * at half of each parameter's range instead, because a hover that paints nothing at all reads as broken. Everything is
 * thrown away after `previewFx` composes it: nothing here reaches the document, the revision or the undo stack.
 */
export function previewInstanceOf(def: EffectDef): EffectInstance {
  const instance = newInstance(def.id, newInstanceId(def.id));
  const numeric = def.params.filter((spec) => isNumericKind(spec.kind));
  if (!numeric.length) return instance;
  /* the effect's own defaults already paint something (a shadow has an offset, say): show the effect as adding it would */
  if (numeric.some((spec) => Number(spec.default) !== 0)) return instance;
  const params: Record<string, EffectParamValue> = {};
  for (const spec of numeric) {
    const max = typeof spec.max === 'number' ? spec.max : 0;
    if (max <= 0) continue;
    /* half the range, at the parameter's own precision: a correction that plainly shows, not a garish one */
    params[spec.key] = Math.round((max / 2) * 100) / 100;
  }
  return { ...instance, params };
}
