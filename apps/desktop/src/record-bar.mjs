/**
 * record-bar.mjs — 录制中的悬浮控制条窗口（T6）。
 *
 * 为什么是主进程的一个窗口、不是页面里的一块：录制时用户会切到别的程序上（这正是录屏的意义），主窗口可能被盖住、
 * 最小化、甚至搬到另一块屏；条必须一直浮在所有窗口之上，还要能在页面自己卡住时仍然按得动「暂停」「停止」。
 * 所以它是一个独立的无边框置顶窗（与 region-picker 同一套窗口参数），页面不参与。
 *
 * 条上：计时（`record-bar-state.mjs` 算）、暂停/继续、停止、双 Ctrl 聚光灯的开关状态；整条可拖动，位置记在
 * userData 里，下次录从原处出现。暂停是真的停：采集进程 stdin 收 `pause`/`resume`，暂停期间不写帧、
 * 时间戳扣掉这段（record-worker.mjs 的 pause()），续录后画面接着走。
 *
 * 桥：`record-bar-preload.cjs` 只暴露 `onState(listener)`、`stop()` 与 `pause()`（都走 `record-bar:*` 通道）；
 * 主进程把状态推给条（250 ms 一次，够跟手又不费），条从不读文件、不碰 Node。
 */
import { BrowserWindow, ipcMain, screen } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAR_SIZE, barPlace } from './record-bar-state.mjs';

const here = dirname(fileURLToPath(import.meta.url));
/** 推状态的间隔：计时一秒一跳，250 ms 只为了让计数与聚光灯状态跟上手，不再密。 */
const TICK_MS = 250;
const PLACE_FILE = 'record-bar.json';

/** 条的位置：userData 里一个小文件（拖到哪下次还在哪）；读不成就是没记过，不抛。 */
function readPlace(userData) {
  try {
    const got = JSON.parse(readFileSync(join(userData, PLACE_FILE), 'utf8'));
    if (got && Number.isFinite(got.x) && Number.isFinite(got.y)) return { x: Math.round(got.x), y: Math.round(got.y) };
  } catch { /* 没记过 */ }
  return null;
}

function writePlace(userData, at) {
  try {
    writeFileSync(join(userData, PLACE_FILE), JSON.stringify({ x: Math.round(at.x), y: Math.round(at.y) }), 'utf8');
  } catch { /* 写不成（只读盘）：这次照样能拖，只是下次不记得 */ }
}

/** 各屏的工作区（DIP）与主屏的，选位置与夹边都用它。 */
function workAreasNow() {
  const displays = screen.getAllDisplays();
  return {
    workAreas: displays.map((one) => one.workArea),
    primary: screen.getPrimaryDisplay().workArea,
    scales: displays.map((one) => one.scaleFactor ?? 1),
  };
}

let handlersReady = false;
/** @type {((from: any) => void) | null} */
let stopListener = null;
/** @type {((from: any) => void) | null} */
let pauseListener = null;

function ensureHandlers() {
  if (handlersReady) return;
  handlersReady = true;
  ipcMain.on('record-bar:stop', (event) => {
    /* 只交一次：条上的停止与页面的停止都要落到同一个收场 */
    if (typeof stopListener === 'function') stopListener(event.sender);
  });
  /* 条上只有一个「暂停/继续」键：不带参数，由主进程按当前状态翻面，条不用自己记 */
  ipcMain.on('record-bar:pause', (event) => {
    if (typeof pauseListener === 'function') pauseListener(event.sender);
  });
}

/**
 * 拉起悬浮控制条。返回的对象负责「推一帧」与「收掉」；调用方（main.mjs 的 beginRecording）在 worker 结束时 close。
 * @param {{
 *   userData: string,
 *   locale?: string,
 *   region?: { x: number, y: number, w: number, h: number } | null,
 *   view: () => { phase: string, elapsed: string, countdownLeft: number | null, spotlight: boolean, canStop: boolean, canPause?: boolean, title?: string },
 *   stop: () => void,
 *   pause?: () => void,
 * }} how
 */
export function openRecordBar({ userData, locale = 'zh-CN', region = null, view, stop, pause = null }) {
  ensureHandlers();
  const { workAreas, primary, scales } = workAreasNow();
  const saved = readPlace(userData);
  const at = barPlace({ workAreas, primary, saved, region, scaleOf: (index) => scales[index] });

  const one = new BrowserWindow({
    x: at.x,
    y: at.y,
    width: BAR_SIZE.width,
    height: BAR_SIZE.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    focusable: true,
    webPreferences: {
      preload: join(here, 'record-bar-preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  one.setAlwaysOnTop(true, 'screen-saver');
  one.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  one.setMenuBarVisibility(false);

  /* 拖过就记下来：只记位置，不记在页面的 localStorage 里（页面可能还没开，条也可能在另一个工程里出现）。
     Windows 上报 `move`（拖动中连续），macOS 上是 `moved`（松手一次）；两个都听，落盘去抖 200 ms。 */
  let placeTimer = null;
  const remember = () => {
    if (one.isDestroyed()) return;
    clearTimeout(placeTimer);
    placeTimer = setTimeout(() => {
      if (!one.isDestroyed()) writePlace(userData, one.getBounds());
    }, 200);
    placeTimer.unref?.();
  };
  one.on('move', remember);
  one.on('moved', remember);

  stopListener = (sender) => {
    if (sender !== one.webContents) return false;
    try { stop(); } catch { /* 已经停了 */ }
    return true;
  };
  pauseListener = (sender) => {
    if (sender !== one.webContents) return false;
    /* 翻面由主进程定（它才知道现在停没停）：条只负责把这一下交上去 */
    try { pause?.(); } catch { /* 已经收尾了 */ }
    return true;
  };

  const push = () => {
    if (one.isDestroyed()) return;
    try {
      one.webContents.send('record-bar:state', { ...view(), lang: locale });
    } catch { /* 窗口正在关 */ }
  };

  void one.loadFile(join(here, 'record-bar.html'), { query: { lang: locale } });
  one.once('ready-to-show', () => {
    if (one.isDestroyed()) return;
    push();
    /* showInactive：条浮上来但不抢焦点——录制开始时人正在别的窗口里操作，抢一下焦点就把那一下吃掉了 */
    one.showInactive();
    if (!one.isDestroyed()) one.setAlwaysOnTop(true, 'screen-saver');
  });
  /* 页面每 250 ms 来要一次也不行（页面是死的沙箱）：由这里推 */
  const timer = setInterval(push, TICK_MS);
  timer.unref?.();

  return {
    window: one,
    /** 立刻推一帧（点了停止、Worker 报了开录时，不用等下一个 250 ms） */
    sync: push,
    close() {
      clearInterval(timer);
      clearTimeout(placeTimer);
      if (stopListener) stopListener = null;
      if (pauseListener) pauseListener = null;
      if (!one.isDestroyed()) {
        try { writePlace(userData, one.getBounds()); } catch { /* 关窗时记不上也不影响关机 */ }
        one.destroy();
      }
    },
  };
}
