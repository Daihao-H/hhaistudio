// @ts-check
/**
 * 首次启动工程位置推荐（用户拍板第 5 点）：
 *  - 只在「全新库（还没有任何工程）+ 尚未弹过推荐窗（prefs.projectsFolderPrompted 不为 true）+ C 盘可用不足阈值（默认 100GB）」时弹一次。
 *  - 推荐位置选非 C 的本地卷（优先 SSD、再按可用空间最大者），目录如 `<盘符>:\HHAIStudio-Projects`。
 *  - 老用户（库已有工程 或 手动设置过 projectsFolder 或 已弹过）一律不弹，绝不打断。
 *  - 后期自定义：设置 → 通用 → 存储（StorageGroup）已有完整目录选择与迁移入口。
 */
import { join } from 'node:path';

export const DEFAULT_SYSTEM_FREE_THRESHOLD_GB = 100;

/**
 * @param {{ alreadyPrompted?: boolean, customFolderSet?: boolean, existingCount?: number,
 *   systemDrive?: string, volumes?: Array<{ root: string, freeBytes: number | null, isSsd?: boolean, isLocal?: boolean }>,
 *   thresholdGb?: number }} input
 * @returns {{ shouldPrompt: boolean, currentFreeGb: number | null, recommended: { path: string, root: string, freeGb: number } | null, reason: string }}
 */
export function recommendProjectsStorage(input = {}) {
  const thresholdGb = Number(input.thresholdGb) > 0 ? Number(input.thresholdGb) : DEFAULT_SYSTEM_FREE_THRESHOLD_GB;
  const systemDrive = (input.systemDrive || 'C').replace(':', '').toUpperCase();
  if (input.alreadyPrompted || input.customFolderSet || (input.existingCount ?? 0) > 0) {
    return { shouldPrompt: false, currentFreeGb: null, recommended: null, reason: 'already-configured-or-prompted' };
  }
  const vols = Array.isArray(input.volumes) ? input.volumes : [];
  const sys = vols.find((v) => v.root.replace(':', '').toUpperCase().startsWith(systemDrive));
  const currentFreeGb = sys?.freeBytes != null ? Math.round((Number(sys.freeBytes) / 1024 ** 3) * 10) / 10 : null;
  /* 连 C 盘可用空间都测不出来时不乱弹；C 盘充足时也不弹 */
  if (currentFreeGb == null || currentFreeGb >= thresholdGb) {
    return { shouldPrompt: false, currentFreeGb, recommended: null, reason: 'system-drive-has-space' };
  }
  const candidates = vols
    .filter((v) => v.isLocal !== false && !v.root.replace(':', '').toUpperCase().startsWith(systemDrive))
    .filter((v) => v.freeBytes != null && Number(v.freeBytes) / 1024 ** 3 >= 50);
  candidates.sort((a, b) => {
    const ssd = Number(Boolean(b.isSsd)) - Number(Boolean(a.isSsd));
    return ssd !== 0 ? ssd : Number(b.freeBytes) - Number(a.freeBytes);
  });
  const best = candidates[0];
  if (!best) return { shouldPrompt: true, currentFreeGb, recommended: null, reason: 'no-non-system-volume' };
  const path = join(best.root, 'HHAIStudio-Projects');
  return {
    shouldPrompt: true,
    currentFreeGb,
    recommended: { path, root: best.root, freeGb: Math.round((Number(best.freeBytes) / 1024 ** 3) * 10) / 10 },
    reason: 'system-drive-tight',
  };
}
