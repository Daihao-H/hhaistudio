/**
 * M3-6: the creative look's own numbers — vibrance, the faded matte, the two tints and the strength that dials them
 * all back.
 *
 * These are the contract: the preview's SVG filter, the export plan's ffmpeg string and the card's own readouts all
 * read the very same functions, so a table that is wrong here is wrong on screen and in the export file at once.
 *
 * TR-M3-6.1 lives in the middle of this file: a strength of 0 is the picture as it was, a strength of 100 is the look
 * in full, and everything between mixes monotonically.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import {
  CURVE_SAMPLES, identityTable, isIdentity,
} from './color-tables.ts';
import {
  LOOK_NEUTRAL_TINT, LOOK_TINT_GAIN, isLookColor, lookAlphaOf, lookContrast, lookHsl, lookIsNeutral, lookSaturation,
  lookStrengthOf, lookTables, lookTintBalances, lookTintOf, parseLookColor, type LookParams,
} from './look.ts';
import { FX_LOOK_ID, lookPart } from './color-filter.ts';
import { effectDefOf } from './registry.ts';
import { EFFECT_IDS } from './defaults.ts';

/** The look as it comes out of the registry: the defaults, so a test only names what it changes. */
const look = (over: Partial<LookParams> = {}): LookParams => ({
  strength: 100, vibrance: 0, fade: 0,
  shadowTint: LOOK_NEUTRAL_TINT, highlightTint: LOOK_NEUTRAL_TINT,
  ...over,
});

/** The colour wheel's own red direction (hueTint(0) is [0.5, -0.5, -0.5]) and its blue one (hueTint(240)). */
const RED_DIRECTION = 0.5;
const BLUE_DIRECTION = 0.5;

test('a tint colour is read as its channels, and anything else is no colour at all', () => {
  assert.deepEqual(parseLookColor('#ff0000'), [1, 0, 0]);
  assert.deepEqual(parseLookColor('#0a0b0c'), [10 / 255, 11 / 255, 12 / 255]);
  assert.deepEqual(parseLookColor('#abc'), [0xaa / 255, 0xbb / 255, 0xcc / 255]);
  assert.deepEqual(parseLookColor('  #FF0000  '), [1, 0, 0], 'spaces and case do not matter');
  assert.deepEqual(parseLookColor('#ff000080'), [1, 0, 0], 'an alpha does not change the colour itself');
  assert.equal(parseLookColor('red'), null, 'a named colour is not a hex colour');
  assert.deepEqual(parseLookColor('#ff00'), [1, 1, 0], 'four digits are a colour with an alpha');
  assert.equal(lookAlphaOf('#ff00'), 0, 'and that alpha is zero');
  assert.equal(parseLookColor(''), null);
  assert.equal(isLookColor('#808080'), true);
  assert.equal(isLookColor('nonsense'), false);
});

test('a colour’s own opacity is how strongly it tints', () => {
  assert.equal(lookAlphaOf('#ff0000'), 1, 'a colour without an alpha is fully opaque');
  assert.equal(lookAlphaOf('#ff000080'), 128 / 255);
  assert.equal(lookAlphaOf('#f00f'), 1);
  assert.equal(lookAlphaOf('nonsense'), 1, 'an unreadable colour has no opacity of its own');
  /* an opaque blue tints fully; a half transparent one tints half as much */
  assert.equal(lookTintOf('#0000ff').amount, 1);
  assert.ok(Math.abs(lookTintOf('#0000ff80').amount - 128 / 255) < 1e-6);
});

test('a colour reads as the wheel’s hue (red at 0°) and how colourful it is', () => {
  const red = lookHsl([1, 0, 0]);
  assert.equal(red.hue, 0);
  assert.equal(red.saturation, 1);
  const blue = lookHsl([0, 0, 1]);
  assert.equal(blue.hue, 240);
  assert.equal(blue.saturation, 1);
  const green = lookHsl([0, 1, 0]);
  assert.equal(green.hue, 120);
  /* a grey has no hue and no colour to give */
  const grey = lookHsl([0.5, 0.5, 0.5]);
  assert.equal(grey.hue, 0);
  assert.equal(grey.saturation, 0);
});

test('a neutral tint tints nothing, and a colour tints by its own saturation', () => {
  assert.deepEqual(lookTintOf(LOOK_NEUTRAL_TINT), { hue: 0, amount: 0 }, 'mid grey is the neutral tint');
  assert.deepEqual(lookTintOf('#0000ff'), { hue: 240, amount: 1 });
  /* a muted blue is less blue: its own saturation is the amount */
  assert.equal(lookTintOf('#8080ff').amount, 1, 'a light blue is fully saturated in HSL');
  assert.ok(lookTintOf('#4040c0').amount < 1, 'a darker blue is less saturated');
  assert.equal(lookTintOf('nonsense').amount, 0, 'an unreadable colour tints nothing');
});

