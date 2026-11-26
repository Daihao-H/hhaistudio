import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  booleanParam, clampParam, normalizeParams, numberParam, paramsForWrite, paramsWithDefaults,
  percentToFactor, stringParam,
} from './params.ts';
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
