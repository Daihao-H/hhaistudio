// @ts-check
/**
 * MOSS-Image, the picture model of a ComfyUI folder on this computer: what it is made of, where its weights are looked
 * for, and the workflow it is asked with. No process is started here (studio/server/moss.mjs does that) and nothing is
 * downloaded: a picture is made by a ComfyUI the person already has, with weights they already downloaded or pointed at.
 *
 * The three files and their digests are the ones this project was set up with (2026-11-19, hf-mirror). A weight found
 * elsewhere is used as it is if its size matches; a download is checked against the digest before it is kept.
 */

/** The id the model list uses for it. */
export const MOSS_ID = 'moss_image_int8';
/** Its name wherever it is offered. */
export const MOSS_NAME = 'MOSS-Image INT8';
/** Said wherever it is named: the DiT is Apache-2.0; the two others are still being checked (方案 §5). */
export const MOSS_LICENSE = 'Apache-2.0（DiT）· 编码器 / VAE 待核对，商用前须确认';
/** Where it comes from, for the licence page. */
export const MOSS_SOURCE = 'https://hf-mirror.com/Comfy-Org/MOSS-Image';
/** The repository these files are in (a download's path under it). */
export const MOSS_REPO = 'Comfy-Org/MOSS-Image';

/**
 * @typedef {{ key: 'dit' | 'clip' | 'vae', folder: 'diffusion_models' | 'text_encoders' | 'vae', file: string,
 *   bytes: number, sha256: string, name: string }} Weight
 */

/** The weights, in the order a missing one is named. */
export const WEIGHTS = /** @type {Weight[]} */ ([
  { key: 'dit', folder: 'diffusion_models', file: 'moss_image_sft_int8_convrot.safetensors', bytes: 5_413_698_958,
    sha256: 'b4d1475bc7eeffd7b809e82ea13a1fba1fb85c4e18365af3813722faa5c0fe4f', name: 'DiT（扩散模型）' },
  { key: 'clip', folder: 'text_encoders', file: 'qwen3.5_9b_w4a8_gptq.safetensors', bytes: 7_343_591_088,
    sha256: '4cc6a1543ad2061806da46f35f90cadb4801dcba246c44782cf42ec0feb6407c', name: '文本编码器' },
  { key: 'vae', folder: 'vae', file: 'flux2-vae_small.safetensors', bytes: 249_521_340,
    sha256: 'd8d52ba036475f5fb07c8b435e176d3d97ebfa82f0d1a1c317f9cc1e25bd013b', name: 'VAE' },
]);

/** The download address of a weight, under the mirror the project uses (直连 huggingface.co 在本机超时). @param {Weight} weight @param {string} [mirror] */
export function weightUrl(weight, mirror = 'https://hf-mirror.com') {
  return `${mirror}/${MOSS_REPO}/resolve/main/${weight.folder}/${weight.file}`;
}

/** The picture a node is asked for, kept within what 12 GB of memory makes in a reasonable time. */
export const MAX_SIDE = 1024;
export const MAX_PIXELS = 1024 * 1024;

/** @param {number} width @param {number} height */
export const sizeOk = (width, height) => width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_PIXELS;

/**
 * 多图参考的第二条路：edit LoRA + `TextEncodeMOSSImageEdit`。比 `ReferenceMultiLatent` 更忠实参考图——
 * 实测同一组参考图，前者把纯蓝釉花瓶还原成纯蓝釉，后者会画成青花瓷。`edit_format` 必须用 ai-toolkit 系，
 * 否则 `image_strength` 不生效（Moss-Image-Edit 的 vision=False 且带 vae，权重被忽略）。
 */
