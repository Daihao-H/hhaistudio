/**
 * 启动扫描与手动刷新共用的在途单例：先到者发起 POST /scan，后到者只等同一个 Promise。
 * scanNow() 只表示「已受理」——服务端 indexLibrary() 走 setImmediate 在后台跑，走完与否前端
 * 无从直接得知（0 新增路由的契约下没有扫描状态可查）。所以不可访问目录的判定靠轮询
 * lastScanAt：任一目录的时间戳相对扫描前快照推进，就是「服务端已走到末尾打时间戳」的落定信号；
 * 落定前绝不比对，避免把还在走的大库误报成不可达（M-1）。scanning 标志本身仍由服务端把关。
 */
import React from 'react';
import { listRoots, scanNow, type LibraryScope, type SfxRoot } from './api.ts';

const POLL_MS = 500;            // 轮询间隔：落定信号一出现就尽快收口
const POLL_TIMEOUT_MS = 30_000; // 兜底：超大库一直没落定或服务端失联时，按当时快照收口

/* 每套库（音效 / 本地音乐）各自一个在途扫描，互不顶替 */
const inFlight = new Map<LibraryScope, Promise<{ started: boolean }>>();
let scanning = false;
const watchers = new Set<() => void>();
const EMPTY: string[] = [];
let unreachable: string[] = EMPTY;
/* 比对轮的代次：新一轮扫描开始/发起比对时自增，旧轮的轮询据此作废，过期结论不得 publish */
let checkToken = 0;

function publish(): void {
  for (const watch of watchers) watch();
}

function subscribe(watch: () => void): () => void {
  watchers.add(watch);
  return () => { watchers.delete(watch); };
}

/** 路径末段用于提示里显示目录名，与面板窄栏里的取法一致 */
function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return path.slice(cut + 1) || path;
}

/** 扫描前快照里有、比对时 lastScanAt 仍未推进的 root —— 服务端跳过的正是这些不可达目录 */
function findUnreachable(before: SfxRoot[], after: SfxRoot[]): string[] {
  const at = new Map(before.map((r) => [r.path, r.lastScanAt]));
  return after.filter((r) => at.has(r.path) && r.lastScanAt === at.get(r.path)).map((r) => baseName(r.path));
}

/**
 * 等走库落定后再比对（M-1）：touchLibraryRoot 在服务端走库的末尾才执行，所以
 * 「任一快照内目录的 lastScanAt 推进了」即落定；推进前只轮询不比对。超过兜底时限
 * 仍未见落定（超大库/服务端失联），按当时快照收口——宁可晚报，不可误报健康目录。
 */
function checkUnreachable(before: SfxRoot[], scope: LibraryScope): void {
  if (!before.length) return;
  const token = ++checkToken;
  const at = new Map(before.map((r) => [r.path, r.lastScanAt]));
  const settled = (after: SfxRoot[]) => after.some((r) => at.has(r.path) && r.lastScanAt !== at.get(r.path));
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  const attempt = () => {
    if (token !== checkToken) return; // 新一轮扫描已接管，本轮作废
    void listRoots(scope).then((after) => {
      if (token !== checkToken) return;
      if (!settled(after) && Date.now() < deadline) {
        setTimeout(attempt, POLL_MS);
        return;
      }
      const stalled = findUnreachable(before, after);
      unreachable = stalled.length ? stalled : EMPTY;
      publish();
    }, () => {
      if (token !== checkToken || Date.now() >= deadline) return; // 一直取不到就放弃本轮，不误报
      setTimeout(attempt, POLL_MS);
    });
  };
  attempt();
}

/** 唯一发起点：同步占住 inFlight，快照确认非空后才真正扫，保证并发调用拿到同一个 Promise */
function run(snapshot: Promise<SfxRoot[] | null>, scope: LibraryScope): Promise<{ started: boolean }> {
  const held = inFlight.get(scope);
  if (held) return held;
  const next = snapshot.then((before) => {
    if (!before) return { started: false }; // null = 无登记目录，静默跳过：不发 POST、不点亮扫描态
    unreachable = EMPTY;
    checkToken += 1; // 顶掉上一轮还没收敛的比对轮询，过期结论不得覆盖本轮
    scanning = true;
    publish();
    return scanNow(scope).then((res) => {
      checkUnreachable(before, scope);
      return res;
    });
  }, () => ({ started: false })).finally(() => {
    inFlight.delete(scope);
    scanning = false;
    publish();
  });
  inFlight.set(scope, next);
  return next;
}

/** 手动刷新：有在途就并入，不重复 POST */
export function scanOnce(scope: LibraryScope = 'sfx'): Promise<{ started: boolean }> {
  return run(listRoots(scope), scope);
}

/** 应用根一次性调用：无登记目录静默跳过（不发 POST、不提示），有才扫 */
export function bootstrap(): void {
  void run(listRoots().then((roots) => (roots.length ? roots : null)), 'sfx');
}

/** 扫描是否进行中，供面板刷新按钮与状态条订阅 */
export function useScanning(): boolean {
  return React.useSyncExternalStore(subscribe, () => scanning, () => false);
}

/** 本轮落定后未推进的目录名（baseName）；文案由调用方按 key 拼中文 */
export function useUnreachableRoots(): string[] {
  return React.useSyncExternalStore(subscribe, () => unreachable, () => EMPTY);
}
