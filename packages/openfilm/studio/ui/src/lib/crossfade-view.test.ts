import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bandFadeEdits, bandMsAt, draggedTensions, menuTensions, rampBandOf, rampCurveEdits, rampDotOf, rampFadeEdits, rampGain, rampHandlesOf, rampPointsOf, shiftCrossfadeEdits, tensionAtGain, trackCrossfades, type CrossfadeClipView, type CrossfadeTrackView } from './crossfade-view.ts';
import { fadeOp, type FadeMs } from './clip-fade.ts';
import { fadeRamp } from '../../../../src/film-doc.mjs';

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
    curve: [0, 0], aCurve: [0, 0], bCurve: [0, 0],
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
  assert.deepEqual(bandFadeEdits(narrow, 3800, 0).map((edit) => [edit.clip, edit.prop, edit.value]), [
    ['a', 'fade', [0, 0.1]], ['a', 'fadeManual', [false, true]],
    ['b', 'fade', [0.1, 0]], ['b', 'fadeManual', [true, false]],
  ]);
});

test('dragging a ramp writes both clips’ fades in one step, and back to 0 authors a hard fade', () => {  const bare = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])])[0]!;
  const edits = rampFadeEdits(bare, 'out', 3200, 0);
  assert.deepEqual(edits.map((edit) => [edit.clip, edit.prop, edit.value]).sort(), [
    ['a', 'fade', [0, 0.8]], ['a', 'fadeManual', [false, true]],
    ['b', 'fade', [0.8, 0]], ['b', 'fadeManual', [true, false]],
  ]);
  /* one props op: one undo step */
  assert.deepEqual(fadeOp(edits), { op: 'props', edits });

  const authored = new Map<string, FadeMs>([['a', [0, 800]], ['b', [800, 0]]]);
  const manual = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])], authored)[0]!;
  const cleared = rampFadeEdits(manual, 'out', 4000, 0);
  assert.deepEqual(cleared.map((edit) => [edit.clip, edit.prop, edit.value]), [
    ['a', 'fade', [0, 0]], ['a', 'fadeManual', [false, true]],
    ['b', 'fade', [0, 0]], ['b', 'fadeManual', [true, false]],
  ], 'dragged to 0: both entries are written as [0, 0] with their manual, not dropped');
  /* and the pair stays drawn: a hard crossfade, not the runtime’s bare overlap */
  const hard = new Map<string, FadeMs>([['a', [0, 0]], ['b', [0, 0]]]);
  assert.equal(trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])], hard)[0]!.manual, true);
});

/* ── moving the crossing along the time axis: two trims, one op, no guessed position ── */

test('a crossing dragged along the time axis moves both ends of the overlap and nothing else', () => {
  const bare = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000)])])[0]!;
  assert.deepEqual(shiftCrossfadeEdits(bare, 500, 0), [
    { clip: 'a', prop: 'end', value: 4.5 },
    { clip: 'b', prop: 'start', value: 3.5 },
  ]);
  /* the fades ride with their edges: their lengths are unchanged, so no fade edit rides along */
  const authored = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000)])],
    new Map<string, FadeMs>([['a', [0, 800]], ['b', [800, 0]]]))[0]!;
  assert.deepEqual(shiftCrossfadeEdits(authored, 500, 0), [
    { clip: 'a', prop: 'end', value: 4.5 },
    { clip: 'b', prop: 'start', value: 3.5 },
  ]);
  /* the hand is on the frame grid, not between frames */
  assert.deepEqual(shiftCrossfadeEdits(bare, 510, 1000 / 30), [
    { clip: 'a', prop: 'end', value: 4.5 },
    { clip: 'b', prop: 'start', value: 3.5 },
  ]);
});

test('a crossing dragged past the room stops at the last honest place, or does not move at all', () => {
  const bare = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000)])])[0]!;
  assert.deepEqual(shiftCrossfadeEdits(bare, -10_000, 0), [
    { clip: 'a', prop: 'end', value: 1 },
    { clip: 'b', prop: 'start', value: 0 },
  ], 'left: B stops at the head of A, never a negative start');
  assert.deepEqual(shiftCrossfadeEdits(bare, +10_000, 0), [
    { clip: 'a', prop: 'end', value: 7 },
    { clip: 'b', prop: 'start', value: 6 },
  ], 'right: A stops at the end of B, never past it');
  /* a half-frame drag rounds back to where it started: nothing written, no position guessed */
  assert.deepEqual(shiftCrossfadeEdits(bare, 1, 100), []);
  assert.deepEqual(shiftCrossfadeEdits(bare, Number.NaN, 0), []);
  /* clips no longer than their two fades: no room in either direction */
  const pinned = trackCrossfades([track([clip('a', 0, 1000), clip('b', 500, 1500)])],
    new Map<string, FadeMs>([['a', [500, 500]], ['b', [500, 500]]]))[0]!;
  assert.deepEqual(shiftCrossfadeEdits(pinned, 1000, 0), []);
  assert.deepEqual(shiftCrossfadeEdits(pinned, -1000, 0), []);
});

