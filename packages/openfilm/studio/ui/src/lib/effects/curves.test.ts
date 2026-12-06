/**
 * M3-3: the arithmetic behind the four grading curves.
 *
 * These are the numbers the browser's `feComponentTransfer` reads, and the export bakes the same CSS, so a wrong table
 * is wrong on screen and in the file at the same time. The assertions pin the string notation, the repair of a
 * hand-edited document, the shape-preserving interpolation, the 17-point preview error, and the order in which the
 * master and the channel curves compose.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CURVE_SAMPLES, identityTable } from './color-tables.ts';
import {
  IDENTITY_CURVE, curveTable, curvesTables, decodeCurve, encodeCurve, isIdentityCurve, monotoneAt, normalizeCurve,
  type CurvePoint,
} from './curves.ts';

/** A pronounced but still monotone S: the worst case for a 17-point piecewise-linear preview. */
const S_CURVE: CurvePoint[] = [
  { x: 0, y: 0 }, { x: 0.25, y: 0.12 }, { x: 0.5, y: 0.5 }, { x: 0.75, y: 0.88 }, { x: 1, y: 1 },
];

/* ── the string notation ── */

test('encode and decode round-trip a curve through ffmpeg point syntax', () => {
  assert.equal(encodeCurve(IDENTITY_CURVE), '0/0 1/1');
  assert.deepEqual(decodeCurve('0/0 0.5/0.25 1/1'), [
    { x: 0, y: 0 }, { x: 0.5, y: 0.25 }, { x: 1, y: 1 },
  ]);
  assert.equal(encodeCurve(S_CURVE), '0/0 0.25/0.12 0.5/0.5 0.75/0.88 1/1');
  assert.deepEqual(decodeCurve(encodeCurve(S_CURVE)), S_CURVE);
  /* an empty list is the registered default, and a padded string still reads */
  assert.equal(encodeCurve([]), '');
  assert.deepEqual(decodeCurve('  0/0  1/1  '), [{ x: 0, y: 0 }, { x: 1, y: 1 }]);
});

test('decode refuses anything an editor never writes', () => {
  assert.equal(decodeCurve(''), null);
  assert.equal(decodeCurve('   '), null);
  assert.equal(decodeCurve('0/0 1'), null, 'a token without a slash');
  assert.equal(decodeCurve('0/0/0 1/1'), null, 'a token with two slashes');
  assert.equal(decodeCurve('a/b 1/1'), null, 'non-numbers');
  assert.equal(decodeCurve('2/0 1/1'), null, 'x out of range');
  assert.equal(decodeCurve('0/-0.1 1/1'), null, 'y out of range');
  assert.equal(decodeCurve('0/0 1/1 extra'), null);
  assert.equal(decodeCurve(undefined as unknown as string), null);
});

test('the identity curve maps every input onto itself', () => {
  assert.equal(isIdentityCurve(IDENTITY_CURVE), true);
  assert.equal(isIdentityCurve([{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }]), true);
  assert.equal(isIdentityCurve(S_CURVE), false);
});

/* ── repairing a hand-edited document ── */

test('normalise clamps, sorts, deduplicates x (last wins), and forces the endpoints', () => {
  const repaired = normalizeCurve([
    { x: 1, y: 1 }, { x: 0.5, y: 0.8 }, { x: 0.5, y: 0.3 }, { x: 0, y: 0 },
  ]);
  assert.deepEqual(repaired, [{ x: 0, y: 0 }, { x: 0.5, y: 0.3 }, { x: 1, y: 1 }]);

  /* coordinates outside the unit square are pulled back in before anything else */
  const clamped = normalizeCurve([{ x: -2, y: 5 }, { x: 2, y: -5 }]);
  assert.deepEqual(clamped, [{ x: 0, y: 0 }, { x: 1, y: 1 }]);

  /* a curve that starts late is still anchored at black and white */
  const anchored = normalizeCurve([{ x: 0.2, y: 0.9 }, { x: 0.8, y: 0.1 }]);
  assert.deepEqual(anchored[0], { x: 0, y: 0 });
  assert.deepEqual(anchored[anchored.length - 1], { x: 1, y: 1 });
});

test('normalise is monotone non-decreasing even after the endpoints are forced', () => {
  const repaired = normalizeCurve([{ x: 0.3, y: 0.9 }]);
  for (let i = 1; i < repaired.length; i += 1) {
    assert.ok(repaired[i]!.x > repaired[i - 1]!.x, 'x is strictly increasing');
    assert.ok(repaired[i]!.y >= repaired[i - 1]!.y, 'y never goes back down');
  }
  assert.deepEqual(normalizeCurve([]), [{ x: 0, y: 0 }, { x: 1, y: 1 }]);
});

