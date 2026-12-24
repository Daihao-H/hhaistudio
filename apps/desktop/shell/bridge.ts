/**
 * The window is one page: Studio's editor, and the chat in the column Studio leaves for it. This is what each gets
 * from the other and from the app, in the page:
 *
 *   · window.openfilmHost    Studio's host (its lib/host.ts StudioHost): the window's controls, the chat's column,
 *                            "Reference in chat", Settings → Agents.
 *   · window.openfilmDesktop the chat's bridge (chat/src/app-bridge.ts and lib/desktop-bridge.ts).
 *
 * What only the app can do (the agents, a file on the disk, the window) is the preload's `openfilmNative`
 * (src/preload.cjs). Imported before Studio's modules and the chat's: Studio reads its host as it loads.
 * The runtime channel (CUDA on demand and updates, src/runtime/) is the page's own status card, not Studio's host.
 */
import { flushSync } from 'react-dom';
import { workspaceChatWidth } from 'hhai-studio/studio-ui/lib/workspaces.ts';
import type { CommunityItem, HostAgent, HostAsk, HostComputerSearch, HostProject as Project, HostScreenRecording, HostUpdate, HostUpdateState, StudioCommand, StudioHost, StudioRef, StudioSelection } from 'hhai-studio/studio-ui/lib/host.ts';
import { AgentShadowTap, type AgentShadowEvent, type RawAgentEvent } from 'hhai-studio/studio-ui/lib/agent-shadow.ts';
import type { RuntimeBridge } from './runtime-state.ts';

type Listener<T> = (value: T) => void;
type Stop = () => void;
type Theme = 'light' | 'dark';

interface Native {
  platform: string;
  hello(): Promise<{ flavor: string; version: string; ffmpeg: unknown; chatOpen: boolean; chatWidth: number; chatMin: number; studioMin: number; fullScreen: boolean }>;
  pathForFile(file: File): string;
  revealPath(path: string): Promise<void>;
  pickFolder(options?: { title?: string; button?: string; at?: string }): Promise<string | null>;
  /* 工程文档 .hgc（src/hgc.mjs）：保存记一版 Project.hgc，另存为写一份自带素材的便携文件 */
  document: NonNullable<StudioHost['document']>;
  capture(rect: { x: number; y: number; width: number; height: number }): Promise<string | null>;
  agents: NonNullable<StudioHost['agents']>;
  /* the window's tabs (src/tabs.mjs) */
  tabs: NonNullable<StudioHost['tabs']>;
  /* the stage window (W2, src/main.mjs): the picture alone on a second screen */
  stage: NonNullable<StudioHost['stageWindow']>;
  /* satellite windows (P3, src/main.mjs): one panel alone in a window of its own */
  satellite: NonNullable<StudioHost['satelliteWindow']>;
  /* the screen recorder (src/main.mjs, src/record-worker.mjs): the top bar's record button */
  record: HostScreenRecording;
  /* 本机搜索（src/computer-search.mjs）：放大镜问 es.exe（Everything 的命令行），只回图片 / 音频 / 视频 */
  search: HostComputerSearch;
  /* 提示词优化助手（src/prompt-optimizer.mjs）：本机的模型把一句话改写成更好的提示词 */
  prompt: NonNullable<StudioHost['promptOptimizer']>;
  /* 更新（src/updates.mjs）：设置 → 关于 的检查与顶栏的重启；主进程推状态，页面只读 */
  update: {
    state(): Promise<HostUpdateState>;
    check(): Promise<HostUpdateState>;
    restart(): Promise<{ ok: boolean; error?: string }>;
    onState(listener: Listener<HostUpdateState>): Stop;
  };
  /* CUDA on demand and updates (src/runtime/): the status card's calls */
  runtime: RuntimeBridge;
  localAgents: Record<string, unknown>;
  chat: Record<string, (...args: never[]) => Promise<unknown>>;
  /* the composer's Skills button (src/skills-ipc.mjs) */
  skills: Record<string, (...args: never[]) => Promise<unknown>>;
  prefs: { get(): Promise<AppPrefs>; set(next: Partial<AppPrefs>): Promise<unknown>; onChange(listener: Listener<AppPrefs>): Stop };
  saveLayout(layout: { chatOpen: boolean; chatWidth: number }): void;
  setTheme(theme: Theme): void;
  setLanguage(language: string): void;
  onFullScreen(listener: Listener<boolean>): Stop;
  onToggleChat(listener: Listener<void>): Stop;
  onOpenSettings(listener: Listener<void>): Stop;
  onStudioBrowser(listener: Listener<unknown>): Stop;
  onFfmpeg(listener: Listener<unknown>): Stop;
}

