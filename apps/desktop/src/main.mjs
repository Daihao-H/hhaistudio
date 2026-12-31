/**
 * OpenFilm for desktop: one window of tabs, a project in each, a chat on the left and Studio on the right, one page
 * per tab (tabs.mjs). A project is picked in Studio's projects window (the tabs' `+`), and its tab opens; with no tab
 * open, the window's page is the projects (HOME).
 *
 * Studio is the open-source one (the `openfilm` package), run in a utility process (studio.mjs). It serves the
 * window's page: Studio's editor, built together with the chat beside it (shell/), on Studio's own origin, so the
 * editor works as it does in a browser and the chat is a column of the same page. What happens between them happens
 * in the page (shell/bridge.ts); this process does what only the app can: the window, the agents, files on the disk,
 * ffmpeg (preload.cjs). The window opens on the projects window (HOME), not into the last project: a project opens
 * only when the person picks one. Updates are its own（src/updates.mjs）:
 * a `latest.yml`/`update.json` on a feed the person configures（`%APPDATA%\HHAIStudio\update.json` 或
 * `HHAI_UPDATE_FEED`）；没有配源时如实报 `off`，不假装检查过。没有 publish/feed 写进打包脚本。
 */
import { BaseWindow, Menu, Notification, WebContentsView, app, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, nativeImage, nativeTheme, powerMonitor, safeStorage, screen, session, shell } from 'electron';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { autoVersions } from './hgc-auto.mjs';
import { openQueue } from './hgc-open.mjs';
import { fileURLToPath } from 'node:url';
import { FLAVOR, IDENTITY, PRODUCT_NAME } from './flavor.mjs';
import { chooseFolder, libraryProjects, setSharedPref, sharedPref, usableFolder } from 'hhai-studio/locations';
import { recommendProjectsStorage } from './storage-advice.mjs';
import { createProjectCore } from './project-core.mjs';
import { controlPipeAddress, ensureControlToken, startControlPipe } from 'hhai-studio/control-pipe';
import { agentEnvironment } from './agent-env.mjs';
import { folderDialogOptions, programDialogOptions } from './folder-dialog.mjs';
import { childEnvironment, lastPathSource, loginShellEnvironment } from './environment.mjs';
import { gatherAppReport } from './app-report.mjs';
import { startWindowStudio } from './studio.mjs';
import { recoverBounds, watchDisplays } from './display-recovery.mjs';
import { CHAT_MIN, STUDIO_MIN, WINDOW_MIN, placeOnDisplays, readWindowState, writeWindowState } from './window-state.mjs';
import { createPagePresentation, paintPage, preparePage, revealPage, syncPagePointer } from './page-presentation.mjs';
import { closeTabOrWindow, keepWindowOnClose, quitAfterStudio } from './window-lifecycle.mjs';
import { MAIN_WINDOW, createWindowRegistry, satelliteWindowId, stageWindowId, windowsToCloseOnClose } from './window-registry.mjs';
import { memoryVerdict, placeStageWindow, readStageState, writeStageState } from './stage-window.mjs';
import { beginStageDock, finishStageDock, moveStageDock, setStageDockTarget, stageDockTarget } from './stage-dock.mjs';
import { SATELLITE_PANELS, placeSatelliteWindow, readSatelliteState, satelliteMinimum, writeSatelliteState } from './satellite-window.mjs';
import { appLanguage } from './i18n/language.mjs';
import { applicationMenuTemplate } from './menu.mjs';
import { RecordWorker, resolveWorkerExe } from './record-worker.mjs';
import { execFile, spawn } from 'node:child_process';
import { doubleControlTimes, pressesWithin, readWatchLine, spotlightSpans, SPOTLIGHT_SCRIPT } from './double-control.mjs';
import { recordOptions, virtualScreenRect } from './record-options.mjs';
import { postArgs, probeHasAudioText, videoHeightText } from './record-post.mjs';
import { RECORD_HOTKEY, hotkeyIntent, recalledJob, recordStateNote, savedNote, savedRecall } from './record-hotkeys.mjs';
import { cameraCaptureArgs, cameraOverlayArgs, parseCameraDevices, shouldOverlay, videoSizeText } from './record-camera.mjs';
import { EVERYTHING_DOWNLOAD, EVERYTHING_SETUP_NAME, EVERYTHING_SETUP_URL, SEARCH_LIMIT, clampLimit, countByKind, esArgs, esPathCandidates, everythingPathCandidates, hitOf, isExeBytes, parseExport, searchFailureReason, searchWords } from './computer-search.mjs';
import { pickScreenRegion } from './region-picker.mjs';
import { openRecordBar } from './record-bar.mjs';
import { barTitle, barView } from './record-bar-state.mjs';
import { createUpdates, readUpdateFeed } from './updates.mjs';
/* 动效页：BAE（betterAfterEffects，Apache-2.0）进程外真内嵌 + 引擎渲染 + MCP（src/bae.mjs） */
import { createBaeService } from './bae.mjs';
import { listWindows } from './window-list.mjs';
import { registerLocalAgentIpc } from './local-agents-ipc.mjs';
import { readPreferences, registerChatIpc } from './chat-ipc.mjs';
import { registerSkillsIpc } from './skills-ipc.mjs';
import { createRoster } from './agent-roster.mjs';
import { createOpenFilmAgent } from './openfilm-agent.mjs';
import { screenOverlayHtml } from 'hhai-studio/screencast-overlay';
/* 提示词优化助手：本机的 llama.cpp 子进程（Qwen2.5-1.5B）归 Studio 进程所有；这里只通过私有通道转发控制指令，
   不在主进程另起 prompt-optimizer 模块实例（否则 running 各看各的，停不到真正的推理进程） */
import { AGENTS, checkAgentProgram, closeEverySession, diagnoseAgent, forgetAgentStatus, listAgents, localAgent, openAgentInstaller, openAgentSignIn, setChosenPaths, signOutAgent } from './agents.mjs';
import { agentUsage, forgetAgentUsage } from './agent-usage.mjs';
import { installOpenfilmCommand } from './openfilm-command.mjs';
import { writeBaeCommand } from './bae-cli.mjs';
import { ensureFfmpeg, ffmpegDir, ffmpegDownloadable, ffmpegIn, ffmpegOnPath } from './ffmpeg-runtime.mjs';
import { PATH_SEP } from './environment.mjs';
import { firstWindowsApps } from './windows-apps.mjs';
import { createTabs, projectGone } from './tabs.mjs';
import { turnNotice } from './turn-notices.mjs';
import { restartDelay } from './studio-restart.mjs';
import { createRuntimeManager } from './runtime/manager.mjs';
import { RUNTIME_STATE, registerRuntimeIpc } from './runtime/ipc.mjs';
import { locateCudaRuntime, probeRuntime, withCudaRuntime } from './runtime/cuda.mjs';
import { runtimeConfig } from './runtime/config.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const mac = process.platform === 'darwin';
const windows = process.platform === 'win32';
/** How long a picture of the window waits for the compositor before the chat is told there is none (ms). */
const CAPTURE_MS = 1500;
/** Windows' window buttons over the top bar: the board's color, and the text's */
const overlayColours = (t) => ({ color: t === 'light' ? '#e9e9eb' : '#111114', symbolColor: t === 'light' ? '#161619' : '#ebebed', height: 32 });

/**
 * The window icon: the R1 mark (black plate, white waveform), the same file the installer puts on the desktop.
 * Packaged, it ships beside the app in resources/icons (release.mjs's extraResources); in this repository it is
 * build/icon.ico. The PNG is the fallback for a .ico this Electron cannot read. The paths tried are named in the
 * warning, so a build that loses the file says where it looked rather than showing a blank button.
 */
function windowIcon() {
  const names = ['icon.ico', 'icon.png'];
  const places = app.isPackaged
    ? [join(process.resourcesPath, 'icons'), here('../build')]
    : [here('../build')];
  for (const place of places) {
    for (const name of names) {
      const path = join(place, name);
      if (!existsSync(path)) continue;
      const image = nativeImage.createFromPath(path);
      if (!image.isEmpty()) return image;
      console.warn(`window icon: ${path} is not an image the window can use`);
    }
  }
  console.warn(`window icon: none found; looked in ${places.join(', ')} for ${names.join(' / ')}`);
  return null;
}
/** @type {import('electron').NativeImage | null} */
const ICON = windowIcon();

/* HTML-in-Canvas in Studio's viewer, as in the renderer (the `openfilm` package's src/host.mjs) */
app.commandLine.appendSwitch('enable-blink-features', 'CanvasDrawElement');
if (mac) {
  /* Flush small Canvas2D batches: blur on hundreds of strokes otherwise queues gigabytes of intermediate
     textures. Keep GPU canvas-to-WebGL uploads fast without changing the rest of Graphite's batching. */
  const features = app.commandLine.getSwitchValue('enable-features');
  app.commandLine.appendSwitch('enable-features', [
    features,
    'Canvas2DAutoFlushParams:max_recorded_op_graphite_kb/4',
  ].filter(Boolean).join(','));
} else {
  app.commandLine.appendSwitch('disable-skia-graphite');
}

/* each flavour its own name, data folder and single-instance lock (flavor.mjs) */
app.setName(PRODUCT_NAME);
/* Windows shows a notification only for the app ID the Start menu shortcut carries: the installer's appId (release.mjs) */
if (windows) app.setAppUserModelId(IDENTITY.bundleId);
app.setPath('userData', IDENTITY.userData ?? join(app.getPath('appData'), PRODUCT_NAME));
const DATA = app.getPath('userData');
const LOGS = join(DATA, 'logs');
mkdirSync(LOGS, { recursive: true });
const log = (line) => { try { const raw = String(line ?? '').replace(/\n+$/, ''); appendFileSync(join(LOGS, 'studio.log'), `[${new Date().toISOString()}] ${raw.replace(/\n/g, `\n[${new Date().toISOString()}] `)}\n`); } catch { /* no log */ } };

/* 动效页（BAE）：拉起那个原生程序，把它的窗口挂进我们主窗口的那一块；引擎渲染与 MCP 也从这里走 */
const bae = createBaeService({ dataDir: DATA, log, getWindow: () => win });
/* 主进程 quit 前把它收干净：先把 BAE 还回桌面，再让 bae-host 退出（别留一个没爹的窗口） */
app.on('will-quit', () => bae.dispose());


const hgcLaunch = openQueue(file=>projectHgc(false,file),error=>log('HGC open: '+String(error)+'\n'));
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void hgcLaunch.add(process.argv.slice(app.isPackaged?1:2),process.cwd());
  app.on('open-file',(event,file)=>{
    if (extname(file).toLowerCase()!=='.hgc') return;
    event.preventDefault();
    void hgcLaunch.add([file],process.cwd());
  });
  app.on('second-instance', (_event,argv,cwd) => {
    focusWindow();
    void hgcLaunch.add(argv.slice(1),cwd);
  });
  app.whenReady().then(start).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}

/** @type {BaseWindow | null} */
let win = null;
/** @type {ReturnType<typeof createTabs> | null} */
let tabs = null;
/** the page of each tab that has one (a tab left behind long enough has none until it is shown again) */
/** @type {Map<string, WebContentsView>} */
const views = new Map();
let pagePresentation = null;
/** every window open (W1): the main one, whose tabs share its pages, and the stage window (W2), one per project */
const opened = createWindowRegistry();
/** @type {{ window: BaseWindow, view: WebContentsView, projectId: string, idle: NodeJS.Timeout | null, dragging: boolean, finishing: boolean, dock: ReturnType<typeof beginStageDock> | null, dropTarget: { projectId: string, rect: { x: number, y: number, width: number, height: number } } | null } | null} */
let stage = null;
/** the page in front */
const activeView = () => views.get(pagePresentation?.currentId() ?? tabs?.activeId() ?? HOME) ?? null;
/** something every page is told (the theme, the agents…), the stage window's among them */
const broadcast = (channel, value) => {
  for (const v of views.values()) if (!v.webContents.isDestroyed()) v.webContents.send(channel, value);
  if (stage && !stage.view.webContents.isDestroyed()) stage.view.webContents.send(channel, value);
};
/** the tab whose page this is, or null */
const tabOf = (contents) => { for (const [id, v] of views) if (v.webContents === contents) return id; return null; };
/** a tab behind for this long lets its page go (it comes back when shown), unless an agent works in it or it exports */
const IDLE_PAGE_MS = 5 * 60_000;
/** How long the tabs of projects gone are gathered before they close together (several pages told at once). */
const GONE_TOGETHER_MS = 150;
/** @type {Awaited<ReturnType<typeof startWindowStudio>> | null} */
let studio = null;
let state = readWindowState(DATA);
let theme = 'dark';
/** whether Studio has ffmpeg: true, false, { state: 'downloading', progress } or { state: 'failed', message } (null: not known yet) */
let ffmpegFound = null;
/** ffmpeg is being downloaded (ffmpeg-runtime.mjs): Studio's "not found" at its start is not the last word */
let ffmpegFetching = false;
const tellFfmpeg = (state) => { ffmpegFound = state; broadcast('desktop:ffmpeg', state); };
let quitting = false;
let cancelWindowClose = () => {};
/** @type {ReturnType<typeof registerLocalAgentIpc> | null} */
let localAgents = null;
/** @type {ReturnType<typeof createRoster> | null} */
let roster = null;

/** the board Studio's panes sit on (its --bg-app), so the window never flashes another color */
const BACKGROUND = { light: '#e4e4e8', dark: '#141414' };

