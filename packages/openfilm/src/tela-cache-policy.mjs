// @ts-check
/**
 * Tela SSD 热缓存与磁盘水位护栏（用户拍板）：
 *  - Tela SSD 热缓存默认上限 24 GB。
 *  - 缓存落点若在系统盘 C: 且 C 盘可用空间 < 60 GB，绝不往 C 盘写该缓存（宁可回库原盘流式读）。
 *  - 通用磁盘水位：所在盘可用 < 20 GB 时暂停一切「预热/热权重拷贝」等后台写盘行为，防止把新电脑 C 盘塞爆。
 */

export const TELA_CACHE_DEFAULT_GB = 24;
export const SYSTEM_DRIVE_MIN_FREE_GB_FOR_TELA_CACHE = 60;
export const CACHE_WRITE_PAUSE_FREE_GB = 20;

/** 从 Windows 路径取盘符大写（非盘路径返回 null）。 @param {string} p */
export function driveLetterOf(p) {
  const m = /^([a-zA-Z]):[\\/]/.exec(String(p ?? ''));
  return m ? m[1].toUpperCase() : null;
}

/**
 * @param {{ requestedDir?: string | null, systemDrive?: string, cacheDriveFreeGb?: number | null, systemDriveFreeGb?: number | null,
 *   requestedGb?: number | null }} input
 */
export function planTelaSsdCache(input = {}) {
  const maxGb = Number.isFinite(input.requestedGb) && Number(input.requestedGb) > 0
    ? Math.min(TELA_CACHE_DEFAULT_GB, Number(input.requestedGb))
    : TELA_CACHE_DEFAULT_GB;
  const dir = input.requestedDir || '';
  const dirDrive = dir ? driveLetterOf(dir) : null;
  const systemDrive = (input.systemDrive || 'C').replace(':', '').toUpperCase();

  if (dirDrive && dirDrive === systemDrive && (input.systemDriveFreeGb == null || input.systemDriveFreeGb < SYSTEM_DRIVE_MIN_FREE_GB_FOR_TELA_CACHE)) {
    return {
      enabled: false,
      maxGb,
      dir: null,
      reason: `系统盘 ${systemDrive}: 剩余空间不足 ${SYSTEM_DRIVE_MIN_FREE_GB_FOR_TELA_CACHE} GB，Tela SSD 热缓存不写系统盘（改放数据盘或直接从权重库读取）。`,
    };
  }
  if (input.cacheDriveFreeGb != null && input.cacheDriveFreeGb < CACHE_WRITE_PAUSE_FREE_GB) {
    return { enabled: false, maxGb, dir: null, reason: `缓存所在盘可用空间不足 ${CACHE_WRITE_PAUSE_FREE_GB} GB，暂停 SSD 热缓存写入。` };
  }
  return { enabled: true, maxGb, dir: dir || null, reason: '' };
}

/**
 * 磁盘水位通用判断：可用空间低于阈值（默认 20GB）时暂停预热/热缓存写入，返回非阻塞提示文案。
 * @param {{ freeBytes?: number | null, path?: string, thresholdGb?: number }} p
 */
export function diskWaterline(p) {
  const thresholdGb = Number(p?.thresholdGb) > 0 ? Number(p.thresholdGb) : CACHE_WRITE_PAUSE_FREE_GB;
  if (p?.freeBytes == null || !Number.isFinite(Number(p.freeBytes))) return { pauseWrites: false, freeGb: null, message: '' };
  const freeGb = Number(p.freeBytes) / (1024 ** 3);
  const pauseWrites = freeGb < thresholdGb;
  return {
    pauseWrites,
    freeGb: Math.round(freeGb * 10) / 10,
    message: pauseWrites ? `磁盘${p.path ? `（${p.path}）` : ''}剩余空间只有 ${freeGb.toFixed(1)} GB，已暂停后台权重预热与缓存写入，请先清理磁盘空间。` : '',
  };
}