const native = (window as unknown as { openfilmNative: Native }).openfilmNative;
const hello = native.hello();

/** A value that tells its listeners when it changes. */
function signal<T>(value: T) {
  const listeners = new Set<Listener<T>>();
  return {
    get: () => value,
    set(next: T) { value = next; for (const listener of listeners) listener(next); },
    on(listener: Listener<T>): Stop { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
const events = <T,>() => signal<T>(undefined as T);

/* ── the chat's column, left of Studio: open or not, how wide, and the assets drawer over it ── */
const TOP_BAR = 32;
const column = document.getElementById('of-chat')!;
const layout = { open: true, width: 420, min: 340, studioMin: 640, side: 'left' as 'left' | 'right', libraryDock: 'left' as 'left' | 'right' | 'bottom' | 'chat' };
/** the assets open in the column (Studio draws them, above the composer); `bottom`: the composer's height, all the
    chat shows then */
const assets = { open: false, bottom: 120 };
const assetsSignal = signal(false);
const assetsOverlaySignal = signal(false);
const chatOpenSignal = signal(true);

/** The column's width as the window allows it: Studio keeps its least width, the chat its own while it fits. */
let workspaceBounds: { left: number; top: number; width: number; height: number } | null = null;
const shownWidth = () => workspaceBounds && layout.open ? workspaceBounds.width : (layout.open ? workspaceChatWidth(innerWidth, layout.width, layout.min, layout.studioMin) : 0);
const panelState = () => ({ open: layout.open, width: shownWidth(), preferredWidth: layout.width, assets: { open: assets.open && (layout.libraryDock !== 'chat' || layout.open), bottom: assets.bottom } });
const panelListeners = new Set<Listener<ReturnType<typeof panelState>>>();

/** The page shows a project (not a new tab's launcher): only then is there a chat to show. */
const onProject = () => /^\/projects\/[\w-]+/.test(location.pathname);
/** The stage window's page (W2) and a satellite window's (P3): one thing alone, with no chat and no panel. */
export const stageScope = /(?:^|[?&])scope=(?:stage|satellite)(?:&|$)/.test(location.search);
function place() {
  column.hidden = stageScope || !layout.open || !onProject();
  column.style.width = `${shownWidth()}px`;
  column.style.top = `${workspaceBounds?.top ?? TOP_BAR}px`;
  column.style.left = workspaceBounds ? `${workspaceBounds.left}px` : layout.side === 'left' ? '0px' : 'auto';
  column.style.right = workspaceBounds ? 'auto' : layout.side === 'right' ? '0px' : 'auto';
  column.style.bottom = workspaceBounds ? 'auto' : '0px';
  column.style.height = workspaceBounds ? `${workspaceBounds.height}px` : 'auto';
  column.style.borderTopWidth = !workspaceBounds || workspaceBounds.top === TOP_BAR ? '1px' : '0px';
  column.toggleAttribute('data-workspace-bounds', workspaceBounds !== null);
  column.dataset.side = layout.side;
  /* the column never moves or resizes for the assets: the chat shows only its composer then, and the rest of the
     column lets the drawer under it be seen and used (shell.css) */
  const overlay = assets.open && layout.open && layout.libraryDock === 'chat';
  column.toggleAttribute('data-assets-open', overlay);
  assetsOverlaySignal.set(overlay);
  const state = panelState();
  for (const listener of panelListeners) listener(state);
}
addEventListener('resize', place);

function setChatOpen(open: boolean) {
  if (open === layout.open) return;
  layout.open = open;
  flushSync(() => {
    if (!open && assets.open && layout.libraryDock === 'chat') { assets.open = false; assetsSignal.set(false); }
    place();
    chatOpenSignal.set(open);
  });
  native.saveLayout({ chatOpen: layout.open, chatWidth: layout.width });
}
function setChatWidth(width: number, done = false) {
  if (!Number.isFinite(width)) return;
  layout.width = Math.round(Math.max(layout.min, Math.min(width, 800)));
  place();
  if (done) native.saveLayout({ chatOpen: layout.open, chatWidth: layout.width });
}
function setAssetsOpen(open: boolean) {
  if (open && !layout.open && layout.libraryDock === 'chat') setChatOpen(true);
  assets.open = open && (layout.libraryDock !== 'chat' || layout.open);
  /* the chat folding to its composer and Studio's drawer appearing are one frame: neither is seen without the other */
  flushSync(() => {
    assetsSignal.set(assets.open);
    place();
  });
}
native.onToggleChat(() => setChatOpen(!layout.open));

/* ── the theme and the language are the page's (Studio sets them on <html>) ── */
const root = document.documentElement;
const themeOf = (): Theme => (root.dataset.theme === 'light' ? 'light' : 'dark');
const theme = signal<Theme>(themeOf());
const language = signal(root.lang || 'en');
new MutationObserver(() => {
  if (themeOf() !== theme.get()) theme.set(themeOf());
  if ((root.lang || 'en') !== language.get()) language.set(root.lang || 'en');
}).observe(root, { attributes: true, attributeFilter: ['data-theme', 'lang'] });
/* the window behind the page, and the system's menus and dialogs, take the same theme */
native.setTheme(theme.get());
theme.on((next) => native.setTheme(next));
/* and the app keeps the language, for the window it shows before the page is up */
native.setLanguage(language.get());
language.on((next) => native.setLanguage(next));

/* ── the project Studio shows (its address, /projects/<id>) ── */
const project = signal<Project | null>(null);
let projectReady: Promise<void> = Promise.resolve();
let projectRequest = 0;
const projectId = () => /^\/projects\/([\w-]+)/.exec(location.pathname)?.[1] ?? null;
function projectChanged(next: Project, request?: number) {
  if (next.id !== projectId()) return;
  if (request === undefined) projectRequest += 1;
  else if (request !== projectRequest) return;
  const current = project.get();
  if (current?.id === next.id && current.name === next.name && current.path === next.path) return;
  project.set({ id: next.id, name: next.name, path: next.path });
}
async function follow() {
  /* Reads from before a rename or a previous visit cannot restore an old folder. */
  const request = ++projectRequest;
  const id = projectId();
  if (!id) return; // Keep the chat mounted while the project list covers it.
  try {
    const res = await fetch('/api/projects');
    const body = await res.json() as { projects?: Project[] };
    const found = body.projects?.find((p) => p.id === id);
    if (found) projectChanged(found, request);
  } catch { /* told next time the address changes */ }
}
for (const method of ['pushState', 'replaceState'] as const) {
  const original = history[method].bind(history);
  history[method] = (...args: Parameters<History['pushState']>) => { original(...args); projectReady = follow(); place(); };
}
addEventListener('popstate', () => { projectReady = follow(); place(); });
projectReady = follow();

/* ── what the agent writes in film.html, as a shadow preview for the timeline (S1) ── */
/** the project this page shows: a turn's writes are told only while it is the same folder */
const shadowTap = new AgentShadowTap(() => project.get()?.path ?? null);
const shadowListeners = new Set<Listener<AgentShadowEvent>>();
/* the same session updates the chat reads: taken here too, nothing of the chat's own handling changes */
(native.localAgents.onEvent as ((listener: (raw: RawAgentEvent) => void) => Stop) | undefined)?.((raw) => {
  for (const event of shadowTap.push(raw)) for (const listener of shadowListeners) listener(event);
});

/* ── between Studio and the chat: what is selected, what is referenced, what Studio is asked to show ── */
const selection = signal<StudioSelection | null>(null);
const refer = events<StudioRef>();
/* a skill tried in Studio's library, to be named in the message; and "Add a skill" */
const skillPicked = events<{ name: string; description: string; title?: string; newConversation?: boolean }>();
const skillAdd = events<void>();
const asked = events<{ text: string; refs: StudioRef[] }>();
/** what the pointer is over in Studio (null: nothing), for the chat to light its pills that point at it */
const hover = signal<StudioRef | null>(null);
let command: ((command: StudioCommand) => void) | null = null;
const fullScreen = signal(false);
native.onFullScreen((full) => fullScreen.set(full));

/*
 * ── a reference's picture of the viewer (StudioRefImage `viewer`): what the person sees there now, taken by the app as
 * they point at it. The picture's overlays (selection frames, handles, Studio's toolbars) step aside for that frame;
 * the subtitles stay, they are part of the picture. Without a viewer on screen, or when the app cannot take it, the
 * reference goes without a picture.
 */
let pictured: Promise<void> = Promise.resolve();
const captureStyle = document.createElement('style');
captureStyle.textContent = '[data-capturing] [data-film-select], [data-capturing] [data-capture-hide] { visibility: hidden !important; }';
document.head.append(captureStyle);
const nextFrame = () => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); });
/** A picture this small on either side says nothing (a hand that slipped): the reference goes without one. */
const MIN_PICTURE_PX = 12;
/** How long a picture waits for the film to draw the moment it is of: a seek still landing, the frame not yet put on
 * screen. Past it the picture is taken as it is (the moment's own frame, drawn a frame late) — never no picture at all. */
