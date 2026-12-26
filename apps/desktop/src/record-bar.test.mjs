import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { BAR_INSET, BAR_SIZE, barPlace, barTitle, barView, elapsedLabel, placeIn } from './record-bar-state.mjs';

const here = (name) => new URL(`./${name}`, import.meta.url);

test('the timer reads mm:ss, and h:mm:ss past the hour', () => {
  assert.equal(elapsedLabel(0), '00:00');
  assert.equal(elapsedLabel(999), '00:00');
  assert.equal(elapsedLabel(1000), '00:01');
  assert.equal(elapsedLabel(65_000), '01:05');
  assert.equal(elapsedLabel(3_600_000), '1:00:00');
  assert.equal(elapsedLabel(3_661_000), '1:01:01');
  /* 时钟回拨或坏值不能说录了负数秒 */
  assert.equal(elapsedLabel(-5000), '00:00');
  assert.equal(elapsedLabel(Number.NaN), '00:00');
});

test('the bar sits in the corner of its work area, and a remembered place inside it is kept', () => {
  const work = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(placeIn(work, BAR_SIZE), { x: 1920 - BAR_SIZE.width - BAR_INSET, y: BAR_INSET });
  assert.deepEqual(placeIn(work, BAR_SIZE, { x: 200, y: 300 }), { x: 200, y: 300 });
  /* 记下的位置只在工作区里才算数：跑到任务栏里、出屏、压着边都回到角落 */
  assert.deepEqual(placeIn(work, BAR_SIZE, { x: 900, y: 1100 }), { x: 1920 - BAR_SIZE.width - BAR_INSET, y: BAR_INSET });
  assert.deepEqual(placeIn(work, BAR_SIZE, { x: -40, y: 10 }), { x: 1920 - BAR_SIZE.width - BAR_INSET, y: BAR_INSET });
  /* 副屏在左边：工作区原点是负的，角落也跟着负 */
  const left = { x: -1280, y: 0, width: 1280, height: 1024 };
  assert.deepEqual(placeIn(left, BAR_SIZE), { x: -1280 + 1280 - BAR_SIZE.width - BAR_INSET, y: BAR_INSET });
});

test('which screen the bar lands on: the remembered one, else the one being recorded', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const secondary = { x: 1920, y: 0, width: 1920, height: 1040 };
  const workAreas = [primary, secondary];
  /* 上次拖到副屏：还留在副屏（不是每次都跳回主屏） */
  assert.deepEqual(
    barPlace({ workAreas, primary, saved: { x: 2200, y: 120 } }),
    { x: 2200, y: 120 },
  );
  /* 副屏拔了：记忆里的位置已经不落在任何工作区，回主屏角落 */
  assert.deepEqual(
    barPlace({ workAreas: [primary], primary, saved: { x: 2200, y: 120 } }),
    placeIn(primary, BAR_SIZE),
  );
  /* 第一次录、框在副屏（物理像素，缩放 1）：条放副屏的角落，不压录制区所在的窗口按钮 */
  assert.deepEqual(
    barPlace({ workAreas, primary, region: { x: 2000, y: 300, w: 640, h: 480 }, scaleOf: () => 1 }),
    placeIn(secondary, BAR_SIZE),
  );
  /* 缩放 1.5 的副屏：录制框是物理像素，选屏要按 DIP 比，不能拿物理像素直接比 DIP 工作区 */
  const scaled = { x: 1920, y: 0, width: 1280, height: 720 };
  assert.deepEqual(
    barPlace({ workAreas: [primary, scaled], primary, region: { x: 3000, y: 200, w: 600, h: 400 }, scaleOf: (i) => (i === 1 ? 1.5 : 1) }),
    placeIn(scaled, BAR_SIZE),
  );
});

test('the bar says counting down, then how long it has recorded, and whether the spotlight is on', () => {
  const startedAt = 1_000_000;
  const countdown = barView({ nowMs: startedAt + 1200, startedAt, recordingAt: null, countdownMs: 3 });
  assert.equal(countdown.phase, 'waiting');
  assert.equal(countdown.countdownLeft, 2);
  assert.equal(countdown.elapsed, '00:00');
  assert.equal(countdown.spotlight, false);
  assert.equal(countdown.canStop, true);
  assert.equal(barTitle(countdown), '2 秒后开始');

  /* 计时跟 Worker 的 epochWallMs（不是本进程点开始的那一下：它们差着倒计时） */
  const recordingAt = startedAt + 3000;
  const running = barView({ nowMs: recordingAt + 12_400, startedAt, recordingAt, countdownMs: 3 });
  assert.equal(running.phase, 'recording');
  assert.equal(running.elapsed, '00:12');
  assert.equal(running.countdownLeft, null);
  assert.equal(barTitle(running), '录制中');

  /* 双 Ctrl：一下不算，两下开，四下关；开录之前的按一下不算 */
  const press = (ms) => recordingAt + ms;
  assert.equal(barView({ nowMs: press(5000), startedAt, recordingAt, presses: [press(1000)] }).spotlight, false);
  assert.equal(barView({ nowMs: press(5000), startedAt, recordingAt, presses: [press(1000), press(1150)] }).spotlight, true);
  assert.equal(barView({ nowMs: press(9000), startedAt, recordingAt, presses: [press(1000), press(1150), press(4000), press(4200)] }).spotlight, false);
  assert.equal(barView({ nowMs: press(5000), startedAt, recordingAt, presses: [startedAt - 900, startedAt - 750] }).spotlight, false);

  /* 点了停止：转「保存中」，停止键不可再按（落盘要一两秒，不能让人以为没点上） */
  const stopping = barView({ nowMs: press(20_000), startedAt, recordingAt, stopping: true });
  assert.equal(stopping.phase, 'stopping');
  assert.equal(stopping.canStop, false);
  assert.equal(stopping.canPause, false);
  assert.equal(barTitle(stopping), '保存中…');

  /* 暂停：计时冻在按下那一刻（画面也停了，数字再走会让人以为还在录），按钮变成「可继续」 */
  const pausedAt = recordingAt + 8000;
  const held = barView({ nowMs: pausedAt + 45_000, startedAt, recordingAt, paused: true, pausedAt });
  assert.equal(held.phase, 'paused');
  assert.equal(held.elapsed, '00:08');
  assert.equal(held.spotlight, false);
  assert.equal(held.canPause, true);
  assert.equal(barTitle(held), '已暂停');
  /* 没开录就按暂停不算数（还在倒计时里，没有可停的东西） */
  assert.equal(barView({ nowMs: startedAt, startedAt, recordingAt: null, paused: true, pausedAt: startedAt }).phase, 'waiting');
});