test('the strength is the one dial everything else is scaled by', () => {
  assert.equal(lookStrengthOf(look({ strength: 0 })), 0);
  assert.equal(lookStrengthOf(look({ strength: 100 })), 1);
  assert.equal(lookStrengthOf(look({ strength: 40 })), 0.4);
  assert.equal(lookStrengthOf(look({ strength: 500 })), 1, 'it is clamped');
  assert.equal(lookStrengthOf(look({ strength: -20 })), 0);
});

test('the vibrance is a plain saturation multiplier, and the strength scales it', () => {
  assert.equal(lookSaturation(look()), 1, 'no vibrance is no change');
  assert.equal(lookSaturation(look({ vibrance: 100 })), 2, 'a full vibrance doubles the saturation');
  assert.equal(lookSaturation(look({ vibrance: -100 })), 0);
  assert.equal(lookSaturation(look({ vibrance: 100, strength: 50 })), 1.5, 'half the strength is half the effect');
  assert.equal(lookSaturation(look({ vibrance: 100, strength: 0 })), 1, 'no strength is no effect');
  assert.equal(lookSaturation(look({ vibrance: 500 })), 2, 'out-of-range numbers are clamped');
});

test('the fade draws the picture towards mid grey, exactly like eq’s contrast', () => {
  assert.equal(lookContrast(look()), 1, 'no fade is no change');
  assert.equal(lookContrast(look({ fade: 100 })), 0.5, 'a full fade halves the contrast');
  assert.equal(lookContrast(look({ fade: 100, strength: 50 })), 0.75);
  assert.equal(lookContrast(look({ fade: 100, strength: 0 })), 1, 'no strength is no fade');
  assert.equal(lookContrast(look({ fade: 500 })), 0.5, 'out-of-range numbers are clamped');
});

test('the fade lifts the blacks and sinks the whites, towards mid grey', () => {
  const tables = lookTables(look({ fade: 100 }));
  /* x = 0: (0 - 0.5) * 0.5 + 0.5 = 0.25 — the black point has risen */
  assert.equal(tables.r[0], 0.25);
  /* x = 1: (1 - 0.5) * 0.5 + 0.5 = 0.75 — the white point has fallen */
  assert.equal(tables.r[CURVE_SAMPLES - 1], 0.75);
  /* x = 0.5 is mid grey and stays exactly where it was */
  assert.equal(tables.r[8], 0.5);
  /* and the curve never turns back on itself */
  for (let i = 1; i < CURVE_SAMPLES; i += 1) {
    assert.ok(tables.r[i]! >= tables.r[i - 1]!, `the fade is monotone at ${i}`);
  }
});

test('an untouched look is the identity — an unstyled card must not paint', () => {
  const tables = lookTables(look());
  assert.deepEqual(tables.r, identityTable());
  assert.deepEqual(tables.g, identityTable());
  assert.deepEqual(tables.b, identityTable());
  assert.ok(isIdentity(tables.r) && isIdentity(tables.g) && isIdentity(tables.b));
  assert.equal(lookIsNeutral(look()), true);
  assert.equal(lookIsNeutral(look({ strength: 0 })), true, 'no strength is no look at all');
});

test('a red shadow tint lifts red in the shadows and pulls green and blue down', () => {
  const tables = lookTables(look({ shadowTint: '#ff0000' }));
  /* at black: red rises by the wheel's own gain times the red direction (0.5), the others are floored at 0 */
  assert.equal(tables.r[0], LOOK_TINT_GAIN * RED_DIRECTION);
  assert.equal(tables.g[0], 0);
  assert.equal(tables.b[0], 0);
  /* at white: the shadow zone weighs nothing, so the highlight is untouched */
  assert.equal(tables.r[CURVE_SAMPLES - 1], 1);
});

test('a blue highlight tint colours the top of the tone curve and leaves the shadows alone', () => {
  const tables = lookTables(look({ highlightTint: '#0000ff' }));
  assert.equal(tables.r[0], 0, 'the shadow zone is untouched');
  assert.equal(tables.b[CURVE_SAMPLES - 1], 1, 'blue is already at the top');
  assert.equal(tables.r[CURVE_SAMPLES - 1], 1 - LOOK_TINT_GAIN * BLUE_DIRECTION, 'red is pulled back at the top');
});