const SETTLE_MS = 250;
let settleSeq = 0;
/**
 * Ask the film to draw the moment the reference is of and wait for its `seeked`, then two frames for that picture to be
 * put on screen: a box drawn right after a scrub would otherwise take the frame the video had not repainted yet
 * (measured: the page's layers at the new second, the video on the one before, for ~100–150 ms). The viewer has paused
 * on the region press, so the moment does not move under it, and a seek to the second it already stands at draws the
 * same picture. A film that does not answer in SETTLE_MS is taken as it is (warned, so a mixed frame is never silent).
 */
async function settled(film: HTMLIFrameElement, time: number | undefined): Promise<void> {
  if (!(typeof time === 'number' && Number.isFinite(time)) || !film.contentWindow) return;
  let target = '*';
  try { target = new URL(film.src).origin; } catch { /* a film without an address: the message reaches it anyway */ }
  const seq = ++settleSeq;
  const answered = await new Promise<boolean>((done) => {
    let over = false;
    const finish = (yes: boolean) => { if (over) return; over = true; window.removeEventListener('message', on); clearTimeout(timer); done(yes); };
    const on = (e: MessageEvent) => {
      const m = e.data as { source?: string; type?: string; seq?: number } | null;
      if (m?.source === 'openfilm-film' && m.type === 'seeked' && m.seq === seq) finish(true);
    };
    const timer = setTimeout(() => finish(false), SETTLE_MS);
    window.addEventListener('message', on);
    film.contentWindow?.postMessage({ source: 'openfilm-studio', type: 'seek', t: time, seq, behind: false }, target);
  });
  if (!answered) console.warn('[capture] the film did not answer a seek in %d ms: its picture is taken as it is', SETTLE_MS);
  await nextFrame();
}
async function withPicture(ref: StudioRef): Promise<StudioRef> {
  const image = ref.image;
  if (!image?.viewer) return ref;
  const { image: _viewer, ...bare } = ref;
  /* a box too small to be meant: a reference without a picture (the app cannot say "make it bigger" in a JPEG) */
  if (image.crop && (image.crop.w < MIN_PICTURE_PX || image.crop.h < MIN_PICTURE_PX)) return bare as StudioRef;
  document.documentElement.toggleAttribute('data-capturing', true);
  try {
    await nextFrame();
    const film = [...document.querySelectorAll<HTMLIFrameElement>('iframe[title="film"]')]
      .find((f) => f.getBoundingClientRect().width > 0 && getComputedStyle(f).visibility !== 'hidden');
    if (!film) return bare as StudioRef;
    /* the box is drawn at the playhead the viewer paused at: that moment's frame is the picture wanted */
    if (ref.kind === 'region') await settled(film, ref.time);
    const r = film.getBoundingClientRect();
    let box = { x: r.left, y: r.top, width: r.width, height: r.height };
    if (image.crop && image.stage?.w) {
      const k = r.width / image.stage.w;
      /* an element is shown with what is around it (a line of text alone is a strip the agent cannot place); a region
         is what the person drew, as drawn */
      const pad = ref.kind === 'layer' ? Math.max(120, Math.max(image.crop.w, image.crop.h) / 2) : 0;
      const crop = { x: image.crop.x - pad, y: image.crop.y - pad, w: image.crop.w + 2 * pad, h: image.crop.h + 2 * pad };
      const left = Math.max(r.left, r.left + crop.x * k);
      const top = Math.max(r.top, r.top + crop.y * k);
      const right = Math.min(r.right, r.left + (crop.x + crop.w) * k);
      const bottom = Math.min(r.bottom, r.top + (crop.y + crop.h) * k);
      box = { x: left, y: top, width: right - left, height: bottom - top };
    }
    const jpeg = await native.capture(box).catch(() => null);
    return (jpeg ? { ...bare, image: { src: `data:image/jpeg;base64,${jpeg}` } } : bare) as StudioRef;
  } finally {
    document.documentElement.toggleAttribute('data-capturing', false);
  }
}

