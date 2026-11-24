// @ts-check
/**
 * Choosing run parameters (src/perf-profile.mjs): the same hardware bands for every card name, a conservative answer for
 * hardware that could not be read, and a user's own numbers kept — with a warning in Chinese when they are dangerous.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpuWorkersFor, imageRequest, MODES, modePreset, ramCacheFor, recommendProfile, tierFor } from './perf-profile.mjs';

/** A machine with a card of `vramGb` and `ram` MiB of free memory. */
function machine({ vramGb, backend = 'cuda', physical = 12, logical = 24, freeRamMb = 49152, totalRamMb = 65536, freeVramGb } = {}) {
  return {
    gpu: vramGb == null ? null : {
      vendor: backend === 'rocm' ? 'amd' : backend === 'metal' ? 'apple' : 'nvidia',
      name: 'Some Card',
      totalVramGb: vramGb,
      freeVramGb: freeVramGb ?? vramGb,
    },
    backend,
    backends: backend === 'unknown' ? ['cpu'] : [backend, 'cpu'],
    cpu: { physicalCores: physical, logicalCores: logical },
    ram: { totalMb: totalRamMb, freeMb: freeRamMb },
    unknown: [],
  };
}

/** Every reason is something a person can read. */
function assertChineseReasons(profile) {
  assert.ok(profile.reasons.length > 0, 'the profile says why');
  for (const reason of profile.reasons) {
    assert.equal(typeof reason.key, 'string');
    assert.ok(reason.key.length > 0);
    assert.match(reason.text, /[\u4e00-\u9fff]/, `"${reason.text}" is written in Chinese`);
  }
}

test('the presets are fixed shapes, and custom has none of its own', () => {
  assert.deepEqual(modePreset('speed').image, { width: 640, height: 640, steps: 20, cfg: 5 });
  assert.deepEqual(modePreset('balanced').image, { width: 768, height: 768, steps: 28, cfg: 5 });
  assert.deepEqual(modePreset('quality').image, { width: 1024, height: 1024, steps: 32, cfg: 5.5 });
  assert.deepEqual(modePreset('auto').image, { width: 768, height: 768, steps: 28, cfg: 5 });
  assert.equal(modePreset('custom'), null);
  assert.equal(modePreset('nonsense').mode, 'auto');
  assert.deepEqual([...MODES].sort(), ['auto', 'balanced', 'custom', 'quality', 'speed']);
});

test('video memory is banded by size, and unknown memory gets the smallest band', () => {
  assert.equal(tierFor(3.9).key, 'tiny');
  assert.equal(tierFor(4).key, 'small');
  assert.equal(tierFor(6).key, 'medium');
  assert.equal(tierFor(8).key, 'large');
  assert.equal(tierFor(12).key, 'xl');
  assert.equal(tierFor(16).key, 'xxl');
  assert.equal(tierFor(24).key, 'max');
  assert.equal(tierFor(null).key, 'unknown');
  assert.equal(tierFor(0).key, 'unknown');
  assert.deepEqual(tierFor(12), { key: 'xl', cap: 896, auto: 768, steps: 28 });
});

test('12 GB, CUDA and plenty of RAM: 768×768 at 28 steps, balanced memory', () => {
  const profile = recommendProfile(machine({ vramGb: 12 }), { mode: 'auto' });
  assert.deepEqual(
    { width: profile.image.width, height: profile.image.height, steps: profile.image.steps },
    { width: 768, height: 768, steps: 28 },
  );
  assert.equal(profile.mode, 'auto');
  assert.equal(profile.vramMode, 'balanced');
  assert.equal(profile.image.hotKeep, 2);
  assert.equal(profile.image.idleReleaseMs, 300_000);
  assert.equal(profile.cpuWorkers, 10, '12 physical cores, 2 left for the system');
  assert.equal(profile.ramCacheMb, 16384, 'half of 48 GB free, capped at 16 GB');
  assert.equal(profile.hardwareVideo, true);
  assert.equal(profile.lowMemory, false);
  assertChineseReasons(profile);
});

