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
/* 显存档位只有一处定义（src/hardware-profile.mjs）：这里读出来算预算，不再自己写 12/16/24/32 这些数 */
import { CARD_TIERS, VIDEO_SCALE_CEILING, cardTier } from './hardware-profile.mjs';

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
 * 基座（DiT）：同一套 ComfyUI、同一套 VAE / 文本编码器，只是扩散模型不同。画布的「模型」下拉列的是这几条。
 *
 * 每条基座自己声明兼容哪些加速器（`accels`）。画布只显示这里列出来的档位，后端的 `videoRecipe()` 也会拒掉
 * 不在列表里的组合——**这就是「独立 LoRA 但保证不崩」的实现方式**：开关可以独立拨，可选值由兼容性矩阵约束。
 *
 * 兼容性为什么这么窄（都是实测/已知结论，不是猜的）：
 * - Turbo Fusion 8step LoRA 是为 Sulphur-3 训练、且落在 Q3_K GGUF 上实测报 `shape '[96768, 8]' is invalid`
 *   （量化权重与 LoRA 期望的布局不同）。所以 turbo 不再作为任何基座的加速器提供——它既配不上官方 FL2VA
 *   基座（训练基座不同），配 Sulphur 又会崩。
 * - Pika Flex LoRA 与 FL2VA Pruned 基座同源，是唯一确定的配套；INT8 ConvRot 与 Q3_K_M GGUF 两个基座都列它。
 *   GGUF 那档仍标着风险，因为量化后 LoRA 布局未必对得上——真崩了就退回 INT8 基座或选「无加速」。
 * @typedef {{ id: string, name: string, dit: Weight, accels: string[], note: string }} VideoBase
 */
export const VIDEO_BASES = /** @type {Record<string, VideoBase>} */ ({
  'fl2va-int8': {
    id: 'h3_fl2va_int8',
    name: 'H3 FL2VA（INT8 主基座）',
    dit: { key: 'dit', folder: 'diffusion_models', file: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
      bytes: 20_970_379_616, name: 'FL2VA 主基座（Pruned INT8 ConvRot）' },
    accels: ['fl2v-turbo', 'none'],
    note: '官方主基座，走原生 UNETLoader（int8 内核）；官方 Turbo LoRA 就是配这块 pruned int8 基座的（官方模板同款组合）',
  },
  'fl2va-gguf': {
    id: 'h3_fl2va_gguf',
    name: 'H3 FL2VA（GGUF 兜底）',
    dit: { key: 'dit', folder: 'diffusion_models', file: 'MiniMax-H3-FL2VA-Pruned-Q3_K_M.gguf',
      bytes: 8_902_845_536, name: 'FL2VA 兜底基座（Pruned Q3_K_M GGUF）' },
    accels: ['none'],
    note: '主基座装不下时用；量化基座上加 LoRA 会出块状噪声，所以只提供无加速',
  },
  'sulphur-gguf': {
    id: 'h3_sulphur_gguf',
    name: 'Sulphur-3 H3（GGUF）',
    dit: WEIGHTS[0],
    accels: ['none'],
    note: '第三方 RL 微调版；它的 turbo LoRA 在量化权重上实测报 shape 错，所以只提供「无加速」',
  },
});

/**
 * 加速器（LoRA 配方）：选了哪一档，LoRA 文件、采样器、sigma 串、步数一起换——它们是一个整体，拆开就会坏调度。
 * `none` 不加任何 LoRA，用基座自己的 euler + BasicScheduler，步数由速度/质量档决定。
 * @typedef {{ name: string, short: string, lora: Weight | null, sampler: string,
 *   sigmas: string | null, steps: number | null }} VideoAccel
 */