test('the tint balances are colorbalance’s own -1…1 numbers', () => {
  const neutral = lookTintBalances(look());
  assert.deepEqual(neutral.shadows, [0, 0, 0]);
  assert.deepEqual(neutral.highlights, [0, 0, 0]);
  const red = lookTintBalances(look({ shadowTint: '#ff0000' }));
  assert.ok(red.shadows[0]! > 0, 'red rises in the shadows');
  assert.ok(red.shadows[1]! < 0 && red.shadows[2]! < 0, 'green and blue fall');
  for (const value of [...red.shadows, ...red.highlights]) {
    assert.ok(value >= -1 && value <= 1, 'colorbalance takes -1…1');
  }
  /* the strength scales them, exactly like the preview's table */
  const half = lookTintBalances(look({ shadowTint: '#ff0000', strength: 50 }));
  assert.equal(half.shadows[0], Number((red.shadows[0]! / 2).toFixed(6)));
});

test('TR-M3-6.1: strength 0 is the picture as it was, and 100 is the look in full', () => {
  const full = look({ vibrance: 60, fade: 40, shadowTint: '#ff0000', highlightTint: '#0000ff' });
  const half = look({ ...full, strength: 50 });
  const none = look({ ...full, strength: 0 });

  /* strength 0 changes nothing at all */
  assert.equal(lookIsNeutral(none), true);
  assert.deepEqual(lookTables(none), lookTables(look()));
  assert.equal(lookSaturation(none), 1);
  assert.equal(lookContrast(none), 1);
  assert.deepEqual(lookTintBalances(none).shadows, [0, 0, 0]);

  /* strength 100 is the full amount: the fade reaches its own contrast, the tint its own gain */
  assert.equal(lookSaturation(full), 1.6);
  assert.equal(lookContrast(full), 0.8);
  assert.equal(lookTintBalances(full).shadows[0], LOOK_TINT_GAIN * RED_DIRECTION);

  /* and everything between mixes monotonically: half the strength is half the effect */
  assert.equal(lookSaturation(half), 1.3);
  assert.equal(lookContrast(half), 0.9);
  assert.equal(lookTintBalances(half).shadows[0], Number((LOOK_TINT_GAIN * RED_DIRECTION / 2).toFixed(6)));
});

test('TR-M3-6.1: the strength moves the picture towards the untouched one, step by step', () => {
  const params = { vibrance: 80, fade: 60, shadowTint: '#ff0000' };
  const distance = (strength: number): number => {
    const tables = lookTables(look({ ...params, strength }));
    /* how far the red channel of the darkest sample sits from black */
    return tables.r[0]!;
  };
  let previous = -1;
  for (const strength of [0, 20, 40, 60, 80, 100]) {
    const value = distance(strength);
    assert.ok(value >= previous, `strength ${strength} is at least as strong as the one before`);
    previous = value;
  }
  assert.equal(distance(0), 0, 'the picture is untouched at strength 0');
});

test('the card’s SVG part is one filter, and it carries no parenthesis for the CSS splitter', () => {
  const part = lookPart({ strength: 100, vibrance: 30, fade: 20, shadowTint: '#ff0000', highlightTint: '#8080ff' });
  assert.ok(part, 'a look with something in it is a filter part');
  assert.equal(part!.name, 'url');
  assert.ok(part!.args.includes(FX_LOOK_ID), 'the part carries its own filter id');
  assert.ok(part!.args.includes('feColorMatrix'), 'the vibrance is a saturation matrix');
  assert.ok(part!.args.includes('feComponentTransfer'), 'the fade and the tints are one transfer');
  /* the data URL's SVG must not contain a bracket that clip-look's balanced splitter could read as a CSS call */
  const svg = decodeURIComponent(part!.args.replace(/^"|"$/g, ''));
  assert.ok(!svg.includes('('), 'no opening parenthesis in the generated SVG');
  assert.ok(!svg.includes(')'), 'no closing parenthesis in the generated SVG');
});

test('a look that changes nothing is no part at all', () => {
  assert.equal(lookPart({ strength: 100, vibrance: 0, fade: 0, shadowTint: '#808080', highlightTint: '#808080' }), null);
  assert.equal(lookPart({ strength: 0, vibrance: 80, fade: 60 }), null, 'strength 0 is the picture as it was');
});

test('the registered card carries the five parameters, and every one of them refuses a keyframe', () => {
  const def = effectDefOf(EFFECT_IDS.lookCreative)!;
  assert.ok(def, 'the look is a registered effect');
  assert.equal(def.category, 'color');
  assert.deepEqual(def.params.map((spec) => spec.key), ['strength', 'vibrance', 'fade', 'shadowTint', 'highlightTint']);
  for (const spec of def.params) {
    assert.equal(spec.animatable, false, `${spec.key} opts out of animation explicitly`);
  }
  assert.equal(def.export.baked, 'css', 'the export bakes the preview’s own CSS');
});
