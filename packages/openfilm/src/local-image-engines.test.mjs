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

test('a mask ties redrawing to the brushed area, and needs a reference picture', () => {
  /** @param {{ prompt: unknown }} w */
  const nodes = (w) => /** @type {Record<string, { class_type: string, inputs: Record<string, any> }>} */ (w.prompt);

  const plain = nodes(buildWorkflow({ prompt: 'x', seed: 1 }));
  assert.deepEqual(plain['7'].inputs.latent_image, ['6', 0], 'no ref: an empty latent');
  assert.ok(!('14' in plain));

  const img2img = nodes(buildWorkflow({ prompt: 'x', seed: 1, ref: 'ref.png', strength: 0.6 }));
  assert.deepEqual(img2img['7'].inputs.latent_image, ['12', 0], 'img2img starts from the encoded reference');
  assert.equal(img2img['7'].inputs.denoise, 0.6);
  assert.ok(!('14' in img2img), 'no mask, no latent mask node');

  /* 局部重绘：采样起点换成带 mask 的 latent，denoise 取 1 让刷过的区域彻底重画 */
  const redraw = nodes(buildWorkflow({ prompt: 'x', seed: 1, ref: 'ref.png', mask: 'm.png', strength: 0.6 }));
  assert.deepEqual(redraw['7'].inputs.latent_image, ['14', 0]);
  assert.equal(redraw['7'].inputs.denoise, 1, 'the brushed area is fully redrawn, not blended');
  assert.equal(redraw['13'].class_type, 'LoadImage');
  assert.equal(redraw['13'].inputs.image, 'm.png');
  /* LoadImage 的第二输出已经是 `1 - alpha`（nodes.py），画布刷出的透明处正好变 1=重绘；
     这里若再多一层 InvertMask，整张会翻成全图重绘 —— 曾经踩过，所以断言它不存在。 */
  assert.ok(!('InvertMask' in Object.values(redraw).map((n) => n.class_type)), 'no extra inversion');
  assert.equal(redraw['14'].class_type, 'SetLatentNoiseMask');
  assert.deepEqual(redraw['14'].inputs.samples, ['12', 0]);
  assert.deepEqual(redraw['14'].inputs.mask, ['13', 1], 'the alpha-derived mask, straight from LoadImage');

  /* mask 单独出现没有意义：没有参考图就没有要保留的像素 */
  const maskOnly = nodes(buildWorkflow({ prompt: 'x', seed: 1, mask: 'm.png' }));
  assert.ok(!('14' in maskOnly), 'a mask without a reference is ignored');
  assert.deepEqual(maskOnly['7'].inputs.latent_image, ['6', 0]);
});

test('扩图把参考图放到更大的画布上，扩出来的四边靠 mask 重画', () => {
  /** @param {{ prompt: unknown }} w */
  const nodes = (w) => /** @type {Record<string, { class_type: string, inputs: Record<string, any> }>} */ (w.prompt);

  const padded = nodes(buildWorkflow({ prompt: 'x', seed: 1, ref: 'ref.png', expand: { left: 128, top: 0, right: 0, bottom: 64 } }));
  /* 不是把原图缩到 w×h，而是往外长：ImagePadForOutpaint 同时给「扩出来的地方」的 mask */
  assert.equal(padded['11'].class_type, 'ImagePadForOutpaint');
  assert.deepEqual(padded['11'].inputs.left, 128);
  assert.deepEqual(padded['11'].inputs.bottom, 64);
  assert.equal(padded['11'].inputs.feathering, 32, 'soft edge, otherwise the seam shows');
  assert.deepEqual(padded['12'].inputs.pixels, ['11', 0], 'the encoded start is the padded picture');
  assert.deepEqual(padded['14'].inputs.mask, ['11', 1], 'the mask is the padding node’s own second output');
  assert.deepEqual(padded['7'].inputs.latent_image, ['14', 0]);
  assert.equal(padded['7'].inputs.denoise, 1, 'the new area must be painted from scratch');

  /* 没有任何一边要长（服务端已经收到 0 的那种）就退回普通 img2img，不多挂一个节点 */
  const none = nodes(buildWorkflow({ prompt: 'x', seed: 1, ref: 'ref.png', expand: { left: 0, top: 0, right: 0, bottom: 0 } }));
  assert.equal(none['11'].class_type, 'ImageScale');
  assert.ok(!('14' in none));
  assert.ok(!('ImagePadForOutpaint' in Object.values(none).map((n) => n.class_type)));
});

