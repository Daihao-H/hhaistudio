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
 * The workflow ComfyUI is asked with (API format): the INT8 DiT, the qwen encoder, the small VAE, Euler at 50 steps
 * and CFG 3 by default. The JSON is built, not pasted, so a later LoRA or layout node only changes this function.
 *
 * The DiT is loaded with `weight_dtype: default`: its file is already INT8 (the name says so), and ComfyUI's loader
 * takes the dtype of the tensors as they are.
 * @param {{ prompt: string, width?: number, height?: number, steps?: number, cfg?: number, seed?: number, ref?: string, strength?: number }} asked
 * @param {{ dit?: string, clip?: string, vae?: string }} [names] the file names as ComfyUI sees them
 */
export function buildWorkflow({ prompt, width = 1024, height = 1024, steps = 50, cfg = 3, seed = -1, ref = '', strength = 0.6 }, names = {}) {
  const w = Math.max(64, Math.min(MAX_SIDE, Math.round(width / 64) * 64));
  const h = Math.max(64, Math.min(MAX_SIDE, Math.round(height / 64) * 64));
  const count = Math.max(1, Math.min(50, Math.round(steps)));
  const scale = Math.max(1, Math.min(8, Number(cfg) || 3));
  const chosen = seed === undefined || seed === null || Number(seed) < 0 ? Math.floor(Math.random() * 2 ** 31) : Math.trunc(Number(seed));
  const dit = names.dit ?? WEIGHTS[0].file;
  const clip = names.clip ?? WEIGHTS[1].file;
  const vae = names.vae ?? WEIGHTS[2].file;
  /* 图生图：参考图先缩到这次要的尺寸，再编码成 latent；denoise 越低越接近参考图 */
  const denoise = ref ? Math.max(0.05, Math.min(0.95, Number(strength) || 0.6)) : 1;
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: dit, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: clip, type: 'moss_image' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: vae } },
    '4': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 0] } },
    '5': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['2', 0] } },
    '6': { class_type: 'EmptyLatentImage', inputs: { width: w, height: h, batch_size: 1 } },
    '7': { class_type: 'KSampler', inputs: { model: ['1', 0], positive: ['4', 0], negative: ['5', 0], latent_image: ref ? ['12', 0] : ['6', 0],
      seed: chosen, steps: count, cfg: scale, sampler_name: 'euler', scheduler: 'normal', denoise } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } },
    '9': { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'moss_image' } },
  };
  if (ref) {
    nodes['10'] = { class_type: 'LoadImage', inputs: { image: ref } };
    nodes['11'] = { class_type: 'ImageScale', inputs: { image: ['10', 0], upscale_method: 'lanczos', width: w, height: h, crop: 'center' } };
    nodes['12'] = { class_type: 'VAEEncode', inputs: { pixels: ['11', 0], vae: ['3', 0] } };
  }
  return { seed: chosen, prompt: nodes, size: { width: w, height: h } };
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
