// @ts-check
/**
 * Local services as a provider: transcripts (asr) by Whisper, backgrounds taken out of pictures (cutout) by BiRefNet,
 * sound effects and music by audio.cpp's engine, and speech and voices by whichever engine on this computer can make
 * them (src/local-engines.mjs), run on this computer, free and offline. It takes no key: it is connected while one
 * of its models is installed and on (Settings → Services → Local services; src/local-models.mjs), and makes only the
 * kinds it has such a model of, with those models. Each run is a process of its own (src/local-run.mjs).
 *
 * The speech and voice kinds are not the library's models: they are the engines that are on this computer (a voice
 * model is its weights here, or a service of its own), so they are asked about afresh whenever the providers are
 * refreshed.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelEntry, modelOn, modelReady } from '../../../src/local-models.mjs';
import { familyWeights } from '../../../src/local-weights.mjs';
import { voiceModels } from '../../../src/local-engines.mjs';
import { saveVoice, voiceSamplePath } from '../../../src/local-voices.mjs';
import { ffmpeg } from '../../../src/shared.mjs';
import { familyOf } from '../sfx-weights.mjs';
import { modelPathOf } from '../../../src/model-registry.mjs';
import { readPrefs } from '../prefs.mjs';
import { studioHome } from '../studio-home.mjs';
import { LocalError } from '../../../src/local-errors.mjs';
import { beginCutout, endCutout, reportCutout } from '../../../src/cutout-progress.mjs';
import { beginTask, endTask, reportTask } from '../../../src/task-progress.mjs';
import { isLoaded, loadedKey } from '../../../src/local-limits.mjs';
import { breezeEngine, breezeStatus, BREEZE_ID } from '../breeze.mjs';
import { INDEXXTS_ID, indexttsEngine } from '../indextts.mjs';
import { ACE_MUSIC_ID, aceMusicFound, coverSong, generate as generateAceMusic, landSong, retakeSong } from '../ace-music.mjs';
import { claimEngine, finishJob } from '../gpu-lease.mjs';
import { generateImage, mossReadyNow, ideogramReadyNow, generateVideo, videoReadyNow, videoBaseReady, videoAccelReady, putTaskRunProgress } from '../moss.mjs';
/* Tela：同一批 H3 权重的另一条运行时（C++/CUDA，无 Python、无 ComfyUI）。视频默认走它，ComfyUI 那条留作回退。 */
import { generateVideo as generateTelaVideo, telaFound, telaBaseReady, telaAccelReady, recipeWeightsFor, telaModelSearchDirs, telaStageForLine } from '../tela.mjs';
import { TELA_ID, TELA_ACCELS, TELA_LONG_SIDES, telaFrames, telaRecipe, telaSize } from '../../../src/local-tela-engines.mjs';
import { IDEOGRAM_ID, IDEOGRAM_NAME } from '../../../src/local-image-engines.mjs';
import { snapFrames, sizeOk, sizeForFrames, frameBudgetFor, SAFE_MAX_FRAMES, MAX_FRAMES, MIN_FRAMES, MAX_VIDEO_STEPS, VIDEO_ACCELS, VIDEO_LONG_SIDES, frameCapFor, videoRecipe, CONTEXT_WINDOW_FRAMES, CONTEXT_WINDOW_OVERLAP } from '../../../src/local-video-engines.mjs';
/* 第三层封顶：时长护栏。没有实测吞吐时不启用（clampToTimeGuard 自己会返回原样） */
import { clampToTimeGuard, DEFAULT_TIME_GUARD_SEC } from '../../../src/hardware-profile.mjs';
import { allocation, inferenceEnv, inferenceGate } from '../../../src/inference-gate.mjs';
import { currentProfile, performanceReport } from '../performance.mjs';
import { imageRequest } from '../../../src/perf-profile.mjs';
import { landing, list, madePicture, needed, number, round, wavSeconds } from './common.mjs';
import { vramGb } from '../../../src/vram.mjs';

/** @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').Verb} Verb */

/**
 * 这台机器实测出来的吞吐：每百万像素每步多少秒（`HHAI_VIDEO_SEC_PER_MP_STEP`）。
 * 没实测就返回 null，时长护栏不启用——拿猜的常数砍帧数比不砍更糟。取证脚本
 * （scripts/collect-vram-evidence.ps1）跑完一次 480p 就能把这条填上。
 * @returns {number | null}
 */
function measuredSecPerMpStep() {
  const said = Number(String(process.env.HHAI_VIDEO_SEC_PER_MP_STEP ?? '').trim());
  return Number.isFinite(said) && said > 0 ? said : null;
}

/** 画布给的扩图方向。`both` 是两个方向一起长（横向左右、纵向上下）。 */
export const EXPAND_SIDES = /** @type {const} */ (['left', 'right', 'top', 'bottom', 'horizontal', 'vertical', 'all']);

/**
 * 扩图要怎么补：原图多大（`expand-base` = `WxH`，由画布按素材真实尺寸给）、往哪边长（`expand`）、
 * 长多少（`expand-pct`，按那一边的百分比）。
 *
 * 服务端只做一件事：把它夹回 MOSS 的上限（单边 ≤ 1024、总像素 ≤ 1 MP）。夹法是按比例收，不是拒绝——
 * 一张 1024×1024 的图想往外扩，收到 0 的意思就是“已经到顶了”，这时说明白比报错好。
 * @param {Record<string, unknown>} args @param {string} ref 参考图（没有就不扩）
 * @returns {{ pads: { left: number, top: number, right: number, bottom: number }, width: number, height: number, pct: number } | null}
 */
export function expandPlan(args, ref) {
  const side = typeof args.expand === 'string' ? args.expand : '';
  if (!ref || !(EXPAND_SIDES.includes(/** @type {any} */ (side)))) return null;
  const base = String(typeof args['expand-base'] === 'string' ? args['expand-base'] : '').trim();
  const m = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/.exec(base);
  if (!m) return null;
  const bw = Number(m[1]);
  const bh = Number(m[2]);
  if (!(bw > 0 && bh > 0)) return null;
  const asked = Math.min(100, Math.max(5, Math.round(Number(args['expand-pct']) || 50))) / 100;
  /** @type {{ left: boolean, right: boolean, top: boolean, bottom: boolean }} 这一方向要不要长 */
  const grows = {
    left: side === 'left' || side === 'horizontal' || side === 'all',
    right: side === 'right' || side === 'horizontal' || side === 'all',
    top: side === 'top' || side === 'vertical' || side === 'all',
    bottom: side === 'bottom' || side === 'vertical' || side === 'all',
  };
  /* 比例从问的那一档往下收，直到落在上限内（单边 1024、总像素 1024×1024） */
  for (let pct = asked; pct >= 0.05; pct -= 0.05) {
    const pads = {
      left: grows.left ? Math.round(bw * pct) : 0,
      right: grows.right ? Math.round(bw * pct) : 0,
      top: grows.top ? Math.round(bh * pct) : 0,
      bottom: grows.bottom ? Math.round(bh * pct) : 0,
    };
    const width = bw + pads.left + pads.right;
    const height = bh + pads.top + pads.bottom;
    if (width <= 1024 && height <= 1024 && width * height <= 1024 * 1024) {
      return { pads, width, height, pct: Math.round(pct * 100) };
    }
  }
  return { pads: { left: 0, top: 0, right: 0, bottom: 0 }, width: bw, height: bh, pct: 0 };
}

