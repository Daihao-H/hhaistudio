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

/**
 * Preferred text encoders, tried in order. The 32B Q3_K (~12 GB) cannot cold-load on a 12 GB card: GGUF's
 * `dequantize_blocks_Q3_K` peaks >11 GB. Measured 2026-11-30: Q2_K (~7.9 GB) has the SAME peak (>10.5 GB), proving
 * the OOM is from Python-level dequantization intermediates, not file size — so shrinking the GGUF cannot fix it.
 *
 * The reliable path is the official int8_convrot safetensors: ComfyUI detects the `.comfy_quant` keys, builds
 * `mixed_precision_ops`, and computes with native int8 kernels (RTX 2060 sm_75 has supports_int8_compute=True;
 * fp8/nvfp4 are disabled but int8 is not). That avoids the GGUF dequant spike entirely. It loads through the NATIVE
 * `CLIPLoader` (type='minimax'), not CLIPLoaderGGUF. Verified from the file header (curl -r): 1602 tensors,
 * `.comfy_quant` keys present, `minimax_h3_te` metadata, 351 visual tensors, 350 weight_scale groups.
 *
 * Fallback order: int8_convrot (native) > Q2 GGUF > stock Q3_K_M GGUF. Each entry: exact filename under
 * text_encoders/, exact byte size, its repo on hf-mirror, and which loader node it needs.
 * @type {{file: string, bytes: number, repo: string, name: string, loader: 'native' | 'gguf'}[]}
 */
export const CLIP_PREFERRED = [
  { file: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors', bytes: 27_141_342_152,
    repo: 'Comfy-Org/MiniMax-H3', name: '文本编码器（INT8 ConvRot，原生加载）', loader: 'native' },
  { file: 'Qwen3_VL_32B_MiniMax_H3_Q2.gguf', bytes: 8_487_968_160,
    repo: 'Raretutor/Qwen3-VL-32B-MiniMax-H3-GGUF', name: '文本编码器（Q2）', loader: 'gguf' },
];

/** Download address of a weight under hf-mirror (直连 huggingface.co times out on this machine). @param {Weight} weight */
export function weightUrl(weight) {
  if (weight.folder === 'text_encoders') {
    const pref = CLIP_PREFERRED.find((p) => p.file === weight.file);
    /* The official Comfy-Org repo keeps files under text_encoders/; the GGUF repos keep them at the root. */
    if (pref?.loader === 'native') return `https://hf-mirror.com/${pref.repo}/resolve/main/text_encoders/${weight.file}`;
    const repo = pref?.repo ?? 'Abiray/Qwen3-VL-32B-Instruct-GGUF';
    return `https://hf-mirror.com/${repo}/resolve/main/${weight.file}`;
  }
  const repo = weight.folder === 'diffusion_models' ? VIDEO_REPO
    : weight.folder === 'loras' ? 'lightx2v/Minimax-H3-Turbo-Fusion' : 'Comfy-Org/MiniMax-H3';
  return `https://hf-mirror.com/${repo}/resolve/main/${weight.folder}/${weight.file}`;
}

/** 12 GB card: keep the frame area modest. Width/height are multiples of 32; frames snap to the model's 17k+5 grid. */
export const MAX_SIDE = 832;
/** MiniMaxH3ImageToVideo: length is `17k+5` (step 17), default 124 (~5 s), trained range ~124–362. On a 12 GB card
 * we use the smallest valid lengths; below the trained range quality drops, and longer clips get very slow. */
export const MIN_FRAMES = 22; // 17*1+5
export const MAX_FRAMES = 124; // 17*7+5, the low end of the trained range
/**
 * 12 GB 卡实测能跑完的最大帧数（2026-12-01，RTX 2060 + Q3_K DiT 8784 MB + int8 文本编码器）：
 * 56 帧（17*3+5，约 2.3 s）正常，388.8 s 出片；73 帧（3 s）无论 320×256 还是 224×128 都卡死在
 * `Model Initializing`——显存 11921/12288 MiB、GPU 利用率 100% 但功耗仅 75 W，是在反复换页而不是在算。
 * 调用方应在提交前把帧数限制到这里，别让一张装不下的图去撞 20 分钟的等待上限。
 */