function focusWindow() {
  if (!win) return;
  cancelWindowClose();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Each page fills the window (only the one in front shows). */
function layout() {
  if (!win) return;
  const { width, height } = win.getContentBounds();
  for (const v of views.values()) v.setBounds({ x: 0, y: 0, width, height });
}

/**
 * 首屏的合成面有时不显示（页里已画好、窗口全黑，动一下尺寸才出来）：推一帧，必要时把视图按 1 px 差重排一次。
 *
 * 只在 120 ms 推一次是不够的：页面真画出首帧常常晚于它（React 挂载 + 一屏请求），那时推的是空面，
 * 之后就一直黑着，直到用户点一下窗口才重合成。所以按「早、中、晚」各推一次，且**每个视图各自计数**——
 * 原先是全局一个布尔，A 视图推过之后 B 视图的首屏就再没机会推了。
 */
const surfaceNudges = new WeakMap();
const NUDGE_AT = [60, 400, 1200];
function nudgeSurface(view) {
  if (!view || view.webContents.isDestroyed()) return;
  const done = surfaceNudges.get(view) ?? 0;
  if (done >= NUDGE_AT.length) { view.webContents.invalidate(); return; }
  surfaceNudges.set(view, done + 1);
  view.webContents.invalidate();
  setTimeout(() => {
    if (!win || quitting || view.webContents.isDestroyed()) return;
    const box = view.getBounds();
    view.setBounds({ ...box, width: Math.max(1, box.width - 1) });
    view.webContents.invalidate();
    /* 还原放到下一拍：同一拍内改回原宽，合成器会把两次合并掉，等于没动过尺寸 */
    setTimeout(() => {
      if (!win || quitting || view.webContents.isDestroyed()) return;
      layout();
      view.webContents.invalidate();
    }, 24).unref?.();
  }, NUDGE_AT[done]).unref?.();
}

/**
 * 窗口等首帧画好再露出来，而不是先露一个空白底色的窗口。
 *
 * 2026-12-30 实测（dev，冷启动）：4.1 s 时钟窗口出现，前 0.8 s 是纯底色（均值 20、方差 5.2），4.87 s 才闪出
 * 「我的项目」。装机版 Studio 起步更慢，这一截更长 —— 就是人说的「打开软件要反应一会」。原来 `start()` 里一
 * `win.show()` 就露了，页面要等 Studio 服务器起来、`openTabs()`、`loadURL`、`did-finish-load` 之后才挂上视图。
 *
 * 所以窗口改由首页 `present()` 来露：先让隐藏的视图把首帧画进合成面（隐藏页也能画，`capturePage` 带
 * `stayHidden`），再 `show()`。顺带把「装好却整窗黑、点一下才出画面」的那种合成面没上帧也挡在露出之前 ——
 * 窗口亮起时 DWM 拿到的已经是一帧画好的内容。画不出来也照样露（`paintPage` 自带超时 + 这里的兜底），
 * 绝不把窗口一直藏着。
 */
let windowRevealed = false;
function revealWindowOnce(view) {
  if (windowRevealed || !win || quitting) return;
  windowRevealed = true;
  const show = () => {
    if (!win || win.isDestroyed() || quitting || win.isVisible()) return;
    win.show();
    win.focus?.();
  };
  if (!view || !view.webContents || view.webContents.isDestroyed()) { show(); return; }
  void paintPage(view.webContents, { paintTimeoutMs: 400 }).catch(() => {}).then(show);
  /* 隐藏的视图偶发问不到帧（节流）：1.2 s 后无论如何露出来 */
  setTimeout(show, 1_200).unref?.();
}

let frameResize = null;

function saveState() {
  if (!win) return;
  const maximized = win.isMaximized() || win.isFullScreen();
  state = { ...state, maximized, bounds: maximized ? state.bounds : win.getNormalBounds(), ...(tabs ? { tabs: tabs.saved() } : {}) };
  try { writeWindowState(DATA, state); } catch { /* kept until next time */ }
}

/** Links out of the page open in the person's browser; the page never navigates away from Studio. */
function guard(contents, allowed) {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (allowed(url)) return;
    event.preventDefault();
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

/** IPC only from a tab's page, its own main frame. */
const fromPage = (event) => tabOf(event.sender) != null && event.senderFrame === event.sender.mainFrame;

/** The project trusted to the active tab's page, never one it names itself. */
const activePageProject = (event) => {
  if (!fromPage(event) || !tabs) return null;
  const id = tabOf(event.sender);
  if (id !== tabs.activeId()) return null;
  return tabs.get(id)?.projectId ?? null;
};

/** IPC from the stage window's page, its own main frame (it has no tab: nothing of the tabs' is its to ask). */
const fromStage = (event) => Boolean(stage) && stage.view.webContents === event.sender && event.senderFrame === event.sender.mainFrame;

/** IPC from a satellite window's page, its own main frame: the panel it carries may be put back (V3.5 C2). */
const fromSatellite = (event) => {
  for (const entry of satellites.values()) if (entry.view.webContents === event.sender) return entry;
  return null;
};

/** IPC from a page of either window: what both are told (the theme, the hello). */
const fromHost = (event) => fromPage(event) || fromStage(event);

/** A page for a tab: Studio's editor at its project (or its launcher), on Studio's origin. */
function makeView(tabId) {
  const v = new WebContentsView({
    webPreferences: {
      preload: here('./preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      autoplayPolicy: 'no-user-gesture-required',
      devTools: !app.isPackaged,
    },
  });
  v.setBackgroundColor(BACKGROUND[theme]);
  // A newly attached view must not cover the current page with its initial blank frame.
  v.setVisible(false);
  views.set(tabId, v);
  win.contentView.addChildView(v);
  const { width, height } = win.getContentBounds();
  v.setBounds({ x: 0, y: 0, width, height });
  guard(v.webContents, (url) => Boolean(studio) && url.startsWith(`${studio.origin}/`));
  /* what went wrong with the page, for the log (logs/studio.log) */
  v.webContents.on('render-process-gone', (_event, details) => log(`page: renderer gone (${details.reason}, ${details.exitCode})\n`));
  v.webContents.on('did-fail-load', (_event, code, description, url, mainFrame) => { if (mainFrame && code !== -3 && pagePresentation?.wantedId() === tabId) log(`page: ${description} (${code}) loading ${url.replace(/key=[^&]+/, 'key=…')}\n`); });
  v.webContents.on('unresponsive', () => log('page: not responding\n'));
  /* the page gone (a crash): it comes back where it was; the agents' turns go on in this process meanwhile */
  v.webContents.on('render-process-gone', (_event, details) => { if (details.reason !== 'clean-exit' && !quitting) setTimeout(() => { if (!v.webContents.isDestroyed()) v.webContents.reload(); }, 500); });
  return v;
}

/** The page shown when no tab is open: Studio's projects (`/` with tabs). */
const HOME = 'home';
/** Where a tab's page opens: its project (no tab: the projects). */
const pageAddress = (tab, path = null) => `${studio.origin}/open?key=${studio.key}&to=${encodeURIComponent(path ?? (tab ? `/projects/${encodeURIComponent(tab.projectId)}` : '/'))}`;

/** The stage window's page: the project's picture alone (Studio's ProjectView at ?scope=stage: no editor is mounted). */
const stageAddress = (projectId) => `${studio.origin}/open?key=${studio.key}&to=${encodeURIComponent(`/projects/${encodeURIComponent(projectId)}?scope=stage`)}`;

/** Whether the stage window is open, and the project it shows: told to every page (the main one draws its recall strip).
 * `reason` says why it closed where the main page may want to say so (`recalled` is its own doing). */
function tellStage(reason = null) {
  broadcast('desktop:stage:state', { open: Boolean(stage), projectId: stage?.projectId ?? null, reason });
}

/** Both windows hear whether a native Stage drag is over the original Viewer. */
function tellStageDock() {
  broadcast('desktop:stage:dock', {
    open: Boolean(stage),
    projectId: stage?.projectId ?? null,
    active: stage?.dragging === true,
    over: stage?.dock?.over === true,
  });
}

/** The stage window's one page fills it. */
function fitStage() {
  if (!stage || stage.window.isDestroyed()) return;
  const { width, height } = stage.window.getContentBounds();
  stage.view.setBounds({ x: 0, y: 0, width, height });
}


/** How long after the stage window went idle its memory is read (W6): not while the film plays. */
const STAGE_IDLE_MS = 30_000;
/** The stage window's own session (its requests carry `x-openfilm-stage`: §8.3-4), kept in memory. */
const STAGE_PARTITION = 'openfilm-stage';
let stageSessionReady = false;

/** The stage window's session, its requests saying which window they come from. */
function stageSession() {
  const partition = session.fromPartition(STAGE_PARTITION);
  if (!stageSessionReady) {
    stageSessionReady = true;
    partition.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, callback) => {
      callback({ requestHeaders: { ...details.requestHeaders, 'x-openfilm-stage': '1' } });
    });
  }
  return partition;
}

/** Arms the one memory read 30 s after the last playhead or load: a read, never a poll. */
function touchStageIdle() {
  if (!stage) return;
  if (stage.idle) clearTimeout(stage.idle);
  stage.idle = setTimeout(() => {
    if (!stage) return;
    stage.idle = null;
    void measureStageMemory();
  }, STAGE_IDLE_MS);
  stage.idle.unref?.();
}

/**
 * W6: the stage window's private memory, read three times a second apart after it went idle, by its middle value:
 * logged with the main window's, the share of it, and whether both bounds hold.
 */
async function measureStageMemory() {
  const shown = stage;
  if (!shown || !win) return;
  const read = async (contents) => {
    try { const info = await contents.getProcessMemoryInfo(); return Number(info.private || info.residentSet || 0); } catch { return 0; }
  };
  const mainKB = await read(win.webContents);
  const samples = [];
  for (let i = 0; i < 3; i++) {
    if (!stage || stage !== shown) return;
    samples.push(await read(shown.view.webContents));
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  log(`stage: memory ${JSON.stringify(memoryVerdict({ mainKB, stageSamplesKB: samples }))}\n`);
}

/** The trusted geometry of a native Stage opening, in screen DIP. */
function stageBounds(value) {
  if (!value || typeof value !== 'object') return null;
  const { x, y, width, height } = value;
  return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** The main page reports its original Viewer in content coordinates; Electron supplies the screen origin. */
function refreshStageTarget(entry = stage) {
  if (!entry?.dropLocal || !win || entry.window.isDestroyed()) return;
  entry.dropTarget = { projectId: entry.dropLocal.projectId, rect: stageDockTarget(win.getContentBounds(), entry.dropLocal.rect) };
  if (entry.dock) entry.dock = setStageDockTarget(entry.dock, entry.dropLocal.projectId, entry.dropTarget.rect);
}

function registerStageTarget(projectId, rect) {
  if (!stage || stage.projectId !== projectId || !win) return;
  const local = rect ? stageBounds(rect) : null;
  if (rect && !local) return;
  stage.dropLocal = local ? { projectId, rect: local } : null;
  refreshStageTarget();
  if (!stage.dropLocal) {
    stage.dropTarget = null;
    if (stage.dock) stage.dock = { ...stage.dock, target: null };
  }
}

function activeProjectId() {
  return tabs?.get(tabs.activeId())?.projectId ?? null;
}

function startStageDrag(entry) {
  if (entry.dragging || entry.window.isDestroyed()) return;
  const pointer = screen.getCursorScreenPoint();
  entry.dock = beginStageDock(entry.projectId, entry.window.getBounds(), pointer);
  if (activeProjectId() === entry.projectId && entry.dropTarget) {
    entry.dock = setStageDockTarget(entry.dock, entry.projectId, entry.dropTarget.rect);
  }
  entry.dragging = true;
  tellStageDock();
}

function moveStageDrag(entry) {
  if (!entry.dragging || !entry.dock || entry.window.isDestroyed()) return;
  const before = entry.dock.over;
  entry.dock = moveStageDock(entry.dock, screen.getCursorScreenPoint(), activeProjectId());
  entry.window.setBounds(entry.dock.bounds);
  if (before !== entry.dock.over) tellStageDock();
}

function finishStageDrag(entry, cancelled = false) {
  if (!entry.dragging || !entry.dock || entry.window.isDestroyed()) return false;
  const result = finishStageDock(entry.dock, screen.getCursorScreenPoint(), cancelled, activeProjectId());
  entry.window.setBounds(result.state.bounds);
  saveStageStateFor(entry.window);
  entry.dock = null;
  entry.dragging = false;
  entry.finishing = true;
  setTimeout(() => { entry.finishing = false; }, 100).unref?.();
  tellStageDock();
  if (result.dock && stage === entry) {
    closeStageWindow('docked');
    focusWindow();
  }
  return result.dock;
}

/** The picture in a window of its own, on a second screen: opened, or brought back in front. */
function openStageWindow(projectId, preferred = null) {
  if (!studio || !win || typeof projectId !== 'string' || !/^[\w-]+$/.test(projectId)) return false;
  if (stage) {
    if (stage.projectId === projectId) {
      if (stage.window.isMinimized()) stage.window.restore();
      stage.window.show();
      stage.window.focus();
      return true;
    }
    closeStageWindow('another project');
  }
  const placement = placeStageWindow(screen.getAllDisplays(), readStageState(DATA), win.getBounds(), stageBounds(preferred));
  const frame = new BaseWindow({
    ...placement.bounds,
    minWidth: 320,
    minHeight: 200,
    show: false,
    title: `${PRODUCT_NAME} — Stage`,
    backgroundColor: '#000000',
    ...(windows ? { autoHideMenuBar: true, ...(ICON ? { icon: ICON } : {}) } : {}),
  });
  /* the same icon again after the window exists: the taskbar button reads it as the window is shown */
  if (windows && ICON) frame.setIcon(ICON);
  /* its session registered first: every request it makes carries `x-openfilm-stage` (§8.3-4) */
  stageSession();
  const view = new WebContentsView({
    webPreferences: {
      partition: STAGE_PARTITION,
      preload: here('./preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
      devTools: !app.isPackaged,
    },
  });
  view.setBackgroundColor('#000000');
  frame.contentView.addChildView(view);
  const entry = { window: frame, view, projectId, idle: null, dragging: false, finishing: false, dock: null, dropTarget: null, dropLocal: null };
  stage = entry;
  opened.add({ id: stageWindowId(projectId), kind: 'stage', window: frame });
  fitStage();
  guard(view.webContents, (url) => Boolean(studio) && url.startsWith(`${studio.origin}/`));
  view.webContents.on('render-process-gone', (_event, details) => {
    if (stage !== entry) return;
    log(`stage: renderer gone (${details.reason}, ${details.exitCode})\n`);
    if (details.reason !== 'clean-exit') closeStageWindow('page gone');
  });
  view.webContents.on('did-finish-load', () => {
    if (stage !== entry) return;
    touchStageIdle();
    /* its page is up: the main one sends where its player is again (the stage opened before it could hear it) */
    tellStage('ready');
  });
  view.webContents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
    if (stage === entry && mainFrame && code !== -3) log(`stage: ${description} (${code}) loading ${url.replace(/key=[^&]+/, 'key=…')}\n`);
  });
  view.webContents.on('before-input-event', (event, input) => {
    if (stage === entry && entry.dragging && input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      finishStageDrag(entry, true);
    }
  });
  frame.on('resize', fitStage);
  frame.on('resized', () => { if (stage === entry && !entry.dragging && !entry.finishing) saveStageStateFor(frame); });
  frame.on('moved', () => { if (stage === entry && !entry.dragging && !entry.finishing) saveStageStateFor(frame); });
  frame.on('blur', () => { if (stage === entry && entry.dragging) finishStageDrag(entry, true); });
  /* closed by the person: the main window keeps its picture, and says it may be shown again */
  frame.on('closed', () => { if (stage?.window === frame) closeStageWindow('closed'); });
  frame.show();
  void view.webContents.loadURL(stageAddress(projectId));
  tellStage('opened');
  tellStageDock();
  return true;
}

/** Closes the stage window (the main window does not stop for it). */
function closeStageWindow(reason = 'closed') {
  const closing = stage;
  if (!closing) return;
  stage = null;
  opened.remove(stageWindowId(closing.projectId));
  if (closing.idle) { clearTimeout(closing.idle); closing.idle = null; }
  if (!closing.window.isDestroyed()) saveStageStateFor(closing.window);
  if (!closing.view.webContents.isDestroyed()) closing.view.webContents.close();
  if (!closing.window.isDestroyed()) closing.window.destroy();
  if (reason !== 'closed') log(`stage: closed (${reason})\n`);
  tellStage(reason);
  tellStageDock();
}

/** Where a stage window was left when it is closed from this side (its own file, stage-window.mjs). */
function saveStageStateFor(frame) {
  if (frame.isDestroyed()) return;
  const bounds = frame.getNormalBounds();
  writeStageState(DATA, { displayId: screen.getDisplayMatching(bounds).id, bounds });
}

/* ── satellite windows (P3): the mixer, the scopes and the library, each in a window of its own ── */
/** One window per project and panel: opening it again brings the one already open in front. */
const satellites = new Map();
const satelliteKey = (projectId, panel) => `${projectId}:${panel}`;
const satelliteAddress = (projectId, panel) => `${studio.origin}/open?key=${studio.key}&to=${encodeURIComponent(`/projects/${encodeURIComponent(projectId)}?scope=satellite&panel=${panel}`)}`;
function tellSatellites() {
  broadcast('desktop:satellite:state', { panels: [...satellites.values()].map(({ projectId, panel }) => ({ projectId, panel })) });
}
function saveSatellite(entry) {
  if (entry.window.isDestroyed()) return;
  const bounds = entry.window.getNormalBounds();
  writeSatelliteState(DATA, entry.panel, { displayId: screen.getDisplayMatching(bounds).id ?? null, bounds });
}
/** A panel in a window of its own: opened, or brought back in front. */
function openSatelliteWindow(projectId, panel) {
  if (!studio || !win || typeof projectId !== 'string' || !/^[\w-]+$/.test(projectId) || !SATELLITE_PANELS.includes(panel)) return false;
  const key = satelliteKey(projectId, panel);
  const already = satellites.get(key);
  if (already) {
    if (already.window.isMinimized()) already.window.restore();
    already.window.show();
    already.window.focus();
    return true;
  }
  const placement = placeSatelliteWindow(screen.getAllDisplays(), readSatelliteState(DATA, panel), win.getBounds(), panel);
  const min = satelliteMinimum(panel);
  const frame = new BaseWindow({
    ...placement.bounds,
    minWidth: min.width,
    minHeight: min.height,
    show: false,
    title: `${PRODUCT_NAME} — ${panel}`,
    backgroundColor: '#000000',
    ...(windows ? { autoHideMenuBar: true, ...(ICON ? { icon: ICON } : {}) } : {}),
  });
  if (windows && ICON) frame.setIcon(ICON);
  /* the stage's session: the local service sees the same window family it already trusts */
  stageSession();
  const view = new WebContentsView({
    webPreferences: {
      partition: STAGE_PARTITION,
      preload: here('./preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
    },
  });
  view.setBackgroundColor('#000000');
  frame.contentView.addChildView(view);
  const entry = { window: frame, view, projectId, panel, key };
  satellites.set(key, entry);
  opened.add({ id: satelliteWindowId(projectId, panel), kind: 'satellite', window: frame });
  const fit = () => {
    if (frame.isDestroyed() || view.webContents.isDestroyed()) return;
    const { width, height } = frame.getContentBounds();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  fit();
  guard(view.webContents, (url) => Boolean(studio) && url.startsWith(`${studio.origin}/`));
  view.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') closeSatelliteWindow(projectId, panel, 'page gone');
  });
  frame.on('resize', fit);
  if (panel === 'mixer') {
    view.webContents.setAudioMuted(true);
    frame.on('close', event => {
      if (!entry.audioReady || view.webContents.isDestroyed()) return;
      event.preventDefault();
      requestSatelliteClose(entry,'closed');
    });
    view.webContents.on('did-start-loading',()=>{entry.audioReady=false;});
  }
  frame.on('resized', () => saveSatellite(entry));
  frame.on('moved', () => saveSatellite(entry));
  frame.on('closed', () => { if (satellites.get(key) === entry) closeSatelliteWindow(projectId, panel, 'closed'); });
  frame.show();
  void view.webContents.loadURL(satelliteAddress(projectId, panel));
  tellSatellites();
  return true;
}
/** Closes one satellite window (the main window does not stop for it). */
function requestSatelliteClose(entry,reason) {
  if (!entry || entry.closing) return;
  const contents=entry.view.webContents;
  if (!entry.audioReady || contents.isDestroyed()) {
    closeSatelliteWindow(entry.projectId,entry.panel,reason);
    return;
  }
  const token=(entry.closeToken ?? 0)+1;
  entry.closeToken=token;
  entry.closing={reason,token,timer:setTimeout(()=>{
    entry.closing=null;
    if (!entry.window.isDestroyed()) entry.window.focus();
  },10000)};
  contents.send('desktop:satellite:audio',{type:'flush',projectId:entry.projectId,token});
}

function closeSatelliteWindow(projectId, panel, reason = 'closed') {
  const entry = satellites.get(satelliteKey(projectId, panel));
  if (!entry) return;
  if (entry.closing) clearTimeout(entry.closing.timer);
  satellites.delete(entry.key);
  opened.remove(satelliteWindowId(projectId, panel));
  if (!entry.window.isDestroyed()) saveSatellite(entry);
  // BaseWindow does not own the WebContentsView renderer. Release it on both
  // native close and dock, otherwise the previous mixer stays subscribed.
  if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
  if (!entry.window.isDestroyed()) entry.window.destroy();
  if (reason !== 'closed') log(`satellite ${panel}: closed (${reason})\n`);
  tellSatellites();
}
function closeAllSatellites(reason) {
  for (const { projectId, panel } of [...satellites.values()]) closeSatelliteWindow(projectId, panel, reason);
}


/** Every page told of the tabs as they are now; kept for next time. */
function tellTabs() {
  if (!tabs) return;
  broadcast('desktop:tabs', tabs.list());
  saveState();
}

/** 首页装失败后已重试次数（最多 3 次：别把窗口留在黑屏上，也别无限重试）。 */
let homeRetries = 0;
const HOME_RETRY_MAX = 3;

function presentation() {
  if (pagePresentation) return pagePresentation;
  const frameOptions = id => ({ readySelector: id === HOME ? '[data-titlebar]' : `[data-project-tab="${id}"], [data-page-ready="error"]` });
  const stage = (id, v, paint) => {
    // Restoring a hidden NSView invalidates its old surface. Refresh it underneath the outgoing page first.
    win.contentView.addChildView(v, 0);
    v.setVisible(true);
    v.webContents.setBackgroundThrottling(false);
    if (win.isFocused()) syncPagePointer(v.webContents, screen.getCursorScreenPoint(), win.getContentBounds());
    const settle = (failed = false) => {
      if (v.webContents.isDestroyed()) return;
      const current = pagePresentation?.currentId() === id;
      if (failed || current || pagePresentation?.wantedId() !== id) v.webContents.setBackgroundThrottling(true);
      if (!current && (failed || pagePresentation?.wantedId() !== id)) v.setVisible(false);
    };
    // Keep the destination painting until present() raises it; throttling it while still occluded can invalidate
    // the refreshed surface again. Obsolete/failed requests go back to sleep without ever being exposed.
    return paint().then(value => { settle(); return value; }, error => { settle(true); throw error; });
  };
  return pagePresentation ??= createPagePresentation({
    fallback: HOME,
    prepare(id) {
      const v = makeView(id);
      const url = pageAddress(id === HOME ? null : tabs?.get(id));
      // A covered Windows view can stop drawing. Load its document and let it paint after it is raised.
      const ready = windows
        ? preparePage(v.webContents, url, { waitForPaint: false })
        : stage(id, v, () => preparePage(v.webContents, url, frameOptions(id)));
      return { view: v, ready };
    },
    resume: windows ? undefined : (id, v) => stage(id, v, () => paintPage(v.webContents, frameOptions(id))),
    present(id, v) {
      if (!win) return;
      revealPage(win.contentView, v, views.values());
      if (!windows) v.webContents.setBackgroundThrottling(true);
      /* 首帧画进合成面之后才把窗口露出来（见 revealWindowOnce）：露出来时已经是一屏内容，不是一个空白底色 */
      revealWindowOnce(v);
      /* 3 处「装好却整窗黑」都出在这里：视图挂上去了、页里已经画好了（CDP 截得到「我的项目」），可窗口的合成面一直
         不显示，动一下窗口尺寸才出来（1.1.29 装机实测：最大化与非最大化启动各 3 次全黑，点一次「还原」立刻正常）。
         全量重画一次把首帧推上去；下一帧才做，免得盖住页自己的首次布局。 */
      nudgeSurface(v);
      /* the pages now behind it are told: one waiting to be covered (its projects window opening another tab) is done */
      for (const page of views.values()) if (page !== v && !page.webContents.isDestroyed()) page.webContents.send('desktop:tabs:covered');
    },
    discard: destroyView,
    onError: (error) => {
      if (quitting) return;
      log(`page: could not prepare replacement (${String(error.message).replace(/key=[^&\s)]+/g, 'key=…')})\n`);
      /* 首屏没装起来（Studio 还在忙启动的活儿、或盘慢）：过几秒再要一次，别让窗口一直黑着 */
      if (homeRetries < HOME_RETRY_MAX) {
        homeRetries++;
        const again = setTimeout(() => { if (!quitting) void showPage(HOME); }, 4_000);
        again.unref?.();
      } else {
        log(`page: gave up retrying the home page after ${HOME_RETRY_MAX} attempts\n`);
      }
    },
  });
}

/** Keep only the lightweight projects page ready, without focusing it. */
function warmHome() {
  if (!tabs || !win || quitting) return;
  void presentation().warm(HOME);
}

/** A ready page replaces the old frame; a cold page is prepared before it covers it. */
function showPage(id) {
  if (!win || !studio) return Promise.resolve(false);
  return presentation().show(id).then((shown) => {
    if (shown) homeRetries = 0;
    if (shown && id !== HOME) warmHome();
    return shown;
  }, (error) => {
    /* a page that could not be prepared has already been logged (onError); the window keeps what it has */
    return false;
  });
}

/** Bring a tab to the front. */
function showTab(id) {
  if (!tabs || !tabs.activate(id)) return;
  showPage(id);
  tellTabs();
}

/** A project's tab (in front if it is open already). */
function newTab(projectId) {
  if (!tabs || typeof projectId !== 'string' || !projectId) return;
  showTab(tabs.open({ projectId }).id);
}

/** Let a tab's page go: closed, or behind too long (the tab stays). */
function destroyView(id) {
  const v = views.get(id);
  if (!v) return;
  views.delete(id);
  win?.contentView.removeChildView(v);
  if (!v.webContents.isDestroyed()) v.webContents.close();
}

function dropView(id) { if (pagePresentation) pagePresentation.drop(id); else destroyView(id); }

/** Close a tab; one whose agent is still at work, only once the person says so. */
async function closeTab(id) {
  if (!tabs || !win) return;
  const tab = tabs.get(id);
  if (!tab) return;
  if (tab.working) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Close Tab', 'Cancel'], defaultId: 1, cancelId: 1,
      message: 'An agent is still working in this project.', detail: 'Closing the tab stops it.',
    });
    if (response !== 0) return;
  }
  const next = tabs.close(id);
  presentation().retire(id);
  if (next) showTab(next.id);
  else { showPage(HOME); tellTabs(); }
}

/**
 * Projects gone (deleted, here or elsewhere; their folders gone): their tabs close without asking, all those told within
 * a moment together, so the front never lands on a tab about to close, and none can be opened again (tabs.mjs
 * `closeProjects`). Each page of such a project says so, and the page that deleted them says which.
 */
