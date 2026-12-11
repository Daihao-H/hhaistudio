/**
 * M2-6: the catalogue's **transitions** group.
 *
 * The group is not a second transition table: its cards come from lib/transitions' own vocabulary (`TransitionKind`,
 * `TRANSFORM_KINDS`) and are annotated with the film's transitions as M2-3 reads them (`transitionsOf`). So the tests
 * below drive the real model — a dissolve, an automatic audio crossfade and a dip to black — and then assert that a
 * card's `keys` are the model's own keys, that its words are the timeline's own words, and that nothing was copied or
 * written.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { en } from '../../i18n/en.ts';
import { zhCN } from '../../i18n/zh-CN.ts';
import { addableEffectsOf } from './registry.ts';
import {
  CUT_TRANSITION_KINDS, TRANSITION_GROUP, groupCatalog, isTransitionEntryId, searchTransitionEntries,
  transitionBucketOf, transitionEntriesOf, transitionEntryIdOf,
} from './catalog.ts';
import type { TransitionEntry } from './catalog.ts';
import { transitionsOf } from '../timeline/transition-edit.ts';
import { TRANSFORM_KINDS, type ClipFacts, type FactsOf } from '../transitions.ts';
import type { EditClip, EditModel, EditTrack } from '../timeline-edit.ts';

/* ── the words: the timeline's own table, so a card cannot drift from the mark it stands for ── */

