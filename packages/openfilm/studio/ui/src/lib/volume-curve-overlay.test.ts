import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  curveDbAtY, curvePointFilmMs, curveSourceLenSec, curveYOf, insertVolumeCurvePoint,
  isVolumeCurve, moveVolumeCurvePoint, normalizeVolumeCurve, removeVolumeCurvePoint,
  setVolumeCurveInterp, volumeCurveEdit,
  type VolumeCurvePoint,
} from './volume-curve-overlay.ts';

/** A scalar block (no curve): source 0–4 s over film 0–2 s (2×). `at` counts seconds from the in point. */
const block2x = {
  id: 'a#0.0', startMs: 0, endMs: 2000, speed: 2, inMs: 0, sourceDurMs: 4000, trimTo: 4000,
};

test('a curve is at least two ordered points', () => {
  assert.equal(isVolumeCurve([{ at: 0, gainDb: 0 }]), false);
  assert.equal(isVolumeCurve([{ at: 0, gainDb: 0 }, { at: 0.5, gainDb: -6 }]), true);
  assert.equal(isVolumeCurve([{ at: 0.5, gainDb: 0 }, { at: 0, gainDb: -6 }]), true);
});

test('the source span the curve runs across: the trim, not the file', () => {
  assert.equal(curveSourceLenSec({ ...block2x, inMs: 1000, trimTo: 3000 }), 2);
  assert.equal(curveSourceLenSec(block2x), 4);
  /* no trim said: the drawn length times the speed stands in */
  assert.equal(curveSourceLenSec({ id: 'x', startMs: 0, endMs: 2000, speed: 2 }), 4);
});

test('a source point sits where it plays: speed 2 puts source 4 s at film 2 s', () => {
  /* the pair r1 gave: #t=0,10 at speed 2 → source 8 s is film 4 s; here the 4 s shape */
  assert.equal(curvePointFilmMs(block2x, 4), 2000);
  assert.equal(curvePointFilmMs(block2x, 0), 0);
  /* a left trim moves the origin: at counts from the in point */
  assert.equal(curvePointFilmMs({ ...block2x, startMs: 1000, inMs: 500 }, 1), 1500);
});

test('gain runs straight across the band in dB, −60 at the bottom, +12 at the top', () => {
  assert.equal(curveYOf(12, 100), 0);
  assert.equal(curveYOf(-60, 100), 100);
  assert.equal(curveYOf(-24, 100), 100 * (36 / 72));
  assert.equal(curveDbAtY(curveYOf(-6, 100), 100), -6);
  assert.equal(curveDbAtY(curveYOf(3.333, 100), 100), 3.3);
});

test('a moved point stays between its neighbours, the first stays at 0, the last before the source end', () => {
  const curve: VolumeCurvePoint[] = [{ at: 0, gainDb: 0 }, { at: 2, gainDb: -6 }, { at: 3.9, gainDb: -12 }];
  const moved = moveVolumeCurvePoint(curve, 1, 999, 0, 4);
  assert.ok(moved[1]!.at < moved[2]!.at);
  assert.equal(moved[0]!.at, 0);
  const first = moveVolumeCurvePoint(curve, 0, 1.5, 3, 4);
  assert.equal(first[0]!.at, 0);
  assert.equal(first[0]!.gainDb, 3);
  const last = moveVolumeCurvePoint(curve, 2, 4, -6, 4);
  assert.ok(last[2]!.at < 4);
  assert.ok(last[2]!.at > moved[1]!.at);
  /* gains clamp to the band */
  assert.equal(moveVolumeCurvePoint(curve, 1, 1, 99, 4)[1]!.gainDb, 12);
  assert.equal(moveVolumeCurvePoint(curve, 1, 1, -99, 4)[1]!.gainDb, -60);
});

test('a point added on the line takes the gain the curve has there', () => {
  const curve: VolumeCurvePoint[] = [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12 }];
  const added = insertVolumeCurvePoint(curve, 2, 4);
  assert.ok(added);
  assert.equal(added.length, 3);
  assert.equal(added[1]!.at, 2);
  assert.equal(added[1]!.gainDb, -6);
  /* no point at the ends, none outside the span, none crowding a neighbour */
  assert.equal(insertVolumeCurvePoint(curve, 0, 4), null);
  assert.equal(insertVolumeCurvePoint(curve, 4, 4), null);
  assert.equal(insertVolumeCurvePoint([{ at: 0, gainDb: 0 }, { at: 0.001, gainDb: -6 }], 0.002, 4), null);
});

