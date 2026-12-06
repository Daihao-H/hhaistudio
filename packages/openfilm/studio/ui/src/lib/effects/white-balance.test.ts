import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whiteBalanceOf, whiteBalancePatchOf } from './white-balance.ts';

test('a neutral grey writes no temperature or tint', () => {
  assert.deepEqual(whiteBalanceOf('#ffffff'), { temperature: 0, tint: 0 });
  assert.deepEqual(whiteBalanceOf('#808080'), { temperature: 0, tint: 0 });
  assert.deepEqual(whiteBalanceOf('fff'), { temperature: 0, tint: 0 });
});

test('red and blue drive temperature, green against the average drives tint', () => {
  assert.deepEqual(whiteBalanceOf('#ff0000'), { temperature: 100, tint: -100 });
  assert.deepEqual(whiteBalanceOf('#0000ff'), { temperature: -100, tint: -100 });
  assert.deepEqual(whiteBalanceOf('#00ff00'), { temperature: 0, tint: 100 });
  /* a warm but not saturated sample stays inside the primary correction's ±100 range */
  const warm = whiteBalanceOf('#b38c80')!;
  assert.ok(warm.temperature > 0 && warm.temperature < 100);
  assert.ok(warm.tint < 0 && warm.tint > -100);
});

test('an unreadable hex is refused rather than turning into zero parameters', () => {
  assert.equal(whiteBalanceOf(''), null);
  assert.equal(whiteBalanceOf('#12'), null);
  assert.equal(whiteBalanceOf('#gggggg'), null);
  assert.equal(whiteBalanceOf(12 as unknown as string), null);
});

test('one picked colour becomes the two primary parameters in one patch', () => {
  assert.deepEqual(whiteBalancePatchOf('#ff0000'), { temperature: 100, tint: -100 });
  assert.equal(whiteBalancePatchOf('not a hex'), null);
});
