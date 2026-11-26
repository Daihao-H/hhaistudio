/**
 * P1 grading: the curve maths, the `.cube` reader, the encoded parameter and the SVG parts the three cards produce.
 *
 * The numbers here are the contract: a wheel, a primary correction and an imported LUT all become tables a browser's
 * `feComponentTransfer` reads, and the export bakes the very same CSS. So a table that is wrong is wrong on screen and
 * in the file at once, which is what these assertions pin down.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import {
  CURVE_SAMPLES, huePadPoint, huePadValue, hueTint, identityTable, isIdentity, primarySaturation, primaryTables, tableAttr, wheelTables,
} from './color-tables.ts';
import { decodeLut, encodeLut, lutMatrix, lutNameOf, lutTables, parseCube, type CubeLut } from './lut.ts';
import { FX_LUT_ID, lutPart, primaryPart, wheelsPart } from './color-filter.ts';
import { canAddEffectTo } from './catalog.ts';
import { exportCapabilityOf } from './export-map.ts';
import { effectDefOf } from './registry.ts';
import { chainToField } from './serialize.ts';

/** The 2×2×2 cube that maps every corner to itself: a LUT that changes nothing but still exercises the reader. */
const IDENTITY_CUBE = [
  'TITLE "Identity"',
  'LUT_3D_SIZE 2',
  '0 0 0', '1 0 0', '0 1 0', '1 1 0',
  '0 0 1', '1 0 1', '0 1 1', '1 1 1',
].join('\n');

/** A 1D LUT with one row per curve sample: the only shape whose tables can be an exact linear ramp. */
const IDENTITY_1D = [
  `LUT_1D_SIZE ${CURVE_SAMPLES}`,
  ...Array.from({ length: CURVE_SAMPLES }, (_, i) => {
    const x = i / (CURVE_SAMPLES - 1);
    return `${x} ${x} ${x}`;
  }),
].join('\n');

function parsed(text: string): CubeLut {
  const cube = parseCube(text);
  assert.ok(cube, 'the sample cube should parse');
  return cube;
}

/* ── the `.cube` reader ── */

test('parseCube reads a 3D cube, a 1D cube, and refuses a truncated table', () => {
  const cube = parsed(IDENTITY_CUBE);
  assert.equal(cube.title, 'Identity');
  assert.equal(cube.size, 2);
  assert.equal(cube.dim, 3);
  assert.equal(cube.data.length, 24);

  const one = parsed(IDENTITY_1D);
  assert.equal(one.dim, 1);
  assert.equal(one.size, CURVE_SAMPLES);

  /* one row short: the declared size and the data disagree, so there is nothing safe to import */
  assert.equal(parseCube(IDENTITY_CUBE.replace('\n1 1 1', '')), null);
  assert.equal(parseCube(''), null);
  assert.equal(parseCube('# only a comment'), null);
  /* a 1D cube whose rows are 3D-sized is rejected rather than half-read */
  assert.equal(parseCube(IDENTITY_1D.replace('LUT_1D_SIZE', 'LUT_3D_SIZE')), null);
});

test('parseCube ignores comments and unknown keywords', () => {
  const text = [
    '# exported by a grader',
    'TITLE "Look"',
    'DOMAIN_MIN 0 0 0',
    'DOMAIN_MAX 1 1 1',
    'LUT_1D_SIZE 2',
    '0 0 0',
    '1 1 1',
  ].join('\n');
  const cube = parsed(text);
  assert.equal(cube.size, 2);
  assert.deepEqual(cube.data, [0, 0, 0, 1, 1, 1]);
});

/* ── the reduction a browser can actually run ── */

