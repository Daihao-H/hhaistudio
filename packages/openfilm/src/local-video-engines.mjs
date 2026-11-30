// @ts-check
/**
 * Sulphur-3 / MiniMax-H3 video, made by the ComfyUI beside Studio (studio/server/moss.mjs). This file holds only
 * what is model-specific: the five weights, the ComfyUI workflow built from them, and the size/length limits that
 * keep a 12 GB card out of OOM. No process is started here, nothing is downloaded here.
 *
 * The GGUF files are loaded with ComfyUI-GGUF (UnetLoaderGGUF / CLIPLoaderGGUF). Their general.architecture tags are
 * `wan` / `qwen3vl` (borrowed labels), but ComfyUI detects the diffusion model from its state_dict as FLOW_AV (H3),
 * and the GGUF CLIP loader needs type='minimax'. These were verified against the pinned ComfyUI on 2026-11-30.
 */
/** The id the model list uses for video. */
export const VIDEO_ID = 'sulphur3_h3_video';
/** Its name wherever it is offered. */
export const VIDEO_NAME = 'Sulphur-3 H3';
/** MiniMax H3 is community-licensed (commercial use has conditions). */
export const VIDEO_LICENSE = 'MiniMax H3 Community License（商用有条件，见官方仓库）';
/** Where it comes from, for the licence page. */
export const VIDEO_SOURCE = 'https://hf-mirror.com/SulphurAI/Sulphur-3';
/** The GGUF quantization repo. */
export const VIDEO_REPO = 'Abiray/Sulphur-3-GGUF';

/**
 * @typedef {{ key: 'dit' | 'clip' | 'video_vae' | 'audio_vae' | 'lora',
 *   folder: 'diffusion_models' | 'text_encoders' | 'vae' | 'loras', file: string,
 *   bytes: number, name: string }} Weight
 */

/** The five files, in the order a missing one is named. Sizes verified after download (2026-11-30). */
export const WEIGHTS = /** @type {Weight[]} */ ([
  { key: 'dit', folder: 'diffusion_models', file: 'Sulphur-3-Q3_K_M.gguf', bytes: 8_902_845_536, name: '扩散模型（Q3_K_M）' },
  { key: 'clip', folder: 'text_encoders', file: 'Qwen3vl_32b_h3-Q3_K_M.gguf', bytes: 12_001_428_448, name: '文本编码器（Q3_K_M）' },
  { key: 'video_vae', folder: 'vae', file: 'minimax_h3_video_vae_int8_convrot.safetensors', bytes: 2_811_065_184, name: '视频 VAE（INT8）' },
  { key: 'audio_vae', folder: 'vae', file: 'minimax_h3_audio_vae_fp32.safetensors', bytes: 605_254_808, name: '音频 VAE（FP32）' },
  { key: 'lora', folder: 'loras', file: 'minimax_h3_ref2v_turbo_fusion_8step_v1.0_lite_r32_comfyui.safetensors', bytes: 808_241_732, name: 'Turbo Fusion 加速 LoRA（8 步 Lite）' },
]);

/** Download address of a weight under hf-mirror (直连 huggingface.co times out on this machine). @param {Weight} weight */
export function weightUrl(weight) {
  const repo = weight.folder === 'diffusion_models' ? VIDEO_REPO
    : weight.folder === 'text_encoders' ? 'Abiray/Qwen3-VL-32B-Instruct-GGUF'
      : weight.folder === 'loras' ? 'lightx2v/Minimax-H3-Turbo-Fusion' : 'Comfy-Org/MiniMax-H3';
  return `https://hf-mirror.com/${repo}/resolve/main/${weight.folder}/${weight.file}`;
}

/** 12 GB card: keep the frame area modest. Width/height are multiples of 32; frames snap to the model's 17k+5 grid. */
export const MAX_SIDE = 832;
/** MiniMaxH3ImageToVideo: length is `17k+5` (step 17), default 124 (~5 s), trained range ~124–362. On a 12 GB card
 * we use the smallest valid lengths; below the trained range quality drops, and longer clips get very slow. */
export const MIN_FRAMES = 22; // 17*1+5
export const MAX_FRAMES = 124; // 17*7+5, the low end of the trained range
/** Snap any frame count onto the model's 17k+5 grid, clamped to [MIN_FRAMES, MAX_FRAMES]. @param {unknown} raw */
export function snapFrames(raw) {
  const n = Math.round(Number(raw) || 22);
  const snapped = 5 + Math.round((n - 5) / 17) * 17;
  return Math.max(MIN_FRAMES, Math.min(MAX_FRAMES, snapped));
}

/** @param {number} width @param {number} height */
export const sizeOk = (width, height) => width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE && width % 32 === 0 && height % 32 === 0;