export const VIDEO_ACCELS = /** @type {Record<string, VideoAccel>} */ ({
  /* 官方 Lightning LoRA：官方 I2V 蓝图就是 pruned int8 convrot 基座 + 它，res_multistep + BasicScheduler(simple) + 6 步、
     强度 1.0（blueprints/Image to Video (MiniMax H3).json 实测读出）。与 Pika Flex 不同，它不是 bf16 专用第三方货。 */
  'fl2v-turbo': {
    name: '官方 Turbo 6步（Lightning LoRA）',
    short: '官方Turbo 6步',
    lora: { key: 'lora', folder: 'loras', file: 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors',
      bytes: 1_956_193_000, name: 'FL2VA 官方 Turbo LoRA（Lightning）' },
    sampler: 'res_multistep',
    sigmas: null,
    steps: 6,
  },
  'pika-flex': {
    name: 'Pika Flex 6步（量化基座实测出噪点）',
    short: 'Pika Flex 6步',
    lora: { key: 'lora', folder: 'loras', file: 'pika_h3_flex_fl2va_v1_bf16.safetensors',
      bytes: 1_956_172_304, name: 'Pika Flex FL2VA 6步加速 LoRA' },
    sampler: 'lcm',
    sigmas: '1.0, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0.0',
    steps: 6,
  },
  none: { name: '无加速（原速采样）', short: '无加速', lora: null, sampler: 'euler', sigmas: null, steps: null },
});

/** 基座 × 加速器 合起来的一套配方；任何不在兼容矩阵里的组合都退回该基座的第一档。 @param {unknown} base @param {unknown} accel */
export function videoRecipe(base, accel) {
  const baseName = typeof base === 'string' && VIDEO_BASES[base] ? base : 'sulphur-gguf';
  const one = VIDEO_BASES[baseName];
  const accelName = typeof accel === 'string' && one.accels.includes(accel) ? accel : one.accels[0];
  const fast = VIDEO_ACCELS[accelName];
  return { base: baseName, baseName: one.name, accel: accelName, accelName: fast.name,
    dit: one.dit, lora: fast.lora, sampler: fast.sampler, sigmas: fast.sigmas, steps: fast.steps,
    short: fast.short, label: `${one.name} · ${fast.name}` };
}

/** 这套配方要读的权重文件（基座 + 加速器自己的 LoRA；`none` 只有基座）。 @param {unknown} base @param {unknown} accel */
export function recipeWeights(base, accel) {
  const recipe = videoRecipe(base, accel);
  return recipe.lora ? [recipe.dit, recipe.lora] : [recipe.dit];
}

/** 基座 id → 基座定义（找不到时为 null）。 @param {unknown} id */
export function baseOfId(id) {
  const base = Object.keys(VIDEO_BASES).find((one) => VIDEO_BASES[one].id === id);
  return base ? VIDEO_BASES[base] : null;
}

/** 基座名 → id 及其兼容加速器，给画布的 spec 用。 @param {string} name */
export function baseSpec(name) {
  const one = VIDEO_BASES[name];
  if (!one) return null;
  return { id: one.id, accels: [...one.accels], accelNames: Object.fromEntries(one.accels.map((a) => [a, VIDEO_ACCELS[a]?.name ?? a])) };
}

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
  /* 官方模板配套的 NVFP4 AWQ 编码器：15.7 GB，比 int8 的 27 GB 小近一半，12 GB 卡的换页压力小得多——
     官方说「任何 GPU 可跑」，放在第一位优先选它 */
  { file: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', bytes: 15_687_142_551,
    repo: 'Comfy-Org/MiniMax-H3', name: '文本编码器（NVFP4 AWQ，原生加载）', loader: 'native' },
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
/**
 * 一帧能占多少像素，是这一档显存的硬上限：2026-12-01 实测 480×288 + 56 帧能跑完（427 s），
 * 480×288 + 73 帧就卡死在 Model Initializing。所以预算是「像素 × 帧」而不是单独的「多大」或「多长」——
 * 想跑 5 s 就自动降尺寸，想保持 480p 就只能 2.3 s。价格不变，只能换。
 */