const goneProjects = new Set();
let goneTimer = /** @type {NodeJS.Timeout | null} */ (null);
function projectsGone(/** @type {string[]} */ projectIds) {
  for (const id of projectIds) if (typeof id === 'string' && id) goneProjects.add(id);
  if (!goneTimer) goneTimer = setTimeout(closeGoneTabs, GONE_TOGETHER_MS);
}
function closeGoneTabs() {
  goneTimer = null;
  const ids = [...goneProjects];
  goneProjects.clear();
  if (!tabs || !win || !ids.length) return;
  const { closed, front } = tabs.closeProjects(ids);
  if (!closed.length) return;
  for (const id of closed) presentation().retire(id);
  if (front) showTab(front.id);
  else { showPage(HOME); tellTabs(); }
}

/**
 * Studio's "open this project" (`openfilm open`, File › Open Project…), heard by every page at once: once only. Its
 * tab comes to the front, opened if it is not.
 */
let lastOpen = { to: '', at: 0 };
let pendingOpenTo = null;
/** 桌面打开意图权威队列：管道打开 / 内部跳转 / deep-link 统一走这里串行切标签。 */
const projectCore = createProjectCore({
  studioRequest: (p, m, b) => studioApi(p, m, b),
  openInTabs: (to) => openInTabs(to),
  showHome: () => showPage(HOME),
  focusWindow: () => focusWindow(),
  log: (line) => log(line),
});
let controlPipeServer = null;

/** 启动本机控制管道（幂等），供外部 `openfilm open` 直连桌面窗口。 */
async function ensureDesktopControlPipe() {
  /* 仅 release 正式桌面开控制管道：bench/dev 使用临时 home，绝不能与正式桌面抢同一条命名管道 */
  if (controlPipeServer || process.env.OPENFILM_DISABLE_PIPE === '1' || (FLAVOR !== 'release' && process.env.OPENFILM_ENABLE_PIPE !== '1')) return;
  const token = ensureControlToken();
  const address = controlPipeAddress();
  controlPipeServer = await startControlPipe({
    address, token,
    handlers: {
      'project.open': (params = {}) => projectCore.open({
        folder: params?.path ?? params?.folder ?? null,
        ...(params?.to ? { to: params.to } : {}),
        fallback: params?.fallback,
        now: params?.now,
      }),
    },
    log: (line) => log(`[control-pipe] ${line}\n`),
  });
  log(`Control pipe listening (${address})\n`);
}

function openInTabs(to) {
  if (typeof to !== 'string') return;
  if (!tabs) { pendingOpenTo = to; return; }
  if (to === lastOpen.to && Date.now() - lastOpen.at < 2000) return;
  lastOpen = { to, at: Date.now() };
  const projectId = /^\/projects\/([\w-]+)/.exec(to)?.[1] ?? null;
  if (projectId) newTab(projectId);
}

/**
 * The window opens on "my projects": no tab of last time is reopened, and no project opens by itself. The person
 * starts a new project (name and folder of their choosing) or opens one they already have.
 */
async function openTabs() {
  tabs = createTabs({ saved: null });
  showPage(HOME);
  tellTabs();
  projectCore.setReady(true);
}

/** 本次运行最多弹一次首次工程位置推荐，绝不重复弹。 */
let storagePromptShown = false;
/**
 * 全新安装且 C 盘紧张时推荐把工程放到非 C 本地盘；后期在「设置 → 通用 → 存储」里可随时自定义。
 * dev / preview / bench flavor 或显式 OPENFILM_LIBRARY 不弹。
 */
async function maybePromptProjectsStorage() {
  if (storagePromptShown || quitting || !win) return;
  if (FLAVOR !== 'release' || process.env.OPENFILM_LIBRARY || process.env.OPENFILM_BENCH) return;
  if (sharedPref('projectsFolderPrompted') === true || process.env.OPENFILM_FORCE_STORAGE_PROMPT === '1') {
    if (process.env.OPENFILM_FORCE_STORAGE_PROMPT !== '1') return;
  }
  storagePromptShown = true;
  try {
    /* 枚举 Windows 固定本地盘（DriveType=3）：优先 PowerShell CIM（能拿到 SSD 媒体类型），失败退化为盘符探测 */
    const drives = /** @type {Array<{ root: string, freeBytes: number | null, isSsd?: boolean, isLocal?: boolean }>} */ (await new Promise((done) => {
      const letters = [];
      for (let c = 67; c <= 90; c++) {
        const root = `${String.fromCharCode(c)}:\\`;
        if (existsSync(root)) letters.push({ root, DeviceID: root.slice(0, 2), FreeSpace: null });
      }
      const fallback = letters.map((d) => ({ root: d.root, freeBytes: freeSpaceFor(d.root), isLocal: true }));
      execFile('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,FreeSpace,Size | ConvertTo-Json -Compress"], { windowsHide: true, timeout: 8000 }, (err, stdout) => {
        if (err || !stdout) { done(fallback); return; }
        try {
          const parsed = JSON.parse(stdout.trim());
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          const out = arr.filter((d) => d && d.DeviceID).map((d) => ({ root: `${d.DeviceID}\\`, freeBytes: Number(d.FreeSpace) > 0 ? Number(d.FreeSpace) : null, isLocal: true }));
          done(out.length ? out : fallback);
        } catch { done(fallback); }
      });
    }));
    const plan = recommendProjectsStorage({
      alreadyPrompted: sharedPref('projectsFolderPrompted') === true,
      customFolderSet: Boolean(sharedPref('projectsFolder')),
      existingCount: libraryProjects().length,
      systemDrive: (process.env.SystemDrive || 'C:').slice(0, 1),
      volumes: drives,
    });
    if (!plan.shouldPrompt || !plan.recommended) return;
    const rec = plan.recommended;
    const answer = await dialog.showMessageBox(win, {
      type: 'question',
      title: '工程保存位置',
      message: `C 盘可用空间约 ${plan.currentFreeGb} GB，建议把工程放到 ${rec.root.slice(0, 2)} 盘`,
      detail: `推荐位置：${rec.path}（该盘可用约 ${rec.freeGb} GB）。\n后期可随时在「设置 → 通用 → 存储」里修改并迁移已有工程。`,
      buttons: [`使用推荐位置（${rec.path}）`, '保持默认位置', '自选目录…'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (answer.response === 0) {
      usableFolder(rec.path);
      await studioApi('/api/prefs', 'PATCH', { projectsFolder: rec.path });
      setSharedPref('projectsFolderPrompted', true);
      showPage(HOME);
    } else if (answer.response === 1) {
      setSharedPref('projectsFolderPrompted', true);
    } else if (answer.response === 2) {
      const picked = await pickFolder({ title: '选择工程保存目录' });
      if (picked) {
        await studioApi('/api/prefs', 'PATCH', { projectsFolder: usableFolder(picked) });
        setSharedPref('projectsFolderPrompted', true);
        showPage(HOME);
      }
    }
  } catch (error) {
    log(`工程位置推荐跳过：${error?.message ?? error}\n`);
  }
}
function freeSpaceFor(folder) {
  try { const s = statfsSync(folder); return s.bavail * s.bsize; } catch { return null; }
}

/** The projects the chat's agents work in, and wait for an answer in, by Studio's ids (from their folders), on each tab. */
let projectPaths = new Map();
const agentFolders = { working: /** @type {string[]} */ ([]), asking: /** @type {string[]} */ ([]) };
async function tellTabsWorking({ working = agentFolders.working, asking = agentFolders.asking } = {}) {
  Object.assign(agentFolders, { working, asking });
  if (!tabs) return;
  if ([...working, ...asking].some((f) => !projectPaths.has(f))) {
    projectPaths = new Map((await studioApi('/api/projects').catch(() => ({ projects: [] }))).projects.map((p) => [p.path, p.id]));
  }
  const ids = (folders) => folders.map((f) => projectPaths.get(f)).filter(Boolean);
  if (tabs.setAgents(ids(agentFolders.working), ids(agentFolders.asking))) tellTabs();
}

async function studioApi(path, method = 'GET', body = undefined) {
  /* 高频只读接口优先走 parentPort 内存 RPC（不起 HTTP），任何异常都回退原 HTTP 通道 */
  if (method === 'GET' && !body && studio && typeof studio.rpc === 'function') {
    const rpcMethod = path === '/api/projects' ? 'projects:list' : path === '/api/prefs' ? 'prefs:get' : null;
    if (rpcMethod) {
      try { return await studio.rpc(rpcMethod, {}); } catch { /* 回退 HTTP */ }
    }
  }
  const res = await fetch(`${studio.origin}${path}`, {
    method,
    headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `Studio answered ${res.status}`);
  return res.json();
}

/**
 * A folder picked by the person (null: cancelled): with no options, one to open as a project (any folder: one not yet
 * a project becomes one); with Studio's own words and starting folder, any other (see folder-dialog.mjs).
 */
async function pickFolder(options) {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, folderDialogOptions(options));
  return canceled || !filePaths[0] ? null : filePaths[0];
}

/** 系统拖放要的图标：页面给的数据 URL，没有时用一个透明点（不挡拖影）。 */
const DRAG_DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function dragIcon(icon) {
  const image = nativeImage.createFromDataURL(typeof icon === 'string' && icon.startsWith('data:image/') ? icon : DRAG_DOT);
  return image.isEmpty() ? nativeImage.createFromDataURL(DRAG_DOT) : image;
}

/** `folder` 下不撞名的路径：`a.wav` 已在就试 `a (2).wav`。 */
function freeName(folder, name) {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let at = join(folder, name);
  for (let n = 2; existsSync(at); n += 1) at = join(folder, `${stem} (${n})${ext}`);
  return at;
}

/** File › Open Project…: the folder picked, shown in the window (Studio switches its pages to it). */
/** @param {boolean} save @param {string} [requested] */
/* 文件 › 保存 / 另存为（页面菜单栏的 文件 组，2026-12-23）：工程的文档格式就是 .hgc。
   保存不问人：把磁盘上这一版立刻记进工程目录的 Project.hgc，回报版本号（自动保存写的也是这份文件）。
   另存为只问一句存到哪儿：写一份自带素材的便携 .hgc —— 单个文件，可以整体拷到别的电脑再打开。 */
async function currentProjectRoot(expectedId = undefined) {
  const id = activeProjectId();
  if (!id) throw Error('请先打开一个工程');
  if (expectedId && id !== expectedId) throw Error('当前工程已切换，动效操作已取消，请在目标工程里重试');
  const { projects } = await studioApi('/api/projects');
  const root = projects.find((/** @type {{id:string}} */ p) => p.id === id)?.path;
  if (!root) throw Error('找不到当前工程的文件夹');
  if (activeProjectId() !== id) throw Error('当前工程已变化，请重新选择');
  return /** @type {string} */ (root);
}
const reason = (error) => (error instanceof Error ? error.message : String(error));

async function hgcSaveNow() {
  try {
    const root = await currentProjectRoot();
    const { saveHgc } = await import('./hgc.mjs');
    const saved = await saveHgc(root);
    return { ok: true, file: saved.file, revision: saved.revision };
  } catch (error) { return { ok: false, error: reason(error) }; }
}

async function hgcSaveAs(name) {
  try {
    const root = await currentProjectRoot();
    const asked = String(name || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || 'HHAIStudio 工程';
    const picked = await dialog.showSaveDialog(win, {
      title: '另存为 HGC 工程（素材一起带上，可单独移动）',
      defaultPath: join(app.getPath('documents'), asked.endsWith('.hgc') ? asked : asked + '.hgc'),
      filters: [{ name: 'HGC 工程', extensions: ['hgc'] }],
      properties: ['showOverwriteConfirmation', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true };
    const file = picked.filePath.toLowerCase().endsWith('.hgc') ? picked.filePath : picked.filePath + '.hgc';
    const { exportPortable } = await import('./hgc.mjs');
    return { ok: true, file: await exportPortable(root, dirname(file), file) };
  } catch (error) { return { ok: false, error: reason(error) }; }
}

async function projectHgc(save,requested) {
  if (!studio || !win) return;
  try {
    const { saveHgc, inspectHgc, revisionsHgc, restoreHgc, indexHgcMedia, compareHgc } = await import('./hgc.mjs');
    if (save) {
      const id = activeProjectId();
      if (!id) throw Error('请先打开一个工程');
      const { projects } = await studioApi('/api/projects');
      const root = projects.find((/** @type {{id:string}} */ p) => p.id === id)?.path;
      if (!root || activeProjectId() !== id) throw Error('当前工程已变化，请重新选择');
      const confirm = await dialog.showMessageBox(win, {
        message: '保存当前已写入磁盘的剪辑快照？',
        detail: root + '\n包含时间线、设置、字幕样式、标记、混音、多机位、画布与工程预设。自动保存每 30 秒合并连续编辑，保留最近 30 个自动版本及所有手动版本。普通快照不嵌入媒体。分享前请检查画布笔记、提示词和预设。',
        buttons: ['保存快照', '收集素材并另存…', '导出便携 .hgc…', '取消'], cancelId: 3,
        checkboxLabel:'保存快照时记录素材指纹，方便找回改名文件（读取完整素材）',
      });
      if (confirm.response === 2) {
        const target = await dialog.showOpenDialog(win, {
          title: '保存便携工程（包含时间线、画布历史版本和多机位引用的本地媒体）',
          properties: ['openDirectory','createDirectory'],
        });
        if (target.canceled || !target.filePaths[0] || activeProjectId() !== id) return;
        const {portableJob} = await import('./hgc-portable.mjs');
        const path = await portableJob('export',root,target.filePaths[0]);
        await dialog.showMessageBox(win,{message:'便携工程已保存，可单独移动此文件',detail:path});
        return;
      }
      if (confirm.response === 1) {
        const target = await dialog.showOpenDialog(win, {
          title: '选择存放副本的位置（包含整个 assets 目录和可识别的本地引用素材）',
          properties: ['openDirectory', 'createDirectory'],
        });
        if (target.canceled || !target.filePaths[0] || activeProjectId() !== id) return;
        const saved = await saveHgc(root);
        const row = (await revisionsHgc(saved.file)).find(r => r.id === saved.revision);
        if (!row) throw Error('无法定位已保存版本');
        const report = { unresolved: [], structured: false };
        const copy = await restoreHgc(saved.file, Number(row.id), String(row.digest), report, target.filePaths[0]);
        const motionMissing = report.unresolved.some((src) => /assets[\\/]motion[\\/]/i.test(src));
        await dialog.showMessageBox(win, {
          message: report.unresolved.length ? '副本已保存，部分素材需手动核对' : '已另存工程和素材，请整体移动文件夹',
          detail: [copy, ...report.unresolved, ...(motionMissing ? ['（含历史动效成片缺失或与该版本源不一致，请在副本里选中对应动效重新同步/渲染）'] : [])].join('\n'),
        });
        return;
      }
      if (confirm.response !== 0 || activeProjectId() !== id) return;
      const result = await saveHgc(root);
      let detail=result.file;
      if (confirm.checkboxChecked) {
        const index=await indexHgcMedia(result);
        detail+='\n已记录 '+index.count+' 个素材指纹，未记录 '+index.missing.length+' 项。';
      }
      await dialog.showMessageBox(win, { message: '已保存快照 v' + String(result.revision), detail });
      return;
    }
    const file = requested ?? (await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'HGC', extensions: ['hgc'] }] })).filePaths[0];
    if (!file) return;
    const info = await inspectHgc(file).catch(() => null);
    if (info?.portable) {
      const target = await dialog.showOpenDialog(win, {
        title:info.linkedMedia ? '请选择工作副本位置，仅打开可信来源的便携工程' : '旧版便携工程仅收集时间线媒体，请核对画布和多机位素材',
        properties:['openDirectory','createDirectory'],
      });
      if (target.canceled || !target.filePaths[0]) return;
      const {portableJob} = await import('./hgc-portable.mjs');
      const path = await portableJob('open',file,target.filePaths[0]);
      const opened = await studioApi('/api/open','POST',{path,fallback:0});
      if (opened.project?.id) openInTabs('/projects/'+encodeURIComponent(opened.project.id));
      focusWindow();
      return;
    }
    if (!info || info.changed || (!requested && Number(info.revision) > 1)) {
      const answer = info?.missingTimeline ? {response:1} : await dialog.showMessageBox(win, {
        message: !info ? '当前快照无法验证' : info.changed ? '目录内容与快照不一致' : '打开工程或恢复历史版本',
        detail: info?.recovery
          ? '与快照 v'+info.revision+' 不同的内容：'+info.changes.join('、')+'。\n“保留两版并打开”会固定此快照，将磁盘上的编辑另存为新版本，然后打开当前工程。'
          : '恢复会创建独立副本，原工程保持不变。',
        buttons: ['取消', '查看历史版本', ...(info ? [info.recovery ? '保留两版并打开' : '打开当前工程'] : [])], cancelId: 0,
        defaultId: info && !info.changed ? 2 : 0,
      });
      if (answer.response === 0) return;
      if (answer.response === 2 && info?.recovery)
        await saveHgc(info.root,false,false,{recovery:info.recovery});
      if (answer.response === 1) {
        let offset = 0;
        for (;;) {
          const rows = await revisionsHgc(file, offset);
          if (!rows.length) throw Error('未找到可恢复版本');
          const page = rows.slice(0, 5);
          const buttons = ['取消', ...page.map(r => 'v' + String(r.id) + '  ' + new Date(String(r.at)).toLocaleString())];
          const older = rows.length > 5 ? buttons.push('更早版本') - 1 : -1;
          const newer = offset ? buttons.push('更新版本') - 1 : -1;
          const choice = await dialog.showMessageBox(win, {message:info?.missingTimeline ? '工作时间线缺失，请选择要恢复的版本' : '选择恢复版本', buttons, cancelId:0});
          if (!choice.response) return;
          if (choice.response === older) { offset += 5; continue; }
          if (choice.response === newer) { offset -= 5; continue; }
          const revision = page[choice.response - 1];
          const comparison=info && revision.id!==info.revision
            ? await compareHgc(file,Number(revision.id),String(revision.digest)).catch(()=>null) : null;
          const summary=comparison ? '与最新快照 v'+comparison.base.id+' 比较，'+
            (comparison.changes.join('、') || '工程内容相同')+'。\n' : '';
          const confirm = await dialog.showMessageBox(win, {
            message: '将版本 v' + String(revision.id) + ' 恢复为副本？',
            detail: summary+'只恢复可信来源的工程。默认复制当前 assets 及引用的本地媒体。选择其他素材目录后，已记录指纹的素材可按内容找回改名文件，其余按原相对路径匹配，请核对同名文件。',
            ...(info ? {checkboxLabel:'从其他目录找回引用素材', checkboxChecked:false} : {}),
            buttons: ['取消', '在原目录旁恢复', '选择其他位置…',...(comparison?.choices.length ? ['局部恢复…'] : [])], cancelId:0,
          });
          let partial;
          if (confirm.response===3 && comparison) {
            const pick=await dialog.showMessageBox(win,{
              message:'从 v'+revision.id+' 取回哪项内容？',
              detail:'以快照 v'+comparison.base.id+' 创建新副本，仅替换所选项目。未保存的编辑不会带入。请核对标记位置与当前时间线是否匹配。',
              buttons:['取消',...comparison.choices.map(item=>item.label)],cancelId:0,
            });
            if (!pick.response) return;
            partial={base:comparison.base,name:comparison.choices[pick.response-1].name};
          }
          let destination;
          if (confirm.response === 2 || partial) {
            const target = await dialog.showOpenDialog(win, {
              title:'在原工程目录以外选择恢复位置', properties:['openDirectory','createDirectory'],
            });
            if (target.canceled || !target.filePaths[0]) return;
            destination = target.filePaths[0];
          } else if (confirm.response !== 1) return;
          let mediaRoot;
          if (confirm.checkboxChecked) {
            const media = await dialog.showOpenDialog(win, {
              title:'选择包含原素材目录结构的工程根目录', properties:['openDirectory'],
            });
            if (media.canceled || !media.filePaths[0]) return;
            mediaRoot = media.filePaths[0];
          }
          const report = { unresolved: [], structured: false };
          const root = await restoreHgc(file, Number(revision.id), String(revision.digest), report, destination, mediaRoot,partial);
          const missing = report.unresolved;
          const motionMissing = missing.some((src) => /assets[\\/]motion[\\/]/i.test(src));
          const done = await dialog.showMessageBox(win, {
            message: motionMissing ? '副本已创建，含动效成片需重新渲染' : missing.length ? '副本已创建，请核对素材' : '副本已校验',
            detail: [root,...missing.slice(0,8),...(missing.length>8 ? ['还有 '+(missing.length-8)+' 项'] : []),
              ...(motionMissing ? ['动效源已按所选历史版本恢复；历史渲染成片未混入当前版本，请进入副本后重新「同步到主界面」渲染成片。'] : [])].join('\n'),
            buttons:['关闭','打开副本'], cancelId:0,
          });
          if (done.response === 1) {
            const opened = await studioApi('/api/open', 'POST', { path: root, fallback: 0 });
            if (opened.project?.id) openInTabs('/projects/'+encodeURIComponent(opened.project.id));
            focusWindow();
          }
          return;
        }
      }
    }
    if (!info) return;
    const opened = await studioApi('/api/open', 'POST', { path: info.root, fallback: 0 });
    if (opened.project?.id) openInTabs('/projects/'+encodeURIComponent(opened.project.id));
    focusWindow();
  } catch (e) {
    await dialog.showMessageBox(win, { type: 'warning', message: 'HGC 操作未完成', detail: e instanceof Error ? e.message : String(e) });
  }
}

async function openProjectFolder() {
  const folder = await pickFolder();
  if (!folder || !studio) return;
  try {
    await studioApi('/api/open', 'POST', { path: folder, fallback: 0 });
    focusWindow();
  } catch (error) {
    void dialog.showMessageBox(win, { type: 'warning', message: 'This folder can’t be opened as a project.', detail: error.message });
  }
}

/* the own key, sealed with the system's keychain where there is one (macOS Keychain, Windows DPAPI) */
const seal = (text) => (safeStorage.isEncryptionAvailable() ? Buffer.concat([Buffer.from('enc:'), safeStorage.encryptString(text)]) : Buffer.from(`raw:${text}`));
const unseal = (data) => {
  const kind = data.subarray(0, 4).toString();
  return kind === 'enc:' ? safeStorage.decryptString(data.subarray(4)) : data.subarray(4).toString();
};

/** The page's theme (Studio's), for the window behind it and the system's menus and dialogs. */
function setTheme(next) {
  theme = next === 'light' ? 'light' : 'dark';
  nativeTheme.themeSource = theme;
  win?.setBackgroundColor(BACKGROUND[theme]);
  for (const v of views.values()) v.setBackgroundColor(BACKGROUND[theme]);
  if (windows) win?.setTitleBarOverlay?.(overlayColours(theme));
}

/** the notifications shown and not yet clicked or closed: one let go is garbage collected, and its click lost (macOS) */
const notices = new Set();
/** how many of them a long session keeps: an older one is closed, in Notification Center and Action Center too */
const NOTICES_KEPT = 20;

/**
 * A turn of the chat's done, stopped by an error, or waiting for the person's answer: a notification of the system's,
 * while the window is not in front and Settings › General leaves them on (turn-notices.mjs). Clicking it brings the
 * window back on that project's tab. The taskbar button flashes (Windows), the Dock icon bounces once (macOS).
 * @param {{ kind: 'done' | 'failed' | 'asking', agent: string, cwd: string, meta: any, error?: string }} turn
 */
async function noticeTurn({ kind, agent, cwd, meta, error }) {
  if (!win || quitting || !Notification.isSupported()) return;
  const project = typeof meta?.projectTitle === 'string' && meta.projectTitle ? meta.projectTitle : basename(cwd);
  const notice = turnNotice(kind, {
    project, agent: agent === 'byok' ? null : AGENTS[agent]?.label ?? agent, error, inFront: win.isFocused() && win.isVisible(),
    on: readPreferences(DATA).notify, language: appLanguage(state.language, app.getPreferredSystemLanguages()),
  });
  if (!notice) return;
  const shown = new Notification({ title: notice.title, body: notice.body });
  const done = () => notices.delete(shown);
  shown.on('click', () => {
    done();
    focusWindow();
    void (async () => {
      if (!projectPaths.has(cwd)) projectPaths = new Map((await studioApi('/api/projects').catch(() => ({ projects: [] }))).projects.map((p) => [p.path, p.id]));
      newTab(projectPaths.get(cwd));
    })();
  });
  shown.on('close', done);
  notices.add(shown);
  for (const old of notices) { if (notices.size <= NOTICES_KEPT) break; notices.delete(old); old.close(); }
  shown.show();
  if (windows) win.flashFrame(true);
  else app.dock?.bounce('informational');
}

/** Tell Studio which folders the chat's agents are working in now. */
function tellWorking(/** @type {string[]} */ folders) {
  studio?.child.postMessage({ type: 'working', folders });
  void tellTabsWorking({ working: folders });
}

/** Studio's questions for the person's agent that are being answered, by id: each stops with its controller. */
const asked = new Map();

/**
 * Studio asks an agent a question of its own. Canvas writing names its model; other requests use the chat's last
 * agent or the first one ready in Settings → Agents. None ready:
 * `code: 'no-agent'`, so Studio says to connect one.
 * @type {import('./studio.mjs').AskHandler}
 */
function answerStudio(message, reply) {
  if (message.type === 'ask-cancel') { asked.get(message.id)?.abort(); return; }
  const ready = (roster?.list() ?? []).filter((a) => a.status === 'ready').map((a) => a.id);
  const last = localAgents?.lastAgent();
  const agent = message.model?.agent ?? (last && ready.includes(last) ? last : ready[0]);
  if (!agent || !ready.includes(agent) || !localAgents) { reply({ type: 'answer', id: message.id, error: 'No agent is connected.', code: 'no-agent' }); return; }
  const stop = new AbortController();
  asked.set(message.id, stop);
  localAgents.ask(agent, String(message.text ?? ''), stop.signal, message.model?.options, message.images)
    .then((text) => reply({ type: 'answer', id: message.id, text }))
    .catch((error) => { if (!stop.signal.aborted) reply({ type: 'answer', id: message.id, error: error?.message ?? String(error), ...(error?.code ? { code: String(error.code) } : {}) }); })
    .finally(() => asked.delete(message.id));
}

/** when the running Studio started, and the wait before it did (studio-restart.mjs) */
let startedAt = 0;
let restartWait = 0;

/** CUDA 探测与远端音色状态（runtime/）：一个管理器用整个窗口的生命周期，Studio 用它给的环境启动 */
let runtimeManager = null;
let liveEnv = null;
let cudaRestarting = false;
let studioStarting = false;
let lastStudioReadyAt = 0;
let failedRetryTimer = null;
let failedRetryBusy = false;
let failedAutoCount = 0;
let lastStudioStartError = '';

/** 上次或本机已安装的 CUDA 运行时：先真跑一次 `--list-devices` 验证它在这台机器当前显卡/驱动上能用，
 *  才在 Studio 启动前接上。首次启动（尚无 runtime-state.json）也从默认 cudaRoot 定位，避免先无 CUDA 启动、
 *  再被 runtimeManager 关掉重启一次、打断刚打开的项目页；换机/换卡/换驱动后旧缓存则不会被盲灌。 */
async function verifiedCachedCudaDir() {
  const candidates = [];
  const fromState = cachedCudaDir();
  if (fromState) candidates.push(fromState);
  try {
    let cudaRoot = runtimeConfig({ env: process.env, dataDir: DATA }).cudaRoot;
    try {
      const kept = JSON.parse(readFileSync(join(DATA, 'runtime-state.json'), 'utf8'));
      if (typeof kept?.cudaDir === 'string' && kept.cudaDir.trim()) cudaRoot = kept.cudaDir.trim();
    } catch { /* first launch: no runtime-state.json yet */ }
    const found = locateCudaRuntime({ root: cudaRoot, gpuArch: null });
    if (found?.dir && !candidates.includes(found.dir)) candidates.push(found.dir);
  } catch { /* locate best-effort */ }
  for (const dir of candidates) {
    try {
      const checked = await probeRuntime(dir, { timeoutMs: 15_000 });
      if (checked.ok) return dir;
      log(`cached CUDA runtime at ${dir} failed device probe (${checked.reason}); not pre-applying\n`);
    } catch { /* try next candidate */ }
  }
  return null;
}

function cachedCudaDir() {
  try {
    const said = JSON.parse(readFileSync(join(DATA, 'runtime-state.json'), 'utf8'));
    const dir = String(said?.cudaRuntimeDir ?? '');
    if (!dir) return null;
    return existsSync(join(dir, process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli')) ? dir : null;
  } catch {
    return null;
  }
}

function clearFailedView() {
  clearTimeout(failedRetryTimer);
  failedRetryTimer = null;
  failedAutoCount = 0;
  const fv = views.get('failed');
  if (!fv) return;
  views.delete('failed');
  try { win?.contentView.removeChildView(fv); } catch { /* already removed */ }
  try { if (!fv.webContents.isDestroyed()) fv.webContents.close(); } catch { /* noop */ }
}

function showFailedPage(message) {
  if (!win || quitting) return;
  const existing = views.get('failed');
  if (existing && !existing.webContents.isDestroyed()) {
    existing.setVisible(true);
    return;
  }
  const v = makeView('failed');
  v.setVisible(true);
  void v.webContents.loadFile(here('./failed.html'), { query: { message: String(message ?? '') } });
  win.show?.();
  scheduleFailedAutoRetry();
}

function scheduleFailedAutoRetry() {
  clearTimeout(failedRetryTimer);
  if (quitting || failedAutoCount >= 8) return;
  failedRetryTimer = setTimeout(() => {
    failedRetryTimer = null;
    failedAutoCount += 1;
    void startStudioWithRetry({ auto: true });
  }, 15_000);
  failedRetryTimer.unref?.();
}

async function startStudioWithRetry({ manual = false } = {}) {
  if (quitting || failedRetryBusy) return false;
  if (studio && !views.get('failed')) return true;
  failedRetryBusy = true;
  clearTimeout(failedRetryTimer);
  failedRetryTimer = null;
  if (manual) failedAutoCount = 0;
  const maxAttempts = manual ? 2 : 3;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        log(`Studio start attempt ${attempt}/${maxAttempts}${manual ? ' (manual retry)' : ''}...\n`);
        await runStudio(liveEnv);
        log(`Studio started on attempt ${attempt}\n`);
        return true;
      } catch (error) {
        lastStudioStartError = String(error?.message ?? error).slice(0, 300);
        log(`Studio did not start (attempt ${attempt}/${maxAttempts}): ${error.stack ?? error}\n`);
        if (attempt < maxAttempts) await new Promise((r) => setTimeout(r, attempt * 3000));
      }
    }
  } finally {
    failedRetryBusy = false;
  }
  if (!quitting) {
    showFailedPage(lastStudioStartError);
    scheduleFailedAutoRetry();
  }
  return false;
}

