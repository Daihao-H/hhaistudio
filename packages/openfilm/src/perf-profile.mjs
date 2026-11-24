// @ts-check
/**
 * What a run should be allowed to ask of this computer: the picture size and steps, how much video memory to keep warm,
 * how many CPU workers, how much RAM may be cached, whether the GPU may encode video, and when to fall back to a small
 * low-memory run.
 *
 * The choice is made from measured capacity — video memory, backend, free system memory, physical cores — never from the
 * name of a graphics card. `auto` and `balanced` scale with what is there; `speed` and `quality` move within the same
 * ceiling, so a small card cannot be told to make a 1024px picture just because the mode says quality.
 *
 * A user's own numbers win. They are not silently corrected: a combination that is likely to run out of memory is
 * returned as asked, with a Chinese warning in `reasons` so the Studio can show it before the run starts. The profile is
 * a value, not a live setting — a task that has started keeps the profile it was given.
 */

/** The modes a profile can be asked for. */
export const MODES = /** @type {const} */ (['auto', 'speed', 'balanced', 'quality', 'custom']);
/** How much system memory is left for everything else, in MiB. */
export const RAM_RESERVE_MB = 8192;
/** The most a profile will cache, in MiB. */
export const RAM_CACHE_MAX_MB = 16384;

/** @typedef {'auto' | 'speed' | 'balanced' | 'quality' | 'custom'} Mode */
/** @typedef {'low' | 'balanced' | 'high' | 'off'} VramMode */
/** @typedef {{ key: string, text: string }} Reason */

/**
 * The requested shape of each named mode, before hardware has its say. `custom` has none: it is entirely the user's
 * numbers. `auto` is a request to scale with hardware, not a fixed size.
 * @type {Record<'speed' | 'balanced' | 'quality', { width: number, height: number, steps: number, cfg: number }>}
 */
const PRESETS = {
  speed: { width: 640, height: 640, steps: 20, cfg: 5 },
  balanced: { width: 768, height: 768, steps: 28, cfg: 5 },
  quality: { width: 1024, height: 1024, steps: 32, cfg: 5.5 },
};

/**
 * The ceiling each amount of video memory puts on a run. `cap` is the largest width quality may use, `auto` what auto
 * picks, and `steps` the auto/balanced step count. The ranges are deliberately wider than the card's name: 12 GB is not
 * a special case, it simply falls inside `xl`.
 * @type {{ key: string, below: number, cap: number, auto: number, steps: number }[]}
 */
const TIERS = [
  { key: 'tiny', below: 4, cap: 512, auto: 512, steps: 20 },
  { key: 'small', below: 6, cap: 640, auto: 640, steps: 22 },
  { key: 'medium', below: 8, cap: 768, auto: 768, steps: 24 },
  { key: 'large', below: 12, cap: 768, auto: 768, steps: 24 },
  { key: 'xl', below: 16, cap: 896, auto: 768, steps: 28 },
  { key: 'xxl', below: 24, cap: 1024, auto: 896, steps: 28 },
  { key: 'max', below: Infinity, cap: 1024, auto: 1024, steps: 32 },
];

/** The tier a given video-memory size belongs to; unknown memory is its own, most conservative tier. */
const UNKNOWN_TIER = { key: 'unknown', cap: 512, auto: 512, steps: 20 };

/** @param {unknown} value @returns {number | null} */
function positive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** @param {number} value */
function round(value) {
  return Math.round(value * 100) / 100;
}

/**
 * The tier for a video-memory size in GiB. Sizes are bucketed by how much a run may use, so the names of cards never
 * enter the decision and a machine whose memory cannot be read lands in `unknown`.
 * @param {unknown} vramGb
 * @returns {{ key: string, cap: number, auto: number, steps: number }}
 */
export function tierFor(vramGb) {
  const gb = positive(vramGb);
  if (gb == null) return { ...UNKNOWN_TIER };
  const tier = TIERS.find((one) => gb < one.below) ?? TIERS[TIERS.length - 1];
  return { key: tier.key, cap: tier.cap, auto: tier.auto, steps: tier.steps };
}

/**
 * The template a mode starts from: what a user asked for, before the hardware ceiling is applied. `custom` has no
 * template of its own — it is whatever the user passes — and a mode that is not named falls back to `auto`.
 * @param {unknown} mode
 * @returns {{ mode: string, image: { width: number, height: number, steps: number, cfg: number }, vramMode: null, cpuWorkers: null, ramCacheMb: null, hardwareVideo: null, lowMemory: null } | null}
 */
