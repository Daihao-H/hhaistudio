// @ts-check
/**
 * One place that answers "what can this computer do": the graphics card is asked once (src/hardware-probe.mjs and
 * src/vram.mjs), and every engine reads its tier from here instead of carrying its own `12` or `16`.
 *
 * Three ceilings, the smallest wins (2026-12-29, 大显存卡用不满的整改):
 *  - 显存容量：装不装得下、能不能常驻、能不能同时挂两个引擎；
 *  - 模型自身上限：分辨率、帧数这些是权重训练时定下的，再大的卡也越不过去；
 *  - 算力吞吐：同一档在大卡上跑得越久越像卡死，时长护栏按实测吞吐收，没有实测就不收。
 *
 * Every number here is either measured on this project's own 12 GB card (and then kept as the 12 GB answer) or derived
 * from a documented ceiling. Nothing grows past a ceiling because the card is bigger: a 128 GB card gets the same
 * weights resident and the same time guard, not an 8x picture.
 */
/* 生图那一侧的档位（画面尺寸与步数）由 perf-profile.mjs 定义；这里只把它按显存问出来，不再另写一份 */
import { tierFor } from './perf-profile.mjs';

/** 12 GB 及以下、以及问不到显存的机器走这一档：数值就是本机实测那一套，一个字都不改。 */
export const BASELINE_GB = 12;

/**
 * 档位表。`min` 是「总显存 ≥ 这么多 GiB 才进这一档」，从大到小取第一个命中；`videoScale` 是 480p 像素×帧预算的倍数，
 * 32 GB 起就是 3 —— 再往上不是显存不够，而是模型与时长到顶了（见 `VIDEO_SCALE_CEILING`）。
 * `longSide` 是这台卡**允许**的长边上限，不是默认值：默认仍由 providers/local.mjs 按用户选的档走。
 * `concurrency` 是这台卡能同时挂几个引擎（跨引擎共存，P2-1）。
 * @type {{ min: number, key: string, videoScale: number, longSide: number, concurrency: number }[]}
 */
export const CARD_TIERS = [
  { min: 48, key: 'xl48', videoScale: 3, longSide: 1080, concurrency: 2 },
  { min: 32, key: 'xl32', videoScale: 3, longSide: 1080, concurrency: 2 },
  { min: 24, key: 'xl24', videoScale: 2, longSide: 720, concurrency: 2 },
  { min: 16, key: 'xl16', videoScale: 1.5, longSide: 720, concurrency: 1 },
];

/** 12 GB 与「问不到」共用的一档：本机实测的保守值。 */
export const BASE_TIER = { min: 0, key: 'base12', videoScale: 1, longSide: 480, concurrency: 1 };

/** 480p 预算最多放大到几倍：模型训练区间与时长护栏都在这个数以内到顶（不是显存的限制）。 */
export const VIDEO_SCALE_CEILING = 3;

/** ComfyUI 从多少 GB 起把权重留在显存里（`--highvram`），一档到底：更大的卡不需要第二档。 */
export const COMFY_HIGHVRAM_MIN_GB = 16;

/** ACE Music 在多少 GB 及以下走低显存档。 */
export const ACE_LOW_VRAM_MAX_GB = 12;

/** 视频超分至少要多少 GB（模型权重约 11 GB，低显存卡放大时会把引擎压崩）。 */
export const UPSCALE_MIN_GB = 16;

/** 显存够大时才允许同时挂两个引擎：低于这个数仍是独占。 */
export const SHARE_MIN_GB = 24;

/**
 * 精度档要看架构，不看容量：fp8 要 Ada/Hopper 及以上的张量核心（计算能力 ≥ 8.9），fp4 要 Blackwell（≥ 10.0）。
 * Turing（7.5，RTX 8000）两样都没有，再大的显存也只能 fp16 —— 这正是「大卡不等于快」的那一半原因。
 */
export const FP8_MIN_CC = 8.9;
export const FP4_MIN_CC = 10.0;

/**
 * 默认的时长护栏：一档生成超过这个秒数就不再放大（不是硬取消，是把预算收回来）。
 * 20 分钟取自「用户会以为卡死」的经验值，可由调用方覆盖。
 */
export const DEFAULT_TIME_GUARD_SEC = 20 * 60;

/** @param {unknown} value @returns {number | null} */
function positive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * 这片卡进哪一档。问不到显存（null/NaN/0）走 12 GB 那一档，这是全项目的兜底约定。
 * @param {unknown} vramGb 总显存 GiB；多卡时传**单卡**容量，调用方负责别传合计
 */
export function cardTier(vramGb) {
  const gb = positive(vramGb);
  if (gb == null || gb <= BASELINE_GB) return { ...BASE_TIER };
  return { ...(CARD_TIERS.find((one) => gb >= one.min) ?? BASE_TIER) };
}