export const SAFE_MAX_FRAMES = 56;
/** Snap any frame count onto the model's 17k+5 grid, clamped to [MIN_FRAMES, MAX_FRAMES]. @param {unknown} raw */
export function snapFrames(raw) {
  const n = Math.round(Number(raw) || 22);
  const snapped = 5 + Math.round((n - 5) / 17) * 17;
  return Math.max(MIN_FRAMES, Math.min(MAX_FRAMES, snapped));
}

/** @param {number} width @param {number} height */
export const sizeOk = (width, height) => width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE && width % 32 === 0 && height % 32 === 0;

/**
 * Largest frame area that fits a 12 GB card with the 32B Q3_K text encoder offloaded. Measured 2026-11-30:
 * 320×256 succeeds; 832×480 OOMs in `dequantize_blocks_Q3_K` even with --disable-smart-memory and fp16 dequant.
 * Keeps the requested aspect ratio, snaps to 32 px, and only ever shrinks. `aspectRatio` may be '16:9', '9:16',
 * '4:3', '3:4' or 'W:H'; pass explicit width/height or a ratio. @param {{width?: number, height?: number, aspectRatio?: string}} asked
 */
export function safeSize({ width, height, aspectRatio = '16:9' } = {}) {
  const MAX_UNITS = Math.floor((320 * 256) / (32 * 32)); // 80 grid cells, verified safe on the 12 GB RTX 2060
  const snap = (/** @type {number} */ n) => Math.max(1, Math.round(n / 32)) * 32;
  const askedW = Math.round(Number(width) || 0);
  const askedH = Math.round(Number(height) || 0);
  const m = /^(\d+):(\d+)$/.exec(String(aspectRatio || ''));
  let targetAr = m ? Number(m[1]) / Number(m[2]) : 16 / 9;
  if (askedW && askedH) {
    const sw = snap(askedW), sh = snap(askedH);
    if (sw * sh <= MAX_UNITS * 32 * 32) return { width: sw, height: sh }; // already safe: keep the caller's intent
    targetAr = askedW / askedH;
  }
  /* Enumerate 32-px grid sizes within the area budget, keeping a close ratio and the largest usable frame. */
  let best = { w: 320, h: 256, err: Infinity, area: 0 };
  for (let b = 1; b <= MAX_UNITS; b++) {
    for (const a of [Math.floor(targetAr * b), Math.ceil(targetAr * b)]) {
      if (a < 1 || a * b > MAX_UNITS) continue;
      const err = Math.abs(a / b - targetAr) / targetAr;
      const area = a * b;
      if (err < best.err - 0.02 || (Math.abs(err - best.err) <= 0.02 && area > best.area)) {
        best = { w: a * 32, h: b * 32, err, area };
      }
    }
  }
  return { width: best.w, height: best.h };
}

/**
 * A tiny workflow that ONLY loads the DiT through UnetLoaderGGUFAdvanced. ComfyUI-GGUF keeps `dequant_dtype` as a
 * global on `ops.Linear`, which the H3 text encoder shares. ComfyUI executes nodes in reverse topological order,
 * so on a fresh process the text encoder can be encoded BEFORE the main workflow's Advanced loader runs — leaving
 * the global at fp32 and blowing 12 GB up by ~10x in `dequantize_blocks_Q3_K` (OOM). Submitting this warm-up first,
 * and waiting for it, pins the global to fp16 before any text encoding. Verified 2026-11-30: without it the first
 * job on a fresh ComfyUI always OOMs; with it every job succeeds.
 * @param {{ dit?: string }} [names]
 */
export function buildPrecisionWorkflow({ dit = WEIGHTS[0].file } = {}) {
  return {
    '1': { class_type: 'UnetLoaderGGUFAdvanced',
      inputs: { unet_name: dit, dequant_dtype: 'float16', patch_dtype: 'default', patch_on_device: false } },
    '2': { class_type: 'BasicScheduler', inputs: { model: ['1', 0], scheduler: 'simple', steps: 1, denoise: 1.0 } },
    '3': { class_type: 'PreviewAny', inputs: { source: ['2', 0] } },
  };
}

