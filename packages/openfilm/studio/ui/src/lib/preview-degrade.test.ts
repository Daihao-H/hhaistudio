/**
 * M5-4 — the preview's response to the server's performance budget (lib/preview-prefs): a tight budget draws at half,
 * and a level the person picked themselves is kept from then on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

/* The pref is kept on this machine; in Node there is no localStorage, so one is stood in for it. */
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, String(value)); },
  removeItem: (key: string) => { store.delete(key); },
  clear: () => { store.clear(); },
  key: (index: number) => [...store.keys()][index] ?? null,
  get length() { return store.size; },
} as Storage;

const { readPreviewResolution, setPreviewDegraded, writePreviewResolution } = await import('./preview-prefs.ts');

test('a tight budget draws at half when nothing was chosen by hand', () => {
  setPreviewDegraded(true);
  assert.equal(store.get('openfilm.preview.resolution.v1'), undefined, 'nothing stored yet');
  assert.equal(readPreviewResolution(), 0.5);
});

test('a level picked by the person is kept, and marked as theirs', () => {
  assert.equal(writePreviewResolution(0.25), 0.25);
  assert.equal(store.get('openfilm.preview.resolution.user.v1'), '1', 'the choice is the person\'s from now on');
  assert.equal(readPreviewResolution(), 0.25, 'the budget does not override a choice made by hand');
});

test('the bad news can go away without losing the person\'s level', () => {
  setPreviewDegraded(false);
  assert.equal(readPreviewResolution(), 0.25);
  setPreviewDegraded(true);
  assert.equal(readPreviewResolution(), 0.25, 'still theirs while the budget is tight again');
});
