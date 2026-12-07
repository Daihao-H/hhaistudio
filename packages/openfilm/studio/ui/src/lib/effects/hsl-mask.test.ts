/**
 * M3-5: the black/white mask, checked against the very selector it draws. The decisive assertion is that every table
 * value *is* `selectionMaskOf` of the colour that table sample stands for — the diagram cannot drift from the grade.
 * The encoded SVG is scanned for parentheses because `clip-look.ts` splits filter lists on balanced parentheses.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hslSecondaryFrom, rampColorOf, selectionMaskOf, selectionProfileOf, type HslSecondary,
} from './hsl-select.ts';
import { hslPart } from './color-filter.ts';
import { FX_HSL_MASK_ID, MASK_SAMPLES, hslMaskPart, maskRampColor, maskTableOf } from './hsl-mask.ts';

const selection = (over: Record<string, number> = {}): HslSecondary => hslSecondaryFrom((key) => {
  const defaults: Record<string, number> = {
    hueCenter: 0, hueWidth: 30, hueSoft: 8, satMin: 40, satMax: 100, satSoft: 0,
    strength: 100, shiftHue: 0, shiftSat: 0, lMin: 20, lMax: 100, lSoft: 0,
  };
  return Object.prototype.hasOwnProperty.call(over, key) ? over[key]! : defaults[key] ?? Number.NaN;
});

test('M3-5 maskTableOf is 17 binary values, each equal to selectionMaskOf of its ramp colour', () => {
  const sel = selection();
  const table = maskTableOf(sel);
  assert.equal(table.length, MASK_SAMPLES);
  for (let i = 0; i < MASK_SAMPLES; i += 1) {
    const t = i / (MASK_SAMPLES - 1);
    assert.equal(table[i], selectionMaskOf(maskRampColor(t, sel), sel), `sample ${i} agrees with the selector`);
    assert.ok(table[i] === 0 || table[i] === 1, `sample ${i} is binary`);
  }
  assert.equal(table[0], 0, 'grey at the ramp start is never selected');
  assert.equal(table[MASK_SAMPLES - 1], 1, 'the saturated target hue is selected');
});

test('M3-5 the ramp moves from the L-band midpoint grey towards the target hue', () => {
  const sel = selection({ hueCenter: 120 });
  const start = maskRampColor(0, sel);
  const end = maskRampColor(1, sel);
  assert.deepEqual(start, [0.6, 0.6, 0.6], 'midpoint of an L band of 20–100 percent');
  assert.deepEqual(end, [0, 1, 0], 'a fully saturated green');
});

test('M3-5 hslMaskPart is null for a selection that selects nothing', () => {
  assert.equal(hslMaskPart(selection({ strength: 0 })), null, 'zero strength');
  assert.equal(hslMaskPart(selection({ satMin: 80, satMax: 20 })), null, 'empty chroma band');
  assert.equal(hslMaskPart(selection({ lMin: 80, lMax: 20 })), null, 'empty L band');
});

test('M3-5 the mask SVG is a self-contained drawing with an opaque black and white output', () => {
  const part = hslMaskPart(selection())!;
  assert.ok(part, 'a real selection writes a mask');
  assert.equal(part.name, 'url');
  assert.ok(part.args.startsWith('"data:image/svg+xml,'), 'a quoted data URL');
  assert.ok(part.args.includes('feColorMatrix'), 'projection and grey conversion are matrices');
  assert.ok(part.args.includes('feFuncA'), 'the binary band is a table');
  assert.ok(part.args.includes(FX_HSL_MASK_ID), 'the unique filter id is referenced');
  /* I-M3-5-05: the old SVG was a bare `<filter>` definition, which a browser rasterises as nothing at all */
  assert.ok(part.args.includes('rect'), 'the SVG carries a source graphic of its own');
  assert.ok(part.args.includes('linearGradient'), 'and that graphic is the selection ramp');
  /* the old `feComposite operator='in'` made "not selected" transparent; unselected must be black */
  assert.ok(!part.args.includes('feComposite'), 'nothing is clipped away: unselected is black, not transparent');
  assert.ok(!part.args.includes('(') && !part.args.includes(')'), 'no parentheses for clip-look.ts to miscount');
  assert.ok(part.args.length < 1500, `the data URL stays small, got ${part.args.length}`);
});

