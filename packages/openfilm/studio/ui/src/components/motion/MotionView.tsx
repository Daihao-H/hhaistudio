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
import { ArrowLeft, Check, Copy, Film, Home, Loader2, MessageSquarePlus, Play, Plug, RefreshCw, Sparkles, Trash2, Upload, Wand2 } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { regionRef } from '@/lib/studio-refs';
import { MotionStream, type RegionResult } from './MotionStream';
import { setMotionMenu, type MotionMenu } from './motionMenu';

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
  /** 打过 HHAIStudio 原生工具条补丁的 BAE 正在跑（六枚按钮已在 BAE 工具条里） */
  nativeTools?: boolean;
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
  /** 无窗口帧流：BAE 不开窗口，画面由页里的 canvas 贴、输入回注（见 MotionStream） */
  streamOpen?: (opts: { width?: number; height?: number; fps?: number; project?: string }) => Promise<{ ok: boolean; url?: string; width?: number; height?: number; error?: string }>;
  streamState?: () => Promise<{ url: string; width: number; height: number; running: boolean } | null>;
  streamInput?: (events: unknown[]) => Promise<{ ok: boolean }>;
  streamResize?: (asked: { width: number; height: number; scale?: number }) => Promise<{ ok: boolean }>;
  streamCommand?: (id: string, params?: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  /** BAE 自己注册的菜单树（真内嵌时它没有系统菜单栏，交给软件自己的菜单栏画） */
  streamMenu?: () => Promise<{ ok: boolean; menus?: MotionMenu[]; error?: string }>;
  streamClose?: () => Promise<BaeState>;
  onChange: (listener: (event: { type: string; action?: string }) => void) => () => void;
}

const bridge = (): BaeBridge | null => (window as unknown as { openfilmNative?: { bae?: BaeBridge } }).openfilmNative?.bae ?? null;

/** 工程自己的动效（主进程 src/motion-store.mjs）：存在 .film/motion/<id>.bae，跟着 Project.hgc 一起存。 */
interface MotionBridge {
  list: () => Promise<{ ok: boolean; items?: { id: string; bytes: number; at: string }[]; error?: string }>;
  create: (projectId?: string) => Promise<{ ok: boolean; id?: string; error?: string }>;
  open: (id: string, projectId?: string, opts?: { overwrite?: boolean }) => Promise<{ ok: boolean; id?: string; file?: string; state?: string; recovered?: boolean; pendingWork?: boolean; baseSha?: string | null; error?: string }>;
  store: (id: string, projectId?: string, opts?: { expectedBaseSha?: string; force?: boolean }) => Promise<{ ok: boolean; bytes?: number; revision?: number; baseSha?: string; conflict?: boolean; error?: string }>;
  render: (opts: { id: string; comp?: string; resolution?: string; projectId?: string }) => Promise<{ ok: boolean; out?: string; comp?: string; ms?: number; error?: string }>;
  discard: (id: string, projectId?: string) => Promise<{ ok: boolean; error?: string }>;
  remove: (id: string, projectId?: string) => Promise<{ ok: boolean; revision?: number; error?: string }>;
}

const motionBridge = (): MotionBridge | null =>
  (window as unknown as { openfilmNative?: { motion?: MotionBridge } }).openfilmNative?.motion ?? null;

const normBaePath = (p: string) => p.replace(/\\/g, '/').toLowerCase();

/** 在 BAE 里执行一段脚本：script_run 外层 ok 恒 true，必须解析内层 output.error / output.result。 */
async function runBaeScript(bae: BaeBridge, source: string): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  const answer = await bae.mcp('script_run', { source }).catch((e: unknown) => ({ ok: false, text: '', error: e instanceof Error ? e.message : String(e) }));
  if (!answer.ok) return { ok: false, error: answer.error || '' };
  if (answer.text) {
    try {
      const parsed = JSON.parse(answer.text) as { output?: { result?: unknown; error?: unknown } };
      if (parsed?.output?.error) return { ok: false, error: String(parsed.output.error), result: undefined };
      return { ok: true, result: parsed?.output?.result };
    } catch { /* 非 JSON 文本也算成功 */ }
  }
  return { ok: true };
}

/** script_services 的 openProject post 桥：投递到主窗口执行（无窗口脚本引擎的 app.open 不可用）。 */
const postOpenScript = (argsObj: Record<string, unknown>) => {
  const inner = JSON.stringify({ op: 'post', args: { op: 'openProject', args: argsObj } });
  return `__host("application", ${JSON.stringify(inner)});`;
};

