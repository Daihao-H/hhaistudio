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
  CURVE_SAMPLES, colorPointsOf, huePadPoint, huePadValue, hueTint, identityTable, isIdentity, primarySaturation, primaryTables, tableAttr, wheelTables,
} from './color-tables.ts';
import { decodeLut, encodeLut, lutMatrix, lutNameOf, lutTables, parseCube, type CubeLut } from './lut.ts';
import { curvesPart, FX_HSL_ID, FX_LUT_ID, hslPart, lutPart, primaryPart, wheelsPart } from './color-filter.ts';
import { hslSecondaryFrom, selectionProfileOf } from './hsl-select.ts';
import { canAddEffectTo } from './catalog.ts';
import { exportAdapterOf, exportCapabilityOf } from './export-map.ts';
import { EFFECT_IDS, defaultOf } from './defaults.ts';
import { isAnimatableParam } from './keyframes.ts';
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

/* ── M3-2: the per-zone luma ── */

test('M3-2: neutral luma on every wheel is exactly the identity', () => {
  const base = { shadowHue: 0, shadowAmount: 0, midHue: 0, midAmount: 0, highHue: 0, highAmount: 0 };
  const omitted = wheelTables(base);
  const explicit = wheelTables({ ...base, shadowLuma: 0, midLuma: 0, highLuma: 0 });
  assert.deepEqual(omitted, explicit, 'an older card without the luma keys grades identically');
  assert.ok(isIdentity(omitted.r) && isIdentity(omitted.g) && isIdentity(omitted.b));
});

test('M3-2: luma lifts its own zone only, on every channel alike', () => {
  const base = { shadowHue: 0, shadowAmount: 0, midHue: 0, midAmount: 0, highHue: 0, highAmount: 0 };
  const neutral = wheelTables(base);
  const shadows = wheelTables({ ...base, shadowLuma: 100 });
  /* the shadow weight is (1-x)², so the lift is strongest at black and vanishes at white */
  assert.ok(shadows.r[0]! > neutral.r[0]!, 'black is lifted');
  assert.equal(shadows.r[0], shadows.g[0], 'luma is brightness, not colour: the same on every channel');
  assert.equal(shadows.r[0], shadows.b[0]);
  assert.equal(shadows.r[16], 1, 'white is outside the shadow zone');

  const highs = wheelTables({ ...base, highLuma: 100 });
  assert.ok(highs.r[16]! >= 1, 'a full highlight luma clips at white');
  assert.equal(highs.r[0], 0, 'black is outside the highlight zone');

  const negative = wheelTables({ ...base, midLuma: -100 });
  assert.ok(negative.r[8]! < neutral.r[8]!, 'a negative luma sinks its zone');
});

test('M3-2: luma adds to the tint and the result stays inside 0–1', () => {
  const base = { shadowHue: 0, shadowAmount: 100, midHue: 0, midAmount: 0, highHue: 0, highAmount: 0 };
  const tintOnly = wheelTables(base);
  const both = wheelTables({ ...base, shadowLuma: 100 });
  assert.ok(both.r[0]! > tintOnly.r[0]!, 'the luma adds on top of the tint');
  /* even the most extreme settings cannot leave the table's own range */
  const extreme = wheelTables({
    shadowHue: 0, shadowAmount: 100, midHue: 180, midAmount: 100, highHue: 0, highAmount: 100,
    shadowLuma: 100, midLuma: 100, highLuma: 100,
  });
  for (const table of [extreme.r, extreme.g, extreme.b]) {
    for (const value of table) assert.ok(value >= 0 && value <= 1, `a sample stays in 0…1, got ${value}`);
  }
  const sunk = wheelTables({
    shadowHue: 0, shadowAmount: 0, midHue: 0, midAmount: 0, highHue: 0, highAmount: 0,
    shadowLuma: -100, midLuma: -100, highLuma: -100,
  });
  for (const table of [sunk.r, sunk.g, sunk.b]) {
    for (const value of table) assert.ok(value >= 0 && value <= 1, `a sunk sample stays in 0…1, got ${value}`);
  }
});

