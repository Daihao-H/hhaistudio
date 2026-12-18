/**
 * region-picker.mjs — 在真实桌面上拖框选录制区域（每块屏一个透明覆盖窗，主进程共享选择状态）。
 *
 * 为什么不是一个大窗口横跨所有屏：Electron 的一个窗口只有一个缩放因子，两块屏 DPI 不同时，鼠标到像素的映射
 * 会在另一块屏上偏；每屏一个窗口各用自己的 DIP 边界，就不会偏。
 *
 * 为什么拖动能跨屏：鼠标按下后 Windows 把移动消息继续送给按下的那个窗口（隐式捕获），它的坐标可以超出自己的
 * 边界；所以按「窗口原点 + 本地坐标」算全局 DIP，拖过屏缝也是连续的。若 Chromium 把移动改送给另一块屏的窗口，
 * 那个窗口的「原点 + 本地坐标」同样正确——两种投递方式都成立，不需要额外的全局鼠标钩子。
 *
 * 键盘：`Enter` 确认、`Esc` 取消；拖动中 `Shift` 锁正方形、`Alt` 从中心向外、方向键微调 1 px（`Shift` 10 px）。
 * 返回的矩形已经过 record-region.mjs 换算与 record-options.mjs 的校验（物理像素、落在虚拟屏内）。
 */
import { BrowserWindow, globalShortcut, ipcMain, screen } from 'electron';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickerRegion, rectOf, squareOf, centredOf } from './record-region.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** 一次框选最多等多久（人可能走开）：到点按取消收场，绝不留下置顶窗口。 */
const PICK_TIMEOUT_MS = 180_000;
/** 移动消息的合并间隔：60 Hz 足够跟手，又不至于让主进程被指针消息淹没。 */
const MOVE_MS = 16;

/** @type {null | {windows: BrowserWindow[], displays: any[], from: {x: number, y: number} | null, to: {x: number, y: number} | null, movedAt: number, finish: (value: any) => void, timer: NodeJS.Timeout}} */
let session = null;
let handlersReady = false;

function broadcast(state) {
  if (!session) return;
  for (const one of session.windows) {
    if (!one.isDestroyed()) one.webContents.send('region-picker:state', state);
  }
}

/** 选中的矩形压到了几块屏：跨屏时要让界面说清「这里含空白」，不能默默录进去。 */
function spansOf(rect) {
  if (!rect || !session) return 1;
  let count = 0;
  for (const display of session.displays) {
    const at = display.bounds;
    if (rect.x < at.x + at.width && rect.x + rect.w > at.x && rect.y < at.y + at.height && rect.y + rect.h > at.y) count++;
  }
  return Math.max(1, count);
}

function closeAll() {
  if (!session) return;
  const { windows, timer } = session;
  session = null;
  clearTimeout(timer);
  try { globalShortcut.unregister('Escape'); } catch { /* 没注册上就算了 */ }
  for (const one of windows) {
    if (!one.isDestroyed()) one.destroy();
  }
}

function settle(value) {
  if (!session) return;
  const finish = session.finish;
  closeAll();
  finish(value);
}

/** The rectangle the person is dragging right now, in DIP on the virtual desktop. */
function currentRect(shift = false, alt = false) {
  if (!session?.from || !session?.to) return null;
  if (alt) return centredOf(session.from, session.to);
  return shift ? squareOf(session.from, session.to) : rectOf(session.from, session.to);
}

function ensureHandlers() {
  if (handlersReady) return;
  handlersReady = true;

  const windowOf = (event) => (session ? session.windows.find((one) => one.webContents === event.sender) ?? null : null);
  const originOf = (one) => {
    const display = session?.displays.find((d) => String(d.id) === one.__displayId);
    return display ? { x: display.bounds.x, y: display.bounds.y } : { x: 0, y: 0 };
  };

  ipcMain.on('region-picker:down', (event, msg) => {
    const one = windowOf(event);
    if (!one || !session) return;
    const origin = originOf(one);
    session.from = { x: Math.round(origin.x + Number(msg?.x ?? 0)), y: Math.round(origin.y + Number(msg?.y ?? 0)) };
    session.to = { ...session.from };
    broadcast({ phase: 'dragging', rect: null, origin, keys: msg?.keys ?? {} });
  });

  ipcMain.on('region-picker:move', (event, msg) => {
    const one = windowOf(event);
    if (!one || !session || !session.from) return;
    const now = Date.now();
    if (now - session.movedAt < MOVE_MS && msg?.force !== true) return;
    session.movedAt = now;
    const origin = originOf(one);
    session.to = { x: Math.round(origin.x + Number(msg?.x ?? 0)), y: Math.round(origin.y + Number(msg?.y ?? 0)) };
    const rect = currentRect(msg?.shift === true, msg?.alt === true);
    broadcast({ phase: 'dragging', rect, spans: spansOf(rect), origin, keys: { shift: msg?.shift === true, alt: msg?.alt === true } });
  });

  ipcMain.on('region-picker:up', (event, msg) => {
    const one = windowOf(event);
    if (!one || !session || !session.from) return;
    const origin = originOf(one);
    session.to = { x: Math.round(origin.x + Number(msg?.x ?? 0)), y: Math.round(origin.y + Number(msg?.y ?? 0)) };
    const rect = currentRect(msg?.shift === true, msg?.alt === true);
    broadcast({ phase: 'selected', rect, spans: spansOf(rect), origin, keys: {} });
  });

  ipcMain.on('region-picker:nudge', (event, msg) => {
    if (!session?.from || !session?.to) return;
    const step = msg?.big === true ? 10 : 1;
    const dx = msg?.dx === 'left' ? -step : msg?.dx === 'right' ? step : 0;
    const dy = msg?.dy === 'up' ? -step : msg?.dy === 'down' ? step : 0;
    /* 微调整个框：两端一起移，保持已选大小 */
    session.from = { x: session.from.x + dx, y: session.from.y + dy };
    session.to = { x: session.to.x + dx, y: session.to.y + dy };
    broadcast({ phase: 'selected', rect: currentRect(), spans: spansOf(currentRect()), keys: {} });
  });

  ipcMain.on('region-picker:confirm', (event) => {
    if (!windowOf(event) || !session) return;
    const rect = currentRect();
    if (!rect) return;
    settle({ kind: 'rect', rect });
  });

  /* 覆盖层上的「开始录制」：选好之后一下就把录制开起来，不再回面板点第二次（录屏软件的操作方式） */
  ipcMain.on('region-picker:record', (event) => {
    if (!windowOf(event) || !session) return;
    const rect = currentRect();
    if (!rect) return;
    settle({ kind: 'record', rect });
  });

  ipcMain.on('region-picker:cancel', (event) => {
    if (!windowOf(event) || !session) return;
    settle({ kind: 'cancel' });
  });
}