/* ── what an agent's command asks before it spends (Studio words it): the chat shows it above its composer ── */
const asks = signal<HostAsk[]>([]);
let answerAsk: (id: string, allow: boolean) => void = () => {};

/* ── Settings → Developer (kept by the app): Studio switches it, the chat shows each turn's log and changes by it ── */
interface AppPrefs { developer: boolean; changes: boolean; notify?: boolean }
const developerOf = (prefs: AppPrefs) => ({ logs: prefs.developer === true, changes: prefs.changes !== false });
const developer = {
  get: async () => developerOf(await native.prefs.get()),
  set: (next: { logs?: boolean; changes?: boolean }) => native.prefs.set({
    ...(typeof next.logs === 'boolean' ? { developer: next.logs } : {}),
    ...(typeof next.changes === 'boolean' ? { changes: next.changes } : {}),
  }),
  onChange: (listener: Listener<{ logs: boolean; changes: boolean }>) => native.prefs.onChange((prefs) => listener(developerOf(prefs))),
};

/* ── Settings → Advanced (kept by the app): the system's notifications of a turn done, stopped or waiting ── */
const notifications = {
  get: async () => (await native.prefs.get()).notify !== false,
  set: (on: boolean) => native.prefs.set({ notify: on }),
  onChange: (listener: Listener<boolean>) => native.prefs.onChange((prefs) => listener(prefs.notify !== false)),
};