function buildEditWorkflow(
  /** @type {{ prompt: string, w: number, h: number, steps: number, cfg: number, seed: number, refs: string[],
   *   refStrength: number, editLora: string, dit: string, clip: string, vae: string }} */
  { prompt, w, h, steps, cfg, seed, refs, refStrength, editLora, dit, clip, vae },
) {
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: dit, weight_dtype: 'default' } },
    '2': { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], lora_name: editLora, strength_model: 1 } },
    '3': { class_type: 'CLIPLoader', inputs: { clip_name: clip, type: 'moss_image' } },
    '4': { class_type: 'VAELoader', inputs: { vae_name: vae } },
  };
  /* 参考图：每张一个 LoadImage；autogrow 要点号平铺（images.image_0），嵌套 dict 会被判缺输入 */
  refs.forEach((file, i) => {
    nodes[String(10 + i)] = { class_type: 'LoadImage', inputs: { image: file } };
  });
  /** @type {Record<string, unknown>} */
  const pictures = {};
  refs.forEach((_, i) => { pictures[`images.image_${i}`] = [String(10 + i), 0]; });
  nodes['20'] = { class_type: 'TextEncodeMOSSImageEdit', inputs: { clip: ['3', 0], vae: ['4', 0], prompt,
    edit_format: 'ai-toolkit', image_strength: refStrength, ...pictures } };
  nodes['21'] = { class_type: 'TextEncodeMOSSImageEdit', inputs: { clip: ['3', 0], vae: ['4', 0],
    prompt: 'blurry, washed out, deformed, watermark', edit_format: 'ai-toolkit', image_strength: refStrength, ...pictures } };
  /* flux2 的 VAE 用 128 通道 latent（h//16），不是 EmptyLatentImage 的 4 通道 */
  nodes['22'] = { class_type: 'EmptyFlux2LatentImage', inputs: { width: w, height: h, batch_size: 1 } };
  nodes['23'] = { class_type: 'KSampler', inputs: { model: ['2', 0], positive: ['20', 0], negative: ['21', 0],
    latent_image: ['22', 0], seed, steps, cfg, sampler_name: 'euler', scheduler: 'normal', denoise: 1 } };
  nodes['24'] = { class_type: 'VAEDecode', inputs: { samples: ['23', 0], vae: ['4', 0] } };
  nodes['25'] = { class_type: 'SaveImage', inputs: { images: ['24', 0], filename_prefix: 'moss_image' } };
  return { seed, prompt: nodes, size: { width: w, height: h } };
}

/**
 * The workflow ComfyUI is asked with (API format): the INT8 DiT, the qwen encoder, the small VAE, Euler at 50 steps
 * and CFG 3 by default. The JSON is built, not pasted, so a later LoRA or layout node only changes this function.
 *
 * The DiT is loaded with `weight_dtype: default`: its file is already INT8 (the name says so), and ComfyUI's loader
 * takes the dtype of the tensors as they are.
 */
