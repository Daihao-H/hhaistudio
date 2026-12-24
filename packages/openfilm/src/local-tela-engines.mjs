// @ts-check
/**
 * MiniMax-H3 video, made by the Tela engine (studio/server/tela.mjs) instead of the ComfyUI beside Studio.
 * This file holds only what is model-specific: the five weights, the sampler recipe each base is stable with,
 * and the size/length grids that keep a 12 GB card out of OOM. No process is started here, nothing is downloaded here.
 *
 * Why this exists next to local-video-engines.mjs rather than inside it: the two files describe the SAME weights
 * reached through two different runtimes. ComfyUI streams GGUF/INT8 through Python and a workflow; Tela is a C++/CUDA
 * binary that takes flags. Their grids differ too — ComfyUI wants 64 px and 17k+5 frames, Tela only 32 px — so a
 * shared table would have to carry two answers for every field.
 *
 * Measured on this machine (RTX 2060 12 GB, weights on an NVMe path, 2026-12-24): 480x288 / 5 frames / 8 steps with
 * the turbo LoRA renders in 59.8 s total, of which 21.2 s is DiT sampling and 0.50 s is weight streaming. The same
 * prompt on the F: hard disk took 259 s because 232 s went into reading the 19.5 GB DiT — the weights being on a fast
 * disk is the difference between usable and unusable, not the engine.
 */

/** The id the model list uses for video-on-Tela. */
export const TELA_ID = 'h3_fl2va_tela';
/** Its name wherever it is offered. */
export const TELA_NAME = 'H3 FL2VA（Tela 引擎）';
/** MiniMax H3 is community-licensed (commercial use has conditions). */
export const TELA_LICENSE = 'MiniMax H3 Community License（商用有条件，见官方仓库）+ Tela BUSL-1.1';
/** Tela itself: Business Source License 1.1, free to embed while revenue/funding < $1M, Apache-2.0 four years on. */
export const TELA_SOURCE = 'https://github.com/sfumato-ai/tela';

/**
 * @typedef {{ key: 'dit' | 'clip' | 'video_vae' | 'audio_vae' | 'lora',
 *   folder: 'diffusion_models' | 'text_encoders' | 'vae' | 'loras', file: string,
 *   bytes: number, name: string }} TelaWeight
 */

/**
 * The five files Tela needs, in the order a missing one is named. Byte sizes are the ones on disk here, which are
 * the same files ComfyUI already reads — Tela and ComfyUI can share one model directory, and on this machine they do
 * (a junction puts the weights on the NVMe while the path stays stable).
 * @type {TelaWeight[]}
 */
export const TELA_WEIGHTS = [
  { key: 'dit', folder: 'diffusion_models', file: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
    bytes: 20_970_379_616, name: 'FL2VA 主基座（Pruned INT8 ConvRot）' },
  { key: 'clip', folder: 'text_encoders', file: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors',
    bytes: 27_141_342_152, name: '文本编码器（INT8 ConvRot）' },
  { key: 'video_vae', folder: 'vae', file: 'minimax_h3_video_vae_int8_convrot.safetensors',
    bytes: 2_811_065_184, name: '视频 VAE（INT8）' },
  { key: 'audio_vae', folder: 'vae', file: 'minimax_h3_audio_vae_fp32.safetensors',
    bytes: 605_254_808, name: '音频 VAE（FP32）' },
  { key: 'lora', folder: 'loras', file: 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors',
    bytes: 1_956_193_000, name: '官方 Turbo 8步（Lightning LoRA）' },
];

/**
 * The official 8-step sigma schedule, as the turbo LoRA was trained. Tela takes it as a CSV through `--knots`;
 * without it the 8-step run under-denoises (the engine says so itself: "running 8 steps ... with no LoRA can
 * produce under-denoised video and quiet audio"). Measured 2026-12-24: with the knots the frame is clean.
 * @type {number[]}
 */
