// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import { comfyArguments, DEFAULT_IDLE_RELEASE_MS, generateImage, humanError, mossIdleState, mossMetrics } from './moss.mjs';

const base = (mode) => comfyArguments('D:/runtime', 8188, 'D:/models.yaml', mode);

test('MOSS uses ComfyUI automatic VRAM management instead of forcing its text encoder onto the CPU', () => {
  for (const mode of [undefined, 'auto', 'normal', 'invalid']) {
    const args = base(mode);
    assert.equal(args.includes('--lowvram'), false);
    assert.equal(args.includes('--cpu'), false);
    assert.equal(args.includes('--highvram'), false);
  }
});

test('MOSS keeps explicit VRAM and CPU fallbacks available', () => {
  assert.ok(base('low').includes('--lowvram'));
  assert.ok(base('high').includes('--highvram'));
  assert.ok(base('cpu').includes('--cpu'));
});

test('MOSS keeps local-only serving and external model paths in every mode', () => {
  const args = base('auto');
  assert.deepEqual(args.slice(1, 4), ['--listen', '127.0.0.1', '--port']);
  assert.equal(args.at(-1), 'D:/models.yaml');
  assert.equal(args.includes('--disable-auto-launch'), true);
});

test('CUDA out-of-memory errors are not misreported as an unavailable GPU', () => {
  assert.match(humanError('torch.OutOfMemoryError: CUDA out of memory'), /显存或内存不够/);
  assert.match(humanError('CUDA driver initialization failed'), /显卡（CUDA）不可用/);
  assert.equal(humanError(null), null);
});

test('the idle release policy is reported, 15 minutes by default, and never negative', () => {
  assert.equal(DEFAULT_IDLE_RELEASE_MS, 15 * 60 * 1000);
  const idle = mossIdleState();
  assert.equal(typeof idle.activeRuns, 'number');
  assert.equal(typeof idle.pendingRelease, 'boolean');
  assert.equal(typeof idle.keepWarm, 'boolean');
  assert.ok(idle.idleReleaseMs === 0 || idle.idleReleaseMs >= 60_000, `unexpected idle delay: ${idle.idleReleaseMs}`);
});

test('the metrics answer has the cold/warm shape the page reads', () => {
  const metrics = mossMetrics();
  assert.ok(Array.isArray(metrics.runs));
  assert.equal(typeof metrics.idle, 'object');
  assert.equal(metrics.cold, null);
  assert.equal(metrics.warm, null);
});

test('an oversized picture is refused before any ComfyUI process is started', async () => {
  await assert.rejects(
    () => generateImage({ prompt: 'a red circle', width: 2048, height: 2048 }),
    (e) => e && e.code === 'bad-request',
  );
});
