// @ts-check
/**
 * 硬件档案的边界用例：12 GB（本机实测那一套）、16/24/32/48（工作站卡）、96/128（将来的大卡）、问不到显存。
 * 重点不在“大卡能开多大”，而在两件事：12 GB 与「问不到」两条路的答案一个字都不许变；再大的卡也不能越过
 * 模型上限与时长护栏。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hardwareProfile, cardTier, precisionFor, clampToTimeGuard,
  BASELINE_GB, VIDEO_SCALE_CEILING, COMFY_HIGHVRAM_MIN_GB, ACE_LOW_VRAM_MAX_GB, UPSCALE_MIN_GB, SHARE_MIN_GB,
  DEFAULT_TIME_GUARD_SEC, BASE_TIER,
} from './hardware-profile.mjs';

test('12 GB 与「问不到显存」走同一档，数值就是本机实测那一套', () => {
  const base = hardwareProfile({ vramGb: 12, computeCap: 7.5 });
  assert.equal(base.tier, BASE_TIER.key);
  assert.equal(base.video.scale, 1);
  assert.equal(base.video.longSide, 480);
  assert.equal(base.concurrency, 1);
  assert.equal(base.comfy.highVram, false);
  assert.equal(base.ace.lowVram, true);
  assert.equal(base.upscale.ok, false);
  assert.equal(base.precision.weights, 'fp16');
  assert.deepEqual(base.unknown, []);

  /* 问不到：档位与 12 GB 一样，但要能说出「我不知道」 */
  const blind = hardwareProfile({ vramGb: null });
  assert.equal(blind.tier, BASE_TIER.key);
  assert.equal(blind.video.scale, 1);
  assert.equal(blind.video.longSide, 480);
  assert.equal(blind.concurrency, 1);
  assert.equal(blind.comfy.highVram, false);
  assert.equal(blind.ace.lowVram, false, '问不到显存不等于小卡：ACE 不强制低显存档');
  assert.equal(blind.upscale.ok, false);
  assert.deepEqual(blind.unknown, ['vram']);
  /* NaN / 0 / 负数都是「问不到」 */
  for (const bad of [NaN, 0, -8, 'abc', undefined]) {
    assert.equal(hardwareProfile({ vramGb: bad }).tier, BASE_TIER.key, String(bad));
  }
});

test('16/24/32/48 四档：预算倍数与今天一致，只多出允许的长边上限', () => {
  assert.deepEqual([16, 24, 32, 48].map((gb) => cardTier(gb).videoScale), [1.5, 2, 3, 3]);
  assert.deepEqual([16, 24, 32, 48].map((gb) => cardTier(gb).longSide), [720, 720, 1080, 1080]);
  assert.deepEqual([16, 24, 32, 48].map((gb) => cardTier(gb).key), ['xl16', 'xl24', 'xl32', 'xl48']);
});

test('48 是 ComfyUI 常驻显存的起点，96/128 也是同一档：再大的卡不需要第二档', () => {
  for (const gb of [COMFY_HIGHVRAM_MIN_GB, 24, 48, 96, 128]) {
    assert.equal(hardwareProfile({ vramGb: gb }).comfy.highVram, true, `${gb} GB`);
  }
  assert.equal(hardwareProfile({ vramGb: 12 }).comfy.highVram, false);
});

test('ACE 低显存档只在 12 GB 及以下；问不到不硬套', () => {
  assert.equal(ACE_LOW_VRAM_MAX_GB, 12);
  assert.equal(hardwareProfile({ vramGb: 12 }).ace.lowVram, true);
  assert.equal(hardwareProfile({ vramGb: 12.5 }).ace.lowVram, false);
  assert.equal(hardwareProfile({ vramGb: 48 }).ace.lowVram, false);
});

test('预算倍数封在 3×：96/128 不会因为卡更大就继续放大', () => {
  const a = hardwareProfile({ vramGb: 96 });
  const b = hardwareProfile({ vramGb: 128 });
  assert.equal(a.video.scale, VIDEO_SCALE_CEILING);
  assert.equal(b.video.scale, VIDEO_SCALE_CEILING);
  assert.equal(a.video.scale, hardwareProfile({ vramGb: 32 }).video.scale);
  /* 长边也到 1080 就停 */
  assert.equal(a.video.longSide, 1080);
  assert.equal(b.video.longSide, 1080);
  assert.equal(b.image.maxSide, 1024);
});

test('多卡只标 aggregate，档位按单卡算', () => {
  const one = hardwareProfile({ vramGb: 64, cards: 1 });
  const two = hardwareProfile({ vramGb: 64, cards: 2 });
  assert.equal(one.aggregate, false);
  assert.equal(two.aggregate, true);
  assert.equal(two.tier, one.tier);
  assert.equal(two.video.scale, one.video.scale);
  /* 调用方如果把「合计 128」传进来，档案无法分辨——所以约定是传单卡，界面要能看出 aggregate */
  assert.equal(hardwareProfile({ vramGb: 128, cards: 4 }).aggregate, true);
});

