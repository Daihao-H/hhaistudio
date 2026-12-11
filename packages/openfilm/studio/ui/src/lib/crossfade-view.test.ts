import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackCrossfades, type CrossfadeClipView, type CrossfadeTrackView } from './crossfade-view.ts';
import type { FadeMs } from './clip-fade.ts';

const clip = (clipId: string, startMs: number, endMs: number, more: Partial<CrossfadeClipView> = {}): CrossfadeClipView =>
  ({ clipId, startMs, endMs, ...more });
const track = (blocks: CrossfadeClipView[], more: Partial<CrossfadeTrackView> = {}): CrossfadeTrackView =>
  ({ lane: 'doc-0', docIndex: 0, blocks, ...more });

test('a bare same-track overlap is one crossfade over the overlap, on the incoming clip', () => {
  const found = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000)])]);
  assert.deepEqual(found, [{
    key: 'a|b', track: 0, a: 'a', b: 'b', on: 'b',
    startMs: 3000, endMs: 4000, fadeMs: 1000, inMs: 1000, outMs: 1000,
  }]);
});

test('an overlap shorter than 200 ms is a touch, not a crossfade', () => {
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3900, 8000)])]), []);
});

test('a clip wholly inside the one before it is a layer, not a transition', () => {
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 10_000), clip('b', 2000, 5000)])]), []);
});

test('an authored fade on either side is left as authored, an explicit [0, 0] included', () => {
  const fades = new Map<string, FadeMs>([['a', [0, 500]]]);
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000)])], fades), []);
  const hard = new Map<string, FadeMs>([['b', [0, 0]]]);
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000)])], hard), []);
});

test('a cut motion leaves the pair authored', () => {
  const moved = clip('b', 3000, 7000, { style: 'animation: motion-cut-in-push-left 0.6s linear backwards' });
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 4000), moved])]), []);
});

test('hidden clips, turned-off clips and clips whose file is gone take no part', () => {
  const pair = [clip('a', 0, 4000), clip('b', 3000, 7000)];
  assert.deepEqual(trackCrossfades([track(pair, { hidden: true })]), []);
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000, { disabled: true })])]), []);
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000, { missing: true })])]), []);
});

test('rows split by overlap still crossfade on their track', () => {
  const found = trackCrossfades([
    track([clip('a', 0, 4000)], { lane: 'doc-0' }),
    track([clip('b', 3000, 7000)], { lane: 'doc-0#2' }),
  ]);
  assert.deepEqual(found.map((crossfade) => [crossfade.a, crossfade.b, crossfade.startMs, crossfade.endMs]), [['a', 'b', 3000, 4000]]);
});

test('a chain crossfades each overlap, and a short middle clip has its two fades fitted alike', () => {
  const chained = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000), clip('c', 6000, 10_000)])]);
  assert.deepEqual(chained.map((crossfade) => [crossfade.a, crossfade.b, crossfade.startMs, crossfade.endMs]), [
    ['a', 'b', 3000, 4000],
    ['b', 'c', 6000, 7000],
  ]);
  const short = trackCrossfades([track([clip('a', 0, 3000), clip('b', 2500, 3200), clip('c', 2900, 8000)])]);
  assert.equal(short.length, 2);
  /* b plays 0.7 s but is overlapped 0.5 s at its head and 0.3 s at its tail: both fades are shortened alike */
  assert.equal(short[0]!.fadeMs, 500);
  assert.ok(short[0]!.inMs > 0 && short[0]!.inMs < 500, `inMs ${short[0]!.inMs}`);
  assert.equal(short[1]!.fadeMs, 300);
  assert.ok(short[1]!.outMs > 0 && short[1]!.outMs < 300, `outMs ${short[1]!.outMs}`);
});

test('a track with no docIndex is read by its lane, and clips without a clip id are skipped', () => {
  const found = trackCrossfades([
    { lane: 'pending', blocks: [clip('a', 0, 4000), clip('b', 3000, 7000)] },
    { lane: 'doc-1', docIndex: 1, blocks: [{ startMs: 0, endMs: 4000 }, { startMs: 3000, endMs: 7000 }] },
  ]);
  assert.deepEqual(found.map((crossfade) => [crossfade.track, crossfade.a, crossfade.b]), [[null, 'a', 'b']]);
});