test('a neighbouring clip bounds a shifted crossing, and the shift is one undoable op', () => {
  const ahead = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3000, 7000)])])[0]!;
  assert.deepEqual(shiftCrossfadeEdits(ahead, -4000, 0, { minStartMs: 1500 }), [
    { clip: 'a', prop: 'end', value: 2.5 },
    { clip: 'b', prop: 'start', value: 1.5 },
  ], 'B stops at the neighbour before it, not at A\'s head');
  /* one props op for the two trims: ⌘Z undoes the whole move */
  const edits = shiftCrossfadeEdits(ahead, 500, 0);
  assert.deepEqual(edits.map((edit) => [edit.clip, edit.prop]), [['a', 'end'], ['b', 'start']]);
  assert.equal(edits.length, 2);
});

/* ── the tension of the ramps: the dot at a ramp's middle ── */

/** An authored pair (both sides wrote a fade) with these curves, if given. */
const pair = (curves?: Map<string, readonly [number, number]>) => {
  const authored = new Map<string, FadeMs>([['a', [0, 800]], ['b', [800, 0]]]);
  return trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])], authored, curves)[0]!;
};

test('the pair reads each side of both clips’ curves: the incoming’s fade-in and the outgoing’s fade-out', () => {
  const cf = pair(new Map<string, readonly [number, number]>([['a', [0.75, 0.5]], ['b', [-0.25, 0.9]]]));
  assert.deepEqual(cf.curve, [-0.25, 0.5], 'the two ramps of this overlap');
  assert.deepEqual(cf.aCurve, [0.75, 0.5], 'the outgoing clip keeps its own fade-in side');
  assert.deepEqual(cf.bCurve, [-0.25, 0.9], 'the incoming clip keeps its own fade-out side');
});

test('the ramps are drawn from the curve: straight at 0, bent by a tension, a hard overlap keeps its plain line', () => {
  const flat = rampPointsOf(pair(), 'out')!;
  assert.equal(flat.length, 17);
  assert.deepEqual(flat[0], { t: 0, gain: 0.625 }, 'the ramp starts where the overlap catches it');
  assert.deepEqual(flat.at(-1), { t: 1, gain: 0 });
  /* the authored fade (800 ms) is longer than the 500 ms overlap: the drawn ramp is its last ⅝, still straight */
  assert.ok(Math.abs(flat[8]!.gain - (1 - 0.6875)) < 1e-12);
  const bent = rampPointsOf(pair(new Map([['a', [0, 1]]])), 'out')!;
  assert.ok(Math.abs(bent[8]!.gain - (1 - fadeRamp(0.6875, 1))) < 1e-12, 'the sample is the shaped ramp');
  const hard = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])],
    new Map<string, FadeMs>([['a', [0, 0]], ['b', [0, 0]]]))[0]!;
  assert.equal(rampPointsOf(hard, 'out'), null, 'a hard crossfade has no ramp to sample');
  assert.equal(rampDotOf(hard, 'out'), null);
});

test('the dot sits at the ramp’s middle, and its gain reads back as the tension it came from', () => {
  const dot = rampDotOf(pair(new Map([['b', [0.25, 0]]])), 'in')!;
  assert.equal(dot.t, 0.5);
  assert.ok(dot.u > 0 && dot.u < 1, 'the dot is where the fade reaches the overlap’s middle');
  assert.ok(Math.abs(dot.gain - fadeRamp(dot.u, 0.25)) < 1e-12);
  for (const ti of [-1, -0.5, 0, 0.25, 0.5, 1]) assert.ok(Math.abs(tensionAtGain(fadeRamp(0.5, ti), 0.5) - ti) < 1e-9);
  assert.equal(tensionAtGain(0.5, 0.5), 0);
});

