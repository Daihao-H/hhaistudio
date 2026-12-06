/**
 * M3-5: the black/white mask, checked against the very selector it draws. The decisive assertion is that every table
 * value *is* `selectionMaskOf` of the colour that table sample stands for — the diagram cannot drift from the grade.
 * The encoded SVG is scanned for parentheses because `clip-look.ts` splits filter lists on balanced parentheses.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hslSecondaryFrom, selectionMaskOf, type HslSecondary,
} from './hsl-select.ts';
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

test('M3-5 the mask SVG uses the colour-key idiom and carries no parentheses', () => {
  const part = hslMaskPart(selection())!;
  assert.ok(part, 'a real selection writes a mask');
  assert.equal(part.name, 'url');
  assert.ok(part.args.startsWith('"data:image/svg+xml,'), 'a quoted data URL');
  assert.ok(part.args.includes('feColorMatrix'), 'projection and grey conversion are matrices');
  assert.ok(part.args.includes('feFuncA'), 'the binary band is a table');
  assert.ok(part.args.includes('feComposite'), 'the diagram is clipped to the source alpha');
  assert.ok(part.args.includes(FX_HSL_MASK_ID), 'the unique filter id is referenced');
  assert.ok(!part.args.includes('(') && !part.args.includes(')'), 'no parentheses for clip-look.ts to miscount');
  assert.ok(part.args.length < 1500, `the data URL stays small, got ${part.args.length}`);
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