export function modePreset(mode) {
  const key = MODES.includes(/** @type {Mode} */ (mode)) ? String(mode) : 'auto';
  if (key === 'custom') return null;
  const preset = PRESETS[/** @type {'speed' | 'balanced' | 'quality'} */ (key === 'auto' ? 'balanced' : key)];
  return {
    mode: key,
    image: { ...preset },
    vramMode: null,
    cpuWorkers: null,
    ramCacheMb: null,
    hardwareVideo: null,
    lowMemory: null,
  };
}

/**
 * How many workers a CPU should be given: every physical core but two, never fewer than one. Unknown cores stay at one,
 * because a guess that is too high is worse than a run that is slower.
 * @param {number | null} physical @param {number | null} logical
 */
export function cpuWorkersFor(physical, logical) {
  if (physical == null || physical < 1) return 1;
  const ceiling = Math.max(1, Math.round(logical != null && logical > 0 ? Math.min(physical, logical) : physical));
  return Math.max(1, Math.min(ceiling, Math.round(physical) - 2));
}

/**
 * How much RAM may be cached: at most half of what is free, never so much that less than 8 GB is left for the system and
 * the rest of the Studio, and never more than 16 GB. A machine with less than 8 GB free caches nothing.
 * @param {number | null} freeMb
 */
export function ramCacheFor(freeMb) {
  const free = positive(freeMb);
  if (free == null) return 0;
  return Math.max(0, Math.floor(Math.min(free * 0.5, free - RAM_RESERVE_MB, RAM_CACHE_MAX_MB)));
}

/**
 * The video-memory policy a size gets: below 6 GB keep little hot and let go quickly, 16 GB and up may keep more.
 * @param {number | null} vramGb @returns {VramMode}
 */
function vramModeFor(vramGb) {
  const gb = positive(vramGb);
  if (gb == null || gb < 6) return 'low';
  if (gb < 16) return 'balanced';
  return 'high';
}

/** The number of hot models and the idle time each policy allows. @param {VramMode} mode */
function hotPolicyFor(mode) {
  if (mode === 'off') return { hotKeep: 1, idleReleaseMs: 30_000 };
  if (mode === 'low') return { hotKeep: 1, idleReleaseMs: 120_000 };
  if (mode === 'high') return { hotKeep: 3, idleReleaseMs: 600_000 };
  return { hotKeep: 2, idleReleaseMs: 300_000 };
}

/** @param {number} value @param {number} min @param {number} max */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * The picture a mode asks for on a tier: auto and balanced follow the tier, speed stays small, quality goes to the cap
 * with a few more steps. Never above what the tier's video memory can hold.
 * @param {string} mode @param {{ key: string, cap: number, auto: number, steps: number }} tier
 */
function targetFor(mode, tier) {
  if (mode === 'speed') {
    return { width: Math.min(PRESETS.speed.width, tier.cap), steps: Math.min(PRESETS.speed.steps, tier.steps), cfg: PRESETS.speed.cfg };
  }
  if (mode === 'quality') {
    const steps = tier.key === 'unknown' ? tier.steps : clamp(tier.steps + 6, 24, 36);
    return { width: tier.cap, steps, cfg: PRESETS.quality.cfg };
  }
  if (mode === 'balanced') {
    return { width: Math.min(PRESETS.balanced.width, tier.cap), steps: Math.min(PRESETS.balanced.steps, tier.steps), cfg: PRESETS.balanced.cfg };
  }
  return { width: tier.auto, steps: tier.steps, cfg: PRESETS.balanced.cfg };
}

/** How far each quality choice moves the profile's step count. */
const QUALITY_STEPS = { low: -8, medium: 0, high: 8, xhigh: 16, max: 24 };

/**
 * What one picture run should ask the engine for: the ratio the person picked shapes the frame, the profile for this
 * computer sets the longest edge and the base step count, and the quality choice moves the steps around that base
 * instead of around a fixed number that was tuned on one card. Explicit pixels or steps win, as everywhere else.
 * @param {{ ratio?: unknown, quality?: unknown, width?: unknown, height?: unknown, steps?: unknown, cfg?: unknown }} asked
 * @param {{ image?: { width?: number, steps?: number, cfg?: number } } | null} [profile]
 * @returns {{ width: number, height: number, steps: number, cfg: number, quality: string }}
 */