test('M3-2: a luma alone writes a filter part; all-neutral still writes none', () => {
  assert.equal(wheelsPart({ shadowLuma: 0, midLuma: 0, highLuma: 0 }), null);
  const lifted = wheelsPart({ shadowLuma: 40 });
  assert.ok(lifted, 'a luma is a real picture change');
  assert.ok(lifted!.args.includes('feComponentTransfer'));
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

/* ── M3-1: input levels, the two-sided tone split, and the export contract ── */

test('M3-1: colour points clamp to range and never let the white fall below the black', () => {
  assert.deepEqual(colorPointsOf(0, 1), { black: 0, white: 1 });
  assert.deepEqual(colorPointsOf(0.2, 0.8), { black: 0.2, white: 0.8 });
  /* a hand-edited document may write the white under the black; both are clamped and reordered */
  assert.deepEqual(colorPointsOf(0.8, 0.2), { black: 0.8, white: 0.81 });
  assert.deepEqual(colorPointsOf(2, -1), { black: 0.9, white: 0.91 });
  assert.deepEqual(colorPointsOf(-1, 5), { black: 0, white: 1 });
});

test('M3-1: neutral input levels and a zero tone split are exactly the identity', () => {
  const neutral = primaryTables({ temperature: 0, tint: 0, exposure: 0, contrast: 0 });
  const explicit = primaryTables({
    temperature: 0, tint: 0, exposure: 0, contrast: 0,
    blackPoint: 0, whitePoint: 1, highlight: 0, shadow: 0,
  });
  assert.deepEqual(neutral, explicit, 'an older card without the new keys grades identically');
  assert.ok(isIdentity(neutral.r) && isIdentity(neutral.g) && isIdentity(neutral.b));
});

test('M3-1: lifting the black point crushes everything below it, with white still pinned', () => {
  const lifted = primaryTables({
    temperature: 0, tint: 0, exposure: 0, contrast: 0,
    blackPoint: 0.5, whitePoint: 1,
  });
  assert.equal(lifted.r[0], 0, 'source black stays black');
  assert.equal(lifted.r[4], 0, 'a source at 0.25 is below the new black, so it clips');
  assert.equal(lifted.r[8], 0, 'mid grey lands exactly on the lifted black');
  assert.equal(lifted.r[16], 1, 'source white stays white');
  assert.ok(lifted.r[12]! > 0 && lifted.r[12]! < 1, 'the range between black and white is remapped');
});

test('M3-1: highlights and shadows bend their own end of the curve', () => {
  const base = { temperature: 0, tint: 0, exposure: 0, contrast: 0 };
  const neutral = primaryTables(base);
  const high = primaryTables({ ...base, highlight: 100 });
  const low = primaryTables({ ...base, shadow: 100 });
  assert.ok(high.r[12]! > neutral.r[12]!, 'highlights lift the bright end');
  assert.equal(high.r[0], 0, 'highlights leave black alone');
  assert.ok(low.r[4]! > neutral.r[4]!, 'shadows lift the dark end');
  assert.equal(low.r[16], 1, 'shadows leave white alone');
  /* a negative split pulls the respective end down */
  const cut = primaryTables({ ...base, highlight: -100 });
  assert.ok(cut.r[12]! < neutral.r[12]!, 'a negative highlight darkens the bright end');
});

test('M3-1: a non-neutral level writes a filter part; all-neutral still writes none', () => {
  assert.equal(primaryPart({ blackPoint: 0, whitePoint: 1, highlight: 0, shadow: 0 }), null);
  const lifted = primaryPart({ blackPoint: 0.3 });
  assert.ok(lifted, 'a lifted black point is a real picture change');
  assert.ok(lifted!.args.includes('feComponentTransfer'));
  assert.ok(primaryPart({ highlight: 40 })?.args.includes('feComponentTransfer'));
});

test('M3-1: the primary correction keeps its CSS-baked export adapter, never an ffmpeg one', () => {
  /* every new parameter is registered with a neutral default, so an old card reads them without a migration */
  assert.equal(defaultOf(EFFECT_IDS.colorPrimary, 'blackPoint'), 0);
  assert.equal(defaultOf(EFFECT_IDS.colorPrimary, 'whitePoint'), 1);
  assert.equal(defaultOf(EFFECT_IDS.colorPrimary, 'highlight'), 0);
  assert.equal(defaultOf(EFFECT_IDS.colorPrimary, 'shadow'), 0);
  const def = effectDefOf(EFFECT_IDS.colorPrimary)!;
  for (const key of ['blackPoint', 'whitePoint', 'highlight', 'shadow']) {
    assert.ok(def.params.some((spec) => spec.key === key), `${key} is an editable control`);
  }
  /* the pixel truth is the preview CSS; export bakes that same CSS rather than running ffmpeg steps */
  const adapter = exportAdapterOf(EFFECT_IDS.colorPrimary);
  assert.equal(adapter.supported, true);
  assert.equal(adapter.baked, 'css', 'cssBaked, not ffmpegExport');
  assert.equal(exportCapabilityOf(EFFECT_IDS.colorPrimary), 'supported');
});

/* ── M3-3: the four grading curves ── */

test('M3-3: neutral curves write no part; a graded curve writes the same inline SVG', () => {
  assert.equal(curvesPart({}), null, 'an untouched card has no filter at all');
  assert.equal(curvesPart({ master: '', red: '', green: '', blue: '' }), null,
    'explicitly empty curves are still neutral');
  const part = curvesPart({ master: '0/0 0.5/0.8 1/1' })!;
  assert.ok(part, 'a real curve is a picture change');
  assert.equal(part.name, 'url');
  assert.ok(part.args.startsWith('"data:image/svg+xml,'), 'a quoted data URL, as the composer expects');
  assert.ok(part.args.includes('feComponentTransfer'), 'the table is read by feComponentTransfer');
  /* bracket-balancing cut in clip-look.ts counts parentheses: the generated SVG must not contain any */
  assert.ok(!part.args.includes('(') && !part.args.includes(')'), 'no parentheses in the encoded SVG');
  assert.equal(curvesPart({ red: '0/0 1/1' }), null, 'a hand-written diagonal is the identity');
});

test('M3-3: the curves card keeps neutral defaults and a CSS-baked export', () => {
  const def = effectDefOf(EFFECT_IDS.colorCurves)!;
  assert.equal(def.category, 'color');
  assert.equal(def.params.length, 4, 'master, red, green and blue');
  for (const key of ['master', 'red', 'green', 'blue']) {
    assert.equal(defaultOf(EFFECT_IDS.colorCurves, key), '', `${key} defaults to no curve`);
    const spec = def.params.find((one) => one.key === key)!;
    assert.equal(spec.kind, 'curve', `${key} is a curve, not a slider`);
    assert.equal(isAnimatableParam(spec), false, 'the curve kind is refused by the keyframe engine');
  }
  const adapter = exportAdapterOf(EFFECT_IDS.colorCurves);
  assert.equal(adapter.supported, true);
  assert.equal(adapter.baked, 'css', 'cssBaked, never an ffmpeg export');
  assert.equal(exportCapabilityOf(EFFECT_IDS.colorCurves), 'supported');
});

/* ── M3-4: the hue-saturation target ── */

test('M3-4: a neutral HSL target writes no part; a real shift writes a parenthesis-free SVG', () => {
  /* a card left at its defaults, strength 0, or an empty sat band are all no-ops */
  assert.equal(hslPart({}), null, 'defaults change nothing');
  assert.equal(hslPart({ strength: 0, shiftHue: 30 }), null, 'zero strength selects nothing');
  assert.equal(hslPart({ satMin: 80, satMax: 20, shiftHue: 30 }), null, 'an empty band selects nothing');
  assert.equal(hslPart({ hueCenter: 120, hueWidth: 40, satMin: 20, satMax: 80 }), null, 'no shift is no picture change');

  const part = hslPart({ hueCenter: 120, shiftHue: 20, shiftSat: 10 })!;
  assert.ok(part, 'a hue shift is a real picture change');
  assert.equal(part.name, 'url');
  assert.ok(part.args.startsWith('"data:image/svg+xml,'), 'a quoted data URL, as the composer expects');
  assert.ok(part.args.includes('feColorMatrix'), 'the hue/sat shift and the projection are matrices');
  assert.ok(part.args.includes('feFuncA'), 'the band is a 17-point alpha table');
  assert.ok(part.args.includes('feComposite'), 'the selection is blended over the source');
  assert.ok(part.args.includes(FX_HSL_ID), 'the unique filter id is referenced');
  /* clip-look.ts splits on balanced parentheses: the encoded SVG must carry none */
  assert.ok(!part.args.includes('(') && !part.args.includes(')'), 'no parentheses in the encoded SVG');
  /* a 3D LUT (17³) would be ~88 KB; this plane must stay tiny */
  assert.ok(part.args.length < 1500, `the data URL stays small, got ${part.args.length}`);
});

/* ── M3-5 fix: the lightness band reaches the CSS-baked preview ── */

/** The alpha table the encoded SVG carries, read back out of the part. */
const hslTableOf = (args: string): number[] => {
  const match = /tableValues='([^']+)'/.exec(args);
  assert.ok(match, 'the part carries an alpha table');
  return match![1]!.split(' ').map(Number);
};

