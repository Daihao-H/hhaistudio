import { test } from 'node:test';
import assert from 'node:assert/strict';
import './builtins.ts';
import {
  booleanParam, clampParam, normalizeParams, numberParam, paramsForWrite, paramsWithDefaults,
  percentToFactor, stringParam,
} from './params.ts';
import { effectDefOf } from './registry.ts';
import { EFFECT_IDS } from './defaults.ts';
import type { EffectDef, EffectInstance } from './model.ts';

const def: EffectDef = {
  id: 'test.params',
  category: 'adjust',
  title: 'effects.test.title',
  params: [
    { key: 'amount', label: 'effects.param.amount', kind: 'percent', min: -100, max: 100, step: 5, default: 0 },
    { key: 'mode', label: 'effects.param.mode', kind: 'enum', default: 'a', options: [{ value: 'a', label: 'a' }, { value: 'b', label: 'b' }] },
    { key: 'color', label: 'effects.param.color', kind: 'color', default: '#ffffff' },
    { key: 'on', label: 'effects.param.on', kind: 'boolean', default: false },
  ],
  preview: { supported: false, toPreview: () => null },
  export: { supported: false, toExport: () => null },
};

const inst = (params: Record<string, number | string | boolean>): EffectInstance =>
  ({ id: 'i', effectId: def.id, params, enabled: true });

test('numeric params are clamped to the range and snapped to the step', () => {
  assert.equal(clampParam(180, def.params[0]!), 100);
  assert.equal(clampParam(-180, def.params[0]!), -100);
  assert.equal(clampParam(17, def.params[0]!), 15);
  assert.equal(clampParam('20', def.params[0]!), 20);
  assert.equal(clampParam('nonsense', def.params[0]!), 0);
  assert.equal(clampParam(8, { key: 'x', label: 'x', kind: 'number', min: 2, max: 9, step: 2, default: 2 }), 8);
});

test('enums, colors and booleans fall back to the declared default when unreadable', () => {
  assert.equal(clampParam('b', def.params[1]!), 'b');
  assert.equal(clampParam('c', def.params[1]!), 'a');
  assert.equal(clampParam('  #123456  ', def.params[2]!), '#123456');
  assert.equal(clampParam('', def.params[2]!), '#ffffff');
  assert.equal(clampParam(true, def.params[3]!), true);
  assert.equal(clampParam('true', def.params[3]!), true);
  assert.equal(clampParam(7, def.params[3]!), false);
});

