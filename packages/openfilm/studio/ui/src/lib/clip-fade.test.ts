import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authoredFadeMsOf, defaultFadeEdits, fadeEdits, fadeMsOf, secs } from './clip-fade.ts';

const clip = (id: string, startMs: number, endMs: number, fade = [0, 0] as [number, number]) => ({ id, startMs, endMs, fade });

test('authored fade reading keeps an explicit zero fade distinct from no fade', () => {
  assert.equal(authoredFadeMsOf({ src: 'a.mp4' }), null);
  assert.deepEqual(authoredFadeMsOf({ overrides: [{ fade: [0, 0] }] }), [0, 0]);
  assert.deepEqual(fadeMsOf({ overrides: [{ fade: [0, 0] }] }), [0, 0]);
});

test('a selection fades together without sharing an edge: each clip fits the fade to its own length', () => {
  /* three clips of the selection, none aligned: each gets the fade as long as it can hold */
  const edits = fadeEdits('in', 1000, clip('a', 0, 8000), [clip('b', 20000, 21000), clip('c', 5000, 20000)], Number.POSITIVE_INFINITY);
  assert.deepEqual(edits, [
    { clip: 'a', prop: 'fade', value: [1, 0] },
    { clip: 'b', prop: 'fade', value: [1, 0] },
    { clip: 'c', prop: 'fade', value: [1, 0] },
  ]);
  /* the short clip keeps the other fade's room: 1 s asked, 350 ms left */
  const short = fadeEdits('in', 1000, clip('s', 0, 600, [0, 250]));
  assert.deepEqual(short, [{ clip: 's', prop: 'fade', value: [secs(350), 0.25] }]);
  /* locked clips take none */
  assert.deepEqual(fadeEdits('out', 500, { ...clip('l', 0, 4000), locked: true }), []);
});

test('⇧⌘D: half a second at both ends, halved on a clip too short to hold it', () => {
  const edits = defaultFadeEdits([clip('a', 0, 8000), clip('b', 0, 600), clip('c', 0, 5000, [500, 500])], 500);
  assert.deepEqual(edits, [
    { clip: 'a', prop: 'fade', value: [0.5, 0.5] },
    { clip: 'b', prop: 'fade', value: [0.3, 0.3] },
  ], 'c already has them: nothing to write');
  /* nothing on a locked track */
  assert.deepEqual(defaultFadeEdits([{ ...clip('d', 0, 8000), locked: true }], 500), []);
});

test('dragging a fade to zero clears it with null, not the hard-overlap marker', () => {
  assert.deepEqual(fadeEdits('out', 0, clip('a', 0, 4000, [0, 500])), [{ clip: 'a', prop: 'fade', value: null }]);
  assert.deepEqual(defaultFadeEdits([clip('a', 0, 4000, [500, 500])], 0), [{ clip: 'a', prop: 'fade', value: null }]);
});