/**
 * 精度档：`fp16` 永远可用；`fp8`/`fp4` 只在架构支持时才是“可用档”，否则调用方必须继续用 fp16。
 * @param {unknown} computeCap 计算能力（7.5 / 8.6 / 8.9 / 12.0 …）
 * @returns {{ weights: 'fp16' | 'fp8' | 'fp4', fp8: boolean, fp4: boolean }}
 */
export function precisionFor(computeCap) {
  const cc = Number(computeCap);
  if (!Number.isFinite(cc) || cc <= 0) return { weights: 'fp16', fp8: false, fp4: false };
  if (cc >= FP4_MIN_CC) return { weights: 'fp4', fp8: true, fp4: true };
  if (cc >= FP8_MIN_CC) return { weights: 'fp8', fp8: true, fp4: false };
  return { weights: 'fp16', fp8: false, fp4: false };
}

/**
 * 一档生成会不会长得像卡死。`secPerMpStep` 是这台机器实测的「每百万像素每步多少秒」——**没有实测就不收**：
 * 拿猜的常数去砍预算，比不砍更糟。收的办法是把帧数往下减，直到落在护栏内或减到 `minFrames`。
 * @param {{ width: number, height: number, frames: number, steps: number,
 *   secPerMpStep?: number | null, guardSec?: number, minFrames?: number }} run
 * @returns {{ frames: number, sec: number | null, trimmed: boolean }}
 */
export function clampToTimeGuard(run) {
  const frames0 = Math.max(1, Math.round(Number(run.frames) || 1));
  const rate = positive(run.secPerMpStep);
  if (rate == null) return { frames: frames0, sec: null, trimmed: false };
  const guard = positive(run.guardSec) ?? DEFAULT_TIME_GUARD_SEC;
  const minFrames = Math.max(1, Math.round(Number(run.minFrames) || 1));
  const mp = (Math.max(1, Number(run.width) || 1) * Math.max(1, Number(run.height) || 1)) / 1_000_000;
  const steps = Math.max(1, Math.round(Number(run.steps) || 1));
  /** 时长≈像素×帧×步×每兆像素每步；按帧数线性缩，缩到 minFrames 为止 */
  const sec = (/** @type {number} */ frames) => Math.round(mp * frames * steps * rate * 10) / 10;
  let frames = frames0;
  if (sec(frames) > guard && frames > minFrames) {
    /* 帧数落在 17k+5 的格子上（MiniMax 的合法长度），向下取到护栏以内 */
    const fits = guard / (mp * steps * rate);
    const k = Math.floor((fits - 5) / 17);
    frames = Math.max(minFrames, k > 0 ? 17 * k + 5 : minFrames);
    if (frames > frames0) frames = frames0;
  }
  return { frames, sec: sec(frames), trimmed: frames !== frames0 };
}

/**
 * 这台机器的完整档案。`vramGb` 传单卡容量，`cards` 传探测到的卡数（默认 1）；多卡合计只标 `aggregate`，
 * **不把合计当成一张卡**——本软件还没有跨卡切模型，按合计放开只会每张卡各自 OOM。
 * @param {{ vramGb?: unknown, computeCap?: unknown, cards?: unknown, freeVramGb?: unknown }} [hardware]
 */
export function hardwareProfile(hardware = {}) {
  const tier = cardTier(hardware.vramGb);
  const cards = Math.max(1, Math.round(Number(hardware.cards) || 1));
  const gb = positive(hardware.vramGb);
  const precision = precisionFor(hardware.computeCap);
  const free = positive(hardware.freeVramGb);
  return {
    /* 单卡容量：问不到就是 null，所有档位按 12 GB 那一档走 */
    capacityGb: gb,
    freeGb: free,
    cards,
    /* 多卡：只标出来，档位仍按单卡算 */
    aggregate: cards > 1,
    tier: tier.key,
    precision,
    video: {
      scale: Math.min(VIDEO_SCALE_CEILING, tier.videoScale),
      scaleCeiling: VIDEO_SCALE_CEILING,
      longSide: tier.longSide,
    },
    /* 生图档位沿用 perf-profile 的那一套（≤4/6/8/12/16/24/∞），问不到是它自己的 'unknown' 档 */
    image: { tier: tierFor(gb).key, maxSide: 1024 },
    comfy: { highVram: gb != null && gb >= COMFY_HIGHVRAM_MIN_GB, minGb: COMFY_HIGHVRAM_MIN_GB },
    ace: { lowVram: gb != null && gb <= ACE_LOW_VRAM_MAX_GB, maxGb: ACE_LOW_VRAM_MAX_GB },
    upscale: { minGb: UPSCALE_MIN_GB, ok: gb != null && gb >= UPSCALE_MIN_GB },
    concurrency: gb != null && gb >= SHARE_MIN_GB ? Math.max(1, tier.concurrency) : 1,
    shareMinGb: SHARE_MIN_GB,
    timeGuardSec: DEFAULT_TIME_GUARD_SEC,
    /* 这台机器上「问不到」的东西，界面上要能说出来，而不是假装一切正常 */
    unknown: gb == null ? ['vram'] : [],
  };
}