/** A dotted path into a words table. */
function at(table: unknown, path: string): string | null {
  let node: unknown = table;
  for (const part of path.split('.')) {
    if (!node || typeof node !== 'object') return null;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : null;
}

/** What `phrasesUnder(key, 'zh-CN')` gives a transition key: the Chinese words and the English ones. */
const RESOLVE = {
  locale: 'zh-CN',
  phrases: (key: string): readonly string[] => {
    const zh = at(zhCN, key);
    const english = at(en, key);
    return [zh, english].filter((one): one is string => typeof one === 'string' && one.length > 0);
  },
};

/* ── a film with one transition of each kind the group knows ── */

type More = { fade?: [number, number]; sound?: boolean; link?: string; src?: string; inMs?: number };
type Spec = [id: string, startS: number, endS: number, more?: More];

/** The edit model of clips in seconds, and what a transition needs to know of each (as M2-3's own test builds it). */
function modelOf(tracks: Spec[][]): { model: EditModel; facts: FactsOf } {
  const cues = new Map<string, ClipFacts>();
  const model: EditTrack[] = tracks.map((list, index) => ({
    index,
    role: list.every(([, , , more]) => more?.sound) ? 'audio' : 'video',
    clips: list.map(([id, startS, endS, more]): EditClip => {
      const fade = more?.fade ?? [0, 0];
      cues.set(id, {
        picture: !more?.sound,
        fade: [Math.round(fade[0] * 1000), Math.round(fade[1] * 1000)],
        src: more?.src ?? id.replace(/-\d+$/, ''),
        ...(more?.fade && fade[0] === 0 && fade[1] === 0 ? { hardOverlap: true } : {}),
      });
      return {
        id,
        startMs: startS * 1000,
        endMs: endS * 1000,
        inMs: more?.inMs ?? 0,
        speed: 1,
        ...(more?.link ? { link: more.link } : {}),
      } as EditClip;
    }),
  }));
  return { model, facts: (id: string) => cues.get(id) };
}

/** A dissolve across two pictures, a dip to black, and an authored audio crossfade: three kinds of three shapes. */
const FILM = (() => {
  const dissolve = modelOf([
    [['b', 3.5, 4, { fade: [0.5, 0], link: 'b' }]],
    [['a', 0, 4, { fade: [0, 0.5] }], ['b-2', 4, 7.5, { link: 'b', src: 'b', inMs: 500 }]],
  ]);
  const dip = modelOf([[['c', 0, 4, { fade: [0, 0.5] }], ['d', 4, 8, { fade: [0.5, 0] }]]]);
  /* two sounds cut against each other by their own fades (a bare overlap is the runtime's crossfade, not a mark) */
  const crossfade = modelOf([
    [['y', 3.6, 8, { sound: true, fade: [0.4, 0] }]],
    [['x', 0, 4, { sound: true, fade: [0, 0.4] }]],
  ]);
  return [
    ...transitionsOf(dissolve.model, dissolve.facts),
    ...transitionsOf(dip.model, dip.facts),
    ...transitionsOf(crossfade.model, crossfade.facts),
  ];
})();

const entries = (transitions = FILM): TransitionEntry[] => transitionEntriesOf(transitions);

const byKind = (list: readonly TransitionEntry[], kind: string): TransitionEntry => {
  const one = list.find((entry) => entry.kind === kind);
  assert.ok(one, `a ${kind} card`);
  return one;
};

/* ── the group's vocabulary ── */

test('the transitions group offers the cut kinds lib/transitions places, and not the edge fades', () => {
  assert.deepEqual([...CUT_TRANSITION_KINDS], ['dissolve', 'crossfade', 'dip-black', 'dip-white', ...TRANSFORM_KINDS]);
  /* a fade in/out belongs to one clip's edge and a bare move needs a library preset: neither is a cut card */
  assert.ok(!CUT_TRANSITION_KINDS.includes('fade-in' as never));
  assert.ok(!CUT_TRANSITION_KINDS.includes('fade-out' as never));
  assert.ok(!CUT_TRANSITION_KINDS.includes('move' as never));
  assert.equal(TRANSITION_GROUP, 'transitions');
  assert.equal(transitionEntryIdOf('dissolve'), 'transition.dissolve');
  assert.equal(isTransitionEntryId('transition.wipe-left'), true);
  assert.equal(isTransitionEntryId('adjust.brightness'), false);
});

test('every card is named by the timeline’s own words and by the model’s id', () => {
  const cards = entries([]);
  assert.equal(cards.length, CUT_TRANSITION_KINDS.length);
  for (const card of cards) {
    assert.equal(card.id, `transition.${card.kind}`);
    assert.equal(card.title, `transitions.${card.kind}`);
    /* the words exist in both languages: a card can never be blank */
    assert.ok(RESOLVE.phrases(card.title).length >= 2, `${card.title} has no words`);
    assert.equal(card.used, 0);
    assert.deepEqual(card.keys, []);
  }
});

/* ── what the film already uses (M2-3's model, read not copied) ── */

test('each card counts the film’s transitions of its kind, by the model’s own keys', () => {
  const cards = entries();
  const dissolve = byKind(cards, 'dissolve');
  const crossfade = byKind(cards, 'crossfade');
  const dip = byKind(cards, 'dip-black');

  assert.equal(dissolve.used, 1);
  assert.equal(crossfade.used, 1);
  assert.equal(dip.used, 1);
  assert.equal(byKind(cards, 'dip-white').used, 0);

  /* the keys are the model's: the very strings `transitionsOf` gave, not a re-derivation */
  assert.deepEqual([...dissolve.keys], FILM.filter((tr) => tr.type === 'dissolve').map((tr) => tr.key));
  assert.deepEqual([...crossfade.keys], FILM.filter((tr) => tr.type === 'crossfade').map((tr) => tr.key));
  assert.ok(dissolve.keys.every((key) => FILM.some((tr) => tr.key === key)));
  /* a transition of a kind no card stands for is simply not counted anywhere (nothing is invented for it) */
  assert.equal(cards.reduce((sum, card) => sum + card.used, 0), FILM.length);
});

test('reading the model copies nothing and writes nothing', () => {
  const before = structuredClone(FILM);
  const cards = entries();
  assert.deepEqual(FILM, before, 'the model is read, never touched');
  /* a card holds keys and a count: no duration, no clips, no easing of its own */
  for (const card of cards) {
    assert.deepEqual(Object.keys(card).sort(), ['id', 'keys', 'kind', 'title', 'used']);
  }
  /* and the annotation follows the model it is given, not a remembered list */
  assert.equal(byKind(entries([]), 'dissolve').used, 0);
  assert.equal(byKind(entries(FILM.slice(0, 1)), 'crossfade').used, 0);
});

/* ── searching and counting ── */

test('a transition card answers to its Chinese word, its English word and its id alike', () => {
  const cards = entries();
  const ids = (list: readonly TransitionEntry[]): string[] => list.map((entry) => entry.id);

  assert.deepEqual(ids(searchTransitionEntries(cards, '交叉溶解', { resolve: RESOLVE })), ['transition.dissolve']);
  assert.deepEqual(ids(searchTransitionEntries(cards, 'cross dissolve', { resolve: RESOLVE })), ['transition.dissolve']);
  assert.deepEqual(ids(searchTransitionEntries(cards, 'transition.dissolve', { resolve: RESOLVE })), ['transition.dissolve']);
  assert.deepEqual(ids(searchTransitionEntries(cards, '  擦除  ', { resolve: RESOLVE })).sort(),
    ['transition.wipe-down', 'transition.wipe-left', 'transition.wipe-right', 'transition.wipe-up']);
  /* the whole list, in the group's own order, for an empty query */
  assert.deepEqual(ids(searchTransitionEntries(cards, '', { resolve: RESOLVE })), ids(cards));
  /* brackets and dots typed in are matched literally and never throw */
  assert.deepEqual(ids(searchTransitionEntries(cards, '(', { resolve: RESOLVE })), []);
  assert.deepEqual(ids(searchTransitionEntries(cards, 'a+b', { resolve: RESOLVE })), []);
  assert.deepEqual(ids(searchTransitionEntries(cards, 'transition.', { resolve: RESOLVE })), ids(cards));
});

test('the bucket counts its cards, empty included, and the grid adds up', () => {
  const bucket = transitionBucketOf(entries());
  assert.equal(bucket.group, TRANSITION_GROUP);
  assert.equal(bucket.count, CUT_TRANSITION_KINDS.length);
  assert.equal(bucket.empty, false);
  assert.equal(bucket.entries.length, bucket.count);

  const none = transitionBucketOf([]);
  assert.equal(none.count, 0);
  assert.equal(none.empty, true);
  assert.deepEqual(none.entries, []);

  const defs = addableEffectsOf('video');
  const grid = groupCatalog(defs, FILM);
  assert.equal(grid.buckets.length, 12, 'every effect category keeps its fixed order beside it');
  assert.equal(grid.transitions.count, CUT_TRANSITION_KINDS.length);
  assert.equal(grid.total, defs.length + grid.transitions.count);
  /* the effect buckets are untouched by the group beside them */
  assert.equal(grid.buckets.reduce((sum, one) => sum + one.count, 0), defs.length);
});

test('a caller may offer a narrower set of kinds, in its own order', () => {
  const only = transitionEntriesOf([], ['dip-white', 'dissolve']);
  assert.deepEqual(only.map((entry) => entry.kind), ['dip-white', 'dissolve']);
  assert.deepEqual(only.map((entry) => entry.id), ['transition.dip-white', 'transition.dissolve']);
  /* and the film's transitions are still counted against that narrower set */
  const cards = transitionEntriesOf(FILM, ['dissolve']);
  assert.equal(cards.length, 1);
  assert.equal(cards[0]!.used, 1);
});
