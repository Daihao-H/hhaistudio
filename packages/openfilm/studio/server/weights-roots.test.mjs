// @ts-check
/**
 * 权重仓的摊平（studio/server/weights-roots.mjs）：人只点名一个总仓（本机 `F:\HAIM`）时，各引擎找权重的根
 * 应该是仓里真正摆着 ComfyUI 类别目录的那几层。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expandWeightRoots, looksLikeWeightsRoot, COMFY_CATEGORIES } from './weights-roots.mjs';

/** 建一个空文件夹（连同父级）。 */
const dir = (/** @type {string} */ at) => { mkdirSync(at, { recursive: true }); return at; };

test('自己是权重根时只交回自己：不再往下走', () => {
  const root = mkdtempSync(join(tmpdir(), 'weights-roots-'));
  const image = dir(join(root, 'image'));
  dir(join(image, 'diffusion_models'));
  assert.equal(looksLikeWeightsRoot(image), true);
  assert.deepEqual(expandWeightRoots(image), [image]);
});

test('总仓往下两层内摆着类别目录的子目录才是根', () => {
  const root = mkdtempSync(join(tmpdir(), 'weights-roots-'));
  const image = dir(join(root, 'HHMX', 'image'));
  dir(join(image, 'diffusion_models'));
  const video = dir(join(root, 'video', 'minimax-h3'));
  dir(join(video, 'vae'));
  const sr = dir(join(root, '超分模型'));
  dir(join(sr, 'latent_upscale_models'));
  const found = expandWeightRoots(root);
  assert.deepEqual(found.sort(), [image, sr, video].sort());
});

test('一个类别目录都没有时交回它自己：让调用方说清缺什么，而不是空列表', () => {
  const root = mkdtempSync(join(tmpdir(), 'weights-roots-'));
  dir(join(root, '只是普通文件夹'));
  writeFileSync(join(root, 'readme.txt'), 'x');
  assert.deepEqual(expandWeightRoots(root), [root]);
});

test('不往下超过两层，也不跟进 node_modules / 虚拟环境', () => {
  const root = mkdtempSync(join(tmpdir(), 'weights-roots-'));
  const deep = dir(join(root, 'a', 'b', 'c'));
  dir(join(deep, 'diffusion_models'));
  const env = dir(join(root, 'site-packages'));
  dir(join(env, 'vae'));
  const found = expandWeightRoots(root);
  assert.equal(found.includes(deep), false, '第三层以下不看');
  assert.equal(found.includes(join(env, 'vae')), false, '虚拟环境不看');
  assert.deepEqual(found, [root], '什么都没找到就把总仓交回去');
});

test('路径不存在时原样交回（调用方给出的仍是同一个绝对路径）', () => {
  const missing = join(tmpdir(), 'weights-roots-not-there-12345');
  assert.deepEqual(expandWeightRoots(missing), [missing]);
});

test('类别名与 ComfyUI 那一层一致：MOSS 与视频、超分都用得到', () => {
  for (const cat of ['diffusion_models', 'text_encoders', 'vae', 'latent_upscale_models', 'upscale_models', 'loras']) {
    assert.ok(COMFY_CATEGORIES.includes(cat), cat);
  }
});

test('IndexTTS checkpoints do not become image model roots', () => {
  const root = mkdtempSync(join(tmpdir(), 'mixed-weights-'));
  dir(join(root, 'IndexTTS2.0_v4', 'checkpoints'));
  const image = dir(join(root, 'image'));
  dir(join(image, 'checkpoints'));
  assert.deepEqual(expandWeightRoots(root), [image]);
});
