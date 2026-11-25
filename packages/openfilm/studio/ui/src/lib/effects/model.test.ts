import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXED_IDS, FX_DIRBLUR_ID, FX_MOSAIC_ID, FX_SHARPEN_ID } from './model.ts';
import { newInstance } from './chain.ts';

test('fixed ids cover the four active fixed effects and reserve the two P1 slots', () => {
  assert.equal(FIXED_IDS.motion, 'fixed.motion');
  assert.equal(FIXED_IDS.opacity, 'fixed.opacity');
  assert.equal(FIXED_IDS.speed, 'fixed.speed');
  assert.equal(FIXED_IDS.volume, 'fixed.volume');
  assert.equal(FIXED_IDS.channelVolume, 'fixed.channelVolume');
  assert.equal(FIXED_IDS.panner, 'fixed.panner');
  assert.equal(FX_SHARPEN_ID, 'openfilm-fx-sharpen');
  assert.equal(FX_DIRBLUR_ID, 'openfilm-fx-directional');
  assert.equal(FX_MOSAIC_ID, 'openfilm-fx-mosaic');
});

test('an instance carries a unique id, an explicit enabled flag and no persisted defaults', () => {
  const a = newInstance('adjust.brightness', 'instance-a');
  const b = newInstance('adjust.brightness', 'instance-b');
  assert.deepEqual(a, { id: 'instance-a', effectId: 'adjust.brightness', params: {}, enabled: true });
  assert.notEqual(a.id, b.id);
  assert.deepEqual(Object.keys(a), ['id', 'effectId', 'params', 'enabled']);
});

test('a generated id is unique even without an explicit one', () => {
  const a = newInstance('blur.gaussian');
  const b = newInstance('blur.gaussian');
  assert.notEqual(a.id, b.id);
  assert.match(a.id, /blur\.gaussian|[\da-f-]{36}/);
});
