import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fadeDotX, fadeFromPointer, authoredFadeMsOf, defaultFadeEdits, fadeEdits, fadeMsOf, manualAfter, secs } from './clip-fade.ts';
import { fadeGain } from '../../../../src/film-doc.mjs';

const clip = (id: string, startMs: number, endMs: number, fade = [0, 0] as [number, number]) => ({ id, startMs, endMs, fade });

/* the one sampler, asked in seconds (film-doc's fadeGain) */
const gainAt = (localMs: number, lengthMs: number, fade: readonly [number, number] | null): number =>
  fadeGain(localMs / 1000, lengthMs / 1000, fade ? [fade[0] / 1000, fade[1] / 1000] : null);

test('the fade gain is film-doc\'s one sampler: two straight ramps, clamped', () => {
  /* 4 s long, 1 s in and 2 s out */
  assert.equal(gainAt(0, 4000, [1000, 2000]), 0);
  assert.equal(gainAt(500, 4000, [1000, 2000]), 0.5, 'half way into the fade in');
  assert.equal(gainAt(1000, 4000, [1000, 2000]), 1);
  assert.equal(gainAt(2000, 4000, [1000, 2000]), 1);
  assert.equal(gainAt(3000, 4000, [1000, 2000]), 0.5, 'half way into the fade out');
  assert.equal(gainAt(4000, 4000, [1000, 2000]), 0);
  /* outside the clip, clamped */
  assert.equal(gainAt(-100, 4000, [1000, 2000]), 0);
  assert.equal(gainAt(9000, 4000, [1000, 2000]), 0);
  /* no fade, and a clip of no length (a division the curve must not make) */
  assert.equal(gainAt(1500, 4000, null), 1);
  assert.equal(gainAt(1500, 4000, [0, 0]), 1);
  assert.equal(gainAt(0, 0, [500, 500]), 1);
  /* fades longer together than the clip are shortened alike to fit (fittedFade): 2 s of fades on a 2 s clip become
     1 s in and 1 s out, so the middle is full — the rule the player, the mix and the export all share */
  assert.equal(gainAt(1000, 2000, [1500, 1500]), 1);
  assert.equal(gainAt(500, 2000, [1500, 1500]), 0.5, 'the fitted fade in, half way');
  assert.equal(gainAt(1500, 2000, [1500, 1500]), 0.5, 'the fitted fade out, half way');
});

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
    { clip: 'a', prop: 'fadeManual', value: [true, false] },
    { clip: 'b', prop: 'fade', value: [1, 0] },
    { clip: 'b', prop: 'fadeManual', value: [true, false] },
    { clip: 'c', prop: 'fade', value: [1, 0] },
    { clip: 'c', prop: 'fadeManual', value: [true, false] },
  ]);
  /* the short clip keeps the other fade's room: 1 s asked, 350 ms left; her other fade makes that side hers too */
  const short = fadeEdits('in', 1000, clip('s', 0, 600, [0, 250]));
  assert.deepEqual(short, [
    { clip: 's', prop: 'fade', value: [secs(350), 0.25] },
    { clip: 's', prop: 'fadeManual', value: [true, true] },
  ]);
  /* locked clips take none */
  assert.deepEqual(fadeEdits('out', 500, { ...clip('l', 0, 4000), locked: true }), []);
});

test('⇧⌘D: half a second at both ends, halved on a clip too short to hold it', () => {
  const edits = defaultFadeEdits([clip('a', 0, 8000), clip('b', 0, 600), clip('c', 0, 5000, [500, 500])], 500);
  assert.deepEqual(edits, [
    { clip: 'a', prop: 'fade', value: [0.5, 0.5] },
    { clip: 'a', prop: 'fadeManual', value: [true, true] },
    { clip: 'b', prop: 'fade', value: [0.3, 0.3] },
    { clip: 'b', prop: 'fadeManual', value: [true, true] },
  ], 'c already has them: nothing to write');
  /* nothing on a locked track */
  assert.deepEqual(defaultFadeEdits([{ ...clip('d', 0, 8000), locked: true }], 500), []);
});

test('the inspector reads the same manualAfter as the handles: a fade typed to zero is authored on that side', () => {
  const clip = { id: 'a', startMs: 0, endMs: 4000, fade: [0, 500] as [number, number] };
  assert.deepEqual(manualAfter(clip, 'out', [0, 0]), [false, true]);
  assert.deepEqual(manualAfter(clip, 'in', [0, 0]), [true, false]);
  /* an existing manual on the other side is kept, not guessed from the fade again */
  assert.deepEqual(manualAfter({ ...clip, manual: [true, false] }, 'out', [0, 0]), [true, true]);
});

test('dragging a fade to zero writes [0, 0] and the manual, not a deleted fade', () => {
  assert.deepEqual(fadeEdits('out', 0, clip('a', 0, 4000, [0, 500])), [
    { clip: 'a', prop: 'fade', value: [0, 0] },
    { clip: 'a', prop: 'fadeManual', value: [false, true] },
  ]);
  assert.deepEqual(defaultFadeEdits([clip('a', 0, 4000, [500, 500])], 0), [
    { clip: 'a', prop: 'fade', value: [0, 0] },
    { clip: 'a', prop: 'fadeManual', value: [true, true] },
  ]);
});

test('manual fades stop at ten seconds or the opposite edge, preserving older values',()=>{
  const long=clip('a',1000,31000,[0,9000]);
  assert.equal(fadeFromPointer('in',25000,long,9000,1000/30),10000);
  assert.equal(fadeFromPointer('out',1000,long,0,40),10000);
  assert.deepEqual(fadeEdits('in',23000,long)[0].value,[10,9]);
  assert.equal(fadeFromPointer('in',6000,clip('b',0,3000),1800,40),1200);
  assert.equal(fadeFromPointer('in',6000,clip('b',0,3000),3500,40),0);
  assert.equal(fadeFromPointer('in',500,long,9000,40),0);
  for(const pair of [[0,3000],[3000,0],[1500,1500]] as const){
    const left=fadeDotX('in',pair,60,0.02,4);
    const right=fadeDotX('out',pair,60,0.02,4);
    assert.ok(left>=4 && right<=56 && right-left>=14);
  }
});
