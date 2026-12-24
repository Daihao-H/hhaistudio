/** @param {unknown} error */
export function diskFull(error) {
  for (let depth=0; depth<5; depth++) {
    const code=/** @type {{code?:unknown}} */ (error)?.code;
    if (code==='ENOSPC' || code==='EDQUOT' || code==='SQLITE_FULL') return true;
    const message=error instanceof Error ? error.message : String(error);
    if (/no space left on device|not enough space on the disk|disk quota exceeded|database or disk is full|磁盘空间不足|磁盘已满|\b(?:ENOSPC|EDQUOT)\b/i.test(message)) return true;
    if (!(error instanceof Error) || !error.cause) return false;
    error=error.cause;
  }
  return false;
}