export const FRAME_PIXEL_BUDGET = 56 * 480 * 288;
/**
 * 480p 那一档的像素×帧预算按显存档放大（2026-12-29 新机取证阶段）：`FRAME_PIXEL_BUDGET` 是 12 GB 卡实测出来的
 * 上限，48 GB 的卡照抄它，选 5 秒 480p 就会被缩成 320×192。放大只按显存线性给、有上限，且 12 GB 及以下、
 * 问不到显存时一律是 1×——本机实测的那条路一个字不变。
 *
 * 档位本身现在只在 `hardware-profile.mjs` 里定义（`CARD_TIERS` / `VIDEO_SCALE_CEILING`）：这里只是把它按显存读出来，
 * 不再自己写一份，两个地方的数不会各说各话。
 * @type {{ min: number, scale: number }[]}
 */
export const VIDEO_BUDGET_SCALES = CARD_TIERS.map((one) => ({ min: one.min, scale: one.videoScale }));

/**
 * 这张卡的预算倍数：16 GB 1.5×、24 GB 2×、32 GB 及以上 3×；12 GB 及以下、问不到显存都是 1×。
 * 上限由模型（帧数/分辨率训练区间）与时长护栏封住，不因为显存更大就继续放大。
 * @param {unknown} vram 总显存 GiB（`vramGb()`）；null/NaN＝问不到
 */
export function videoBudgetScale(vram) {
  return Math.min(VIDEO_SCALE_CEILING, cardTier(vram).videoScale);
}

/**
 * 这一档（长边）能用的像素×帧预算。480p 是 12 GB 实测值按显存放大；720p/1080p 本来就是给大显存机器的
 * 12 倍档，不再二次放大。显存读不到时都是 12 GB 档，降级路径不因为猜错而 OOM。
 * @param {number} [longSide] @param {unknown} [vram]
 */
export function frameBudgetFor(longSide = 480, vram = null) {
  const scale = videoBudgetScale(vram);
  return longSide <= 480 ? FRAME_PIXEL_BUDGET * scale : FRAME_PIXEL_BUDGET * 12;
}
/**
 * 按时长把画面缩到预算内：帧数越多，尺寸越小，总像素不超预算。
 * @param {string} aspectRatio @param {number} frames @param {number} long 这一档的长边上限 @param {number} [budget]
 */
export function sizeForFrames(aspectRatio = '16:9', frames = 56, long = 480, budget = FRAME_PIXEL_BUDGET) {
  const base = longSideSize(aspectRatio, long);
  const px = budget / Math.max(1, frames);
  if (base.width * base.height <= px) return base;
  const scale = Math.sqrt(px / (base.width * base.height));
  const down = (/** @type {number} */ n) => Math.max(32, Math.floor((n * scale) / 32) * 32);
  return { width: down(base.width), height: down(base.height) };
}
/** MiniMaxH3ImageToVideo: length is `17k+5` (step 17), default 124 (~5 s), trained range ~124–362. On a 12 GB card
 * we use the smallest valid lengths; below the trained range quality drops, and longer clips get very slow. */
export const MIN_FRAMES = 22; // 17*1+5
/**
 * 训练区间上端 362 帧（17*21+5，约 15 s）。这不是 12 GB 卡能碰的量——它只是模型本身的上限，
 * 让「换大显存机器」时 15 秒这一档有东西可跑；实际能跑多少由 frameCapFor 按分辨率档决定。
 */
export const MAX_FRAMES = 362;
/**
 * 12 GB 卡实测能跑完的最大帧数（2026-12-01，RTX 2060 + Q3_K DiT 8784 MB + int8 文本编码器）：
 * 56 帧（17*3+5，约 2.3 s）正常，388.8 s 出片；73 帧（3 s）无论 320×256 还是 224×128 都卡死在
 * `Model Initializing`——显存 11921/12288 MiB、GPU 利用率 100% 但功耗仅 75 W，是在反复换页而不是在算。
 * 调用方应在提交前把帧数限制到这里，别让一张装不下的图去撞 20 分钟的等待上限。
 */
