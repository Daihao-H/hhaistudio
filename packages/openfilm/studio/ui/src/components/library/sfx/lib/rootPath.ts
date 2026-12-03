/**
 * 登记一个新目录之前的纯规则（E-P3-02/03/04）：归一化 + 前端预校验。
 *
 * 为什么从面板里挪出来：这两条规则与服务端 `sfx-library.mjs` 的 `normalizeRootPath`
 * 必须逐字一致；放在组件文件里既没法单测，也容易被后来的改动顺手改一处、漏一处。
 * 这里零 React / 零 store：输入输出都是字符串与根清单。
 */
import type { SfxRoot } from './api';

/**
 * 人选中的文件夹先归一：Explorer「复制文件地址」带的外层引号、`\\?\`（含 `\\?\UNC\`）前缀、末尾分隔符都去掉。
 * 服务端 sfx-library.mjs 的 normalizeRootPath 是同一口径。
 */
export function normalizeFolderPath(at: string): string {
  let text = String(at ?? '').trim();
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    text = text.slice(1, -1).trim();
  }
  if (/^\\\\\?\\UNC\\/i.test(text)) text = `\\\\${text.slice(8)}`;
  else if (text.startsWith('\\\\?\\')) text = text.slice(4);
  if (/^[a-zA-Z]:$/.test(text)) return text;
  return text.replace(/[\\/]+$/, '');
}

/**
 * 'duplicate' = 同一个根已经登记过；'invalid' = 空、UNC、非盘符绝对路径、超 260 字符、含 `<>:"|?*`。
 * 不合法就不发请求，中文提示由调用方按返回值取 key——服务端的英文报错永远不直接渲染。
 */
export function pathProblem(at: string, roots: readonly SfxRoot[]): 'duplicate' | 'invalid' | null {
  const path = normalizeFolderPath(at);
  if (!path) return 'invalid';
  if (path.startsWith('\\\\') || path.startsWith('//')) return 'invalid'; // UNC 不属于「本机文件夹」语义
  if (!/^[a-zA-Z]:[\\/]/.test(path)) return 'invalid';                    // Windows 盘符绝对路径语义
  if (path.length > 260) return 'invalid';
  /* 非法字符只查盘符之后：`D:` 的冒号是盘符分隔，不在文件名字符之列 */
  if (/[<>:"|?*]/.test(path.slice(2))) return 'invalid';
  /* 与已登记目录比较：去尾斜杠、正斜杠归一成反斜杠、大小写不敏感——与服务端 path.resolve 的归一口径一致 */
  const norm = (p: string) => p.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
  if (roots.some((root) => norm(root.path) === norm(path))) return 'duplicate';
  return null;
}