export function imageRequest(asked = {}, profile = null) {
  const base = Math.max(64, Math.min(1024, Math.round(positive(profile?.image?.width) ?? 1024)));
  const [rw, rh] = String(asked.ratio ?? '1:1').split(':').map(Number);
  const fit = rw > 0 && rh > 0 ? Math.sqrt((base * base) / (rw * rh)) : base;
  const step64 = (/** @type {number} */ one) => Math.max(64, Math.min(1024, Math.round(one / 64) * 64));
  const width = Math.round(positive(asked.width) ?? step64(rw > 0 ? rw * fit : base));
  const height = Math.round(positive(asked.height) ?? step64(rh > 0 ? rh * fit : base));
  const quality = String(asked.quality ?? '');
  const baseSteps = Math.round(positive(profile?.image?.steps) ?? 30);
  const offset = QUALITY_STEPS[/** @type {keyof typeof QUALITY_STEPS} */ (quality)] ?? 0;
  const steps = Math.round(positive(asked.steps) ?? clamp(baseSteps + offset, 8, 60));
  return { width, height, steps, cfg: round(positive(asked.cfg) ?? positive(profile?.image?.cfg) ?? 3), quality };
}

/** Whether a value was actually supplied, rather than inherited. @param {unknown} value */
function given(value) {
  return value !== undefined && value !== null;
}

/**
 * The run parameters for this hardware and this user.
 *
 * `hardware` is what `probeHardware()` returns (src/hardware-probe.mjs); `prefs` is `{ mode, manual, image }`, where
 * `manual` may carry `width`, `height`, `steps`, `cfg`, `hotKeep`, `idleReleaseMs`, `vramMode`, `cpuWorkers`,
 * `ramCacheMb`, `hardwareVideo`, `lowMemory` and `lowVram`. Whatever the user names wins; a dangerous combination is
 * returned as asked and flagged in `reasons` with a `warn.` key.
 *
 * @param {unknown} hardware
 * @param {{ mode?: unknown, manual?: Record<string, unknown>, image?: Record<string, unknown> } | null} [prefs]
 * @returns {{
 *   mode: string,
 *   image: { width: number, height: number, steps: number, cfg: number, hotKeep: number, idleReleaseMs: number },
 *   vramMode: VramMode,
 *   cpuWorkers: number,
 *   ramCacheMb: number,
 *   hardwareVideo: boolean,
 *   lowMemory: boolean,
 *   reasons: Reason[],
 * }}
 */
