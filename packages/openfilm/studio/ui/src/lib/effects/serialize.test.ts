import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { chainOf, chainToField, migrate, normalizeChain } from './serialize.ts';
import type { EffectChain, EffectInstance } from './model.ts';

test('a missing, bare-array or empty fx field migrates to an empty v1 chain', () => {
  assert.deepEqual(migrate(undefined), { effects: [] });
  assert.deepEqual(migrate(null), { effects: [] });
  assert.deepEqual(migrate({ version: 0 }), { effects: [] });
  assert.deepEqual(migrate([]), { effects: [] });
  assert.deepEqual(migrate({ effects: [] }), { effects: [] });
  assert.deepEqual(chainOf({}), { effects: [] });
  assert.equal(chainToField({ effects: [] }), null);
  assert.equal(chainToField(null), null);
});

test('v0 bare arrays are accepted and migrated without losing instances', () => {
  const chain = migrate([
    { id: 'a', effectId: 'adjust.brightness', enabled: true, params: { amount: 30 } },
    { id: 'b', effectId: 'vendor.unknown', enabled: false, params: { q: 7 } },
  ]);
  assert.deepEqual(chain.effects.map((e) => e.id), ['a', 'b']);
  assert.deepEqual(chain.effects[0]!.params, { amount: 30 });
});

test('an unknown effect id is kept whole and written back verbatim', () => {
  const raw = {
    id: 'vendor-1',
    effectId: 'unknown.vendor.foo',
    enabled: false,
    params: { alpha: 1, beta: 'x', gamma: true },
    keyframes: { alpha: [{ t: 0.5, value: 2, ease: 'ease-in' }] },
    label: 'kept',
  };
  const chain = normalizeChain({ effects: [raw] });
  assert.deepEqual(chain.effects[0], raw);
  const field = chainToField(chain)!;
  assert.deepEqual(field, { effects: [raw] });
  assert.deepEqual(Object.keys(field.effects[0]!), ['id', 'effectId', 'enabled', 'params', 'keyframes', 'label']);
});

test('default parameters do not reach the document; non-defaults and enabled:false do', () => {
  const chain: EffectChain = {
    effects: [
      { id: 'a', effectId: 'adjust.brightness', params: { amount: 0 }, enabled: true },
      { id: 'b', effectId: 'adjust.contrast', params: { amount: 25 }, enabled: false },
    ],
  };
  const field = chainToField(chain)!;
  assert.deepEqual(field.effects[0], { id: 'a', effectId: 'adjust.brightness', enabled: true, params: {} });
  assert.deepEqual(field.effects[1], { id: 'b', effectId: 'adjust.contrast', enabled: false, params: { amount: 25 } });
  assert.notEqual(field.effects, chain.effects, 'serialisation never mutates the draft');
});

test('an old project without fx reads as an empty chain and does not invent a field', () => {
  const clip = { src: 'a.mp4', style: 'opacity: 0.5', overrides: [{ fade: [0.2, 0] }] } as { fx?: unknown };
  assert.deepEqual(chainOf(clip), { effects: [] });
  assert.equal(chainToField(chainOf(clip)), null);
});

test('malformed instances are skipped rather than throwing', () => {
  const chain = normalizeChain({ effects: [null, { id: 'x' }, 42, { id: 'ok', effectId: 'adjust.hue', params: { amount: 10 } }] });
  assert.deepEqual(chain.effects.map((e: EffectInstance) => e.effectId), ['adjust.hue']);
  assert.deepEqual(migrate({ effects: 'not a list' }), { effects: [] });
});

test('an animation switch is written beside the frames it keeps, and a dangling one is dropped', () => {
  const raw = {
    id: 'a',
    effectId: 'adjust.brightness',
    enabled: true,
    params: { amount: 20 },
    keyframes: { amount: [{ t: 1, value: 10 }, { t: 2, value: 40 }] },
    keyframesOff: ['amount'],
  };
  const chain = normalizeChain({ effects: [raw] });
  assert.deepEqual(chain.effects[0], raw, 'the switch reads back exactly as it was written');
  const field = chainToField(chain)!;
  assert.deepEqual(field.effects[0], raw);
  assert.deepEqual(Object.keys(field.effects[0]!), ['id', 'effectId', 'enabled', 'params', 'keyframes', 'keyframesOff']);
  /* a switch left behind without its frames is not written: there is nothing off */
  const dangling: EffectInstance = { id: 'b', effectId: 'adjust.brightness', enabled: true, params: {}, keyframesOff: ['amount'] };
  assert.equal(chainToField({ effects: [dangling] })!.effects[0]!.keyframesOff, undefined);
});