/**
 * I-M3-5-02, **consistency gate (preview half)**: `lMin`/`lMax`/`lSoft` change the SVG the preview bakes. Before the
 * fix the three scalars were read by nobody: `L=0–100` and `L=60–80` produced byte-identical parts, so the mask and
 * the picture could contradict each other.
 */
test('M3-5 fix I-M3-5-02: the lightness band changes the preview SVG and the table it paints', () => {
  const wide = hslPart({ hueCenter: 0, shiftHue: 60, lMin: 0, lMax: 100, lSoft: 0 })!;
  const narrow = hslPart({ hueCenter: 0, shiftHue: 60, lMin: 60, lMax: 80, lSoft: 0 })!;
  assert.ok(wide && narrow, 'a real shift writes a part');
  assert.notEqual(wide.args, narrow.args, 'the two lightness bands write different SVGs');
  assert.notDeepEqual(hslTableOf(wide.args), hslTableOf(narrow.args), 'and different alpha tables');
  /* an empty lightness band selects nothing, so it is no picture change at all */
  assert.equal(hslPart({ hueCenter: 0, shiftHue: 60, lMin: 80, lMax: 20 }), null, 'an empty L band writes no part');
  /* a band that covers the whole ramp leaves the ordinary preview alone */
  const neutral = hslPart({ hueCenter: 0, shiftHue: 60, lMin: 0, lMax: 100, lSoft: 0 })!;
  const plain = hslPart({ hueCenter: 0, shiftHue: 60 })!;
  assert.equal(neutral.args, plain.args, 'a full lightness band is the plain preview');
});

