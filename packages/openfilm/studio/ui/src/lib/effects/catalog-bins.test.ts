/**
 * M2-6: the custom bins.
 *
 * A bin is a local shelf of **references** — an effect's id or a transition card's id — so the tests care about three
 * things: the cards on it (in order, once each), that nothing instance-shaped is ever stored, and that the list
 * survives a reload (it is read back from `localStorage`) while a value this version cannot read is dropped instead of
 * guessed at.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addToCatalogBin, binHasRef, catalogBinOf, catalogBins, createCatalogBin, deleteCatalogBin, effectRef,
  favoriteEffectIds, recentEffectIds, recordRecentEffect, refKindOfId, refOfId, removeFromCatalogBin,
  renameCatalogBin, sameRef, toggleCatalogBinRef, toggleFavoriteEffect, transitionRef,
} from './catalog-prefs.ts';

/** A `localStorage` stand-in, as the favourites' own test builds one. */
function withStorage(run: (store: Map<string, string>) => void): void {
  const store = new Map<string, string>();
  const previous = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Storage }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size; },
  } as Storage;
  try {
    run(store);
  } finally {
    (globalThis as { localStorage?: Storage }).localStorage = previous;
  }
}

/** Start a test with no bins, whatever an earlier test in this file left in the module's memory. */
function clearBins(): void {
  for (const bin of catalogBins()) deleteCatalogBin(bin.id);
  assert.deepEqual(catalogBins(), []);
}

const BINS_KEY = 'openfilm.effects.bins.v1';

test('a bin is made, named and forgotten, and forgetting it deletes no card', () => {
  withStorage(() => {
    clearBins();
    assert.deepEqual(createCatalogBin('Looks').map((bin) => bin.name), ['Looks']);
    const [first] = catalogBins();
    assert.ok(first);
    assert.equal(first.id, 'bin-1');
    assert.deepEqual(first.refs, []);

    addToCatalogBin('bin-1', effectRef('adjust.brightness'));
    assert.deepEqual(catalogBinOf('bin-1')?.refs, [{ kind: 'effect', id: 'adjust.brightness' }]);
    /* a second bin, and the first one keeps what it held */
    createCatalogBin('Transitions');
    assert.deepEqual(catalogBins().map((bin) => [bin.id, bin.name]), [['bin-1', 'Looks'], ['bin-2', 'Transitions']]);
    assert.equal(catalogBinOf('bin-1')?.refs.length, 1);

    renameCatalogBin('bin-2', 'Moves');
    assert.equal(catalogBinOf('bin-2')?.name, 'Moves');

    /* a bin holds references: forgetting it removes the shelf, never an effect */
    deleteCatalogBin('bin-2');
    assert.deepEqual(catalogBins().map((bin) => bin.id), ['bin-1']);
    assert.deepEqual(catalogBinOf('bin-1')?.refs, [{ kind: 'effect', id: 'adjust.brightness' }]);
  });
});

test('a bin holds each card once, in the order they were put there, and takes them off again', () => {
  withStorage(() => {
    clearBins();
    createCatalogBin('Shelf');
    addToCatalogBin('bin-1', effectRef('adjust.brightness'));
    addToCatalogBin('bin-1', transitionRef('transition.dissolve'));
    addToCatalogBin('bin-1', effectRef('blur.gaussian'));
    /* the same card twice is the same card: a shelf is not a stack */
    addToCatalogBin('bin-1', effectRef('adjust.brightness'));
    assert.deepEqual(catalogBinOf('bin-1')?.refs.map((ref) => ref.id),
      ['adjust.brightness', 'transition.dissolve', 'blur.gaussian']);

    /* an effect and a transition with the same tail are different cards */
    addToCatalogBin('bin-1', transitionRef('transition.adjust.brightness'));
    assert.equal(catalogBinOf('bin-1')?.refs.length, 4);
    assert.equal(binHasRef(catalogBinOf('bin-1')!, transitionRef('transition.adjust.brightness')), true);

    removeFromCatalogBin('bin-1', effectRef('adjust.brightness'));
    assert.deepEqual(catalogBinOf('bin-1')?.refs.map((ref) => ref.id),
      ['transition.dissolve', 'blur.gaussian', 'transition.adjust.brightness']);

    /* the button's own rule: on the bin, or off it */
    toggleCatalogBinRef('bin-1', effectRef('adjust.brightness'));
    assert.equal(binHasRef(catalogBinOf('bin-1')!, effectRef('adjust.brightness')), true);
    toggleCatalogBinRef('bin-1', effectRef('adjust.brightness'));
    assert.equal(binHasRef(catalogBinOf('bin-1')!, effectRef('adjust.brightness')), false);

    /* an unknown bin, or a reference this version cannot read, changes nothing */
    assert.deepEqual(addToCatalogBin('bin-404', effectRef('adjust.hue')), catalogBins());
    assert.deepEqual(addToCatalogBin('bin-1', { kind: 'bad' as never, id: 'x' }), catalogBins());
    assert.deepEqual(addToCatalogBin('bin-1', { kind: 'effect', id: '   ' }), catalogBins());
    assert.equal(catalogBinOf('bin-1')?.refs.length, 3);
  });
});

