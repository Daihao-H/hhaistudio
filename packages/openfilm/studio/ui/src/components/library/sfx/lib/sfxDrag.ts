/**
 * 音效库抽屉里两种拖拽的共用口径（纯函数，不碰 React、不碰网络）。
 *
 * 面板拆成「目录树」与「素材区」两块之后，两边都要认出同一件事：
 *  - 这次拖的是**文件夹**（自定义 MIME）→ 目录树内部移动；
 *  - 这次拖的是**系统文件**（`Files`）→ 导入；
 *  - 这次拖的是**素材**（resource-drag）→ 移动到目录。
 * 判定与解析只留一份，否则两边的口径迟早漂移（例如一边把 PNG 当文件、一边当素材）。
 */

/** 拖拽文件夹用的自定义 MIME：与素材拖拽（resource-drag）彻底分开，互不误判 */
export const FOLDER_MIME = 'application/x-openfilm-folder';

/** 这次拖拽的是不是一个文件夹（dragover 阶段只能读 types，读不了内容） */
export function hasFolderDrag(data: DataTransfer | null): boolean {
  return Boolean(data && Array.from(data.types).includes(FOLDER_MIME));
}

/** 读出文件夹拖拽携带的 { root, path }；不是文件夹拖拽 / 内容坏了都返回 null */
export function readFolderDrag(data: DataTransfer | null): { root: string; path: string } | null {
  try {
    const raw = data?.getData(FOLDER_MIME) ?? '';
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { root?: unknown; path?: unknown };
    if (typeof parsed.root !== 'string' || typeof parsed.path !== 'string' || !parsed.path) return null;
    return { root: parsed.root, path: parsed.path };
  } catch {
    return null;
  }
}

/** 从系统里拖进来的文件（而不是面板自己的素材 / 文件夹拖拽）。 */
export function isFileDrag(data: DataTransfer | null): boolean {
  return Boolean(data && Array.from(data.types).includes('Files'));
}

/** 桌面壳给的文件的绝对路径（preload 暴露的 pathForFile）；浏览器里拿不到，返回 ''。 */
export function nativePathOf(file: File): string {
  const native = (window as unknown as { openfilmNative?: { pathForFile?: (f: File) => string } }).openfilmNative;
  try {
    return native?.pathForFile?.(file) ?? '';
  } catch {
    return '';
  }
}

/** 一条素材的绝对路径在根下的相对文件夹（'' 是根）；不在这个根里给 null。 */
export function folderOfPath(at: string, root: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = norm(root);
  const full = norm(at);
  if (full === base) return '';
  if (!full.startsWith(`${base}/`)) return null;
  const rest = full.slice(base.length + 1);
  const cut = rest.lastIndexOf('/');
  return cut < 0 ? '' : rest.slice(0, cut);
}

/** A folder's own name, for a line too narrow for its path. */
export function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return path.slice(cut + 1) || path;
}

/** 一个字节数，按人读的样子：840 KB / 12.4 MB。 */
export function bytesText(bytes: number): string {
  if (!(bytes > 0)) return '0 KB';
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
}