/* ── Studio's host ── */
const mac = native.platform === 'darwin';
const windows = native.platform === 'win32';
/** the window's own controls: macOS's traffic lights end at 66 px (Studio's logo a little after them); Windows draws
    its buttons over the top bar's right */
const INSET = 74;
const INSET_RIGHT = 138;

export const host: StudioHost = {
  version: 1,
  name: 'HHAIStudio',
  projectChanged,
  ...(mac ? { titlebar: { get inset() { return fullScreen.get() ? 0 : INSET; }, onChange: (listener: Listener<number>) => { fullScreen.on((full) => listener(full ? 0 : INSET)); } } } : {}),
  ...(windows ? { titlebar: { get inset() { return fullScreen.get() ? 0 : 6; }, insetRight: INSET_RIGHT, onChange: (listener: Listener<number>) => { fullScreen.on(full => listener(full ? 0 : 6)); } } } : {}),
  /* in order, each with its picture: two pointed at quickly must not swap or share a screenshot */
  refer: (ref) => {
    if (!layout.open) setChatOpen(true);
    pictured = pictured.then(() => withPicture(ref)).then((done) => refer.set(done));
  },
  onSelection: (next) => selection.set(next),
  onHover: (ref) => hover.set(ref ?? null),
  onAgentShadow: (listener) => {
    shadowListeners.add(listener);
    const snapshot = shadowTap.snapshot();
    if (snapshot) listener(snapshot);
    return () => { shadowListeners.delete(listener); };
  },
  onCommand: (listener) => { command = listener; },
  settings: { onOpen: (listener) => native.onOpenSettings(listener) },
  /* read live: Studio may read the panel before or after the kept layout arrives; the stage window has no panel */
  ...(stageScope ? {} : { panel: {
    label: 'Chat',
    get open() { return layout.open; },
    get width() { return shownWidth(); },
    get preferredWidth() { return layout.width; },
    get assets() { return panelState().assets; },
    setOpen: setChatOpen,
    setAssetsOpen,
    setWidth: (width, done) => setChatWidth(width, done === true),
    setBounds(bounds) {
      if (bounds && !Object.values(bounds).every(value => Number.isFinite(value) && value >= 0)) return;
      if (JSON.stringify(workspaceBounds) === JSON.stringify(bounds)) return;
      workspaceBounds = bounds;
      place();
    },
    setPlacement(placement) {
      if (layout.side === placement.side && layout.libraryDock === placement.libraryDock) return;
      layout.side = placement.side; layout.libraryDock = placement.libraryDock;
      if (assets.open && layout.libraryDock === 'chat' && !layout.open) setChatOpen(true);
      place();
    },
    onChange: (listener) => { panelListeners.add(listener); listener(panelState()); return () => { panelListeners.delete(listener); }; },
  } }),
  agents: native.agents,
  asks: { show: (list, answer) => { answerAsk = answer; asks.set(list); } },
  developer,
  notifications,
  folders: { pick: native.pickFolder, pathOf: native.pathForFile },
  /* 工程文档 .hgc：文件菜单的「保存」「另存为」走这里，由主进程落盘 */
  document: native.document,
  ...(stageScope ? {} : { tabs: native.tabs }),
  /* the picture in a window of its own (W2) */
  stageWindow: native.stage,
  /* a panel in a window of its own (P3) */
  satelliteWindow: native.satellite,
  /* the screen recorder (src/preload.cjs → src/main.mjs): the top bar records with it */
  screenRecording: native.record,
  /* 本机搜索（放大镜改成搜这台电脑）：主进程问 es.exe（Everything 的命令行），只回图片 / 音频 / 视频 */
  computerSearch: native.search,
  /* 提示词优化助手（src/prompt-optimizer.mjs → preload 的 prompt）：本机的 llama.cpp + Qwen3-1.7B，只改写提示词 */
  promptOptimizer: native.prompt,
  /* 更新（src/updates.mjs）：状态只有一份，来自主进程；顶栏只要「下好了 / 正在装」两种 */
  update: {
    onState: (listener) => native.update.onState(listener),
    check: () => native.update.check(),
    restart: () => native.update.restart(),
    onChange: (listener: Listener<HostUpdate | null>) => native.update.onState((next) => {
      const version = next.availableVersion ?? next.version;
      listener(next.status === 'ready' ? { status: 'ready', version, waiting: null }
        : next.status === 'installing' ? { status: 'installing', version, waiting: null }
          : null);
    }),
  },
  useSkill: (skill) => skillPicked.set(skill),
  skills: { add: () => skillAdd.set(undefined) },
  ask: (request) => { if (!layout.open) setChatOpen(true); asked.set(request); },
};
(window as unknown as { openfilmHost: StudioHost }).openfilmHost = host;