test('color specs apply their validator across reading and writing', () => {
  const validated: EffectDef = {
    ...def,
    params: def.params.map((spec) => spec.key === 'color'
      ? { ...spec, validateColor: (value) => /^#[\da-f]{6}$/i.test(value) }
      : spec),
  };
  const invalid = inst({ color: 'not-a-color' });
  const valid = inst({ color: ' #123456 ' });
  assert.equal(clampParam('not-a-color', validated.params[2]!), '#ffffff');
  assert.equal(normalizeParams(invalid.params, validated).color, '#ffffff');
  assert.equal(paramsWithDefaults(invalid, validated).color, '#ffffff');
  assert.deepEqual(paramsForWrite(invalid, validated), {});
  assert.equal(paramsForWrite(valid, validated).color, '#123456');
});

test('only non-default params are written; unknown keys survive in deterministic order', () => {
  assert.deepEqual(paramsForWrite(inst({ amount: 0, mode: 'a', color: '#ffffff', on: false }), def), {});
  assert.deepEqual(paramsForWrite(inst({ amount: 15, mode: 'b', extra: 1, zzz: true }), def), {
    amount: 15, mode: 'b', extra: 1, zzz: true,
  });
  assert.deepEqual(Object.keys(normalizeParams({ zzz: true, amount: 20, extra: 1 }, def)), ['amount', 'extra', 'zzz']);
});

test('reading fills defaults, and helpers coerce safely', () => {
  assert.deepEqual(paramsWithDefaults(inst({ amount: 10 }), def), {
    amount: 10, mode: 'a', color: '#ffffff', on: false,
  });
  assert.equal(numberParam({ amount: 3 }, 'amount', 9), 3);
  assert.equal(numberParam({ amount: 'x' }, 'amount', 9), 9);
  assert.equal(stringParam({ mode: 'b' }, 'mode', 'a'), 'b');
  assert.equal(booleanParam({ on: true }, 'on'), true);
  assert.equal(percentToFactor(20), 1.2);
});

test('M3-2: wheel luma is clamped to its -100…100 range and snapped to whole steps', () => {
  const wheel = effectDefOf(EFFECT_IDS.colorWheels)!;
  for (const key of ['shadowLuma', 'midLuma', 'highLuma']) {
    const spec = wheel.params.find((one) => one.key === key)!;
    assert.equal(spec.kind, 'number', `${key} is a plain number, not a new control kind`);
    assert.equal(spec.min, -100);
    assert.equal(spec.max, 100);
    assert.equal(spec.step, 1);
    assert.equal(spec.default, 0);
    assert.equal(clampParam(500, spec), 100, `${key} clamps at its maximum`);
    assert.equal(clampParam(-500, spec), -100, `${key} clamps at its minimum`);
    assert.equal(clampParam(12.6, spec), 13, `${key} snaps to a whole step`);
    assert.equal(clampParam('nonsense', spec), 0, `${key} falls back to its neutral default`);
  }
});

test('M3-3: a curve string is kept verbatim; a malformed one falls back to the empty default', () => {
  const curves = effectDefOf(EFFECT_IDS.colorCurves)!;
  const spec = curves.params.find((one) => one.key === 'master')!;
  assert.equal(spec.kind, 'curve', 'a curve is its own parameter kind');
  assert.equal(spec.default, '');
  const valid = '0/0 0.5/0.8 1/1';
  assert.equal(clampParam(valid, spec), valid, 'a legal curve survives unchanged');
  assert.equal(clampParam(`  ${valid}  `, spec), valid, 'surrounding whitespace is trimmed, points are not rewritten');
  assert.equal(clampParam('', spec), '', 'the empty string means no curve and is legal');
  assert.equal(clampParam('garbage', spec), '', 'a malformed string falls back to the default');
  assert.equal(clampParam('2/0 1/1', spec), '', 'coordinates outside the unit square are rejected');
  assert.equal(clampParam(42, spec), '', 'a non-string never becomes a curve');
});

test('M3-3: curves read and write through the same default-aware helpers', () => {
  const curves = effectDefOf(EFFECT_IDS.colorCurves)!;
  const valid = '0/0 0.25/0.1 1/1';
  const instance: EffectInstance = {
    id: 'c', effectId: EFFECT_IDS.colorCurves, enabled: true,
    params: { master: valid, red: 'garbage' },
  };
  assert.deepEqual(paramsWithDefaults(instance, curves), {
    master: valid, red: '', green: '', blue: '',
  }, 'missing channels read as empty and a bad one reads as empty');
  assert.deepEqual(paramsForWrite(instance, curves), { master: valid },
    'only the real curve is written; the malformed one is dropped');
  assert.deepEqual(normalizeParams({ master: valid, blue: 'garbage' }, curves), {
    master: valid, blue: '',
  });
});

test('M3-4: HSL numbers use the ordinary clamped numeric branch, never the curve branch', () => {
  const def = effectDefOf(EFFECT_IDS.colorHsl)!;
  const byKey = (key: string) => def.params.find((one) => one.key === key)!;
  const cases: Array<[string, number, number]> = [
    ['hueCenter', 0, 360], ['hueWidth', 0, 180], ['hueSoft', 0, 180],
    ['satMin', 0, 100], ['satMax', 0, 100], ['satSoft', 0, 100],
    ['strength', 0, 100], ['shiftHue', -180, 180], ['shiftSat', -100, 100],
    ['lMin', 0, 100], ['lMax', 0, 100], ['lSoft', 0, 100],
    ['denoiseLuma', 0, 100], ['denoiseChroma', 0, 100],
  ];
  for (const [key, min, max] of cases) {
    const spec = byKey(key);
    assert.equal(spec.kind, key === 'hueCenter' ? 'angle'
      : key === 'satMin' || key === 'satMax' || key === 'satSoft' || key === 'strength'
        || key === 'lMin' || key === 'lMax' || key === 'lSoft' ? 'percent' : 'number',
    `${key} keeps its numeric kind`);
    assert.equal(clampParam(max + 1000, spec), max, `${key} clamps at its maximum`);
    assert.equal(clampParam(min - 1000, spec), min, `${key} clamps at its minimum`);
    assert.equal(clampParam('nonsense', spec), spec.default, `${key} falls back to its numeric default`);
    assert.equal(clampParam(String((min + max) / 2), spec), Math.round((min + max) / 2 / (spec.step ?? 1)) * (spec.step ?? 1),
      `${key} still reads from a string`);
  }
  /* animatable:false is a schema flag, not a clamp behaviour: the value still writes normally */
  const normalized = normalizeParams({ hueCenter: 30, shiftSat: 25 }, def);
  assert.equal(normalized.hueCenter, 30);
  assert.equal(normalized.shiftSat, 25);
  assert.deepEqual(paramsForWrite({ id: 'h', effectId: EFFECT_IDS.colorHsl, enabled: true, params: normalized }, def), {
    hueCenter: 30, shiftSat: 25,
  }, 'only the non-default numbers are written');
});

test('M3-6: the Look’s numbers use the ordinary clamped numeric branch, and no parameter animates', () => {
  const def = effectDefOf(EFFECT_IDS.lookCreative)!;
  const byKey = (key: string) => def.params.find((one) => one.key === key)!;
  const cases: Array<[string, number, number]> = [
    ['strength', 0, 100], ['vibrance', -100, 100], ['fade', 0, 100],
  ];
  for (const [key, min, max] of cases) {
    const spec = byKey(key);
    assert.equal(spec.animatable, false, `${key} opts out of animation explicitly`);
    assert.equal(clampParam(max + 1000, spec), max, `${key} clamps at its maximum`);
    assert.equal(clampParam(min - 1000, spec), min, `${key} clamps at its minimum`);
    assert.equal(clampParam('nonsense', spec), spec.default, `${key} falls back to its numeric default`);
  }
  /* the two tints are colours: the ordinary colour branch, with the neutral grey as their default */
  for (const key of ['shadowTint', 'highlightTint']) {
    const spec = byKey(key);
    assert.equal(spec.kind, 'color');
    assert.equal(spec.animatable, false, `${key} opts out of animation explicitly`);
    assert.equal(spec.default, '#808080', 'the neutral tint is mid grey');
    assert.equal(clampParam('#123456', spec), '#123456', 'a real colour survives');
    assert.equal(clampParam('nonsense', spec), '#808080', 'an unreadable colour falls back to the neutral tint');
  }
  /* the default strength is 100, so a look that never changed it drops it from the diff */
  assert.deepEqual(paramsForWrite({
    id: 'l', effectId: EFFECT_IDS.lookCreative, enabled: true, params: { strength: 100, vibrance: 30 },
  }, def), { vibrance: 30 });
});