export const SAFE_MAX_FRAMES = 56;
/**
 * 长片走官方 MiniMaxH3ContextWindows（本机 ComfyUI 0.46 已带）：每步只采样一个窗口，显存由窗口决定而不是总长。
 * 窗口取 12 GB 实测上限 56 帧；重叠 22 帧（17+5，合法网格）——比官方默认 39 少一半窗口数，15 秒约 10 个窗口而不是 19 个，
 * 接缝融合质量略降但时间减半。整段 latent / 解码仍随长度涨，解码端用 tiled decode 兜住。
 */
export const CONTEXT_WINDOW_FRAMES = SAFE_MAX_FRAMES;
export const CONTEXT_WINDOW_OVERLAP = 22;
/**
 * 分辨率档 → 长边像素。480p 是 12 GB 卡实测的上限档；720p/1080p 是给显存富裕的机器留的，
 * 本机（RTX 2060 12 GB）选它们会 OOM，属于「换机器才用」的档位。
 */
/* 值必须是 32 的倍数：MiniMaxH3ImageToVideo 的宽高按 32 对齐，给 1080 / 720 这种「整数标称」会被
   向上取整成 1088 / 736，再拿去比上限就必然超，所以映射表里直接写对齐后的值。 */
export const VIDEO_LONG_SIDES = /** @type {Record<string, number>} */ ({ '480p': 480, '720p': 736, '768p': 768, '1080p': 1088 });
/**
 * 各长边能带多少帧。长边越大，单帧激活越大，帧数必须先砍——480p 用 12 GB 卡实测的 56 帧；
 * 720p/768p 按 124 帧（17*7+5，约 5 s）；1080p 放到训练区间上端 362 帧（约 15 s）。
 * 后两档是给显存富裕的机器留的，本机选它们会 OOM。
 * @param {number} longSide
 */
export function frameCapFor(longSide = 480) {
  if (longSide <= 480) return SAFE_MAX_FRAMES;
  if (longSide <= 768) return 124;
  return MAX_FRAMES;
}
/** Snap any frame count onto the model's 17k+5 grid, clamped to [MIN_FRAMES, MAX_FRAMES]. @param {unknown} raw */
export function snapFrames(raw) {
  const n = Math.round(Number(raw) || 22);
  const snapped = 5 + Math.round((n - 5) / 17) * 17;
  return Math.max(MIN_FRAMES, Math.min(MAX_FRAMES, snapped));
}

/** @param {number} width @param {number} height @param {number} [maxSide] 这一档允许的最长边（默认 12 GB 卡的 832） */
export const sizeOk = (width, height, maxSide = MAX_SIDE) => width > 0 && height > 0 && width <= maxSide && height <= maxSide && width % 32 === 0 && height % 32 === 0;

/**
 * 步数上限：2026-12-01 实测，同一张 fl2va-int8 基座在 320×256 下 8 步画面正常，16 步整支退化成无意义纹理
 * （剪枝模型 + 8 步内收敛，多跑即发散）。所有非蒸馏路径都必须夹在这个上限内。
 */
export const MAX_VIDEO_STEPS = 8;

/**
 * 按长边定尺寸，比例用 32 px 向上取整。2026-12-01 实测：画质的分界是**长边**不是面积——
 * 长边 ≤320 很快但很糊，长边到 480 立刻进「写实干净」档（480×288 与 480×384 都是干净画面，
 * 只是换页开销让每支 5–8 分钟）。所以这里不再做面积枚举，只用长边 + 比例。
 * @param {string} aspectRatio @param {number} long 长边像素 @param {number} [min] 短边下限
 */
export function longSideSize(aspectRatio = '16:9', long = 480, min = 160) {
  const m = /^(\d+):(\d+)$/.exec(String(aspectRatio || ''));
  const ar = m ? Number(m[1]) / Number(m[2]) : 16 / 9;
  const snap = (/** @type {number} */ n) => Math.max(min, Math.ceil(n / 32) * 32);
  const side = snap(long);
  if (ar >= 1) return { width: side, height: snap(side / ar) };
  return { width: snap(side * ar), height: side };
}