ipcMain.handle('desktop:studio:retry-start', (event) => {
  if (views.get('failed')?.webContents !== event.sender) throw new Error('unauthorized');
  return startStudioWithRetry({ manual: true });
});

async function runStudio(env) {
  startedAt = Date.now();
  studioStarting = true;
  try {
  studio = await startWindowStudio({
    onAsk: answerStudio,
    /* a project renamed: the chat's agents between turns in its folder stop (their next turn resumes them) */
    onRelease: (folder) => localAgents?.release(folder),
    home: env.OPENFILM_HOME,
    port: IDENTITY.studioPort,
    /* Studio serves the window's page as its editor (shell/: its editor with the chat beside it) */
    /* its diagnostic file takes the app's own logs too (Studio's diagnostics.mjs) */
    env: { ...env, OPENFILM_EDITOR_DIR: here('../shell/dist/'), OPENFILM_APP_LOGS: LOGS, OPENFILM_DESKTOP_VERSION: app.getVersion() },
    log,
    onOpen: (url) => {
      /* Studio would open a browser for an address of its own: in the desktop shell that URL belongs in a project
         tab (also covers the pages===0 fallback before HOME's events socket connected), never an external browser. */
      if (studio && url.startsWith(studio.origin)) {
        try {
          const u = new URL(url);
          const to = u.searchParams.get('to') || (u.pathname.startsWith('/projects/') ? u.pathname + u.search : null);
          if (to) void projectCore.open({ to });
        } catch { /* focus below */ }
        focusWindow();
      }
      else if (/^https?:/i.test(url)) void shell.openExternal(url);
    },
    onBrowser: (message) => {
      if (message.type === 'ffmpeg') { if (!ffmpegFetching) tellFfmpeg(message.found); }
      else broadcast('desktop:studio-browser', message);
    },
    onExit: (code) => {
      void hgcLaunch.ready(false);
      if (quitting) return;
      /* stopping again and again at once: started again later each time (studio-restart.mjs) */
      restartWait = restartDelay(restartWait, Date.now() - startedAt);
      log(`Studio stopped (${code}); starting it again in ${restartWait / 1000} s\n`);
      setTimeout(() => void runStudio(liveEnv ?? env).catch((error) => log(`Studio did not start again: ${error.message}\n`)), restartWait);
    },
  });
  } finally {
    studioStarting = false;
  }
  lastStudioReadyAt = Date.now();
  clearFailedView();
  /* a Studio started again hears where the agents are working */
  tellWorking(localAgents?.working() ?? []);
  void ensureDesktopControlPipe().catch((e) => log(`Control pipe unavailable (fallback to HTTP): ${e?.message ?? e}\n`));
  /* the first time, the tabs; a Studio started again: each page stays where it was */
  if (!tabs) {
    await openTabs();
    setTimeout(() => void maybePromptProjectsStorage(), 1200);
    const queued = pendingOpenTo;
    pendingOpenTo = null;
    if (queued) openInTabs(queued);
    void hgcLaunch.ready(true);
    return;
  }
  for (const [id, v] of views) {
    const at = v.webContents.getURL();
    await v.webContents.loadURL(pageAddress(tabs.get(id), at.startsWith('http') ? new URL(at).pathname : null));
  }
  /* the stage window too: its page came from the Studio that stopped */
  if (stage && !stage.view.webContents.isDestroyed()) await stage.view.webContents.loadURL(stageAddress(stage.projectId));
  void hgcLaunch.ready(true);
}

/**
 * The built-in library as plain files, when the installer unpacked one beside `app.asar` (electron-builder's
 * `asarUnpack`): Studio reads previews, posters and pages from the disk instead of through the archive, which is what
 * the drawer shows. Absent in development, where the package's own `library/` is already a folder.
 * @returns {Record<string, string>}
 */
function builtInLibraryEnv() {
  if (!app.isPackaged) return {};
  for (const name of ['hhai-studio','openfilm']) {
    const at = join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', name, 'library');
    if (existsSync(join(at, 'index.json'))) return { OPENFILM_BUILT_IN_LIBRARY: at };
  }
  return {};
}

