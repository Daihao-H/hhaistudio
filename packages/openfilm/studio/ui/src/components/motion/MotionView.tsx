/**
 * 动效（Motion）：把 BAE（betterAfterEffects，Apache-2.0 的原生 AE 替代品）放进主窗口里的一块。
 *
 * 它不是网页，所以这一页不是 React 画的：这一页只留一块 `data-motion-slot` 的空洞，位置报给主进程
 * （src/bae.mjs），由 bae-host 用 SetParent 把 BAE 的主窗口挂成我们主窗口的子窗口，摆在这个矩形上 ——
 * 看起来就和画布一样是软件里的一页，鼠标键盘直接归 BAE。
 *
 * 这一页上的按钮是它周围的那些事：
 *   · 启动/收起 —— 拉起 BAE、或者让它自己收尾关掉；
 *   · 导入渲染结果 —— 把 BAE 渲出来的成片/序列导进这个工程，落在时间轴上（和画布送进时间轴一样）；
 *   · 引擎渲染 —— 不开界面，`bae render` 渲一份 .bae 工程（无头、带 --json 报告），产物同样进时间轴；
 *   · AI 搭动效 —— 走 BAE 自己的 MCP（217 个工具）：连接测试、把 MCP 配置写给外面的 AI、
 *     一键按「标题出场」配方（它自己的 docs/agent-guide/recipes/title-in.md）搭一份真工程。
 */
import * as React from 'react';
import { Check, Copy, Film, Loader2, MessageSquarePlus, Play, Plug, RefreshCw, Sparkles, Upload, Wand2 } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';

/** 主进程 src/bae.mjs 报过来的状态。 */
interface BaeState {
  ready: boolean;
  dir: string;
  exe: string;
  helper: string;
  running: boolean;
  pid: number | null;
  attached: boolean;
  visible: boolean;
  mcp: { url: string; port: number | null } | null;
  log: string;
  error?: string;
}

interface BaeBridge {
  state: () => Promise<BaeState>;
  open: () => Promise<BaeState>;
  prewarm: () => Promise<BaeState>;
  frame: (rect: { left: number; top: number; width: number; height: number } | null) => Promise<BaeState>;
  show: () => Promise<BaeState>;
  hide: () => Promise<BaeState>;
  close: () => Promise<BaeState>;
  pick: () => Promise<string[]>;
  pickProject: () => Promise<string | null>;
  render: (opts: { project: string; ext?: string; comp?: string; resolution?: string; frames?: string }) => Promise<{ ok: boolean; out?: string; comp?: string; report?: unknown; log?: string; error?: string }>;
  /** BAE 界面里正开着的那份工程（它自己记在 recent-projects.json） */
  active: () => Promise<{ ok: boolean; project?: string | null; error?: string }>;
  /** 一份工程「改没改」的记号 */
  stamp: (project: string) => Promise<{ ok: boolean; stamp?: string; error?: string }>;
  /** 同步渲染：渲到固定文件名（同工程同合成每次写回同一个 mp4），返回那个路径 */
  sync: (opts: { project: string; comp?: string; ext?: string }) => Promise<{ ok: boolean; out?: string; comp?: string; ms?: number; error?: string }>;
  tools: () => Promise<{ ok: boolean; tools?: { name: string; description: string }[]; error?: string }>;
  mcp: (tool: string, args?: Record<string, unknown>) => Promise<{ ok: boolean; text?: string; error?: string }>;
  config: () => Promise<{ ok: boolean; path?: string; error?: string }>;
  onChange: (listener: (event: { type: string }) => void) => () => void;
}

const bridge = (): BaeBridge | null => (window as unknown as { openfilmNative?: { bae?: BaeBridge } }).openfilmNative?.bae ?? null;

/** 工程自己的动效（主进程 src/motion-store.mjs）：存在 .film/motion/<id>.bae，跟着 Project.hgc 一起存。 */
interface MotionBridge {
  list: () => Promise<{ ok: boolean; items?: { id: string; bytes: number; at: string }[]; error?: string }>;
  create: () => Promise<{ ok: boolean; id?: string; error?: string }>;
  open: (id: string) => Promise<{ ok: boolean; id?: string; file?: string; error?: string }>;
  store: (id: string) => Promise<{ ok: boolean; bytes?: number; revision?: number; error?: string }>;
  render: (opts: { id: string; comp?: string; resolution?: string }) => Promise<{ ok: boolean; out?: string; comp?: string; ms?: number; error?: string }>;
  discard: (id: string) => Promise<{ ok: boolean; error?: string }>;
}

const motionBridge = (): MotionBridge | null =>
  (window as unknown as { openfilmNative?: { motion?: MotionBridge } }).openfilmNative?.motion ?? null;