test('M3-5 fix: the preview paints the selection profile, the very profile the mask diagram draws', () => {
  const params = {
    hueCenter: 0, hueWidth: 30, hueSoft: 8, satMin: 40, satMax: 100, satSoft: 0,
    strength: 100, shiftHue: 20, shiftSat: 0, lMin: 20, lMax: 100, lSoft: 0,
  };
  const sel = hslSecondaryFrom((key) => params[key as keyof typeof params] ?? Number.NaN);
  const part = hslPart(params)!;
  assert.ok(part, 'a real shift writes a part');
  const table = hslTableOf(part.args);
  const profile = selectionProfileOf(sel);
  assert.equal(table.length, profile.length, 'the preview table has the profile resolution');
  for (let i = 0; i < table.length; i += 1) {
    assert.equal(table[i], profile[i], `sample ${i} is the profile`);
  }
});

test('M3-4/M3-5: the HSL card is registered with fourteen non-animatable numbers and a CSS-baked export', () => {
  const def = effectDefOf(EFFECT_IDS.colorHsl)!;
  assert.equal(def.category, 'color');
  const keys = [
    'hueCenter', 'hueWidth', 'hueSoft', 'satMin', 'satMax', 'satSoft', 'strength', 'shiftHue', 'shiftSat',
    'lMin', 'lMax', 'lSoft', 'denoiseLuma', 'denoiseChroma',
  ];
  assert.deepEqual(def.params.map((spec) => spec.key), keys, 'fourteen parameters in the documented order');
  for (const key of keys) {
    const spec = def.params.find((one) => one.key === key)!;
    assert.equal(typeof spec.default, 'number', `${key} has a numeric default from defaults.ts`);
    /* unlike M3-3's curve kind, these are all bounded numbers that WOULD animate by default — each opts out */
    assert.equal(spec.animatable, false, `${key} explicitly refuses animation`);
    assert.equal(isAnimatableParam(spec), false, `${key} is refused by the keyframe engine`);
  }
  const adapter = exportAdapterOf(EFFECT_IDS.colorHsl);
  assert.equal(adapter.supported, true);
  assert.equal(adapter.baked, 'css', 'cssBaked, never an ffmpeg export');
  assert.equal(exportCapabilityOf(EFFECT_IDS.colorHsl), 'supported');
});
