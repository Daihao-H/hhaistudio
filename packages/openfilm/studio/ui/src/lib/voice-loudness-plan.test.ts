import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planGain, planGains } from './voice-loudness-plan.ts';

test('a clip is set to the volume that reaches the target — not to that gain on top of what it has', () => {
  /* 文件 −21.1 dB，目标 −16 dB ⇒ 需要 +5.1 dB ⇒ 音量 1.799 */
  const plan = planGain({ clipId: 'c1', rmsDb: -21.1, targetDb: -16, current: 1 });
  assert.equal(plan.state, 'set');
  assert.equal(plan.volume, 1.799);
});

test('measuring and writing the same clip twice does not add the gain twice', () => {
  const first = planGain({ clipId: 'c1', rmsDb: -21.1, targetDb: -16, current: 1 });
  assert.equal(first.volume, 1.799);
  /* 第二遍：片段的音量已经是 1.799 了 —— 量到的还是同一个数，写回去也必须是同一个数 */
  const second = planGain({ clipId: 'c1', rmsDb: -21.1, targetDb: -16, current: first.volume! });
  assert.equal(second.state, 'already');
  assert.equal(second.volume, null);
});

test('a clip already at the target is left alone', () => {
  const plan = planGain({ clipId: 'c1', rmsDb: -16, targetDb: -16, current: 1 });
  assert.equal(plan.state, 'already');
});

test('a clip with no volume, and a silent file, are told apart from the rest', () => {
  assert.equal(planGain({ clipId: 'c1', rmsDb: -21.1, targetDb: -16, current: null }).state, 'no-volume');
  assert.equal(planGain({ clipId: 'c1', rmsDb: -91, targetDb: -16, current: 1 }).state, 'silent');
});

test('a target past what a clip can have says how far short it is', () => {
  const plan = planGain({ clipId: 'c1', rmsDb: -60, targetDb: -16, current: 1 });
  assert.equal(plan.state, 'capped');
  assert.equal(plan.volume, 5);
  assert.ok((plan.shortfallDb ?? 0) > 0, '说了还差多少');
});

test('a batch says what to write, and what to tell the person about the rest', () => {
  const out = planGains([
    { clipId: 'a', rmsDb: -21.1, targetDb: -16, current: 1 },
    { clipId: 'b', rmsDb: -16, targetDb: -16, current: 1 },
    { clipId: 'c', rmsDb: -21.1, targetDb: -16, current: null },
  ]);
  assert.deepEqual(out.writes, [{ clipId: 'a', volume: 1.799 }]);
  assert.equal(out.already, 1);
  assert.equal(out.noVolume, 1);
  assert.equal(out.capped, 0);
});