export function buildWorkflow(
  /** @type {{ prompt: string, width?: number, height?: number, steps?: number, cfg?: number, seed?: number, ref?: string,
   *   refs?: string[], mask?: string, strength?: number, refStrength?: number, editLora?: string,
   *   expand?: { left: number, top: number, right: number, bottom: number } }} */
  { prompt, width = 1024, height = 1024, steps = 50, cfg = 3, seed = -1, ref = '', refs = undefined,
    mask = '', strength = 0.6, refStrength = 1, editLora = '', expand = undefined },
  /** @type {{ dit?: string, clip?: string, vae?: string }} */
  names = {},
) {
  const w = Math.max(64, Math.min(MAX_SIDE, Math.round(width / 64) * 64));
  const h = Math.max(64, Math.min(MAX_SIDE, Math.round(height / 64) * 64));
  const count = Math.max(1, Math.min(50, Math.round(steps)));
  const scale = Math.max(1, Math.min(8, Number(cfg) || 3));
  const chosen = seed === undefined || seed === null || Number(seed) < 0 ? Math.floor(Math.random() * 2 ** 31) : Math.trunc(Number(seed));
  const dit = names.dit ?? WEIGHTS[0].file;
  const clip = names.clip ?? WEIGHTS[1].file;
  const vae = names.vae ?? WEIGHTS[2].file;
  /* 参考图有两条路，语义不同：
     - 一张：img2img —— 编码成 latent 当采样起点，denoise 由 strength 决定（「照这张改」）。
     - 多张：ReferenceMultiLatent —— 走模型原生的 reference_latents（model_base.MOSSImage 处理
       ref_latents / ref_kv / reference_latents_method），参考图只作注意力条件；采样仍从本节点的空 latent 起，
       尺寸由 ratio/size 决定，不会被第一张参考图带跑。
     局部重绘（mask）只在单张时成立：SetLatentNoiseMask 把采样限定在刷过的区域。 */
  const list = (Array.isArray(refs) ? refs : []).filter(Boolean);
  const one = list.length ? list : (ref ? [ref] : []);
  const many = one.length > 1;
  /* 扩图（outpaint）：单张参考图 + 四边要扩多少像素。ComfyUI 的 ImagePadForOutpaint 把图放到一张更大的画布上、
     同时给出「扩出来的地方」的 mask（新建区为 1，原图区为 0），正好是 SetLatentNoiseMask 要的语义——
     和局部重绘用同一条采样路，只是 mask 由节点生成而不是画布刷出来（2026-12-29 加）。 */
  const pads = expand && one.length === 1 && !many ? {
    left: Math.max(0, Math.round(Number(expand.left) || 0)),
    top: Math.max(0, Math.round(Number(expand.top) || 0)),
    right: Math.max(0, Math.round(Number(expand.right) || 0)),
    bottom: Math.max(0, Math.round(Number(expand.bottom) || 0)),
  } : null;
  const padded = Boolean(pads && (pads.left + pads.top + pads.right + pads.bottom) > 0);
  /* 装了 edit LoRA 就优先走它：对参考图的还原度明显更高（见 buildEditWorkflow 的注释） */
  if (many && editLora) {
    return buildEditWorkflow({ prompt, w, h, steps: count, cfg: scale, seed: chosen, refs: one,
      refStrength: Math.max(0, Math.min(4, Number(refStrength) || 1)), editLora, dit, clip, vae });
  }
  const redraw = Boolean(mask && one.length === 1 && !padded);
  const denoise = redraw || padded || many ? 1 : one.length ? Math.max(0.05, Math.min(0.95, Number(strength) || 0.6)) : 1;
  /** @type {[string, number]} 采样起点：局部重绘走 mask 后的 latent，扩图走「补齐后那张」的 latent，单图走编码后的参考图，多图/文生图走空 latent */
  const latentNode = redraw || padded ? ['14', 0] : one.length && !many ? ['12', 0] : ['6', 0];
  /** @type {[string, number]} 多图时正/负条件由 ReferenceMultiLatent 带出参考 latent */
  const positiveNode = many ? ['21', 0] : ['4', 0];
  /** @type {[string, number]} */
  const negativeNode = many ? ['21', 1] : ['5', 0];
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: dit, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: clip, type: 'moss_image' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: vae } },
    '4': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 0] } },
    '5': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['2', 0] } },
    '6': { class_type: 'EmptyLatentImage', inputs: { width: w, height: h, batch_size: 1 } },
    '7': { class_type: 'KSampler', inputs: { model: ['1', 0], positive: positiveNode, negative: negativeNode, latent_image: latentNode,
      seed: chosen, steps: count, cfg: scale, sampler_name: 'euler', scheduler: 'normal', denoise } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } },
    '9': { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'moss_image' } },
  };
  if (one.length === 1) {
    nodes['10'] = { class_type: 'LoadImage', inputs: { image: one[0] ?? '' } };
    /* 扩图：不是把参考图缩到 w×h，而是把它放到更大的画布上，扩出来的四边交给采样去补 */
    nodes['11'] = padded
      ? { class_type: 'ImagePadForOutpaint', inputs: { image: ['10', 0],
        left: /** @type {any} */ (pads).left, top: /** @type {any} */ (pads).top,
        right: /** @type {any} */ (pads).right, bottom: /** @type {any} */ (pads).bottom, feathering: 32 } }
      : { class_type: 'ImageScale', inputs: { image: ['10', 0], upscale_method: 'lanczos', width: w, height: h, crop: 'center' } };
    nodes['12'] = { class_type: 'VAEEncode', inputs: { pixels: ['11', 0], vae: ['3', 0] } };
  }
  if (padded) {
    /* 补齐节点的第二输出就是「扩出来处为 1」的 mask，不用再套 InvertMask */
    nodes['14'] = { class_type: 'SetLatentNoiseMask', inputs: { samples: ['12', 0], mask: ['11', 1] } };
  }
  if (redraw) {
    /* 不要再套 InvertMask：ComfyUI 的 LoadImage 已经把 alpha 反转过了（nodes.py 的 `mask = 1. - alpha`）。
       画布刷出的 mask 是「刷过处透明」（alpha=0），LoadImage 的第二输出因此正好是 1 = 重绘此处，
       正是 SetLatentNoiseMask 要的语义。多反一次会把整张变成全图重绘（2026-12-01 实测踩过）。 */
    nodes['13'] = { class_type: 'LoadImage', inputs: { image: mask } };
    nodes['14'] = { class_type: 'SetLatentNoiseMask', inputs: { samples: ['12', 0], mask: ['13', 1] } };
  }
  if (many) {
    /* 多图参考：每张一个 LoadImage（从 15 编号，避开单图/mask 用的 10–14），
       ReferenceMultiLatent 把它们编码进 positive/negative 的 reference_latents；采样起点仍是 6 的空 latent。 */
    one.forEach((file, i) => {
      nodes[String(15 + i)] = { class_type: 'LoadImage', inputs: { image: file } };
    });
    nodes['21'] = {
      class_type: 'ReferenceMultiLatent',
      inputs: {
        positive: ['4', 0], negative: ['5', 0], vae: ['3', 0],
        /* COMFY_DYNAMICCOMBO_V3：这里传的是选项 key 本身（字符串）。ComfyUI 的 _expand_schema_for_dynamic
           拿它去匹配 option["key"] 再展开嵌套输入；写成对象会匹配不上，execute 直接收不到 resolution。 */
        resolution: 'keep resolution',
        /* images 是 COMFY_AUTOGROW_V3：键为 image0、image1…，整体挂在 images 下，不能平铺到 inputs 顶层 */
        images: Object.fromEntries(one.map((_, i) => [`image${i}`, [String(15 + i), 0]])),
      },
    };
  }
  return { seed: chosen, prompt: nodes, size: { width: w, height: h } };
}

