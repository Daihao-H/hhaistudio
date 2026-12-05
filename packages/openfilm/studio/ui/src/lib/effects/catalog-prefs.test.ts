import { test } from 'node:test';
import assert from 'node:assert/strict';
import { favoriteEffectIds, recentEffectIds, recordRecentEffect, toggleFavoriteEffect } from './catalog-prefs.ts';

test('favorites toggle locally and recent effects are unique, newest first and bounded', () => {
  const store = new Map<string, string>();
  const previous = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Storage }).localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => { store.set(key, value); },
    removeItem: (key) => { store.delete(key); },
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() { return store.size; },
  } as Storage;
  try {
    assert.deepEqual(favoriteEffectIds(), []);
    assert.deepEqual(toggleFavoriteEffect('adjust.brightness'), ['adjust.brightness']);
    assert.deepEqual(toggleFavoriteEffect('blur.gaussian'), ['blur.gaussian', 'adjust.brightness']);
    assert.deepEqual(toggleFavoriteEffect('adjust.brightness'), ['blur.gaussian']);

    assert.deepEqual(recordRecentEffect('adjust.brightness'), ['adjust.brightness']);
    assert.deepEqual(recordRecentEffect('blur.gaussian'), ['blur.gaussian', 'adjust.brightness']);
    assert.deepEqual(recordRecentEffect('adjust.brightness'), ['adjust.brightness', 'blur.gaussian']);
    for (let i = 0; i < 60; i += 1) recordRecentEffect(`effect.${i}`);
    assert.equal(recentEffectIds().length, 50);
    assert.equal(recentEffectIds()[0], 'effect.59');
  } finally {
    (globalThis as { localStorage?: Storage }).localStorage = previous;
  }
});
