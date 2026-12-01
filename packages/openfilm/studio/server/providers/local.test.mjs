import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoStepsFor } from './local.mjs';

test('the local H3 speed/quality toggle changes sampling steps, not the encoder', () => {
  /* two tiers on the SAME int8 encoder: quality is the fine default, speed halves the sampling steps */
  assert.equal(videoStepsFor('quality'), 8, 'the default tier is the finer, 8-step sample');
  assert.equal(videoStepsFor('speed'), 4, 'the speed tier samples in half the steps');
  assert.notEqual(videoStepsFor('speed'), videoStepsFor('quality'), 'the toggle must make a real difference');
});

test('an explicit step count wins over the tier, and unknown tiers fall back to quality', () => {
  assert.equal(videoStepsFor('speed', '6'), 6, 'a caller who pins steps is honoured');
  assert.equal(videoStepsFor('quality', '2'), 2);
  assert.equal(videoStepsFor('speed', 0), 0, 'zero is a real explicit count, not a missing one');
  assert.equal(videoStepsFor('nonsense'), 8);
  assert.equal(videoStepsFor('quality', 'abc'), 8, 'a non-numeric count falls back to the tier');
});
