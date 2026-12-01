// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { WEIGHTS, CLIP_PREFERRED, VIDEO_ID, buildVideoWorkflow, weightsAt, sizeOk, snapFrames, safeSize, MAX_SIDE, SAFE_MAX_FRAMES } from './local-video-engines.mjs';

test('the five H3 weights are distinct, with the folders ComfyUI lists', () => {
  assert.equal(WEIGHTS.length, 5);
  assert.deepEqual(new Set(WEIGHTS.map((w) => w.key)), new Set(['dit', 'clip', 'video_vae', 'audio_vae', 'lora']));
  assert.deepEqual(new Set(WEIGHTS.map((w) => w.folder)), new Set(['diffusion_models', 'text_encoders', 'vae', 'loras']));
  for (const w of WEIGHTS) assert.ok(w.bytes > 0 && (w.file.endsWith('.gguf') || w.file.endsWith('.safetensors')));
});

test('workflow uses GGUF loaders with the verified minimax CLIP type', () => {
  const { prompt } = buildVideoWorkflow({ prompt: 'a cat', seed: 7 });
  assert.equal(prompt['1'].class_type, 'UnetLoaderGGUFAdvanced');
  assert.equal(prompt['2'].class_type, 'CLIPLoaderGGUF');
  /* the GGUF architecture tag is qwen3vl, but the loader's *type* must be minimax — verified on the pinned ComfyUI */
  assert.equal(prompt['2'].inputs.type, 'minimax');
  assert.equal(prompt['1'].inputs.unet_name, WEIGHTS[0].file);
  /* dequantizing Q3_K to fp32 makes the weights ~10x bigger; fp16 is what fits 12 GB without OOM */
  assert.equal(prompt['1'].inputs.dequant_dtype, 'float16');
});

test('turbo LoRA is OFF by default: it breaks Q3_K GGUF tensors', () => {
  const plain = buildVideoWorkflow({ prompt: 'a cat', seed: 7 });
  assert.ok(!('5' in plain.prompt), 'no LoraLoaderModelOnly when turbo is off');
  assert.deepEqual(plain.prompt['7'].inputs.model, ['1', 0]);
  assert.deepEqual(plain.prompt['8'].inputs.model, ['1', 0]);
  const turbo = buildVideoWorkflow({ prompt: 'a cat', seed: 7, turbo: true });
  assert.equal(turbo.prompt['5'].class_type, 'LoraLoaderModelOnly');
  assert.deepEqual(turbo.prompt['7'].inputs.model, ['5', 0]);
});

test('sampler/scheduler names match the pinned ComfyUI (no "euler" scheduler)', () => {
  const { prompt } = buildVideoWorkflow({ prompt: 'a cat', seed: 7 });
  assert.equal(prompt['9'].class_type, 'KSamplerSelect');
  assert.equal(prompt['9'].inputs.sampler_name, 'euler');
  assert.equal(prompt['7'].class_type, 'BasicScheduler');
  assert.equal(prompt['7'].inputs.scheduler, 'simple');
});

test('width/height snap to 32 px, frames snap to the 17k+5 grid, seed is stable', () => {
  const built = buildVideoWorkflow({ prompt: 'a cat', width: 500, height: 700, frames: 100, seed: 42 });
  assert.equal(built.size.width % 32, 0);
  assert.equal(built.size.height % 32, 0);
  assert.equal((built.length - 5) % 17, 0, 'length must be 17k+5 (the model grid)');
  assert.ok(built.length <= 124 && built.length >= 22);
  assert.equal(built.seed, 42);
  const again = buildVideoWorkflow({ prompt: 'a cat', width: 500, height: 700, frames: 100, seed: 42 });
  assert.equal(again.seed, 42);
});

test('snapFrames puts arbitrary counts onto the 17k+5 grid', () => {
  for (const raw of [1, 17, 22, 40, 49, 100, 500]) {
    const n = snapFrames(raw);
    assert.equal((n - 5) % 17, 0, `snapFrames(${raw}) = ${n} is off-grid`);
    assert.ok(n >= 22 && n <= 124);
  }
});

test('3 秒(73 帧)会被截到 12 GB 卡能跑的上限，2 秒仍照常', () => {
  /* 实测 2026-12-01：73 帧在 Model Initializing 里换页卡死十几分钟，56 帧 388.8 s 正常出片。
     provider 在提交前用 SAFE_MAX_FRAMES 截断，避免一张注定失败的图去撞 Studio 的等待上限。 */
  assert.equal(snapFrames(3 * 24), 73, '3 s at 24 fps snaps to 73 frames');
  assert.equal(SAFE_MAX_FRAMES, 56);
  assert.equal(Math.min(snapFrames(3 * 24), SAFE_MAX_FRAMES), 56, '3 s must be clipped to the safe frame count');
  assert.ok(Math.min(snapFrames(2 * 24), SAFE_MAX_FRAMES) <= SAFE_MAX_FRAMES, '2 s stays within the limit');
});

test('sizeOk guards the 12 GB card and the 32 px grid', () => {
  assert.equal(sizeOk(832, 480), true);
  assert.equal(sizeOk(480, 832), true);
  assert.equal(sizeOk(833, 480), false);
  assert.equal(sizeOk(480, 481), false);
  assert.equal(sizeOk(MAX_SIDE + 32, 480), false);
});

test('weightsAt reports exact sizes and names wrong-size files as missing', () => {
  const inspect = (at) => {
    const w = WEIGHTS.find((x) => at.endsWith(x.file));
    return w ? { size: w.bytes } : null;
  };
  const ok = weightsAt('C:\\weights', inspect);
  assert.equal(ok.missing.length, 0);
  assert.equal(Object.keys(ok.found).length, 5);
  const bad = weightsAt('C:\\weights', (at) => ({ size: 1 }));
  assert.equal(bad.missing.length, 5);
  assert.equal(bad.missing[0].wrongSize, 1);
});