/* ───────────────────────── Ideogram 4.6（INT8 ConvRot 整合包） ─────────────────────────
 * 第三方 ComfyUI 原生移植（AI-Joe-git/Ideogram-4.6-dev-ComfyUI-INT8）：官方 4.6 架构 + ComfyUI 原生节点，
 * 需要给 ComfyUI 打 patches/comfyui-ideogram46-native.patch（节点 Ideogram4Scheduler46 / Ideogram4MagicPrompt /
 * Ideogram4Snapback）。四个文件按 ComfyUI 目录规范放在同一根下，由 extra_model_paths 暴露给 ComfyUI。
 * 图的形状照抄仓库 workflows/*.api.json：BasicGuider + SamplerCustomAdvanced，不再套 KSampler。 */

/** The id the model list uses for it. */
export const IDEOGRAM_ID = 'ideogram46_int8';
/** Its name wherever it is offered. */
export const IDEOGRAM_NAME = 'Ideogram 4.6 INT8';
/** Said wherever it is named: 官方权重是「非商用」许可，整合包只做量化转换。 */
export const IDEOGRAM_LICENSE = 'Ideogram 4.6 非商用许可（ideogram-ai/Ideogram-4.6-dev-NON-COMMERCIAL）· INT8 量化由 AI-Joe-git 整合';
/** Where it comes from, for the licence page. */
export const IDEOGRAM_SOURCE = 'https://hf-mirror.com/AI-Joe-git/Ideogram-4.6-dev-ComfyUI-INT8';
/** The repository these files are in (a download's path under it). */
export const IDEOGRAM_REPO = 'AI-Joe-git/Ideogram-4.6-dev-ComfyUI-INT8';

/** 四个文件的落盘名（HHAI 这边下下来时改了名，更短好认；字节数与上游一致）。 */
export const IDEOGRAM_FILES = /** @type {{ dit: string, clip: string, vae: string, magic: string }} */ ({
  dit: 'ideogram_4.6_int8_convrot.safetensors',
  clip: 'qwen3vl_8b_int8_convrot.safetensors',
  vae: 'flux2-vae.safetensors',
  magic: 'qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors',
});

/** 权重所在的那一层目录名：modelRoot / modelFolders 下面找这个文件夹。 */
export const IDEOGRAM_DIR = 'Ideogram-4.6';

/** 一张图的上下限：作者在 128 GB 统一内存上 1024² 峰值 18.8 GB；12 GB 卡靠卸载跑到 1024 这一档，再大不划算。 */
export const IDEOGRAM_MAX_SIDE = 1344;
export const IDEOGRAM_MAX_PIXELS = 1050000;