/**
 * The ComfyUI workflow (API format). Built, not pasted, so a later LoRA or node change touches only this function.
 * Node ids are stable because moss.mjs names stages by them (see NODE_SAY_VIDEO there).
 * @param {{ prompt: string, width?: number, height?: number, frames?: number, steps?: number, seed?: number,
 *   firstFrame?: string, lastFrame?: string, turbo?: boolean }} asked
 * @param {{ dit?: string, clip?: string, videoVae?: string, audioVae?: string, lora?: string }} [names]
 */
export function buildVideoWorkflow({ prompt, width = 832, height = 480, frames = 22, steps = 8, seed = -1, firstFrame = '', lastFrame = '', turbo = false }, names = {}) {
  const w = Math.max(256, Math.min(MAX_SIDE, Math.round(width / 32) * 32));
  const h = Math.max(256, Math.min(MAX_SIDE, Math.round(height / 32) * 32));
  const length = snapFrames(frames);
  /* The turbo LoRA is NOT applied by default: on Q3_K GGUF it throws `shape '[96768, 8]' is invalid`, because the
     quantized tensors differ from the LoRA's expected layout. With turbo off, 8 steps of plain euler is the safe
     path; on an unquantized / higher-VRAM model the caller can set turbo=true to use the 8-step Lite LoRA. */
  const useTurbo = turbo === true;
  const count = Math.max(1, Math.min(20, Math.round(Number(steps) || (useTurbo ? 4 : 8))));
  const chosen = seed === undefined || seed === null || Number(seed) < 0 ? Math.floor(Math.random() * 2 ** 31) : Math.trunc(Number(seed));
  const dit = names.dit ?? WEIGHTS[0].file;
  const clip = names.clip ?? WEIGHTS[1].file;
  const videoVae = names.videoVae ?? WEIGHTS[2].file;
  const audioVae = names.audioVae ?? WEIGHTS[3].file;
  const lora = names.lora ?? WEIGHTS[4].file;
  /** @type {[string, number]} ComfyUI node reference: the sampler/guider model comes from this node's first output. */
  const modelNode = useTurbo ? ['5', 0] : ['1', 0];
  const nodes = {
    /* Advanced loader sets ops.Linear.dequant_dtype globally; float16 keeps dequantized Q3_K weights half-size,
     * which is what keeps the 8.3 GB DiT and the 11.2 GB text encoder inside a 12 GB card. */
    '1': { class_type: 'UnetLoaderGGUFAdvanced',
      inputs: { unet_name: dit, dequant_dtype: 'float16', patch_dtype: 'default', patch_on_device: false } },
    '2': { class_type: 'CLIPLoaderGGUF', inputs: { clip_name: clip, type: 'minimax' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: videoVae } },
    '4': { class_type: 'VAELoader', inputs: { vae_name: audioVae } },
    ...(useTurbo ? { '5': { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], lora_name: lora, strength_model: 1.0 } } } : {}),
    '6': { class_type: 'MiniMaxH3ImageToVideo', inputs: {
      clip: ['2', 0], vae: ['3', 0], prompt: String(prompt ?? '').trim(), width: w, height: h, length,
      ...(firstFrame ? { first_frame: firstFrame } : {}), ...(lastFrame ? { last_frame: lastFrame } : {}),
    } },
    '7': { class_type: 'BasicScheduler', inputs: { model: modelNode, scheduler: 'simple', steps: count, denoise: 1.0 } },
    '8': { class_type: 'BasicGuider', inputs: { model: modelNode, conditioning: ['6', 0] } },
    '9': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    '10': { class_type: 'RandomNoise', inputs: { noise_seed: chosen } },
    '11': { class_type: 'SamplerCustomAdvanced', inputs: {
      noise: ['10', 0], guider: ['8', 0], sampler: ['9', 0], sigmas: ['7', 0], latent_image: ['6', 1],
    } },
    '12': { class_type: 'VAEDecode', inputs: { samples: ['11', 0], vae: ['3', 0] } },
    '13': { class_type: 'VAEDecodeAudio', inputs: { samples: ['11', 1], vae: ['4', 0] } },
    '14': { class_type: 'CreateVideo', inputs: { images: ['12', 0], audio: ['13', 0], fps: 24.0 } },
    '15': { class_type: 'SaveVideo', inputs: { video: ['14', 0], filename_prefix: 'h3_video', format: 'auto' } },
  };
  return { seed: chosen, prompt: nodes, size: { width: w, height: h }, length, steps: count };
}

/**
 * The weights under a root, and which are missing. A file of the right name but wrong size is reported missing so
 * the person re-downloads instead of hitting a load error later. @param {string} root @param {(at: string) => { size: number } | null} [inspect]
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
