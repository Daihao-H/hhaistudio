import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { add, effectOf, emptyChain, insertAt, remove, reorder, reset, toggle, updateParam, withExpanded } from './chain.ts';
import type { EffectChain } from './model.ts';

const chain = (): EffectChain => ({
  effects: [
    { id: 'a', effectId: 'adjust.brightness', params: { amount: 10 }, enabled: true },
    { id: 'b', effectId: 'adjust.contrast', params: { amount: 20 }, enabled: true },
    { id: 'c', effectId: 'unknown.thing', params: { q: 3 }, enabled: false },
  ],
});

test('add, remove and toggle return new chains and leave the input untouched', () => {
  const base = chain();
  const added = add(base, 'blur.gaussian', 'd');
  assert.deepEqual(base.effects.map((e) => e.id), ['a', 'b', 'c']);
  assert.deepEqual(added.effects.map((e) => e.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(added.effects[3], { id: 'd', effectId: 'blur.gaussian', params: {}, enabled: true });
  assert.deepEqual(remove(added, 'b').effects.map((e) => e.id), ['a', 'c', 'd']);
  assert.equal(effectOf(added, 'a')?.enabled, true);
  assert.equal(effectOf(toggle(added, 'a'), 'a')?.enabled, false);
  assert.equal(effectOf(base, 'a')?.enabled, true);
});

test('reorder clamps out-of-range targets and does not move other instances', () => {
  const base = chain();
  assert.deepEqual(reorder(base, 0, 2).effects.map((e) => e.id), ['b', 'c', 'a']);
  assert.deepEqual(reorder(base, 2, 0).effects.map((e) => e.id), ['c', 'a', 'b']);
  assert.deepEqual(reorder(base, 0, 99).effects.map((e) => e.id), ['b', 'c', 'a']);
  assert.deepEqual(reorder(base, -1, 1).effects.map((e) => e.id), ['a', 'b', 'c']);
  assert.deepEqual(base.effects.map((e) => e.id), ['a', 'b', 'c']);
});

test('reset clears parameters of one or many instances in a single new chain', () => {
  const base = chain();
  assert.deepEqual(reset(base, ['a']).effects.map((e) => e.params), [{}, { amount: 20 }, { q: 3 }]);
  assert.deepEqual(reset(base).effects.map((e) => e.params), [{}, {}, {}]);
  assert.deepEqual(base.effects[0]!.params, { amount: 10 });
});

test('setParam drops a value that returns to its registered default and keeps unknown params', () => {
  const base = chain();
  const next = updateParam(base, 'a', 'amount', 0);
  assert.deepEqual(next.effects[0]!.params, {});
  assert.deepEqual(base.effects[0]!.params, { amount: 10 });
  assert.deepEqual(updateParam(base, 'c', 'q', 9).effects[2]!.params, { q: 9 });
  assert.deepEqual(updateParam(base, 'missing', 'amount', 1).effects, base.effects);
});

test('card expansion is UI state only and is returned immutably', () => {
  assert.deepEqual(withExpanded([], 'a', true), ['a']);
  assert.deepEqual(withExpanded(['a'], 'a', false), []);
  assert.deepEqual(withExpanded(['a'], 'b', true).sort(), ['a', 'b']);
  assert.deepEqual(emptyChain(), { effects: [] });
});

test('insertAt places an effect at the given position and leaves the input untouched', () => {
  const base = chain();
  const middle = insertAt(base, 'blur.gaussian', 1, 'd');
  assert.deepEqual(middle.effects.map((e) => e.id), ['a', 'd', 'b', 'c']);
  assert.deepEqual(middle.effects[1], { id: 'd', effectId: 'blur.gaussian', params: {}, enabled: true });
  assert.deepEqual(insertAt(base, 'blur.gaussian', 0, 'd').effects.map((e) => e.id), ['d', 'a', 'b', 'c']);
  assert.deepEqual(base.effects.map((e) => e.id), ['a', 'b', 'c']);
  assert.equal(base.effects.length, 3);
});

test('insertAt clamps out-of-range positions to the ends of the chain', () => {
  const base = chain();
  assert.deepEqual(insertAt(base, 'blur.gaussian', 3, 'd').effects.map((e) => e.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(insertAt(base, 'blur.gaussian', 99, 'd').effects.map((e) => e.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(insertAt(base, 'blur.gaussian', -5, 'd').effects.map((e) => e.id), ['d', 'a', 'b', 'c']);
  /* a non-integer index appends rather than guessing a slot */
  assert.deepEqual(insertAt(base, 'blur.gaussian', 1.5, 'd').effects.map((e) => e.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(insertAt(base, 'blur.gaussian', Number.NaN, 'd').effects.map((e) => e.id), ['a', 'b', 'c', 'd']);
  /* an empty chain takes the effect at either end */
  assert.deepEqual(insertAt(emptyChain(), 'blur.gaussian', 4, 'd').effects.map((e) => e.id), ['d']);
});

test('insertAt keeps the same effect addable twice, each with its own id', () => {
  const base = insertAt(insertAt(emptyChain(), 'adjust.brightness', 0, 'd1'), 'adjust.brightness', 1, 'd2');
  assert.deepEqual(base.effects.map((e) => e.id), ['d1', 'd2']);
  assert.equal(new Set(base.effects.map((e) => e.id)).size, 2);
  /* without an explicit id the instance still gets one of its own */
  assert.notEqual(insertAt(emptyChain(), 'adjust.brightness', 0).effects[0]!.id, '');
});