/** 后台预热的开关：'0' 关，缺省开。工程页（空闲预热）与动效页的 AI 面板共用这一个键 */
export const MOTION_PREWARM_KEY = 'openfilm.motionPrewarm';

/** 离开动效页自动同步的开关：'0' 关，缺省开 */
export const MOTION_SYNC_KEY = 'openfilm.motionSync';

/** 贴住窗口边时给拖边条让出来的宽度（和 shell/window-edges.tsx 的 EDGE 一致） */
const GUTTER = 5;

export interface MotionViewProps {
  /** 这一页是不是当前页：离开就把它藏起来，回来再摆一次 */
  shown: boolean;
  /** 把渲出来的文件导进这个工程并落在时间轴上；返回落上的条数 */
  onPlaceOnTimeline: (paths: string[]) => Promise<number>;
  /** 同步（B）：把一份固定文件名的重渲结果接进工程 —— 已落过的那条就地换新，没落过才新建一条；
      返回新建的条数（0 = 只刷新了已有的）。 */
  onSyncMotion: (paths: string[]) => Promise<number>;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
  /** 这一页对着工程里的哪一条动效（.film/motion/<id>）；空着就是原来那种「随便开一份 BAE 工程」 */
  motionId?: string | null;
  /** 新建了一条动效（还没有工作副本）：父组件把它记成当前动效 */
  onMotionChange?: (id: string | null) => void;
  /** 把这条动效渲出来的那条片段放进时间轴（同路径就只刷新内容），返回新落上的条数 */
  onPlaceMotion?: (id: string) => Promise<number>;
}

const BTN = 'flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50';
/** 顶部那条 26px 细带里的按钮：比工具栏按钮再小一号，只占一条，不抢 BAE 的地方 */
const BTN_SM = 'flex h-[22px] shrink-0 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50';
const BTN_PRIMARY = 'flex h-[28px] shrink-0 items-center gap-1.5 rounded-[7px] border border-[var(--border)] bg-[var(--accent)] px-3 text-[12px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60';