/* ── the shape-preserving interpolation ── */

test('a monotone curve stays monotone at every one of 256 inputs', () => {
  const curve = normalizeCurve(S_CURVE);
  let previous = -1;
  for (let i = 0; i < 256; i += 1) {
    const value = monotoneAt(curve, i / 255);
    assert.ok(value >= previous - 1e-9, `no overshoot at ${i}/255 (${value} after ${previous})`);
    assert.ok(value >= 0 && value <= 1, `sample ${i}/255 stays inside the unit square`);
    previous = value;
  }
  assert.equal(monotoneAt(curve, 0), 0, 'black is pinned');
  assert.equal(monotoneAt(curve, 1), 1, 'white is pinned');
});

test('a flat step does not overshoot around a zero tangent', () => {
  const flat = normalizeCurve([{ x: 0, y: 0 }, { x: 0.5, y: 0.4 }, { x: 0.5001, y: 0.4 }, { x: 1, y: 1 }]);
  for (let i = 0; i < 256; i += 1) {
    const value = monotoneAt(flat, i / 255);
    assert.ok(value >= 0 && value <= 1, `sample ${i}/255 stays in range`);
  }
  /* a value below two control points is clamped to the segment, not extrapolated */
  assert.ok(monotoneAt(flat, 0.5) >= 0.4 - 1e-9);
});

test('the 17-point table tracks the smooth curve to within 2/255', () => {
  const curve = normalizeCurve(S_CURVE);
  const table = curveTable(curve);
  assert.equal(table.length, CURVE_SAMPLES);
  assert.equal(table[0], 0, 'black is pinned in the table');
  assert.equal(table[table.length - 1], 1, 'white is pinned in the table');
  let worst = 0;
  for (let i = 0; i < 256; i += 1) {
    const x = i / 255;
    const segment = Math.min(CURVE_SAMPLES - 2, Math.floor(x * (CURVE_SAMPLES - 1)));
    const t = x * (CURVE_SAMPLES - 1) - segment;
    const linear = table[segment]! * (1 - t) + table[segment + 1]! * t;
    worst = Math.max(worst, Math.abs(linear - monotoneAt(curve, x)));
  }
  assert.ok(worst <= 2 / 255, `worst preview error ${(worst * 255).toFixed(2)}/255 must be at most 2/255`);
});

/* ── how the four curves compose ── */

test('an absent or malformed curve reads as the identity', () => {
  const identity = curvesTables({});
  assert.deepEqual(identity.r, identityTable());
  assert.deepEqual(identity.g, identityTable());
  assert.deepEqual(identity.b, identityTable());
  assert.deepEqual(curvesTables({ master: 'garbage', red: 'garbage' }), identity, 'bad strings are ignored');
  /* a diagonal written by hand is the same as nothing at all */
  assert.deepEqual(curvesTables({ master: '0/0 1/1' }), identity);
});

test('the master curve is applied after the channel curve, to every channel', () => {
  const params = {
    /* master maps mid grey all the way to white */
    master: '0/0 0.5/1 1/1',
    /* red holds mid grey back at 0.25; the other channels are untouched */
    red: '0/0 0.5/0.25 1/1',
  };
  const tables = curvesTables(params);
  /* an identity channel then the master: mid grey is lifted to white */
  assert.equal(tables.g[8], 1, 'green has no channel curve, so it takes the master at 0.5');
  assert.equal(tables.b[8], 1, 'blue behaves the same');
  /* the red channel is shaped first: master(red(0.5)) = master(0.25), which is still below white */
  assert.ok(tables.r[8]! < 1, 'red is not lifted to white — the channel ran before the master');
  assert.ok(tables.r[8]! > 0, 'the red channel is still graded by the master');
  assert.notEqual(tables.r[8], tables.g[8], 'composing in the other order would make them equal');
});

test('one channel curve changes only that channel', () => {
  const base = curvesTables({});
  const red = curvesTables({ red: '0/0 0.5/0.8 1/1' });
  assert.ok(red.r[8]! > base.r[8]!, 'the red channel is lifted');
  assert.deepEqual(red.g, base.g, 'green is untouched');
  assert.deepEqual(red.b, base.b, 'blue is untouched');
});
