/**
 * M2-6: how the transitions group, the bins and the transition drop are wired, and that all five languages can say
 * them.
 *
 * The pure rules live in `lib/effects/catalog*.test.ts`; what is left is the wiring, which no pure function can express
 * — a card that exists but is never rendered, a bin chip that writes nowhere, a drop that reaches no handler. Those are
 * read as **text**, the way `catalog.test.ts` already guards the catalogue's two doors: whoever changes the wiring
 * should change these lines with it, rather than delete them.
 *
 * The words are checked against every language the app ships, not just the two the search drives: a new key that only
 * English knows would leave four languages saying nothing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../i18n/en.ts';
import { zhCN } from '../i18n/zh-CN.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { es } from '../i18n/es.ts';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

const PANEL = read('./effects/EffectCatalogPanel.tsx');
const CARD = read('./effects/CatalogTransitionCard.tsx');
const CHAIN = read('./effects/EffectChainPanel.tsx');
const INSPECTOR = read('./FilmInspector.tsx');
const PROJECT = read('./ProjectView.tsx');
const TIMELINE = read('./Timeline.tsx');

/* ── the transitions group in the catalogue ── */

test('the catalogue draws the transitions group beside the effect categories, from the model', () => {
  /* the group is a tab of its own, with its own count, next to the nine effect categories */
  assert.match(PANEL, /data-fx-category=\{TRANSITION_GROUP\}/, 'the transitions tab is its own control');
  assert.match(PANEL, /t\('effects\.catalog\.transition\.tab'\)/, 'and says what it is');
  assert.match(PANEL, /\{t\('effects\.catalog\.transition\.tab'\)\} \(\{collectionTransitions\.length\}\)/,
    'the tab counts the transition cards in the collection');
  assert.match(PANEL, /data-fx-cat-group=\{TRANSITION_GROUP\}/, 'the grid draws them as a group');
  /* the cards are built from lib/transitions' kinds, annotated with the film's own transitions */
  assert.match(PANEL, /transitionEntriesOf\(transitions \?\? \[\]\)/, 'the cards come from the M2-3 model');
  assert.match(PANEL, /<CatalogTransitionCard key=\{entry\.id\} entry=\{entry\}/, 'and are drawn by their own card');
  /* the search reaches them too */
  assert.match(PANEL, /searchTransitionEntries\(collectionTransitions, ui\.query, \{ resolve \}\)/,
    'the search box narrows the transition cards as it narrows the effects');
  /* a transition is never added to a chain: only the drag source is wired */
  assert.doesNotMatch(PANEL, /actions\.addEffect\([^)]*entry\./, 'a transition card adds no effect');
  assert.match(CARD, /setTransitionDragData\(event\.dataTransfer, \{ transitionId: entry\.id, kind: entry\.kind, source: 'catalog' \}\)/,
    'a transition card carries the transition payload');
  assert.match(CARD, /onDragEnd=\{clearCatalogDrag\}/, 'and forgets it when the drag ends');
  assert.match(CARD, /data-fx-transition-card=\{entry\.kind\}/, 'the kind is on the tile, for the UI checks');
  /* a card with no press action stays out of the Tab order: the arrow-key walk still reaches it */
  assert.match(CARD, /tabIndex=\{-1\}/, 'a drag-only tile is not a keyboard trap');
});

/* ── the custom bins ── */