test('a point taken out: never the first (it holds 0) nor the last', () => {
  const curve: VolumeCurvePoint[] = [{ at: 0, gainDb: 0 }, { at: 1, gainDb: -6 }, { at: 2, gainDb: -12 }];
  assert.equal(removeVolumeCurvePoint(curve, 0), null);
  assert.equal(removeVolumeCurvePoint(curve, 2), null);
  const removed = removeVolumeCurvePoint(curve, 1);
  assert.ok(removed);
  assert.deepEqual(removed.map((point) => point.at), [0, 2]);
});

test('a write is normalized: ms-rounded, 0.1 dB, crowded points merged', () => {
  const normalized = normalizeVolumeCurve([
    { at: 0.0004, gainDb: -6.04 },
    { at: 0.0009, gainDb: -7 },
    { at: 2.0006, gainDb: -12.02 },
  ], 4);
  assert.ok(normalized);
  assert.deepEqual(normalized, [{ at: 0, gainDb: -6 }, { at: 0.001, gainDb: -7 }, { at: 2.001, gainDb: -12 }]);
  /* a drag that left everything on one ms writes nothing */
  assert.equal(normalizeVolumeCurve([{ at: 0, gainDb: 0 }, { at: 0, gainDb: -6 }], 4), null);
  /* the last point may not reach the source end */
  assert.equal(normalizeVolumeCurve([{ at: 0, gainDb: 0 }, { at: 4, gainDb: -6 }], 4), null);
});

test('the write is one props edit by the clip id; null deletes the curve', () => {
  const curve: VolumeCurvePoint[] = [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12 }];
  const edit = volumeCurveEdit('a', curve);
  assert.deepEqual(edit, { clip: 'a', prop: 'volumeCurve', value: [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12 }] });
  assert.deepEqual(volumeCurveEdit('a', null), { clip: 'a', prop: 'volumeCurve', value: null });
  /* the op it belongs to, as r1's contract says */
  assert.deepEqual([{ op: 'props', edits: [edit] }], [{ op: 'props', edits: [{ clip: 'a', prop: 'volumeCurve', value: [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12 }] }] }]);
});

/* ── a hold marker must survive every change the overlay makes, or a drag silently erases it ── */

const HELD: VolumeCurvePoint[] = [
  { at: 0, gainDb: 0, interp: 'hold' },
  { at: 2, gainDb: -6, interp: 'hold' },
  { at: 4, gainDb: 3 },
];

test('moving a point keeps every hold marker on the curve', () => {
  const moved = moveVolumeCurvePoint(HELD, 2, 3.5, 5, 4);
  assert.deepEqual(moved.map((p) => p.interp ?? 'linear'), ['hold', 'hold', 'linear']);
  assert.equal(moved[2]!.gainDb, 5);
  /* the source curve is not mutated */
  assert.deepEqual(HELD.map((p) => p.interp ?? 'linear'), ['hold', 'hold', 'linear']);
  const heldMiddle = moveVolumeCurvePoint(HELD, 1, 1.5, -3, 4);
  assert.equal(heldMiddle[1]!.interp, 'hold', 'moving the point that owns a hold keeps its rule');
});

test('adding a point inside a hold segment inherits its rule, so the envelope is unchanged', () => {
  const added = insertVolumeCurvePoint(HELD, 1, 4);
  assert.ok(added);
  assert.deepEqual(added.map((p) => [p.at, p.interp ?? 'linear']), [[0, 'hold'], [1, 'hold'], [2, 'hold'], [4, 'linear']],
    'the new point inherits the hold of the segment it splits, so the two halves still hold');
  /* a point added in a linear segment stays linear */
  const linear = insertVolumeCurvePoint(HELD, 3, 4);
  assert.deepEqual(linear?.map((p) => p.interp ?? 'linear'), ['hold', 'hold', 'hold', 'linear'],
    'the point before it still holds — the new point is inside that hold segment');
});

test('removing a point keeps the markers of those left', () => {
  const four: VolumeCurvePoint[] = [
    { at: 0, gainDb: 0, interp: 'hold' }, { at: 1, gainDb: -3, interp: 'hold' },
    { at: 2, gainDb: -6, interp: 'hold' }, { at: 4, gainDb: 3 },
  ];
  assert.deepEqual(removeVolumeCurvePoint(four, 1)?.map((p) => p.interp ?? 'linear'), ['hold', 'hold', 'linear']);
  assert.deepEqual(four.map((p) => p.interp ?? 'linear'), ['hold', 'hold', 'hold', 'linear'], 'the source is untouched');
});

