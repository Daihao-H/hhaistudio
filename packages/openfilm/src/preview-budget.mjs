// @ts-check
/**
 * 预览的性能预算：这台电脑的配置（`src/perf-profile.mjs` 合出的 profile）如果已经判定要省着用，预览就自动走轻量路径，
 * 而不是等到播放卡住才让用户自己去翻设置。
 *
 * 触发条件只用手上已有的判断，不新造数字：`profile.lowMemory === true`，或 `profile.vramMode` 为 `low`/`off`。
 * 降级只动两样预览参数——代理高度 540p、预览分辨率 1/2；**效果一个都不跳过**，导出也始终读原素材、按全分辨率绘制
 * （代理与预览分辨率只被预览读，见 `studio/server/pages.mjs` 与 `studio/ui/src/editor/Preview.tsx`）。
 *
 * 自动降级只在用户没有手动覆盖时生效：`prefs.previewAutoDegrade === false`（在设置里恢复原参数、或手动改过代理高度）
 * 之后，预算再紧也保留用户的原参数，并把这件事作为原因说清楚。这个模块是纯函数，硬件探测与 prefs 读取都在调用方。
 */

/** 降级时的代理高度（短边像素）：与设置页的最小档一致。 */
export const DEGRADE_PROXIES_HEIGHT = 540;
/** 降级时的预览分辨率：Existing preview levels 的 1/2（`studio/ui/src/lib/preview-prefs.ts`）。 */
export const DEGRADE_PREVIEW_RESOLUTION = 0.5;

/** @param {unknown} value @returns {number | null} */
function numberOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * 这份 profile 是否已经判定要省着用：低内存模式，或显存策略处于 low/off。没有 profile 时不降级（无从判断）。
 * @param {{ lowMemory?: unknown, vramMode?: unknown } | null | undefined} profile
 */
export function overBudgetOf(profile) {
  if (!profile) return false;
  return profile.lowMemory === true || profile.vramMode === 'low' || profile.vramMode === 'off';
}

/** 触发原因，写成给人看的一小段。 @param {{ lowMemory?: unknown, vramMode?: unknown } | null | undefined} profile */
function triggerText(profile) {
  /** @type {string[]} */
  const parts = [];
  if (profile?.lowMemory === true) parts.push('低内存模式');
  if (profile?.vramMode === 'low' || profile?.vramMode === 'off') parts.push(`显存策略 ${String(profile.vramMode)}`);
  return parts.join('、');
}

/**
 * 预览的降级决定：是否超预算、是否仍允许自动降级、是否真的降级、为什么，以及要用的参数（不降级时为 null）。
 * `prefs.previewAutoDegrade` 缺省视为 true；显式 false 表示用户已手动恢复原参数。
 * @param {{ lowMemory?: unknown, vramMode?: unknown } | null | undefined} profile
 * @param {{ previewAutoDegrade?: unknown } | null | undefined} [prefs]
 * @returns {{ overBudget: boolean, auto: boolean, degraded: boolean, reasons: { key: string, text: string }[], plan: { proxiesHeight: number, previewResolution: number } | null }}
 */
export function previewPlanOf(profile, prefs = {}) {
  const overBudget = overBudgetOf(profile);
  const auto = prefs?.previewAutoDegrade !== false;
  const degraded = overBudget && auto;
  /** @type {{ key: string, text: string }[]} */
  const reasons = [];
  if (overBudget && auto) {
    reasons.push({
      key: 'preview.auto-degrade',
      text: `性能预算偏紧（${triggerText(profile)}）：预览自动降到 540p 代理与 1/2 分辨率，效果全部保留；导出仍读原素材、按全分辨率绘制。可在设置里恢复原预览参数。`,
    });
  } else if (overBudget && !auto) {
    reasons.push({
      key: 'preview.user-restored',
      text: `性能预算偏紧（${triggerText(profile)}），但已按你的选择保留原预览参数。`,
    });
  }
  return {
    overBudget,
    auto,
    degraded,
    reasons,
    plan: degraded ? { proxiesHeight: DEGRADE_PROXIES_HEIGHT, previewResolution: DEGRADE_PREVIEW_RESOLUTION } : null,
  };
}

/**
 * 设置页与引擎共用的预览预算报告：硬件上的总显存/总内存照实记录（只作证据，不参与判断），其余由 `previewPlanOf` 决定。
 * @param {{ gpu?: { totalVramGb?: unknown } | null, ram?: { totalMb?: unknown } | null } | null | undefined} hardware
 * @param {{ lowMemory?: unknown, vramMode?: unknown } | null | undefined} profile
 * @param {{ previewAutoDegrade?: unknown } | null | undefined} [prefs]
 */
export function previewBudgetOf(hardware, profile, prefs = {}) {
  return {
    budget: {
      vramGb: numberOrNull(hardware?.gpu?.totalVramGb),
      ramMb: numberOrNull(hardware?.ram?.totalMb),
    },
    ...previewPlanOf(profile, prefs),
  };
}

/**
 * 预览实际要用的代理高度：降级时用降级高度，否则用设置里的高度。
 * 同步纯函数，供 `studio/server/pages.mjs` 的同步 swap 使用（服务端把最近一次决定交给它）。
 * @param {{ height?: unknown } | null | undefined} proxies
 * @param {{ plan?: { proxiesHeight?: unknown } | null } | null | undefined} preview
 */
export function proxyHeightFor(proxies, preview) {
  const planned = Number(preview?.plan?.proxiesHeight);
  if (Number.isFinite(planned) && planned > 0) return planned;
  const chosen = Number(proxies?.height);
  return Number.isFinite(chosen) && chosen > 0 ? chosen : 720;
}
