import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { videoStepsFor, ideogramStepsFor, MAX_IDEOGRAM_STEPS } from './local.mjs';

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

/* Ideogram 4.6 的步数：2026-12-27 在 2060 12 GB 实测（960×640、同种子同提示词）
   12 步 61 s / 8 步 42 s / 6 步 31 s；8 步只丢细纹理，6 步背景发虚，所以默认落在 8。 */
test('Ideogram 4.6 defaults to 8 steps, not the official 12, and the quality tiers move around it', () => {
  assert.equal(ideogramStepsFor(undefined), 8, 'no tier asked: the fast but still clean count');
  assert.equal(ideogramStepsFor('low'), 8);
  assert.equal(ideogramStepsFor('medium'), 10);
  assert.equal(ideogramStepsFor('high'), 12, 'the official workflow count is the high tier');
  assert.equal(ideogramStepsFor('xhigh'), 14);
  assert.equal(ideogramStepsFor('max'), 16);
  assert.equal(ideogramStepsFor('nonsense'), 8, 'an unknown tier falls back to the default');
});

test('an explicit Ideogram step count wins over the tier, clamped to [1, MAX_IDEOGRAM_STEPS]', () => {
  assert.equal(ideogramStepsFor('high', '6'), 6, 'a caller who pins steps is honoured, even below the tier');
  assert.equal(ideogramStepsFor('low', 12), 12);
  assert.equal(ideogramStepsFor('low', 0), 1, 'zero is explicit but the sampler needs one step');
  assert.equal(ideogramStepsFor('low', '99'), MAX_IDEOGRAM_STEPS, 'above 16 the picture overshoots its texture');
  assert.equal(ideogramStepsFor('max', 'abc'), 16, 'a non-numeric count falls through to the tier');
});

test('HHAI_IDEOGRAM_STEPS overrides the default but never an explicit count', () => {
  assert.equal(ideogramStepsFor(undefined, undefined, '6'), 6, 'the environment can make it faster for one machine');
  assert.equal(ideogramStepsFor('high', undefined, '6'), 6, 'the environment beats the tier');
  assert.equal(ideogramStepsFor('high', '12', '6'), 12, 'an explicit count still wins');
  assert.equal(ideogramStepsFor(undefined, undefined, '0'), 8, 'zero is not a usable setting: the default stands');
  assert.equal(ideogramStepsFor(undefined, undefined, 'abc'), 8, 'garbage in the environment is ignored');
  assert.equal(ideogramStepsFor(undefined, undefined, ''), 8, 'an empty variable is not a setting');
});

/* 2026-12-27：音效模型（stable-audio）从不进 local-models.json，权重在模型根里时 externalModels 也不认领，
   旧判据「必须有条目 + 条目 ready + 条目 on」于是把装好的音效判成没装，音效面板一律 No local model for sfx。
   现在音效/音乐只听盘上有没有这个家族的权重 —— 这条用例把「有条目才可用」的判据锁死。 */
test('audio models are offered from the weights on disk, not only from the library catalogue', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-sfx-weights-'));
  writeFileSync(join(dir, 'stable-audio-3-small-sfx-q8_0.gguf'), Buffer.alloc(64));
  const before = process.env.HHAI_SFX_WEIGHTS;
  process.env.HHAI_SFX_WEIGHTS = dir;
  try {
    /* 模块加载时就跑 usable()：换一个 query 让 node 重新求值一次，读到刚设的权重目录 */
    const local = (await import(`./local.mjs?weights=${Date.now()}`)).default;
    assert.ok(local.models.sfx?.some((m) => m.id === 'stable-audio-3-small-sfx'),
      'weights on this computer are enough: no catalogue entry is needed');
  } finally {
    if (before === undefined) delete process.env.HHAI_SFX_WEIGHTS; else process.env.HHAI_SFX_WEIGHTS = before;
  }
});