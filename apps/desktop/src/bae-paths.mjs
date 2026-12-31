/**
 * 动效页（BAE）里与 Electron 无关的那一半：找程序在哪、页面矩形换成物理像素、读 BAE 自己写的状态文件。
 * 单独一个文件是为了能在 node 里跑单测（bae.mjs 那张要 electron 的图在纯 node 里 import 不了）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** BAE 自己的状态目录（端点、pid、日志都在它下面，是它写的）。 */
export const baeStateDir = (localAppData) => join(localAppData, 'BAE', 'State');

/** 动效页引擎二进制名（纯无窗口帧流模式，物理上没有窗口入口；原名 bae.exe 仅允许显式 HHAI_BAE_DIR 开发目录兼容）。 */
export const MOTION_ENGINE_EXE = 'hhai-motion-engine.exe';

/**
 * 找无窗口动效引擎程序（不再需要任何窗口挂载 helper）。
 * @param {{ resourcesPath?: string, dataDir: string, localAppData?: string, env?: Record<string,string|undefined>, extra?: string[] }} where
 */
export function locateBae({ resourcesPath = '', dataDir, env = {}, extra = [] }) {
  const asked = String(env.HHAI_BAE_DIR ?? '').trim();
  if (asked) {
    for (const name of [MOTION_ENGINE_EXE, 'bae.exe']) {
      if (existsSync(join(asked, name))) return { dir: asked, exe: join(asked, name) };
    }
  }
  const dirs = [
    resourcesPath ? join(resourcesPath, 'motion-engine') : '',
    join(dataDir, 'motion-engine'),
    ...extra,
  ].filter(Boolean);
  const dir = dirs.find((one) => existsSync(join(one, MOTION_ENGINE_EXE))) ?? '';
  return { dir, exe: dir ? join(dir, MOTION_ENGINE_EXE) : '' };
}

/** 把页面给的 CSS 矩形（相对窗口内容左上角）换成 BAE 那个子窗口要的物理像素矩形。 */
export function frameInPixels(rect, scale) {
  if (!rect || typeof rect !== 'object') return null;
  const { left, top, width, height } = rect;
  if (![left, top, width, height].every(Number.isFinite)) return null;
  if (width < 2 || height < 2) return null;
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return {
    x: Math.max(0, Math.round(left * s)),
    y: Math.max(0, Math.round(top * s)),
    width: Math.max(2, Math.round(width * s)),
    height: Math.max(2, Math.round(height * s)),
  };
}

/** BAE 的 MCP 端点，现在这一刻的那份（端口和口令每次启动都换）。 */
export function readEndpoint(localAppData) {
  try {
    const raw = JSON.parse(readFileSync(join(baeStateDir(localAppData), 'mcp-endpoint.json'), 'utf8'));
    if (typeof raw?.url === 'string' && typeof raw?.token === 'string') return raw;
  } catch { /* 还没起来 */ }
  return null;
}

/** 已经在跑的那一个 BAE（它自己的单实例锁文件），还活着就给 pid。 */
export function runningPid(localAppData, alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } }) {
  try {
    const pid = Number(readFileSync(join(baeStateDir(localAppData), 'bae-gui.pid'), 'utf8').trim());
    if (!Number.isInteger(pid) || pid <= 0) return null;
    return alive(pid) ? pid : null;
  } catch { return null; }
}

/**
 * 从 `bae export-json` 的导出里挑出所有合成（`bae render` 必须要 --comp，而用户只选了 .bae）。
 *
 * 实测结构（1.1.43，qa-title.bae）：
 *   comps(Folder) → QA_title(Comp) → layers(Folder) → title_sub / title_main(Layer)
 * 节点自己的名字在 `prim.name`（字符串）；`attrs.name.value.value` 是同一份名字的另一种写法，
 * 只作兜底。合成的判据：prim_type 是 `Comp`，或者下面挂着一个叫 `layers` 的文件夹。
 * @param {unknown} doc export-json 的解析结果
 * @returns {{ path: string, name: string }[]}
 */
export function compsOf(doc) {
  const comps = [];
  const nameOf = (node) => String(node?.name ?? node?.attrs?.name?.value?.value ?? '');
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    const name = nameOf(node);
    const here = `${path}/${name}`;
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.prim_type === 'Comp' || kids.some((kid) => nameOf(kid) === 'layers')) comps.push({ path: here, name });
    for (const kid of kids) walk(kid, here);
  };
  for (const one of Array.isArray(doc?.prims) ? doc.prims : []) walk(one, '');
  return comps.filter((one) => one.name);
}
