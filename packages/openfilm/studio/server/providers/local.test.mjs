import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoStepsFor } from './local.mjs';

test('the local H3 tiers use the same 8 sampling steps; speed comes from size and frames', () => {
  /* 2026-12-01 measured: 4 steps collapse into texture and 16 diverge; the pruned base is stable only at 8 */
  assert.equal(videoStepsFor('quality'), 8);
  assert.equal(videoStepsFor('speed'), 8, 'the speed tier no longer halves the sampling steps');
  assert.equal(videoStepsFor('speed'), videoStepsFor('quality'), 'the tier must not change the step count');
});

test('an explicit step count wins, clamped to [1, MAX_VIDEO_STEPS]; unknown tiers fall back to quality', () => {
  assert.equal(videoStepsFor('speed', '6'), 6, 'a caller who pins steps is honoured');
  assert.equal(videoStepsFor('quality', '2'), 2);
  assert.equal(videoStepsFor('speed', 0), 1, 'zero is explicit, but the sampler needs at least one step');
  assert.equal(videoStepsFor('quality', '99'), 8, 'above 8 the pruned base diverges');
  assert.equal(videoStepsFor('nonsense'), 8);
  assert.equal(videoStepsFor('quality', 'abc'), 8, 'a non-numeric count falls back to the tier');
});