/** 让已经挂着的 BAE 打开工作副本（新动效先 how:new 再另存落盘；已有动效 how:open 带 changes:discard 跳过确认框）。 */
async function openWorkFileInBae(bae: BaeBridge, madeFileRaw: string, isNew: boolean, isLive: () => boolean): Promise<{ ok: boolean; error?: string }> {
  const madeFile = madeFileRaw.replace(/\\/g, '/');
  const wait = (ms: number) => new Promise<void>((done) => { window.setTimeout(done, ms); });
  let opened = false;
  let lastError = '';
  if (isNew) {
    const newPost = postOpenScript({ how: 'new' });
    for (let tries = 0; tries < 40 && isLive(); tries += 1) {
      const r = await runBaeScript(bae, newPost);
      if (r.ok) { opened = true; break; }
      lastError = r.error ?? '';
      await wait(500);
    }
    if (opened && isLive()) {
      await wait(1500);
      opened = false;
      const saveScript = `app.project.save(new File(${JSON.stringify(madeFile)}));`;
      for (let tries = 0; tries < 30 && isLive(); tries += 1) {
        const r = await runBaeScript(bae, saveScript);
        if (r.ok) {
          for (let probe = 0; probe < 24 && isLive(); probe += 1) {
            await wait(500);
            const ex = await runBaeScript(bae, `new File(${JSON.stringify(madeFile)}).exists`);
            if (ex.ok && ex.result === true) { opened = true; break; }
          }
          if (opened) break;
          lastError = 'save file not found after project.save';
        } else {
          lastError = r.error || lastError;
        }
        await wait(500);
      }
    }
  } else {
    const openPost = postOpenScript({ how: 'open', path: madeFile });
    for (let tries = 0; tries < 40 && isLive(); tries += 1) {
      const r = await runBaeScript(bae, openPost);
      if (r.ok) { opened = true; break; }
      lastError = r.error ?? '';
      await wait(500);
    }
    if (opened && isLive()) await wait(1500);
  }
  return { ok: opened, error: lastError };
}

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
  /** 所属工程 id：存与渲都绑定这个工程，中途切工程则拒绝继续，防串工程 */
  projectId?: string | null;
}

const BTN = 'flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50';
/** 顶部那条 26px 细带里的按钮：比工具栏按钮再小一号，只占一条，不抢 BAE 的地方 */
const BTN_SM = 'flex h-[22px] shrink-0 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50';
const BTN_PRIMARY = 'flex h-[28px] shrink-0 items-center gap-1.5 rounded-[7px] border border-[var(--border)] bg-[var(--accent)] px-3 text-[12px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60';