/**
 * The ComfyUI workflow (API format). Built, not pasted, so a later LoRA or node change touches only this function.
 * Node ids are stable because moss.mjs names stages by them (see NODE_SAY_VIDEO there).
 * @param {{ prompt: string, width?: number, height?: number, frames?: number, steps?: number, seed?: number,
 *   firstFrame?: string, lastFrame?: string, turbo?: boolean }} asked `firstFrame`/`lastFrame` are file names already
 *   copied into ComfyUI's input folder (what stageReference returns), not absolute paths: the node reads them via
 *   LoadImage, which only sees that folder.
 * @param {{ dit?: string, clip?: string, clipLoader?: string, videoVae?: string, audioVae?: string, lora?: string }} [names]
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
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    /* Advanced loader sets ops.Linear.dequant_dtype globally; float16 keeps dequantized Q3_K weights half-size,
     * which is what keeps the 8.3 GB DiT and the 11.2 GB text encoder inside a 12 GB card. */
    '1': { class_type: 'UnetLoaderGGUFAdvanced',
      inputs: { unet_name: dit, dequant_dtype: 'float16', patch_dtype: 'default', patch_on_device: false } },
    /* Native int8_convrot safetensors loads via ComfyUI's CLIPLoader (its type list includes 'minimax'); GGUF
       quantizations need ComfyUI-GGUF's CLIPLoaderGGUF. Both produce the same CLIP output for the H3 node. */
    '2': names.clipLoader === 'native'
      ? { class_type: 'CLIPLoader', inputs: { clip_name: clip, type: 'minimax' } }
      : { class_type: 'CLIPLoaderGGUF', inputs: { clip_name: clip, type: 'minimax' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: videoVae } },
    '4': { class_type: 'VAELoader', inputs: { vae_name: audioVae } },
    ...(useTurbo ? { '5': { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], lora_name: lora, strength_model: 1.0 } } } : {}),
    '6': { class_type: 'MiniMaxH3ImageToVideo', inputs: {
      clip: ['2', 0], vae: ['3', 0], prompt: String(prompt ?? '').trim(), width: w, height: h, length,
      ...(firstFrame ? { first_frame: ['16', 0] } : {}), ...(lastFrame ? { last_frame: ['17', 0] } : {}),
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
  /* 首/尾帧走 LoadImage：MiniMaxH3ImageToVideo 的 first_frame / last_frame 是 IMAGE 输入，传文件名字符串会在
     节点里 `first_frame[:1]` 处报 `string indices must be integers`。文件先由调用方放进 ComfyUI 的 input 目录。 */
  if (firstFrame) nodes['16'] = { class_type: 'LoadImage', inputs: { image: firstFrame } };
  if (lastFrame) nodes['17'] = { class_type: 'LoadImage', inputs: { image: lastFrame } };
  return { seed: chosen, prompt: nodes, size: { width: w, height: h }, length, steps: count };
}

/**
 * The weights under a root, and which are missing. A file of the right name but wrong size is reported missing so
 * the person re-downloads instead of hitting a load error later. @param {string} root @param {(at: string) => { size: number } | null} [inspect]
 */
export function weightsAt(root, inspect) {
  /** @type {Record<string, string>} */
  const found = {};
  /** @type {Record<string, string>} basename actually picked for each key (loaders take a basename, not a path). */
  const names = {};
  /** @type {Record<string, string>} which loader node the picked clip needs: 'native' or 'gguf'. */
  const loaders = {};
  const missing = [];
  for (const weight of WEIGHTS) {
    /* For the text encoder, prefer a working quantization when present and the right size: official int8_convrot
       (native loader) first, then Q2 GGUF, then the stock file. Keeps existing installs working unchanged. */
    let picked = weight;
    let pickedLoader = 'gguf';
    if (weight.key === 'clip') {
      for (const alt of CLIP_PREFERRED) {
        const altAt = `${root}\\${weight.folder}\\${alt.file}`;
        const altSeen = inspect ? inspect(altAt) : null;
        if (altSeen && altSeen.size === alt.bytes) {
          picked = { ...weight, file: alt.file, bytes: alt.bytes, name: alt.name };
          pickedLoader = alt.loader;
          break;
        }
      }
    }
    const at = `${root}\\${picked.folder}\\${picked.file}`;
    const seen = inspect ? inspect(at) : null;
    if (seen && seen.size === picked.bytes) {
      found[weight.key] = at; names[weight.key] = picked.file;
      if (weight.key === 'clip') loaders.clip = pickedLoader;
    } else missing.push({ ...picked, at, wrongSize: seen?.size ?? null });
  }
  return { root, found, names, loaders, missing };
}
