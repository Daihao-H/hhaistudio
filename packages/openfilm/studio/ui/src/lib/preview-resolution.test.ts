/**
 * The preview's own resolution: the whole picture, half of it or a quarter of it. It is a preview's switch — the
 * viewer draws less of the picture, and an export never reads it (see export-spec.test.ts).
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

const {
  PREVIEW_RESOLUTIONS, previewResolutionOf, readPreviewResolution, writePreviewResolution,
} = await import('./preview-prefs.ts');

test('the levels are the whole picture, half of it and a quarter of it', () => {
  assert.deepEqual([...PREVIEW_RESOLUTIONS], [1, 0.5, 0.25]);
});

test('a level that was never chosen is the whole picture', () => {
  /* a fresh machine: nothing stored, so the viewer draws the film as it is */
  assert.equal(store.get('openfilm.preview.resolution.v1'), undefined);
  assert.equal(readPreviewResolution(), 1);
});

test('a number is brought to the level below it: 0.75 is a half, 0.3 a quarter, more than the whole picture the whole picture', () => {
  assert.equal(previewResolutionOf(1), 1);
  assert.equal(previewResolutionOf(0.5), 0.5);
  assert.equal(previewResolutionOf(0.25), 0.25);
  assert.equal(previewResolutionOf(0.75), 0.5, 'a level between two: the one below it');
  assert.equal(previewResolutionOf(0.3), 0.25);
  assert.equal(previewResolutionOf(2), 1, 'the preview never draws more than the film has');
  assert.equal(previewResolutionOf(0.1), 0.25, 'less than a quarter is a quarter');
  assert.equal(previewResolutionOf(Number.NaN), 1, 'a number that is not one is no level at all: the whole picture');
  assert.equal(previewResolutionOf(Number.POSITIVE_INFINITY), 1);
});

test('the level is kept on this machine and read back', () => {
  assert.equal(writePreviewResolution(0.5), 0.5);
  assert.equal(readPreviewResolution(), 0.5);
  assert.equal(store.get('openfilm.preview.resolution.v1'), '0.5', 'under its own key, so an older Studio\'s settings are not read as one');
  /* a level that is not one of them is stored as the level it settles on */
  assert.equal(writePreviewResolution(0.9), 0.5);
  assert.equal(store.get('openfilm.preview.resolution.v1'), '0.5');
  assert.equal(writePreviewResolution(1), 1);
  assert.equal(readPreviewResolution(), 1);
});