export function MotionView({ shown, onPlaceOnTimeline, onSyncMotion, onNotice, onError, motionId = null, onMotionChange, onPlaceMotion, projectId = null }: MotionViewProps) {
  const t = useT();
  /* contextBridge 每次读 window.openfilmNative.bae 都给一个新的代理对象（身份每次都变）：放进 state 只取一次。
     否则每次重渲染都把下面那些 effect 的依赖判成「变了」→ 清理再重跑，进页时的「打开→摆位→显示」永远走不完
     （1.1.45 装机实测：进程起来了、attach 不上、一片「未启动」）。 */
  const [bae] = React.useState<BaeBridge | null>(() => bridge());
  /* 工程自己的动效桥（只在桌面端有；网页版没有就是 null） */
  const [store] = React.useState<MotionBridge | null>(() => motionBridge());
  /* 这一页现在对着的那一条动效：工作副本的文件位置，和进页时它的记号（离开时比这个决定要不要重渲） */
  const boundRef = React.useRef<{ id: string; projectId: string | null; file: string; stamp: string; baseSha: string | null } | null>(null);
  const slotRef = React.useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = React.useState<BaeState | null>(null);
  /* 内嵌流（无窗口）：开着时 BAE 不出现原生窗口，画面由页里的 canvas 贴、输入回注；
     原生挂接（bae-host 把 BAE 主窗口 SetParent 到这一块）整条停用。 */
  const [streamOn, setStreamOn] = React.useState(false);
  const streamOnRef = React.useRef(false);
  React.useEffect(() => { streamOnRef.current = streamOn; }, [streamOn]);
  /* 流模式下挂接的工作副本路径；随 streamOpen 传给 BAE，后到则补投 file.open_project。 */
  const [streamProject, setStreamProject] = React.useState<string | null>(null);
  /* BAE Home 覆盖层当前是否开着（来自 /ui/state.home），驱动顶栏「首页/返回」按钮。 */
  const [homeOpen, setHomeOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [aiOpen, setAiOpen] = React.useState(false);
  const [aiText, setAiText] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [subtitle, setSubtitle] = React.useState('');
  const [aiPrompt, setAiPrompt] = React.useState('');
  /* 检测到未同步草稿时的二选一提示（画在 AI 抽屉里，避免被原生 BAE 子窗口盖住） */
  const [draftBar, setDraftBar] = React.useState<{ id: string; message: string } | null>(null);
  const [rebindTick, setRebindTick] = React.useState(0);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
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
  const onNoticeRef = React.useRef(onNotice);
  React.useEffect(() => { onNoticeRef.current = onNotice; }, [onNotice]);
  const tRef = React.useRef(t);
  React.useEffect(() => { tRef.current = t; }, [t]);
  const projectIdRef = React.useRef<string | null>(projectId);
  React.useEffect(() => { projectIdRef.current = projectId; }, [projectId]);
  const toolbarHandlerRef = React.useRef<((action: string) => void) | null>(null);

  React.useEffect(read, [read]);
  React.useEffect(() => (bae ? bae.onChange((ev) => {
    if (ev?.type === 'closed') { openOnceRef.current = null; boundRef.current = null; }
    if (ev?.type === 'toolbar' && ev.action) { toolbarHandlerRef.current?.(ev.action); return; }
    read();
  }) : undefined), [bae, read]);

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
    /* 内嵌流开着时 BAE 没有窗口可摆：别去动原生挂接 */
    if (streamOnRef.current) return;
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
   * onlyIfChanged：自动档用 —— 记号没变才允许静默返回；一旦真去存/渲失败（磁盘满、渲染器退出、工作副本丢失等），
   * 一律报错给用户并置 `unsynced`（保留草稿、界面出现「未同步 · 重试」），绝不把失败吞掉让人误以为已保存。
   */
  const [unsynced, setUnsynced] = React.useState(false);
  const syncInFlightRef = React.useRef(false);
  const onPlaceMotionRef = React.useRef(onPlaceMotion);
  React.useEffect(() => { onPlaceMotionRef.current = onPlaceMotion; }, [onPlaceMotion]);
  const onSyncMotionRef = React.useRef(onSyncMotion);
  React.useEffect(() => { onSyncMotionRef.current = onSyncMotion; }, [onSyncMotion]);
  const syncOnce = React.useCallback(async (onlyIfChanged: boolean, force = false) => {
    if (!bae || syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    const prefix = onlyIfChanged ? tRef.current('motion.autoSyncPrefix') : '';
    try {
    /* 对着工程里的一条动效时走这条：工作副本 → .film/motion（连同 Project.hgc 一起存）→ 重渲到 assets/motion */
    const bound = boundRef.current;
    if (bound && store) {
      setBusy(tRef.current('motion.syncing'));
      try {
        const mark = await bae.stamp(bound.file).catch(() => ({ ok: false } as const));
        if (!mark.ok) {
          setUnsynced(true);
          onErrorRef.current?.(`${prefix}${tRef.current('motion.stampFailed')}`);
          return;
        }
        const stamp = String(mark.stamp ?? '');
        if (onlyIfChanged && stamp && stamp === bound.stamp) return;
        const saved = await store.store(bound.id, projectIdRef.current ?? undefined, { expectedBaseSha: bound.baseSha ?? undefined, force });
        if (!saved.ok) {
          setUnsynced(true);
          if (saved.conflict) setAiOpen(true);
          onErrorRef.current?.(saved.conflict
            ? `${prefix}${saved.error ?? tRef.current('motion.conflictError')}`
            : `${prefix}${tRef.current('motion.saveStepFailed').replace('{error}', saved.error ?? tRef.current('motion.saveFailed'))}`);
          return;
        }
        const done = await store.render({ id: bound.id, projectId: projectIdRef.current ?? undefined });
        if (!done.ok || !done.out) {
          setUnsynced(true);
          onErrorRef.current?.(`${prefix}${tRef.current('motion.renderStepFailed').replace('{error}', done.error ?? '')}`);
          return;
        }
        const added = onPlaceMotionRef.current ? await onPlaceMotionRef.current(bound.id) : 0;
        bound.stamp = stamp;
        if (saved.baseSha) bound.baseSha = saved.baseSha;
        setUnsynced(false);
        onNoticeRef.current?.((added > 0 ? tRef.current('motion.syncedNew') : tRef.current('motion.synced'))
          .replace('{name}', done.comp ?? '')
          .replace('{ms}', (done.ms ?? 0).toFixed(0)));
      } catch (error) {
        setUnsynced(true);
        onErrorRef.current?.(`${prefix}${tRef.current('motion.renderStepFailed').replace('{error}', error instanceof Error ? error.message : String(error))}`);
      } finally { setBusy(null); }
      return;
    }
    const now = await bae.active().catch(() => ({ ok: false } as const));
    const project = now.ok ? String(now.project ?? '') : '';
    if (!project) {
      // 离开页时 BAE 里根本没开工程，没有草稿要丢：自动档不吵人，手动点「同步」才提示。
      if (!onlyIfChanged) onErrorRef.current?.(tRef.current('motion.noProject'));
      return;
    }
    const mark = await bae.stamp(project).catch(() => ({ ok: false } as const));
    const stamp = mark.ok ? String(mark.stamp ?? '') : '';
    const base = baseRef.current;
    if (onlyIfChanged && base && base.project === project && base.stamp === stamp) return;
    setBusy(tRef.current('motion.syncing'));
    try {
      const done = await bae.sync({ project, ext: 'mp4' });
      if (!done.ok || !done.out) {
        setUnsynced(true);
        onErrorRef.current?.(`${prefix}${tRef.current('motion.renderStepFailed').replace('{error}', done.error ?? '')}`);
        return;
      }
      const added = await onSyncMotionRef.current([done.out]);
      baseRef.current = { project, stamp };
      setUnsynced(false);
      onNoticeRef.current?.((added > 0 ? tRef.current('motion.syncedNew') : tRef.current('motion.synced'))
        .replace('{name}', done.comp ?? '')
        .replace('{ms}', (done.ms ?? 0).toFixed(0)));
    } catch (error) {
      setUnsynced(true);
      onErrorRef.current?.(`${prefix}${tRef.current('motion.renderStepFailed').replace('{error}', error instanceof Error ? error.message : String(error))}`);
    } finally { setBusy(null); }
    } finally { syncInFlightRef.current = false; }
  }, [bae, store]);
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
  /** 去重后的 open / hide：进页和绑定两条路径共用同一个在飞的 open Promise；离开只发一次 hide IPC（#10） */
  const openOnceRef = React.useRef<Promise<BaeState> | null>(null);
  const hiddenRef = React.useRef(false);
  const frameRectRef = React.useRef(frameRect);
  React.useEffect(() => { frameRectRef.current = frameRect; }, [frameRect]);
  const ensureOpen = React.useCallback((): Promise<BaeState> => {
    if (!openOnceRef.current) {
      openOnceRef.current = bae ? bae.open().catch((err) => { openOnceRef.current = null; throw err; }) : Promise.resolve(null as unknown as BaeState);
    }
    return openOnceRef.current;
  }, [bae]);
  const hideOnce = React.useCallback(() => {
    if (!bae || hiddenRef.current) return;
    hiddenRef.current = true;
    void bae.hide().then((next) => setStatus(next), () => {}).catch(() => {});
  }, [bae]);

  /** 内嵌流开关：开之前先把原生那份收起来（同一份状态目录不抢），关掉再让原生挂接回来 */
  const toggleStream = React.useCallback(async () => {
    if (!bae) return;
    if (!streamOnRef.current) {
      try { await bae.hide(); } catch { /* 没挂着就没什么可收的 */ }
      setStreamOn(true);
    } else {
      setStreamOn(false);
      setHomeOpen(false);
      setStreamProject(null);
      try { await bae.streamClose?.(); } catch { /* 已经退了 */ }
    }
  }, [bae]);

  /** 内嵌流：调后端 motion.show_home 切到 BAE 首页覆盖层 / 返回当前工程。 */
  const goHome = React.useCallback((open: boolean) => {
    if (!bae?.streamCommand) return;
    setHomeOpen(open);
    void bae.streamCommand('motion.show_home', { open }).catch(() => {});
  }, [bae]);

  /* 真内嵌时 BAE 没有系统菜单栏：把它的菜单树搬进软件自己的菜单栏（它自己那棵在 /ui/menu，
     每 1.5 秒对一次，这样「撤销可用」「勾选态」这些跟着状态走）。 */
  React.useEffect(() => {
    if (!streamOn || !shown || !bae?.streamMenu) { setMotionMenu([]); return undefined; }
    let live = true;
    const pull = async () => {
      try {
        const answer = await bae.streamMenu?.();
        if (live && answer?.ok && Array.isArray(answer.menus)) setMotionMenu(answer.menus);
      } catch { /* 流刚起/刚退，下一轮再对 */ }
    };
    void pull();
    const timer = window.setInterval(() => { void pull(); }, 1500);
    return () => { live = false; window.clearInterval(timer); setMotionMenu([]); };
  }, [streamOn, shown, bae]);

  React.useEffect(() => {
    if (!bae) return undefined;
    if (!shown) { hideOnce(); return undefined; }
    hiddenRef.current = false;
    let live = true;
    const enter = async () => {
      try {
        /* 内嵌流开着：不开原生窗口、不挂接（画面走 MotionStream） */
        if (streamOnRef.current) return;
        const opened = await ensureOpen();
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
        const rect = frameRectRef.current();
        if (rect) await bae.frame(rect);
        if (!live) return;
        const on = await bae.show();
        if (live) { hiddenRef.current = false; setStatus(on); }
      } catch (error) {
        if (live) onErrorRef.current?.(error instanceof Error ? error.message : String(error));
      }
    };
    void enter();
    return () => {
      live = false;
      hideOnce();
      if (autoRef.current) void syncRef.current(true).catch((error: unknown) => onErrorRef.current?.(error instanceof Error ? error.message : String(error)));
    };
  }, [bae, shown, ensureOpen, hideOnce, streamOn]);

  /**
   * 这一页对着工程里的一条动效：把工程里存的那份镜像成工作副本（未同步草稿受保护不被覆盖），再让<b>已经挂着的那个 BAE</b>
   * 在自己窗口里打开这一份工作副本（走它的 MCP `script_run` → script_services `openProject` post 桥）。
   * #10：切走只藏 BAE，切回若同一工程同一动效仍在 BAE 里开着就直接复用内存中的工程，不重新 open 磁盘文件，保住未保存的修改。
   */
  React.useEffect(() => {
    if (!bae || !store) return undefined;
    if (!shown || !motionId) return undefined;
    let live = true;
    const bind = async () => {
      setBusy(tRef.current('motion.binding'));
      try {
        const curPid = projectIdRef.current ?? null;
        const prev = boundRef.current;
        if (prev && prev.id === motionId && prev.projectId === curPid) {
          const activeNow = await bae.active().catch(() => null);
          if (!live) return;
          if (activeNow?.ok && activeNow.project && normBaePath(String(activeNow.project)) === normBaePath(prev.file)) {
            return;
          }
        }
        const made = await store.open(motionId, projectIdRef.current ?? undefined);
        if (!made.ok || !made.file) throw new Error(made.error ?? tRef.current('motion.bindFailed'));
        if (!live) return;
        if (made.recovered) {
          setDraftBar({ id: motionId, message: tRef.current('motion.draftKept') });
          setAiOpen(true);
        }
        /* 内嵌流：不开原生窗口、不走 MCP 挂接；工程路径交给 MotionStream 随流打开。 */
        if (streamOnRef.current) {
          setStreamProject(made.file);
          if (!live) return;
          boundRef.current = { id: motionId, projectId: curPid, file: made.file, stamp: '', baseSha: made.baseSha ?? null };
          return;
        }
        await ensureOpen();
        if (!live) return;
        const opened = await openWorkFileInBae(bae, made.file, made.state === 'empty', () => live);
        if (!live) return;
        if (!opened.ok) { onErrorRef.current?.(opened.error || tRef.current('motion.bindFailed')); return; }
        const mark = await bae.stamp(made.file);
        if (!live) return;
        boundRef.current = { id: motionId, projectId: curPid, file: made.file, stamp: mark.ok ? String(mark.stamp ?? '') : '', baseSha: made.baseSha ?? null };
      } catch (error) {
        if (live) onErrorRef.current?.(error instanceof Error ? error.message : String(error));
      } finally { if (live) setBusy(null); }
    };
    void bind();
    return () => { live = false; };
  }, [bae, store, shown, motionId, ensureOpen, rebindTick]);

  /* #02 草稿冲突二选一：保留草稿直接关掉提示即可（草稿已被自动保留并打开）；显式点覆盖才用工程存档覆盖工作副本 */
  const overwriteDraft = React.useCallback(async () => {
    if (!store || !draftBar) return;
    setBusy(tRef.current('motion.binding'));
    try {
      const r = await store.open(draftBar.id, projectIdRef.current ?? undefined, { overwrite: true });
      if (!r.ok) { onErrorRef.current?.(r.error ?? tRef.current('motion.bindFailed')); return; }
      boundRef.current = null;
      setDraftBar(null);
      setUnsynced(false);
      setRebindTick((n) => n + 1);
    } finally { setBusy(null); }
  }, [store, draftBar]);

  /* #06 removeMotion 的 UI 入口（二次点击确认，不等同于丢弃草稿）：后端把删除工作副本字节归档保留 */
  React.useEffect(() => {
    if (!confirmRemove) return undefined;
    const timer = window.setTimeout(() => setConfirmRemove(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmRemove]);
  const removeCurrent = React.useCallback(async () => {
    if (!store || !motionId) return;
    if (!confirmRemove) { setConfirmRemove(true); return; }
    setConfirmRemove(false);
    setBusy(tRef.current('motion.removing'));
    try {
      const r = await store.remove(motionId, projectIdRef.current ?? undefined);
      if (!r.ok) { onErrorRef.current?.(r.error ?? tRef.current('motion.removeFailed')); return; }
      boundRef.current = null;
      setDraftBar(null);
      setUnsynced(false);
      onMotionChange?.(null);
      onNoticeRef.current?.(tRef.current('motion.removed'));
    } finally { setBusy(null); }
  }, [store, motionId, confirmRemove, onMotionChange]);

  /** 新建一条动效：只在工程里占一个编号，工程由 BAE 在工作副本里建（用户不用看见任何 .bae 文件）。 */
  const createMotion = React.useCallback(async () => {
    if (!store) { onErrorRef.current?.(tRef.current('motion.noBridge')); return; }
    setBusy(tRef.current('motion.creating'));
    try {
      const made = await store.create(projectIdRef.current ?? undefined);
      if (!made.ok || !made.id) { onErrorRef.current?.(made.error ?? tRef.current('motion.createFailed')); return; }
      boundRef.current = null;
      onMotionChange?.(made.id);
    } finally { setBusy(null); }
  }, [store, onMotionChange]);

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
    setBusy(tRef.current('motion.starting'));
    try {
      openOnceRef.current = bae.open();
      const next = await openOnceRef.current;
      setStatus(next);
      await new Promise((done) => { window.requestAnimationFrame(() => done(null)); });
      const rect = frameRectRef.current();
      if (rect) await bae.frame(rect);
      const on = await bae.show();
      hiddenRef.current = false;
      setStatus(on);
    } catch (error) {
      openOnceRef.current = null;
      onErrorRef.current?.(error instanceof Error ? error.message : String(error));
    } finally { setBusy(null); }
  }, [bae]);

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
   * 「AI 搭动效」直接由 HHAIStudio 内部智能体控制 BAE：
   * 把需求组装成带 BAE 工具约束的指令，通过 studioHost.ask({ autoSend: true }) 直接发给内置聊天执行（聊天面板自动打开并开始跑）。
   * 内置 Pi 就绪（账户或自带 Key 已连接）时优先指定内置 `openfilm`（它已内置 bae_tools / bae_call 原生工具直连 BAE）；
   * 内置模型未连接时回退到当前已就绪的聊天智能体（同样挂载 BAE MCP / hhai-bae）。不弹「写出 MCP 配置」让用户自己接外部 AI。
   */
  const askAgent = React.useCallback(async () => {
    const main = title.trim() || t('motion.placeholderTitle');
    const sub = subtitle.trim() || t('motion.placeholderSub');
    const goal = aiPrompt.trim() || t('motion.defaultAgentGoal').replace('{title}', main).replace('{sub}', sub);
    const text = t('motion.agentPrompt').replace('{goal}', goal);
    if (!studioHost?.ask) {
      try { await navigator.clipboard.writeText(text); onNotice?.(t('motion.askCopied')); } catch { setAiText(text); }
      return;
    }
    let ownId: 'openfilm' | 'byok' | undefined;
    try {
      const roster = (await studioHost.agents?.list()) ?? [];
      const ready = roster.find((a) => (a.id === 'openfilm' || a.id === 'byok') && a.shown && (a.status === 'ready' || a.status === 'checking' || a.status === 'waiting'));
      if (ready && (ready.id === 'openfilm' || ready.id === 'byok')) ownId = ready.id;
    } catch { /* 取不到名单时用聊天当前已选智能体 */ }
    studioHost.ask({ text, refs: [], autoSend: true, ...(ownId ? { agent: ownId } : {}) });
    onNotice?.(ownId ? t('motion.agentStartedOwn') : t('motion.agentStarted'));
  }, [aiPrompt, title, subtitle, t, onNotice]);

  /** 框选局部：框内图层 + 裁图作为对话引用挂进 AI 消息，并打开 AI 面板。 */
  const onRegionSelect = React.useCallback((result: RegionResult) => {
    setAiOpen(true);
    const stage = result.comp ? { w: result.comp.width, h: result.comp.height } : { w: 0, h: 0 };
    const ref = regionRef(projectIdRef.current ?? '', 0, result.box, {
      clipIds: result.layers.map((l) => l.id),
      texts: result.layers.map((l) => l.name),
    }, stage);
    /* 动效流没有主胶片 iframe，host 截不到 viewer 帧；裁图已在前端本地生成，直接用 src，不带 viewer，避免宿主把整张 image 丢掉。 */
    ref.image = result.image ? { src: result.image, crop: result.box, stage } : { crop: result.box, stage };
    studioHost?.refer?.(ref);
    if (result.layers.length > 0) {
      onNoticeRef.current?.(`已框选 ${result.layers.length} 个图层，可在对话里描述要改的局部`);
    }
  }, []);

  /** 备选：只预填进内置聊天，由用户自己改两句再按发送 */
  const askPrefill = React.useCallback(() => {
    const main = title.trim() || t('motion.placeholderTitle');
    const sub = subtitle.trim() || t('motion.placeholderSub');
    const text = t('motion.askPrompt').replace('{title}', main).replace('{sub}', sub);
    if (studioHost?.ask) { studioHost.ask({ text, refs: [] }); onNotice?.(t('motion.askedChat')); return; }
    void navigator.clipboard.writeText(text).then(() => onNotice?.(t('motion.askCopied'))).catch(() => setAiText(text));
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

  /* BAE 原生工具条上那六枚按钮点下来时，复用页面里同一套动作函数（不另写第二套逻辑） */
  React.useEffect(() => {
    toolbarHandlerRef.current = (action: string) => {
      switch (action) {
        case 'create': void createMotion(); break;
        case 'import': void pick(); break;
        case 'render': void renderProject(); break;
        case 'sync': void syncOnce(false); break;
        case 'ai': setAiOpen((open) => !open); break;
        case 'start': void start(); break;
        default: break;
      }
    };
    return () => { toolbarHandlerRef.current = null; };
  }, [createMotion, pick, renderProject, syncOnce, start]);

  if (!bae) {
    return (
      <div data-studio-motion className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-[var(--bg-panel)] p-8 text-center text-[13px] text-[var(--text-muted)]">
        {t('motion.noBridge')}
      </div>
    );
  }

  const attached = Boolean(status?.attached);
  const missing = Boolean(status && !status.ready);
  /* 打过补丁的 BAE 工具条已原生画好六枚按钮：HTML 那条 26px 细带整根撤掉，让 BAE 从页面最顶上一直占到最底下。
     BAE 未启动/未在跑时保留细带，保证随时有一个能点的「启动」入口。 */
  const nativeBar = Boolean(status?.nativeTools && status?.running && !streamOn);
  /* 状态只在这条细带右端用一个圆点加一小段字说，不再占一行 */
  const statusText = missing ? t('motion.notInstalled') : attached ? t('motion.embedded') : status?.running ? t('motion.startingShort') : t('motion.idle');

  return (
    <div data-studio-motion data-native-bar={nativeBar ? '1' : '0'} className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-panel)]">
      {!nativeBar ? (
      <div data-motion-html-bar className="flex h-[26px] shrink-0 items-center gap-px border-b border-[var(--dock-line)] pl-1 pr-1.5">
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
        {/* 内嵌流：BAE 不开窗口，画面贴在下面这块里，软件自己的顶栏菜单不再被盖住 */}
        <button
          type="button"
          className={`${BTN_SM} ${streamOn ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}
          data-motion-stream-toggle
          onClick={() => void toggleStream()}
          disabled={missing}
          title={t('motion.streamHint')}
        >
          <Plug size={12} />{t('motion.stream')}
        </button>
        {/* 内嵌流：进 BAE 首页覆盖层 / 从首页返回当前工程 */}
        {streamOn && !homeOpen ? (
          <button type="button" className={BTN_SM} data-motion-home onClick={() => goHome(true)} title={t('motion.home')}>
            <Home size={12} />{t('motion.home')}
          </button>
        ) : null}
        {streamOn && homeOpen ? (
          <button type="button" className={BTN_SM} data-motion-back onClick={() => goHome(false)} title={t('motion.backHome')}>
            <ArrowLeft size={12} />{t('motion.backHome')}
          </button>
        ) : null}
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
      ) : null}

      {/* 原生补丁版正在跑时，那六枚按钮由 BAE 自己画在它的工具条里；这里只留「内嵌流」这一个开关 */}
      {nativeBar ? (
        <div data-motion-html-bar data-motion-html-bar-stream className="flex h-[26px] shrink-0 items-center gap-px border-b border-[var(--dock-line)] pl-1 pr-1.5">
          <button
            type="button"
            className={BTN_SM}
            data-motion-stream-toggle
            onClick={() => void toggleStream()}
            disabled={missing}
            title={t('motion.streamHint')}
          >
            <Plug size={12} />{t('motion.stream')}
          </button>
          <span className="min-w-0 flex-1" />
          <span data-motion-state title={statusText} className="flex shrink-0 items-center gap-1 text-[10px] text-[var(--text-faint)]">
            <span className={`h-[6px] w-[6px] rounded-full ${attached ? 'bg-[var(--accent)]' : 'bg-[#e0a13a]'}`} />
            {statusText}
          </span>
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="relative min-h-0 min-w-0 flex-1">
          {/* 这一块就是 BAE 的位置：它报给主进程，由 bae-host 把 BAE 的主窗口挂在这上面 */}
          <div ref={slotRef} data-motion-slot className="absolute inset-0" aria-hidden={attached} />
          {/* 内嵌流：同一块地方换成 canvas，画面从 --ui-stream 取，输入回注 */}
          {streamOn ? <MotionStream bridge={bae} active={shown} projectFile={streamProject ?? undefined} onRegionSelect={onRegionSelect} onHomeChange={setHomeOpen} /> : null}
          {!attached && !streamOn ? (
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
              {draftBar ? (
                <div data-motion-draft-bar className="flex flex-col gap-2 rounded-[6px] border border-[#e0a13a]/60 bg-[var(--bg-hover)] p-2.5 text-[11px] leading-4 text-[var(--text)]">
                  <div className="font-semibold">{t('motion.draftBarTitle')}</div>
                  <div className="text-[var(--text-muted)]">{draftBar.message}</div>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" className={BTN_PRIMARY} data-motion-draft-keep onClick={() => { setDraftBar(null); onNoticeRef.current?.(t('motion.draftKept')); }}>
                      <Check size={12} />{t('motion.draftKeepBtn')}
                    </button>
                    <button type="button" className={BTN_SM} data-motion-draft-overwrite disabled={Boolean(busy)} onClick={() => void overwriteDraft()}>
                      <RefreshCw size={12} />{t('motion.draftOverwriteBtn')}
                    </button>
                  </div>
                </div>
              ) : null}
              {unsynced ? (
                <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[#e0a13a]/50 bg-[var(--bg-hover)] px-2 py-1.5 text-[11px] text-[#e0a13a]">
                  <span>{t('motion.unsyncedBadge')}</span>
                  <button type="button" data-motion-retry className="rounded bg-[#e0a13a]/20 px-1.5 py-0.5 hover:bg-[#e0a13a]/35 disabled:opacity-50" disabled={Boolean(busy)} title={t('motion.retryForceHint')} onClick={() => void syncOnce(false, true)}>
                    <RefreshCw size={11} className="mr-1 inline" />{t('motion.retrySync')}
                  </button>
                </div>
              ) : null}
              <div className="rounded-[6px] bg-[var(--bg-hover)] px-2.5 py-2 text-[11px] leading-4 text-[var(--text-muted)]">{t('motion.aiDirectHint')}</div>
              <textarea value={aiPrompt} onChange={(event) => setAiPrompt(event.target.value)} placeholder={t('motion.aiPromptPlaceholder')} data-motion-ai-prompt rows={3}
                className="w-full resize-y rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1.5 text-[12px] leading-4 text-[var(--text)] outline-none focus:border-[var(--accent)]" />
              <button type="button" className={`${BTN_PRIMARY} w-full justify-center`} data-motion-ask-chat data-motion-agent-send onClick={() => void askAgent()} disabled={Boolean(busy)}>
                <Sparkles size={13} />{t('motion.aiAgentBtn')}
              </button>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={BTN_SM} data-motion-prefill-chat onClick={() => void askPrefill()} disabled={Boolean(busy)} title={t('motion.prefillHint')}>
                  <MessageSquarePlus size={12} />{t('motion.prefillChat')}
                </button>
                <button type="button" className={BTN_SM} data-motion-probe onClick={() => void probe()} disabled={Boolean(busy) || !status?.mcp}>
                  <Plug size={12} />{t('motion.probe')}
                </button>
              </div>
              <div className="mt-1 border-t border-[var(--dock-line)] pt-2 text-[11px] font-medium text-[var(--text-faint)]">{t('motion.recipeFields')}</div>
              <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('motion.titleText')} data-motion-title
                className="h-[28px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]" />
              <input value={subtitle} onChange={(event) => setSubtitle(event.target.value)} placeholder={t('motion.subText')} data-motion-sub
                className="h-[28px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]" />
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={BTN} data-motion-recipe onClick={() => void titleRecipe()} disabled={Boolean(busy) || !status?.mcp}>
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}{t('motion.recipe')}
                </button>
                <button type="button" className={BTN} data-motion-config onClick={() => void writeConfig()} disabled={!status?.mcp} title={t('motion.mcpExternalHint')}>
                  {copied ? <Check size={13} /> : <Copy size={13} />}{t('motion.mcpConfig')}
                </button>
              </div>
              <pre data-motion-ai-out className="max-h-[170px] overflow-auto whitespace-pre-wrap break-words rounded-[6px] bg-[var(--bg-hover)] p-2 text-[11px] leading-4 text-[var(--text-muted)]">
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
              {motionId ? (
                <div className="mt-2 flex items-center justify-between border-t border-[var(--dock-line)] pt-2.5">
                  <span className="text-[11px] text-[var(--text-faint)]">{t('motion.removeHint')}</span>
                  <button type="button" className={BTN_SM} data-motion-remove disabled={Boolean(busy)} onClick={() => void removeCurrent()}>
                    <Trash2 size={12} />{confirmRemove ? t('motion.removeConfirm') : t('motion.removeCurrent')}
                  </button>
                </div>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {unsynced && !aiOpen ? (
        <div className="absolute bottom-3 left-3 z-20 flex items-center gap-2 rounded-[6px] border border-[#e0a13a]/60 bg-black/85 px-2.5 py-1 text-[11px] text-[#ffd58a]">
          <span>{t('motion.unsyncedBadge')}</span>
          <button type="button" data-motion-retry className="rounded bg-[#e0a13a]/25 px-1.5 py-0.5 hover:bg-[#e0a13a]/40" disabled={Boolean(busy)} onClick={() => void syncOnce(false, true)}>
            {t('motion.retrySync')}
          </button>
        </div>
      ) : null}
      {busy && (!attached || nativeBar) ? (
        <div className={`pointer-events-none absolute ${unsynced ? 'bottom-11' : 'bottom-3'} left-3 z-20 rounded-[6px] bg-black/75 px-2 py-1 text-[11px] text-white/90`}>{busy}</div>
      ) : null}
    </div>
  );
}