test('the bar is its own always-on-top window, wired to the recorder and closable', () => {
  for (const file of ['record-bar.mjs', 'record-bar.html', 'record-bar-preload.cjs', 'record-bar-state.mjs']) {
    assert.ok(existsSync(here(file)), `${file} ships with the app`);
  }
  const window = readFileSync(here('record-bar.mjs'), 'utf8');
  /* 与框选覆盖层同一套窗口参数：无边框、置顶到屏幕保护层、不进任务栏、不抢焦点 */
  assert.match(window, /frame: false/);
  assert.match(window, /setAlwaysOnTop\(true, 'screen-saver'\)/);
  assert.match(window, /skipTaskbar: true/);
  assert.match(window, /showInactive\(\)/);
  assert.match(window, /contextIsolation: true/);
  /* 拖过就记位置（Windows 是 move、macOS 是 moved）；关窗把计时器停掉，不留一个还在推状态的定时器 */
  assert.match(window, /one\.on\('move', remember\)/);
  assert.match(window, /one\.on\('moved', remember\)/);
  assert.match(window, /clearInterval\(timer\)/);
  /* 真机自检抓到过：一次点击曾经把停止交了两遍（if 里调一次、语句体里又调一次） */
  assert.ok(!/typeof stopListener === 'function' && stopListener\(event\.sender\)\) stopListener/.test(window),
    'the stop is handed over once, not twice');
  assert.match(window, /if \(typeof stopListener === 'function'\) stopListener\(event\.sender\);/);
  assert.match(window, /join\(here, 'record-bar\.html'\)/);
  assert.match(window, /join\(here, 'record-bar-preload\.cjs'\)/);

  const page = readFileSync(here('record-bar.html'), 'utf8');
  /* 整条可拖：拖动区在条上，按停止键时不拖窗 */
  assert.match(page, /-webkit-app-region: drag/);
  assert.match(page, /-webkit-app-region: no-drag/);
  assert.match(page, /recordBar\.stop\(\)/);
  assert.match(page, /recordBar\.onState\(paint\)/);
  /* 暂停键：worker 的 stdin 收 pause/resume，条上就有这一颗；翻面由主进程定，条不自己记账 */
  assert.match(page, /id="pause"/);
  assert.match(page, /recordBar\.pause\(\)/);
  assert.match(page, /body\[data-phase="paused"\]/);

  const preload = readFileSync(here('record-bar-preload.cjs'), 'utf8');
  assert.match(preload, /contextBridge\.exposeInMainWorld\('recordBar'/);
  assert.match(preload, /'record-bar:stop'/);
  assert.match(preload, /'record-bar:pause'/);
  assert.match(preload, /'record-bar:state'/);
});

test('recording opens the bar, closes it when the worker is done, and both stops share one ending', () => {
  const main = readFileSync(here('main.mjs'), 'utf8');
  assert.match(main, /import \{ openRecordBar \} from '\.\/record-bar\.mjs'/);
  assert.match(main, /import \{ barTitle, barView \} from '\.\/record-bar-state\.mjs'/);
  /* 开录时拉起，起的是这次录制的那块屏；收尾一律关掉（成功、失败、页面点了停止都一样） */
  assert.match(main, /const bar = openRecordBar\(\{/);
  assert.match(main, /region: job\.region \?\? null/);
  assert.match(main, /bar\.close\(\)/);
  /* 计时基准来自 Worker 的 recording 事件，不是本进程的 startedAt */
  assert.match(main, /event\.type === 'recording' && Number\(event\.epochWallMs\) > 0/);
  /* 页面的停止与条的停止同一个收场：条要显示「保存中…」，人像（有的话）一起停 */
  assert.match(main, /recordState\.stop = \(\) => \{ stopping = true; bar\.sync\(\); stopCamera\(\); recordWorker\?\.stop\(\); \}/);
  assert.match(main, /if \(typeof recordState\.stop === 'function'\) recordState\.stop\(\);/);
});
