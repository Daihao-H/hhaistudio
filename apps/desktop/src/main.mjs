/**
 * OpenFilm for desktop: one window of tabs, a project in each, a chat on the left and Studio on the right, one page
 * per tab (tabs.mjs). A project is picked in Studio's projects window (the tabs' `+`), and its tab opens; with no tab
 * open, the window's page is the projects (HOME).
 *
 * Studio is the open-source one (the `openfilm` package), run in a utility process (studio.mjs). It serves the
 * window's page: Studio's editor, built together with the chat beside it (shell/), on Studio's own origin, so the
 * editor works as it does in a browser and the chat is a column of the same page. What happens between them happens
 * in the page (shell/bridge.ts); this process does what only the app can: the window, the agents, files on the disk,
 * ffmpeg (preload.cjs). The window opens straight into the last project. G-2/P0-3: no auto-update in this edition.
 */
import { BaseWindow, Menu, Notification, WebContentsView, app, clipboard, desktopCapturer, dialog, ipcMain, nativeImage, nativeTheme, safeStorage, screen, session, shell } from 'electron';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FLAVOR, IDENTITY, PRODUCT_NAME } from './flavor.mjs';
import { agentEnvironment } from './agent-env.mjs';
import { folderDialogOptions, programDialogOptions } from './folder-dialog.mjs';
import { childEnvironment, lastPathSource, loginShellEnvironment } from './environment.mjs';
import { gatherAppReport } from './app-report.mjs';
import { startWindowStudio } from './studio.mjs';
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
import { recordOptions, hasSystemAudio, virtualScreenRect } from './record-options.mjs';
import { listWindows } from './window-list.mjs';
import { registerLocalAgentIpc } from './local-agents-ipc.mjs';
import { readPreferences, registerChatIpc } from './chat-ipc.mjs';
import { registerSkillsIpc } from './skills-ipc.mjs';
import { createRoster } from './agent-roster.mjs';
import { createOpenFilmAgent } from './openfilm-agent.mjs';
import { AGENTS, checkAgentProgram, closeEverySession, diagnoseAgent, forgetAgentStatus, listAgents, localAgent, openAgentInstaller, openAgentSignIn, setChosenPaths, signOutAgent } from './agents.mjs';
import { agentUsage, forgetAgentUsage } from './agent-usage.mjs';
import { installOpenfilmCommand } from './openfilm-command.mjs';
import { ensureFfmpeg, ffmpegDir, ffmpegDownloadable, ffmpegIn, ffmpegOnPath } from './ffmpeg-runtime.mjs';
import { PATH_SEP } from './environment.mjs';
import { firstWindowsApps } from './windows-apps.mjs';
import { createTabs, projectGone } from './tabs.mjs';
import { turnNotice } from './turn-notices.mjs';
import { restartDelay } from './studio-restart.mjs';
import { createRuntimeManager } from './runtime/manager.mjs';
import { RUNTIME_STATE, registerRuntimeIpc } from './runtime/ipc.mjs';
import { withCudaRuntime } from './runtime/cuda.mjs';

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
const log = (line) => { try { appendFileSync(join(LOGS, 'studio.log'), line); } catch { /* no log */ } };

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => focusWindow());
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