/** @param {number} width @param {number} height */
export const ideogramSizeOk = (width, height) => width > 0 && height > 0
  && width <= IDEOGRAM_MAX_SIDE && height <= IDEOGRAM_MAX_SIDE && width * height <= IDEOGRAM_MAX_PIXELS;

/**
 * Ideogram 4.6 的整张图（API 格式）。三种接法合并在这一个函数里：
 * - 纯文生：CLIPTextEncode → BasicGuider。
 * - 改图（一张或多张参考）：每张 LoadImage → VAEEncode → ReferenceLatent 串成一条条件链（官方 03 的画法）。
 * - Magic Prompt：LoraLoader 只开 CLIP 侧（strength_model 0、strength_clip 1）→ Ideogram4MagicPrompt 改写成
 *   成稿级别的长提示词，再交给 CLIPTextEncode。
 * - Snapback：结果与参考图逐像素比对，只保留改动过的区域，其余贴回原图（官方 05 的收尾）。
 * 节点的 id 固定：采样 10、解码 11、保存 12（有 Snapback 时 13、保存 14），进度按它们报。
 * @param {{ prompt: string, width?: number, height?: number, steps?: number, seed?: number, ref?: string,
 *   refs?: string[], magic?: boolean, snapback?: boolean }} asked
 * @param {{ dit?: string, clip?: string, vae?: string, magic?: string }} [names]
 */
export function buildIdeogramWorkflow(
  { prompt, width = 1024, height = 1024, steps = 12, seed = -1, ref = '', refs = undefined,
    magic = false, snapback = false },
  names = {},
) {
  const w = Math.max(64, Math.min(IDEOGRAM_MAX_SIDE, Math.round(width / 64) * 64));
  const h = Math.max(64, Math.min(IDEOGRAM_MAX_SIDE, Math.round(height / 64) * 64));
  const count = Math.max(1, Math.min(50, Math.round(steps)));
  const chosen = seed === undefined || seed === null || Number(seed) < 0 ? Math.floor(Math.random() * 2 ** 31) : Math.trunc(Number(seed));
  const dit = names.dit ?? IDEOGRAM_FILES.dit;
  const clip = names.clip ?? IDEOGRAM_FILES.clip;
  const vae = names.vae ?? IDEOGRAM_FILES.vae;
  const magicLora = names.magic ?? IDEOGRAM_FILES.magic;
  const list = (Array.isArray(refs) ? refs : []).filter(Boolean);
  const one = list.length ? list : (ref ? [ref] : []);

  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: dit, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: clip, type: 'ideogram4', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: vae } },
  };
  /* Magic Prompt 的 LoRA：官方 05 的接法，只改 CLIP，不动采样权重 */
  const clipFrom = magic ? ['6', 1] : ['2', 0];
  const modelFrom = ['1', 0];
  if (magic) {
    nodes['6'] = { class_type: 'LoraLoader', inputs: { model: ['1', 0], clip: ['2', 0], lora_name: magicLora,
      strength_model: 0, strength_clip: 1 } };
  }
  /* 参考图：每张 LoadImage → VAEEncode；ReferenceLatent 把它们一张张挂到条件上（链式，官方 03 的写法） */
  one.forEach((file, i) => {
    nodes[String(20 + i)] = { class_type: 'LoadImage', inputs: { image: file } };
    nodes[String(30 + i)] = { class_type: 'VAEEncode', inputs: { pixels: [String(20 + i), 0], vae: ['3', 0] } };
  });
  /* 提示词：Magic Prompt 先改写成官方口径的长提示词，再编码 */
  if (magic) {
    /** @type {Record<string, unknown>} */
    const magicInputs = { clip: clipFrom, prompt, mode: one.length ? 'image_to_image' : 'text_to_image',
      width: w, height: h, aspect_ratio: '', max_length: 4096, temperature: 0.7, top_k: 20, top_p: 0.8,
      repetition_penalty: 1, seed: chosen };
    if (one.length === 1) magicInputs.image = ['20', 0];
    nodes['7'] = { class_type: 'Ideogram4MagicPrompt', inputs: magicInputs };
    nodes['4'] = { class_type: 'CLIPTextEncode', inputs: { clip: clipFrom, text: ['7', 0] } };
  } else {
    nodes['4'] = { class_type: 'CLIPTextEncode', inputs: { clip: clipFrom, text: prompt } };
  }
  let positive = /** @type {[string, number]} */ (['4', 0]);
  one.forEach((_, i) => {
    nodes[String(40 + i)] = { class_type: 'ReferenceLatent', inputs: { conditioning: positive, latent: [String(30 + i), 0] } };
    positive = [String(40 + i), 0];
  });
  nodes['5'] = { class_type: 'EmptyFlux2LatentImage', inputs: { width: w, height: h, batch_size: 1 } };
  nodes['8'] = { class_type: 'RandomNoise', inputs: { noise_seed: chosen } };
  nodes['9'] = { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } };
  /* mu / std / alpha 是 4.6 参考通路自己的 sigma 分布，官方三个工作流一致，不作为旋钮 */
  nodes['15'] = { class_type: 'Ideogram4Scheduler46', inputs: { steps: count, width: w, height: h, mu: 1.25, std: 2.25, alpha: 0.25 } };
  nodes['16'] = { class_type: 'BasicGuider', inputs: { model: modelFrom, conditioning: positive } };
  nodes['10'] = { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['8', 0], guider: ['16', 0], sampler: ['9', 0],
    sigmas: ['15', 0], latent_image: ['5', 0] } };
  nodes['11'] = { class_type: 'VAEDecode', inputs: { samples: ['10', 0], vae: ['3', 0] } };
  /* Snapback 需要一张参考图做像素级对齐；没有参考图时它无从谈起，自动降级成普通出图 */
  if (snapback && one.length === 1) {
    nodes['13'] = { class_type: 'Ideogram4Snapback', inputs: { image: ['11', 0], reference: ['20', 0],
      change_threshold: 15, blur: 8, feather: 60, shade_match: true, filename_prefix: 'ideogram46/snapback' } };
    nodes['14'] = { class_type: 'SaveImage', inputs: { images: ['13', 0], filename_prefix: 'ideogram46/edit' } };
  } else {
    nodes['12'] = { class_type: 'SaveImage', inputs: { images: ['11', 0], filename_prefix: 'ideogram46/image' } };
  }
  return { seed: chosen, prompt: nodes, size: { width: w, height: h },
    samplerNode: '10', decodeNode: '11', saveNode: snapback && one.length === 1 ? '14' : '12',
    magic: Boolean(magic), snapback: Boolean(snapback && one.length === 1), refs: one.length };
}