export const TURBO_KNOTS = [1.0, 0.976744, 0.947368, 0.909091, 0.857143, 0.782609, 0.666667, 0.461538, 0.0];

/**
 * Ref2VA's DiT — the only file a base owns. Its text encoder, two VAEs and the turbo LoRA are the same four files
 * FL2VA reads, which is why adding this base cost 19.53 GB rather than 69.34 GB.
 * @type {TelaWeight}
 */
export const TELA_REF2VA_DIT = {
  key: 'dit',
  folder: 'diffusion_models',
  file: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
  bytes: 20_970_379_616,
  name: 'Ref2VA 主基座（参考生视频，Pruned INT8 ConvRot）',
};

/**
 * Bases (DiT). The canvas lists these; each declares the accelerators it is stable with, and `telaRecipe()` refuses
 * anything outside that matrix — the same "independent switch, guaranteed not to break" contract the ComfyUI table uses.
 * @typedef {{ id: string, name: string, dit: TelaWeight, accels: string[], note: string }} TelaBase
 */
export const TELA_BASES = /** @type {Record<string, TelaBase>} */ ({
  'tela-fl2va-int8': {
    id: TELA_ID,
    name: TELA_NAME,
    dit: TELA_WEIGHTS[0],
    accels: ['tela-turbo-8', 'none'],
    note: '官方 Pruned INT8 ConvRot 基座，Tela 自带 int8 内核；官方 Turbo 8步 LoRA 与它同源（实测 8 步出片干净）',
  },
  'tela-ref2va-int8': {
    id: 'h3_ref2va_tela',
    name: 'H3 Ref2VA（参考生视频·Tela 引擎）',
    dit: TELA_REF2VA_DIT,
    accels: ['tela-turbo-8', 'none'],
    /* Turbo LoRA 的文件名带 fl2v，官方也是按 FL2V 训的。2026-12-24 实测把它 fold 到 ref2va 上：
       480x288 / 5 帧 / 8 步 / seed 42 出片干净（首末帧一致、无欠去噪噪点），73.9 s、peak_vram 10.09 GiB。
       有实测就不再按"名字不对所以不给"处理。 */
    note: '参考图生视频基座。Turbo 8步 LoRA 官方按 FL2V 训练，但实测 fold 到 ref2va 上同样干净，故开放同一组加速',
  },
});

/**
 * Accelerators: the LoRA and the whole sampling recipe move together — swapping only one of them breaks the schedule.
 * `none` adds no LoRA, so it must raise the step count: the pruned base is not trained to converge in 8 steps alone.
 * @typedef {{ name: string, short: string, lora: TelaWeight | null, sampler: string, cfg: number,
 *   shift: string, knots: number[] | null, steps: number }} TelaAccel
 */
export const TELA_ACCELS = /** @type {Record<string, TelaAccel>} */ ({
  'tela-turbo-8': {
    name: '官方 Turbo 8步（Lightning LoRA）',
    short: 'Turbo 8步',
    lora: TELA_WEIGHTS[4],
    /* euler + cfg 1.0 + shift 6/3 + the official knots: this is the combination measured at 59.8 s on the 2060.
       cfg must stay 1.0 — the LoRA was distilled with no classifier-free guidance, raising it doubles the cost
       and drifts the look. */
    sampler: 'euler',
    cfg: 1.0,
    shift: '6/3',
    knots: TURBO_KNOTS,
    steps: 8,
  },
  none: {
    /* 20 步是官方下限（"or raise --steps to 20-30 with --cfg"），cfg 4.5 是官方 base 配方的取值 */
    name: '无加速（20步 + cfg 4.5）',
    short: '无加速 20步',
    lora: null,
    sampler: 'euler',
    cfg: 4.5,
    shift: '6/3',
    knots: null,
    steps: 20,
  },
});

/**
 * A base × accelerator pair; any combination outside the matrix falls back to that base's first accelerator.
 * @param {unknown} base @param {unknown} accel
 */
