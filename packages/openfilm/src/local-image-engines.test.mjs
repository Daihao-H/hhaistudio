// @ts-check
/**
 * The picture model's side of a ComfyUI folder (src/local-image-engines.mjs): the workflow it is asked with, the size
 * it is kept within, and which of its three weights are actually there. Nothing is downloaded and no process starts.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_SIDE, WEIGHTS, buildWorkflow, sizeOk, weightUrl, weightsAt } from './local-image-engines.mjs';

test('a picture is kept to 1024 on each side and one megapixel', () => {
  assert.equal(sizeOk(1024, 1024), true);
  assert.equal(sizeOk(512, 512), true);
  assert.equal(sizeOk(1025, 512), false);
  assert.equal(sizeOk(0, 512), false);
  assert.equal(sizeOk(1024, 1024 + 64), false, 'taller than 1024');
});

test('the workflow names the three weight files, the prompt, and a size that is a multiple of 64', () => {
  const { prompt: nodes, size, seed } = buildWorkflow({ prompt: '一只猫', width: 900, height: 1000, steps: 30, cfg: 4, seed: 7 });
  assert.deepEqual(size, { width: 896, height: 1024 });
  assert.equal(nodes['1'].inputs.unet_name, WEIGHTS[0].file);
  assert.equal(nodes['2'].inputs.clip_name, WEIGHTS[1].file);
  assert.equal(nodes['2'].inputs.type, 'moss_image');
  assert.equal(nodes['3'].inputs.vae_name, WEIGHTS[2].file);
  assert.equal(nodes['4'].inputs.text, '一只猫');
  assert.equal(nodes['5'].inputs.text, '');
  assert.equal(nodes['7'].inputs.seed, 7);
  assert.equal(nodes['7'].inputs.steps, 30);
  assert.equal(nodes['7'].inputs.cfg, 4);
  assert.equal(nodes['9'].inputs.filename_prefix, 'moss_image');
  assert.equal(seed, 7, 'the receipt can say which seed made it');
});

test('a size or step count out of range is brought back in, not refused', () => {
  const big = buildWorkflow({ prompt: 'x', width: 4096, height: 4096, steps: 500 });
  assert.deepEqual(big.size, { width: MAX_SIDE, height: MAX_SIDE });
  assert.equal(big.prompt['7'].inputs.steps, 50);
  const small = buildWorkflow({ prompt: 'x', width: 1, height: 1, steps: 0 });
  assert.deepEqual(small.size, { width: 64, height: 64 });
  assert.equal(small.prompt['7'].inputs.steps, 1);
});

test('the weights are found only at their own size; another size is reported to download again', () => {
  const sizes = new Map([
    [`root\\${WEIGHTS[0].folder}\\${WEIGHTS[0].file}`, WEIGHTS[0].bytes],
    [`root\\${WEIGHTS[1].folder}\\${WEIGHTS[1].file}`, 10],
  ]);
  const { found, missing } = weightsAt('root', (at) => (sizes.has(at) ? { size: sizes.get(at) } : null));
  assert.equal(found.dit, `root\\${WEIGHTS[0].folder}\\${WEIGHTS[0].file}`);
  assert.equal(found.clip, undefined);
  assert.deepEqual(missing.map((one) => one.key), ['clip', 'vae']);
  assert.equal(missing.find((one) => one.key === 'clip')?.wrongSize, 10, 'a stub is named, not silently used');
  assert.equal(missing.find((one) => one.key === 'vae')?.wrongSize, null);
});

test('the download address is under the mirror and the model’s own folder', () => {
  assert.equal(weightUrl(WEIGHTS[2]), `https://hf-mirror.com/Comfy-Org/MOSS-Image/resolve/main/vae/${WEIGHTS[2].file}`);
});
