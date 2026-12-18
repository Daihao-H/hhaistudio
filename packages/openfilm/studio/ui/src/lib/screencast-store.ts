/**
 * 录屏元数据的口袋：录制结束时页面拿不到文件，主进程把 `timeline.json` 读好交过来（`record.screencast()`），
 * 这里按**文件名**记下它（录制的素材进了工程会改名/换目录，但文件名签是同一个），等片段被选中时按 `src` 取回。
 *
 * 两张口袋：内存一份（本次打开就有，快），本地存储一份（刷新、关掉再开仍在——不然录完刷新一次，「套用镜头跟随」
 * 就从菜单里消失了，而元数据其实还在录制落点）。键是 `hhai.screencast.<文件名>`，值就是主进程读过的那份 JSON原文。
 */
import { readScreencast, type ScreencastPlan } from '../../../../src/screencast.mjs';

const plans = new Map<string, ScreencastPlan>();
/** 录屏文件名 → 它那页覆盖 HTML 的工程路径（聚光灯与点击波纹）。 */
const overlays = new Map<string, string>();

const PREFIX = 'hhai.screencast.';
const OVERLAY_PREFIX = 'hhai.overlay.';

/** 有没有本地存储（测试跑在 node 里，没有 window）。 */
function shelf(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // 关了站点数据时访问会抛
  }
}

/** 一条路径的文件名，小写：`C:\x\a.MP4` 与 `assets/a.mp4` 认成同一个。 */
export function screencastKey(path: string | null | undefined): string {
  const said = String(path ?? '').replace(/\\/g, '/');
  return (said.split('/').filter(Boolean).pop() ?? '').toLowerCase();
}

/** 记下一条录制的元数据；读不成（不是那份 JSON）就是 null，也不会覆盖已有的。 */
export function rememberScreencast(path: string | null | undefined, json: unknown): ScreencastPlan | null {
  const key = screencastKey(path);
  if (!key) return null;
  const plan = readScreencast(json);
  if (!plan) return null;
  plans.set(key, plan);
  try {
    shelf()?.setItem(PREFIX + key, JSON.stringify(json));
  } catch {
    /* 存不下（配额满、隐私模式）不影响这次会话 */
  }
  return plan;
}

/** 一条素材的录制元数据（没有就是 null）：先看内存，再问本地存储，问到就放回内存。 */
export function screencastOf(src: string | null | undefined): ScreencastPlan | null {
  const key = screencastKey(src);
  if (!key) return null;
  const held = plans.get(key);
  if (held) return held;
  try {
    const said = shelf()?.getItem(PREFIX + key);
    if (!said) return null;
    const plan = readScreencast(JSON.parse(said));
    if (plan) plans.set(key, plan);
    return plan;
  } catch {
    return null;
  }
}

/** 记下一条录屏的覆盖页（工程里的路径，如 `assets/spotlight.html`）；空值不记。 */
export function rememberOverlay(recording: string | null | undefined, overlay: string | null | undefined): void {
  const key = screencastKey(recording);
  const src = String(overlay ?? '').trim();
  if (!key || !src) return;
  overlays.set(key, src);
  try {
    shelf()?.setItem(OVERLAY_PREFIX + key, src);
  } catch {
    /* 同 rememberScreencast：存不下不影响这次会话 */
  }
}

/** 一条录屏素材的覆盖页（没有就是 null），先内存再货架。 */
export function overlayOf(recording: string | null | undefined): string | null {
  const key = screencastKey(recording);
  if (!key) return null;
  const held = overlays.get(key);
  if (held) return held;
  try {
    const said = shelf()?.getItem(OVERLAY_PREFIX + key);
    if (!said) return null;
    overlays.set(key, said);
    return said;
  } catch {
    return null;
  }
}

/** 忘掉全部（测试用，换工程时也可以）：内存与本地存储一起清。 */
export function forgetScreencasts(): void {
  plans.clear();
  overlays.clear();
  const store = shelf();
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && (key.startsWith(PREFIX) || key.startsWith(OVERLAY_PREFIX))) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    /* 读不了列表就算了，内存已经清了 */
  }
}