/**
 * Largest frame area that fits a 12 GB card with the 32B Q3_K text encoder offloaded. Measured 2026-11-30:
 * 320×256 succeeds; 832×480 OOMs in `dequantize_blocks_Q3_K` even with --disable-smart-memory and fp16 dequant.
 * Keeps the requested aspect ratio, snaps to 32 px, and only ever shrinks. `aspectRatio` may be '16:9', '9:16',
 * '4:3', '3:4' or 'W:H'; pass explicit width/height or a ratio.
 * `budget` 是面积预算的格数（32×32 为一格）：80 格 = 320×256（热态约 30 s，画质偏糊）；180 格 = 480×384
 * （热态约 300 s，画面干净有色彩）。2026-12-01 实测 400×304 与 480×384 同为约 300 s，说明过了 320×256 就整体
 * 掉进换页档，中间没有性价比更好的尺寸，所以只留这两档。
 * @param {{width?: number, height?: number, aspectRatio?: string, budget?: number}} asked
 */
export function safeSize({ width, height, aspectRatio = '16:9', budget = 80 } = {}) {
  const MAX_UNITS = Math.max(1, Math.floor(Number(budget) || 80));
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
 * @param {{ maxSide?: number, scheme?: string, base?: string, accel?: string, loraStrength?: number,
 *   contextWindow?: number, contextOverlap?: number }} [options] 基座/加速器配方与长边；老调用方用 `scheme`，
 *   新调用方用 `base` + `accel`。缺省时用 sulphur-gguf + none（12 GB 卡的默认路径）。
 */
export function buildVideoWorkflow({ prompt, width = 832, height = 480, frames = 22, steps = 8, seed = -1, firstFrame = '', lastFrame = '', turbo = false }, names = {}, options = {}) {
  const maxSide = Number(options.maxSide) > 0 ? Number(options.maxSide) : MAX_SIDE;
  /* 下限 32（模型网格）而不是 128：以前钳到 128 会把 160×96 拉成 160×128，16:9 变 5:4，画面纵向拉伸 */
  const w = Math.max(32, Math.min(maxSide, Math.round(width / 32) * 32));
  const h = Math.max(32, Math.min(maxSide, Math.round(height / 32) * 32));
  const length = snapFrames(frames);
  /* 配方 = 基座 × 加速器。老调用方传的 `scheme`（'pika-flex' / 'pika-flex-gguf' / 'turbo-8'）在这里映射成
     基座 + 加速器，行为不变；新调用方传 `base` + `accel` 两个独立的旋钮。 */
  const legacy = /** @type {Record<string, [string, string]>} */ ({
    'pika-flex': ['fl2va-int8', 'pika-flex'], 'pika-flex-gguf': ['fl2va-gguf', 'pika-flex'], 'turbo-8': ['sulphur-gguf', 'none'],
  })[String(options.scheme ?? '')];
  const baseName = options.base ?? legacy?.[0];
  const accelName = options.accel ?? (options.base ? undefined : legacy?.[1]);
  const recipe = videoRecipe(baseName, accelName);
  const distilled = recipe.sampler === 'lcm' && typeof recipe.sigmas === 'string';
  /* 挂不挂 LoRA 由配方自己决定（官方 Turbo 是 res_multistep + BasicScheduler，不是 lcm 蒸馏串）。
     老的 turbo:true 仍收下，但不再指向已移除的 Turbo Fusion LoRA——它在 Q3_K 上实测报 shape 错，默认基座挂上必崩；
     要加速请在 base + accel 里选官方 Turbo（fl2va-int8 + fl2v-turbo，6 步）。配方带固定步数就用它，否则用调用方给的步数。 */
  const attachLora = Boolean(recipe.lora) || turbo === true;
  const count = recipe.steps != null
    ? Math.max(1, Math.min(20, Math.round(recipe.steps)))
    : Math.max(1, Math.min(20, Math.round(Number(steps) || 8)));
  const chosen = seed === undefined || seed === null || Number(seed) < 0 ? Math.floor(Math.random() * 2 ** 31) : Math.trunc(Number(seed));
  const dit = names.dit ?? recipe.dit.file ?? WEIGHTS[0].file;
  const clip = names.clip ?? WEIGHTS[1].file;
  const videoVae = names.videoVae ?? WEIGHTS[2].file;
  const audioVae = names.audioVae ?? WEIGHTS[3].file;
  /* 空串也要落回配方自己的 LoRA（`??` 挡不住 ''，`||` 可以）：none 档本来就没有 LoRA 文件，落回也还是空。 */
  const lora = names.lora || recipe.lora?.file || '';
  /* LoRA 强度：画布给的 0.5–1.3，缺省 1.0（训练值）。 */
  const loraStrength = Math.max(0, Math.min(2, Number(options.loraStrength ?? 1) || 1));
  /* 基座的加载器跟文件走：`.gguf` 必须走 ComfyUI-GGUF 的 Advanced loader（要 pin dequant 精度），
     官方 int8_convrot safetensors 走原生 UNETLoader（ComfyUI 认 .comfy_quant 键，用 int8 内核）。 */
  const ditGguf = /\.gguf$/i.test(dit);
  /** @type {[string, number]} ComfyUI node reference: the sampler/guider model comes from this node's first output. */
  const modelNode = attachLora && lora ? ['5', 0] : ['1', 0];
  /* 长片上下文窗口：总长超过窗口时插 18 号节点，guider 用窗口化模型，scheduler 仍用原模型（官方文档口径）。
     窗口/重叠都落在 17k+5 网格上；重叠上限 = 窗口 - 17，节点自己也会压，这里先夹好。 */
  const ctxAsked = Number(options.contextWindow) || 0;
  const ctxLen = ctxAsked > 0 ? snapFrames(ctxAsked) : 0;
  const windowed = ctxLen > 0 && ctxLen < length;
  const ctxOverlap = windowed ? Math.min(snapFrames(Number(options.contextOverlap) || CONTEXT_WINDOW_OVERLAP), ctxLen - 17) : 0;
  /** @type {[string, number]} */
  const guiderModel = windowed ? ['18', 0] : modelNode;
  const ditNode = ditGguf
    ? { class_type: 'UnetLoaderGGUFAdvanced',
        inputs: { unet_name: dit, dequant_dtype: 'float16', patch_dtype: 'default', patch_on_device: false } }
    : { class_type: 'UNETLoader', inputs: { unet_name: dit, weight_dtype: 'default' } };
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    /* GGUF 的 Advanced loader 会把 ops.Linear.dequant_dtype 设成全局，float16 让反量化后的 Q3_K 只有一半大小，
     * 这正是 8.3 GB DiT 与 11.2 GB 文本编码器能塞进 12 GB 卡的原因。原生 safetensors 不需要这一层。 */
    '1': ditNode,
    /* Native int8_convrot safetensors loads via ComfyUI's CLIPLoader (its type list includes 'minimax'); GGUF
       quantizations need ComfyUI-GGUF's CLIPLoaderGGUF. Both produce the same CLIP output for the H3 node. */
    '2': names.clipLoader === 'native'
      ? { class_type: 'CLIPLoader', inputs: { clip_name: clip, type: 'minimax' } }
      : { class_type: 'CLIPLoaderGGUF', inputs: { clip_name: clip, type: 'minimax' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: videoVae } },
    '4': { class_type: 'VAELoader', inputs: { vae_name: audioVae } },
    /* 加速器带 LoRA 时才加这个节点；`none` 档不加载任何 LoRA。强度由画布给，缺省 1.0（官方训练值）。 */
    ...(attachLora && lora ? { '5': { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], lora_name: lora, strength_model: loraStrength } } } : {}),
    ...(windowed ? { '18': { class_type: 'MiniMaxH3ContextWindows', inputs: {
      model: modelNode, context_length: ctxLen, context_overlap: ctxOverlap, fuse_method: 'pyramid', freenoise: true,
      split_conds_to_windows: false,
    } } } : {}),
    '6': { class_type: 'MiniMaxH3ImageToVideo', inputs: {
      clip: ['2', 0], vae: ['3', 0], prompt: String(prompt ?? '').trim(), width: w, height: h, length,
      ...(firstFrame ? { first_frame: ['16', 0] } : {}), ...(lastFrame ? { last_frame: ['17', 0] } : {}),
    } },
    /* 蒸馏配方给的是绝对 sigma 值，不能再过 BasicScheduler（那会用模型的 shift 重新生成一套），
       所以第 7 号节点换成 ManualSigmas，采样器换成 lcm。老路径仍是 BasicScheduler + euler。 */
    '7': distilled
      ? { class_type: 'ManualSigmas', inputs: { sigmas: /** @type {string} */ (recipe.sigmas) } }
      : { class_type: 'BasicScheduler', inputs: { model: modelNode, scheduler: 'simple', steps: count, denoise: 1.0 } },
    '8': { class_type: 'BasicGuider', inputs: { model: guiderModel, conditioning: ['6', 0] } },
    '9': { class_type: 'KSamplerSelect', inputs: { sampler_name: recipe.sampler } },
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
  return { seed: chosen, prompt: nodes, size: { width: w, height: h }, length, steps: count,
    scheme: recipe.short, base: recipe.base, accel: recipe.accel, loraStrength,
    contextWindow: windowed ? ctxLen : 0, contextOverlap: ctxOverlap };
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

