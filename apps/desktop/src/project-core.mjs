// @ts-check
/**
 * ProjectCore：桌面端工程打开意图的权威队列与标签路由（不依赖 Electron 模块，可直接 node --test）。
 * 解决的问题：原来 `openfilm open` 走 HTTP /api/open 广播给所有 Studio 页面、再靠 fallback 弹浏览器窗口；
 * 现在外部打开（命名管道 / deep link / 内部 openInTabs 请求）统一在这里解析、去重、串行执行，由桌面窗口自己切标签。
 */
import { resolve } from 'node:path';

/**
 * 规范化一次打开请求（相对路径按**调用方** cwd 解析成绝对路径，避免 Studio 工作目录不同读错盘）。
 * @param {string | { folder?: string | null, path?: string | null, to?: string | null, fallback?: number, now?: boolean } | null | undefined} input
 * @param {{ cwd?: string }} [options]
 * @returns {{ key: string, folder: string | null, to: string | null, fallback: number, now: boolean }}
 */
export function normalizeOpenRequest(input, { cwd = process.cwd() } = {}) {
  const raw = typeof input === 'string' ? { folder: input } : (input || {});
  const rawFolder = raw.path ?? raw.folder ?? null;
  let folder = null;
  if (rawFolder != null && rawFolder !== '') {
    if (typeof rawFolder !== 'string' || rawFolder.includes('\0')) throw new Error('工程路径无效');
    folder = resolve(cwd, rawFolder);
  }
  let to = null;
  if (typeof raw.to === 'string' && raw.to && !raw.to.includes('\0')) {
    if (raw.to.startsWith('/') && !raw.to.startsWith('//')) to = raw.to;
    else throw new Error(`非法的内部跳转地址：${raw.to}`);
  }
  const fb = Number(raw.fallback);
  const fallback = Number.isFinite(fb) && fb >= 0 ? fb : 15;
  const now = raw.now === true;
  const key = folder != null ? `folder:${folder.toLowerCase()}` : `to:${to ?? '/'}`;
  return { key, folder, to, fallback, now };
}

/**
 * 创建 ProjectCore 队列（相同目标在排队中自动合并订阅，不重复开标签/重复跑 /api/open）。
 * @param {{ studioRequest: (path: string, method?: string, body?: any) => Promise<any>,
 *           openInTabs?: (to: string) => void, showHome?: () => void, focusWindow?: () => void, log?: (line: string) => void }} deps
 */
export function createProjectCore(deps) {
  let ready = false;
  let running = false;
  /** @type {Map<string, { req: ReturnType<typeof normalizeOpenRequest>, waiters: Array<{ resolve: (v: any) => void, reject: (e: any) => void }> }>} */
  const pending = new Map();

  async function runOne(/** @type {ReturnType<typeof normalizeOpenRequest>} */ req) {
    let opened = /** @type {any} */ ({ project: null, url: '', pages: 0 });
    if (req.folder != null) {
      /* fallback: 0 + now: false：绝不让 Studio 因当前没有可见页面而弹外部浏览器 */
      opened = await deps.studioRequest('/api/open', 'POST', { path: req.folder, fallback: 0, now: false });
    }
    const to = req.to ?? (opened?.project?.id ? `/projects/${encodeURIComponent(opened.project.id)}` : '/');
    if (to === '/') deps.showHome?.();
    else deps.openInTabs?.(to);
    deps.focusWindow?.();
    return { project: opened?.project ?? null, url: String(opened?.url ?? ''), pages: Number(opened?.pages) || 0, to };
  }

  async function drain() {
    if (running || !ready) return;
    running = true;
    try {
      while (ready && pending.size) {
        const firstKey = pending.keys().next().value;
        const item = pending.get(firstKey);
        pending.delete(firstKey);
        if (!item) continue;
        try {
          const out = await runOne(item.req);
          for (const w of item.waiters) w.resolve(out);
        } catch (e) {
          for (const w of item.waiters) w.reject(e);
        }
      }
    } finally {
      running = false;
    }
  }

  return {
    /** 提交一次打开请求（与 pending 中相同目标的请求合并结果 Promise）。 */
    open(input, opts = {}) {
      return new Promise((resolveP, rejectP) => {
        const req = normalizeOpenRequest(input, opts);
        const existing = pending.get(req.key);
        const waiter = { resolve: resolveP, reject: rejectP };
        if (existing) existing.waiters.push(waiter);
        else pending.set(req.key, { req, waiters: [waiter] });
        void drain();
      });
    },
    setReady(value) {
      ready = Boolean(value);
      if (ready) void drain();
    },
    isReady: () => ready,
    pendingCount: () => pending.size,
  };
}
