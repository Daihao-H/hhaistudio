/**
 * M2-6: what a catalogue card carries while it is dragged, and which target takes it.
 *
 * An effect goes on a clip or into its chain; a transition goes on an edit point and nowhere else. The rules live in
 * one place (`dropTargetAccepts`) so the panel, the chain's insertion lines and the timeline cannot drift apart, and
 * the payloads are separate MIME types so a target can tell them apart before it reads anything.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FX_EFFECT_DRAG_TYPE, FX_TRANSITION_DRAG_TYPE, acceptsEffectDrag, acceptsTransitionDrag, clearCatalogDrag,
  clearEffectDrag, clearTransitionDrag, decodeEffectDrag, decodeTransitionDrag, dropRefusalKeyOf, dropTargetAccepts,
  encodeEffectDrag, encodeTransitionDrag, peekCatalogDrag, peekEffectDrag, peekTransitionDrag, readEffectDrag,
  readTransitionDrag, setEffectDragData, setTransitionDragData,
} from './catalog-drag.ts';
import type { CatalogDragPayload, EffectDropTarget } from './catalog-drag.ts';
import { transitionEntryIdOf } from './catalog.ts';

/** A data transfer stand-in: `setData` writes into a map, `types` grows as it does, `getData` reads it back. */
function fakeTransfer(initial: Record<string, string> = {}): {
  store: Map<string, string>;
  data: Pick<DataTransfer, 'setData' | 'getData' | 'types'>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  const types: string[] = Object.keys(initial);
  const data: Pick<DataTransfer, 'setData' | 'getData' | 'types'> = {
    setData: (format: string, value: string) => {
      store.set(format, value);
      if (!types.includes(format)) types.push(format);
    },
    getData: (format: string) => store.get(format) ?? '',
    get types() { return types; },
  };
  return { store, data };
}

const CLIP: EffectDropTarget = { kind: 'clip', loc: 'film.html#t1.c2' };
const SLOT: EffectDropTarget = { kind: 'chain-slot', loc: 'film.html#t1.c2', index: 1 };
const CUT: EffectDropTarget = { kind: 'edit-point', loc: 'film.html#t1.c2', atMs: 4000 };

const EFFECT_CARD: CatalogDragPayload = { card: 'effect', effectId: 'adjust.brightness', source: 'catalog' };
const TRANSITION_CARD: CatalogDragPayload = {
  card: 'transition', transitionId: transitionEntryIdOf('dissolve'), kind: 'dissolve', source: 'catalog',
};

/* ── which target takes which card ── */

test('an effect lands on a clip and in its chain, never on a cut', () => {
  assert.equal(dropTargetAccepts(EFFECT_CARD, CLIP), true);
  assert.equal(dropTargetAccepts(EFFECT_CARD, SLOT), true);
  assert.equal(dropTargetAccepts(EFFECT_CARD, CUT), false);
  assert.equal(dropRefusalKeyOf(EFFECT_CARD, CLIP), null);
  assert.equal(dropRefusalKeyOf(EFFECT_CARD, CUT), 'effects.catalog.drop.editPointOnly');
});

test('a transition lands on an edit point and nowhere else', () => {
  assert.equal(dropTargetAccepts(TRANSITION_CARD, CUT), true);
  assert.equal(dropTargetAccepts(TRANSITION_CARD, CLIP), false);
  assert.equal(dropTargetAccepts(TRANSITION_CARD, SLOT), false);
  assert.equal(dropRefusalKeyOf(TRANSITION_CARD, CUT), null);
  assert.equal(dropRefusalKeyOf(TRANSITION_CARD, CLIP), 'effects.catalog.drop.clipOnly');
  assert.equal(dropRefusalKeyOf(TRANSITION_CARD, SLOT), 'effects.catalog.drop.clipOnly');
});

/* ── the transition payload ── */

test('a transition payload survives encoding and decoding, id and kind agreeing', () => {
  const payload = { transitionId: 'transition.wipe-left', kind: 'wipe-left', source: 'catalog' } as const;
  assert.deepEqual(decodeTransitionDrag(encodeTransitionDrag(payload)), payload);
  /* unknown extra keys are dropped rather than carried along */
  assert.deepEqual(decodeTransitionDrag('{"transitionId":"transition.dip-black","kind":"dip-black","source":"catalog","extra":1}'),
    { transitionId: 'transition.dip-black', kind: 'dip-black', source: 'catalog' });
});

test('anything that is not a transition of ours decodes to null', () => {
  assert.equal(decodeTransitionDrag(undefined), null);
  assert.equal(decodeTransitionDrag(null), null);
  assert.equal(decodeTransitionDrag(''), null);
  assert.equal(decodeTransitionDrag('not json'), null);
  assert.equal(decodeTransitionDrag('{}'), null);
  assert.equal(decodeTransitionDrag('[]'), null);
  /* an effect's payload is not a transition's */
  assert.equal(decodeTransitionDrag('{"effectId":"adjust.brightness","source":"catalog"}'), null);
  /* a source this version does not know, and a kind it cannot place */
  assert.equal(decodeTransitionDrag('{"transitionId":"transition.dissolve","kind":"dissolve","source":"badge"}'), null);
  assert.equal(decodeTransitionDrag('{"transitionId":"transition.custom","kind":"custom","source":"catalog"}'), null);
  assert.equal(decodeTransitionDrag('{"transitionId":"transition.fade-in","kind":"fade-in","source":"catalog"}'), null);
  /* an id and a kind that disagree would place a transition nobody asked for */
  assert.equal(decodeTransitionDrag('{"transitionId":"transition.dissolve","kind":"dip-black","source":"catalog"}'), null);
  assert.equal(decodeTransitionDrag('{"transitionId":"transition.","kind":"dissolve","source":"catalog"}'), null);
});