export function telaRecipe(base, accel) {
  const baseName = typeof base === 'string' && TELA_BASES[base] ? base : 'tela-fl2va-int8';
  const one = TELA_BASES[baseName];
  const accelName = typeof accel === 'string' && one.accels.includes(accel) ? accel : one.accels[0];
  const fast = TELA_ACCELS[accelName];
  return {
    base: baseName, baseName: one.name,
    accel: accelName, accelName: fast.name,
    dit: one.dit, lora: fast.lora,
    sampler: fast.sampler, cfg: fast.cfg, shift: fast.shift, knots: fast.knots, steps: fast.steps,
    short: fast.short, label: `${one.name} · ${fast.name}`,
  };
}

/** Which weight files a recipe reads (base + its accelerator's LoRA; `none` is the base alone). */
export function telaRecipeWeights(/** @type {unknown} */ base, /** @type {unknown} */ accel) {
  const recipe = telaRecipe(base, accel);
  return recipe.lora ? [recipe.dit, recipe.lora] : [recipe.dit];
}

/** Base id → base definition (null when unknown). @param {unknown} id */
export function telaBaseOfId(id) {
  const base = Object.keys(TELA_BASES).find((one) => TELA_BASES[one].id === id);
  return base ? TELA_BASES[base] : null;
}

/**
 * Long sides per resolution tier. 480 stays the default on a 12 GB card: measured, 480x288 is what fits with the
 * 28-of-50 streamed blocks; 720/1080 are for 24 GB machines and are offered but not promised.
 */
export const TELA_LONG_SIDES = /** @type {Record<string, number>} */ ({ '480p': 480, '720p': 720, '1080p': 1080 });

/**
 * Tela rejects any side that is not a positive multiple of 32 (measured: "480x272 is not a positive multiple of 32").
 * Rounds UP, not to nearest: 16:9 at 480 gives 270, and 256 would make the frame 1.875:1 while 288 keeps it 1.667:1 —
 * the short side is the one that must absorb the grid, so it grows.
 */
const snap32 = (/** @type {number} */ n) => Math.max(32, Math.ceil(n / 32) * 32);

/** @type {Record<string, [number, number]>} */
const RATIOS = { '16:9': [16, 9], '9:16': [9, 16], '4:3': [4, 3], '3:4': [3, 4], '1:1': [1, 1] };

/**
 * Aspect ratio + long side → the actual width and height, both snapped to 32. The long side is a cap, not a promise:
 * 16:9 at 480 becomes 480x288 because 270 is not a multiple of 32 and 288 is.
 * @param {unknown} ratio @param {unknown} longSide
 */
export function telaSize(ratio, longSide) {
  const side = TELA_LONG_SIDES[String(longSide)] ?? TELA_LONG_SIDES['480p'];
  /* 画布传的是 '480p' 这样的档位，也可能直接给数字（老调用方）：两者都认 */
  const cap = typeof longSide === 'number' && longSide >= 64 ? Math.min(longSide, 1080) : side;
  const [a, b] = RATIOS[String(ratio)] ?? RATIOS['16:9'];
  const w = a >= b ? cap : Math.round((cap * a) / b);
  const h = a >= b ? Math.round((cap * b) / a) : cap;
  return { width: snap32(w), height: snap32(h) };
}

/**
 * Seconds → frame count on H3's 17k+5 grid (5, 22, 39, 56, ...), which the model was trained on. Tela accepts any
 * count, but off-grid lengths drift; 24 fps is what the rest of Studio assumes. Capped at 124 frames (≈5 s) on this
 * class of card by the caller, because sampling cost grows with frames while the weight load does not.
 * @param {number} seconds
 */
export function telaFrames(seconds) {
  const asked = Math.max(1, Math.round((Number(seconds) || 0) * 24));
  const snapped = Math.round((asked - 5) / 17) * 17 + 5;
  return Math.max(5, snapped);
}
