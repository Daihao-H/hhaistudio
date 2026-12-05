import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crossfadeFactsOf, crossfadeOverlapOf, type CrossfadeSpan } from './crossfade-place.ts';
import type { FadeMs } from './clip-fade.ts';
import type { FilmTransition } from './transitions.ts';

const before: CrossfadeSpan[] = [{ id: 'a', startMs: 0, endMs: 4000 }];

test('a bare overlap long enough to fade returns the overlap the runtime will apply', () => {
  /* the new clip is the rear half: 3500..6500 over a..4000 gives a 500 ms automatic crossfade */
  assert.equal(crossfadeOverlapOf(before, 3500, 6500), 500);
  assert.equal(crossfadeOverlapOf(before, 3800, 6800), 200, 'the 200 ms floor is inclusive');
  /* touching, and overlaps under the 200 ms floor, are still "time taken" for the landing rules */
  assert.equal(crossfadeOverlapOf(before, 4000, 7000), null);
  assert.equal(crossfadeOverlapOf(before, 3950, 6950), null);
  assert.equal(crossfadeOverlapOf(before, 3801, 6801), null, '199 ms is below the floor');
});

test('a clip contained in the one before it has no automatic crossfade', () => {
  assert.equal(crossfadeOverlapOf(before, 1000, 2000), null);
});

test('only the rear half of a cut is a crossfade landing', () => {
  const after: CrossfadeSpan[] = [{ id: 'b', startMs: 4000, endMs: 8000 }];
  assert.equal(crossfadeOverlapOf(after, 3500, 6500), null, 'over the next clip\'s head is the front half, not the rear one');
});

test('authored fades and cut moves block the overlap, on either side', () => {
  const fadeOf = (id: string) => id === 'a' ? { fade: [300, 0] as FadeMs } : undefined;
  assert.equal(crossfadeOverlapOf(before, 3500, 6500, fadeOf), null, 'the outgoing clip has its own fade');
  assert.equal(crossfadeOverlapOf(before, 3500, 6500, undefined, { motion: true }), null, 'the incoming clip has a cut move');
  assert.equal(crossfadeOverlapOf(before, 3500, 6500, fadeOf, { motion: true }), null);
});

test('an explicit zero fade blocks the overlap as a hard-overlap marker', () => {
  const hard = (id: string) => id === 'a' ? { fade: [0, 0] as FadeMs } : undefined;
  assert.equal(crossfadeOverlapOf(before, 3500, 6500, hard), null, 'the outgoing clip marks a hard overlap');
  assert.equal(crossfadeOverlapOf(before, 3500, 6500, undefined, { fade: [0, 0] }), null, 'the incoming clip marks a hard overlap');
});

test('the facts a drop reads come from authored fades and move transitions', () => {
  const fades = new Map<string, FadeMs>([['a', [300, 0]], ['c', [0, 200]]]);
  const move = {
    key: 'a|b', kind: 'move', a: 'a', b: 'b', rest: 'c', on: 'b',
    startMs: 3500, endMs: 4000, cutMs: 4000, move: 'push-left',
  } as FilmTransition;
  const facts = crossfadeFactsOf(fades, [move]);
  assert.deepEqual(facts('a'), { fade: [300, 0], motion: true });
  assert.deepEqual(facts('b'), { motion: true });
  assert.deepEqual(facts('c'), { fade: [0, 200], motion: true });
  assert.deepEqual(facts('bare'), {});
  /* a dissolve is made of fades, which are already in the map; it is not a cut move */
  const dissolve = { ...move, kind: 'dissolve', rest: undefined } as FilmTransition;
  assert.deepEqual(crossfadeFactsOf(fades, [dissolve])('b'), {});
});