test('an identity cube fits the identity matrix', () => {
  assert.deepEqual(lutMatrix(parsed(IDENTITY_CUBE)), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
});

test('the grey axis of a 1D identity LUT is the identity table', () => {
  const tables = lutTables(parsed(IDENTITY_1D));
  assert.deepEqual(tables.r, identityTable());
  assert.deepEqual(tables.g, identityTable());
  assert.deepEqual(tables.b, identityTable());
});

test('a small 3D cube still keeps the black and white endpoints where they were', () => {
  const tables = lutTables(parsed(IDENTITY_CUBE));
  for (const table of [tables.r, tables.g, tables.b]) {
    assert.equal(table.length, CURVE_SAMPLES);
    assert.equal(table[0], 0);
    assert.equal(table[table.length - 1], 1);
  }
});

/* ── the encoded parameter ── */

test('an import round-trips through the parameter string', () => {
  const cube = parsed(IDENTITY_CUBE);
  const encoded = encodeLut('Kodak 2383', cube);
  const decoded = decodeLut(encoded);
  assert.ok(decoded);
  assert.equal(decoded.name, 'Kodak 2383');
  assert.deepEqual(decoded.matrix, lutMatrix(cube));
  assert.deepEqual(decoded.tables, lutTables(cube));
  assert.equal(lutNameOf(encoded), 'Kodak 2383');
  /* one compact value, not the file: three short lines */
  assert.equal(encoded.split('\n').length, 3);
});

test('decodeLut refuses what an import never writes', () => {
  assert.equal(decodeLut(''), null);
  assert.equal(decodeLut('a name only'), null);
  assert.equal(decodeLut('name\n1,2,3\n0,1'), null);
  assert.equal(decodeLut('name\n' + Array.from({ length: 12 }, () => 'nan').join(',') + '\n0,1,0,1,0,1'), null);
  assert.equal(lutNameOf(''), '');
});

/* ── the two-dimensional wheel control ── */

test('a wheel position converts between hue and strength in all four quadrants', () => {
  assert.deepEqual(huePadValue(1, 0), { hue: 0, amount: 100 });
  assert.deepEqual(huePadValue(0, -1), { hue: 90, amount: 100 });
  assert.deepEqual(huePadValue(-1, 0), { hue: 180, amount: 100 });
  assert.deepEqual(huePadValue(0, 1), { hue: 270, amount: 100 });
  assert.deepEqual(huePadValue(0, 0), { hue: 0, amount: 0 });
});

test('a wheel marker is bounded, wraps its hue, and reads back to the same position', () => {
  assert.deepEqual(huePadPoint(450, 50), huePadPoint(90, 50));
  assert.deepEqual(huePadPoint(0, 150), huePadPoint(0, 100));
  const point = huePadPoint(210, 60);
  const value = huePadValue(point.x, point.y);
  assert.ok(Math.abs(value.hue - 210) < 1e-9);
  assert.equal(value.amount, 60);
  assert.equal(huePadValue(2, 2).amount, 100);
  assert.equal(huePadValue(Number.NaN, 0).amount, 0);
});

/* ── the curves ── */

test('a hue reads as its own RGB direction around zero', () => {
  assert.deepEqual(hueTint(0), [0.5, -0.5, -0.5]);
  assert.deepEqual(hueTint(120), [-0.5, 0.5, -0.5]);
  /* 360 is 0, and negative angles wrap rather than collapse */
  assert.deepEqual(hueTint(360), hueTint(0));
  assert.deepEqual(hueTint(-120), hueTint(240));
});

test('a red shadow wheel lifts red at the bottom of the curve and leaves white alone', () => {
  const tables = wheelTables({
    shadowHue: 0, shadowAmount: 100, midHue: 0, midAmount: 0, highHue: 0, highAmount: 0,
  });
  assert.ok(tables.r[0]! > 0, 'black gains red in the shadow');
  assert.equal(tables.g[0], 0, 'green cannot go below black');
  assert.equal(tables.r[tables.r.length - 1], 1, 'white stays white');
  /* neutral wheels are the identity, so an untouched card costs no filter */
  const neutral = wheelTables({
    shadowHue: 0, shadowAmount: 0, midHue: 200, midAmount: 0, highHue: 40, highAmount: 0,
  });
  assert.ok(isIdentity(neutral.r) && isIdentity(neutral.g) && isIdentity(neutral.b));
});

test('exposure is a stop of gain and temperature is a warm/cool split', () => {
  const up = primaryTables({ temperature: 0, tint: 0, exposure: 1, contrast: 0 });
  assert.equal(up.r[8], 1, 'mid grey at +1 EV clips to white');
  assert.equal(up.g[8], 1);
  assert.equal(up.b[8], 1);

  const half = primaryTables({ temperature: 0, tint: 0, exposure: 0.5, contrast: 0 });
  /* 0.5 × √2 ≈ 0.707, still inside the curve */
  assert.ok(Math.abs(half.r[8]! - 0.7071) < 0.001, `mid grey should be 0.707, got ${half.r[8]}`);

  const warm = primaryTables({ temperature: 100, tint: 0, exposure: 0, contrast: 0 });
  assert.ok(warm.r[8]! > warm.b[8]!, 'a warm correction lifts red above blue');
  const neutral = primaryTables({ temperature: 0, tint: 0, exposure: 0, contrast: 0 });
  assert.ok(isIdentity(neutral.r) && isIdentity(neutral.g) && isIdentity(neutral.b));
});

test('contrast pivots around mid grey and saturation stays inside 0–2', () => {
  const flat = primaryTables({ temperature: 0, tint: 0, exposure: 0, contrast: -100 });
  assert.equal(flat.r[8], 0.5, 'zero contrast collapses to mid grey');
  const strong = primaryTables({ temperature: 0, tint: 0, exposure: 0, contrast: 100 });
  assert.ok(strong.r[8] === 0.5 && strong.r[0] === 0 && strong.r[16] === 1);

  assert.equal(primarySaturation({ saturation: 0 }), 1);
  assert.equal(primarySaturation({ saturation: 100 }), 2);
  assert.equal(primarySaturation({ saturation: -100 }), 0);
  assert.equal(primarySaturation({ saturation: 500 }), 2);
});

test('a table is written as the space-separated values the filter takes', () => {
  assert.equal(tableAttr([0, 0.5, 1]), '0 0.5 1');
});

/* ── the filter parts ── */

test('a neutral card produces no part at all', () => {
  assert.equal(primaryPart({}), null);
  assert.equal(wheelsPart({}), null);
  assert.equal(lutPart('', 100), null);
});

test('a graded card produces an inline SVG part the composer can insert', () => {
  const part = primaryPart({ exposure: 1 });
  assert.ok(part);
  assert.equal(part.name, 'url');
  assert.ok(part.args.startsWith('"data:image/svg+xml,'), 'a quoted data URL, as the composer expects');
  assert.ok(part.args.includes('feComponentTransfer'));
  assert.ok(!part.args.includes('feColorMatrix'), 'no saturation means no extra matrix');

  const saturated = primaryPart({ saturation: 50 });
  assert.ok(saturated?.args.includes('feColorMatrix'), 'saturation is a matrix, not a table');

  const wheel = wheelsPart({ shadowHue: 0, shadowAmount: 40 });
  assert.ok(wheel?.args.includes('feComponentTransfer'));
});

test('an imported LUT mixes back to nothing at strength zero', () => {
  const encoded = encodeLut('Identity', parsed(IDENTITY_CUBE));
  const full = lutPart(encoded, 100);
  assert.ok(full?.args.includes(`#${FX_LUT_ID}`));
  assert.ok(full?.args.includes('feColorMatrix'), 'the affine fit carries the channel mixing');
  assert.ok(full?.args.includes('feComponentTransfer'), 'the grey-axis curves follow it');
  assert.equal(lutPart(encoded, 0), null);
});

/* ── registration ── */

test('the three grading cards sit in the colour category and export by baking the preview CSS', () => {
  assert.equal(effectDefOf('color.primary')?.category, 'color');
  assert.equal(effectDefOf('color.wheels')?.category, 'color');
  assert.equal(effectDefOf('color.lut')?.category, 'color');
  assert.equal(canAddEffectTo('color.lut', 'video'), true);
  assert.equal(canAddEffectTo('color.wheels', 'audio'), false);
  /* the export runs the same CSS, so it is supported rather than "planned" */
  assert.equal(exportCapabilityOf('color.lut'), 'supported');
  assert.equal(exportCapabilityOf('color.wheels'), 'supported');
});

test('each grading wheel is one two-dimensional control with its paired strength', () => {
  const def = effectDefOf('color.wheels')!;
  const controls = def.params.filter((spec) => spec.kind === 'hue-pad');
  assert.deepEqual(controls.map((spec) => [spec.key, spec.amountKey]), [
    ['shadowHue', 'shadowAmount'], ['midHue', 'midAmount'], ['highHue', 'highAmount'],
  ]);
  for (const spec of controls) {
    const amount = def.params.find((one) => one.key === spec.amountKey);
    assert.equal(amount?.kind, 'percent');
    assert.equal(amount?.animatable, false);
    assert.equal(spec.animatable, false);
  }
});

test('a card left at its defaults writes no parameters into the document', () => {
  const field = chainToField({
    effects: [{ id: 'e1', effectId: 'color.primary', enabled: true, params: {} }],
  });
  assert.deepEqual(field?.effects[0]?.params, {});
});