export function recommendProfile(hardware, prefs = {}) {
  /** @type {Record<string, any>} */
  const hw = hardware && typeof hardware === 'object' ? /** @type {Record<string, any>} */ (hardware) : {};
  const requested = String(prefs?.mode ?? 'auto');
  const mode = MODES.includes(/** @type {Mode} */ (requested)) ? requested : 'auto';
  /** @type {Record<string, unknown>} */
  const manual = { ...(prefs?.manual ?? {}), ...(prefs?.image ?? {}) };
  const manualWidth = positive(manual.width);
  const manualHeight = positive(manual.height);
  const manualSteps = positive(manual.steps);
  const manualCfg = positive(manual.cfg);
  const usesManual = given(manual.width) || given(manual.height) || given(manual.steps) || given(manual.cfg);
  const effectiveMode = mode === 'custom' && !usesManual ? 'auto' : mode;
  /** @type {Reason[]} */
  const reasons = [];

  const gpu = hw.gpu && typeof hw.gpu === 'object' ? hw.gpu : null;
  const backend = typeof hw.backend === 'string' ? hw.backend : 'unknown';
  const capacityGb = positive(gpu?.totalVramGb) ?? positive(gpu?.freeVramGb);
  const freeVramGb = positive(gpu?.freeVramGb);
  const tier = tierFor(capacityGb);
  const physical = positive(hw.cpu?.physicalCores);
  const logical = positive(hw.cpu?.logicalCores);
  const freeRamMb = positive(hw.ram?.freeMb);
  const unknown = Array.isArray(hw.unknown) ? hw.unknown.map(String) : [];

  const target = targetFor(effectiveMode === 'custom' ? 'auto' : effectiveMode, tier);
  const width = manualWidth ?? manualHeight ?? target.width;
  const height = manualHeight ?? manualWidth ?? target.width;
  const steps = manualSteps ?? target.steps;
  const cfg = manualCfg ?? target.cfg;

  let vramMode = /** @type {VramMode} */ (vramModeFor(capacityGb));
  if (manual.lowVram === false) vramMode = 'off';
  if (typeof manual.vramMode === 'string' && ['low', 'balanced', 'high', 'off'].includes(manual.vramMode)) {
    vramMode = /** @type {VramMode} */ (manual.vramMode);
  }
  const hot = hotPolicyFor(vramMode);
  const hotKeep = Math.max(1, Math.round(positive(manual.hotKeep) ?? hot.hotKeep));
  const idleReleaseMs = Math.max(1_000, Math.round(positive(manual.idleReleaseMs) ?? hot.idleReleaseMs));

  const derivedWorkers = cpuWorkersFor(physical, logical);
  const cpuWorkers = Math.max(1, Math.round(positive(manual.cpuWorkers) ?? derivedWorkers));
  const derivedCache = ramCacheFor(freeRamMb);
  const ramCacheMb = Math.max(0, Math.round(positive(manual.ramCacheMb) ?? derivedCache));

  const accelerated = ['cuda', 'rocm', 'metal', 'directml'].includes(backend);
  const derivedLowMemory =
    tier.key === 'unknown' ||
    backend === 'cpu' ||
    backend === 'unknown' ||
    (capacityGb != null && capacityGb < 6) ||
    (freeRamMb != null && freeRamMb < RAM_RESERVE_MB) ||
    derivedCache === 0 ||
    (freeVramGb != null && freeVramGb < 4);
  const lowMemory = typeof manual.lowMemory === 'boolean' ? manual.lowMemory : derivedLowMemory;
  const hardwareVideo = typeof manual.hardwareVideo === 'boolean'
    ? manual.hardwareVideo
    : accelerated && !lowMemory && (capacityGb == null || capacityGb >= 6);

  /* what was chosen, in words the Studio can show as they are */
  if (mode === 'custom' && !usesManual) {
    reasons.push({ key: 'mode.custom-empty', text: '自定义档没有给出画面参数，已按自动档的保守值运行。' });
  } else if (effectiveMode === 'auto') {
    reasons.push({
      key: 'mode.auto',
      text: capacityGb == null
        ? '自动档：没有读到可用显存，采用最保守的画面与步数。'
        : `自动档：按显存约 ${round(capacityGb)}GB、后端 ${backend} 选择画面 ${width}×${height}、${steps} 步。`,
    });
  } else {
    reasons.push({
      key: 'mode.preset',
      text: `已选 ${effectiveMode} 档：画面 ${width}×${height}、${steps} 步，并以显存上限 ${tier.cap}px 为界。`,
    });
  }
  reasons.push({
    key: 'vram',
    text: `显存策略 ${vramMode}：热模型最多 ${hotKeep} 个，空闲 ${Math.round(idleReleaseMs / 1000)} 秒后释放。`,
  });
  reasons.push({
    key: 'ram',
    text: ramCacheMb > 0
      ? `内存缓存 ${ramCacheMb}MB：不超过空闲内存的 50%，并为系统保留至少 ${RAM_RESERVE_MB}MB。`
      : '内存缓存为 0：空闲内存不足，先保证系统与其他任务。',
  });
  reasons.push({
    key: 'cpu',
    text: physical == null
      ? `CPU 核心数未识别，工作线程保守设为 ${cpuWorkers} 个。`
      : `CPU 工作线程 ${cpuWorkers} 个：${Math.round(physical)} 个物理核预留 2 个。`,
  });
  if (lowMemory) {
    reasons.push({ key: 'low-memory', text: '显存或内存余量偏少，已启用低内存模式，优先保证任务能完成。' });
  }
  if (unknown.length) {
    reasons.push({ key: 'unknown', text: `未能识别：${unknown.join('、')}，相关决定采用保守默认。` });
  }
  if (usesManual) {
    reasons.push({ key: 'manual', text: '已优先采用你手动设置的画面参数。' });
  }

  /* a user's numbers are kept, but a combination likely to fail is said out loud */
  if (width >= 1024 && height >= 1024 && steps >= 50 && vramMode === 'off') {
    reasons.push({ key: 'warn.risky', text: '1024×1024、50 步以上且关闭低显存模式，很可能耗尽显存并中断任务。' });
  }
  if (capacityGb != null && capacityGb < 8 && width >= 1024) {
    reasons.push({ key: 'warn.vram', text: `显存约 ${round(capacityGb)}GB，1024px 宽度的开销可能放不下，建议降低分辨率。` });
  }
  if (freeRamMb != null && ramCacheMb > freeRamMb * 0.5) {
    reasons.push({ key: 'warn.ram', text: `内存缓存 ${ramCacheMb}MB 超过空闲内存的一半，系统可能开始换页。` });
  }
  if (physical != null && cpuWorkers > physical) {
    reasons.push({ key: 'warn.cpu', text: `CPU 工作线程 ${cpuWorkers} 个超过 ${Math.round(physical)} 个物理核，画面生成可能更慢。` });
  }
  if (steps > 60) {
    reasons.push({ key: 'warn.steps', text: `${steps} 步明显多于常用范围，单张画面耗时会长很多。` });
  }

  return {
    mode: effectiveMode,
    image: { width: Math.round(width), height: Math.round(height), steps: Math.round(steps), cfg: round(cfg), hotKeep, idleReleaseMs },
    vramMode,
    cpuWorkers,
    ramCacheMb,
    hardwareVideo,
    lowMemory,
    reasons,
  };
}