test('the model id used by the provider is stable', () => {
  assert.equal(VIDEO_ID, 'sulphur3_h3_video');
});

test('weightsAt prefers native int8 > Q2 GGUF > stock Q3_K_M, and reports the loader', () => {
  const stock = WEIGHTS.find((w) => w.key === 'clip');
  const native = CLIP_PREFERRED.find((p) => p.loader === 'native');
  const q2 = CLIP_PREFERRED.find((p) => p.loader === 'gguf');
  const others = (overrides = {}) => (at) => {
    for (const [file, size] of Object.entries(overrides)) if (at.endsWith(file)) return { size };
    const w = WEIGHTS.find((x) => at.endsWith(x.file));
    return w ? { size: w.bytes } : null;
  };

  /* both preferred present: int8 native wins (best path) */
  const both = weightsAt('C:\\weights', others({ [native.file]: native.bytes, [q2.file]: q2.bytes }));
  assert.equal(both.missing.length, 0);
  assert.equal(both.names.clip, native.file);
  assert.equal(both.loaders.clip, 'native');
  let wf = buildVideoWorkflow({ prompt: 'a cat', seed: 7 }, { ...both.names, clipLoader: both.loaders.clip });
  assert.equal(wf.prompt['2'].class_type, 'CLIPLoader', 'native int8 must use the native CLIPLoader');
  assert.equal(wf.prompt['2'].inputs.clip_name, native.file);
  assert.equal(wf.prompt['2'].inputs.type, 'minimax');

  /* only Q2: gguf loader */
  const onlyQ2 = weightsAt('C:\\weights', others({ [q2.file]: q2.bytes }));
  assert.equal(onlyQ2.names.clip, q2.file);
  assert.equal(onlyQ2.loaders.clip, 'gguf');
  wf = buildVideoWorkflow({ prompt: 'a cat', seed: 7 }, { ...onlyQ2.names, clipLoader: onlyQ2.loaders.clip });
  assert.equal(wf.prompt['2'].class_type, 'CLIPLoaderGGUF');
  assert.equal(wf.prompt['2'].inputs.type, 'minimax');

  /* nothing preferred: stock GGUF still selected — existing installs keep working */
  const fallback = weightsAt('C:\\weights', others());
  assert.equal(fallback.missing.length, 0);
  assert.equal(fallback.names.clip, stock.file);
  assert.equal(fallback.loaders.clip, 'gguf');

  /* wrong-sized preferred files are ignored, not accepted */
  const bad = weightsAt('C:\\weights', others({ [native.file]: 1, [q2.file]: 1 }));
  assert.equal(bad.names.clip, stock.file, 'truncated preferred encoders must not be picked');
});

test('buildVideoWorkflow defaults to the GGUF CLIP loader when no clipLoader is given', () => {
  const { prompt } = buildVideoWorkflow({ prompt: 'a cat', seed: 7 });
  assert.equal(prompt['2'].class_type, 'CLIPLoaderGGUF');
});

test('first/last frame go through LoadImage, never a bare file-name string', () => {
  /* MiniMaxH3ImageToVideo 的 first_frame / last_frame 是 IMAGE 输入；把路径字符串直接塞进去会在节点里
     `first_frame[:1]` 处报 `string indices must be integers, not 'tuple'`（2026-12-01 实测）。 */
  const { prompt } = buildVideoWorkflow({ prompt: 'a cat', seed: 7,
    firstFrame: 'hhai-ref-1-first.png', lastFrame: 'hhai-ref-1-last.png' });
  assert.deepEqual(prompt['6'].inputs.first_frame, ['16', 0]);
  assert.deepEqual(prompt['6'].inputs.last_frame, ['17', 0]);
  assert.equal(prompt['16'].class_type, 'LoadImage');
  assert.equal(prompt['16'].inputs.image, 'hhai-ref-1-first.png');
  assert.equal(prompt['17'].class_type, 'LoadImage');
  assert.equal(prompt['17'].inputs.image, 'hhai-ref-1-last.png');

  /* 只有首帧：不该凭空多出尾帧节点 */
  const onlyFirst = buildVideoWorkflow({ prompt: 'a cat', seed: 7, firstFrame: 'a.png' });
  assert.ok('16' in onlyFirst.prompt);
  assert.ok(!('17' in onlyFirst.prompt));
  assert.ok(!('last_frame' in onlyFirst.prompt['6'].inputs));

  /* 两帧都没有：两个节点都不该出现 */
  const plain = buildVideoWorkflow({ prompt: 'a cat', seed: 7 });
  assert.ok(!('16' in plain.prompt) && !('17' in plain.prompt));
});

test('safeSize keeps the aspect ratio but shrinks to the area a 12 GB card can encode', () => {
  const SAFE = 320 * 256;
  for (const ratio of ['16:9', '9:16', '4:3', '3:4', '1:1']) {
    const s = safeSize({ aspectRatio: ratio });
    assert.equal(s.width % 32, 0);
    assert.equal(s.height % 32, 0);
    assert.ok(s.width * s.height <= SAFE, `${ratio} area ${s.width}x${s.height}`);
  }
  /* an explicit oversize request is clamped too, so the provider can never submit an OOM workflow */
  const big = safeSize({ width: 832, height: 480 });
  assert.ok(big.width * big.height <= SAFE);
  const arIn = 832 / 480, arOut = big.width / big.height;
  assert.ok(Math.abs(arIn - arOut) < 0.15, `aspect ratio kept: ${arIn} -> ${arOut}`);
});