test('a transition drag start writes our own MIME type, and is readable while the data is hidden', () => {
  clearCatalogDrag();
  const { store, data } = fakeTransfer();
  setTransitionDragData(data, { transitionId: 'transition.dissolve', kind: 'dissolve', source: 'catalog' });

  assert.equal(store.get('text/plain'), 'transition.dissolve');
  assert.deepEqual(decodeTransitionDrag(store.get(FX_TRANSITION_DRAG_TYPE)),
    { transitionId: 'transition.dissolve', kind: 'dissolve', source: 'catalog' });
  assert.equal(acceptsTransitionDrag(data), true);
  /* it is not an effect drag: the chain's insertion lines must not answer it */
  assert.equal(acceptsEffectDrag(data), false);
  assert.deepEqual(readTransitionDrag(data), { transitionId: 'transition.dissolve', kind: 'dissolve', source: 'catalog' });

  /* a target that cannot read the data still learns what is coming from the live payload */
  const empty = fakeTransfer();
  assert.deepEqual(readTransitionDrag(empty.data), { transitionId: 'transition.dissolve', kind: 'dissolve', source: 'catalog' });
  assert.deepEqual(peekCatalogDrag(), {
    card: 'transition', transitionId: 'transition.dissolve', kind: 'dissolve', source: 'catalog',
  });

  clearTransitionDrag();
  assert.equal(peekTransitionDrag(), null);
  assert.equal(peekCatalogDrag(), null);
  assert.equal(readTransitionDrag(empty.data), null);
});

/* ── one drag at a time ── */

test('starting one kind of drag forgets the other, so no target reads a stale payload', () => {
  clearCatalogDrag();
  const { data } = fakeTransfer();
  setEffectDragData(data, { effectId: 'adjust.brightness', source: 'catalog' });
  assert.deepEqual(peekEffectDrag(), { effectId: 'adjust.brightness', source: 'catalog' });
  assert.deepEqual(peekCatalogDrag(), { card: 'effect', effectId: 'adjust.brightness', source: 'catalog' });

  const second = fakeTransfer();
  setTransitionDragData(second.data, { transitionId: 'transition.dissolve', kind: 'dissolve', source: 'catalog' });
  assert.equal(peekEffectDrag(), null, 'the effect payload is gone');
  assert.deepEqual(peekCatalogDrag(), {
    card: 'transition', transitionId: 'transition.dissolve', kind: 'dissolve', source: 'catalog',
  });

  const third = fakeTransfer();
  setEffectDragData(third.data, { effectId: 'blur.gaussian', source: 'catalog' });
  assert.equal(peekTransitionDrag(), null, 'and the transition payload is gone');

  clearCatalogDrag();
  assert.equal(peekEffectDrag(), null);
  assert.equal(peekTransitionDrag(), null);
  /* clearing one alone leaves the other alone: a card's `dragend` may be the wrong clear */
  setTransitionDragData(fakeTransfer().data, { transitionId: 'transition.dip-white', kind: 'dip-white', source: 'catalog' });
  clearEffectDrag();
  assert.deepEqual(peekTransitionDrag(), { transitionId: 'transition.dip-white', kind: 'dip-white', source: 'catalog' });
  clearCatalogDrag();
});

test('a broken transition card starts no drag, and neither MIME type is confused for the other', () => {
  clearCatalogDrag();
  const { store, data } = fakeTransfer();
  /* id and kind disagree: nothing is written, nothing is remembered */
  setTransitionDragData(data, { transitionId: 'transition.dissolve', kind: 'dip-black', source: 'catalog' });
  assert.equal(store.size, 0);
  assert.equal(peekTransitionDrag(), null);
  assert.equal(acceptsTransitionDrag(data), false);

  /* an effect's own drag is never read as a transition, and the other way round */
  const effect = fakeTransfer();
  setEffectDragData(effect.data, { effectId: 'adjust.brightness', source: 'catalog' });
  assert.equal(acceptsTransitionDrag(effect.data), false);
  assert.equal(readTransitionDrag(effect.data), null);
  assert.deepEqual(readEffectDrag(effect.data), { effectId: 'adjust.brightness', source: 'catalog' });

  const transition = fakeTransfer();
  setTransitionDragData(transition.data, { transitionId: 'transition.dissolve', kind: 'dissolve', source: 'catalog' });
  assert.equal(acceptsEffectDrag(transition.data), false);
  assert.equal(readEffectDrag(transition.data), null);

  assert.equal(acceptsTransitionDrag(null), false);
  assert.equal(acceptsTransitionDrag(undefined), false);
  /* a project file dragged from the media pane is neither */
  const resource = fakeTransfer({ 'application/x-openfilm-resource': '{}' });
  assert.equal(acceptsTransitionDrag(resource.data), false);
  assert.equal(acceptsEffectDrag(resource.data), false);
  clearCatalogDrag();
});

test('the two MIME types are our own and different', () => {
  assert.equal(FX_EFFECT_DRAG_TYPE, 'application/x-hhaistudio-effect');
  assert.equal(FX_TRANSITION_DRAG_TYPE, 'application/x-hhaistudio-transition');
  assert.notEqual(FX_EFFECT_DRAG_TYPE, FX_TRANSITION_DRAG_TYPE);
  /* the effect payload still decodes exactly as it did before M2-6 */
  assert.deepEqual(decodeEffectDrag(encodeEffectDrag({ effectId: 'adjust.brightness', source: 'catalog' })),
    { effectId: 'adjust.brightness', source: 'catalog' });
});