test('24 GB and more may use 1024; 8 GB stays at 768', () => {
  const big = recommendProfile(machine({ vramGb: 24, physical: 16, logical: 32, freeRamMb: 65536, totalRamMb: 65536 }), { mode: 'auto' });
  assert.deepEqual({ width: big.image.width, steps: big.image.steps }, { width: 1024, steps: 32 });
  assert.equal(big.vramMode, 'high');
  assert.equal(big.image.hotKeep, 3);
  assert.equal(big.image.idleReleaseMs, 600_000);
  assert.equal(big.cpuWorkers, 14);

  const eight = recommendProfile(machine({ vramGb: 8 }), { mode: 'auto' });
  assert.deepEqual({ width: eight.image.width, steps: eight.image.steps }, { width: 768, steps: 24 });
  assert.notEqual(eight.image.width, 1024);
});

test('under 6 GB is cautious: 640 or less, 20–25 steps, low memory', () => {
  const four = recommendProfile(machine({ vramGb: 4 }), { mode: 'auto' });
  assert.ok(four.image.width <= 768, `4 GB asks for ${four.image.width}px, not more than 768`);
  assert.ok(four.image.steps >= 20 && four.image.steps <= 25);
  assert.equal(four.image.width, 640);
  assert.equal(four.image.steps, 22);
  assert.equal(four.vramMode, 'low');
  assert.equal(four.image.hotKeep, 1);
  assert.equal(four.lowMemory, true);
  assert.equal(four.hardwareVideo, false);

  const two = recommendProfile(machine({ vramGb: 2 }), { mode: 'auto' });
  assert.equal(two.image.width, 512);
  assert.equal(two.image.steps, 20);
});

test('a machine with no readable card enters the conservative auto band', () => {
  const profile = recommendProfile({ gpu: null, backend: 'unknown', cpu: {}, ram: {}, unknown: ['gpu', 'gpu.vram'], backends: ['cpu'] });
  assert.equal(profile.mode, 'auto');
  assert.deepEqual({ width: profile.image.width, steps: profile.image.steps }, { width: 512, steps: 20 });
  assert.equal(profile.vramMode, 'low');
  assert.equal(profile.cpuWorkers, 1);
  assert.equal(profile.ramCacheMb, 0);
  assert.equal(profile.lowMemory, true);
  assert.equal(profile.hardwareVideo, false);
  assert.ok(profile.reasons.some((one) => one.key === 'unknown'));
  assert.ok(profile.reasons.some((one) => one.key === 'mode.auto'));
  assertChineseReasons(profile);
});

test('a CPU-only backend is conservative even when the card has memory', () => {
  const profile = recommendProfile(machine({ vramGb: 8, backend: 'cpu' }), { mode: 'balanced' });
  assert.equal(profile.lowMemory, true);
  assert.equal(profile.hardwareVideo, false);
  assert.equal(profile.image.width, 768);
});

test('8 GB of system memory caches nothing and is low-memory', () => {
  const profile = recommendProfile(machine({ vramGb: 12, freeRamMb: 6144, totalRamMb: 8192 }), { mode: 'auto' });
  assert.equal(profile.ramCacheMb, 0);
  assert.equal(profile.lowMemory, true);
  assert.ok(profile.reasons.some((one) => one.key === 'ram'));
});

test('a single core gets one worker; four physical cores get two', () => {
  assert.equal(cpuWorkersFor(1, 1), 1);
  assert.equal(cpuWorkersFor(2, 2), 1);
  assert.equal(cpuWorkersFor(4, 8), 2);
  assert.equal(cpuWorkersFor(8, 16), 6);
  assert.equal(cpuWorkersFor(null, 16), 1);
  assert.equal(ramCacheFor(65536), 16384);
  assert.equal(ramCacheFor(20480), 10240);
  assert.equal(ramCacheFor(4096), 0);
  assert.equal(ramCacheFor(null), 0);
});

test('speed and quality move inside the card’s ceiling, not past it', () => {
  const speed = recommendProfile(machine({ vramGb: 12 }), { mode: 'speed' });
  assert.deepEqual({ width: speed.image.width, steps: speed.image.steps }, { width: 640, steps: 20 });

  const quality = recommendProfile(machine({ vramGb: 12 }), { mode: 'quality' });
  assert.equal(quality.image.width, 896);
  assert.equal(quality.image.height, 896);
  assert.ok(quality.image.steps > 28 && quality.image.steps <= 36);

  const smallQuality = recommendProfile(machine({ vramGb: 4 }), { mode: 'quality' });
  assert.equal(smallQuality.image.width, 640);
  assert.ok(smallQuality.image.steps <= 36);
});