async function start() {
  /* Windows' registered apps, read from now on: the first look at the agents and a conversation reopened at once wait for them */
  if (windows) void firstWindowsApps();

  const shellEnv = await loginShellEnvironment();
  const env = childEnvironment({
    shell: shellEnv,
    extra: {
      OPENFILM_HOME: IDENTITY.studioHome ?? process.env.OPENFILM_HOME ?? join(app.getPath('home'), '.hhai-studio'),
      /* the bundled library, as the installer unpacked it: previews and pages read from plain files, not from the asar */
      ...builtInLibraryEnv(),
      ...(FLAVOR !== 'release' ? { OPENFILM_ACCOUNT_DEVICE: PRODUCT_NAME } : {}),
      /* the projects library: the flavour's own, unless the environment names another (an operator's choice wins) */
      /* Job Guard 守护器监听这个主进程 PID：主进程退出/被杀即清掉所有常驻引擎；Studio 重启不影响引擎 */
      OPENFILM_MAIN_PID: String(process.pid),
      ...((process.env.OPENFILM_LIBRARY ?? IDENTITY.library) ? { OPENFILM_LIBRARY: process.env.OPENFILM_LIBRARY ?? IDENTITY.library } : {}),
      /* a flavour with a home of its own still shares the person's library (src/locations.mjs) */
      ...(IDENTITY.sharedHome ? { OPENFILM_SHARED_HOME: IDENTITY.sharedHome } : {}),
      /* the app names Studio's home, which would put exports inside it (Studio's rule for a home kept apart): the
         Desktop, where `openfilm` puts them, unless this is a flavour with a home of its own */
      ...(IDENTITY.studioHome || process.env.OPENFILM_EXPORTS ? {} : { OPENFILM_EXPORTS: app.getPath('desktop') }),
      /* another examples index (a file, to try one), passed through when run from source */
      ...(process.env.OPENFILM_EXAMPLES_INDEX ? { OPENFILM_EXAMPLES_INDEX: process.env.OPENFILM_EXAMPLES_INDEX } : {}),
      /* another OpenFilm service (a local one, to develop it), passed through when run from source */
      ...(process.env.OPENFILM_API_URL ? { OPENFILM_API_URL: process.env.OPENFILM_API_URL } : {}),
    },
  });

  /* CUDA 运行时由独立安装包装好，这里只找它、问它；上次用过的那份在 Studio 启动前就接上 */
  const appliedCuda = await verifiedCachedCudaDir();
  runtimeManager = createRuntimeManager({
    dataDir: DATA,
    env,
    localVersion: app.getVersion(),
    appliedRuntimeDir: appliedCuda,
    onState: (next) => { broadcast(RUNTIME_STATE, next); },
    onCudaReady: (dir) => {
      /* Studio child env is fixed at fork time: apply to liveEnv AND actually restart Studio (studio.restart()
         stops gracefully with onExit firing, so runStudio starts it with the new env and reloads open pages). */
      if (liveEnv) Object.assign(liveEnv, withCudaRuntime(liveEnv, dir));
      if (cudaRestarting || quitting) return;
      cudaRestarting = true;
      log(`CUDA runtime ready (${dir}); Studio restarts to use it\n`);
      const restartStudio = () => {
        if (quitting) { cudaRestarting = false; return; }
        if (!studio || studioStarting || Date.now() - lastStudioReadyAt < 15_000) { setTimeout(restartStudio, 2000); return; }
        Promise.resolve(studio.restart()).then(
          () => { cudaRestarting = false; },
          (error) => { cudaRestarting = false; log(`CUDA Studio restart failed: ${error?.message ?? error}\n`); },
        );
      };
      setTimeout(restartStudio, 1200);
    },
  });

  /* what the installer brings (scripts/release.mjs): ffmpeg and ffprobe, first on the PATH of Studio and of the
     agents' `openfilm` command, and the headless browser Studio and `openfilm` draw pages in. A build without them
     (from source): no ffmpeg on this computer, the app's own goes first on the PATH and is downloaded once the window
     is up (they find it the moment it lands); the browser, Studio downloads the first time (studio-process.mjs) */
  const runtime = app.isPackaged ? join(process.resourcesPath, 'runtime') : null;
  const ownFfmpeg = runtime && ffmpegIn(join(runtime, 'ffmpeg')) ? join(runtime, 'ffmpeg') : null;
  const needFfmpeg = !ownFfmpeg && !ffmpegOnPath(env.PATH) && ffmpegDownloadable();
  const ffmpegHere = ownFfmpeg ?? (needFfmpeg ? ffmpegDir(DATA) : null);
  if (ffmpegHere) env.PATH = [ffmpegHere, env.PATH].join(PATH_SEP);
  const browsers = runtime && existsSync(join(runtime, 'ms-playwright')) ? { PLAYWRIGHT_BROWSERS_PATH: join(runtime, 'ms-playwright') } : {};
  Object.assign(env, browsers);

  /* the bundled runtime goes on the PATH before the CUDA copy is made: withCudaRuntime copies env, so a copy made
     earlier would leave the bundled ffmpeg behind and Studio would resolve the system ffmpeg instead */
  liveEnv = appliedCuda ? withCudaRuntime(env, appliedCuda) : env;

  const display = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1480, display.width);
  const height = Math.min(920, display.height);
  const fallback = { x: display.x + Math.round((display.width - width) / 2), y: display.y + Math.round((display.height - height) / 2), width, height };
  const displays = screen.getAllDisplays();
  const bounds = recoverBounds(placeOnDisplays(state.bounds, displays, fallback), displays, screen.getPrimaryDisplay().id);

  win = new BaseWindow({
    ...bounds,
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: BACKGROUND[theme],
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 10 } } : {}),
    /* Windows: no title bar either; its own buttons drawn over Studio's top bar, at its right, in its colors.
       thickFrame:false 去掉 Win11 给无边框窗口留的 8 px 缩放边（页面画不进去、背后的窗口会从缝里透出来）；
       代价是系统的拖边缩放/阴影/贴边吸附一起没了，所以缩放由页里的边条自己拖（shell/window-edges.tsx）。 */
    ...(windows ? { titleBarStyle: 'hidden', titleBarOverlay: overlayColours(theme), thickFrame: false, autoHideMenuBar: true, ...(ICON ? { icon: ICON } : {}) } : {}),
  });
  if (windows && ICON) win.setIcon(ICON);
  if (state.maximized) win.maximize();
  opened.add({ id: MAIN_WINDOW, kind: 'main', window: win });

  win.on('resize', layout);
  /* the taskbar button a turn's notification set flashing (noticeTurn) stops once the window is in front */
  if (windows) win.on('focus', () => win?.flashFrame(false));
  win.on('resized', () => { saveState(); refreshStageTarget(); });
  win.on('moved', () => { saveState(); refreshStageTarget(); });
  win.on('enter-full-screen', () => broadcast('desktop:full-screen', true));
  win.on('leave-full-screen', () => broadcast('desktop:full-screen', false));
  cancelWindowClose = keepWindowOnClose(win, { mac, isQuitting: () => quitting, save: saveState });
  /* the main window is the app: closed, the stage window closes with it and the app ends (W1) */
  win.on('closed', () => {
    const { close, quit } = windowsToCloseOnClose(opened.list(), MAIN_WINDOW);
    if (close.length) closeStageWindow('main closed');
    closeAllSatellites('main closed');
    win = null;
    views.clear();
    pagePresentation = null;
    opened.remove(MAIN_WINDOW);
    if (quit) app.quit();
  });

  const stopWatchingDisplays = watchDisplays(screen, powerMonitor, () => [
    win, stage?.dragging || stage?.finishing ? null : stage?.window,
    ...Array.from(satellites.values(), entry => entry.window),
  ], error => log('display recovery: ' + String(error) + '\n'));
  win.once('closed', stopWatchingDisplays);

  ipcMain.on('desktop:theme', (event, next) => { if (fromHost(event)) setTheme(next); });
  /* the page's language, kept for what the app shows before a page is up, and the menu bar's (showMenu) */
  let menuLanguage = null;
  ipcMain.on('desktop:language', (event, next) => {
    if (!fromPage(event) || typeof next !== 'string' || next === state.language) return;
    state = { ...state, language: next.slice(0, 20) };
    try { writeWindowState(DATA, state); } catch { /* kept until next time */ }
    showMenu();
  });
  ipcMain.handle('desktop:hello', (event) => {
    if (!fromHost(event) && !(event.senderFrame === event.sender.mainFrame &&
      [...satellites.values()].some(entry => entry.view.webContents === event.sender))) throw new Error('not one of the window\'s pages');
    return { flavor: FLAVOR, version: app.getVersion(), ffmpeg: ffmpegFound, chatOpen: state.chatOpen, chatWidth: state.chatWidth, chatMin: CHAT_MIN, studioMin: STUDIO_MIN, fullScreen: Boolean(win?.isFullScreen()) };
  });

  /* ── 更新（src/updates.mjs）：设置 → 关于 的「检查更新」、菜单的「检查更新…」、顶栏那颗「重启」 ──
     源是配置文件或环境变量给的；没有源就是 off（界面如实说这个安装不提供更新）。查到新版自动在后台下载，
     下完校验 sha512 才 ready；「重启并安装」跑安装包（/S 静默装）然后退出，安装包自己会把新版本打开。 */
  const updateFeed = readUpdateFeed({ userData: DATA, env: process.env });
  const updates = createUpdates({
    currentVersion: app.getVersion(),
    feeds: updateFeed.feeds,
    dir: join(app.getPath('temp'), 'hhai-update'),
    spawnInstaller: (file) => { spawn(file, ['/S'], { detached: true, stdio: 'ignore' }).unref(); },
    quit: () => { quitting = true; app.quit(); },
  });
  updates.onState((next) => broadcast('desktop:update:state', next));
  log(`updates: ${updateFeed.feeds.length ? `${updateFeed.feeds.join(' → ')} (${updateFeed.from})` : 'no feed (off)'}\n`);
  ipcMain.handle('desktop:update:state', (event) => (fromHost(event) ? updates.state() : null));
  ipcMain.handle('desktop:update:check', (event) => (fromHost(event) ? updates.check() : null));
  ipcMain.handle('desktop:update:restart', (event) => (fromHost(event) ? updates.restart() : { ok: false, error: 'install-failed' }));
  /* 打包版才自动查（开发里跑的是源码）；开窗 20 秒后一次，之后每 6 小时一次。
     源默认就是项目自己的发布地址，所以装了就有更新；update.json 里 autoCheck:false 才算关。 */
  if (app.isPackaged && updateFeed.feeds.length) {
    const look = () => { void updates.check(); };
    setTimeout(look, 20_000).unref?.();
    setInterval(look, 6 * 3_600_000).unref?.();
  }

  /* ── 屏幕录制：OpenScreen 的 wgc-capture（MIT，Windows Graphics Capture + Media Foundation，进程边界通信） ── */
  let recordWorker = null;
  const recordState = { running: false, startedAt: null, paused: false, last: null, error: null, spotlight: [] };
  /* 这一段是桌面按 F9 起的（不是页面点开始的）：beginRecording 开头取走、录完用来决定要不要发通知 */
  let hotkeyThisRun = false;
  const recordWorkerExe = () => (app.isPackaged
    ? resolveWorkerExe(process.resourcesPath)
    : join(app.getAppPath(), 'runtime', 'wgc-capture', 'wgc-capture.exe'));
  /* Whether this app can record the screen at all: the helper is a Windows program, and it ships with the app. The page
     asks before it offers the button, so an unavailable one says why instead of failing on the first click. */
  const recordAvailability = () => (process.platform !== 'win32'
    ? { available: false, reason: 'platform', systemAudio: false }
    : existsSync(recordWorkerExe())
      ? { available: true, reason: null, systemAudio: recordSystemAudioCapability() }
      : { available: false, reason: 'missing', systemAudio: false });
  /* 系统声：wgc-capture 用 WASAPI loopback 直接混一轨 AAC，能力由它自己的编译期开关决定（源码里恒开）——
     所以这里不再读旧插件的能力清单，随包有这个 exe 就有系统声。 */
  const recordSystemAudioCapability = () => process.platform === 'win32' && existsSync(recordWorkerExe());
  /* the worker records in physical pixels, this app's displays are laid out in DIPs: the same point twice (Windows only) */
  const recordPhysical = (point) => (windows && typeof screen.dipToScreenPoint === 'function' ? screen.dipToScreenPoint(point) : point);
  const recordScreenBounds = () => virtualScreenRect(screen.getAllDisplays(), recordPhysical);
  /* the screens the panel may pick an area on: each also says where it starts in the recorder's pixels, so the panel
     can place a region typed in by hand (no screen picture needed) on the screen it belongs to */
  const recordDisplays = () => screen.getAllDisplays().map((display, index) => {
    const origin = recordPhysical({ x: display.bounds.x, y: display.bounds.y });
    return {
      id: String(display.id),
      label: typeof display.label === 'string' ? display.label.trim() : '',
      index: index + 1,
      width: Math.max(1, Math.round(display.size.width * display.scaleFactor)),
      height: Math.max(1, Math.round(display.size.height * display.scaleFactor)),
      x: Math.round(origin.x),
      y: Math.round(origin.y),
      primary: display.id === screen.getPrimaryDisplay().id,
    };
  });
  /* a picture of one whole screen, for drawing the area on: its pixels line up with the worker's */
  const recordScreenShot = async (displayId) => {
    const displays = screen.getAllDisplays();
    const display = displays.find((one) => String(one.id) === String(displayId)) ?? null;
    if (!display) return { ok: false, reason: 'notFound' };
    const width = Math.max(1, Math.round(display.size.width * display.scaleFactor));
    const height = Math.max(1, Math.round(display.size.height * display.scaleFactor));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height }, fetchWindowIcons: false })
      .catch(() => []);
    const source = sources.find((one) => one.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : null);
    if (!source || source.thumbnail.isEmpty()) return { ok: false, reason: 'shot' };
    const size = source.thumbnail.getSize();
    const origin = recordPhysical({ x: display.bounds.x, y: display.bounds.y });
    return {
      ok: true,
      url: `data:image/jpeg;base64,${source.thumbnail.toJPEG(84).toString('base64')}`,
      width: size.width,
      height: size.height,
      left: Math.round(origin.x),
      top: Math.round(origin.y),
    };
  };
  /* 摄像头列表：ffmpeg 的 dshow 枚举（枚举失败也算"这台机器没有摄像头"，不是错误），本机实测确实一台也没有 */
  const recordCameras = () => new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve({ ok: true, cameras: [] }); return; }
    let said = '';
    let done = false;
    const finish = (answer) => { if (!done) { done = true; resolve(answer); } };
    try {
      const child = spawn('ffmpeg', ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], { env: liveEnv, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr?.on('data', (chunk) => { said = (said + String(chunk)).slice(-8000); });
      child.on('error', () => finish({ ok: false, cameras: [], reason: 'ffmpeg' }));
      child.on('close', () => finish({ ok: true, cameras: parseCameraDevices(said) }));
      setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ ok: false, cameras: [], reason: 'timeout' }); }, 6000).unref();
    } catch {
      finish({ ok: false, cameras: [], reason: 'ffmpeg' });
    }
  });
  /* 本机搜索（放大镜改成搜这台电脑）：问 Everything 的 es.exe，只要图片 / 音频 / 视频。
     三条实测事实写在 computer-search.mjs 的文件头：为什么用 es.exe、为什么结果落 UTF-8 临时文件、为什么一个词一个参数。 */
  /** 找到的 es.exe（undefined = 还没找过，null = 这台机器上没有）。找一次记一辈子：装在包里不会中途出现。 */
  let esFound;
  const esExe = () => {
    if (esFound !== undefined) return esFound;
    const packed = process.resourcesPath ? join(process.resourcesPath, 'runtime', 'es', 'es.exe') : '';
    esFound = esPathCandidates({ resources: packed, env: process.env })
      .find((one) => { try { return existsSync(one); } catch { return false; } }) ?? null;
    return esFound;
  };
  /** Everything 本体在哪（undefined = 还没找过，null = 没装）。只在「装了但没开」时用来把它拉起来，从不替人安装。 */
  let everythingFound;
  const everythingExe = () => {
    if (everythingFound !== undefined) return everythingFound;
    everythingFound = everythingPathCandidates({ env: process.env })
      .find((one) => { try { return existsSync(one); } catch { return false; } }) ?? null;
    return everythingFound;
  };
  /**
   * 本机搜索问不动时，页面上那一下按钮：装了没开就把它拉起来，没装就打开下载页。
   * 不随包 Everything（见 computer-search.mjs 的说明）：装不装、装哪一版是用户自己的决定。
   */
  const searchSetup = async (action) => {
    if (process.platform !== 'win32') return { ok: false, action };
    if (String(action) === 'download') {
      await shell.openExternal(EVERYTHING_DOWNLOAD);
      return { ok: true, action: 'download' };
    }
    const exe = everythingExe();
    if (exe) {
      try {
        spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
        return { ok: true, action: 'launch', exe };
      } catch (error) {
        log(`search: 起不了 Everything ${String(error?.message ?? error)}\n`);
      }
    }
    /* 没装：一键下载官方安装包，存到临时目录，验过是 exe 才交给系统去跑（安装界面里的选项仍由人决定） */
    if (String(action) === 'install') {
      const file = join(app.getPath('temp'), EVERYTHING_SETUP_NAME);
      try {
        const answer = await fetch(EVERYTHING_SETUP_URL, { redirect: 'follow', signal: AbortSignal.timeout(120000) });
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        const bytes = new Uint8Array(await answer.arrayBuffer());
        if (!isExeBytes(bytes)) throw new Error('not an exe');
        writeFileSync(file, bytes);
        spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
        log(`search: 下载并启动 Everything 安装包 ${bytes.length} 字节\n`);
        return { ok: true, action: 'install', file };
      } catch (error) {
        log(`search: 下载 Everything 失败 ${String(error?.message ?? error)}，改开下载页\n`);
      }
    }
    await shell.openExternal(EVERYTHING_DOWNLOAD);
    return { ok: true, action: 'download' };
  };
  let searchSeq = 0;
  /** 搜这台电脑上的图片 / 音频 / 视频：`{ ok, items, counts, reason?, ms }`。 */
  const searchComputer = async (text, limit) => {
    if (process.platform !== 'win32') return { ok: false, items: [], counts: { image: 0, audio: 0, video: 0 }, reason: 'unsupported' };
    if (!searchWords(text).length) return { ok: true, items: [], counts: { image: 0, audio: 0, video: 0 }, reason: 'empty' };
    const es = esExe();
    if (!es) return { ok: false, items: [], counts: { image: 0, audio: 0, video: 0 }, reason: 'no-es' };
    const out = join(app.getPath('temp'), `hhai-es-${process.pid}-${++searchSeq}.txt`);
    const started = Date.now();
    const answer = await new Promise((resolve) => {
      let said = '';
      let done = false;
      const finish = (value) => { if (!done) { done = true; resolve(value); } };
      try {
        const child = spawn(es, esArgs({ text, limit: clampLimit(limit), out }), { env: liveEnv ?? process.env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        child.stderr?.on('data', (chunk) => { said = (said + String(chunk)).slice(-4000); });
        child.on('error', (error) => finish({ status: -1, stderr: String(error?.message ?? error) }));
        child.on('close', (status) => finish({ status, stderr: said }));
        setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ status: -1, stderr: said, timedOut: true }); }, 10000).unref();
      } catch (error) {
        finish({ status: -1, stderr: String(error?.message ?? error) });
      }
    });
    let written = '';
    try { written = readFileSync(out, 'utf8'); } catch { /* 没写出来：按下面的原因说 */ }
    try { rmSync(out, { force: true }); } catch { /* gone */ }
    const reason = searchFailureReason(answer);
    if (reason) {
      log(`search: ${reason}${answer.stderr ? ` (${String(answer.stderr).trim().slice(0, 200)})` : ''}\n`);
      return { ok: false, items: [], counts: { image: 0, audio: 0, video: 0 }, reason, ms: Date.now() - started };
    }
    /* 大小与修改时间问盘（最多 SEARCH_LIMIT 条，很快）；盘不在、没权限就照样列，只是没大小 */
    const items = parseExport(written).map((path) => {
      try { const s = statSync(path); return hitOf(path, { size: s.size, mtimeMs: s.mtimeMs }); } catch { return hitOf(path, null); }
    });
    return { ok: true, items, counts: countByKind(items), reason: items.length ? '' : 'empty', ms: Date.now() - started };
  };
  /* 双 Ctrl 聚光灯（T5）：录制时拉起一只很小的 PowerShell 手，只听 VK_CONTROL 按下（不注入、不拦截）。     停录后把按下时刻换成聚光灯段，写 `spotlight.json`，并随元数据一起交给页面。 */
  let spotlightWatch = null;
  const startSpotlightWatch = () => {
    if (process.platform !== 'win32' || spotlightWatch) return;
    try {
      const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', SPOTLIGHT_SCRIPT], {
        stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
      });
      /** @type {number[]} */
      const presses = [];
      child.stdout.on('data', (chunk) => {
        for (const line of String(chunk).split(/\r?\n/)) {
          const got = readWatchLine(line);
          if (got) presses.push(got.atMs);
        }
      });
      child.on('error', () => { spotlightWatch = null; });
      spotlightWatch = { child, presses };
    } catch {
      spotlightWatch = null;
    }
  };
  const stopSpotlightWatch = () => {
    const watch = spotlightWatch;
    spotlightWatch = null;
    if (!watch) return [];
    try { watch.child.kill(); } catch { /* already gone */ }
    return watch.presses;
  };
  /* 录完的收尾（T7 剩下的两项：麦克风降噪、水印烧录）：走我们自己的 ffmpeg，成片还写回同一个路径，
     页面那边的导入、time line 的读法都不用改；跑失败就保留原片并写日志，绝不让一段录好的画面没了。 */
  const runProgram = (exe, argv) => new Promise((resolve, reject) => {
    const child = spawn(exe, argv, { env: liveEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let said = '';
    child.stdout?.on('data', (chunk) => { out += String(chunk); });
    child.stderr?.on('data', (chunk) => { said = (said + String(chunk)).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve({ out, said }) : reject(new Error(`${exe} exited ${code}: ${(said.trim().split(/\r?\n/).pop() ?? '').slice(0, 300)}`))));
  });
  const probeRecording = async (path) => {
    try {
      const { out } = await runProgram('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_streams', path]);
      return out;
    } catch (error) {
      log(`record: probe failed: ${error?.message ?? error}\n`);
      return '';
    }
  };
  /**
   * @param {{rawPath?: string} | null} result
   * @param {{denoise?: boolean, watermark?: boolean}} post
   */
  const postRecord = async (result, post) => {
    if (!result?.rawPath || (!post?.denoise && !post?.watermark)) return result;
    if (!existsSync(result.rawPath)) return result;
    const output = join(dirname(result.rawPath), 'post.mp4');
    const probe = await probeRecording(result.rawPath);
    const height = videoHeightText(probe) ?? 1080;
    const argv = postArgs({
      input: result.rawPath,
      output,
      denoise: post.denoise === true,
      audio: probeHasAudioText(probe),
      watermark: post.watermark ? { text: PRODUCT_NAME, fontFile: join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', 'msyh.ttc'), height } : null,
    });
    if (!argv) return result;
    const at = Date.now();
    try {
      await runProgram('ffmpeg', argv);
      /* 换掉原片：路径不变，页面拿到的还是 rawPath；半成品不留在盘上 */
      try { rmSync(result.rawPath, { force: true }); } catch { /* 删不掉就让 rename 覆盖 */ }
      renameSync(output, result.rawPath);
      log(`record: post ${[post.denoise ? 'denoise' : null, post.watermark ? 'watermark' : null].filter(Boolean).join('+')} in ${Date.now() - at} ms\n`);
      return { ...result, post: { denoise: post.denoise === true, watermark: post.watermark === true } };
    } catch (error) {
      try { rmSync(output, { force: true }); } catch { /* 半成品删不掉也不影响原片 */ }
      log(`record: post failed (${error?.message ?? error}); the recording is kept as it is\n`);
      return result;
    }
  };
  /**
   * 把人像那条叠到录屏右下角（T7 摄像头画中画）。人像没录成、画幅读不到、ffmpeg 失败，都保留原片——角标是加料，
   * 不是录制的前提。
   * @param {{rawPath?: string} | null} result
   * @param {string | null} cameraPath
   */
  const mergeCamera = async (result, cameraPath) => {
    if (!result?.rawPath) return result;
    if (!shouldOverlay({ cameraPath, exists: existsSync, size: (path) => statSync(path).size })) {
      if (cameraPath) log('record: camera clip is empty; the recording is kept as it is\n');
      return result;
    }
    const probe = await probeRecording(result.rawPath);
    const size = videoSizeText(probe);
    const output = join(dirname(result.rawPath), 'camera-overlay.mp4');
    const argv = cameraOverlayArgs({ screen: result.rawPath, camera: cameraPath, out: output, width: size?.width ?? 0, height: size?.height ?? 0 });
    if (!argv) {
      log('record: camera overlay skipped (the picture size is unknown)\n');
      return result;
    }
    const at = Date.now();
    try {
      await runProgram('ffmpeg', argv);
      try { rmSync(result.rawPath, { force: true }); } catch { /* rename 会覆盖 */ }
      renameSync(output, result.rawPath);
      try { rmSync(cameraPath, { force: true }); } catch { /* 留一条临时人像也无妨 */ }
      log(`record: camera overlay in ${Date.now() - at} ms\n`);
      return { ...result, camera: true };
    } catch (error) {
      try { rmSync(output, { force: true }); } catch { /* 半成品删不掉也不影响原片 */ }
      log(`record: camera overlay failed (${error?.message ?? error}); the recording is kept as it is\n`);
      return result;
    }
  };
  const beginRecording = (job, post = {}) => {    if (!recordWorker) recordWorker = new RecordWorker(recordWorkerExe());
    if (recordState.running) throw new Error('a recording is already running');
    recordState.running = true;
    recordState.startedAt = Date.now();
    recordState.paused = false;
    recordState.last = null;
    recordState.error = null;
    recordState.spotlight = [];
    /* 这一段是从桌面按 F9 起的吗：录完且当时没开工程时，要用一条系统通知告诉人文件在哪 */
    const fromHotkey = hotkeyThisRun;
    hotkeyThisRun = false;
    /* 页面要知道录制是"谁"开始的：F9 从桌面开录时页面没点过任何按钮，不广播它就一直显示空闲 */
    broadcast('desktop:record:state', recordStateNote(true, recordState.startedAt));
    const startedAt = recordState.startedAt;
    startSpotlightWatch();
    /* 摄像头画中画：Worker 不认摄像头（它的 job 只有区域/帧率/倒计时/光标/两路声音），所以由我们自己的 ffmpeg
       另录一条人像，录完叠到右下角，成片还是同一个 screen.mp4（record-camera.mjs）。人像那条录不成，成片照常交。 */
    const cameraDevice = typeof job.camera === 'string' && job.camera.trim() ? job.camera.trim() : null;
    const cameraPath = cameraDevice ? join(dirname(job.outputPath), 'camera.mp4') : null;
    /** @type {import('node:child_process').ChildProcess | null} */
    let cameraRun = null;
    if (cameraDevice) {
      try {
        cameraRun = spawn('ffmpeg', cameraCaptureArgs({ device: cameraDevice, out: cameraPath, fps: Number(job.fps) || 30 }), {
          env: liveEnv, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'],
        });
        let said = '';
        cameraRun.stderr?.on('data', (chunk) => { said = (said + String(chunk)).slice(-600); });
        cameraRun.on('close', (code) => {
          if (code && said.trim()) log(`record: camera ended ${code}: ${said.trim().split(/\r?\n/).pop()}\n`);
        });
        cameraRun.on('error', (error) => log(`record: camera failed: ${error?.message ?? error}\n`));
        log(`record: camera on (${cameraDevice})\n`);
      } catch (error) {
        cameraRun = null;
        log(`record: camera not started: ${error?.message ?? error}\n`);
      }
    }
    /* 人像跟录屏一起停：写 q 让它把 mp4 收尾；4 秒还没退出就杀掉，宁可没有角标也不卡住收尾 */
    const stopCamera = () => { try { cameraRun?.stdin?.write('q'); } catch { /* already gone */ } };
    const cameraSettled = () => new Promise((done) => {
      const one = cameraRun;
      if (!one) { done(); return; }
      let finished = false;
      const fin = () => { if (!finished) { finished = true; done(); } };
      one.once('close', fin);
      setTimeout(() => { try { one.kill(); } catch { /* gone */ } fin(); }, 4000).unref();
    });
    /* 悬浮控制条（T6）：录制时浮在所有窗口之上的那条。计时以 Worker 报的开录时刻（recording 事件的
       epochWallMs）为准——倒计时多长由 Worker 定，本进程自己数会和它差几秒。聚光灯状态按双 Ctrl 的按下时刻现算。
       暂停/继续：helper 的 stdin 契约里就有，暂停期间不写帧、时间戳扣掉这段（见 record-worker.mjs 的 pause()）。 */
    let recordingAt = null;
    let stopping = false;
    /* 页面、悬浮条两个入口都走这一个开关：条上的按钮和页面的按钮显示的是同一个 paused */
    const setPaused = (next) => {
      const want = next === true;
      if (!recordState.running || stopping || want === recordState.paused) return recordState.paused;
      const ok = want ? recordWorker?.pause() : recordWorker?.resume();
      if (ok) {
        recordState.paused = want;
        /* 条上的秒数冻在按下的那一刻：画面停了，数字也得停，不然人以为还在录 */
        recordState.pausedAt = want ? Date.now() : null;
        bar?.sync();
        broadcast('desktop:record:state', { ...recordStateNote(true, startedAt), paused: want });
      }
      return recordState.paused;
    };
    const bar = openRecordBar({
      userData: app.getPath('userData'),
      locale: app.getLocale(),
      region: job.region ?? null,
      view: () => {
        const one = barView({
          nowMs: Date.now(),
          startedAt,
          recordingAt,
          countdownMs: Number(job.countdown ?? 0),
          presses: spotlightWatch?.presses ?? [],
          stopping,
          paused: recordState.paused,
          pausedAt: recordState.pausedAt ?? null,
        });
        return { ...one, title: barTitle(one) };
      },
      stop: () => { stopping = true; bar.sync(); stopCamera(); recordWorker?.stop(); },
      /* 条上只有一个键：按一下翻面 */
      pause: () => setPaused(!recordState.paused),
    });
    /* 页面自己点「停止」时条也要变成「保存中…」，不能两个入口显示两种状态 */
    recordState.stop = () => { stopping = true; bar.sync(); stopCamera(); recordWorker?.stop(); };
    recordState.setPaused = setPaused;
    const unwatch = recordWorker.on((event) => {
      if (event.type === 'recording' && Number(event.epochWallMs) > 0) {
        recordingAt = Number(event.epochWallMs);
        bar.sync();
      }
      if (event.type === 'error') stopping = true;
    });
    /* job 整份交给采集进程：摄像头是我们自己录的，不带过去；屏幕清单给过去，它才知道区域落在哪块屏上 */
    const { camera: _camera, ...workerJob } = job;
    recordWorker.start({ ...workerJob, displays: recordDisplays() }).then(async (result) => {
      /* 人像先停、等它落盘，叠上去；再做录后处理（降噪 / 水印），最后交出去：页面轮询到的「录完了」就是成片 */
      stopCamera();
      await cameraSettled();
      const merged = await mergeCamera(result, cameraPath);
      recordState.last = await postRecord(merged, post);
      if (fromHotkey) noticeSaved(recordState.last);
      /* 录完：聚光灯段按这次录制的起止算，落在录制之外的不算 */
      const endedAt = startedAt + Math.max(0, Number(result?.durationMs) || 0);
      const own = pressesWithin(stopSpotlightWatch(), { startedAt, endedAt });
      const spans = spotlightSpans(doubleControlTimes(own), endedAt - startedAt);
      recordState.spotlight = spans;
      if (spans.length) {
        try {
          writeFileSync(join(dirname(job.timelineOutPath), 'spotlight.json'), JSON.stringify({ version: 1, spans }), 'utf8');
        } catch (error) { log(`record: spotlight not written: ${error?.message ?? error}\n`); }
      }
    }, (error) => {
      stopSpotlightWatch();
      recordState.error = String(error?.message ?? error);
      log(`record: ${recordState.error}\n`);
    }).finally(() => {
      unwatch();
      bar.close();
      if (recordState.stop) recordState.stop = null;
      if (recordState.setPaused) recordState.setPaused = null;
      recordState.running = false;
      recordState.startedAt = null;
      recordState.paused = false;
      broadcast('desktop:record:state', recordStateNote(false, null));
    });
  };
  /* 内部验证入口：菜单「录制测试」30 秒后停止录制，输出到 %TEMP%\hhai-record-smoke\ */
  const startRecordSmoke = () => {
    const dir = join(app.getPath('temp'), 'hhai-record-smoke');
    beginRecording({
      outputPath: join(dir, 'raw.mp4'),
      timelineOutPath: join(dir, 'timeline.json'),
      keysOutPath: join(dir, 'keys.json'),
    });
    setTimeout(() => recordWorker?.stop(), 30_000).unref();
    log('record: internal 30 s smoke started\n');
  };
  /**
   * 这次录制落在哪个文件夹。
   * 开了工程就落工程的 `assets/recordings/<时间戳>/`：片段引用的是工程自己的文件，不会被系统清掉；
   * 没开工程（F9 从桌面直接录）就落「视频」目录下的 HHAIStudio/recordings，同样是用户自己的地方。
   * 以前一律落 %TEMP%，Windows 一清临时文件，时间轴上的片段就变红「找不到媒体」，导出也被拦。
   * @returns {Promise<string>}
   */
  async function recordingsDir() {
    const stamp = String(Date.now());
    try {
      const id = activeProjectId();
      if (id) {
        const { projects } = await studioApi('/api/projects');
        const root = projects.find((/** @type {{id:string}} */ one) => one.id === id)?.path;
        if (root) return join(/** @type {string} */ (root), 'assets', 'recordings', stamp);
      }
    } catch (error) {
      log(`record: no project folder (${reason(error)}); keeping this one beside the videos\n`);
    }
    return join(app.getPath('videos'), 'HHAIStudio', 'recordings', stamp);
  }

  ipcMain.handle('desktop:record:start', async (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    const here = recordAvailability();
    if (!here.available) return { ok: false, reason: here.reason };
    /* what the worker takes: a region of the screen and the two sound switches, checked here (record-options.mjs).
       A region it could not record refuses the job instead of quietly recording the whole screen. The system's own
       sound is only asked for when this build can record it; asking without the capability degrades to no sound and
       says why, so no track is written that looks like sound and plays silence. */
    const checked = recordOptions(opts, { bounds: recordScreenBounds(), systemAudio: recordSystemAudioCapability() });
    if (!checked.ok) throw new Error('the recording area is not on this screen');
    if (checked.degraded === 'systemAudio') log('record: no system-sound capability; recording without it\n');
    /* the top bar names no paths: the recording lands in the open project's own assets/recordings (or, with no project
       open, beside the user's videos), and the page brings the file into the project's media through the media pane's
       own import (its own copy, under its own name) */
    const dir = await recordingsDir();
    /* 摄像头画中画：页面给的是设备名（从 desktop:record:cameras 拿的），没给就是不叠 */
    const camera = typeof opts?.camera === 'string' && opts.camera.trim() ? opts.camera.trim() : null;
    beginRecording({
      outputPath: join(dir, 'screen.mp4'),
      timelineOutPath: join(dir, 'timeline.json'),
      keysOutPath: join(dir, 'keys.json'),
      ...checked.options,
      ...(camera ? { camera } : {}),
    }, checked.post);
    /* 记住这一次：下次按 F9 照它录（record-hotkeys.mjs 只记 Worker 与录后处理真吃的键） */
    writeRecall(checked.options, checked.post);
    return checked.degraded ? { ok: true, systemAudio: false, degraded: checked.degraded } : { ok: true };
  });
  /* the screens to pick an area on, a picture of one (to draw the area on), and the windows that could be recorded
     (each as the area it is in — the worker records areas, not window handles) */
  ipcMain.handle('desktop:record:displays', (event) => (fromPage(event) ? recordDisplays() : []));
  /* 摄像头列表（T7 画中画）：由我们自己的 ffmpeg 枚举 dshow 设备，没有就如实回空表 */
  ipcMain.handle('desktop:record:cameras', (event) => (fromPage(event) ? recordCameras() : { ok: false, cameras: [], reason: 'cameras' }));
  /* 本机搜索（放大镜）：问随包的 es.exe（Everything 的命令行），只要图片 / 音频 / 视频；没有 es 或 Everything 没开时如实回原因 */
  ipcMain.handle('desktop:search:computer', (event, request) => (fromPage(event)
    ? searchComputer(String(request?.text ?? ''), request?.limit)
    : { ok: false, items: [], counts: { image: 0, audio: 0, video: 0 }, reason: 'denied' }));
  /* 本机搜索能不能用：Windows + 找得到 es.exe（页面据此决定要不要显示那个入口）；everything 是本体在不在（装了没开时把它拉起来） */
  ipcMain.handle('desktop:search:state', (event) => (fromPage(event)
    ? { ok: process.platform === 'win32', es: esExe(), everything: everythingExe(), limit: SEARCH_LIMIT }
    : { ok: false, es: null, everything: null }));
  /* 问不动时的那一下：launch = 把 Everything 拉起来（没装就打开下载页），download = 直接开下载页 */
  ipcMain.handle('desktop:search:setup', (event, request) => (fromPage(event)
    ? searchSetup(request?.action)
    : { ok: false, action: request?.action }));
  /* 提示词优化助手：推理在 Studio 进程，llama-server 的进程状态/安装/停止也只在那里查改（prompt-bridge.mjs） */
  const promptFallback = (op, message) => (op === 'stop'
    ? { ok: false }
    : { ok: false, platform: process.platform, server: null, model: null, ready: false, running: false, phase: 'failed', done: 0, total: 0, error: message });
  const forwardPrompt = (event, op) => {
    if (!fromPage(event)) return op === 'state'
      ? { ok: false, platform: process.platform, server: null, model: null, ready: false, running: false, phase: 'idle', done: 0, total: 0, error: '' }
      : op === 'install' ? { ok: false, phase: 'failed', error: 'denied' } : { ok: false };
    if (!studio?.prompt) return promptFallback(op, 'Studio 尚未就绪，请稍后再试');
    return studio.prompt(op).catch((error) => promptFallback(op, error instanceof Error ? error.message : String(error)));
  };
  ipcMain.handle('desktop:prompt:state', (event) => forwardPrompt(event, 'state'));
  ipcMain.handle('desktop:prompt:install', (event) => forwardPrompt(event, 'install'));
  /* 推理只走服务端 /api/ai/prompt/optimize（固定本机 Qwen2.5-1.5B）；IPC 只保留安装与进程状态，不再另开推理通道 */
  ipcMain.handle('desktop:prompt:stop', (event) => forwardPrompt(event, 'stop'));
  ipcMain.handle('desktop:record:shot', (event, displayId) => (fromPage(event)
    ? recordScreenShot(displayId)
    : { ok: false, reason: 'notFound' }));
  ipcMain.handle('desktop:record:windows', (event) => (fromPage(event)
    ? listWindows()
    : { ok: false, reason: 'windows' }));
  /* 在真实桌面上框选：每块屏一个透明覆盖窗，拖完得到物理像素的矩形（不合格时说明为什么）。
     The page gets the answer the recorder will take, so what it shows is what gets recorded. */
  ipcMain.handle('desktop:record:pick-region', (event) => (fromPage(event)
    ? pickScreenRegion({ toPhysical: recordPhysical, bounds: recordScreenBounds() })
    : { ok: false, reason: 'cancel' }));
  ipcMain.handle('desktop:record:stop', (event) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    /* 页面的停止与悬浮条的停止走同一个收场（条要显示「保存中…」） */
    if (typeof recordState.stop === 'function') recordState.stop();
    else recordWorker?.stop();
    return { ok: true };
  });
  ipcMain.handle('desktop:record:pause', (event, next) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    /* next 省掉就是切换：页面只有一个「暂停/继续」按钮，不用自己记状态 */
    const want = typeof next === 'boolean' ? next : !recordState.paused;
    const paused = typeof recordState.setPaused === 'function' ? recordState.setPaused(want) : recordState.paused;
    return { ok: true, paused };
  });
  ipcMain.handle('desktop:record:status', (event) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return {
      ...recordAvailability(),
      running: recordState.running,
      startedAt: recordState.startedAt,
      paused: recordState.paused === true,
      last: recordState.last,
      error: recordState.error,
    };
  });
  /* 最近一次录制的元数据（Worker 的 timeline.json）：页面读不了文件，由这里读好交过去。
     读不到（没录过、文件被删）就回 null，页面按「这段录制没有元数据」处理，不是错误。 */
  ipcMain.handle('desktop:record:screencast', (event) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    const path = recordState.last?.timelinePath;
    if (!path) return null;
    try {
      const json = JSON.parse(readFileSync(path, 'utf8'));
      /* 双 Ctrl 的聚光灯段（我们自己听的）并进 Worker 的 focusEvents：页面只读一份元数据 */
      const spans = recordState.spotlight ?? [];
      const body = json && typeof json === 'object' && json.timeline ? json.timeline : json;
      if (spans.length && body && typeof body === 'object') {
        body.focusEvents = [
          ...(Array.isArray(body.focusEvents) ? body.focusEvents : []),
          ...spans.map((one) => ({ startMs: one.fromMs, endMs: one.toMs })),
        ];
      }
      /* 画框、光标、聚光灯与点击波纹画不成关键帧（关键帧只有 transform 与 opacity），所以生成一页覆盖用的
         HTML，跟 screen.mp4 放在一起；页面把它当素材 bring 进工程，再压在录屏片段上方。这一页按录制像素画：
         内框之外遮住（镜头推近时画面不会长到框外）、光标按同一份缩放段摆位，所以看起来像镜头跟着鼠标走 */
      let overlayPath = null;
      try {
        const page = screenOverlayHtml(body);
        if (page) {
          overlayPath = join(dirname(path), 'screencast.html');
          writeFileSync(overlayPath, page, 'utf8');
        }
      } catch (error) {
        log(`record: screencast overlay not written: ${error?.message ?? error}\n`);
      }
      return { path, json, overlayPath };
    } catch {
      return null;
    }
  });

  /* ── 全局快捷键（F9）：录屏软件的通行键，面板关着、软件在后台也能开录与停录 ──
     从桌面按下去时没有面板，所以照"上次那一次的选择"录（record-hotkeys.mjs 洗值，坏值退默认）；
     第一次没有任何记录时就是整块桌面、30 fps、3 秒倒计时、录系统声与光标、不录麦克风、不降噪、不水印。 */
  const recordLastPath = () => join(DATA, 'record-last.json');
  /* 从桌面按 F9 录完、当时又没开工程：页面上没有能接住它的面板，就用一条系统通知告诉人文件在哪，
     点一下打开所在文件夹。有工程开着时不发——那时面板自己会给「放到时间轴」，两条一起说是重复。 */
  const noticeSaved = (last) => {
    try {
      const open = tabs ? tabs.get(tabs.activeId())?.projectId ?? null : null;
      if (open || !last?.rawPath || !Notification.isSupported()) {
        log(`record: saved note skipped (${open ? 'a project is open' : !last?.rawPath ? 'no file' : 'notifications unsupported'})\n`);
        return;
      }
      const words = savedNote(app.getLocale(), basename(last.rawPath));
      const note = new Notification({ title: words.title, body: words.body, silent: true });
      note.on('click', () => shell.showItemInFolder(last.rawPath));
      note.show();
      log(`record: saved note shown for ${basename(last.rawPath)}\n`);
    } catch (error) { log(`record: saved note not shown: ${error?.message ?? error}\n`); }
  };
  const readRecall = () => {
    try { return recalledJob(JSON.parse(readFileSync(recordLastPath(), 'utf8'))); } catch { return recalledJob(null); }
  };
  /* 页面里开录成功时记下来。写在开录之后：一段录不起来的选择不值得成为下次的默认 */
  const writeRecall = (options, post) => {
    try { writeFileSync(recordLastPath(), JSON.stringify(savedRecall(options, post)), 'utf8'); }
    catch (error) { log(`record: last job not saved: ${error?.message ?? error}\n`); }
  };
  const toggleRecording = async () => {
    const here = recordAvailability();
    const intent = hotkeyIntent({ running: recordState.running, available: here.available });
    if (!intent) {
      if (!here.available) log(`record: ${RECORD_HOTKEY} ignored (${here.reason})\n`);
      return;
    }
    /* 在录就停：与页面、悬浮条同一个收场（条要显示「保存中…」，文件照样处理完交出去） */
    if (intent === 'stop') {
      if (typeof recordState.stop === 'function') recordState.stop();
      else recordWorker?.stop();
      return;
    }
    const { options, post } = readRecall();
    /* 上次的区域要按"现在的屏幕"再查一遍：换过显示器、拔过副屏时，旧矩形可能已经不在屏幕上了 */
    const checked = recordOptions(options, { bounds: recordScreenBounds(), systemAudio: recordSystemAudioCapability() });
    if (!checked.ok) {
      log(`record: ${RECORD_HOTKEY} ignored (the last area is not on this screen)\n`);
      return;
    }
    try {
      const dir = await recordingsDir();
      hotkeyThisRun = true;
      beginRecording({
        outputPath: join(dir, 'screen.mp4'),
        timelineOutPath: join(dir, 'timeline.json'),
        keysOutPath: join(dir, 'keys.json'),
        ...checked.options,
      }, checked.post);
      log(`record: ${RECORD_HOTKEY} started\n`);
    } catch (error) {
      hotkeyThisRun = false;
      log(`record: ${RECORD_HOTKEY} failed: ${error?.message ?? error}\n`);
    }
  };
  /* 注册失败（别的软件占着 F9、系统不允许）不影响别的功能：面板照旧能录，只是没有桌面快捷键。
     toggleRecording 现在是 async（要先问出工程目录再开录）：快捷键不 await，内部自己 try/catch 兜住 */
  try {
    if (!globalShortcut.register(RECORD_HOTKEY, () => { void toggleRecording(); })) log(`record: ${RECORD_HOTKEY} is taken by another app\n`);
  } catch (error) {
    log(`record: ${RECORD_HOTKEY} not registered: ${error?.message ?? error}\n`);
  }

  /* 运行环境（runtime/ipc.mjs）：状态卡片与显卡架构选择的通道，只接受本页自己的调用；本版没有更新通道 */
  registerRuntimeIpc({
    ipcMain,
    runtime: runtimeManager,
    trusted: fromPage,
    openPath: (path) => shell.openPath(path),
    exportDir: LOGS,
  });

  /* ── the stage window (W2): the picture on a second screen, sharing this page's project and its player ── */
  ipcMain.handle('desktop:stage:open', (event, opts) => {
    const projectId = activePageProject(event);
    if (!projectId) return { ok: false, open: Boolean(stage) };
    return { ok: openStageWindow(projectId, opts?.bounds), open: Boolean(stage) };
  });
  ipcMain.handle('desktop:stage:close', (event) => {
    if (fromStage(event)) closeStageWindow('recalled');
    else if (stage && activePageProject(event) === stage.projectId) closeStageWindow('recalled');
    else return { ok: false };
    return { ok: true };
  });
  ipcMain.handle('desktop:stage:status', (event) => (fromHost(event) ? { open: Boolean(stage), projectId: stage?.projectId ?? null } : { open: false, projectId: null }));
  ipcMain.on('desktop:stage:minimize', (event) => {
    if (!fromStage(event) || !stage || stage.window.isDestroyed()) return;
    if (stage.dragging) finishStageDrag(stage, true);
    stage.window.minimize();
  });
  ipcMain.on('desktop:stage:dock:target', (event, rect) => {
    const projectId = activePageProject(event);
    if (projectId && stage?.projectId === projectId) registerStageTarget(projectId, rect);
  });
  ipcMain.on('desktop:stage:drag:start', (event) => { if (fromStage(event) && stage) startStageDrag(stage); });
  ipcMain.on('desktop:stage:drag:move', (event) => { if (fromStage(event) && stage) moveStageDrag(stage); });
  ipcMain.on('desktop:stage:drag:end', (event) => { if (fromStage(event) && stage) finishStageDrag(stage); });
  ipcMain.on('desktop:stage:drag:cancel', (event) => { if (fromStage(event) && stage) finishStageDrag(stage, true); });
  /* ── satellite windows (P3): a panel in a window of its own ── */
  // Only the owning tab can publish the timeline. A detached mixer sends
  // intents to that tab, never file paths or edits to another project.
  ipcMain.on('desktop:satellite:audio', (event, value) => {
    if (event.senderFrame !== event.sender.mainFrame || !value || typeof value !== 'object') return;
    if (value.type==='ready' || value.type==='flushed') {
      const entry=[...satellites.values()].find(e=>e.panel==='mixer' && e.view.webContents===event.sender);
      if (!entry) return;
      if (value.type==='flushed') {
        const pending=entry.closing;
        if (!pending || value.token!==pending.token) return;
        clearTimeout(pending.timer);
        entry.closing=null;
        if (value.ok===true) closeSatelliteWindow(entry.projectId,entry.panel,pending.reason);
        return;
      }
      entry.audioReady=true;
    }
    const projectId = activeProjectId();
    if (!projectId) return;
    const panel = satellites.get(satelliteKey(projectId, 'mixer'));
    const owner = views.get(tabs.activeId())?.webContents;
    if (!owner || owner.isDestroyed() || !panel || panel.view.webContents.isDestroyed()) return;
    const child = panel.view.webContents;
    if (event.sender === owner && ['snapshot','clock','notice'].includes(value.type)) {
      child.send('desktop:satellite:audio', { ...value, projectId });
    } else if (event.sender === child && value.type === 'monitor') {
      const valid = c => c && typeof c.id === 'string' && Number.isFinite(c.gainDb) && Number.isFinite(c.pan) &&
        Array.isArray(c.eq) && c.eq.every(b => ['highpass','lowpass','peaking','lowshelf','highshelf'].includes(b?.type) &&
          [b.freq,b.q,b.gainDb].every(Number.isFinite)) &&
        Array.isArray(c.sends) && c.sends.every(s => typeof s?.busId === 'string' && Number.isFinite(s.levelDb)) &&
        [c.gainAutomation,c.panAutomation].every(points => Array.isArray(points) &&
          points.every(p => Number.isFinite(p?.atMs) && Number.isFinite(p?.value)));
      if (Array.isArray(value.chain?.tracks) && value.chain.tracks.every(valid) && Array.isArray(value.chain.buses) &&
          value.chain.buses.every(valid) && valid(value.chain.master)) {
        owner.send('desktop:satellite:audio', { projectId, type:'monitor', chain:value.chain });
      }
    } else if (event.sender === child && ['ready','toggle','seek','select','split','undo','redo'].includes(value.type)) {
      owner.send('desktop:satellite:audio', { projectId, type: value.type,
        id: typeof value.id === 'string' ? value.id : '', ms: Number.isFinite(value.ms) ? value.ms : null });
    }
  });
  /* V3.5 C2: a material dragged in the window of its own is dropped on the main window's timeline. The
     browser's own drag does not cross windows, so the payload travels here: the window that carries the panel
     sends it, the tab that owns the film takes it. Only the panel's own project and the owning tab are served. */
  ipcMain.on('desktop:satellite:drag', (event, value) => {
    if (event.senderFrame !== event.sender.mainFrame || !value || typeof value !== 'object') return;
    const own = fromSatellite(event);
    if (!own || own.panel !== 'library') return;
    const projectId = own.projectId;
    const owner = views.get(tabs?.activeId())?.webContents;
    const ownerProject = tabs?.get(tabs.activeId())?.projectId ?? null;
    if (!owner || owner.isDestroyed() || ownerProject !== projectId) return;
    const item = value.item;
    if (!item || typeof item !== 'object' || typeof item.path !== 'string') return;
    // OS drag suppresses pointermove. Use the current screen point, not the last dragover in the source.
    const bounds = win.getContentBounds();
    const view = views.get(tabs.activeId()).getBounds();
    const point = screen.getCursorScreenPoint();
    const zoom = owner.getZoomFactor();
    owner.send('desktop:satellite:drag', {
      projectId, panel: 'library', type: value.type === 'end' ? 'end' : 'move', item,
      clientX: Math.round((point.x - bounds.x - view.x) / zoom), clientY: Math.round((point.y - bounds.y - view.y) / zoom),
    });
  });
  ipcMain.handle('desktop:satellite:open', (event, opts) => {
    if (!fromPage(event)) return { ok: false };
    const ok = openSatelliteWindow(typeof opts?.projectId === 'string' ? opts.projectId : '', typeof opts?.panel === 'string' ? opts.panel : '');
    return { ok, panels: [...satellites.values()].map(({ projectId, panel }) => ({ projectId, panel })) };
  });
  ipcMain.handle('desktop:satellite:close', (event, opts) => {
    /* the main window puts a panel back, and the panel's own window does too (V3.5 C2: the library is dragged back
       into the main window by releasing it there, so its own window asks for the recall) */
    const own = fromSatellite(event);
    if (!fromPage(event) && !own) return { ok: false };
    const entry=satellites.get(satelliteKey(opts?.projectId,opts?.panel));
    /* a satellite window may only put back the panel it carries */
    if (own && entry && entry.key !== own.key) return { ok: false };
    requestSatelliteClose(entry,'recalled');
    return { ok: true };
  });
  ipcMain.handle('desktop:satellite:status', (event) => (fromHost(event)
    ? { panels: [...satellites.values()].map(({ projectId, panel }) => ({ projectId, panel })) }
    : { panels: [] }));
  /* the main window's player, passed on to the stage window: it seeks when it drifts, and plays on the same line */
  ipcMain.on('desktop:stage:playhead', (event, value) => {
    /* only the page in front: a tab behind it would talk over the film being watched */
    if (!fromPage(event) || !stage || activePageProject(event) !== stage.projectId || !value || typeof value !== 'object') return;
    const t = Number(value.t);
    const rate = Number(value.rate);
    if (!Number.isFinite(t) || !Number.isFinite(rate)) return;
    if (stage.view.webContents.isDestroyed()) return;
    stage.view.webContents.send('desktop:stage:playhead', { t, playing: value.playing === true, rate, rev: typeof value.rev === 'string' ? value.rev : null });
    touchStageIdle();
  });
  /* the chat's column as the person left it (the page sizes it; the window keeps it for next time) */
  ipcMain.on('desktop:layout', (event, next) => {
    if (!fromPage(event) || !next || typeof next !== 'object') return;
    const width = Number(next.chatWidth);
    state = { ...state, chatOpen: next.chatOpen === true, ...(Number.isFinite(width) ? { chatWidth: Math.max(CHAT_MIN, Math.round(width)) } : {}) };
    saveState();
  });
  /* the chat's record of each project (in the project's .film/chat and .film/logs) and the app's own preferences */
  registerChatIpc(ipcMain, {
    trusted: fromPage,
    projects: async () => { const { projects } = await studioApi('/api/projects'); return projects.filter((p) => !projectGone(projects, p.id)).map((p) => p.path); },
    dataDir: DATA,
    reveal: (path) => shell.showItemInFolder(path),
    trash: (path) => shell.trashItem(path),
    tell: (channel, value) => broadcast(channel, value),
    log,
    filmPutBack: async (dir, done = false) => {
      const { projects } = await studioApi('/api/projects');
      const found = projects.find((p) => p.path === dir);
      if (found) await studioApi(`/api/projects/${encodeURIComponent(found.id)}/history/put-back${done ? '/done' : ''}`, 'POST');
    },
  });
  /* the tabs, drawn by each page in Studio's top bar: asked for, and told of every change (tellTabs) */
  const tabHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return fn(tabOf(event.sender), opts ?? {});
  });
  tabHandle('desktop:tabs:list', (self) => ({ self, tabs: tabs?.list() ?? [] }));
  tabHandle('desktop:tabs:new', (_self, { projectId }) => { newTab(projectId); return { ok: true }; });
  tabHandle('desktop:tabs:show', (_self, { id }) => { showTab(String(id)); return { ok: true }; });
  tabHandle('desktop:tabs:close', (self, { id }) => { void closeTab(typeof id === 'string' ? id : self); return { ok: true }; });
  tabHandle('desktop:tabs:move', (_self, { id, index }) => { if (tabs?.move(String(id), Number(index))) tellTabs(); return { ok: true }; });
  /* what a page shows now: its project's title, an export's progress; or its project gone */
  tabHandle('desktop:tabs:report', (self, { title, exporting, gone }) => {
    if (!tabs) return { ok: false };
    /* its project gone (deleted, in this page or another; its folder gone): its tab closes, without asking. Asked of
       Studio first: a tab closed stops its agent, and a project missing only film.html is not gone (tabs.mjs projectGone) */
    if (gone === true) {
      const tab = tabs.get(self);
      if (tab) {
        void studioApi('/api/projects').then(({ projects }) => { if (projectGone(projects, tab.projectId)) projectsGone([tab.projectId]); }, () => {});
      }
      return { ok: true };
    }
    tabs.report(self, { ...(typeof title === 'string' ? { title: title.slice(0, 200) } : {}), ...(exporting !== undefined ? { exporting: typeof exporting === 'number' ? exporting : null } : {}) });
    tellTabs();
    return { ok: true };
  });
  /* projects this page deleted: their tabs close together (projectsGone) */
  tabHandle('desktop:tabs:gone', (_self, { projectIds }) => {
    if (Array.isArray(projectIds)) projectsGone(projectIds.filter((id) => typeof id === 'string'));
    return { ok: true };
  });
  /* another tab's project renamed from this page's tabs: its title, also while that tab has no page to say it */
  tabHandle('desktop:tabs:retitle', (_self, { id, title }) => {
    if (typeof title === 'string' && tabs?.report(String(id), { title: title.slice(0, 200) })) tellTabs();
    return { ok: true };
  });
  /* Studio's "open this project", heard by each page: settled once here */
  tabHandle('desktop:tabs:open', (_self, { to }) => { openInTabs(to); return { ok: true }; });
  /* a tab left behind long enough lets its page go; it comes back when shown */
  setInterval(() => { for (const id of tabs?.idle(IDLE_PAGE_MS) ?? []) dropView(id); }, 60_000).unref?.();
  const captureVersions = autoVersions();
  let checkingHgc = false;
  setInterval(async () => {
    if (checkingHgc || quitting || !studio || !tabs) return;
    checkingHgc = true;
    try {
      const ids = new Set(tabs.list().map(tab => tab.projectId).filter(Boolean));
      if (!ids.size) return;
      const {projects} = await studioApi('/api/projects');
      if (!quitting) await captureVersions(projects.filter(p => ids.has(p.id) && !p.missing && tabs?.byProject(p.id)).map(p=>p.path));
    } catch (e) { log('HGC auto-save: ' + String(e) + '\n'); }
    finally { checkingHgc = false; }
  }, 30_000).unref();

  /* the agents: Studio's home and library go with them, so the `openfilm` they run finds this window's Studio */
  /* the person's own skills: Skills/ beside this app's projects (~/.hhai-studio/Skills), as its `openfilm` finds them */
  /* which official skills are installed and which skills are off: the prefs.json every OpenFilm here shares (openfilm/skills usableSkills) */
  const prefsHome = env.OPENFILM_SHARED_HOME || env.OPENFILM_HOME;
  const mySkills = process.env.OPENFILM_SKILLS || (env.OPENFILM_LIBRARY ? join(dirname(env.OPENFILM_LIBRARY), 'Skills') : (await import('hhai-studio/skills')).mySkillsDir());
  localAgents = registerLocalAgentIpc(ipcMain, {
    trusted: fromPage,
    log,
    /* Studio refuses to delete a project an agent is working in */
    onWorking: tellWorking,
    /* a tab says when its agent waits for the person's answer */
    onAsking: (folders) => void tellTabsWorking({ asking: folders }),
    /* a turn done, stopped or waiting, told by the system while the window is not in front */
    onTurn: (turn) => void noticeTurn(turn),
    onConnectionResult: (id, error) => roster?.recordConnectionResult(id, error),
    /* WorkBuddy's sign-in page: its engine hands the URL over, the app opens it in the person's browser */
    openUrl: (url) => void shell.openExternal(url),
    /* the `openfilm` command first (with the app's ffmpeg and browser in it); the app's ffmpeg last, for a computer
       that has none of its own: the person's own ffmpeg and browsers are what the agent's commands use */
    /* the `openfilm` command first (with the app's ffmpeg and browser in it), and `hhai-bae` beside it (the chat's
       way into the motion page); the app's ffmpeg last, for a computer that has none of its own: the person's own
       ffmpeg and browsers are what the agent's commands use */
    binDir: writeBaeCommand(installOpenfilmCommand(DATA, { ffmpeg: ffmpegHere, env: browsers })),
    fallbackDir: ffmpegHere,
    /* what the agents are told about this window's Studio: its home, the person's library, and the address it
       answers on. The port is read when an agent starts (Studio is not up when the app comes up, and it may have
       taken another port when the wanted one was taken): a port read too early is nobody's */
    env: agentEnvironment(env, () => studio?.origin ?? null),
    harness: async (id) => roster?.harness(id) ?? null,
    /* Developer mode: an agent whose own record lacks what its model got logs it here (agent-logs.mjs) */
    logDir: () => (readPreferences(DATA).developer ? join(DATA, 'agent-logs') : null),
    /* each session's skills: its maker's, OpenFilm's, and of the person's own those let in (agent-skills.mjs) */
    skills: { dataDir: DATA, mine: mySkills, prefsHome },
    /* 动效（BAE）的 MCP：内置聊天里的 agent 会话建立时现读一次（端口与口令是 BAE 每次启动随机换的）。
       没起来（没开动效页、也没预热）时是 null，会话就不带这一条，和以前一样 */
    baeMcp: () => { try { return bae?.mcpEndpoint() ?? null; } catch { return null; } },
  });
  /* the composer's Skills button */
  registerSkillsIpc(ipcMain, {
    trusted: fromPage,
    projects: async () => { const { projects } = await studioApi('/api/projects'); return projects.filter((p) => !projectGone(projects, p.id)).map((p) => p.path); },
    dataDir: DATA,
    mine: mySkills,
    prefsHome,
    oldMine: join(env.OPENFILM_HOME, 'skills'),
    reveal: (path) => { void shell.openPath(path); },
    pickFolder: (words) => pickFolder(words),
    refreshSkills: (agent) => localAgents?.refreshSkills(agent),
    log,
  });
  /* Settings → Agents (in Studio's page) and the chat's agent menu: one roster, both told of every change */
  const openfilmAgent = createOpenFilmAgent({
    dataDir: DATA,
    readAccount: (options) => studio.readAccount(options),
    signIn: () => studioApi('/api/providers/openfilm/sign-in', 'POST'),
    cancelSignIn: () => studioApi('/api/providers/openfilm/sign-in/cancel', 'POST'),
    signOut: () => studioApi('/api/providers/openfilm/key', 'DELETE'),
    closeSessions: () => localAgents?.closeAgent('openfilm'),
    refreshSessions: () => localAgents?.refreshSkills('openfilm'),
    onChange: () => { if (roster) broadcast('desktop:agents', roster.list()); },
  });
  // Services and Agents may both change the account. Read the shared state even when its settings page is closed.
  setInterval(() => { void openfilmAgent.refresh(); }, 2000).unref();
  roster = createRoster({
    openfilm: openfilmAgent,
    dataDir: DATA,
    localAgents: listAgents,
    localAgent,
    openSignIn: (id) => openAgentSignIn(id, { track: true }),
    /* Switch account: its own sign-out, with no window, before its sign-in */
    signOut: signOutAgent,
    /* an agent's official installer, in a terminal window, once the person agreed to it in Settings → Agents */
    openInstaller: openAgentInstaller,
    /* sessions closed on connecting, disconnecting and switching account: the next look at its usage is for whichever
       account is used now */
    closeSessions: (id) => { forgetAgentUsage(id); localAgents?.closeAgent(id); },
    resetAgent: (id) => { forgetAgentStatus(id); forgetAgentUsage(id); localAgents?.refreshSkills(id); },
    seal,
    unseal,
    onChange: (list) => broadcast('desktop:agents', list),
    /* the program the person points at, for an agent not found where it is looked for */
    usePaths: setChosenPaths,
    pickProgram: async (_id, words) => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, programDialogOptions(words));
      return canceled || !filePaths[0] ? null : filePaths[0];
    },
    checkProgram: checkAgentProgram,
    diagnose: (id) => diagnoseAgent(id, { appVersion: app.getVersion() }),
  });
  const agentHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return fn(opts ?? {});
  });
  agentHandle('desktop:agents:list', () => { void roster.refresh(); return roster.list(); });
  agentHandle('desktop:agents:refresh', () => roster.recheck());
  agentHandle('desktop:agents:connect', ({ id }) => roster.connect(String(id)));
  agentHandle('desktop:agents:cancel-sign-in', async ({ id }) => (await roster.cancelSignIn(String(id))) ?? { ok: true });
  agentHandle('desktop:agents:disconnect', async ({ id }) => (await roster.disconnect(String(id))) ?? { ok: true });
  agentHandle('desktop:agents:switch-account', ({ id }) => roster.switchAccount(String(id)));
  /* what is left of Claude Code's and Codex's plan, on OpenFilm's sign-in (agent-usage.mjs); null when it can't say */
  agentHandle('desktop:agents:usage', ({ id, fresh }) => agentUsage(String(id), { fresh: fresh === true }));
  agentHandle('desktop:agents:locate', ({ id, words }) => roster.locate(String(id), words));
  agentHandle('desktop:agents:automatic', ({ id }) => roster.useAutomatic(String(id)));
  agentHandle('desktop:agents:install', ({ id }) => roster.install(String(id)));
  agentHandle('desktop:agents:diagnose', ({ id }) => roster.diagnose(String(id)));
  agentHandle('desktop:agents:setup', async ({ id }) => {
    if (id !== 'claude') return { ok: false, error: 'No desktop setup for this agent.' };
    try { await shell.openExternal('claude://'); return { ok: true }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
  /* the app's part of Studio's diagnostic report (app-report.mjs): the agents as found now, each one's --version */
  const appReport = () => gatherAppReport({ list: () => roster.refresh(), check: checkAgentProgram }, {
    version: app.getVersion(), flavor: FLAVOR, packaged: app.isPackaged,
    electron: process.versions.electron, pathSource: lastPathSource(),
  });
  agentHandle('desktop:agents:report', appReport);
  /* the chat's "Copy diagnostic report" by a turn that failed: what Studio's report has (`openfilm doctor`, with the
     last week's problems) and the app's agents, on the clipboard (the chat's page may not be let write it) */
  agentHandle('desktop:diagnostics:copy', async () => {
    const [computer, own] = await Promise.all([
      studioApi('/api/doctor').then((r) => String(r.text ?? ''), () => ''),
      appReport().catch(() => ''),
    ]);
    const text = [computer, own].filter(Boolean).join('\n\n────────\n\n');
    if (!text) return { ok: false };
    clipboard.writeText(text);
    return { ok: true };
  });
  agentHandle('desktop:agents:shown', ({ id, shown }) => { roster.setShown(String(id), shown === true); return { ok: true }; });
  agentHandle('desktop:agents:openfilm-models', ({ config }) => openfilmAgent.saveModels(config));
  agentHandle('desktop:agents:own-model', ({ config }) => roster.saveOwnModel(config));
  agentHandle('desktop:agents:own-model-remove', ({ id }) => { roster.removeOwnModel(String(id)); return { ok: true }; });
  ipcMain.handle('desktop:reveal', (event, path) => { if (fromPage(event) && typeof path === 'string' && path) shell.showItemInFolder(path); });
  ipcMain.handle('desktop:pick-folder', (event, options) => (fromPage(event) ? pickFolder(options) : null));

  /* ── 动效页（BAE，src/bae.mjs）：打开/收起、位置跟随、渲出来的东西交给页面导进时间轴、MCP ──
     只有主窗口的那一页能调（fromPage）：动效是一个原生程序挂在我们窗口里，别的窗口不该碰它。 */
  /* 窗口自己的四条边：thickFrame:false 之后 Windows 不给拖边缩放了，页里的边条报光标、这里算尺寸。
     起手记下窗口矩形和光标，之后每次拖动按方向改一边（西/北边同时挪原点），最小尺寸按 WINDOW_MIN 卡住 */
  const fromWindow = (event) => Boolean(win) && [...views.values()].some((v) => !v.webContents.isDestroyed() && v.webContents === event.sender);
  ipcMain.handle('desktop:frame:maximized', (event) => (fromWindow(event) && win ? win.isMaximized() || win.isFullScreen() : false));
  ipcMain.handle('desktop:frame:resize-begin', (event, dir) => {
    if (!fromWindow(event) || !win) return false;
    const asked = String(dir ?? '');
    if (!/^[ns]?[ew]?$|^[ns]$|^[ew]$/.test(asked) || !asked) return false;
    if (win.isMaximized() || win.isFullScreen() || win.isMinimized()) return false;
    const bounds = win.getBounds();
    frameResize = { dir: asked, bounds, cursor: screen.getCursorScreenPoint() };
    return true;
  });
  ipcMain.on('desktop:frame:resize', (event, point) => {
    if (!frameResize || !win || !fromWindow(event)) return;
    const pt = point && typeof point === 'object' ? point : null;
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
    const { dir, bounds, cursor } = frameResize;
    const dx = Math.round(pt.x - cursor.x);
    const dy = Math.round(pt.y - cursor.y);
    let { x, y, width, height } = bounds;
    if (dir.includes('e')) width = Math.max(WINDOW_MIN.width, bounds.width + dx);
    if (dir.includes('s')) height = Math.max(WINDOW_MIN.height, bounds.height + dy);
    if (dir.includes('w')) { width = Math.max(WINDOW_MIN.width, bounds.width - dx); x = bounds.x + bounds.width - width; }
    if (dir.includes('n')) { height = Math.max(WINDOW_MIN.height, bounds.height - dy); y = bounds.y + bounds.height - height; }
    win.setBounds({ x, y, width, height });
  });
  ipcMain.on('desktop:frame:resize-end', () => { frameResize = null; });

  bae.subscribe((event) => broadcast('desktop:bae', event));
  const baeGuard = (fn, fallback = null) => async (event, value) => (fromPage(event) ? fn(value) : fallback);
  ipcMain.handle('desktop:bae:state', baeGuard(() => bae.state()));
  ipcMain.handle('desktop:bae:open', baeGuard(() => bae.open()));
  ipcMain.handle('desktop:bae:frame', baeGuard((rect) => bae.frame(rect ?? null)));
  ipcMain.handle('desktop:bae:show', baeGuard(() => bae.show()));
  ipcMain.handle('desktop:bae:hide', baeGuard(() => bae.hide()));
  /* 预热：只拉起进程不挂窗口（回来点「动效」时省掉启动那几秒）；页面在工程空闲时自己调 */
  ipcMain.handle('desktop:bae:prewarm', baeGuard(() => bae.prewarm()));
  ipcMain.handle('desktop:bae:close', baeGuard(() => bae.close()));
  /* 无窗口帧流：BAE 不开窗口，画面与输入走本机 HTTP，页面用 canvas 接住 */
  ipcMain.handle('desktop:bae:stream-open', baeGuard((opts) => bae.streamOpen(opts ?? {})));
  ipcMain.handle('desktop:bae:stream-state', baeGuard(() => bae.streamState()));
  ipcMain.handle('desktop:bae:stream-input', baeGuard((events) => bae.streamInput(events ?? [])));
  ipcMain.handle('desktop:bae:stream-resize', baeGuard((asked) => {
    const { width, height, scale } = asked ?? {};
    return bae.streamResize(width, height, scale);
  }));
  ipcMain.handle('desktop:bae:stream-command', baeGuard((asked) => {
    const { id, params } = asked ?? {};
    return bae.streamCommand(id, params);
  }));
  ipcMain.handle('desktop:bae:stream-menu', baeGuard(() => bae.streamMenu()));
  ipcMain.handle('desktop:bae:stream-close', baeGuard(() => bae.streamClose()));
  /* 选一张它渲出来的成片/序列（页面导进工程，落在时间轴上） */
  ipcMain.handle('desktop:bae:pick', baeGuard(async () => bae.pickRenders(), []));
  ipcMain.handle('desktop:bae:pick-project', baeGuard(async () => bae.pickProject()));
  /* 引擎模式：不开界面，`bae render` 直接渲一份 .bae 工程；产物同样交给页面导进时间轴 */
  ipcMain.handle('desktop:bae:render', baeGuard(async (opts) => {
    const asked = opts && typeof opts === 'object' ? opts : {};
    const project = String(asked.project ?? '');
    if (!project) return { ok: false, error: '没有选出工程' };
    const ext = String(asked.ext ?? 'mp4').replace(/[^\w]/g, '') || 'mp4';
    const folder = join(DATA, 'bae-renders');
    mkdirSync(folder, { recursive: true });
    const out = typeof asked.out === 'string' && asked.out
      ? asked.out
      : join(folder, `${basename(project).replace(/\.(bae|baez)$/i, '')}-${Date.now()}.${ext}`);
    try {
      const done = await bae.render({ ...asked, project, out });
      return { ok: true, out: done.out, comp: done.comp, report: done.report, log: (done.log ?? '').slice(0, 4000) };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  }, { ok: false, error: 'denied' }));
  /* B：动效 → 主界面素材（PR/AE 的 Dynamic Link 那一路）。
     当前工程 = BAE 自己记的「最近打开」（它界面里开的那一份）；stamp 给页面判断改没改；
     sync 渲到固定文件名，时间轴上那条 link 素材内容就地换新。 */
  ipcMain.handle('desktop:bae:active', baeGuard(async () => {
    try { return { ok: true, project: bae.activeProject() }; } catch (error) { return { ok: false, error: reason(error) }; }
  }, { ok: false, error: 'denied' }));
  ipcMain.handle('desktop:bae:stamp', baeGuard(async (asked) => {
    try { return { ok: true, stamp: bae.stamp(String(asked?.project ?? '')) }; } catch (error) { return { ok: false, error: reason(error) }; }
  }, { ok: false, error: 'denied' }));
  ipcMain.handle('desktop:bae:sync', baeGuard(async (asked) => {
    const opts = asked && typeof asked === 'object' ? asked : {};
    try {
      const done = await bae.sync(opts);
      return { ok: true, out: done.out, comp: done.comp, ms: done.ms };
    } catch (error) { return { ok: false, error: reason(error) }; }
  }, { ok: false, error: 'denied' }));
  /* MCP：AI（我们自己的页面或外面接上来的 agent）在这份 BAE 工程里搭动效 */
  ipcMain.handle('desktop:bae:mcp-tools', baeGuard(async () => {
    try { return { ok: true, tools: await bae.mcpTools() }; } catch (error) { return { ok: false, error: reason(error) }; }
  }, { ok: false, error: 'denied' }));
  ipcMain.handle('desktop:bae:mcp', baeGuard(async (asked) => {
    try { return { ok: true, text: await bae.mcp(asked?.tool, asked?.args ?? {}) }; } catch (error) { return { ok: false, error: reason(error) }; }
  }, { ok: false, error: 'denied' }));
  ipcMain.handle('desktop:bae:mcp-config', baeGuard(() => {
    try { return { ok: true, path: bae.writeMcpConfig() }; } catch (error) { return { ok: false, error: reason(error) }; }
  }, { ok: false, error: 'denied' }));
  /* 动效（BAE）工程：存在当前工程目录的 .film/motion/<id>.bae 里，跟着 Project.hgc 一起存，
     用户不用另外维护 .bae 文件。工作副本在 %LOCALAPPDATA%\HHAIStudio\motion，读写在 motion-store.mjs。 */
  ipcMain.handle('desktop:motion:list', async (event) => {
    if (!fromPage(event)) return { ok: false, error: 'denied' };
    try {
      const { listMotions } = await import('./motion-store.mjs');
      return { ok: true, items: await listMotions(await currentProjectRoot()) };
    } catch (error) { return { ok: false, error: reason(error) }; }
  });
  ipcMain.handle('desktop:motion:create', async (event, payload) => {
    if (!fromPage(event)) return { ok: false, error: 'denied' };
    try {
      const { newMotionId, motionFolder } = await import('./motion-store.mjs');
      const expectedId = typeof payload?.projectId === 'string' && payload.projectId ? payload.projectId : undefined;
      const root = await currentProjectRoot(expectedId);
      await motionFolder(root);
      return { ok: true, id: newMotionId() };
    } catch (error) { return { ok: false, error: reason(error) }; }
  });
  ipcMain.handle('desktop:motion:open', async (event, payload) => {
    if (!fromPage(event)) return { ok: false, error: 'denied' };
    try {
      const { openMotion } = await import('./motion-store.mjs');
      const expectedId = typeof payload?.projectId === 'string' && payload.projectId ? payload.projectId : undefined;
      return { ok: true, ...(await openMotion(await currentProjectRoot(expectedId), String(payload?.id ?? ''), undefined, { overwrite: payload?.overwrite === true })) };
    } catch (error) { return { ok: false, error: reason(error) }; }
  });
  /* BAE 存过了：工作副本写回工程目录，再立刻记进 Project.hgc，时间轴那条动效就更新了 */
  ipcMain.handle('desktop:motion:store', async (event, payload) => {
    if (!fromPage(event)) return { ok: false, error: 'denied' };
    try {
      const { storeFromWork } = await import('./motion-store.mjs');
      const expectedId = typeof payload?.projectId === 'string' && payload.projectId ? payload.projectId : undefined;
      const root = await currentProjectRoot(expectedId);
      const stored = await storeFromWork(root, String(payload?.id ?? ''), undefined, { expectedBaseSha: payload?.expectedBaseSha, force: payload?.force === true });
      // 存完落快照前复核没切工程，避免把 A 工程的状态记进刚切过去的 B 工程
      await currentProjectRoot(expectedId);
      const { saveHgc } = await import('./hgc.mjs');
      const saved = await saveHgc(root);
      return { ok: true, bytes: stored.bytes, revision: saved.revision, baseSha: stored.baseSha };
    } catch (error) { return { ok: false, conflict: error?.code === 'MOTION_BASE_CHANGED', error: reason(error) }; }
  });
  ipcMain.handle('desktop:motion:discard', async (event, payload) => {
    if (!fromPage(event)) return { ok: false, error: 'denied' };
    try {
      const { discardWork } = await import('./motion-store.mjs');
      const expectedId = typeof payload?.projectId === 'string' && payload.projectId ? payload.projectId : undefined;
      await discardWork(await currentProjectRoot(expectedId), String(payload?.id ?? ''));
      return { ok: true };
    } catch (error) { return { ok: false, error: reason(error) }; }
  });
  /* 移除一条动效（≠ 丢弃草稿）：删工程里的 .bae、把工作副本改名归档保留字节，并把删除后的状态存进 Project.hgc */
  ipcMain.handle('desktop:motion:remove', async (event, payload) => {
    if (!fromPage(event)) return { ok: false, error: 'denied' };
    try {
      const { removeMotion } = await import('./motion-store.mjs');
      const expectedId = typeof payload?.projectId === 'string' && payload.projectId ? payload.projectId : undefined;
      const root = await currentProjectRoot(expectedId);
      await removeMotion(root, String(payload?.id ?? ''));
      await currentProjectRoot(expectedId);
      const { saveHgc } = await import('./hgc.mjs');
      const saved = await saveHgc(root);
      return { ok: true, revision: saved.revision };
    } catch (error) { return { ok: false, error: reason(error) }; }
  });
  /* 把动效渲成时间轴能播的那条素材：固定文件名 assets/motion/<id>.mp4，重渲一次时间轴那条就换内容、剪辑点不动。
     顺手把这份 .bae 字节指纹 → 成片指纹写进 Project.hgc 的 motion_render 表，以后恢复历史版本能认出哪份成片属于哪版源。 */
  ipcMain.handle('desktop:motion:render', baeGuard(async (asked) => {
    try {
      const id = String(asked?.id ?? '');
      const expectedId = typeof asked?.projectId === 'string' && asked.projectId ? asked.projectId : undefined;
      const root = await currentProjectRoot(expectedId);
      const projectFile = join(root, '.film', 'motion', id + '.bae');
      if (!existsSync(projectFile)) throw Error('这条动效还没存进工程，先保存一次再渲染');
      const { createHash } = await import('node:crypto');
      const baeSha = createHash('sha256').update(readFileSync(projectFile)).digest('hex');
      const { motionAsset } = await import('./motion-store.mjs');
      const done = await bae.syncTo({
        project: projectFile,
        out: motionAsset(root, id),
        comp: asked?.comp,
        resolution: asked?.resolution,
      });
      await currentProjectRoot(expectedId);
      try {
        const { fingerprint } = await import('./hgc-relink.mjs');
        const fp = await fingerprint(done.out);
        const { recordMotionRender } = await import('./hgc.mjs');
        await recordMotionRender(root, { baeSha, motionId: id, mp4Sha: fp.sha, size: fp.size, mp4Path: done.out });
      } catch { /* 指纹记录失败不影响渲染产物本身；恢复时会按缺失提示重渲 */ }
      return { ok: true, out: done.out, comp: done.comp, ms: done.ms };
    } catch (error) { return { ok: false, error: reason(error) }; }
  }, { ok: false, error: 'denied' }));
  /* 文件 › 保存 / 另存为（页面菜单栏）：工程的文档格式是 .hgc，落盘都在主进程里做 */
  ipcMain.handle('desktop:hgc:save', (event) => (fromPage(event) ? hgcSaveNow() : { ok: false, error: 'denied' }));
  ipcMain.handle('desktop:hgc:save-as', (event, payload) => (fromPage(event) ? hgcSaveAs(payload?.name) : { ok: false, error: 'denied' }));
  /* 打开 .hgc：和原生菜单的「打开 HGC 工程…」同一条路（便携工程先选工作副本的位置再解出来） */
  ipcMain.handle('desktop:hgc:open', async (event) => {
    if (!fromPage(event)) return { ok: false, error: 'denied' };
    try { await projectHgc(false); return { ok: true }; } catch (error) { return { ok: false, error: reason(error) }; }
  });
  /* 把库里的真实文件拖到资源管理器 / 别的软件：renderer 在 dragstart 里发来绝对路径，这里落成系统的文件拖放。
     Windows 只认第一个文件（Electron 的多文件 `files` 仅 macOS），多选时由页面改走「导出到文件夹」。 */
  ipcMain.on('desktop:start-drag', (event, carried) => {
    if (!fromPage(event) || !carried || typeof carried !== 'object') return;
    const paths = Array.isArray(carried.paths)
      ? carried.paths.filter((one) => typeof one === 'string' && isAbsolute(one)).slice(0, 64)
      : [];
    if (!paths.length) return;
    const icon = dragIcon(carried.icon);
    try {
      event.sender.startDrag(paths.length > 1 && process.platform === 'darwin'
        ? { file: paths[0], files: paths, icon }
        : { file: paths[0], icon });
    } catch (error) {
      log(`drag: ${error?.message ?? error}\n`);
    }
  });
  /* 导出（多选拖出的降级）：挑一个文件夹，把选中的文件各复制一份进去，重名加 (2)、(3) */
  ipcMain.handle('desktop:export-files', async (event, carried) => {
    if (!fromPage(event) || !carried || typeof carried !== 'object') return { ok: false, copied: 0, failed: [] };
    const paths = Array.isArray(carried.paths)
      ? carried.paths.filter((one) => typeof one === 'string' && isAbsolute(one))
      : [];
    if (!paths.length) return { ok: false, copied: 0, failed: [] };
    const folder = await pickFolder({ title: carried.title });
    if (!folder) return { ok: false, copied: 0, cancelled: true, failed: [] };
    const failed = [];
    let copied = 0;
    for (const from of paths) {
      try {
        const at = freeName(folder, basename(from));
        copyFileSync(from, at);
        copied += 1;
      } catch (error) {
        failed.push({ path: from, error: error?.message ?? String(error) });
      }
    }
    return { ok: copied > 0, folder, copied, failed };
  });
  /* a picture of part of the window (the viewer, for a reference in the chat): what the person sees, as JPEG */
  ipcMain.handle('desktop:capture', async (event, rect) => {
    if (!fromPage(event) || !rect || typeof rect !== 'object') return null;
    const box = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
    if (!Object.values(box).every((n) => Number.isFinite(n)) || box.width < 2 || box.height < 2 || box.width > 8000 || box.height > 8000) return null;
    /* a window that is not on screen paints nothing, and `capturePage` then waits for ever (measured: no answer after
       8 s): a picture is taken of what the person can see, and one that does not come back at once is given up — the
       chat never waits on a picture (the reference goes without it, said by the picture being absent). */
    if (win && (!win.isVisible() || win.isMinimized())) return null;
    const image = await Promise.race([
      event.sender.capturePage(box).catch(() => null),
      new Promise((done) => { setTimeout(() => done(null), CAPTURE_MS); }),
    ]);
    return image && !image.isEmpty() ? image.toJPEG(88).toString('base64') : null;
  });

  /* the menu bar speaks the page's language (the system's until the page says), built again when it changes */
  function showMenu() {
    const language = appLanguage(state.language, app.getPreferredSystemLanguages());
    if (language === menuLanguage) return;
    menuLanguage = language;
    Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenuTemplate({
      language,
      productName: PRODUCT_NAME,
      packaged: app.isPackaged,
      toggleChat: () => activeView()?.webContents.send('desktop:toggle-chat'),
      openProject: () => void openProjectFolder(),
      hgc: (save) => void projectHgc(save),
      openSettings: () => { focusWindow(); activeView()?.webContents.send('desktop:open-settings'); },
      /* 菜单的「检查更新…」：先把设置打开在关于页（那里有版本、进度和重启），再真去查一次 */
      checkUpdates: () => {
        focusWindow();
        activeView()?.webContents.send('desktop:open-settings');
        void updates.check().then((next) => log(`update check: ${next.status}${next.error ? ` (${next.error})` : ''}\n`));
      },
      recordTest: startRecordSmoke,
      reload: () => activeView()?.webContents.reload(),
      devTools: () => activeView()?.webContents.toggleDevTools(),
      tabs: {
        /* the projects window, in the page in front, to pick the project a new tab shows */
        open: () => activeView()?.webContents.send('desktop:tabs:pick') ?? views.get(HOME)?.webContents.focus(),
        close: () => closeTabOrWindow(win, { mac, activeId: tabs?.activeId(), closeTab }),
        reopen: () => { const tab = tabs?.reopen(); if (tab) showTab(tab.id); },
        step: (by) => {
          const list = tabs?.list() ?? [];
          const i = list.findIndex((t) => t.active);
          if (list.length > 1) showTab(list[(i + by + list.length) % list.length].id);
        },
        pick: (n) => { const list = tabs?.list() ?? []; const tab = n === 9 ? list.at(-1) : list[n - 1]; if (tab) showTab(tab.id); },
      },
    })));
  }
  showMenu();

  /* 窗口不在这里直接 show：等首页画出第一帧再露（present() → revealWindowOnce）。Studio 起不来、页面一直
     没装上也照样要露出窗口 —— 那条兜底在 revealWindowOnce 里，这里只兜「一个页面都没 present」这一种。 */
  if (windows) {
    const longStop = setTimeout(() => {
      if (win && !win.isDestroyed() && !win.isVisible()) { windowRevealed = true; win.show(); }
    }, 12_000);
    longStop.unref?.();
  } else {
    win.show();
  }
  /* 不再随包分发、也不往系统字体目录装第三方字体：字体菜单只扫系统已装字体与工程自带字体。 */
  if (needFfmpeg) {
    ffmpegFetching = true;
    let shownAt = 0;
    tellFfmpeg({ state: 'downloading', progress: 0 });
    void ensureFfmpeg(DATA, {
      onProgress: (progress) => { if (Date.now() - shownAt > 500) { shownAt = Date.now(); tellFfmpeg({ state: 'downloading', progress }); } },
    }).then(() => tellFfmpeg(true), (error) => { log(`ffmpeg did not download: ${error.message}\n`); tellFfmpeg({ state: 'failed', message: error.message }); })
      .finally(() => { ffmpegFetching = false; });
  }
  /* 显卡探测与 CUDA 运行时的查找在后台进行：窗口先开，结果在状态卡片上 */
  void runtimeManager.start();
  void startStudioWithRetry();
}

/* a terminal's Ctrl-C, or the launcher passing one on: quit the way the menu does, so Studio writes its history */
process.on('SIGINT', () => app.quit());
/* llama-server 由 Studio 的 shutDown() 负责关闭（quitAfterStudio 会等 Studio 退出后才退出 app），主进程不再碰自己模块里的假 running */
app.on('before-quit', () => { globalShortcut.unregisterAll(); runtimeManager?.dispose(); controlPipeServer?.close(); });
process.on('SIGTERM', () => app.quit());
app.on('activate', () => focusWindow());
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  quitAfterStudio(event, {
    quitting, markQuitting: () => { quitting = true; }, studio,
    /* and the ones opened only to ask (signed in? its options?), which belong to no chat */
    closeAgents: () => { localAgents?.closeAll(); closeEverySession(); }, quit: () => app.quit(),
  });
});