/**
 * I-M3-5-02, **consistency gate (mask half)**: the diagram and the picture preview read one profile, so the mask can
 * never say "not selected" while the picture says otherwise.
 */
test('M3-5 fix I-M3-5-02: the mask diagram is the picture profile, decided', () => {
  const params = {
    hueCenter: 0, hueWidth: 30, hueSoft: 8, satMin: 40, satMax: 100, satSoft: 0,
    strength: 100, shiftHue: 20, shiftSat: 0, lMin: 20, lMax: 100, lSoft: 0,
  };
  const sel = hslSecondaryFrom((key) => params[key as keyof typeof params] ?? Number.NaN);
  const profile = selectionProfileOf(sel);
  assert.deepEqual(
    maskTableOf(sel),
    profile.map((value) => (value >= 0.5 ? 1 : 0)),
    'the mask table is the profile at the half-way mark',
  );
  const part = hslPart(params)!;
  const match = /tableValues='([^']+)'/.exec(part.args);
  assert.ok(match, 'the preview part carries an alpha table');
  assert.deepEqual(
    match![1]!.split(' ').map(Number),
    profile,
    'and the preview paints the very same profile',
  );
  /* and the lightness band moves both of them together */
  const narrow = hslSecondaryFrom((key) => (key === 'lMin' ? 60 : key === 'lMax' ? 80 : params[key as keyof typeof params] ?? Number.NaN));
  assert.notDeepEqual(maskTableOf(narrow), maskTableOf(sel), 'the mask follows the lightness band');
  assert.notDeepEqual(selectionProfileOf(narrow), profile, 'and so does the preview');
});

test('M3-5 the mask diagram agrees with the five typical colour samples', () => {
  const sel = selection();
  const samples: [readonly [number, number, number], 0 | 1][] = [
    [[1, 0, 0], 1],
    [[0, 1, 0], 0],
    [[0, 0, 1], 0],
    [[128 / 255, 128 / 255, 128 / 255], 0],
    [[250 / 255, 250 / 255, 248 / 255], 0],
  ];
  for (const [rgb, expected] of samples) assert.equal(selectionMaskOf(rgb, sel), expected);
});

/**
 * Q-M3 I-1: the diagram and the picture must project with **one** direction. Both read `hueProjectionOf`, so a later
 * writer cannot normalise only its own half and put the two back out of step. The raw cosine direction at 200° read
 * 0.8818 on a saturated pixel, which is what slid the band along the ramp; the normalised one reads 1.
 */
test('Q-M3 I-1: the mask and the preview write the same normalised projection row', () => {
  const params = {
    hueCenter: 200, hueWidth: 30, hueSoft: 8, satMin: 40, satMax: 100, satSoft: 0,
    strength: 100, shiftHue: 20, shiftSat: 0, lMin: 20, lMax: 100, lSoft: 0,
  };
  const sel = hslSecondaryFrom((key) => params[key as keyof typeof params] ?? Number.NaN);
  const rowOf = (args: string): number[] => {
    const match = /values='([^']+)'/.exec(args);
    assert.ok(match, 'the part carries a colour matrix');
    return match![1]!.split(' ').slice(15, 18).map(Number);
  };
  const maskRow = rowOf(hslMaskPart(sel)!.args);
  assert.deepEqual(maskRow, rowOf(hslPart(params)!.args), 'one direction, two writers');
  const saturated = rampColorOf(1, sel);
  const projected = maskRow[0]! * saturated[0] + maskRow[1]! * saturated[1] + maskRow[2]! * saturated[2];
  assert.ok(Math.abs(projected - 1) < 1e-5, `a saturated 200° pixel projects to ${projected}, not 1`);
});