/** Ideogram 的四个文件在某个根下在不在（LOra 可选：没有就关掉 Magic Prompt）。 */
export function ideogramWeightsAt(/** @type {string} */ root, /** @type {((at: string) => { size: number } | null) | undefined} */ inspect) {
  const want = [
    { key: 'dit', folder: 'diffusion_models', file: IDEOGRAM_FILES.dit },
    { key: 'clip', folder: 'text_encoders', file: IDEOGRAM_FILES.clip },
    { key: 'vae', folder: 'vae', file: IDEOGRAM_FILES.vae },
  ];
  /** @type {Record<string, string>} */
  const found = {};
  const missing = [];
  for (const weight of want) {
    const at = `${root}\\${weight.folder}\\${weight.file}`;
    const seen = inspect ? inspect(at) : null;
    if (seen && seen.size > 1024 * 1024) found[weight.key] = at;
    else missing.push({ ...weight, at, wrongSize: seen?.size ?? null });
  }
  const magicAt = `${root}\\loras\\${IDEOGRAM_FILES.magic}`;
  const magicSeen = inspect ? inspect(magicAt) : null;
  const magic = magicSeen && magicSeen.size > 1024 * 1024 ? magicAt : '';
  return { root, found, missing, magic };
}

/**
 * The weights under a root, and which of them are not there. A file of the right name but another size is reported
 * missing with `wrongSize`, so the person is told to download it again rather than get a load error later.
 * @param {string} root @param {(at: string) => { size: number } | null} [inspect]
 */
export function weightsAt(root, inspect) {
  /** @type {Record<string, string>} */
  const found = {};
  const missing = [];
  for (const weight of WEIGHTS) {
    const at = `${root}\\${weight.folder}\\${weight.file}`;
    const seen = inspect ? inspect(at) : null;
    if (seen && seen.size === weight.bytes) found[weight.key] = at;
    else missing.push({ ...weight, at, wrongSize: seen?.size ?? null });
  }
  return { root, found, missing };
}