test('the panel has bins: make one, pick it, delete it, and put a card on it', () => {
  assert.match(PANEL, /data-fx-bins=""/, 'the bin row exists');
  assert.match(PANEL, /data-fx-bin-add=""/, 'and makes a bin');
  assert.match(PANEL, /createCatalogBin\(t\('effects\.catalog\.bin\.defaultName'\)\.replace\('\{n\}', String\(bins\.length \+ 1\)\)\)/,
    'a new bin is named in the language shown');
  assert.match(PANEL, /data-fx-bin=\{bin\.id\}/, 'each bin is a chip that filters the grid');
  assert.match(PANEL, /data-fx-bin-delete=\{bin\.id\}/, 'and can be deleted');
  assert.match(PANEL, /setBins\(deleteCatalogBin\(bin\.id\)\)/, 'the deletion goes through the prefs module');
  /* the card's own button: on the open bin or off it, and only while a bin is open */
  assert.match(PANEL, /const binToggleOf = React\.useCallback\(\(id: string\): BinToggle => \{/);
  assert.match(PANEL, /if \(!openBinId\) return \{\};/, 'no bin open, no bin button');
  assert.match(PANEL, /setBins\(inBin \? removeFromCatalogBin\(openBinId, ref\) : addToCatalogBin\(openBinId, ref\)\)/,
    'the button adds the card or takes it off');
  assert.match(PANEL, /\.\.\.binToggleOf\(def\.id\)/, 'the effect cards get the button');
  assert.match(PANEL, /\.\.\.binToggleOf\(entry\.id\)/, 'and so do the transition cards');
  /* a bin is a shelf of references: the panel never stores an instance */
  assert.match(PANEL, /refOfId\(id\)/, 'a card is stored by the id it names');
  assert.doesNotMatch(PANEL, /newInstanceId/, 'the catalogue mints no instance when it files a card');
  assert.match(PANEL, /t\(openBinId \? 'effects\.catalog\.empty\.bin'/, 'an empty bin says how to fill it');
});

/* ── the transition drop: from the card to the cut ── */

test('a transition card is dropped on an edit point, through the timeline’s own transition write', () => {
  /* the timeline takes the drag, finds the cut under the pointer, and asks for the transition M2-3 plans */
  assert.match(TIMELINE, /acceptsTransitionDrag\(e\.dataTransfer\)/, 'the timeline answers transition drags');
  assert.match(TIMELINE, /cutNear\(modelRef\.current, row\.docIndex, dropMsAtClientX\(e\.clientX\), 24 \/ pxPerMs\)/,
    'the cut is the one nearest the pointer, on the row under it');
  assert.match(TIMELINE, /onTransition\?\.\(\{ kind: 'add', type: payload\.kind, cut \}\)/,
    'the drop is the cut menu’s own write, not a second path');
  assert.match(TIMELINE, /readTransitionDrag\(e\.dataTransfer\)/, 'the drop reads the transition payload');
  assert.match(TIMELINE, /clearTransitionDrag\(\)/, 'and forgets it afterwards');
  assert.match(TIMELINE, /data-transition-drop-note=""/, 'the clip says where the transition would land');
  assert.match(TIMELINE, /if \(!transitionDragOver\(e, block\)\) effectDragOver\(e, block\)/,
    'an effect drag still lands on the clip: the two handlers do not shadow each other');
  assert.match(TIMELINE, /if \(!transitionDropOn\(e, block\)\) effectDropOn\(e, block\)/);
  /* a placed transition counts as used, so its card leads the Recent list */
  assert.match(PROJECT, /recordRecentEffect\(transitionEntryIdOf\(ask\.type\)\)/, 'placing a transition records it');
});

/* ── the model reaches the panel, read only ── */

test('the film’s transitions reach the catalogue and nothing else is asked of them', () => {
  assert.match(PROJECT, /transitions=\{filmTransitions\}/, 'ProjectView hands the catalogue what it already computed');
  assert.match(INSPECTOR, /transitions=\{transitions\}/, 'the inspector passes them on');
  assert.match(INSPECTOR, /\.\.\.\(transitions \? \{ transitions \} : \{\}\)/, 'down to the clip panel');
  assert.match(CHAIN, /transitions=\{transitions\}/, 'and into the catalogue');
  /* read only: the inspector writes transitions from the timeline, not from this prop */
  assert.doesNotMatch(INSPECTOR, /onTransition=\{transitions\}/);
});

/* ── the words, in all five languages ── */

/** Every leaf of a words table as `path → text`. */
function flatten(value: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value === 'string') {
    out.set(prefix, value);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      for (const [path, text] of flatten(child, prefix ? `${prefix}.${key}` : key)) out.set(path, text);
    }
  }
  return out;
}

const placeholders = (text: string): string[] => [...text.matchAll(/\{\w+\}/g)].map((match) => match[0]).sort();

/** The keys M2-6 added: the transitions group, its drop lines and the bins. */
const ADDED = [
  'transition.tab', 'transition.group', 'transition.hint', 'transition.used',
  'drop.cut', 'drop.clipOnly', 'drop.editPointOnly',
  'bin.label', 'bin.create', 'bin.delete', 'bin.untitled', 'bin.defaultName', 'bin.addCard', 'bin.removeCard',
  'empty.bin', 'empty.searchTransition',
];

test('every language the app ships can say the transitions group, its drop lines and the bins', () => {
  const english = flatten(en.effects.catalog);
  const languages: readonly (readonly [string, unknown])[] = [
    ['zh-CN', zhCN], ['ja', ja], ['ko', ko], ['es', es],
  ];
  for (const path of ADDED) {
    const text = english.get(path) ?? '';
    assert.ok(text.trim().length > 0, `effects.catalog.${path} is missing in English`);
    for (const [name, table] of languages) {
      const words = flatten((table as { effects?: { catalog?: unknown } }).effects?.catalog);
      const translated = words.get(path) ?? '';
      assert.ok(translated.trim().length > 0, `effects.catalog.${path} is blank in ${name}`);
      assert.deepEqual(placeholders(translated), placeholders(text),
        `effects.catalog.${path} placeholders differ in ${name}`);
    }
  }
});