test('a bin stores ids, never an instance: adding the same effect twice makes one card and no instance id', () => {
  withStorage(() => {
    clearBins();
    createCatalogBin('Shelf');
    addToCatalogBin('bin-1', effectRef('adjust.brightness'));
    addToCatalogBin('bin-1', effectRef('adjust.brightness'));
    const refs = catalogBinOf('bin-1')?.refs ?? [];
    assert.equal(refs.length, 1);
    /* the stored id is the definition's dotted path — not `adjust.brightness#3`, not a chain instance id */
    assert.deepEqual(refs, [{ kind: 'effect', id: 'adjust.brightness' }]);
    assert.ok(!refs.some((ref) => /#|\//.test(ref.id)), 'no instance-shaped id reaches a bin');
    /* a transition card's id is the card's too, not a key of one transition on the film */
    addToCatalogBin('bin-1', transitionRef('transition.dissolve'));
    assert.deepEqual(catalogBinOf('bin-1')?.refs[1], { kind: 'transition', id: 'transition.dissolve' });
  });
});

test('the bins survive a reload and a malformed value is dropped rather than guessed at', () => {
  withStorage((store) => {
    clearBins();
    createCatalogBin('Shelf');
    addToCatalogBin('bin-1', effectRef('adjust.brightness'));
    addToCatalogBin('bin-1', transitionRef('transition.wipe-left'));
    /* what a reload sees: the same list, read back from the stored text */
    assert.deepEqual(JSON.parse(store.get(BINS_KEY) ?? '[]'), [
      { id: 'bin-1', name: 'Shelf', refs: [{ kind: 'effect', id: 'adjust.brightness' }, { kind: 'transition', id: 'transition.wipe-left' }] },
    ]);
    assert.deepEqual(catalogBins(), [{ id: 'bin-1', name: 'Shelf', refs: [{ kind: 'effect', id: 'adjust.brightness' }, { kind: 'transition', id: 'transition.wipe-left' }] }]);

    /* a value from another version: the bad entries are dropped, the good bin stays */
    store.set(BINS_KEY, JSON.stringify([
      { id: 'bin-9', name: 'Old', refs: [{ kind: 'effect', id: 'adjust.hue' }, { kind: 'nope', id: 'x' }, { id: 'y' }, null, 'z'] },
      { id: '', name: 'nameless', refs: [] },
      { name: 'no id', refs: [] },
      'not a bin',
      { id: 'bin-9', name: 'duplicate', refs: [] },
    ]));
    assert.deepEqual(catalogBins(), [{ id: 'bin-9', name: 'Old', refs: [{ kind: 'effect', id: 'adjust.hue' }] }]);

    /* text that is not JSON at all: no bins, and the next write works */
    store.set(BINS_KEY, '{');
    assert.deepEqual(catalogBins(), []);
    createCatalogBin('Fresh');
    assert.deepEqual(catalogBins().map((bin) => bin.name), ['Fresh']);
  });
});

test('a bare id is read as the card it names, and favorites and recents still hold ids', () => {
  assert.equal(refKindOfId('transition.dissolve'), 'transition');
  assert.equal(refKindOfId('adjust.brightness'), 'effect');
  assert.deepEqual(refOfId('transition.wipe-left'), { kind: 'transition', id: 'transition.wipe-left' });
  assert.equal(sameRef(effectRef('a'), effectRef('a')), true);
  assert.equal(sameRef(effectRef('a'), transitionRef('a')), false);

  withStorage(() => {
    /* the favorites list is still a list of ids, and a transition card's id goes in it as any other does */
    toggleFavoriteEffect('transition.dissolve');
    assert.deepEqual(favoriteEffectIds(), ['transition.dissolve']);
    recordRecentEffect('transition.wipe-left');
    assert.deepEqual(recentEffectIds(), ['transition.wipe-left']);
  });
});