/* the layout the app kept: the panel starts as it was, before Studio first reads it */
const ready = hello.then((h) => {
  layout.open = h.chatOpen;
  layout.width = h.chatWidth;
  layout.min = h.chatMin;
  layout.studioMin = h.studioMin;
  fullScreen.set(h.fullScreen);
  chatOpenSignal.set(layout.open);
  place();
  return h;
});

/* ── the chat's bridge ── */
/** Where a reference takes the person: the clip selected, the moment, the range marked, the box shown, the track, the
    file. A layer whose place on the picture Studio told is shown as that box (it is what was pointed at); one without,
    by its clip. */
function commandFor(ref: StudioRef): StudioCommand {
  switch (ref.kind) {
    case 'clip': return { type: 'select-clip', id: ref.id, loc: ref.loc, seek: true };
    case 'layer': return ref.box && typeof ref.time === 'number'
      ? { type: 'show-box', time: ref.time, box: ref.box }
      : { type: 'select-clip', id: ref.clipId, loc: ref.loc, seek: true };
    case 'region': return { type: 'show-box', time: ref.time, box: ref.box };
    case 'time': return { type: 'seek', time: ref.time };
    case 'range': return { type: 'show-range', start: ref.start, end: ref.end };
    case 'track': return { type: 'show-track', track: ref.track };
    case 'file': return { type: 'show-file', path: ref.path };
    case 'node': return { type: 'show-node', id: ref.id };
    case 'subtitle': return { type: 'show-subtitle', start: ref.start, end: ref.end };
    /* another film: the examples, where it came from */
    case 'example': return { type: 'show-examples', open: { kind: 'example', id: ref.id } };
    /* a voice: Services, where its service is connected */
    case 'voice': return { type: 'settings', section: 'providers' };
  }
}