/**
 * 一条基座在某个权重根下装没装齐：按精确字节数核对（名字与大小都要对，大小不对说明是没下完的文件）。
 * @param {string} root @param {unknown} base @param {(at: string) => { size: number } | null} [inspect]
 */
export function baseWeightsAt(root, base, inspect) {
  const name = typeof base === 'string' && VIDEO_BASES[base] ? base : 'sulphur-gguf';
  const one = VIDEO_BASES[name];
  const at = `${root}\\${one.dit.folder}\\${one.dit.file}`;
  const seen = inspect ? inspect(at) : null;
  const okay = Boolean(seen && seen.size === one.dit.bytes);
  return { base: name, baseName: one.name, at, found: okay ? { dit: at } : {}, missing: okay ? [] : [{ ...one.dit, at, wrongSize: seen?.size ?? null }] };
}

/** 一个加速器的 LoRA 在不在（`none` 不需要文件，恒为 true）。 @param {string} root @param {unknown} accel @param {(at: string) => { size: number } | null} [inspect] */
export function accelReadyAt(root, accel, inspect) {
  const fast = VIDEO_ACCELS[typeof accel === 'string' ? accel : ''] ?? VIDEO_ACCELS.none;
  if (!fast.lora) return true;
  const at = `${root}\\${fast.lora.folder}\\${fast.lora.file}`;
  const seen = inspect ? inspect(at) : null;
  return Boolean(seen && seen.size === fast.lora.bytes);
}

