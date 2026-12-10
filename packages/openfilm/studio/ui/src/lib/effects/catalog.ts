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
import { TRANSFORM_KINDS, type TransitionKind } from '../transitions.ts';
import type { EditPointTransition } from '../timeline/transition-edit.ts';

/**
 * The order categories are shown in: grading first, then the everyday correction groups, the reserved ones last. Fixed
 * order, never registration order, so tabs do not move when builtins self-register.
 */
export const CATEGORY_ORDER: readonly EffectCategory[] = [
  'color', 'adjust', 'blur-sharpen', 'distort', 'perspective', 'stylize',
  'motion', 'generate', 'temporal', 'audio', 'keying', 'ai',
];

/** The i18n key a category's display name lives at, unless the resolver says otherwise. */
export function defaultCategoryKeyOf(category: EffectCategory): string {
  return `effects.category.${category}`;
}

/**
 * The group that sits beside the effect categories: transitions. It is not an `EffectCategory` (an effect definition
 * has no such category, and the effect buckets must keep their fixed order), so it is a group of its own that the
 * catalogue draws next to them.
 */
export const TRANSITION_GROUP = 'transitions' as const;

export type TransitionGroup = typeof TRANSITION_GROUP;

/** A category tab's value: one effect category, or the transitions group. */
export type CatalogGroup = EffectCategory | TransitionGroup;

/** What the tabs can choose: a group, or everything. */
export type CatalogGroupChoice = CatalogGroup | 'all';

/** The collection chips: the whole list, the local favorites, the recent uses, or a custom bin (`bin:<id>`). */
export type CatalogCollection = 'all' | 'favorites' | 'recent' | `bin:${string}`;

/** The bin a collection value names, or null when it names no bin. */
export function binIdOf(collection: CatalogCollection): string | null {
  return typeof collection === 'string' && collection.startsWith('bin:') ? collection.slice(4) : null;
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
  category: CatalogGroupChoice;
  /** The local collection shown beside the category tabs. */
  collection: CatalogCollection;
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

/**
 * Anything a search can narrow on: an effect definition, a transition card. Both carry i18n keys rather than text, so
 * the words a query matches come from the resolver — the search never compares a key with what was typed.
 */
interface Matchable {
  /** The dotted id the card answers to (`adjust.brightness`, `transition.dissolve`). */
  id: string;
  /** i18n key of its name. */
  title?: string;
  /** i18n key of its description, when it has one. */
  description?: string;
  /** i18n key of the group it lives in (its category, or the transitions group). */
  groupKey?: string;
}

/** Every lower-cased phrase a card can be found by: its texts, its group's name and its id. */
function phrasesOf(item: Matchable, resolve: SearchTextResolver | undefined, includeDescription: boolean): string[] {
  const out: string[] = [];
  const collect = (key: string | undefined): void => {
    if (!key || !resolve) return;
    for (const phrase of resolve.phrases(key)) {
      if (typeof phrase === 'string' && phrase.length > 0) out.push(phrase.toLowerCase());
    }
  };
  collect(item.title);
  if (includeDescription) collect(item.description);
  collect(item.groupKey);
  return out;
}

/** Whether one card matches a normalized (non-empty) query, by any of its phrases or ids. */
function matchesQuery(
  item: Matchable,
  query: string,
  resolve: SearchTextResolver | undefined,
  includeDescription: boolean,
): boolean {
  for (const phrase of phrasesOf(item, resolve, includeDescription)) {
    if (phrase.includes(query)) return true;
  }
  const id = item.id.toLowerCase();
  if (id.includes(query)) return true;
  /* the last segment alone finds the card by its short name: `blur.gaussian` also answers to `gaussian` */
  const tail = id.slice(id.lastIndexOf('.') + 1);
  return tail.length > 0 && tail.includes(query);
}

/** How an effect definition reads to the search. */
function matchableOf(def: EffectDef, resolve: SearchTextResolver | undefined): Matchable {
  return {
    id: def.id,
    title: def.title,
    ...(def.description ? { description: def.description } : {}),
    groupKey: (resolve?.categoryKeyOf ?? defaultCategoryKeyOf)(def.category),
  };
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
    if (needle.length > 0 && !matchesQuery(matchableOf(def, resolve), needle, resolve, includeDescription)) continue;
    out.push(def);
  }
  return out;
}

/**
 * Partition definitions into every category, in `CATEGORY_ORDER` — empty buckets included, because the panel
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
    color: 0, adjust: 0, 'blur-sharpen': 0, distort: 0, perspective: 0, stylize: 0,
    motion: 0, generate: 0, temporal: 0, audio: 0, keying: 0, ai: 0,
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

/* ── transitions: the group beside the effect categories (M2-6) ── */

/**
 * The cut kinds a transition card offers — lib/transitions' own vocabulary, not a table of ours. `fade-in`/`fade-out`
 * are left out because they belong to one clip's edge rather than to a cut, and a bare `move` needs a library preset
 * the catalogue has no way to pick here (the timeline's own menu disables it for the same reason).
 */