const NAME = 'Local services';
/** @typedef {{ id: string, name: string, base?: string, engine?: 'tela' | 'comfy', spec?: import('./contract.mjs').ModelSpec }} LocalModel */
/** Every model it could run, by kind, the default first. */
const ALL = /** @type {Partial<Record<Verb, LocalModel[]>>} */ ({
  asr: [{ id: 'whisper-small', name: 'Whisper Small' }, { id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo' }],
  cutout: [{ id: 'birefnet-lite', name: 'BiRefNet Lite' }],
  music: [{ id: 'ace-step-1.5-turbo', name: 'ACE-Step 1.5 Turbo' }, { id: ACE_MUSIC_ID, name: 'ACE Music V1 Flash' }],
  sfx: [{ id: 'stable-audio-3-small-sfx', name: 'Stable Audio 3 Small' }],
  /* pictures by MOSS-Image, which is not a weights folder of the library but a ComfyUI beside Studio (moss.mjs).
     Its shapes and qualities are what a picture node's own settings show once it is picked; `refs: 1`: one picture
     wired in is redrawn (imageRequest, strength 0.6 by default) */
  image: [{
    id: 'moss_image_int8', name: 'MOSS-Image INT8',
    /* `mask: true`：画布只在 provider 声明了它时才会把刷出的 mask 传下来（canvas.ts 的 spec?.mask 判断）；
       没有这一项，局部重绘会被静默降级成整图 img2img。 */
    /* `refs: 4`：接一张是 img2img，接两张以上走模型的 reference_latents（多图参考）。 */
    spec: { ratios: ['1:1', '4:3', '3:4', '16:9', '9:16'], qualities: ['low', 'medium', 'high', 'xhigh', 'max'], refs: 4, mask: true },
  }, {
    /* Ideogram 4.6（第三方 INT8 整合包）：同一个 ComfyUI，另一条原生 4.6 通路（BasicGuider + SamplerCustomAdvanced）。
       接图 = ReferenceLatent 改图（1 张是精确编辑，多张是多参考合成），`magic` 走官方 Magic Prompt 改写，
       `snapback` 把没改动的区域贴回原图。它没有 mask 局部重绘（官方也没有这条通路），所以 mask 不开。 */
    id: IDEOGRAM_ID, name: IDEOGRAM_NAME,
    spec: { ratios: ['1:1', '4:3', '3:4', '16:9', '9:16'], qualities: ['low', 'medium', 'high'],
      refs: 4, mask: false, magic: true, snapback: true },
  }],
  /* video by Sulphur-3 / MiniMax-H3 on the same ComfyUI as MOSS (moss.mjs). Small ratios only on a 12 GB card.
     画布的「模型」下拉列的是**基座**（DiT），每个基座自己声明兼容哪些**加速器**（LoRA 配方，`spec.accels`）。
     两件事因此是分开的：换基座 = 换下拉项；换/关 LoRA = 画布上独立的加速器开关与强度滑杆。
     - `fl2va-int8`：官方 FL2VA Pruned INT8 ConvRot 主基座，兼容 `pika-flex`（lcm + 固定 sigma 串的 6 步蒸馏配方）
       与 `none`（不加 LoRA，euler + BasicScheduler）。
     - `fl2va-gguf`：同一套加速器，基座换 Q3_K_M GGUF，主基座装不下时的兜底。
     - `sulphur-gguf`：Sulphur-3 GGUF，**只给 `none`**：它的 turbo LoRA 在量化权重上实测报 shape 错，
       加速器列表里干脆不出现这一档，画布就造不出那个必崩的组合。
     分辨率只由 `sizes`（480p / 720p / 1080p）决定；采样步数固定 8（4 步实测出噪点、16 步整支发散），
     所以画布上不再有「出片/草稿」这第二个尺寸旋钮——它和分辨率是同一件事的两种说法。 */
  video: [
    /* Tela 引擎（studio/server/tela.mjs）：同一批 H3 权重、另一条运行时。列在最前是因为它就是视频的默认后端——
       2026-12-24 实测 480×288 / 5 帧 / 8 步 turbo 出片 59.8 s，其中采样 21.2 s、权重装载 0.50 s（权重在 NVMe 上）；
       同一套权重放在机械盘上是 259 s。也就是说视频快慢取决于权重所在磁盘，不取决于引擎本身。
       它的网格与 ComfyUI 那条不同：宽度/高度只要求 32 的倍数（ComfyUI 要 64），帧数走同一套 17k+5。
       加速器只有官方 Turbo 8步（knots 是官方表）与「无加速 20 步」两档。 */
    { id: TELA_ID, name: 'H3 FL2VA（Tela 引擎）', engine: 'tela', base: 'tela-fl2va-int8',
      spec: { ratios: ['16:9', '9:16', '4:3', '3:4'], seconds: [5, 5],
        sizes: ['480p', '720p', '1080p'],
        frames: true, refs: 0,
        accels: ['tela-turbo-8', 'none'],
        accelNames: { 'tela-turbo-8': '官方 Turbo 8步（Lightning LoRA）', none: '无加速（20步 + cfg 4.5）' },
        loraStrength: [0.5, 1.3] } },
    /* 参考生视频：同一套 Tela 二进制、同一套文本编码器与 VAE，只多一个 Ref2VA 的 DiT（19.53 GB）。
       frames: false + refs: 1 是画布「只收参考图（input-reference → refs 模式）、不走首尾帧」的规范声明
       （见 canvas.test.ts 的 makeRequest 用例）；没有参考图后端也会明确拒绝。 */
    { id: 'h3_ref2va_tela', name: 'H3 Ref2VA（参考生视频·Tela 引擎）', engine: 'tela', base: 'tela-ref2va-int8',
      spec: { ratios: ['16:9', '9:16', '4:3', '3:4'], seconds: [5, 5],
        sizes: ['480p', '720p', '1080p'],
        frames: false, refs: 1,
        accels: ['tela-turbo-8', 'none'],
        accelNames: { 'tela-turbo-8': '官方 Turbo 8步（Lightning LoRA）', none: '无加速（20步 + cfg 4.5）' },
        loraStrength: [0.5, 1.3] } },
    { id: 'h3_fl2va_int8', name: 'H3 FL2VA（INT8 主基座）', engine: 'comfy', base: 'fl2va-int8',
      spec: { ratios: ['16:9', '9:16', '4:3', '3:4'], seconds: [5, 15],
        sizes: ['480p', '720p', '1080p'],
        frames: true, refs: 0,
        accels: ['fl2v-turbo', 'none'],
        accelNames: { 'fl2v-turbo': '官方 Turbo 6步（Lightning LoRA）', none: '无加速（原速采样）' },
        loraStrength: [0.5, 1.3] } },
    { id: 'h3_fl2va_gguf', name: 'H3 FL2VA（GGUF 兜底）', base: 'fl2va-gguf',
      spec: { ratios: ['16:9', '9:16', '4:3', '3:4'], seconds: [5, 15],
        sizes: ['480p', '720p', '1080p'],
        frames: true, refs: 0,
        accels: ['none'], accelNames: { none: '无加速（原速采样）' } } },
    { id: 'sulphur3_h3_video', name: 'Sulphur-3 H3（本机）', base: 'sulphur-gguf',
      spec: { ratios: ['16:9', '9:16', '4:3', '3:4'], seconds: [5, 15],
        sizes: ['480p', '720p', '1080p'],
        frames: false, refs: 0,
        accels: ['none'], accelNames: { none: '无加速（原速采样）' } } },
  ],
});

/**
 * Steps for a local H3 clip: 8, always.
 * 4 步实测出噪声（2026-12-01，480×288 首帧图生视频，画面整片崩成纹理）；16 步整支发散。这个剪枝基座只稳在 8 步，
 * 所以「快」只能靠小尺寸和少帧，不能靠少步数。tier 不再影响步数，保留参数只是为了老调用方不报错。
 */
const VIDEO_STEPS = /** @type {Record<string, number>} */ ({ quality: 8, speed: 8 });

/** 各分辨率档的像素×帧总预算：480p 是 12 GB 实测值，按显存放大（frameBudgetFor）；720p 以上按 12 倍放（给 24 GB 以上的机器）。 */
function frameBudget(/** @type {number} */ longSide, /** @type {number | null} */ vram = null) {
  return frameBudgetFor(longSide, vram);
}

/**
 * Sampling steps for a local H3 clip: 8 for both tiers.
 * 2026-12-01 measured: 4 steps collapse into texture and 16 diverge; this pruned base is stable only at 8.
 * An explicit count wins but is clamped to [1, MAX_VIDEO_STEPS]; unknown tiers fall back to quality.
 * @param {unknown} tier @param {unknown} explicit
 */
export function videoStepsFor(tier, explicit = undefined) {
  const steps = number(explicit);
  if (steps !== null) return Math.max(1, Math.min(MAX_VIDEO_STEPS, Math.round(steps)));
  return VIDEO_STEPS[tier === 'speed' ? 'speed' : 'quality'];
}

/**
 * 画质档位对应的 Ideogram 4.6 步数。官方三个工作流都是 12 步，这是「成品」档；
 * 2026-12-27 在 2060 12 GB 上实测（960×640、同种子同提示词）：12 步 61 s、8 步 42 s，
 * 差别只在毛皮丝缕、书脊小字这类细纹理；6 步背景明显发虚（1024² 实测），所以最低停在 8。
 */
export const IDEOGRAM_STEPS = /** @type {Record<string, number>} */ ({ low: 8, medium: 10, high: 12, xhigh: 14, max: 16 });

/** 没给画质档位时按 8 步走：比官方 12 步省三分之一时间，肉眼差别最小。 */
export const IDEOGRAM_STEPS_DEFAULT = IDEOGRAM_STEPS.low;

/** 上限：超过官方 12 步只会更慢，实测 16 步起画面开始过冲（纹理变硬），所以卡在 16。 */
export const MAX_IDEOGRAM_STEPS = 16;

/**
 * Ideogram 4.6 的采样步数。优先级：显式步数 > HHAI_IDEOGRAM_STEPS 环境变量 > 画质档位 > 默认 8。
 * 显式步数与环境变量都被夹在 [1, MAX_IDEOGRAM_STEPS] 之间，未知档位落到默认值。
 * @param {unknown} quality @param {unknown} [explicit] @param {string | undefined} [env]
 */
export function ideogramStepsFor(quality, explicit = undefined, env = process.env.HHAI_IDEOGRAM_STEPS) {
  const asked = number(explicit);
  if (asked !== null) return Math.max(1, Math.min(MAX_IDEOGRAM_STEPS, Math.round(asked)));
  const fixed = number(env);
  if (fixed !== null && fixed > 0) return Math.max(1, Math.min(MAX_IDEOGRAM_STEPS, Math.round(fixed)));
  const tier = typeof quality === 'string' ? quality.trim().toLowerCase() : '';
  const byTier = IDEOGRAM_STEPS[tier];
  return byTier === undefined ? IDEOGRAM_STEPS_DEFAULT : byTier;
}

/** The engines that speak and clone voices on this computer, as they were found last time (refresh() asks again). */
let voices = /** @type {{ id: string, name: string, kinds: string[], available: boolean }[]} */ ([]);
/** 上次探测语音服务的时刻；60 s 内不重探（见 refresh）。 */
let voicesAt = 0;
const VOICES_TTL_MS = 60_000;
/**
 * The weight file a `scan:` id names, or null: the shared registry (`src/model-registry.mjs`) resolves the id's
 * `{ root, relPath }` inside its root and refuses anything that climbs out, so this module needs no path logic of its
 * own. It is imported from `src`, not from server/local-models.mjs: that chain loops back through providers/index while
 * `usable()` runs at module load.
 * @param {unknown} id
 * @returns {string | null}
 */
function scanAbsOf(id) {
  return modelPathOf(id)?.abs ?? null;
}

/**
 * 视频基座清单：装了 DiT 的基座才列；每个基座的加速器只留「LoRA 在盘」的档位（`none` 不需要文件，恒在）。
 * 这样画布拿到的 spec.accels 永远是一份能跑的清单——开关再怎么拨，也拨不到缺文件的档。
 * @param {LocalModel[]} [models]
 */
export function videoList(models = ALL.video) {
  /* 两台引擎各查各的：Tela 看自己的 models 目录（tela.mjs），ComfyUI 看它的（moss.mjs）。
     一条视频基座只在一台引擎上存在，所以缺哪一台都只是少一个下拉项，不会把整列清空。 */
  const baseReady = (/** @type {LocalModel} */ m) => (m.engine === 'tela' ? telaBaseReady(m.base) : videoBaseReady(m.base));
  const accelReady = (/** @type {LocalModel} */ m, /** @type {string} */ one) => (m.engine === 'tela' ? telaAccelReady(one) : videoAccelReady(one));
  const accelName = (/** @type {LocalModel} */ m, /** @type {string} */ one) => (m.engine === 'tela'
    ? (TELA_ACCELS[one]?.name ?? one) : (VIDEO_ACCELS[one]?.name ?? one));
  return (models ?? []).filter((m) => baseReady(m)).map((m) => {
    const declared = m.spec?.accels ?? ['none'];
    const accels = declared.filter((one) => accelReady(m, one));
    const kept = accels.length ? accels : ['none'];
    return { ...m, spec: { ...(m.spec ?? {}), accels: kept,
      accelNames: Object.fromEntries(kept.map((one) => [one, accelName(m, one)])) } };
  });
}

/**
 * 本机可用的模型清单（快照文件 `~/.hhai-studio/local-ready.json`）。
 *
 * 用户口径（2026-12-30）：**删掉"每次询问都去模型库根目录扫一遍"**，改成手动——库根只在
 * ①设置里点「重新扫描 / 手动添加模型目录」②装/删模型之后 ③显式 `force` 这三种情况下真扫一遍，
 * 平时回复设置页与素材面板就读这份快照，一次文件读、零次 stat/目录遍历（网盘库根一次约 300 ms）。
 * 快照没有（全新机器、或旧版升级上来）时退回真扫一次并写盘，之后就走快照。
 */
const readySnapshotPath = () => join(studioHome(), 'local-ready.json');
/** @returns {Record<string, LocalModel[]> | null} */
function readReadySnapshot() {
  try {
    const held = /** @type {{ models?: unknown }} */ (JSON.parse(readFileSync(readySnapshotPath(), 'utf8')));
    const models = held?.models;
    return models && typeof models === 'object' && !Array.isArray(models) ? /** @type {Record<string, LocalModel[]>} */ (models) : null;
  } catch { return null; }
}
/** @param {Record<string, LocalModel[]>} models */
function writeReadySnapshot(models) {
  try {
    mkdirSync(studioHome(), { recursive: true });
    writeFileSync(readySnapshotPath(), JSON.stringify({ at: new Date().toISOString(), models }));
  } catch { /* 写不进就让下次再扫一遍，不影响这次的结果 */ }
}
let readySnapshot = readReadySnapshot();

/** The models installed and on, by kind, and the voice engines that can run here. */
let usableCache = /** @type {Record<string, LocalModel[]> | null} */ (null);
let usableAt = 0;
/** 内存里再压一层 8 s：同一批请求（设置页 12 个 kind、面板几处同时问）只取一次快照。 */
const USABLE_TTL_MS = 8000;
function usable() {
  const now = Date.now();
  if (usableCache && now - usableAt < USABLE_TTL_MS) return usableCache;
  /* 有快照就只读快照：不 stat、不遍历目录（这条路径每次 providers 状态、每个面板都要走） */
  if (readySnapshot) { usableCache = readySnapshot; usableAt = now; return usableCache; }
  usableCache = computeUsable();
  usableAt = now;
  return usableCache;
}

/** 真扫一遍库根（stat/遍历），把结果写成新快照。只在扫描/装删/force 时调用。 */
let scannedAt = 0;
function scanUsable() {
  const fresh = computeUsable();
  readySnapshot = fresh;
  writeReadySnapshot(fresh);
  usableCache = fresh;
  usableAt = Date.now();
  scannedAt = usableAt;
  return fresh;
}
/** 上次真扫库根的时刻（ms）；0＝还没扫过。下载完成时用它判断"这次要不要重扫"。 */
export const lastReadyScanAt = () => scannedAt;

/** @returns {Record<string, LocalModel[]>} */
function computeUsable() {
  /** @type {Record<string, LocalModel[]>} */
  const models = Object.fromEntries(Object.entries(ALL).map(([verb, list]) => [verb, (list ?? []).filter((m) => {
    /* an image model is a service: ComfyUI found, and its own weights in place (moss.mjs).
       MOSS 与 Ideogram 4.6 各查各的三个文件，缺谁谁不在下拉里。 */
    if (verb === 'image') return m.id === IDEOGRAM_ID ? ideogramReadyNow() : mossReadyNow();
    /* the H3 video models share that ComfyUI; each base needs its own DiT on disk (filtered by videoList below) */
    if (verb === 'video') return true;
    /* ACE Music V1 Flash is a service beside Studio (ace-music.mjs): offered while its folder is here; readiness is
       waited for at run time (it starts itself), so a cold service is still a model the person can pick */
    if (m.id === ACE_MUSIC_ID) return aceMusicFound();
    /* 音效/音乐走 audio.cpp 的家族权重：盘上有这个家族的权重就能跑，不再要求它在 local-models.json 里有一条
       —— stable-audio / ace-step 这类「引擎自己认文件」的模型从不进那份清单（权重在模型根里时 externalModels
       也不认领），旧判据因此把装好的音效模型判成「没装」，音效面板一律「No local model for sfx」。 */
    if (verb === 'sfx' || verb === 'music') {
      const entry = modelEntry(m.id);
      return entry ? modelReady(entry) && modelOn(entry) : Boolean(familyWeights(familyOf(m.id)));
    }
    const entry = modelEntry(m.id);
    return entry && modelReady(entry) && modelOn(entry);
  })]));
  if (models.video) models.video = videoList(ALL.video);
  const ready = voices.filter((v) => v.available);
  models.tts = ready.filter((v) => v.kinds.includes('tts')).map((v) => ({ id: v.id, name: v.name }));
  models.clon = ready.filter((v) => v.kinds.includes('clon')).map((v) => ({ id: v.id, name: v.name }));
  /* v04 B：各 kind 在文件夹里选中的 scan: 模型也纳入 offered —— get.mjs 的 --model 校验因此放行，工作台下拉也看得到。
     providers.state 仍是唯一真源（§2.1）；这里只补候选，不另存「当前选中」。 */
  const byKind = readPrefs().modelFoldersByKind ?? {};
  for (const [kind, one] of Object.entries(byKind)) {
    const selected = typeof one?.selected === 'string' && one.selected.startsWith('scan:') ? one.selected : null;
    if (!selected) continue;
    const abs = scanAbsOf(selected);
    if (!abs) continue; /* 畸形 id：跳过这一项，不让模块加载/usable() 整体抛错 */
    const list = /** @type {{ id: string, name: string }[]} */ (models[kind] ?? (models[kind] = []));
    if (!list.some((m) => m.id === selected)) list.push({ id: selected, name: basename(abs, extname(abs)) });
  }
  return models;
}

/** The kinds with a model. @param {Partial<Record<Verb, unknown[]>>} models */
const kinds = (models) => /** @type {Verb[]} */ (Object.keys(models).filter((verb) => (models[/** @type {Verb} */ (verb)] ?? []).length > 0));

const RUN = fileURLToPath(new URL('../../../src/local-run.mjs', import.meta.url));

/**
 * Breeze TTS 2 是侧车服务：它自己报 `/api/progress` 的 ratio（0–1）与一句 message（「模型正在加载…」「正在合成…」）。
 * 配音时每 1.5 s 读一次，进度条与阶段文案就是它真说的话——不是我们按秒数猜的。
 * @param {string} taskId @returns {() => void} 停表
 */
function followBreeze(taskId) {
  let stopped = false;
  /** @returns {Promise<void>} */
  const tick = async () => {
    if (stopped) return;
    const status = await breezeStatus().catch(() => null);
    if (stopped || !status) return;
    const pct = Number.isFinite(status.progress) ? Number(status.progress) * 100 : 0;
    reportTask(taskId, status.ready ? 'run' : 'load', pct, status.message || (status.ready ? '正在合成语音' : '正在加载语音模型'));
  };
  void tick();
  const timer = setInterval(() => { void tick(); }, 1500);
  timer.unref?.();
  return () => { stopped = true; clearInterval(timer); };
}

/** A model run (local-run.mjs), stopped with `signal`; what it printed, or a sentence saying why it failed. */
function runLocal(/** @type {string[]} */ args, /** @type {AbortSignal} */ signal, /** @type {(line: string) => void} */ onLine = () => {}) {
  return new Promise((done, fail) => {
    /* 打包后 process.execPath 是 HHAIStudio.exe 本身：不给 ELECTRON_RUN_AS_NODE 时子进程按 GUI 启动，
       撞上单实例锁（apps/desktop/src/main.mjs）立刻退出，三路生成全灭。dev 与 CLI 下 execPath 是真 node，此变量无副作用 */
    const child = execFile(process.execPath, [RUN, ...args], { signal, maxBuffer: 64 << 20, windowsHide: true, env: { ...inferenceEnv(), ELECTRON_RUN_AS_NODE: '1' } }, (e, stdout) => {
      const line = String(stdout).trim().split('\n').at(-1) ?? '';
      let out = null;
      try { out = JSON.parse(line); } catch { /* it died before it said */ }
      if (out && !out.error) done(out);
      else if (out?.error) {
        /* local-run 回传的结构化 code/detail 原样带上；不再用含 stopped 的兜底文本，避免被 explain 一律贴成 cancelled */
        fail(new LocalError(out.code ?? 'engine-failed', out.error, typeof out.action === 'string' ? out.action : '', { detail: out.detail ?? '' }));
      } else if (signal.aborted) {
        fail(new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）'));
      } else {
        fail(new LocalError('engine-failed', `引擎没有给出结果：${e?.message ?? '无响应'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。'));
      }
    });
    /* what the child says while it runs (a cutout's progress): read line by line, never kept */
    let held = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk) => {
      held += chunk;
      const lines = held.split('\n');
      held = lines.pop() ?? '';
      for (const one of lines) onLine(one);
    });
  });
}

/** @type {Provider} */
export default {
  id: 'local',
  name: NAME,
  env: '',
  keysUrl: '',
  billingUrl: '',
  /* the kinds it has a model of now (refresh), and those models */
  verbs: kinds(usable()),
  models: usable(),
  ready: () => kinds(usable()).length > 0,
  /* 上次真扫库根的时刻：下载落盘后用它判断"要不要补扫一次" */
  lastReadyScanAt: () => scannedAt,
  refresh: async function (options) {
    /* 库里的文件可能刚变：清掉 usable() 的短缓存，下面按需重算 */
    usableCache = null;
    /* the voice engines are asked about every time: they come and go with the computer, not with the library.
       Breeze TTS 2 and IndexTTS 2 are services of their own (breeze.mjs, indextts.mjs), not weights folders, so they are
       added here — the picker offers them, and `/api/providers/use` has to see them in this list or choosing one would be
       refused. `voiceModels()` asks IndexTTS over HTTP; its entry is dropped so that one engine has one entry.
       非语音类任务（音乐/音效/生图/视频等）开工前不需要重扫语音服务：跳过 voiceModels() 的 HTTP/端口探测（约 1–2 s），
       保留上次 voices 快照；音乐/音效模型清单 usable() 仍每次新鲜计算。语音面板或设置页不带 kind 调用时照旧全扫。 */
    const nonVoiceJob = !options?.force && ['music', 'sfx', 'image', 'video', 'asr', 'cutout'].includes(String(options?.kind ?? ''));
    /* 语音服务（Breeze / IndexTTS）的端口探测约 1 s，同样不该每 8 s 重来一次：
       60 s 内复用上一次的探测结果，`force`（装/删模型、手动扫描、点语音面板的刷新）时才重探。 */
    const voicesStale = Boolean(options?.force) || !voices.length || Date.now() - voicesAt > VOICES_TTL_MS;
    if (!nonVoiceJob && voicesStale) {
      const breeze = breezeEngine();
      const indextts = indexttsEngine();
      voices = [
        ...(await voiceModels()).filter((one) => one.id !== INDEXXTS_ID),
        ...(breeze.available ? [breeze] : []),
        ...(indextts.available ? [indextts] : []),
      ];
      voicesAt = Date.now();
    }
    /* 手动口径：只有显式要扫（force / rescan）或还没有快照时才真扫库根；平时返回快照，零磁盘枚举。 */
    const rescan = Boolean(options?.force) || Boolean(options?.rescan) || !readySnapshot;
    this.models = rescan ? scanUsable() : usable();
    this.verbs = kinds(this.models);
  },
  async run(verb, args, ctx) {
    /* 文件夹模型（scan: 前缀，v04 §4.4.3）：不在本机模型清单里，解析成伪模型直接用 —— 权重路径已由 generateRoute 验过 */
    const scanPath = scanAbsOf(ctx.model);
    /* scan: 前缀但编码非法时给明确错误，不让裸 URIError 冒出去 */
    if (typeof ctx.model === 'string' && ctx.model.startsWith('scan:') && !scanPath) {
      throw new LocalError('bad-request', '模型 id 无效：路径编码不正确，请重新选择本地模型。', '在设置里重新选择这个本地模型。');
    }
    /* chooseProvider 刚调完 refresh()，models 是毫秒级新鲜；直接用，避免紧邻的第二次 HDD 全量权重扫描 */
    const models = /** @type {LocalModel[]} */ ((this && Array.isArray(this.models?.[verb]) && this.models[verb].length ? this.models[verb] : null) ?? (usable()[verb] ?? []));
    /* 转写：本机一个 Whisper 都没装时，说清装哪一个，而不是让前端的“生成字幕”静默失败 */
    if (verb === 'asr' && !models.length && !scanPath) {
      throw new LocalError('model-missing',
        '本机还没有可用的语音识别模型（Whisper）。',
        '打开 设置 → 服务 → 本机服务，下载 Whisper Small 或 Whisper Large v3 Turbo 后再试。');
    }
    /* MOSS-Image can stop after the page last read the services: saying plainly why it cannot run, not "no model" */
    if (verb === 'image' && ctx.model === IDEOGRAM_ID && !ideogramReadyNow()) {
      throw new LocalError('model-missing', 'Ideogram 4.6 的权重还没齐（DiT / 文本编码器 / VAE 三个文件）。',
        '把四个文件放到模型根下的 Ideogram-4.6 文件夹（diffusion_models / text_encoders / loras / vae），再回来生成。');
    }
    if (verb === 'image' && ctx.model !== IDEOGRAM_ID && !mossReadyNow()) {
      throw new LocalError('model-missing', 'MOSS-Image 还没有配置或没有启动（设置 → 服务 → 本机服务）。', '在 设置 → 服务 → 本机服务 里配置并启动 MOSS-Image（ComfyUI），再回来生成。');
    }
    /* 视频的权重检查放在认出「哪台引擎」之后（见下）：Tela 与 ComfyUI 各有自己的五个文件，
       先按 ComfyUI 报「权重没齐」会把装好 Tela 的机器也说成不能出片。 */
    const model = models.find((m) => m.id === ctx.model)
      ?? (scanPath ? { id: /** @type {string} */ (ctx.model), name: basename(scanPath, extname(scanPath)) } : models[0]);
    if (!model) throw new Error(`No local model for ${verb} is installed and on: install one in Studio (Settings → Services → Local services).`);
    /* 视频：这一档的基座与所选的加速器不在时，说清是哪一档缺什么，而不是让引擎加载到一半才失败。
       加速器传了不兼容的值时由 videoRecipe / telaRecipe 退回该基座的第一档，所以这里检查的是真正会跑的那套。 */
    const engine = model.engine === 'tela' ? 'tela' : 'comfy';
    const accelAsked = typeof args.accel === 'string' ? args.accel : '';
    const recipeAsked = verb === 'video'
      ? (engine === 'tela' ? telaRecipe(model.base, accelAsked) : videoRecipe(model.base, accelAsked))
      : null;
    if (verb === 'video' && engine === 'tela') {
      if (!telaFound()) {
        throw new LocalError('model-missing', 'Tela 引擎还没装在这台电脑上（找不到 tela.exe）。',
          '在 设置 → 服务 → 本机服务 里指向 Tela 的安装文件夹（里面有 app\\bin\\tela.exe），或运行模型库 tela 目录里的 install-models.cmd。');
      }
      /* 按这次真正要跑的基座 + 加速配方查权重（Ref2VA 查 Ref2VA DiT，不拿 FL2VA 的 DiT 说事；none 加速不要求 LoRA） */
      const accelForRun = recipeAsked && 'accel' in recipeAsked ? String(recipeAsked.accel) : (accelAsked || 'tela-turbo-8');
      const weights = recipeWeightsFor(model.base, accelForRun);
      if (weights.missing.length) {
        const names = weights.missing.map((one) => (one.reason === 'size'
          ? `${one.name}（未拷完：当前 ${((one.size ?? 0) / 1e9).toFixed(2)} GB，应为 ${((one.expected ?? 0) / 1e9).toFixed(2)} GB）`
          : one.name)).join('、');
        const foundDirs = telaModelSearchDirs().join('、');
        throw new LocalError('model-missing', `「${model.name}」缺权重或权重没拷完：${names}。`,
          `请把缺的文件放进对应子文件夹（diffusion_models / text_encoders / vae / loras）。可放位置：模型库的 video\\minimax-h3、C:\\AI\\tela-models${foundDirs ? `，或当前搜索到的 ${foundDirs}` : ''}（也可在设置里指定 Tela 权重目录）。`);
      }
      const askedDuration = number(args.duration) ?? number(args.seconds);
      if (askedDuration !== null && askedDuration > 5) {
        throw new LocalError('bad-request',
          `Tela 引擎单段最长支持 5 秒，10/15 秒请改用 ComfyUI 的 H3 模型或分段生成（本次请求 ${askedDuration} 秒）。`,
          '把时长设为 5 秒以内，或在画布上换用 ComfyUI 的 H3 FL2VA（INT8 主基座）模型。');
      }
    }
    if (verb === 'video' && engine === 'comfy' && !videoReadyNow()) {
      throw new LocalError('model-missing', 'MiniMax-H3 本机视频权重还没齐（设置 → 服务 → 本机服务）。',
        '把 H3 的基座、文本编码器、VAE 与 LoRA 放到 ComfyUI 的 models 文件夹，或改用 Tela 引擎那条基座，再回来生成。');
    }
    if (verb === 'video' && engine === 'comfy' && !videoBaseReady(model.base)) {
      throw new LocalError('model-missing', `「${model.name}」的基座还不在这台电脑上。`,
        '在 设置 → 服务 → 本机服务 里补齐这一档权重，或在画布上换一条已经装好的 H3 基座。');
    }
    if (verb === 'video' && engine === 'comfy' && recipeAsked && !videoAccelReady(recipeAsked.accel)) {
      throw new LocalError('model-missing', `「${recipeAsked.label}」的加速 LoRA 还不在这台电脑上。`,
        '把 Pika Flex LoRA 放到 loras 文件夹，或在画布上把加速器切到「无加速」。');
    }
    const report = await performanceReport().catch(() => null);
    const cost = allocation(verb, { freeGpu: report?.hardware?.gpu?.freeVramGb, low: report?.profile.lowMemory });
    /* GGUF 音乐/音效用的是常驻 audiocpp_server（租约 'audiocpp-local'），告诉 broker 别把这任务自己的热模型当 ACE 之外的对象提前卸掉 */
    const ggufAudio = verb === 'sfx' || (verb === 'music' && model.id !== ACE_MUSIC_ID);
    const release = await inferenceGate.enter(verb, cost, ctx.signal, ggufAudio ? 'audiocpp-local' : undefined);
    const tmp = await mkdtemp(join(tmpdir(), 'openfilm-local-')).catch(e => { release(); throw e; });
    try {
      if (verb === 'asr') {
        const src = needed(args, 'src');
        const samples = join(tmp, 'speech.f32');
        const taskId = typeof args.taskId === 'string' ? args.taskId : '';
        ctx.say(`Transcribing on this computer with ${model.name}…`);
        await ffmpeg(['-i', join(ctx.root, src), '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', samples], { what: 'reading the speech' }).done;
        const seconds = (await stat(samples)).size / 4 / 16000;
        /* where it has got to, for the UI polling `/api/local-models/transcribe-progress/<taskId>`: a long recording
           is heard in windows, and each one says so */
        beginTask(taskId, 'analyse');
        let heard;
        try {
          heard = /** @type {{ text: string, words: { token: string, start: number, end: number }[] }} */ (await runLocal(['asr', model.id, samples], ctx.signal,
            (line) => {
              if (!line.startsWith('@@progress ')) return;
              try {
                const at = JSON.parse(line.slice(11));
                if (at && Number.isFinite(Number(at.pct))) reportTask(taskId, 'analyse', Number(at.pct));
              } catch { /* not ours: ignored */ }
            }));
        } finally {
          endTask(taskId);
        }
        const { text, words } = heard;
        return {
          files: [],
          index: [{ src, dur: round(seconds), text, words, transcribed: true }],
          receipt: { provider: 'local', model: model.id, src, text, words: words.length },
        };
      }
      if (verb === 'cutout') {
        const src = needed(args, 'src');
        const path = landing('image', args.out, 'png');
        const out = join(tmp, 'cutout.png');
        const feather = Math.min(0.1, Math.max(0, number(args.feather) ?? 0.02));
        const taskId = typeof args.taskId === 'string' ? args.taskId : '';
        /* where it has got to, for the UI polling `/api/local-models/cutout-progress/<taskId>` */
        beginCutout(taskId);
        ctx.say(`Taking the background out on this computer with ${model.name}…`);
        try {
          const { kept } = /** @type {{ kept: number }} */ (await runLocal(['cutout', model.id, join(ctx.root, src), out, JSON.stringify({ feather })], ctx.signal,
            (line) => {
              if (!line.startsWith('@@progress ')) return;
              try {
                const at = JSON.parse(line.slice(11));
                if (at && (at.phase === 'download' || at.phase === 'analyse')) reportCutout(taskId, at.phase, Number(at.pct));
              } catch { /* not ours: ignored */ }
            }));
          const made = madePicture({ path, bytes: new Uint8Array(await readFile(out)), prompt: '', provider: 'local', model: model.id,
            notes: kept < 0.01 ? ['Almost nothing was kept: the model found no one thing the picture is of.'] : [] });
          return { ...made, index: made.index.map((row) => ({ ...row, from: { mode: 'cutout', src, provider: 'local', model: model.id, feather } })),
            receipt: { ...made.receipt, feather, kept, progress: [{ phase: 'download', pct: 100 }, { phase: 'analyse', pct: 100 }] } };
        } finally {
          endCutout(taskId);
        }
      }
      if (verb === 'image') {
        const prompt = needed(args, 'prompt');
        const path = landing('image', args.out, 'png');
        /* 这台电脑能跑多大、多少步，由性能档位决定（src/perf-profile.mjs）：面板选的画质只在档位基础上加减步数 */
        const profile = await currentProfile().catch(() => null);
        const run = imageRequest({
          ratio: args.ratio, quality: args.quality, width: args.width, height: args.height, steps: args.steps, cfg: args.cfg,
        }, profile);
        /* Ideogram 4.6 的步数见 ideogramStepsFor：官方 12 步在本机一步约 5.2 s（960×640），
           8 步只丢细纹理、6 步背景开始发虚，所以没给档位时按 8 走，选 high 才回到官方 12。
           不沿用 MOSS 的 30–50 步，否则白等三四倍时间。 */
        const stepsAsked = number(args.steps);
        const runSteps = model.id === IDEOGRAM_ID ? ideogramStepsFor(args.quality, stepsAsked) : run.steps;
        ctx.say(`Making a picture on this computer with ${model.name}…`);
        /* 出图前先说一句在做什么：冷启时要等 ComfyUI 起进程 + 读十来 GB 权重，进度条先有个阶段文案 */
        const imageTask = typeof args.taskId === 'string' ? args.taskId : '';
        if (imageTask) reportTask(imageTask, 'prepare', 0, `正在准备 ${model.name} 引擎（冷启要读权重，第一次最慢）`);
        /* 图生图：面板上传的参考图（绝对路径）与强度；相对路径按项目根解析 */
        /* 参考图：一张走 img2img（可配 mask 局部重绘），多张走模型原生的 reference_latents（多图参考） */
        const refRaws = (Array.isArray(args.ref) ? args.ref : typeof args.ref === 'string' ? [args.ref] : [])
          .map((one) => String(one ?? '')).filter(Boolean);
        const refs = refRaws.map((one) => (isAbsolute(one) ? one : join(ctx.root, one)));
        const ref = refs.length === 1 ? refs[0] ?? '' : '';
        /* 局部重绘：画布刷出的 mask（透明处重绘）。只在单张参考图时有意义，引擎里也按 pair 判断。 */
        const maskRaw = typeof args.mask === 'string' ? args.mask : '';
        const mask = maskRaw && ref ? (isAbsolute(maskRaw) ? maskRaw : join(ctx.root, maskRaw)) : '';
        const strength = Math.max(0.05, Math.min(0.95, number(args.strength) ?? 0.6));
        /* 多图参考时对参考图的还原强度（装了 edit LoRA 才生效） */
        const refStrength = Math.max(0.5, Math.min(2, number(args['ref-strength']) ?? 1));
        /* 扩图：接了图、选了方向才算；服务端把它夹回 1024 上限，夹小了要说出来 */
        const expand = expandPlan(args, ref);
        if (expand && !expand.pct) ctx.say('这张图已经到 1024 上限，扩不动了——先把它缩到 768 以内再扩。');
        else if (expand && expand.pct !== Math.round(Number(args['expand-pct']) || 50)) {
          ctx.say(`扩图幅度收到 ${expand.pct}%（上限 1024×1024），成品 ${expand.width}×${expand.height}。`);
        }
        const made = await generateImage({
          prompt,
          width: expand?.width ?? run.width,
          height: expand?.height ?? run.height,
          steps: runSteps,
          cfg: run.cfg,
          seed: number(args.seed) ?? -1,
          ref,
          refs: refs.length > 1 ? refs : undefined,
          mask,
          strength,
          refStrength,
          /* 扩图：四边各补多少像素（没有就是 undefined，照旧走 img2img/局部重绘） */
          expand: expand?.pads,
          /* 哪台引擎：空串＝MOSS（老路径），'ideogram46_int8' 走 4.6 通路 */
          model: model.id === IDEOGRAM_ID ? IDEOGRAM_ID : '',
          /* Ideogram 专属的两个开关：Magic Prompt 改写提示词、Snapback 只贴回改动区域 */
          magic: args.magic === true || args.magic === 'true' || args.magic === 1,
          snapback: args.snapback === true || args.snapback === 'true' || args.snapback === 1,
          /* 画质档位（'low' … 'max'）进指标记录：出图与视频一样带着自己那一档，跨档才能比 */
          tier: run.quality,
          signal: ctx.signal,
          taskId: typeof args.taskId === 'string' ? args.taskId : '',
        });
        const picture = madePicture({ path, bytes: new Uint8Array(made.bytes), prompt, provider: 'local', model: model.id, notes: [] });
        return {
          ...picture,
          index: picture.index.map((row) => ({ ...row, from: { mode: 'generate', prompt, provider: 'local', model: model.id, seed: made.seed } })),
          receipt: { ...picture.receipt, model: model.id, seed: made.seed, size: made.size, steps: runSteps, cfg: run.cfg,
            perfMode: profile?.mode ?? null },
        };
      }
      if (verb === 'video' && engine === 'tela') {
        const prompt = needed(args, 'prompt');
        const path = landing('video', args.out, 'mp4');
        /* 尺寸与帧数走 Tela 自己的网格：宽高只要 32 的倍数，帧数走 17k+5。5 秒（124 帧）是 12 GB 卡承诺的上限；
           超 5 秒在上面已明确报 bad-request，绝不静默截断。 */
        const sec = Math.max(1, Math.round(number(args.duration) ?? number(args.seconds) ?? 5));
        const frames = telaFrames(sec);
        const realSec = Math.round((frames / 24) * 10) / 10;
        const ratio = typeof args['aspect-ratio'] === 'string' ? args['aspect-ratio'] : '16:9';
        const resLong = TELA_LONG_SIDES[String(args.resolution ?? '')] || 480;
        const dims = telaSize(ratio, resLong);
        const absOf = (/** @type {string} */ s) => (s ? (isAbsolute(s) ? s : join(ctx.root, s)) : '');
        const isRef2 = model.base === 'tela-ref2va-int8' || recipeAsked?.base === 'tela-ref2va-int8';
        /* Ref2VA：参考图走 refs（--ref，收集 input-reference / reference / ref），不传 firstFrame/lastFrame；
           FL2VA：--first-frame 优先，没给时接住连线的参考图作首帧，--last-frame 给末帧。 */
        const refPaths = [...new Set([...list(args['input-reference']), ...list(args.reference), ...list(args.ref)].map(absOf).filter(Boolean))];
        const refGiven = Array.isArray(args['input-reference'])
          ? args['input-reference'].find((one) => typeof one === 'string' && one)
          : '';
        const firstRaw = (typeof args['first-frame'] === 'string' && args['first-frame']) || refGiven || '';
        const firstFromRef = Boolean(firstRaw) && !(typeof args['first-frame'] === 'string' && args['first-frame']);
        const lastRaw = typeof args['last-frame'] === 'string' ? args['last-frame'] : '';
        const loraStrength = number(args['lora-strength']) ?? 1;
        const fromPicture = isRef2
          ? (refPaths.length ? `，参考图 ${refPaths.length} 张` : '')
          : (firstRaw ? (firstFromRef ? '，以连线的那张图为首帧' : '，以首帧图开头') : '，纯文生');
        ctx.say(`用 Tela 引擎生成视频（${dims.width}×${dims.height}，${frames} 帧，${recipeAsked?.short ?? 'Turbo 8步'}${fromPicture}）…`);
        /* Tela 子进程原本只把阶段百分比写进转写进度端点，视频任务消息流十几分钟看不到任何新消息；
           这里把固定阶段与采样中间行按节流频率推给 ctx.say，让用户在任务里能看到它在往前走。 */
        let lastTelaStage = '';
        let lastTelaNoteAt = 0;
        let lastTelaPctPushAt = 0;
        const telaStartAt = Date.now();
        const telaTaskId = typeof args.taskId === 'string' ? args.taskId : '';
        putTaskRunProgress(telaTaskId, { state: 'loading', pct: 2, stage: 'loading', message: 'Tela 引擎启动中…' });
        const onTelaLine = (/** @type {string} */ line) => {
          const elapsed = Math.round((Date.now() - telaStartAt) / 1000);
          const st = telaStageForLine(line);
          if (st.stage) {
            if (st.stage !== lastTelaStage) {
              lastTelaStage = st.stage;
              lastTelaNoteAt = Date.now();
              ctx.say(`Tela：${st.stage}（已进行 ${elapsed} 秒）`);
              putTaskRunProgress(telaTaskId, { state: st.pct !== null && st.pct >= 94 ? 'decoding' : 'sampling', pct: st.pct, stage: 'sampling', message: `Tela：${st.stage}` });
            }
            return;
          }
          if (Date.now() - lastTelaNoteAt >= 12_000 && line.length <= 160 && !line.startsWith('[tela:warn]') && /(\d+%|\d+\s*\/\s*\d+|s\/it|it\/s)/.test(line)) {
            lastTelaNoteAt = Date.now();
            ctx.say(`Tela 生成中：${line.slice(0, 90)}（已进行 ${elapsed} 秒）`);
          }
          /* 采样步数行（如 3/8 或 45%）映射到 30–92% 进度区间，3 秒节流写进 runs 端点供画布节点显示 */
          if (Date.now() - lastTelaPctPushAt >= 3_000) {
            const frac = line.match(/(\d{1,3})\s*\/\s*(\d{1,3})(?!\s*:)/);
            const pctv = line.match(/(\d{1,3}(?:\.\d+)?)%/);
            let ratio = null;
            if (frac && Number(frac[2]) >= 2 && Number(frac[2]) <= 1000 && Number(frac[1]) <= Number(frac[2])) ratio = Number(frac[1]) / Number(frac[2]);
            else if (pctv && Number(pctv[1]) <= 100) ratio = Number(pctv[1]) / 100;
            if (ratio !== null && st.pct === null) {
              lastTelaPctPushAt = Date.now();
              const pct = Math.min(92, Math.max(31, Math.round(30 + ratio * 62)));
              putTaskRunProgress(telaTaskId, { state: 'sampling', pct, stage: 'sampling', message: `Tela：扩散采样 ${Math.round(ratio * 100)}%` });
            }
          }
        };
        const made = await generateTelaVideo({
          prompt, width: dims.width, height: dims.height, frames,
          base: model.base, accel: recipeAsked?.accel ?? '', loraStrength,
          seed: number(args.seed) ?? -1,
          ...(isRef2 ? { refs: refPaths } : { firstFrame: absOf(firstRaw), lastFrame: absOf(lastRaw) }),
          /* 音频先关：Tela 的 audio VAE 已就位，--audio generate 这条路还没在本机实测过，
             等测过再默认打开，免得用户拿到一条音轨可疑的片子。 */
          audio: 'none',
          signal: ctx.signal, taskId: telaTaskId,
          onLine: onTelaLine,
          timeoutMs: 1_800_000,
        });
        const file = { path, bytes: new Uint8Array(made.bytes) };
        return {
          files: [file],
          index: [{ src: path, kind: 'video', dur: realSec, hasAudio: false, from: {
            mode: 'generate', prompt, provider: 'local', model: model.id, seed: made.seed, sec: realSec, quality: 'quality',
            ...(!isRef2 && firstRaw ? { firstFrame: firstRaw } : {}), ...(!isRef2 && lastRaw ? { lastFrame: lastRaw } : {}),
            ...(isRef2 && refPaths.length ? { inputReference: refPaths } : {}),
          } }],
          receipt: { provider: 'local', model: model.id, src: path, dur: realSec, hasAudio: false, seed: made.seed,
            size: made.size, frames: made.frames, quality: 'quality', steps: recipeAsked?.steps ?? 8,
            engine: 'tela', ms: made.ms, detail: made.detail },
        };
      }
      if (verb === 'video') {
        const prompt = needed(args, 'prompt');
        const path = landing('video', args.out, 'mp4');
        /* duration (s) → frames at 24 fps, snapped to H3's 17k+5 grid; aspect ratio → width/height on 32 px grid.
           5 / 10 / 15 秒都按真实帧数出，装不下不是截时长，而是按预算把画面缩小（见下）。 */
        const secCap = 15;
        const sec = Math.max(1, Math.min(secCap, Math.round(number(args.duration) ?? 2)));
        const askedFrames = snapFrames(sec * 24);
        const ratio = typeof args['aspect-ratio'] === 'string' ? args['aspect-ratio'] : '16:9';
        /* 两档 = 两个长边（2026-12-01 实测，见 local-video-engines.mjs 的 longSideSize）：
           quality 长边 480 → 16:9 480×288 / 4:3 480×384，写实干净，热态 5–8 分钟；
           speed 长边 320 → 16:9 320×192，快但糊，热态约半分钟。中间尺寸没有意义（长边过 320 就进换页档）。 */
        const tier = args.quality === 'quality' ? 'quality' : 'speed';
        /* 分辨率只有一套旋钮：480p / 720p / 1080p 三档直接定长边，不再和「出片/草稿」两档尺寸并存——
           以前 speed 320 / quality 480 与 480p/720p 是同一个东西的两种说法，选起来重复。 */
        const resLong = VIDEO_LONG_SIDES[String(args.resolution ?? '')] || 480;
        const longSide = resLong;
        /* 时长是真的：选 5 / 10 / 15 秒就按 24 fps 出对应帧数。
           5 秒（124 帧）仍走已实测的单遍 320×192（像素×帧预算内，约 7 分钟，快）。
           10 / 15 秒（243 / 362 帧）超过单遍上限，走官方 MiniMaxH3ContextWindows：每步只采一个 56 帧窗口，
           显存由窗口决定而不是总长，画面保持 480×288 满尺寸，不再缩到 128p 换时长（那低于训练分布必糊）。
           720/1080 档是大显存机器的，维持原预算逻辑。 */
        const askedFrameTotal = Math.min(askedFrames, MAX_FRAMES);
        const windowed = longSide <= 480 && askedFrameTotal > 124;
        const budgetFrames = windowed ? CONTEXT_WINDOW_FRAMES : askedFrameTotal;
        const askedW = number(args.width) ?? 0;
        const askedH = number(args.height) ?? 0;
        /* 长边就是这一档的上限：给了 width/height 也只在档内生效，越档一律按比例重算。
           预算按这张卡的真实显存放大：12 GB 卡与问不到显存都是 1×（本机实测值），大卡才放开 5 秒 480p 不被缩小。 */
        const cardVram = await vramGb();
        const dims = askedW && askedH && Math.max(askedW, askedH) <= longSide && sizeOk(askedW, askedH, longSide)
          ? { width: askedW, height: askedH }
          : sizeForFrames(ratio, budgetFrames, longSide, frameBudget(longSide, cardVram));
        /* 第三层封顶：算力吞吐。大卡上“显存够、但一次跑二十分钟”看着像卡死，所以当这台机器有实测吞吐
           （HHAI_VIDEO_SEC_PER_MP_STEP）时，按帧数往下收到时长护栏以内；没有实测就原样不动——用猜的常数砍预算
           比不砍更糟（见 src/hardware-profile.mjs 的 clampToTimeGuard）。 */
        /* 2026-12-29：baseName / distilledSteps / steps / loraStrength 原来声明在下面（第 724 行起），
           这里先引用了 distilledSteps → 任何走 ComfyUI 的视频生成都会在 clampToTimeGuard 处抛
           ReferenceError: Cannot access 'distilledSteps' before initialization（Tela 分支在 576 行提前 return 才没踩到）。
           声明全部提到 guard 之前。 */
        /* speed/quality 现在是「尺寸 + 步数」两件事：speed = 320×256 / 4 步（草稿，热态约 20–30 s）；
           quality = 480×384 / 8 步（出片，热态约 5 min）。显式 --steps 仍会生效，但被 MAX_VIDEO_STEPS 夹住。
           蒸馏档（Pika Flex 的 lcm + 固定 sigma 串）步数由方案自己定死，speed/quality 对它只影响尺寸。 */
        const baseName = recipeAsked?.base ?? 'sulphur-gguf';
        const distilledSteps = recipeAsked?.steps ?? null;
        const steps = distilledSteps ?? videoStepsFor(tier, args.steps);
        const loraStrength = number(args['lora-strength']) ?? 1;
        const guard = clampToTimeGuard({
          width: dims.width, height: dims.height, frames: askedFrameTotal,
          steps,
          secPerMpStep: measuredSecPerMpStep(), minFrames: MIN_FRAMES,
        });
        if (guard.trimmed) {
          ctx.say(`按实测吞吐把帧数从 ${askedFrameTotal} 收到 ${guard.frames}（预计 ${guard.sec} s，超过 ${DEFAULT_TIME_GUARD_SEC / 60} 分钟护栏）。`);
        }
        const frames = guard.frames;
        const realSec = Math.round((frames / 24) * 10) / 10;
        /* 首帧：先认显式的 --first-frame；没有时退一步，把 --input-reference 的第一张当首帧。
           老画布（spec 未声明 frames 时）走的是「参考图」路径，本机 FL2VA 只有首帧能力，接住它比丢掉它有用得多。 */
        const refGiven = Array.isArray(args['input-reference'])
          ? args['input-reference'].find((one) => typeof one === 'string' && one)
          : '';
        const firstRaw = (typeof args['first-frame'] === 'string' && args['first-frame']) || refGiven || '';
        const firstFromRef = Boolean(firstRaw) && !(typeof args['first-frame'] === 'string' && args['first-frame']);
        const lastRaw = typeof args['last-frame'] === 'string' ? args['last-frame'] : '';
        const absOf = (/** @type {string} */ s) => s ? (isAbsolute(s) ? s : join(ctx.root, s)) : '';
        const squeezed = !windowed && dims.width < longSide ? `，为放下 ${frames} 帧画面缩到 ${dims.width}×${dims.height}` : '';
        const windowNote = windowed ? `，按 ${CONTEXT_WINDOW_FRAMES} 帧窗口分段采样（耗时较长）` : '';
        const how = distilledSteps
          ? `${recipeAsked?.short ?? '加速'}·${steps} 步·强度 ${loraStrength.toFixed(1)}`
          : `${steps} 步`;
        const resLabel = `${String(args.resolution ?? '480p')}·`;
        const fromPicture = firstRaw ? (firstFromRef ? '，以连线的那张图为首帧' : '，以首帧图开头') : '，纯文生';
        ctx.say(`用本机的 ${model.name} 生成视频（${resLabel}${dims.width}×${dims.height}，${frames} 帧，${how}${fromPicture}${squeezed}${windowNote}）…`);
        const made = await generateVideo({
          prompt, width: dims.width, height: dims.height, frames, steps, tier,
          base: baseName, accel: recipeAsked?.accel ?? '', loraStrength, maxSide: longSide,
          contextWindow: windowed ? CONTEXT_WINDOW_FRAMES : 0, contextOverlap: CONTEXT_WINDOW_OVERLAP,
          timeoutMs: windowed ? 10_800_000 : undefined,
          seed: number(args.seed) ?? -1, turbo: args.turbo === true,
          firstFrame: absOf(firstRaw), lastFrame: absOf(lastRaw),
          signal: ctx.signal, taskId: typeof args.taskId === 'string' ? args.taskId : '',
        });
        const file = { path, bytes: new Uint8Array(made.bytes) };
        return {
          files: [file],
          index: [{ src: path, kind: 'video', dur: realSec, hasAudio: true, from: {
            mode: 'generate', prompt, provider: 'local', model: model.id, seed: made.seed, sec: realSec, quality: tier,
            ...(firstRaw ? { firstFrame: firstRaw } : {}), ...(lastRaw ? { lastFrame: lastRaw } : {}),
          } }],
          receipt: { provider: 'local', model: model.id, src: path, dur: realSec, hasAudio: true, seed: made.seed,
            size: made.size, frames: made.length, promptId: made.promptId, quality: tier, steps },
        };
      }
      if (verb === 'music' && model.id === ACE_MUSIC_ID) {
        /* ACE Music V1 Flash is a service of its own (ace-music.mjs): the sidecar starts it, waits for readiness, polls
           its session events, and hands back one flac. The flac is turned into the wav the rest of Studio plays, and
           lands in the project exactly as the audio.cpp music does (`landing` + `wavSeconds`). Three routes share this
           branch (§3.4): a song id with keep-seconds continues that song (`retakeSong`), a song id without covers it
           in a new style (`coverSong` — the song structure follows the source's score, so bpm and friends are not
           given again), and neither makes a new song (`generate`) — all of them land the same wav, and all of them
           write the landed name back into the sidecar's record, or the song could never be found again by the name
           the person plays. */
        const sourceSong = String(args['source-song'] ?? '').trim();
        const keepSeconds = number(args['keep-seconds']);
        const retake = Boolean(sourceSong) && keepSeconds !== null;
        const prompt = retake ? String(args.prompt ?? '') : needed(args, 'prompt');
        const sec = number(args.sec);
        const path = landing('audio/music', args.out, 'wav');
        const flac = join(tmp, 'ace-music.flac');
        const wav = join(tmp, 'ace-music.wav');
        const taskId = typeof args.taskId === 'string' ? args.taskId : '';
        const seed = number(args.seed) ?? undefined;
        /* 计划级参数与「留乐谱」：只有 generate 这条路带（retake 接原文续写，cover 跟着源歌的乐谱走）；
           args 都是 checkArgs 校验过的字符串，这里翻回侧车要的类型 */
        const plan = {
          bpm: number(args.bpm) ?? undefined,
          keyscale: typeof args.keyscale === 'string' && args.keyscale.trim() ? args.keyscale.trim() : undefined,
          timesignature: number(args.timesignature) ?? undefined,
          abc: args['leave-score'] === true || args['leave-score'] === 'true',
        };
        ctx.say(`Generating music on this computer with ${model.name}…`);
        beginTask(taskId, 'prepare');
        reportTask(taskId, 'prepare', 0, '正在启动 ACE Music 服务');
        let made;
        try {
          const onProgress = (/** @type {number} */ ratio, /** @type {string | undefined} */ note) => {
            /* note 是侧车说的「已生成 3.5 / 10 s」，进度条与文案都用它原话，不另编 */
            reportTask(taskId, 'run', ratio * 100, note ? `正在生成 ${note}` : `正在生成（${model.name}）`);
            if (note) ctx.say(`${model.name}: ${note}`);
          };
          made = retake
            ? await retakeSong(sourceSong, { seconds: keepSeconds, seed, out: flac, onProgress, signal: ctx.signal })
            : sourceSong
              ? await coverSong({
                  sourceId: sourceSong, caption: prompt,
                  lyrics: args.lyrics, duration: sec === null ? undefined : sec, seed,
                  out: flac, onProgress, signal: ctx.signal,
                })
              : await generateAceMusic(prompt, {
                  lyrics: args.lyrics,
                  duration: sec === null ? undefined : sec,
                  /* 硬上限与目标是两件事：ACE 收 max_duration，audio.cpp 那条路没有这个 flag（上面 asked 也不会给它） */
                  maxDuration: number(args['max-duration']) ?? undefined,
                  seed,
                  ...plan,
                  out: flac,
                }, onProgress, ctx.signal);
        } finally {
          endTask(taskId);
        }
        await ffmpeg(['-i', made.path, '-vn', '-acodec', 'pcm_s16le', wav], { what: 'writing the music' }).done;
        const bytes = await readFile(wav);
        /* what it plays is what the file says; a wav that cannot be measured falls back to the service's own length */
        const dur = wavSeconds(bytes) ?? made.duration ?? (sec === null ? null : round(sec));
        /* 反查靠落地文件名（ace-music.mjs `songIdForPath` 的 landed 优先）：不回写，这首歌按名字就永远查不到编号。
           三条路一样回写（generate / retake / cover 各有自己的编号）；回写失败不碍事，歌还在项目里。 */
        if (made.id) landSong(made.id, path);
        return {
          files: [{ path, bytes }],
          index: [{ src: path, kind: 'audio', ...(dur === null ? {} : { dur }), from: { mode: 'generate', prompt, provider: 'local', model: model.id, ...(made.id ? { aceSongId: made.id } : {}) } }],
          /* 留住 ACE 的 song id：下一步的 retake / cover（风格延长、复刻）要拿它建 session。侧车也落了一份可查记录。 */
          receipt: { provider: 'local', model: model.id, src: path, dur, prompt, bytes: bytes.length,
            ...(made.id ? { aceSongId: made.id } : {}) },
        };
      }
      if (verb === 'sfx' || verb === 'music') {
        const prompt = needed(args, 'prompt');
        const sec = number(args.sec);
        const path = landing(verb === 'sfx' ? 'audio/sfx' : 'audio/music', args.out, 'wav');
        const out = join(tmp, `${verb}.wav`);
        ctx.say(`Generating ${verb === 'sfx' ? 'a sound effect' : 'music'} on this computer with ${model.name}…`);
        /* what the engine takes beyond the prompt: the words to sing, a style, a seed, how many steps (src/local-run.mjs) */
        /** @type {{ lyrics?: unknown, style?: unknown, seed?: unknown, steps?: unknown, instrumental?: boolean, family?: string, weights?: string, mode?: string, refs?: { role: string, file: string }[] }} */
        const extra = { lyrics: args.lyrics, style: args.style, seed: args.seed, steps: args.steps,
          instrumental: args.instrumental === true ? true : undefined };
        /* 文件夹模型（v04）：家族与权重路径直接指定 —— 引擎本来就吃绝对权重路径，不再走权重链发现 */
        if (scanPath) {
          extra.family = familyOf(scanPath);
          extra.weights = scanPath;
        }
        /* 复刻/续写/转风格：产品层说的是 mode 与「源音频」，这里把它翻成引擎的 route 与音频角色 ——
           角色是产品概念（这是源、这是要跟的风格），引擎的 flag 名由 src/local-audio.mjs 管。 */
        const mode = String(args.mode ?? '').trim();
        const source = String(args.source ?? '').trim();
        /* 复刻/续写/转风格没有参考音频时，在这里就说清，而不是让引擎开跑之后才失败——
           那样用户收到的会是引擎日志全文（含 CUDA 加载行），而不是一句「去选参考音频」。 */
        if (mode && mode !== 'generate' && !source) {
          throw new Error(`复刻 / 续写 / 转风格需要一段参考音频：先在素材库选一段（或上传一个），再点生成。（--mode ${mode} 缺 --source）`);
        }
        if (mode && mode !== 'generate') extra.mode = mode;
        if (source) extra.refs = [{ role: 'source_audio', file: join(ctx.root, source) }];
        const more = Object.values(extra).some((v) => v !== undefined) ? [JSON.stringify(extra)] : [];
        /* 这一跑的名字：进度条（transcribe-progress 同款）与「机器现在忙不忙」（/api/local-models/busy）靠它认 */
        const taskId = typeof args.taskId === 'string' ? args.taskId : '';
        beginTask(taskId, 'prepare');
        /* 阶段文案按真实状态写，不按秒数猜：权重已经热着就直接说「正在生成」，冷着才说「正在加载模型」 */
        reportTask(taskId, 'prepare', 0, '正在腾出显卡（别的引擎先让开）');
        if (!isLoaded(readPrefs().loadedModels, loadedKey(verb, model.id))) reportTask(taskId, 'load', 0, `正在加载 ${model.name} 的权重`);
        /* 本地 GGUF 音乐/音效（常驻 audiocpp_server 或回退 audiocpp_cli）以前不占租约，会和热着的 ComfyUI / ACE-Music
           抢 12 GB 显存（也是偶发 40–99s 的根因）。现在统一作为第四方租客 'audiocpp-local' 拿卡：开工前由租约先卸对方，
           跑完按保温策略留热，任何 ComfyUI/ACE/Tela 来 claim 时都会先把常驻 server 里的权重卸干净再交接。 */
        let audioCardClaimed = false;
        try {
          await claimEngine('audiocpp-local');
          audioCardClaimed = true;
          reportTask(taskId, 'run', 0, `正在生成（${model.name}）`);
          await runLocal([verb, model.id, prompt, sec === null ? '' : String(sec), out, ...more], ctx.signal, (line) => {
            if (!line.startsWith('@@progress ')) return;
            try {
              const at = JSON.parse(line.slice(11));
              if (at && Number.isFinite(Number(at.pct))) reportTask(taskId, 'run', Number(at.pct), `正在生成（${model.name}）`);
            } catch { /* not ours: ignored */ }
          });
          reportTask(taskId, 'write', 100, '正在写入文件');
        } finally {
          endTask(taskId);
          if (audioCardClaimed) await finishJob('audiocpp-local').catch(() => {});
        }
        const bytes = new Uint8Array(await readFile(out));
        /* what it plays is what the file says, not what was asked for */
        const dur = wavSeconds(bytes) ?? (sec === null ? null : round(sec));
        return {
          files: [{ path, bytes }],
          index: [{ src: path, kind: 'audio', ...(dur === null ? {} : { dur }), from: { mode: 'generate', prompt, provider: 'local', model: model.id } }],
          receipt: { provider: 'local', model: model.id, src: path, dur, prompt, bytes: bytes.length },
        };
      }
      if (verb === 'tts') {
        const said = needed(args, 'text');
        const voice = String(args.voice ?? '').trim();
        const path = landing('audio/vo', args.out, 'wav');
        const out = join(tmp, 'speech.wav');
        /* the voice: one of the person's own (the voice library), or a recording in the project */
        const own = voiceSamplePath(voice);
        const sample = own ?? join(ctx.root, voice);
        if (!existsSync(sample)) throw new Error(`这个音色不在本机：${voice} 既不是音色库里的音色，也不是项目里的录音。`);
        ctx.say(`Speaking on this computer with ${model.name}…`);
        const taskId = typeof args.taskId === 'string' ? args.taskId : '';
        /* 配音的进度条：Breeze 是侧车服务，它自己报 /api/progress 的比例与文案（「模型正在加载…」），
           我们就照它说的写；audio.cpp 那条路没有分步，只写阶段（热着的模型直接说「正在合成」）。 */
        beginTask(taskId, 'prepare');
        const breeze = model.id === BREEZE_ID;
        if (breeze) reportTask(taskId, 'load', 0, '正在启动语音引擎（首次加载模型较慢）');
        else if (isLoaded(readPrefs().loadedModels, loadedKey('tts', model.id))) reportTask(taskId, 'run', 0, `正在合成（${model.name}）`);
        else reportTask(taskId, 'load', 0, `正在加载 ${model.name} 的权重`);
        const stopBeat = breeze ? followBreeze(taskId) : null;
        try {
          await runLocal(['tts', model.id, said, out, JSON.stringify({ voice: sample, ...(scanPath ? { family: familyOf(scanPath), weights: scanPath } : {}) })], ctx.signal);
          reportTask(taskId, 'write', 100, '正在写入文件');
        } finally {
          stopBeat?.();
          endTask(taskId);
        }
        const bytes = new Uint8Array(await readFile(out));
        const dur = wavSeconds(bytes);
        return {
          files: [{ path, bytes }],
          index: [{ src: path, kind: 'audio', ...(dur === null ? {} : { dur }), text: said, voice, from: { mode: 'synth', text: said, voice, provider: 'local', model: model.id } }],
          receipt: { provider: 'local', model: model.id, src: path, dur, text: said, voice, bytes: bytes.length },
        };
      }
      if (verb === 'clon') {
        const src = needed(args, 'voice');
        const path = landing('audio/voices', args.out, 'wav');
        const out = join(tmp, 'sample.wav');
        ctx.say(`Making a voice on this computer with ${model.name}…`);
        /* the sample is read as a plain recording: the engine takes a file, and the library keeps one copy of it */
        await ffmpeg(['-i', join(ctx.root, src), '-vn', '-ac', '1', '-ar', '16000', out], { what: 'reading the sample' }).done;
        const sample = await readFile(out);
        const dur = wavSeconds(sample);
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        const made = /** @type {{ path: string, bytes: number, engine: string, model: string }} */ (await runLocal(['clon', model.id, out, join(tmp, 'profile.bin'), JSON.stringify({ text, ...(scanPath ? { family: familyOf(scanPath), weights: scanPath } : {}) })], ctx.signal));
        /* what the engine made of the sample, when it makes one (a service that keeps none has none) */
        const profile = made.path === out ? null : { name: 'profile.bin', bytes: await readFile(made.path) };
        const voice = await saveVoice({
          name: String(args.name ?? '').trim() || path,
          sample,
          seconds: dur ?? 0,
          engine: made.engine,
          model: model.id,
          profile,
        });
        return {
          files: [{ path, bytes: new Uint8Array(sample) }],
          index: [{ src: path, kind: 'audio', ...(dur === null ? {} : { dur }), from: { mode: 'clone', src, provider: 'local', model: model.id } }],
          receipt: { provider: 'local', model: model.id, src: path, dur, voice: voice.id, voiceName: voice.name, engine: made.engine, bytes: sample.length },
        };
      }
      throw new Error(`${NAME} does not do ${verb}.`);
    } finally {
      release();
      await rm(tmp, { recursive: true, force: true });
    }
  },
};