/**
 * 打开框选覆盖层，等到人确认、点「开始录制」或取消。
 * `record: true` 是覆盖层上的「开始录制」按下的那一下：矩形已经选好，调用方直接开录，不再回面板点第二次。
 * @param {{ toPhysical?: ((point: {x: number, y: number}) => {x: number, y: number}) | null, bounds?: {x: number, y: number, w: number, h: number} | null }} [where]
 * @returns {Promise<{ok: true, region: {x: number, y: number, w: number, h: number}, rectDip: {x: number, y: number, w: number, h: number}, record?: true} | {ok: false, reason: 'cancel' | 'small' | 'outside' | 'busy'}>}
 */
export function pickScreenRegion({ toPhysical = null, bounds = null } = {}) {
  ensureHandlers();
  if (session) return Promise.resolve({ ok: false, reason: 'busy' });

  const displays = screen.getAllDisplays();
  if (!displays.length) return Promise.resolve({ ok: false, reason: 'cancel' });

  return new Promise((resolve) => {
    const windows = [];
    session = {
      windows,
      displays,
      from: null,
      to: null,
      movedAt: 0,
      finish: (value) => {
        if (value.kind === 'cancel') { resolve({ ok: false, reason: 'cancel' }); return; }
        const verdict = pickerRegion(value.rect, { toPhysical, bounds });
        resolve(verdict.ok
          ? { ok: true, region: verdict.region, rectDip: value.rect, ...(value.kind === 'record' ? { record: true } : {}) }
          : { ok: false, reason: verdict.reason });
      },
      timer: setTimeout(() => settle({ kind: 'cancel' }), PICK_TIMEOUT_MS),
    };
    session.timer.unref?.();

    for (const [index, display] of displays.entries()) {
      const one = new BrowserWindow({
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        enableLargerThanScreen: true,
        webPreferences: {
          preload: join(here, 'region-picker-preload.cjs'),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });
      /** @type {any} */ (one).__displayId = String(display.id);
      one.setAlwaysOnTop(true, 'screen-saver');
      one.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      one.setMenuBarVisibility(false);
      one.on('closed', () => {
        /* 窗口被别的方式关掉（任务管理器、全屏程序抢置顶）：剩下的窗口若都没了，就算取消，绝不留一个不结束的框选 */
        if (session && windows.every((each) => each.isDestroyed())) settle({ kind: 'cancel' });
      });
      void one.loadFile(join(here, 'region-picker.html'), {
        query: {
          d: String(index),
          x: String(display.bounds.x),
          y: String(display.bounds.y),
          w: String(display.bounds.width),
          h: String(display.bounds.height),
          scale: String(display.scaleFactor ?? 1),
          many: String(displays.length),
        },
      });
      one.once('ready-to-show', () => {
        if (one.isDestroyed()) return;
        one.showInactive();
        one.webContents.send('region-picker:state', { phase: 'idle', rect: null, origin: { x: display.bounds.x, y: display.bounds.y }, keys: {} });
      });
      windows.push(one);
    }

    /* Esc 在任何窗口都有焦点时都取消：点一下某块屏之后键盘才归它，这条兜住没点的情况 */
    try { globalShortcut.register('Escape', () => settle({ kind: 'cancel' })); } catch { /* 被占用即可，屏上仍有 Esc */ }

    const primary = displays.find((one) => one.id === screen.getPrimaryDisplay().id) ?? displays[0];
    const target = windows[displays.indexOf(primary)] ?? windows[0];
    target?.once('ready-to-show', () => { if (!target.isDestroyed()) target.focus(); });
  });
}