export const CUT_TRANSITION_KINDS: readonly TransitionKind[] = [
  'dissolve', 'crossfade', 'dip-black', 'dip-white', ...TRANSFORM_KINDS,
];

/** One transition card: a kind the cut can take, and the cuts of this film that already carry it. */
export interface TransitionEntry {
  /** The card's id: `transition.<kind>`. It is what the local favorites, recents and bins store. */
  id: string;
  /** The model's kind (`lib/transitions`' `TransitionKind`). */
  kind: TransitionKind;
  /** i18n key of the card's name: `transitions.<kind>`, the timeline's own words for it. */
  title: string;
  /** How many transitions of the film (M2-3's model) are this kind. */
  used: number;
  /**
   * The model transitions it stands for, by `key`. References, never copies: a card reads the model, it does not
   * restate a transition's length, cut or clips.
   */
  keys: readonly string[];
}

/** The transitions group as the grid draws it: a bucket beside the nine effect buckets, with its own count. */
export interface TransitionBucket {
  group: TransitionGroup;
  entries: TransitionEntry[];
  count: number;
  empty: boolean;
}

/** The card id of a transition kind (`transition.dissolve`, `transition.wipe-left`). */
export const transitionEntryIdOf = (kind: TransitionKind): string => `transition.${kind}`;

/** Whether a card id names a transition rather than an effect. */
export const isTransitionEntryId = (id: string): boolean =>
  typeof id === 'string' && id.startsWith('transition.');

/**
 * Whether a model transition is of this kind. A move is known by its preset's slug (`wipe-left`), everything else by
 * its type — the same way `lib/timeline/transition-edit` names them.
 */
function transitionIsKind(tr: EditPointTransition, kind: TransitionKind): boolean {
  return tr.move ? tr.move === kind : tr.type === kind;
}

/**
 * The transition cards, built from lib/transitions' vocabulary and annotated with the film's own transitions (M2-3's
 * `transitionsOf` output, passed in — this module never reads the timeline). No transition data is copied: the card
 * keeps the model's `key`s and counts them, and its words are the timeline's `transitions.<kind>`.
 *
 * `kinds` is injectable so a caller (or a test) can offer a narrower set; the order given is the order shown.
 */
export function transitionEntriesOf(
  transitions: readonly EditPointTransition[] = [],
  kinds: readonly TransitionKind[] = CUT_TRANSITION_KINDS,
): TransitionEntry[] {
  return kinds.map((kind) => {
    const keys = transitions.filter((tr) => transitionIsKind(tr, kind)).map((tr) => tr.key);
    return { id: transitionEntryIdOf(kind), kind, title: `transitions.${kind}`, used: keys.length, keys };
  });
}

/** Wrap the entries as the grid's last group (empty buckets included, as the effect ones are). */
export function transitionBucketOf(entries: readonly TransitionEntry[]): TransitionBucket {
  const list = [...entries];
  return { group: TRANSITION_GROUP, entries: list, count: list.length, empty: list.length === 0 };
}

/** What a transition search narrows on: only the words, since a kind applies to any cut. */
export interface SearchTransitionsOptions {
  resolve: SearchTextResolver;
  /** Whether a card's description takes part in matching. Transitions have none today; kept for symmetry. */
  includeDescription?: boolean;
}

/**
 * Search transition cards by query. Same matching as the effects (literal, lower-cased substrings of the words and the
 * id, never a regular expression), same order preservation, same empty-query rule.
 */
export function searchTransitionEntries(
  entries: readonly TransitionEntry[],
  query: string,
  opts: SearchTransitionsOptions,
): TransitionEntry[] {
  const resolve = opts?.resolve;
  const includeDescription = opts?.includeDescription !== false;
  const needle = normalizeQuery(query);
  const out: TransitionEntry[] = [];
  for (const entry of entries) {
    const matchable: Matchable = { id: entry.id, title: entry.title, groupKey: TRANSITION_GROUP };
    if (needle.length > 0 && !matchesQuery(matchable, needle, resolve, includeDescription)) continue;
    out.push(entry);
  }
  return out;
}

/** Everything the grid draws: the nine effect buckets in their fixed order, and the transitions group beside them. */
export interface CatalogGroups {
  buckets: CategoryBucket[];
  transitions: TransitionBucket;
  /** Every card the grid can show, effects and transitions together. */
  total: number;
}

/**
 * Group the catalogue as the panel draws it. `transitions` is M2-3's model (or nothing): it only annotates the cards
 * with how often the film already uses them.
 */
export function groupCatalog(
  defs: readonly EffectDef[],
  transitions: readonly EditPointTransition[] = [],
  kinds: readonly TransitionKind[] = CUT_TRANSITION_KINDS,
): CatalogGroups {
  const buckets = groupByCategory(defs);
  const transitionBucket = transitionBucketOf(transitionEntriesOf(transitions, kinds));
  return { buckets, transitions: transitionBucket, total: defs.length + transitionBucket.count };
}