test('a user’s numbers win, and a likely-out-of-memory combination is warned about, not silently changed', () => {
  const profile = recommendProfile(machine({ vramGb: 8 }), {
    mode: 'quality',
    manual: { width: 1024, height: 1024, steps: 50, lowVram: false },
  });
  assert.deepEqual({ width: profile.image.width, height: profile.image.height, steps: profile.image.steps }, { width: 1024, height: 1024, steps: 50 });
  assert.equal(profile.vramMode, 'off');
  assert.ok(profile.reasons.some((one) => one.key === 'manual'));
  assert.ok(profile.reasons.some((one) => one.key === 'warn.risky'));
  assertChineseReasons(profile);
});

test('manual memory, workers and cache are checked, and the warnings are readable', () => {
  const profile = recommendProfile(machine({ vramGb: 24, physical: 4, logical: 8, freeRamMb: 16384, totalRamMb: 32768 }), {
    mode: 'balanced',
    manual: { cpuWorkers: 8, ramCacheMb: 12000 },
  });
  assert.equal(profile.cpuWorkers, 8);
  assert.equal(profile.ramCacheMb, 12000);
  assert.ok(profile.reasons.some((one) => one.key === 'warn.ram'));
  assert.ok(profile.reasons.some((one) => one.key === 'warn.cpu'));
  assertChineseReasons(profile);
});

test('custom without numbers falls back to auto instead of inventing a profile', () => {
  const empty = recommendProfile(machine({ vramGb: 12 }), { mode: 'custom' });
  assert.equal(empty.mode, 'auto');
  assert.ok(empty.reasons.some((one) => one.key === 'mode.custom-empty'));

  const given = recommendProfile(machine({ vramGb: 12 }), { mode: 'custom', manual: { width: 512, steps: 18 } });
  assert.equal(given.mode, 'custom');
  assert.deepEqual({ width: given.image.width, height: given.image.height, steps: given.image.steps }, { width: 512, height: 512, steps: 18 });
});

test('a picture run takes its frame and steps from the profile, and quality shifts around that base', () => {
  const profile = recommendProfile(machine({ vramGb: 12 }), { mode: 'auto' });
  assert.deepEqual(imageRequest({ ratio: '1:1', quality: 'medium' }, profile),
    { width: 768, height: 768, steps: 28, cfg: 5, quality: 'medium' });
  assert.equal(imageRequest({ ratio: '1:1', quality: 'low' }, profile).steps, 20);
  assert.equal(imageRequest({ ratio: '1:1', quality: 'high' }, profile).steps, 36);
  assert.equal(imageRequest({ ratio: '1:1', quality: 'max' }, profile).steps, 52);

  const wide = imageRequest({ ratio: '16:9', quality: 'medium' }, profile);
  assert.deepEqual({ width: wide.width, height: wide.height }, { width: 1024, height: 576 });
  const tall = imageRequest({ ratio: '9:16', quality: 'medium' }, profile);
  assert.deepEqual({ width: tall.width, height: tall.height }, { width: 576, height: 1024 });
});

test('a small card is not given a big picture just because the quality says max', () => {
  const small = recommendProfile(machine({ vramGb: 4 }), { mode: 'auto' });
  const run = imageRequest({ ratio: '1:1', quality: 'max' }, small);
  assert.equal(run.width, 640, '4 GB keeps the 640 ceiling');
  assert.equal(run.height, 640);
  assert.equal(run.steps, 46, '22 steps plus the max-quality lift');

  const speed = recommendProfile(machine({ vramGb: 12 }), { mode: 'speed' });
  assert.deepEqual({ width: imageRequest({ quality: 'medium' }, speed).width, steps: imageRequest({ quality: 'medium' }, speed).steps },
    { width: 640, steps: 20 });
});

test('explicit pixels and steps win over the profile, and no profile is conservative', () => {
  const profile = recommendProfile(machine({ vramGb: 12 }), { mode: 'auto' });
  assert.deepEqual(imageRequest({ width: 512, height: 384, steps: 12, cfg: 4 }, profile),
    { width: 512, height: 384, steps: 12, cfg: 4, quality: '' });
  assert.equal(imageRequest({ steps: 200 }, profile).steps, 200, 'an asked step count is not silently clamped');

  const bare = imageRequest({ ratio: '1:1', quality: 'medium' });
  assert.deepEqual({ width: bare.width, height: bare.height, steps: bare.steps, cfg: bare.cfg },
    { width: 1024, height: 1024, steps: 30, cfg: 3 });
});