export function MotionView({ shown, onPlaceOnTimeline, onSyncMotion, onNotice, onError, motionId = null, onMotionChange, onPlaceMotion }: MotionViewProps) {
  const t = useT();
  /* contextBridge 每次读 window.openfilmNative.bae 都给一个新的代理对象（身份每次都变）：放进 state 只取一次。
     否则每次重渲染都把下面那些 effect 的依赖判成「变了」→ 清理再重跑，进页时的「打开→摆位→显示」永远走不完
     （1.1.45 装机实测：进程起来了、attach 不上、一片「未启动」）。 */
  const [bae] = React.useState<BaeBridge | null>(() => bridge());
  /* 工程自己的动效桥（只在桌面端有；网页版没有就是 null） */
  const [store] = React.useState<MotionBridge | null>(() => motionBridge());
  /* 这一页现在对着的那一条动效：工作副本的文件位置，和进页时它的记号（离开时比这个决定要不要重渲） */
  const boundRef = React.useRef<{ id: string; file: string; stamp: string } | null>(null);
  const slotRef = React.useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = React.useState<BaeState | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [aiOpen, setAiOpen] = React.useState(false);
  const [aiText, setAiText] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [subtitle, setSubtitle] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [prewarm, setPrewarm] = React.useState(() => {
    try { return localStorage.getItem(MOTION_PREWARM_KEY) !== '0'; } catch { return true; }
  });
  const togglePrewarm = (on: boolean) => {
    setPrewarm(on);
    try { localStorage.setItem(MOTION_PREWARM_KEY, on ? '1' : '0'); } catch { /* 下次启动按缺省（开） */ }
    if (on) void bae?.prewarm?.().catch(() => {});
  };
  /* 窗口贴边的那 5 px 让给拖边条（A 方案，见下面 report）；最大化时是 0 */
  const [gutter, setGutter] = React.useState(GUTTER);
  React.useEffect(() => {
    const frame = (window as unknown as { openfilmNative?: { frame?: { maximized: () => Promise<boolean> } } }).openfilmNative?.frame;
    if (!frame) return undefined;
    let live = true;
    const sync = () => {
      void frame.maximized().then((max) => { if (live) setGutter(max ? 0 : GUTTER); }, () => {});
    };
    sync();
    window.addEventListener('resize', sync);
    return () => { live = false; window.removeEventListener('resize', sync); };
  }, []);
  /* 同步（B）的自动档：离开这一页时，工程改过就重渲一次、把时间轴上那条换新（PR/AE 的 Dynamic Link 手感） */
  const [syncAuto, setSyncAuto] = React.useState(() => {
    try { return localStorage.getItem(MOTION_SYNC_KEY) !== '0'; } catch { return true; }
  });
  const toggleSyncAuto = (on: boolean) => {
    setSyncAuto(on);
    try { localStorage.setItem(MOTION_SYNC_KEY, on ? '1' : '0'); } catch { /* 下次启动按缺省（开） */ }
  };
  /* 进页时那份工程的记号：离开时和它比，变了才重渲（只认页面自己进出的这一段，不猜 BAE 的保存时机） */
  const baseRef = React.useRef<{ project: string; stamp: string } | null>(null);

  const read = React.useCallback(() => {
    if (!bae) return;
    void bae.state().then((next) => setStatus(next), () => setStatus(null));
  }, [bae]);

  /* onError 是父组件每次 render 都新建的箭头函数：放进 effect 依赖里会让「打开」反复重跑（实测 1.1.44），
     所以在这里存进 ref，effect 只认 bae 与 shown */
  const onErrorRef = React.useRef(onError);
  React.useEffect(() => { onErrorRef.current = onError; }, [onError]);

  React.useEffect(read, [read]);
  React.useEffect(() => (bae ? bae.onChange(() => read()) : undefined), [bae, read]);

  const frameRect = React.useCallback(() => {
    const el = slotRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return null;
    const g = gutter;
    const left = rect.left < 1 ? g : 0;
    const right = rect.right >= window.innerWidth - 1 ? g : 0;
    const bottom = rect.bottom >= window.innerHeight - 1 ? g : 0;
    return {
      left: rect.left + left,
      top: rect.top,
      width: Math.max(8, rect.width - left - right),
      height: Math.max(8, rect.height - bottom),
    };
  }, [gutter]);

  /** 把这一块现在的位置（相对窗口内容左上角，CSS 像素）报给主进程。
      贴住窗口边的那几条往里让 5 px：A 方案（thickFrame:false）之后，窗口的拖边条是页里画的，
      BAE 的原生窗口盖满就点不到它了 —— 让出来的 5 px 就是那条边；最大化时不用让。 */
  const report = React.useCallback(() => {
    const next = frameRect();
    if (bae && next) void bae.frame(next);
  }, [bae, frameRect]);

  /* 位置跟随：这一块自己变了（AI 抽屉开关、面板折叠）、窗口变了、页面滚了，都重新报一次（一帧一次） */
  React.useEffect(() => {
    const el = slotRef.current;
    if (!el || !bae) return undefined;
    let asked = 0;
    const soon = () => {
      if (asked) return;
      asked = window.requestAnimationFrame(() => { asked = 0; report(); });
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(soon) : null;
    observer?.observe(el);
    window.addEventListener('resize', soon);
    document.addEventListener('scroll', soon, true);
    soon();
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', soon);
      document.removeEventListener('scroll', soon, true);
      if (asked) window.cancelAnimationFrame(asked);
    };
  }, [bae, report]);

  /**
   * 同步（B）：把 BAE 现在开着的那份工程重渲一次，渲到固定文件名上，再交给工程页把那条素材就地换新。
   * onlyIfChanged：自动档用 —— 进页时记了记号，离开时记号没变就什么都不做（没改就不重渲）。
   */
  const syncOnce = React.useCallback(async (onlyIfChanged: boolean) => {
    if (!bae) return;
    /* 对着工程里的一条动效时走这条：工作副本 → .film/motion（连同 Project.hgc 一起存）→ 重渲到 assets/motion，
       时间轴上那条素材内容换新、剪辑点不动 —— 和 PR/AE 的链接一个手感 */
    const bound = boundRef.current;
    if (bound && store) {
      const mark = await bae.stamp(bound.file);
      const stamp = mark.ok ? String(mark.stamp ?? '') : '';
      if (onlyIfChanged && stamp && stamp === bound.stamp) return;
      setBusy(t('motion.syncing'));
      try {
        const saved = await store.store(bound.id);
        if (!saved.ok) { if (!onlyIfChanged) onError?.(saved.error ?? t('motion.saveFailed')); return; }
        const done = await store.render({ id: bound.id });
        if (!done.ok || !done.out) { if (!onlyIfChanged) onError?.(done.error ?? t('motion.renderFailed')); return; }
        const added = onPlaceMotion ? await onPlaceMotion(bound.id) : 0;
        bound.stamp = stamp;
        onNotice?.((added > 0 ? t('motion.syncedNew') : t('motion.synced'))
          .replace('{name}', done.comp ?? '')
          .replace('{ms}', (done.ms ?? 0).toFixed(0)));
      } catch (error) {
        if (!onlyIfChanged) onError?.(error instanceof Error ? error.message : String(error));
      } finally { setBusy(null); }
      return;
    }
    const now = await bae.active();
    const project = now.ok ? String(now.project ?? '') : '';
    if (!project) {
      if (!onlyIfChanged) onError?.(t('motion.noProject'));
      return;
    }
    const mark = await bae.stamp(project);
    const stamp = mark.ok ? String(mark.stamp ?? '') : '';
    const base = baseRef.current;
    if (onlyIfChanged && base && base.project === project && base.stamp === stamp) return;
    setBusy(t('motion.syncing'));
    try {
      const done = await bae.sync({ project, ext: 'mp4' });
      if (!done.ok || !done.out) { if (!onlyIfChanged) onError?.(done.error ?? t('motion.renderFailed')); return; }
      const added = await onSyncMotion([done.out]);
      baseRef.current = { project, stamp };
      onNotice?.((added > 0 ? t('motion.syncedNew') : t('motion.synced'))
        .replace('{name}', done.comp ?? '')
        .replace('{ms}', (done.ms ?? 0).toFixed(0)));
    } catch (error) {
      if (!onlyIfChanged) onError?.(error instanceof Error ? error.message : String(error));
    } finally { setBusy(null); }
  }, [bae, store, t, onSyncMotion, onPlaceMotion, onNotice, onError]);
  /* 离开那一页时跑的那一次用的是「当时的」开关与最新的 syncOnce（effect 的依赖里不放它，免得进出被重跑） */
  const syncRef = React.useRef(syncOnce);
  React.useEffect(() => { syncRef.current = syncOnce; }, [syncOnce]);
  const autoRef = React.useRef(syncAuto);
  React.useEffect(() => { autoRef.current = syncAuto; }, [syncAuto]);

  /**
   * 进这一页：拉起（或接管）BAE → 摆到槽位上 → activate（提到顶 + 显示 + 焦点给它）。
   * 离开这一页：deactivate（焦点还给网页 + 藏起来）；自动同步开着就顺手重渲一次（改过才渲）。
   *
   * 卸载时也藏一次：1.1.44 的 bug 就是页面被条件卸载，cleanup 里没 hide，BAE 的原生窗口一直盖在主界面上。
   * 进程与挂接都不动，所以回来是瞬时的（和画布「常驻 + 只切显隐」一个路子）。
   */
  React.useEffect(() => {
    if (!bae) return undefined;
    if (!shown) {
      void bae.hide().then((next) => setStatus(next), () => {});
      return undefined;
    }
    let live = true;
    const enter = async () => {
      try {
        const opened = await bae.open();
        if (!live) return;
        setStatus(opened);
        /* 记下进页这一刻工程的样子：离开时和它比，变了才重渲 */
        void (async () => {
          try {
            const now = await bae.active();
            const project = now.ok ? String(now.project ?? '') : '';
            if (!project) { baseRef.current = null; return; }
            const mark = await bae.stamp(project);
            if (live) baseRef.current = { project, stamp: mark.ok ? String(mark.stamp ?? '') : '' };
          } catch { baseRef.current = null; }
        })();
        /* 等一帧：槽位的尺寸这时才是最终的（AI 抽屉的开关会改它） */
        await new Promise((done) => { window.requestAnimationFrame(() => done(null)); });
        const rect = frameRect();
        if (rect) await bae.frame(rect);
        if (!live) return;
        const on = await bae.show();
        if (live) setStatus(on);
      } catch (error) {
        if (live) onErrorRef.current?.(error instanceof Error ? error.message : String(error));
      }
    };
    void enter();
    return () => {
      live = false;
      void bae.hide().catch(() => {});
      if (autoRef.current) void syncRef.current(true).catch(() => {});
    };
  }, [bae, shown]);

  /**
   * 这一页对着工程里的一条动效：把工程里存的那份镜像成工作副本，再让<b>已经挂着的那个 BAE</b>在自己窗口里
   * 打开这一份（走它的 MCP `script_run` → `app.open`）—— 不换进程、不换窗口，所以和画布一样是原地切内容。
   * 冷启动时它的 MCP 端点要等几秒才写出来，所以一直试到它认；失败留在页面上说清原因。
   */
  React.useEffect(() => {
    if (!bae || !store) return undefined;
    if (!shown || !motionId) { boundRef.current = null; return undefined; }
    let live = true;
    const bind = async () => {
      setBusy(t('motion.binding'));
      try {
        const made = await store.open(motionId);
        if (!made.ok || !made.file) throw new Error(made.error ?? t('motion.bindFailed'));
        if (!live) return;
        await bae.open();
        const source = `app.open(${JSON.stringify(made.file)});`;
        let lastError = '';
        let opened = false;
        for (let tries = 0; tries < 60 && live; tries += 1) {
          // eslint-disable-next-line no-await-in-loop
          const answer = await bae.mcp('script_run', { source }).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
          if (answer.ok) { opened = true; break; }
          lastError = answer.error ?? '';
          // eslint-disable-next-line no-await-in-loop
          await new Promise((done) => { window.setTimeout(done, 500); });
        }
        if (!live) return;
        if (!opened) { onErrorRef.current?.(lastError || t('motion.bindFailed')); return; }
        const mark = await bae.stamp(made.file);
        if (!live) return;
        boundRef.current = { id: motionId, file: made.file, stamp: mark.ok ? String(mark.stamp ?? '') : '' };
      } catch (error) {
        if (live) onErrorRef.current?.(error instanceof Error ? error.message : String(error));
      } finally { if (live) setBusy(null); }
    };
    void bind();
    return () => { live = false; };
  }, [bae, store, shown, motionId, t]);

  /** 新建一条动效：只在工程里占一个编号，工程由 BAE 在工作副本里建（用户不用看见任何 .bae 文件）。 */
  const createMotion = React.useCallback(async () => {
    if (!store) { onErrorRef.current?.(t('motion.noBridge')); return; }
    setBusy(t('motion.creating'));
    try {
      const made = await store.create();
      if (!made.ok || !made.id) { onErrorRef.current?.(made.error ?? t('motion.createFailed')); return; }
      boundRef.current = null;
      onMotionChange?.(made.id);
    } finally { setBusy(null); }
  }, [store, t, onMotionChange]);

  /**
   * 我们自己的弹层（顶栏下拉菜单、导出/设置这类对话框）是 HTML，画不到 BAE 原生窗口上面：
   * 它们开着的时候把 BAE 藏起来（SW_HIDE 是瞬时的），关掉再 activate 回来。
   * 不这么做，「文件」菜单只露出上半截、AI 面板完全看不见（1.1.44 实测）。
   */
  React.useEffect(() => {
    if (!bae || !shown) return undefined;
    let yielded = false;
    let timer = 0;
    const sync = () => {
      timer = 0;
      const overlay = document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]');
      if (overlay && !yielded) { yielded = true; void bae.hide().catch(() => {}); }
      else if (!overlay && yielded) { yielded = false; void bae.show().catch(() => {}); }
    };
    const soon = () => { if (!timer) timer = window.setTimeout(sync, 60); };
    const observer = new MutationObserver(soon);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['role', 'aria-hidden', 'data-state'] });
    sync();
    return () => { observer.disconnect(); if (timer) clearTimeout(timer); };
  }, [bae, shown]);

  const start = React.useCallback(async () => {
    if (!bae) return;
    setBusy(t('motion.starting'));
    try {
      const next = await bae.open();
      setStatus(next);
      report();
    } catch (error) {
      onError?.(error instanceof Error ? error.message : String(error));
    } finally { setBusy(null); }
  }, [bae, report, t, onError]);

  /** BAE 渲出来的东西：导进工程，落在时间轴上（和画布「送进时间轴」一个落点） */
  const place = React.useCallback(async (paths: string[]) => {
    if (!paths.length) return;
    setBusy(t('motion.importing'));
    try {
      const n = await onPlaceOnTimeline(paths);
      if (n > 0) onNotice?.(t('motion.placed').replace('{n}', String(n)));
      else onError?.(t('motion.placeFailed'));
    } catch (error) {
      onError?.(error instanceof Error ? error.message : String(error));
    } finally { setBusy(null); }
  }, [onPlaceOnTimeline, t, onNotice, onError]);

  const pick = React.useCallback(async () => {
    if (!bae) return;
    const paths = await bae.pick();
    await place(paths);
  }, [bae, place]);

  /** 引擎模式：选一份 .bae，不开界面直接渲出来，渲完自动进时间轴 */
  const renderProject = React.useCallback(async () => {
    if (!bae) return;
    const project = await bae.pickProject();
    if (!project) return;
    setBusy(t('motion.rendering'));
    try {
      const done = await bae.render({ project, ext: 'mp4' });
      if (!done.ok || !done.out) { onError?.(done.error ?? t('motion.renderFailed')); return; }
      if (done.comp) onNotice?.(t('motion.renderedComp').replace('{name}', done.comp));
      await place([done.out]);
    } catch (error) {
      onError?.(error instanceof Error ? error.message : String(error));
    } finally { setBusy(null); }
  }, [bae, place, t, onError]);

  /* ── AI 搭动效（MCP） ── */
  const probe = React.useCallback(async () => {
    if (!bae) return;
    setBusy(t('motion.connecting'));
    try {
      const list = await bae.tools();
      if (!list.ok) { setAiText(list.error ?? ''); return; }
      const stage = await bae.mcp('stage_describe', { detail: 'brief' });
      setAiText([
        t('motion.toolsCount').replace('{n}', String(list.tools?.length ?? 0)),
        stage.ok ? String(stage.text ?? '').slice(0, 800) : (stage.error ?? ''),
      ].join('\n\n'));
    } finally { setBusy(null); }
  }, [bae, t]);

  const writeConfig = React.useCallback(async () => {
    if (!bae) return;
    const done = await bae.config();
    if (!done.ok || !done.path) { onError?.(done.error ?? ''); return; }
    try { await navigator.clipboard.writeText(done.path); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* 没剪贴板就算了 */ }
    onNotice?.(t('motion.configWritten').replace('{path}', done.path));
  }, [bae, t, onNotice, onError]);

  /**
   * 「带入内置聊天」：把这一页现在的上下文（BAE 是「动效」页、用 bae MCP、不是 film.html）连同标题文字
   * 写成一句话，预填进内置聊天，由它接着调 BAE 的工具去搭。桌面端由 studioHost.ask 送（聊天面板会自己打开）；
   * 网页版没有聊天可送，就退一步复制到剪贴板。
   */
  const askChat = React.useCallback(async () => {
    const main = title.trim() || t('motion.placeholderTitle');
    const sub = subtitle.trim() || t('motion.placeholderSub');
    const text = t('motion.askPrompt').replace('{title}', main).replace('{sub}', sub);
    if (studioHost?.ask) { studioHost.ask({ text, refs: [] }); onNotice?.(t('motion.askedChat')); return; }
    try { await navigator.clipboard.writeText(text); onNotice?.(t('motion.askCopied')); } catch { setAiText(text); }
  }, [title, subtitle, t, onNotice]);

  /**
   * 一键「标题出场」：BAE 自己的配方（docs/agent-guide/recipes/title-in.md）两个事务。
   * 1920×1080 / 30fps / 90 帧：主标题第 4→22 帧上浮、副标题第 10→28 帧、装饰线第 16→32 帧展开。
   */
  const titleRecipe = React.useCallback(async () => {
    if (!bae) return;
    const main = title.trim() || t('motion.placeholderTitle');
    const sub = subtitle.trim() || t('motion.placeholderSub');
    setBusy(t('motion.building'));
    try {
      const made = await bae.mcp('command_batch', {
        label: '标题出场：建立合成和版式',
        commands: [
          { command: 'comp_create', params: { name: 'SH010_title', width: 1920, height: 1080, fps: 30, duration: '90f', bg_color: [0.06, 0.06, 0.07, 1] } },
          { command: 'layer_create', params: { comp: '/comps/SH010_title', kind: 'text', name: 'title_main', text: main, font_size: 96, position: [960, 510] } },
          { command: 'layer_create', params: { comp: '/comps/SH010_title', kind: 'text', name: 'title_sub', text: sub, font_size: 40, position: [960, 590] } },
          { command: 'layer_create', params: { comp: '/comps/SH010_title', kind: 'shape', name: 'line_accent', shape: 'rect', color: [1, 1, 1, 1], position: [960, 640] } },
        ],
      });
      if (!made.ok) { setAiText(made.error ?? ''); return; }
      const keys = await bae.mcp('command_batch', {
        label: '标题出场：入场动画与错帧',
        commands: [
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/title_main', attr: 'transform:position', time: '4f', keyframe: { value: { type: 'vec3', value: [960, 550, 0] } } } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/title_main', attr: 'transform:position', time: '22f', keyframe: { value: { type: 'vec3', value: [960, 510, 0] } } } },
          { command: 'key_ease', params: { mode: 'ease_out', influence: 15, keys: [{ path: '/comps/SH010_title/layers/title_main', attr: 'transform:position', time: '4f' }] } },
          { command: 'key_ease', params: { mode: 'ease_in', influence: 80, keys: [{ path: '/comps/SH010_title/layers/title_main', attr: 'transform:position', time: '22f' }] } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/title_main', attr: 'transform:opacity', time: '4f', keyframe: { value: { type: 'float', value: 0 } } } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/title_main', attr: 'transform:opacity', time: '12f', keyframe: { value: { type: 'float', value: 100 } } } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/title_sub', attr: 'transform:position', time: '10f', keyframe: { value: { type: 'vec3', value: [960, 620, 0] } } } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/title_sub', attr: 'transform:position', time: '28f', keyframe: { value: { type: 'vec3', value: [960, 590, 0] } } } },
          { command: 'key_ease', params: { mode: 'ease_out', influence: 15, keys: [{ path: '/comps/SH010_title/layers/title_sub', attr: 'transform:position', time: '10f' }] } },
          { command: 'key_ease', params: { mode: 'ease_in', influence: 80, keys: [{ path: '/comps/SH010_title/layers/title_sub', attr: 'transform:position', time: '28f' }] } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/title_sub', attr: 'transform:opacity', time: '10f', keyframe: { value: { type: 'float', value: 0 } } } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/title_sub', attr: 'transform:opacity', time: '18f', keyframe: { value: { type: 'float', value: 100 } } } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/line_accent', attr: 'transform:scale', time: '16f', keyframe: { value: { type: 'vec3', value: [0, 100, 100] } } } },
          { command: 'key_set', params: { path: '/comps/SH010_title/layers/line_accent', attr: 'transform:scale', time: '32f', keyframe: { value: { type: 'vec3', value: [100, 100, 100] } } } },
          { command: 'key_ease', params: { mode: 'ease_out', influence: 15, keys: [{ path: '/comps/SH010_title/layers/line_accent', attr: 'transform:scale', time: '16f' }] } },
          { command: 'key_ease', params: { mode: 'ease_in', influence: 80, keys: [{ path: '/comps/SH010_title/layers/line_accent', attr: 'transform:scale', time: '32f' }] } },
        ],
      });
      setAiText(keys.ok ? (keys.text ?? t('motion.built')) : (keys.error ?? ''));
      if (keys.ok) onNotice?.(t('motion.builtShort'));
    } finally { setBusy(null); }
  }, [bae, t, title, subtitle, onNotice]);

  if (!bae) {
    return (
      <div data-studio-motion className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-[var(--bg-panel)] p-8 text-center text-[13px] text-[var(--text-muted)]">
        {t('motion.noBridge')}
      </div>
    );
  }

  const attached = Boolean(status?.attached);
  const missing = Boolean(status && !status.ready);
  /* 状态只在这条细带右端用一个圆点加一小段字说，不再占一行 */
  const statusText = missing ? t('motion.notInstalled') : attached ? t('motion.embedded') : status?.running ? t('motion.startingShort') : t('motion.idle');

  return (
    <div data-studio-motion className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-panel)]">
      {/* 一条 26px 的细带：按钮全收在这一条左边，右端只剩状态点和动效记号。
          这条带是 HTML，画不到 BAE 身上（BAE 是 bae-host 用 SetParent 挂进来的原生窗口），
          所以它只能贴着 BAE 顶边；BAE 从这条带上一直占到底，页面里不再留空白带。
          「动效」这个标题也去掉了：上面导航已经写着，页内不重复占一行。 */}
      <div className="flex h-[26px] shrink-0 items-center gap-px border-b border-[var(--dock-line)] pl-1 pr-1.5">
        {store ? (
          <button type="button" className={BTN_SM} data-motion-create onClick={() => void createMotion()} disabled={Boolean(busy) || missing} title={t('motion.createHint')}>
            <Film size={12} />{t('motion.create')}
          </button>
        ) : null}
        <button type="button" className={BTN_SM} data-motion-import onClick={() => void pick()} disabled={Boolean(busy)} title={t('motion.import')}>
          <Upload size={12} />{t('motion.import')}
        </button>
        <button type="button" className={BTN_SM} data-motion-render onClick={() => void renderProject()} disabled={Boolean(busy) || missing} title={t('motion.engine')}>
          <Play size={12} />{t('motion.engine')}
        </button>
        <button type="button" className={BTN_SM} data-motion-sync onClick={() => void syncOnce(false)} disabled={Boolean(busy) || missing} title={t('motion.syncHint')}>
          {busy === t('motion.syncing') ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}{t('motion.sync')}
        </button>
        <button type="button" className={`${BTN_SM} ${aiOpen ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`} data-motion-ai onClick={() => setAiOpen(!aiOpen)} title={t('motion.ai')}>
          <Sparkles size={12} />{t('motion.ai')}
        </button>
        <button type="button" className={BTN_SM} data-motion-start onClick={() => void start()} disabled={Boolean(busy) || missing || attached} title={t('motion.start')}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Plug size={12} />}{t('motion.start')}
        </button>
        <span className="min-w-0 flex-1" />
        <span data-motion-state title={statusText} className="flex shrink-0 items-center gap-1 text-[10px] text-[var(--text-faint)]">
          <span className={`h-[6px] w-[6px] rounded-full ${attached ? 'bg-[var(--accent)]' : missing ? 'bg-[#d9534f]' : status?.running ? 'bg-[#e0a13a]' : 'bg-[var(--text-faint)]'}`} />
          {statusText}
        </span>
        {/* 这一页对着工程里的一条动效时，把是哪一条写出来；双击时间轴上那条片段也会落到这里 */}
        {motionId ? (
          <span data-motion-bound className="ml-1 max-w-[180px] shrink-0 truncate rounded-[4px] bg-[var(--bg-hover)] px-1 py-0.5 text-[10px] text-[var(--text-muted)]" title={t('motion.boundHint')}>
            {t('motion.bound').replace('{id}', motionId)}
          </span>
        ) : null}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="relative min-h-0 min-w-0 flex-1">
          {/* 这一块就是 BAE 的位置：它报给主进程，由 bae-host 把 BAE 的主窗口挂在这上面 */}
          <div ref={slotRef} data-motion-slot className="absolute inset-0" aria-hidden={attached} />
          {!attached ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--bg-panel)] px-8 text-center">
              <Film size={40} className="text-[var(--text-faint)]" />
              <div className="text-[14px] font-semibold text-[var(--text)]">{missing ? t('motion.notInstalledTitle') : t('motion.welcomeTitle')}</div>
              <div className="max-w-[440px] text-[12px] leading-5 text-[var(--text-muted)]">
                {missing ? t('motion.notInstalledBody').replace('{dir}', status?.dir ?? '') : t('motion.welcomeBody')}
              </div>
              {!missing ? (
                <button type="button" className={BTN_PRIMARY} data-motion-start onClick={() => void start()} disabled={Boolean(busy)}>
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}{t('motion.start')}
                </button>
              ) : null}
              {status?.mcp ? <div className="text-[11px] text-[var(--text-faint)]">{t('motion.mcpReady').replace('{port}', String(status.mcp.port ?? ''))}</div> : null}
            </div>
          ) : null}
        </div>

        {/* AI 搭动效：BAE 的 MCP（217 个工具）。它是 HTML，画不到 BAE 原生窗口上面，
            所以做成槽位右边的一列（开它时槽位变窄，BAE 跟着让开），而不是浮在 BAE 身上 */}
        {aiOpen ? (
          <aside data-motion-ai-panel className="flex w-[380px] shrink-0 flex-col overflow-auto border-l border-[var(--dock-line)] bg-[var(--bg-panel)]">
            <div className="flex items-center gap-1.5 border-b border-[var(--dock-line)] px-3 py-2 text-[12px] font-semibold text-[var(--text)]">
              <Sparkles size={13} />{t('motion.aiTitle')}
              <span className="min-w-0 flex-1" />
              <button type="button" onClick={() => setAiOpen(false)} className="rounded px-1 text-[var(--text-faint)] hover:text-[var(--text)]">✕</button>
            </div>
            <div className="flex flex-col gap-2 p-3">
              <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('motion.titleText')} data-motion-title
                className="h-[28px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]" />
              <input value={subtitle} onChange={(event) => setSubtitle(event.target.value)} placeholder={t('motion.subText')} data-motion-sub
                className="h-[28px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]" />
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={BTN} data-motion-probe onClick={() => void probe()} disabled={Boolean(busy) || !status?.mcp}>
                  <Plug size={13} />{t('motion.probe')}
                </button>
                <button type="button" className={BTN} data-motion-config onClick={() => void writeConfig()} disabled={!status?.mcp}>
                  {copied ? <Check size={13} /> : <Copy size={13} />}{t('motion.mcpConfig')}
                </button>
                <button type="button" className={BTN} data-motion-ask-chat onClick={() => void askChat()} disabled={Boolean(busy)}>
                  <MessageSquarePlus size={13} />{t('motion.askChat')}
                </button>
                <button type="button" className={BTN} data-motion-recipe onClick={() => void titleRecipe()} disabled={Boolean(busy) || !status?.mcp}>
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}{t('motion.recipe')}
                </button>
              </div>
              <pre data-motion-ai-out className="max-h-[190px] overflow-auto whitespace-pre-wrap break-words rounded-[6px] bg-[var(--bg-hover)] p-2 text-[11px] leading-4 text-[var(--text-muted)]">
                {aiText || t('motion.aiHint')}
              </pre>
              <label className="flex items-start gap-1.5 text-[11px] leading-4 text-[var(--text-faint)]">
                <input type="checkbox" data-motion-prewarm checked={prewarm} onChange={(event) => togglePrewarm(event.target.checked)} className="mt-[2px]" />
                <span>{t('motion.prewarmHint')}</span>
              </label>
              <label className="flex items-start gap-1.5 text-[11px] leading-4 text-[var(--text-faint)]">
                <input type="checkbox" data-motion-sync-auto checked={syncAuto} onChange={(event) => toggleSyncAuto(event.target.checked)} className="mt-[2px]" />
                <span>{t('motion.syncAutoHint')}</span>
              </label>
            </div>
          </aside>
        ) : null}
      </div>

      {busy && !attached ? (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-[6px] bg-black/70 px-2 py-1 text-[11px] text-white/90">{busy}</div>
      ) : null}
    </div>
  );
}
