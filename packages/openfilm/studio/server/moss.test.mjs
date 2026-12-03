// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* 这份测试要喂 ComfyUI 的日志行给引擎（mossComfySaid），它把日志写进 Studio 自己的 home。
   给它一份临时的 home：测试不该碰这台机器上真的 ~/.hhai-studio。 */
process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'hhai-moss-test-'));

const { comfyArguments, DEFAULT_IDLE_RELEASE_MS, findVideoClip, generateImage, humanError, imageSmartMemory,
  mossIdleState, mossMetrics, mossRunRecord, mossComfySaid } = await import('./moss.mjs');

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

test('the GGUF/video default still evicts so a 12 GB card can hold MiniMax-H3 text encoding', () => {
  /* Without this flag the 32B Q3_K text encoder OOMs at `Allocation on device`, even at 320x256 (verified 2026-11-30). */
  for (const mode of [undefined, 'auto', 'normal', 'low']) {
    assert.equal(base(mode).includes('--disable-smart-memory'), true, `mode ${mode}`);
  }
  /* explicit escape hatch stays available */
  const prev = process.env.HHAI_COMFYUI_SMART_MEMORY;
  process.env.HHAI_COMFYUI_SMART_MEMORY = '1';
  try { assert.equal(base('auto').includes('--disable-smart-memory'), false); }
  finally { if (prev === undefined) delete process.env.HHAI_COMFYUI_SMART_MEMORY; else process.env.HHAI_COMFYUI_SMART_MEMORY = prev; }
});

test('the native int8 paths keep models in memory, while the GGUF encoder still evicts', () => {
  const args = (smartMemory) => comfyArguments('D:/runtime', 8188, 'D:/models.yaml', 'auto', { smartMemory });
  /* the int8_convrot encoder has no GGUF fp32 dequant spike: keeping weights in memory skips the cold load */
  assert.equal(args(true).includes('--disable-smart-memory'), false);
  /* the GGUF text encoder keeps the old eviction behaviour */
  assert.equal(args(false).includes('--disable-smart-memory'), true);
  assert.equal(base('auto').includes('--disable-smart-memory'), true);
  /* an explicit env off switch wins over the per-path request */
  const prev = process.env.HHAI_COMFYUI_SMART_MEMORY;
  process.env.HHAI_COMFYUI_SMART_MEMORY = '0';
  try { assert.equal(args(true).includes('--disable-smart-memory'), true); }
  finally { if (prev === undefined) delete process.env.HHAI_COMFYUI_SMART_MEMORY; else process.env.HHAI_COMFYUI_SMART_MEMORY = prev; }
});

test('pictures keep their weights in memory between runs until a real out-of-memory fallback', () => {
  /* MOSS-Image used to evict after every picture (1.0.9): a 7.3 GB encoder + 5.4 GB DiT were read from disk again
     for each one. The VM/OS releases VRAM at the end of each run; RAM keeps the weights, so the next picture is warm. */
  assert.equal(imageSmartMemory(), true);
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

test('video clip is found in every ComfyUI history output format', () => {
  /* ComfyUI 0.46 SaveVideo -> PreviewVideo.as_dict() -> { images: [...], animated: (True,) } */
  const modern = { '15': { images: [{ filename: 'h3_video_00003_.mp4', subfolder: '', type: 'output' }], animated: [true] } };
  assert.equal(findVideoClip(modern)?.filename, 'h3_video_00003_.mp4');
  /* older cores emit gifs / videos */
  assert.equal(findVideoClip({ '15': { gifs: [{ filename: 'old.gif' }] } })?.filename, 'old.gif');
  assert.equal(findVideoClip({ '15': { videos: [{ filename: 'old.mp4' }] } })?.filename, 'old.mp4');
  /* a video container wins over a stray still image in the same images array */
  const mixed = { '9': { images: [{ filename: 'poster.png' }, { filename: 'clip.webm' }] } };
  assert.equal(findVideoClip(mixed)?.filename, 'clip.webm');
  /* nothing usable */
  assert.equal(findVideoClip({}), null);
  assert.equal(findVideoClip({ '9': { images: [{ filename: 42 }] } }), null);
});

test('an oversized picture is refused before any ComfyUI process is started', async () => {
  await assert.rejects(
    () => generateImage({ prompt: 'a red circle', width: 2048, height: 2048 }),
    (e) => e && e.code === 'bad-request',
  );
});