test('a plain drag mirrors the tension on both ramps, ⌃ unlinks, ⇧ moves the crossing level with both sides equal', () => {
  const cf = pair();
  const dot = rampDotOf(cf, 'out')!;
  assert.deepEqual(draggedTensions(cf, 'out', dot.gain), { in: 0, out: 0 }, 'its own gain is the straight ramp');
  const lower = draggedTensions(cf, 'out', dot.gain - 0.2);
  assert.equal(lower.in, lower.out, 'linked: one tension mirrored, so the pair stays complementary');
  assert.ok(lower.out < 0, 'a dot dragged down makes the outgoing ramp fall sooner');
  assert.ok(draggedTensions(cf, 'out', dot.gain + 0.2).out > 0, 'dragged up, the other way');
  const unlinked = draggedTensions(cf, 'out', dot.gain - 0.2, { unlink: true });
  assert.deepEqual(unlinked, { in: 0, out: lower.out }, '⌃ shapes that ramp alone');
  const shifted = draggedTensions(cf, 'out', 0.3, { shift: true });
  assert.ok(shifted.in !== shifted.out, '⇧ gives the two ramps different tensions');
  assert.ok(Math.abs(fadeRamp(0.3125, shifted.in) - 0.3) < 1e-9, 'the incoming ramp reaches the level at the middle');
  assert.ok(Math.abs(1 - fadeRamp(0.6875, shifted.out) - 0.3) < 1e-9, 'so does the outgoing one');
  /* a pair whose tensions already differ stays unlinked: a plain drag moves only the dot in hand */
  const apart = pair(new Map<string, readonly [number, number]>([['a', [0, 0.5]], ['b', [0.25, 0]]]));
  const one = draggedTensions(apart, 'out', dot.gain + 0.2);
  assert.equal(one.in, 0.25, 'the other ramp keeps its tension');
  assert.notEqual(one.out, 0.5);
});

test('a tension write keeps the other side of each clip’s curve, and authors fades only on a bare overlap', () => {
  const cf = pair(new Map<string, readonly [number, number]>([['a', [0.75, 0]], ['b', [0, 0.9]]]));
  assert.deepEqual(rampCurveEdits(cf, { in: 0.25, out: -0.5 }), [
    { clip: 'a', prop: 'fadeCurve', value: [0.75, -0.5] },
    { clip: 'b', prop: 'fadeCurve', value: [0.25, 0.9] },
  ]);
  assert.deepEqual(rampCurveEdits(cf, { in: 0, out: 0 }), [], 'nothing changes: no op');
  /* a side taken back to 0 is written as the absence of a curve */
  const shaped = pair(new Map<string, readonly [number, number]>([['a', [0, 0.5]], ['b', [0.25, 0]]]));
  assert.deepEqual(rampCurveEdits(shaped, { in: 0, out: 0 }), [
    { clip: 'a', prop: 'fadeCurve', value: null },
    { clip: 'b', prop: 'fadeCurve', value: null },
  ]);
  /* a bare overlap takes the fades it effectively plays, so the curve has a fade to shape */
  const bare = trackCrossfades([track([clip('a', 0, 4000), clip('b', 3500, 8000)])])[0]!;
  assert.deepEqual(rampCurveEdits(bare, { in: 0.5, out: 0.5 }), [
    { clip: 'a', prop: 'fade', value: [0, 0.5] },
    { clip: 'a', prop: 'fadeCurve', value: [0, 0.5] },
    { clip: 'b', prop: 'fade', value: [0.5, 0] },
    { clip: 'b', prop: 'fadeCurve', value: [0.5, 0] },
  ]);
  assert.deepEqual(rampCurveEdits(bare, { in: 0, out: 0 }), [], 'straightening a bare overlap writes nothing');
  /* dragging the length alone writes fades only: the curves are left where they are */
  for (const edit of rampFadeEdits(cf, 'out', 3200, 0)) assert.equal(edit.prop, 'fade');
  /* the menu: S sets both alike, a single curve shapes one ramp only */
  assert.deepEqual(menuTensions('out', 'smooth'), { in: 0.5, out: 0.5 });
  assert.deepEqual(menuTensions('out', 'single'), { in: 0, out: 0.5 });
  assert.deepEqual(menuTensions('in', 'single'), { in: 0.5, out: 0 });
});

test('the overlay reads the curve it is handed: it asks no fade rule of its own, and maps no tension', () => {
  const src = readFileSync(new URL('../components/CrossfadeOverlay.tsx', import.meta.url), 'utf8');
  assert.ok(!/effectiveFades|autoCrossfadeFades|fadeKnots/.test(src), 'no fade rule of its own');
  assert.ok(!/\bfadeRamp\b/.test(src), 'the tension → gain mapping lives in the lib, not the overlay');
  assert.ok(/rampPointsOf/.test(src) && /rampDotOf/.test(src), 'it draws what the lib works out');
});