test('精度档看架构不看容量：Turing fp16、Ada fp8、Blackwell fp4', () => {
  assert.deepEqual(precisionFor(7.5), { weights: 'fp16', fp8: false, fp4: false });
  assert.deepEqual(precisionFor(8.6), { weights: 'fp16', fp8: false, fp4: false });
  assert.deepEqual(precisionFor(8.9), { weights: 'fp8', fp8: true, fp4: false });
  assert.deepEqual(precisionFor(9.0), { weights: 'fp8', fp8: true, fp4: false });
  assert.deepEqual(precisionFor(12.0), { weights: 'fp4', fp8: true, fp4: true });
  assert.deepEqual(precisionFor(null), { weights: 'fp16', fp8: false, fp4: false });
  /* 关键一条：48 GB 的 Turing 卡不会因为容量大就拿到 fp8 */
  assert.equal(hardwareProfile({ vramGb: 48, computeCap: 7.5 }).precision.weights, 'fp16');
  assert.equal(hardwareProfile({ vramGb: 12, computeCap: 8.6 }).precision.weights, 'fp16');
  assert.equal(hardwareProfile({ vramGb: 96, computeCap: 12.0 }).precision.weights, 'fp4');
});

test('并发只在够大的卡上放开，且 12 GB 永远是独占', () => {
  assert.equal(SHARE_MIN_GB, 24);
  assert.equal(hardwareProfile({ vramGb: 12 }).concurrency, 1);
  assert.equal(hardwareProfile({ vramGb: 16 }).concurrency, 1);
  assert.equal(hardwareProfile({ vramGb: 24 }).concurrency, 2);
  assert.equal(hardwareProfile({ vramGb: 128 }).concurrency, 2);
});

test('超分门槛 16 GB，按容量判，不按档位名判', () => {
  assert.equal(UPSCALE_MIN_GB, 16);
  assert.equal(hardwareProfile({ vramGb: 15.9 }).upscale.ok, false);
  assert.equal(hardwareProfile({ vramGb: 16 }).upscale.ok, true);
  assert.equal(hardwareProfile({ vramGb: 128 }).upscale.ok, true);
});

test('时长护栏：没有实测吞吐就不收，有实测就按 17k+5 的格子上收到护栏内', () => {
  /* 没给实测：原样返回，绝不猜 */
  const plain = clampToTimeGuard({ width: 832, height: 480, frames: 124, steps: 8 });
  assert.deepEqual(plain, { frames: 124, sec: null, trimmed: false });

  /* 给了实测：一档算出来 1 小时，护栏 20 分钟 → 帧数往下收 */
  const slow = clampToTimeGuard({ width: 1920, height: 1080, frames: 362, steps: 8,
    secPerMpStep: 0.9, guardSec: DEFAULT_TIME_GUARD_SEC, minFrames: 22 });
  assert.equal(slow.trimmed, true);
  assert.ok(slow.frames < 362);
  assert.equal((slow.frames - 5) % 17, 0, '收完仍落在 17k+5 上');
  assert.ok(/** @type {number} */ (slow.sec) <= DEFAULT_TIME_GUARD_SEC);

  /* 本来就没超：一个字不动 */
  const fast = clampToTimeGuard({ width: 512, height: 288, frames: 56, steps: 8,
    secPerMpStep: 0.9, guardSec: DEFAULT_TIME_GUARD_SEC, minFrames: 22 });
  assert.equal(fast.trimmed, false);
  assert.equal(fast.frames, 56);

  /* 收到下限就不再降：再慢也不返回非法帧数 */
  const hopeless = clampToTimeGuard({ width: 1920, height: 1080, frames: 362, steps: 30,
    secPerMpStep: 5, guardSec: 60, minFrames: 22 });
  assert.equal(hopeless.frames, 22);
  assert.equal(hopeless.trimmed, true);
});

test('128 GB 的档案整体：装得下、常驻、可共存，但分辨率与帧数仍由模型说了算', () => {
  const p = hardwareProfile({ vramGb: 127.9, computeCap: 12.0, cards: 1, freeVramGb: 120 });
  assert.equal(p.tier, 'xl48');
  assert.equal(p.capacityGb, 127.9);
  assert.equal(p.freeGb, 120);
  assert.equal(p.aggregate, false);
  assert.equal(p.comfy.highVram, true);
  assert.equal(p.ace.lowVram, false);
  assert.equal(p.upscale.ok, true);
  assert.equal(p.concurrency, 2);
  assert.equal(p.video.scale, 3);
  assert.equal(p.video.longSide, 1080);
  assert.equal(p.timeGuardSec, DEFAULT_TIME_GUARD_SEC);
  assert.ok(BASELINE_GB === 12);
});
