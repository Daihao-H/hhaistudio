import { existsSync, renameSync, rmSync, statSync } from 'node:fs';

/**
 * 原子替换成片：先校验新文件非空，再把旧片挪到同目录备份名（同卷 rename，不先删旧片），
 * 最后把临时文件 rename 到正式位置。任一步失败都把旧片改名还原，保证 `out` 要么完整旧版、要么完整新版。
 * @param {string} temp 已渲染完成的临时文件
 * @param {string} out 正式成片路径
 * @param {(from: string, to: string) => void} [renameImpl] 测试可注入故障；默认 renameSync
 */
export function replaceRenderedFile(temp, out, renameImpl = renameSync) {
  const st = existsSync(temp) ? statSync(temp) : null;
  if (!st || !st.isFile() || st.size <= 0) {
    try { rmSync(temp, { force: true }); } catch { /* 忽略 */ }
    throw new Error('渲染产物不存在或为空，已保留上一份成片');
  }
  const backup = `${out}.${process.pid}.${Date.now()}.bak`;
  let backedUp = false;
  try {
    if (existsSync(out)) {
      renameImpl(out, backup);
      backedUp = true;
    }
    renameImpl(temp, out);
  } catch (error) {
    if (backedUp && existsSync(backup)) {
      try { renameImpl(backup, out); } catch (restoreError) {
        throw new Error(`替换成片失败且回滚未完成：${restoreError instanceof Error ? restoreError.message : String(restoreError)}（旧片仍在 ${backup}）`);
      }
    }
    throw error;
  }
  if (backedUp) { try { rmSync(backup, { force: true }); } catch { /* 下次清理无碍 */ } }
}