(window as unknown as { openfilmDesktop: unknown }).openfilmDesktop = {
  bridgeVersion: '1',
  platform: native.platform,
  pathForFile: native.pathForFile,
  revealPath: native.revealPath,
  agents: {
    list: native.agents.list,
    connect: native.agents.connect,
    onChange: native.agents.onChange,
  },
  localAgents: native.localAgents,
  openSettings: (section: string) => command?.({ type: 'settings', section: section === 'providers' ? 'providers' : 'agents' }),
  async hello() {
    const h = await ready;
    await projectReady;
    return {
      platform: native.platform, flavor: h.flavor, theme: theme.get(), language: language.get(), chatOpen: layout.open,
      project: project.get(), selection: selection.get(), ffmpeg: h.ffmpeg, version: h.version, chatMin: layout.min,
    };
  },
  onTheme: theme.on,
  onLanguage: language.on,
  onProject: (listener: Listener<Project>) => project.on((p) => { if (p) listener(p); }),
  onChatOpen: chatOpenSignal.on,
  onStudioBrowser: native.onStudioBrowser,
  /* Studio failing to start leaves no page to tell: the app shows that itself (src/main.mjs) */
  onStudioFailed: () => () => {},
  onRefer: refer.on,
  onSelection: (listener: Listener<StudioSelection>) => selection.on((s) => { if (s) listener(s); }),
  onFfmpeg: native.onFfmpeg,
  showInStudio: (ref: StudioRef) => command?.(commandFor(ref)),
  /* an example's folder on this computer (Studio fetches it when needed), for a reference to one in a message sent */
  async exampleFolder(id: string) {
    const res = await fetch(`/api/examples/${encodeURIComponent(id)}/folder`, { method: 'POST' });
    const body = await res.json().catch(() => ({})) as { folder?: string; error?: string };
    if (!res.ok || !body.folder) throw new Error(body.error ?? `Studio answered ${res.status}`);
    return body.folder;
  },
  /* the composer's examples button: the examples over the film, to point at one or name a skill */
  showExamples: (open?: CommunityItem) => command?.({ type: 'show-examples', ...(open ? { open } : {}) }),
  onUseSkill: skillPicked.on,
  onAsk: asked.on,
  onAddSkill: skillAdd.on,
  useSkill: (skill: { name: string; description: string; title?: string; newConversation?: boolean }) => skillPicked.set(skill),
  /* a reference made in the chat (⌘L there, the @ menu) gets its picture as Studio's own do */
  withPicture: (ref: StudioRef) => { const done = pictured.then(() => withPicture(ref)); pictured = done.then(() => {}); return done; },
  /* what a pill hovered in the chat points at, lit in Studio while it is (null: none); and the references of the
     message being written, numbered there */
  highlightInStudio: (ref: StudioRef | null) => command?.({ type: 'highlight', ref }),
  draftRefsInStudio: (refs: StudioRef[]) => command?.({ type: 'draft-refs', refs }),
  onStudioHover: hover.on,
  /* the project's files, for the @ menu: Studio's own listing (this page is Studio's, so its API is too) */
  async projectFiles() {
    const id = project.get()?.id;
    if (!id) return { files: [] };
    try { return await (await fetch(`/api/projects/${encodeURIComponent(id)}/files`)).json(); } catch { return { files: [] }; }
  },
  /* Studio's skills (its own listing, with their covers), Discover's among them, for the cards of an empty conversation:
     Discover read first unless it was in the last ten minutes (Studio reads it as it starts), a few seconds at most */
  async starterSkills() {
    const id = project.get()?.id;
    if (!id) return [];
    type Listed = { name: string; description: string; cover?: string; order?: number; off?: true; shown?: { title: Record<string, string> } };
    try {
      await fetch('/api/skills/catalog', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fresh: 10 * 60 * 1000 }), signal: AbortSignal.timeout(5000) })
        .catch(() => { /* offline or slow: what Discover read before */ });
      const body = await (await fetch(`/api/skills?project=${encodeURIComponent(id)}`)).json() as { skills?: Listed[] };
      return (body.skills ?? [])
        .filter((s): s is Listed & { cover: string } => Boolean(s.cover) && !s.off)
        .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
        .map((s) => ({ name: s.name, description: s.description, cover: s.cover, title: s.shown?.title ?? null }));
    } catch { return []; }
  },
  setChatWidth: (width: number, done?: boolean) => setChatWidth(width, done === true),
  setChatOpen,
  assetsOpen: () => assets.open,
  setAssetsOpen,
  onAssets: assetsSignal.on,
  assetsOverlay: () => assetsOverlaySignal.get(),
  onAssetsOverlay: assetsOverlaySignal.on,
  setComposerHeight(px: number) {
    const bottom = Math.round(px);
    if (!Number.isFinite(bottom) || bottom < 40 || bottom === assets.bottom) return;
    assets.bottom = bottom;
    place();
  },
  /* a menu of the chat's floats in its own layer over everything: nothing to make room for */
  setMenuOpen() {},
  /* the chat's record of each project, in its .film/chat and .film/logs */
  chat: native.chat,
  skills: native.skills,
  asks: { get: asks.get, onChange: asks.on, answer: (id: string, allow: boolean) => answerAsk(id, allow) },
  developer,
};

export type { HostAgent };