/** 基座 × 加速器 这一套要的文件齐没齐（= 基座齐 && 加速器齐）。 @param {string} root @param {unknown} base @param {unknown} accel @param {(at: string) => { size: number } | null} [inspect] */
export function recipeWeightsAt(root, base, accel, inspect) {
  const recipe = videoRecipe(base, accel);
  const one = baseWeightsAt(root, recipe.base, inspect);
  const missing = [...one.missing];
  if (recipe.lora && !accelReadyAt(root, recipe.accel, inspect)) {
    const at = `${root}\\${recipe.lora.folder}\\${recipe.lora.file}`;
    const seen = inspect ? inspect(at) : null;
    missing.push({ ...recipe.lora, at, wrongSize: seen?.size ?? null });
  }
  return { recipe, missing, found: one.found };
}

/**
 * 这台机器上装了基座的方案。排法按 12 GB 卡的适配度：Sulphur（老路径，行为不变）在前，
 * INT8 主基座次之，GGUF 兜底在后。
 * @param {string} root @param {(at: string) => { size: number } | null} [inspect]
 */
export function readyBases(root, inspect) {
  const order = ['sulphur-gguf', 'fl2va-int8', 'fl2va-gguf'];
  return order.filter((name) => baseWeightsAt(root, name, inspect).missing.length === 0);
}