/** Where the stage window was left, for the next time it opens. */
function saveStageState() {
  if (stage) saveStageStateFor(stage.window);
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
  if (!closing.window.isDestroyed()) {
    saveStageStateFor(closing.window);
    if (!closing.view.webContents.isDestroyed()) closing.view.webContents.close();
    closing.window.destroy();
  }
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
  frame.on('resized', () => saveSatellite(entry));
  frame.on('moved', () => saveSatellite(entry));
  frame.on('closed', () => { if (satellites.get(key) === entry) closeSatelliteWindow(projectId, panel, 'closed'); });
  frame.show();
  void view.webContents.loadURL(satelliteAddress(projectId, panel));
  tellSatellites();
  return true;
}
/** Closes one satellite window (the main window does not stop for it). */
function closeSatelliteWindow(projectId, panel, reason = 'closed') {
  const entry = satellites.get(satelliteKey(projectId, panel));
  if (!entry) return;
  satellites.delete(entry.key);
  opened.remove(satelliteWindowId(projectId, panel));
  if (!entry.window.isDestroyed()) {
    saveSatellite(entry);
    entry.window.destroy();
  }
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
    present(_id, v) {
      if (!win) return;
      revealPage(win.contentView, v, views.values());
      if (!windows) v.webContents.setBackgroundThrottling(true);
      /* the pages now behind it are told: one waiting to be covered (its projects window opening another tab) is done */
      for (const page of views.values()) if (page !== v && !page.webContents.isDestroyed()) page.webContents.send('desktop:tabs:covered');
    },
    discard: destroyView,
    onError: (error) => { if (!quitting) log(`page: could not prepare replacement (${String(error.message).replace(/key=[^&\s)]+/g, 'key=…')})\n`); },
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
  return presentation().show(id).then((shown) => { if (shown && id !== HOME) warmHome(); return shown; });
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
function openInTabs(to) {
  if (!tabs || typeof to !== 'string') return;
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

/** 上次用过的 CUDA 运行时：runtime-state.json 记着，引擎还在就用它，Studio 启动前就接上 */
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

async function runStudio(env) {
  startedAt = Date.now();
  studio = await startWindowStudio({
    onAsk: answerStudio,
    /* a project renamed: the chat's agents between turns in its folder stop (their next turn resumes them) */
    onRelease: (folder) => localAgents?.release(folder),
    home: env.OPENFILM_HOME,
    port: IDENTITY.studioPort,
    /* Studio serves the window's page as its editor (shell/: its editor with the chat beside it) */
    /* its diagnostic file takes the app's own logs too (Studio's diagnostics.mjs) */
    env: { ...env, OPENFILM_EDITOR_DIR: here('../shell/dist/'), OPENFILM_APP_LOGS: LOGS },
    log,
    onOpen: (url) => {
      /* Studio would open a browser for an address of its own: the window already shows Studio */
      if (studio && url.startsWith(studio.origin)) focusWindow();
      else if (/^https?:/i.test(url)) void shell.openExternal(url);
    },
    onBrowser: (message) => {
      if (message.type === 'ffmpeg') { if (!ffmpegFetching) tellFfmpeg(message.found); }
      else broadcast('desktop:studio-browser', message);
    },
    onExit: (code) => {
      if (quitting) return;
      /* stopping again and again at once: started again later each time (studio-restart.mjs) */
      restartWait = restartDelay(restartWait, Date.now() - startedAt);
      log(`Studio stopped (${code}); starting it again in ${restartWait / 1000} s\n`);
      setTimeout(() => void runStudio(env).catch((error) => log(`Studio did not start again: ${error.message}\n`)), restartWait);
    },
  });
  /* a Studio started again hears where the agents are working */
  tellWorking(localAgents?.working() ?? []);
  /* the first time, the tabs; a Studio started again: each page stays where it was */
  if (!tabs) { await openTabs(); return; }
  for (const [id, v] of views) {
    const at = v.webContents.getURL();
    await v.webContents.loadURL(pageAddress(tabs.get(id), at.startsWith('http') ? new URL(at).pathname : null));
  }
  /* the stage window too: its page came from the Studio that stopped */
  if (stage && !stage.view.webContents.isDestroyed()) await stage.view.webContents.loadURL(stageAddress(stage.projectId));
}

/**
 * The built-in library as plain files, when the installer unpacked one beside `app.asar` (electron-builder's
 * `asarUnpack`): Studio reads previews, posters and pages from the disk instead of through the archive, which is what
 * the drawer shows. Absent in development, where the package's own `library/` is already a folder.
 * @returns {Record<string, string>}
 */
function builtInLibraryEnv() {
  if (!app.isPackaged) return {};
  const at = join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'openfilm', 'library');
  return existsSync(join(at, 'index.json')) ? { OPENFILM_BUILT_IN_LIBRARY: at } : {};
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
  const appliedCuda = cachedCudaDir();
  runtimeManager = createRuntimeManager({
    dataDir: DATA,
    env,
    localVersion: app.getVersion(),
    appliedRuntimeDir: appliedCuda,
    onState: (next) => { broadcast(RUNTIME_STATE, next); },
    onCudaReady: (dir) => {
      log(`CUDA runtime ready (${dir}); Studio restarts to use it\n`);
      if (liveEnv) Object.assign(liveEnv, withCudaRuntime(liveEnv, dir));
      setTimeout(() => { try { studio?.close(); } catch { /* already gone */ } }, 1200);
    },
  });
  liveEnv = appliedCuda ? withCudaRuntime(env, appliedCuda) : env;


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

  const display = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1480, display.width);
  const height = Math.min(920, display.height);
  const fallback = { x: display.x + Math.round((display.width - width) / 2), y: display.y + Math.round((display.height - height) / 2), width, height };
  const bounds = placeOnDisplays(state.bounds, screen.getAllDisplays(), fallback);

  win = new BaseWindow({
    ...bounds,
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: BACKGROUND[theme],
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 10 } } : {}),
    /* Windows: no title bar either; its own buttons drawn over Studio's top bar, at its right, in its colors */
    ...(windows ? { titleBarStyle: 'hidden', titleBarOverlay: overlayColours(theme), autoHideMenuBar: true, ...(ICON ? { icon: ICON } : {}) } : {}),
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

  /* a screen unplugged: the stage window comes back to a screen still here (§8.1-8), and says so in the log */
  screen.on('display-removed', () => {
    if (!stage || stage.window.isDestroyed()) return;
    const displays = screen.getAllDisplays();
    const at = stage.window.getBounds();
    const seen = displays.some((display) => {
      const area = display.workArea;
      return at.x + at.width / 2 >= area.x && at.x + at.width / 2 < area.x + area.width
        && at.y + at.height / 2 >= area.y && at.y + at.height / 2 < area.y + area.height;
    });
    if (seen) return;
    stage.window.setBounds(placeStageWindow(displays, null, win?.getBounds() ?? null).bounds);
    log('stage: its screen went away, moved back to a screen here\n');
  });
  /* the same for the satellites: each comes back to a screen still here */
  screen.on('display-removed', () => {
    const displays = screen.getAllDisplays();
    for (const entry of satellites.values()) {
      if (entry.window.isDestroyed()) continue;
      const at = entry.window.getBounds();
      const seen = displays.some((display) => {
        const area = display.workArea;
        return at.x + at.width / 2 >= area.x && at.x + at.width / 2 < area.x + area.width
          && at.y + at.height / 2 >= area.y && at.y + at.height / 2 < area.y + area.height;
      });
      if (seen) continue;
      entry.window.setBounds(placeSatelliteWindow(displays, null, win?.getBounds() ?? null, entry.panel).bounds);
      log(`satellite ${entry.panel}: its screen went away, moved back to a screen here\n`);
    }
  });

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
    if (!fromHost(event)) throw new Error('not one of the window\'s pages');
    return { flavor: FLAVOR, version: app.getVersion(), ffmpeg: ffmpegFound, chatOpen: state.chatOpen, chatWidth: state.chatWidth, chatMin: CHAT_MIN, studioMin: STUDIO_MIN, fullScreen: Boolean(win?.isFullScreen()) };
  });

  /* ── the Tools3000 recording worker (GPL-3.0, a process of its own; never linked): the screen the top bar records ── */
  let recordWorker = null;
  const recordState = { running: false, startedAt: null, last: null, error: null };
  const recordWorkerExe = () => (app.isPackaged
    ? resolveWorkerExe(process.resourcesPath)
    : join(app.getAppPath(), 'runtime', 'tools3000-worker', 'Tools3000.exe'));
  /* Whether this app can record the screen at all: the worker is a Windows program, and it ships with the app. The page
     asks before it offers the button, so an unavailable one says why instead of failing on the first click. */
  const recordAvailability = () => (process.platform !== 'win32'
    ? { available: false, reason: 'platform', systemAudio: false }
    : existsSync(recordWorkerExe())
      ? { available: true, reason: null, systemAudio: recordSystemAudioCapability() }
      : { available: false, reason: 'missing', systemAudio: false });
  /* read once: the capture plugin's own manifest says whether it records the system's sound at all */
  let recordAudioCapability = null;
  const recordSystemAudioCapability = () => {
    if (recordAudioCapability === null) {
      try {
        const manifest = JSON.parse(readFileSync(join(dirname(recordWorkerExe()), 'plugins', 'Plugin_Capture.plugin.json'), 'utf8'));
        recordAudioCapability = hasSystemAudio(manifest);
      } catch {
        recordAudioCapability = false;
      }
    }
    return recordAudioCapability;
  };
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
  const beginRecording = (job) => {
    if (!recordWorker) recordWorker = new RecordWorker(recordWorkerExe());
    if (recordState.running) throw new Error('a recording is already running');
    recordState.running = true;
    recordState.startedAt = Date.now();
    recordState.last = null;
    recordState.error = null;
    recordWorker.start(job).then((result) => { recordState.last = result; }, (error) => {
      recordState.error = String(error?.message ?? error);
      log(`record: ${recordState.error}\n`);
    }).finally(() => { recordState.running = false; recordState.startedAt = null; });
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
  ipcMain.handle('desktop:record:start', (event, opts) => {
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
    /* the top bar names no paths: the recording lands in this computer's temp folder, and the page brings the file into
       the project's media through the media pane's own import (its own copy, under its own name) */
    const dir = join(app.getPath('temp'), 'hhai-studio-recordings', String(Date.now()));
    beginRecording({
      outputPath: join(dir, 'screen.mp4'),
      timelineOutPath: join(dir, 'timeline.json'),
      keysOutPath: join(dir, 'keys.json'),
      ...checked.options,
    });
    return checked.degraded ? { ok: true, systemAudio: false, degraded: checked.degraded } : { ok: true };
  });
  /* the screens to pick an area on, a picture of one (to draw the area on), and the windows that could be recorded
     (each as the area it is in — the worker records areas, not window handles) */
  ipcMain.handle('desktop:record:displays', (event) => (fromPage(event) ? recordDisplays() : []));
  ipcMain.handle('desktop:record:shot', (event, displayId) => (fromPage(event)
    ? recordScreenShot(displayId)
    : { ok: false, reason: 'notFound' }));
  ipcMain.handle('desktop:record:windows', (event) => (fromPage(event)
    ? listWindows()
    : { ok: false, reason: 'windows' }));
  ipcMain.handle('desktop:record:stop', (event) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    recordWorker?.stop();
    return { ok: true };
  });
  ipcMain.handle('desktop:record:status', (event) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return {
      ...recordAvailability(),
      running: recordState.running,
      startedAt: recordState.startedAt,
      last: recordState.last,
      error: recordState.error,
    };
  });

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
  ipcMain.handle('desktop:satellite:open', (event, opts) => {
    if (!fromPage(event)) return { ok: false };
    const ok = openSatelliteWindow(typeof opts?.projectId === 'string' ? opts.projectId : '', typeof opts?.panel === 'string' ? opts.panel : '');
    return { ok, panels: [...satellites.values()].map(({ projectId, panel }) => ({ projectId, panel })) };
  });
  ipcMain.handle('desktop:satellite:close', (event, opts) => {
    if (!fromPage(event)) return { ok: false };
    closeSatelliteWindow(typeof opts?.projectId === 'string' ? opts.projectId : '', typeof opts?.panel === 'string' ? opts.panel : '', 'recalled');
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
    binDir: installOpenfilmCommand(DATA, { ffmpeg: ffmpegHere, env: browsers }),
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
      openSettings: () => { focusWindow(); activeView()?.webContents.send('desktop:open-settings'); },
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

  win.show();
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
  try {
    await runStudio(liveEnv);
  } catch (error) {
    log(`Studio did not start: ${error.stack ?? error}\n`);
    const v = makeView('failed');
    v.setVisible(true);
    void v.webContents.loadFile(here('./failed.html'), { query: { message: String(error.message ?? error) } });
  }
}

/* a terminal's Ctrl-C, or the launcher passing one on: quit the way the menu does, so Studio writes its history */
process.on('SIGINT', () => app.quit());
app.on('before-quit', () => { runtimeManager?.dispose(); });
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