test('normalizing rounds and merges without losing a hold, and the write carries it through', () => {
  const normalized = normalizeVolumeCurve([
    { at: 0, gainDb: 0, interp: 'hold' },
    { at: 0.0004, gainDb: -3, interp: 'linear' },
    { at: 2, gainDb: -6, interp: 'hold' },
    { at: 3.9, gainDb: 3 },
  ], 4);
  assert.ok(normalized);
  assert.equal(normalized.length, 3, 'two points on the same millisecond merge');
  assert.deepEqual(normalized.map((p) => p.interp ?? 'linear'), ['linear', 'hold', 'linear'], 'the later point wins');
  /* a write keeps the exact marker: this is what film-doc validates and the mix reads */
  assert.deepEqual(volumeCurveEdit('a', HELD).value, HELD);
});

test('switching a segment between hold and linear writes only the marker that is needed', () => {
  assert.deepEqual(setVolumeCurveInterp(HELD, 0, 'linear').map((p) => p.interp ?? 'linear'), ['linear', 'hold', 'linear']);
  assert.deepEqual(setVolumeCurveInterp(HELD, 1, 'linear').map((p) => p.interp ?? 'linear'), ['hold', 'linear', 'linear']);
  assert.deepEqual(setVolumeCurveInterp([{ at: 0, gainDb: 0 }, { at: 2, gainDb: -6 }], 0, 'hold'),
    [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 2, gainDb: -6 }]);
  /* the last point has no segment leaving it: switching it changes nothing */
  assert.deepEqual(setVolumeCurveInterp(HELD, 2, 'hold'), HELD);
});

test('an ease marker survives every transform just as hold does', () => {
  const curve: VolumeCurvePoint[] = [
    { at: 0, gainDb: 0, interp: 'easeIn' },
    { at: 2, gainDb: -6, interp: 'easeOut' },
    { at: 4, gainDb: 3, interp: 'easeInOut' },
    { at: 6, gainDb: 0 },
  ];
  assert.deepEqual(moveVolumeCurvePoint(curve, 3, 5, 5, 6).map((p) => p.interp ?? 'linear'),
    ['easeIn', 'easeOut', 'easeInOut', 'linear']);
  assert.deepEqual(insertVolumeCurvePoint(curve, 1, 6)?.map((p) => p.interp ?? 'linear'),
    ['easeIn', 'easeIn', 'easeOut', 'easeInOut', 'linear'], 'a split inherits the ease it cuts');
  assert.deepEqual(removeVolumeCurvePoint(curve, 1)?.map((p) => p.interp ?? 'linear'),
    ['easeIn', 'easeInOut', 'linear']);
  assert.deepEqual(normalizeVolumeCurve([...curve.map((p) => ({ ...p }))], 7)?.map((p) => p.interp ?? 'linear'),
    ['easeIn', 'easeOut', 'easeInOut', 'linear']);
  assert.deepEqual(volumeCurveEdit('a', curve).value, curve, 'the write keeps each rule');
});

test('switching any segment to any of the five rules writes only the non-default ones', () => {
  const curve: VolumeCurvePoint[] = [{ at: 0, gainDb: 0 }, { at: 2, gainDb: -6 }, { at: 4, gainDb: 3 }];
  for (const interp of ['hold', 'easeIn', 'easeOut', 'easeInOut', 'linear'] as const) {
    const next = setVolumeCurveInterp(curve, 0, interp);
    assert.deepEqual(next[0]!.interp, interp === 'linear' ? undefined : interp);
    assert.ok(JSON.stringify(next).includes('interp') === (interp !== 'linear'), 'linear adds no bytes');
  }
  /* switching one segment leaves the others alone */
  const withEase = setVolumeCurveInterp(setVolumeCurveInterp(curve, 1, 'easeOut'), 0, 'easeIn');
  assert.deepEqual(withEase.map((p) => p.interp ?? 'linear'), ['easeIn', 'easeOut', 'linear']);
  /* the last point has no segment to rule */
  assert.deepEqual(setVolumeCurveInterp(curve, 2, 'hold'), curve);
});
