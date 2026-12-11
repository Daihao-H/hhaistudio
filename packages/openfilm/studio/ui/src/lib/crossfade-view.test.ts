import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandFadeEdits, bandMsAt, rampBandOf, rampFadeEdits, rampHandlesOf, trackCrossfades, type CrossfadeClipView, type CrossfadeTrackView } from './crossfade-view.ts';
import { fadeOp, type FadeMs } from './clip-fade.ts';

const clip = (clipId: string, startMs: number, endMs: number, more: Partial<CrossfadeClipView> = {}): CrossfadeClipView =>
  ({ clipId, startMs, endMs, ...more });
const track = (blocks: CrossfadeClipView[], more: Partial<CrossfadeTrackView> = {}): CrossfadeTrackView =>
  ({ lane: 'doc-0', docIndex: 0, blocks, ...more });

test('a bare same-track overlap is one crossfade over the overlap, on the incoming clip', () => {
  const found = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000)])]);
  assert.deepEqual(found, [{
    key: 'a|b', track: 0, a: 'a', b: 'b', on: 'b',
    startMs: 3000, endMs: 4000, fadeMs: 1000, inMs: 1000, outMs: 1000,
    manual: false,
    aStartMs: 0, aEndMs: 4000, aInMs: 0, aOutMs: 0,
    bStartMs: 3000, bEndMs: 7000, bInMs: 0, bOutMs: 0,
  }]);
});

test('an overlap shorter than 200 ms is a touch, not a crossfade', () => {
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3900, 8000)])]), []);
});

test('a clip wholly inside the one before it is a layer, not a transition', () => {
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 10_000), clip('b', 2000, 5000)])]), []);
});

test('an authored fade on one side alone is left as authored, an explicit [0, 0] included', () => {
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

/* ── the editor's own crossfade, and the hands that shape it ── */

test('both sides wrote a fade: the overlap stays a manual crossfade instead of disappearing', () => {
  const fades = new Map<string, FadeMs>([['a', [0, 800]], ['b', [800, 0]]]);
  const found = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])], fades);
  assert.equal(found.length, 1, 'the ramps stay after the second write (the pair does not erase itself)');
  const crossfade = found[0]!;
  assert.equal(crossfade.manual, true);
  assert.deepEqual([crossfade.aOutMs, crossfade.bInMs], [800, 800], 'the authored fades the hands sit on');
  /* the ramps are the fades the runtime plays (effective, fitted to each clip) */
  assert.deepEqual([crossfade.inMs, crossfade.outMs], [800, 800]);
});

test('an authored entry on both sides is manual even at zero length, and one side alone is not', () => {
  const hard = new Map<string, FadeMs>([['a', [0, 0]], ['b', [0, 0]]]);
  const found = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])], hard);
  assert.equal(found.length, 1, 'a hard fade still keeps its ramps and hands');
  assert.equal(found[0]!.manual, true);
  assert.deepEqual([found[0]!.aOutMs, found[0]!.bInMs], [0, 0]);
  /* one side authored is left authored: no crossfade of the editor's to draw */
  assert.deepEqual(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])], new Map([['a', [0, 0]]])), []);
});

test('a ramp handle sits where its authored fade ends, and only on a wide enough, unmarked overlap', () => {
  const bare = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])])[0]!;
  assert.deepEqual(rampHandlesOf(bare, 0.1), [
    { edge: 'out', x: 400 },
    { edge: 'in', x: 350 },
  ], 'a bare overlap: a hand at each end of the overlap');
  assert.deepEqual(rampHandlesOf(bare, 0.1, { marked: true }), [], 'an authored mark already owns the pair');
  /* 300 ms of overlap at 0.05 px/ms is 15 px: too narrow for two 12 px hands */
  const narrow = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3700, 8000)])])[0]!;
  assert.deepEqual(rampHandlesOf(narrow, 0.05), []);
  assert.ok(rampBandOf(narrow, 0.05), 'a narrow overlap gets the band hand, not nothing');
});

test('a narrow overlap bands its hand a few px in from the trim edges, and leaves authored marks alone', () => {
  /* 15 px: 300 ms at 0.05 px/ms */
  const narrow = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3700, 8000)])])[0]!;
  const band15 = rampBandOf(narrow, 0.05);
  assert.ok(band15, '15 px is still usable');
  assert.ok(band15!.x > 3700 * 0.05, 'the incoming clip’s trim edge keeps its press');
  assert.ok(band15!.x + band15!.width < 4000 * 0.05, 'the outgoing clip’s trim edge keeps its press');
  assert.ok(band15!.width >= 6, `15 px overlap, ${band15!.width} px band`);
  assert.deepEqual(rampBandOf(narrow, 0.05, { marked: true }), null, 'an authored transition edge still owns the pair');
  /* 25 px: 500 ms at 0.05 px/ms */
  const wide = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])])[0]!;
  const band25 = rampBandOf(wide, 0.05);
  assert.ok(band25, '25 px is usable too');
  assert.ok(band25!.width >= 6, `25 px overlap, ${band25!.width} px band`);
  assert.ok(band25!.x > 3500 * 0.05 && band25!.x + band25!.width < 4000 * 0.05);
  assert.equal(rampBandOf(wide, 0.1), null, 'a wide overlap keeps its two ramp handles instead');
});

test('dragging a narrow overlap’s band sets both sides to the length the pointer marks', () => {
  const narrow = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3700, 8000)])])[0]!;
  assert.equal(bandMsAt(narrow, 3800, 0), 100);
  assert.equal(bandMsAt(narrow, 1000, 0), 0, 'never before the overlap');
  assert.equal(bandMsAt(narrow, 9000, 0), 300, 'never past the overlap');
  assert.deepEqual(bandFadeEdits(narrow, 3800, 0).map((edit) => [edit.clip, edit.value]), [['a', [0, 0.1]], ['b', [0.1, 0]]]);
});

test('dragging a ramp writes both clips’ fades in one step, and back to 0 authors a hard fade', () => {
  const bare = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])])[0]!;
  const edits = rampFadeEdits(bare, 'out', 3200, 0);
  assert.deepEqual(edits.map((edit) => [edit.clip, edit.prop, edit.value]).sort(), [['a', 'fade', [0, 0.8]], ['b', 'fade', [0.8, 0]]]);
  /* one props op: one undo step */
  assert.deepEqual(fadeOp(edits), { op: 'props', edits });

  const authored = new Map<string, FadeMs>([['a', [0, 800]], ['b', [800, 0]]]);
  const manual = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])], authored)[0]!;
  const cleared = rampFadeEdits(manual, 'out', 4000, 0);
  assert.deepEqual(cleared.map((edit) => [edit.clip, edit.value]), [['a', [0, 0]], ['b', [0, 0]]], 'dragged to 0: both entries are written as [0, 0], not dropped');
  /* and the pair stays drawn: a hard crossfade, not the runtime’s bare overlap */
  const hard = new Map<string, FadeMs>([['a', [0, 0]], ['b', [0, 0]]]);
  assert.equal(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])], hard)[0]!.manual, true);
});