test('两张以上参考图走 ReferenceMultiLatent；一张仍走 img2img', () => {  /** @param {{ prompt: unknown }} w */
  const nodes = (w) => /** @type {Record<string, { class_type: string, inputs: Record<string, any> }>} */ (w.prompt);

  /* 一张：保持 img2img —— 参考图编码成 latent 当采样起点 */
  const one = nodes(buildWorkflow({ prompt: 'x', seed: 1, refs: ['a.png'] }));
  assert.equal(one['12'].class_type, 'VAEEncode');
  assert.deepEqual(one['7'].inputs.latent_image, ['12', 0]);
  assert.ok(!('21' in one), '单张不需要多图节点');

  /* 两张：模型原生的 reference_latents，条件由 ReferenceMultiLatent 带出 */
  const two = nodes(buildWorkflow({ prompt: 'x', seed: 1, refs: ['a.png', 'b.png'] }));
  assert.equal(two['15'].inputs.image, 'a.png');
  assert.equal(two['16'].inputs.image, 'b.png');
  assert.equal(two['21'].class_type, 'ReferenceMultiLatent');
  assert.deepEqual(two['21'].inputs.positive, ['4', 0]);
  assert.deepEqual(two['21'].inputs.negative, ['5', 0]);
  assert.deepEqual(two['21'].inputs.vae, ['3', 0]);
  assert.deepEqual(two['21'].inputs.images, { image0: ['15', 0], image1: ['16', 0] }, 'autogrow 要嵌套在 images 下');
  assert.deepEqual(two['7'].inputs.positive, ['21', 0], '采样条件来自多图节点');
  assert.deepEqual(two['7'].inputs.negative, ['21', 1]);
  assert.deepEqual(two['7'].inputs.latent_image, ['6', 0], '起点是本节点的空 latent，尺寸由 ratio/size 决定');
  assert.equal(two['7'].inputs.denoise, 1, '参考不是起点，所以整张从噪声开始');
  assert.ok(!('12' in two), '多图不走单图的 img2img 编码');

  /* mask 与多图同时给：局部重绘只对单张成立，多图时忽略 mask */
  const withMask = nodes(buildWorkflow({ prompt: 'x', seed: 1, refs: ['a.png', 'b.png'], mask: 'm.png' }));
  assert.ok(!('14' in withMask), '多图时不套 mask');
});

test('装了 edit LoRA 时多图走 edit 工作流，image_strength 生效', () => {
  /** @param {{ prompt: unknown }} w */
  const nodes = (w) => /** @type {Record<string, { class_type: string, inputs: Record<string, any> }>} */ (w.prompt);

  const wf = nodes(buildWorkflow({ prompt: 'x', seed: 1, refs: ['a.png', 'b.png'],
    editLora: 'moss_image_edit_lora_rank_64_bf16.safetensors', refStrength: 1.5 }));

  /* SFT 之上叠 edit LoRA，采样用上了 LoRA 的模型 */
  assert.equal(wf['2'].class_type, 'LoraLoaderModelOnly');
  assert.equal(wf['2'].inputs.lora_name, 'moss_image_edit_lora_rank_64_bf16.safetensors');
  assert.deepEqual(wf['23'].inputs.model, ['2', 0]);

  /* ai-toolkit 格式才能让 image_strength 生效（Moss-Image-Edit 的 vision=False 会忽略它） */
  assert.equal(wf['20'].class_type, 'TextEncodeMOSSImageEdit');
  assert.equal(wf['20'].inputs.edit_format, 'ai-toolkit');
  assert.equal(wf['20'].inputs.image_strength, 1.5);
  assert.equal(wf['21'].inputs.image_strength, 1.5, '负向也用同一强度');

  /* autogrow 是点号平铺（images.image_N），不是嵌套 dict */
  assert.deepEqual(wf['20'].inputs['images.image_0'], ['10', 0]);
  assert.deepEqual(wf['20'].inputs['images.image_1'], ['11', 0]);
  assert.equal(wf['10'].inputs.image, 'a.png');
  assert.equal(wf['11'].inputs.image, 'b.png');

  /* flux2 的 VAE 要 128 通道 latent */
  assert.equal(wf['22'].class_type, 'EmptyFlux2LatentImage');
  assert.equal(wf['23'].inputs.denoise, 1);

  /* 没有 LoRA 时仍走 reference_latents（不出现 edit 节点） */
  const plain = nodes(buildWorkflow({ prompt: 'x', seed: 1, refs: ['a.png', 'b.png'] }));
  assert.ok(!Object.values(plain).some((n) => n.class_type === 'TextEncodeMOSSImageEdit'), '无 LoRA 不用 edit 编码');
});
