/**
 * 顶栏的录屏入口：按钮在顶栏里，三种状态都画得出来，点下去调的是主进程已经暴露的那三个桥接方法，
 * 五种语言的文案齐全且占位符一致，失败时给的是能照着做的提示而不是一句错误。
 *
 * 组件本身用了 `@/i18n` 这种别名，按仓库既有做法（sfx-library-wiring.test.ts）起 Vite 的 ssrLoadModule
 * 静态渲染；其余断言读源码，与仓库里 ClipCurveOverlay.test.ts / theme.test.ts 的做法一致。
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { centredRegion, elapsedLabel, halfScreenRegion, panelPlacement, parseRecordSettings, parseRegionInput, regionFromShot, scopeOf, screenRecordProblemOf, screenRecordWhyKey, RECORD_SETTINGS_DEFAULT } from '../lib/screen-record.ts';
import { en } from '../i18n/en.ts';
import { zhCN } from '../i18n/zh-CN.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { es } from '../i18n/es.ts';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const button = read('ScreenRecordButton.tsx');
const project = read('ProjectView.tsx');
const main = readFileSync(new URL('../../../../../../apps/desktop/src/main.mjs', import.meta.url), 'utf8');
const bridge = readFileSync(new URL('../../../../../../apps/desktop/shell/bridge.ts', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../../../../../../apps/desktop/src/preload.cjs', import.meta.url), 'utf8');

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));
let server: ViteDevServer | undefined;
async function load(path: string): Promise<Record<string, any>> {
  server ??= await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  return server.ssrLoadModule(path);
}
after(async () => { await server?.close(); });

/** 每种语言里 screenRecord 下的全部词条（英文那份是形状的准绳） */
const KEYS = Object.keys(en.screenRecord).sort();

test('the top bar carries the screen record button, beside the page tabs', () => {
  assert.match(project, /import \{ ScreenRecordButton \} from '\.\/ScreenRecordButton';/);
  assert.match(project, /<ScreenRecordButton bridge=\{studioHost\?\.screenRecording \?\? null\} onSave=\{saveScreenRecording\} onPlace=\{placeScreenRecording\} onProblem=\{toast\.showError\} \/>/);
  /* 在顶栏里：`data-titlebar` 与它右端的留白之间，且在工作区页签之后 */
  const bar = project.indexOf('data-titlebar');
  const end = project.indexOf('--titlebar-right-x');
  const it = project.indexOf('<ScreenRecordButton');
  /* V3.6 D1: the bar carries the two page tabs (Canvas, AI) again, so the button is measured against them */
  assert.ok(bar > 0 && end > bar, 'the top bar is there');
  assert.ok(it > bar && it < end, 'the button sits inside the top bar');
  const tabs = project.indexOf('<WorkspacePageTabs');
  assert.ok(tabs > bar && tabs < it, 'the two page tabs sit in the bar, before the screen record button');
});

test('three states: not recording, recording (a red dot, the time, Stop), unavailable with a reason', () => {
  /* 未录制：图标 + 文案，点一下开始 */
  assert.match(button, /const label = phase === 'stopping' \? t\('screenRecord\.saving'\) : t\('screenRecord\.start'\);/);
  assert.match(button, /<Video size=\{13\} \/>/);
  /* 录制中：红点、计时、明确的停止按钮 */
  assert.match(button, /data-screen-record-state="recording"/);
  assert.match(button, /animate-pulse bg-\[var\(--err\)\]/);
  assert.match(button, /elapsedLabel\(seconds\)/);
  assert.match(button, /data-screen-record-stop=""/);
  assert.match(button, /\{t\('screenRecord\.stop'\)\}/);
  /* 暂停：录制态里有一颗暂停/继续键，面由主进程回的那一句定（条上也一样）；暂停时红点转琥珀、计时停住 */
  assert.match(button, /data-screen-record-pause=""/);
  assert.match(button, /bridge\.pause\(\)/);
  assert.match(button, /bg-\[var\(--warn\)\]/);
  assert.match(button, /screenRecord\.paused/);
  assert.match(button, /screenRecord\.resume/);
  /* 不可用：写明原因，而且点得开——点一下弹出「为什么 + 怎么办」，不再是一颗没有任何反应的死按钮。
     但也不许写成 aria-disabled：那会让读屏（和自动化）认定「不可用、点不了」，正好封掉唯一的解释入口。 */
  assert.match(button, /data-screen-record-state="unavailable"/);
  assert.doesNotMatch(button, /data-screen-record-state="unavailable" aria-disabled/);
  assert.match(button, /label=\{t\(screenRecordWhyKey\(why\)\)\}/);
  assert.match(button, /onClick=\{\(\) => setWhyOpen\(\(was\) => !was\)\}/);
  assert.match(button, /data-screen-record-why=""/);
  assert.match(button, /data-screen-record-why-text=""/);
  assert.match(button, /t\('screenRecord\.whyWhatToDo'\)/);
  /* 页面读不到录屏状态时，说的是「应用没回答」，不是「这个构建没有录屏组件」（后者会白让人重装一遍） */
  assert.match(button, /setWhy\('no-answer'\)/);
});

test('the button calls the bridge the app already has: start, stop, status — with what the panel chose', () => {
  assert.match(button, /await bridge\.start\(\{/);
  assert.match(button, /captureSystemAudio: audioAvailable && systemAudio/);
  assert.match(button, /const recordRegion = quickRegion \?\? chosenRegion;/);
  assert.match(button, /\.\.\.\(recordRegion \? \{ region: recordRegion \} : \{\}\)/);
  assert.match(button, /await bridge\.stop\(\)/);
  assert.match(button, /bridge\.status\(\)/);
  /* 桥接来自 preload 的 record.*，主进程的通道都在 */
  assert.match(bridge, /record: HostScreenRecording;/);
  assert.match(bridge, /screenRecording: native\.record,/);
  assert.match(main, /'desktop:record:start'/);
  assert.match(main, /'desktop:record:stop'/);
  assert.match(main, /'desktop:record:status'/);
  assert.match(main, /'desktop:record:displays'/);
  assert.match(main, /'desktop:record:shot'/);
  assert.match(main, /'desktop:record:windows'/);
  assert.match(preload, /displays: \(\) => ipcRenderer\.invoke\('desktop:record:displays'\)/);
  assert.match(preload, /shot: \(displayId\) => ipcRenderer\.invoke\('desktop:record:shot'/);
  assert.match(preload, /windows: \(\) => ipcRenderer\.invoke\('desktop:record:windows'\)/);
});

test('the panel offers the whole screen, an area of one, or a window, and starts with what it chose', () => {
  assert.match(button, /data-screen-record-panel=""/);
  assert.match(button, /data-record-mode=\{id\}/);
  assert.match(button, /data-record-display=""/);
  assert.match(button, /data-record-pick=""/);
  assert.match(button, /data-record-window=""/);
  assert.match(button, /data-record-audio=""/);
  assert.match(button, /data-record-start=""/);
  /* 整屏：不传 region（worker 的 region 缺省就是整块桌面） */
  assert.match(button, /const chosenRegion = mode === 'screen' \? null : mode === 'area' \? region : windowRegion;/);
  /* 窗口：worker 只认区域，取窗口现在所在的区域，并在面板里写明不跟随 */
  assert.match(button, /one\.id === windowId\)\?\.region/);
  assert.match(button, /t\('screenRecord\.windowNote'\)/);
  /* 没选区域/窗口时开始按钮不可点，不会静默退回整屏 */
  assert.match(button, /const ready = mode === 'screen' \? !scope\?\.over : chosenRegion !== null;/);
  assert.match(button, /disabled=\{busy \|\| !ready\}/);
});

test('recording is a fixed area by default, said plainly, and system sound degrades instead of going silent', () => {
  /* the panel opens on 'area': the worker takes the area once, so a fixed area is the chosen default */
  assert.match(button, /const \[mode, setMode\] = React\.useState<Mode>\('area'\);/);
  /* the window is the same fixed area, and its note already says it does not follow */
  assert.match(button, /const chosenRegion = mode === 'screen' \? null : mode === 'area' \? region : windowRegion;/);
  assert.match(button, /t\('screenRecord\.windowNote'\)/);
  /* the main process asks for system sound only when the build can record it, and says so when it cannot */
  assert.match(main, /recordOptions\(opts, \{ bounds: recordScreenBounds\(\), systemAudio: recordSystemAudioCapability\(\) \}\)/);
  assert.match(main, /systemAudio: false, degraded: checked\.degraded/);
  /* the page hears it: the switch stops claiming a sound this build will not write */
  assert.match(button, /if \(answer\.systemAudio === false\) setAudioAvailable\(false\);/);
});

test('an area is drawn on a picture of the chosen screen and mapped to the recorder’s pixels', () => {
  assert.match(button, /const picture = await bridge\.shot\(displayId\);/);
  assert.match(button, /regionFromShot\(/);
  assert.match(button, /data-record-area-picker=""/);
  assert.match(button, /data-record-area-use=""/);
  assert.match(button, /t\('screenRecord\.areaSmall'\)/);
  /* 取不到截图就说明原因，不换一个区域录 */
  assert.match(button, /t\('screenRecord\.shotFailed'\)\.replace\('\{error\}', picture\.reason/);
});

test('system sound is a switch of its own, and off is a video with no audio track at all', () => {
  assert.match(button, /t\('screenRecord\.systemAudio'\)/);
  assert.match(button, /t\('screenRecord\.systemAudioHint'\)/);
  assert.match(button, /checked=\{audioAvailable && systemAudio\}/);
  /* 这个构建不带 recording-audio 能力时：开关禁用并写明原因，而不是静默录成无声 */
  assert.match(button, /disabled=\{!audioAvailable\}/);
  assert.match(button, /t\('screenRecord\.systemAudioUnavailable'\)/);
  /* 默认开：这个入口本来就是为录制系统播放的声音而加的（默认值在 lib/screen-record 的 RECORD_SETTINGS_DEFAULT） */
  assert.match(button, /const \[settings, setSettings\] = React\.useState<RecordSettings>\(\(\) => readRecordSettings\(\)\);/);
  assert.match(button, /const systemAudio = settings\.systemAudio;/);
  assert.match(button, /setAudioAvailable\(status\.systemAudio !== false\)/);
  /* 录前设置真交给录制程序：帧率、倒计时、麦克风、光标 */
  assert.match(button, /fps: settings\.fps/);
  assert.match(button, /countdown: settings\.countdown/);
  assert.match(button, /captureMicrophone: settings\.microphone/);
  assert.match(button, /includeCursor: settings\.cursor/);
  /* 降噪与水印：Worker 不认这两个，交给主进程录完之后用包里的 ffmpeg 跑一遍 */
  assert.match(button, /denoise: settings\.denoise/);
  assert.match(button, /watermark: settings\.watermark/);
  assert.match(button, /data-record-denoise=""/);
  assert.match(button, /data-record-watermark=""/);
  /* 默认关：录屏是"录到什么就是什么"，这两样要人自己点头；只有布尔 true 才算开 */
  assert.equal(RECORD_SETTINGS_DEFAULT.denoise, false);
  assert.equal(RECORD_SETTINGS_DEFAULT.watermark, false);
  assert.deepEqual(parseRecordSettings({ denoise: true }), { ...RECORD_SETTINGS_DEFAULT, denoise: true });
  assert.deepEqual(parseRecordSettings({ watermark: 'yes' }).watermark, false);
  /* 设置项存在 localStorage 里，再读回来还是同一个开关 */
  assert.deepEqual(parseRecordSettings({ ...RECORD_SETTINGS_DEFAULT, watermark: true }), { ...RECORD_SETTINGS_DEFAULT, watermark: true });
});

test('the recorder option words are in all five languages, with the same placeholders', () => {
  for (const [language, table] of [['en', en], ['zh-CN', zhCN], ['ja', ja], ['ko', ko], ['es', es]] as const) {
    const words = table.screenRecord;
    for (const key of ['options', 'modeScreen', 'modeArea', 'modeWindow', 'display', 'pickArea', 'pickAgain', 'areaNone',
      'areaChosen', 'windowNone', 'windowNote', 'windowUnavailable', 'windowEmpty', 'systemAudio', 'systemAudioHint',
      'systemAudioUnavailable', 'startNow', 'areaPickTitle', 'areaUse', 'areaSmall', 'cancel', 'shotFailed',
      'pickArea', 'pickAgain', 'pickDesktop', 'pickDesktopAgain', 'pickDesktopHint', 'pickBusy',
      'settings', 'fps', 'countdown', 'countdownNone', 'microphone', 'cursor', 'qualityNote',
      'scopeTitle', 'captureScopeAll', 'captureScopeOne', 'scopeUnknown', 'scopeOver', 'scopeHint'] as const) {
      assert.ok((words as Record<string, string>)[key]?.trim(), `${language}.screenRecord.${key} is written`);
    }
  }
});

test('“屏幕”模式录的是所有屏的并集，面板先说清多大、几块，超上限不许开录', () => {
  /* 本机实测：两块 2560×1440 并排，Worker 不给 region 时出的就是 5120×1440 */
  assert.deepEqual(scopeOf([{ x: 0, y: 0, width: 2560, height: 1440 }, { x: 2560, y: 0, width: 2560, height: 1440 }]),
    { count: 2, w: 5120, h: 1440, over: false });
  /* 高度不同、副屏在上方：并集按最外沿算，黑边由播放器那一侧显出来 */
  assert.deepEqual(scopeOf([{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 1920, y: -200, width: 2560, height: 1440 }]),
    { count: 2, w: 4480, h: 1440, over: false });
  /* 三块 4K 并排超过录制上限：说出来，不让开录 */
  assert.equal(scopeOf([
    { x: 0, y: 0, width: 3840, height: 2160 },
    { x: 3840, y: 0, width: 3840, height: 2160 },
    { x: 7680, y: 0, width: 3840, height: 2160 },
  ])?.over, true);
  assert.equal(scopeOf([]), null);
  assert.equal(scopeOf(null), null);
  /* 面板里这块说明是它唯一的 UI，preload 拿不到屏幕时退化成"整块桌面"的说法 */
  assert.match(button, /data-record-scope=""/);
  assert.match(button, /t\('screenRecord\.captureScopeAll'\)/);
  assert.match(button, /t\('screenRecord\.scopeOver'\)/);
  assert.match(button, /const ready = mode === 'screen' \? !scope\?\.over : chosenRegion !== null;/);
});

test('a drag on a screen’s picture becomes the area in the recorder’s pixels', () => {
  const shot = { left: 1920, top: 0, width: 2560, height: 1440 };
  /* the picture is shown at half size: every shown pixel is two of the screen's */
  assert.deepEqual(regionFromShot(shot, { x: 256, y: 144, w: 512, h: 288 }, { width: 1280, height: 720 }), { x: 2432, y: 288, w: 1024, h: 576 });
  /* dragged upwards and to the left: the same rectangle */
  assert.deepEqual(regionFromShot(shot, { x: 768, y: 432, w: -512, h: -288 }, { width: 1280, height: 720 }), { x: 2432, y: 288, w: 1024, h: 576 });
  /* past the screen's right edge: cut to the screen */
  assert.deepEqual(regionFromShot(shot, { x: 2500, y: 0, w: 200, h: 100 }, { width: 2560, height: 1440 }), { x: 4420, y: 0, w: 60, h: 100 });
  /* too small to be a recording, or no picture measured yet */
  assert.equal(regionFromShot(shot, { x: 0, y: 0, w: 4, h: 4 }, { width: 2560, height: 1440 }), null);
  assert.equal(regionFromShot(shot, { x: 0, y: 0, w: 100, h: 100 }, { width: 0, height: 0 }), null);
});

test('the recorded file, and the page made from its spotlight, go into the media by the import path', () => {
  assert.match(project, /const saveScreenRecording = React\.useCallback\(async \(rawPath: string, screencast\?: unknown, overlayPath\?: string \| null\): Promise<string> => \{/);
  /* 有覆盖页时两个文件一起 bring，没有就只 bring 录屏本身 */
  assert.match(project, /const wanted = overlayPath \? \[rawPath, overlayPath\] : \[rawPath\];/);
  assert.match(project, /await onBring\(wanted, 'assets', 'copy'\)/);
  assert.match(project, /rememberOverlay\(file, overlay\)/);
  assert.match(project, /await api\.files\(projectId\)\.then\(setRawListing, \(\) => \{\}\);/);
  assert.match(project, /toast\.show\(t\('screenRecord\.saved'\)\.replace\('\{path\}', file\)\);/);
  /* 不放到时间线：保存这一段里没有 insert/edit（落条是下一步，另一段代码的事） */
  const body = project.slice(project.indexOf('const saveScreenRecording'), project.indexOf('const placeScreenRecording'));
  assert.ok(body.length > 200, 'the saving step is there');
  assert.doesNotMatch(body, /\binsert\b|\bedit\(/);
  /* 录完的那一步：同一批操作里落条 + 镜头跟随 + 覆盖页（一次撤销全退），实现与时间轴菜单共用 */
  const placing = project.slice(project.indexOf('const placeScreenRecording'), project.indexOf('const onRelink'));
  assert.match(placing, /recordedPlaceOps\(\{/);
  assert.match(placing, /return edit\(ops as never, 'history\.stepDrop'\);/);
});

test('a refused screen is a step to take, not just an error', () => {
  assert.equal(screenRecordProblemOf('NotAllowedError: permission denied'), 'denied');
  assert.equal(screenRecordProblemOf('capture device unavailable'), 'denied');
  assert.equal(screenRecordProblemOf('the disk is full'), 'failed');
  assert.equal(screenRecordProblemOf(null), 'failed');
  assert.equal(screenRecordWhyKey('denied'), 'screenRecord.denied');
  assert.equal(screenRecordWhyKey('missing'), 'screenRecord.whyMissing');
  assert.match(button, /onProblem\(t\('screenRecord\.denied'\)\)/);
  assert.match(button, /t\('screenRecord\.failed'\)\.replace\('\{error\}',/);
});

test('the counter and the reasons are what the button shows', () => {
  assert.equal(elapsedLabel(0), '0:00');
  assert.equal(elapsedLabel(9), '0:09');
  assert.equal(elapsedLabel(65), '1:05');
  assert.equal(elapsedLabel(-3), '0:00');
  assert.equal(screenRecordWhyKey('no-host'), 'screenRecord.whyNoHost');
  assert.equal(screenRecordWhyKey('platform'), 'screenRecord.whyPlatform');
});

test('all five languages have every screenRecord word, with the same placeholders', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{[a-zA-Z]+\}/g)].map((m) => m[0]).sort();
  const base = [...new Set(placeholders(Object.values(en.screenRecord).join(' ')))];
  /* {path}/{error} 是原来就有的；{count}/{size} 是"这次录几块屏、多大"那句 */
  assert.deepEqual(base, ['{count}', '{error}', '{path}', '{size}']);
  for (const [language, table] of [['en', en], ['zh-CN', zhCN], ['ja', ja], ['ko', ko], ['es', es]] as const) {
    const words = table.screenRecord;
    assert.ok(words, `${language} has the group`);
    assert.deepEqual(Object.keys(words).sort(), KEYS, `${language} has every word`);
    for (const key of KEYS) {
      const value = (words as Record<string, string>)[key];
      assert.ok(value.trim().length > 0, `${language}.${key} is written`);
      assert.deepEqual(placeholders(value), placeholders((en.screenRecord as Record<string, string>)[key]), `${language}.${key} keeps its placeholders`);
    }
  }
  /* 权限提示说清了去哪里开：不是一句“失败了” */
  assert.match(en.screenRecord.denied, /Screen Recording/);
  assert.match(zhCN.screenRecord.denied, /屏幕录制/);
});

test('narrow title bars keep the record button an icon only, so the export badge keeps its room', () => {
  /* 未录制时那颗按钮的类名与改动前一致：<1100px 只有图标，不把导出徽标挤走 */
  const idle = button.slice(button.indexOf('const busy = phase'), button.indexOf('{open && typeof document'));
  assert.ok(idle.length > 200, 'the idle button is there');
  assert.match(idle, /h-\[26px\] w-\[26px\] shrink-0/);
  assert.match(idle, /min-\[1100px\]:w-auto min-\[1100px\]:justify-start min-\[1100px\]:gap-1\.5 min-\[1100px\]:px-2/);
  assert.match(idle, /hidden min-\[1100px\]:inline/);
  /* 面板是浮层，不占顶栏的宽度 */
  assert.match(button, /fixed z-\[10200\] w-\[320px\] max-w-\[calc\(100vw-16px\)\]/);
});

test('the unavailable button draws muted with its reason but stays clickable; the idle one draws the way to start', async () => {
  const { ScreenRecordButton } = await load('/src/components/ScreenRecordButton.tsx');
  const none = renderToStaticMarkup(React.createElement(ScreenRecordButton, {
    bridge: null, onSave: async () => '', onProblem: () => {},
  }));
  assert.match(none, /data-screen-record-state="unavailable"/);
  /* 点得开才写得出解释：这里断言「可点」，而不是「禁用」 */
  assert.match(none, /aria-expanded="false"/);
  assert.doesNotMatch(none, /aria-disabled/);
  const bridgeStub = {
    start: async () => ({ ok: true }),
    stop: async () => ({ ok: true }),
    status: async () => ({ available: true, reason: null, systemAudio: true, running: false, startedAt: null, last: null, error: null }),
  };
  const idle = renderToStaticMarkup(React.createElement(ScreenRecordButton, {
    bridge: bridgeStub, onSave: async () => '', onProblem: () => {},
  }));
  assert.match(idle, /data-screen-record-state="idle"/);
  assert.doesNotMatch(idle, /data-screen-record-state="unavailable"/);
  assert.doesNotMatch(idle, /aria-disabled="true"/);
});

/* ── 录制多大、录哪一块：拖框要有一张屏幕画面才用得了，所以另有一条不依赖截图的路 —— 直接填 x / y / 宽 / 高
   （物理像素），以及几个常用大小。截图失败时这条路仍然能指定录制多大的区域，面板同时说明为什么降级。 ── */

test('an area typed in by hand is checked before it is sent: numbers, the smallest side, the largest, and the screen', () => {
  const screen = { left: 0, top: 0, width: 3840, height: 2160 };
  /* 正是用户要说的那句话：在 (100, 50) 录 1920 × 1080 */
  assert.deepEqual(parseRegionInput({ x: '100', y: '50', w: '1920', h: '1080' }, screen),
    { ok: true, region: { x: 100, y: 50, w: 1920, h: 1080 } });
  /* 空着不算 0：让人填，而不是在 (0, 0) 录一块看不见的东西 */
  for (const boxes of [{ x: '0', y: '0', w: '', h: '1080' }, { x: '0', y: '0', w: '1920', h: '' }, { x: 'a', y: '0', w: '1920', h: '1080' }]) {
    assert.deepEqual(parseRegionInput(boxes, screen), { ok: false, code: 'number' });
  }
  /* 太小的区域在 worker 那里只是一片糊：至少 16 像素一边 */
  assert.deepEqual(parseRegionInput({ x: '0', y: '0', w: '15', h: '1080' }, screen), { ok: false, code: 'small' });
  assert.deepEqual(parseRegionInput({ x: '0', y: '0', w: '1920', h: '8' }, screen), { ok: false, code: 'small' });
  /* 比 8K 还大：主进程也会拒（apps/desktop/src/record-options.mjs 的 REGION_MAX） */
  assert.deepEqual(parseRegionInput({ x: '0', y: '0', w: '9000', h: '1080' }, screen), { ok: false, code: 'large' });
  /* 出屏：右下角超出去，或起点就在屏幕外 */
  assert.deepEqual(parseRegionInput({ x: '2000', y: '0', w: '1920', h: '1080' }, screen), { ok: false, code: 'outside' });
  assert.deepEqual(parseRegionInput({ x: '3840', y: '0', w: '1920', h: '1080' }, screen), { ok: false, code: 'outside' });
  /* 读不到屏幕尺寸时只验大小；负坐标是合法的（摆在左边的第二块屏） */
  assert.deepEqual(parseRegionInput({ x: '-1920', y: '0', w: '1920', h: '1080' }, null),
    { ok: true, region: { x: -1920, y: 0, w: 1920, h: 1080 } });
  assert.deepEqual(parseRegionInput({ x: '0', y: '0', w: '4', h: '1080' }, null), { ok: false, code: 'small' });
});

test('the sizes people ask for by name go in the middle of the chosen screen, kept inside it', () => {
  const main = { left: 0, top: 0, width: 3840, height: 2160 };
  assert.deepEqual(centredRegion({ w: 1920, h: 1080 }, main), { x: 960, y: 540, w: 1920, h: 1080 });
  /* a second screen beside the first one: the area belongs on it, not at 0, 0 */
  const side = { left: 1920, top: 0, width: 2560, height: 1440 };
  assert.deepEqual(centredRegion({ w: 1920, h: 1080 }, side), { x: 2240, y: 180, w: 1920, h: 1080 });
  /* larger than the screen: the whole screen, never an area that starts off it */
  assert.deepEqual(centredRegion({ w: 2560, h: 1440 }, { left: 0, top: 0, width: 1920, height: 1080 }),
    { x: 0, y: 0, w: 1920, h: 1080 });
  /* half of the screen: half its width and half its height, in the middle */
  assert.deepEqual(halfScreenRegion({ left: 0, top: 0, width: 2560, height: 1440 }), { x: 640, y: 360, w: 1280, h: 720 });
  /* nothing known about the screen: half of it cannot be worked out, and a size too small is never a preset */
  assert.equal(halfScreenRegion(null), null);
  assert.equal(centredRegion({ w: 8, h: 8 }, null), null);
});

test('the panel says how large to record beside the drag, and keeps saying it when a picture cannot be taken', () => {
  /* 四个输入框 + 应用 + 预设：这条路的每一步都在面板里 */
  assert.match(button, /data-record-size=\{field\}/);
  assert.match(button, /data-record-size-apply=""/);
  assert.match(button, /data-record-preset=\{`\$\{size\.w\}x\$\{size\.h\}`\}/);
  assert.match(button, /data-record-preset="half"/);
  assert.match(button, /const parsed = parseRegionInput\(boxes, screenRect\);/);
  assert.match(button, /const picked = size === 'half' \? halfScreenRegion\(screenRect\) : centredRegion\(size, screenRect\);/);
  assert.match(button, /t\('screenRecord\.sizeTitle'\)/);
  /* 截图失败：说清为什么框选用不了，并且明说下面这条路仍然能录指定的区域 */
  assert.match(button, /setDragNote\(t\('screenRecord\.dragUnavailable'\)\.replace\('\{error\}', picture\.reason/);
  assert.match(button, /data-record-drag-note=""/);
  /* 读不到显示器列表也一样：不是空下拉就完事 */
  assert.match(button, /if \(!list\.length\) setDragNote\(t\('screenRecord\.displayUnread'\)\);/);
  /* 填好的区域仍然走同一个 ready / region 入口（不为这条路另开一条录制通道） */
  assert.match(button, /const chosenRegion = mode === 'screen' \? null : mode === 'area' \? region : windowRegion;/);
  assert.match(button, /const ready = mode === 'screen' \? !scope\?\.over : chosenRegion !== null;/);
  /* 显示器要报出自己在桌面上的起点，手填的区域才放得对（主进程：recordDisplays 里的 recordPhysical） */
  assert.match(main, /x: Math\.round\(origin\.x\),/);
  assert.match(main, /y: Math\.round\(origin\.y\),/);
});

/* ── 面板必须真的出现在窗口里：按钮在顶栏右上角，但短窗口/页面缩放/顶栏被推下去都会让 box.bottom 变低，
   一旦按「按钮下面 6px」硬放，面板就整个落到可视区外——用户只看到一颗按钮，点了像没反应。 ── */

test('the panel is placed whole inside the window: under the button, or above it, never off the bottom edge', () => {
  const viewport = { width: 1600, height: 900 };
  const panel = { width: 320, height: 520 };
  /* 顶栏右上角（正常情况）：贴着按钮下面，右边缘对齐 */
  const top = panelPlacement({ left: 1500, top: 3, right: 1536, bottom: 29 }, viewport, panel);
  assert.deepEqual([top.left, top.top], [1536 - 320, 35]);
  assert.ok(top.top + panel.height <= viewport.height, '整块在窗口里');
  /* 按钮在下半屏（顶栏被推下去，或窗口很矮）：翻到按钮上面，而不是掉到窗口外 */
  const low = panelPlacement({ left: 1500, top: 640, right: 1536, bottom: 666 }, viewport, panel);
  assert.equal(low.top, 640 - 6 - panel.height);
  assert.ok(low.top >= 8 && low.top + panel.height <= viewport.height);
  /* 上下都放不下（300 高的窗口 + 500 高的面板）：贴着上边，高度被夹到窗口里，自己滚动 */
  const short = panelPlacement({ left: 380, top: 250, right: 416, bottom: 276 }, { width: 400, height: 300 }, { width: 320, height: 500 });
  assert.equal(short.top, 8);
  assert.ok(short.maxHeight <= 300 - 16, '高度不超过窗口');
  assert.ok(short.top + short.maxHeight <= 300, '连滚动区也在窗口里');
  /* 窗口只有 300 宽：面板被收到窗口里（320 放不下），左右都不出界 */
  const narrow = panelPlacement({ left: 280, top: 3, right: 300, bottom: 29 }, { width: 300, height: 400 }, { width: 320, height: 200 });
  assert.equal(narrow.width, 300 - 16);
  assert.ok(narrow.left >= 8 && narrow.left + narrow.width <= 300 - 8);
  /* 400 宽时 320 的面板放得下：宽度就是面板自己的 */
  assert.equal(short.width, 320);
  /* 按钮贴着窗口右边缘也一样 */
  const edge = panelPlacement({ left: 398, top: 3, right: 400, bottom: 29 }, { width: 400, height: 300 }, { width: 320, height: 200 });
  assert.ok(edge.left >= 8 && edge.left + edge.width <= 400 - 8);
});

test('wherever the button is, the panel it gets grows only into the room under it', () => {
  /* maxHeight 用的是「窗口高度减两倍边距」，那是一个固定的数；面板一旦被放在按钮下面（top 已经是 35、100……），
     这个数就会让它长到窗口外面去——实测 420×380 的窗口里面板 bottom 落到 391，超出 11px，最后几行点不到。
     所以这里扫一遍按钮位置 × 窗口尺寸，断言「top + maxHeight」永远不出下边缘。 */
  const viewports = [{ width: 1600, height: 900 }, { width: 900, height: 620 }, { width: 420, height: 380 }, { width: 400, height: 300 }];
  const panels = [{ width: 320, height: 520 }, { width: 320, height: 420 }, { width: 320, height: 200 }, { width: 320, height: 700 }];
  for (const viewport of viewports) {
    for (const panel of panels) {
      for (let top = 0; top <= viewport.height - 26; top += 7) {
        const anchor = { left: viewport.width - 36, top, right: viewport.width - 4, bottom: top + 26 };
        const at = panelPlacement(anchor, viewport, panel);
        const where = `window ${viewport.width}x${viewport.height}, panel ${panel.height}, button top ${top}`;
        assert.ok(at.top >= 8, `面板不贴上边：${where}`);
        assert.ok(at.top + at.maxHeight <= viewport.height - 8 + 0.001, `面板连滚动区都不出下边：${where}（${at.top}+${at.maxHeight}）`);
        assert.ok(at.left >= 8 && at.left + at.width <= viewport.width - 8, `左右不出界：${where}`);
        assert.ok(at.width >= 160, `再窄的窗口里也留得下能读的宽度：${where}`);
      }
    }
  }
  /* 小窗口里按钮在顶栏（最常见的那种）：面板正好铺到窗口底边，不多不少 */
  const small = panelPlacement({ left: 384, top: 3, right: 416, bottom: 29 }, { width: 420, height: 380 }, { width: 320, height: 320 });
  assert.equal(small.top, 35);
  assert.equal(small.maxHeight, 380 - 8 - 35);
  assert.equal(small.top + small.maxHeight, 380 - 8);
});

test('the panel is drawn from the measured box, and is never skipped for want of a position', () => {
  /* 面板有自己的 ref：量出真实高度再定位（模式、提示行都会改变它），窗口尺寸变了跟着重算 */
  assert.match(button, /ref=\{panelRef\}/);
  assert.match(button, /React\.useLayoutEffect\(\(\) => \{/);
  assert.match(button, /panelSize\.current = \{/);
  assert.match(button, /window\.addEventListener\('resize', settle\)/);
  assert.match(button, /const next = panelPlacement\(/);
  assert.match(button, /style=\{\{ left: shown\.left, top: shown\.top, maxHeight: shown\.maxHeight \}\}/);
  /* 没有量到之前也要画出来（算一个「按钮在右上角」的位置），不能因为 at 还是 null 就什么都不画 */
  assert.match(button, /\{open && typeof document !== 'undefined' \? createPortal\(/);
  assert.match(button, /const shown: PanelPlacement = at \?\? \(typeof window === 'undefined'/);
});

test('桌面按 F9 起停的那一段：面板订阅主进程的状态，停下时走同一条保存路径', () => {
  /* 主进程开录/结束都广播，页面订阅它；不然 F9 录完的文件躺在临时夹里，面板还是一副空闲样子 */
  assert.match(button, /bridge\.onState\?\.\(settle\)/);
  assert.match(button, /void bridge\.status\(\)\.then\(\(one\) => settle\(/);
  /* 自己点停止与广播的"停了"可能同时到：一次录制只收尾一次，素材不会进两遍 */
  assert.match(button, /finishing\.current = true;/);
  assert.match(button, /if \(!bridge \|\| finishing\.current\) return;/);
  /* 收尾只有一份：stop 调 finish，settle 也调 finish，不再各自复制那套「等文件→进夹」 */
  assert.match(button, /await bridge\.stop\(\);\s*\n\s*await finish\(\);/);
  assert.equal((button.match(/for \(let look = 0; look < DONE_LOOKS/g) ?? []).length, 1);
  /* 面板上写着这颗键，五种语言都有 */
  assert.match(button, /data-record-hotkey/);
  for (const words of [zhCN, en, ja, ko, es]) {
    assert.ok((words as Record<string, any>).screenRecord.hotkeyHint);
  }
});

test('摄像头画中画：面板里选设备，没有设备时如实写，开录时把设备名交出去', () => {
  assert.match(button, /data-record-camera=""/);
  assert.match(button, /bridge\?\.cameras/);
  assert.match(button, /\.\.\.\(settings\.camera \? \{ camera: settings\.camera \} : \{\}\)/);
  /* 没有设备时那一项写着"没有检测到摄像头"，且选不动 */
  assert.match(button, /disabled=\{!cameras\?\.length\}/);
  for (const words of [zhCN, en, ja, ko, es]) {
    const record = (words as Record<string, any>).screenRecord;
    assert.ok(record.camera && record.cameraOff && record.cameraNone);
  }
  /* 设置里记住这一台；坏值回空串（空串 = 不录摄像头，正是默认） */
  assert.equal(parseRecordSettings({ camera: 'HD WebCam (1)' }).camera, 'HD WebCam (1)');
  assert.equal(parseRecordSettings({ camera: 42 }).camera, '');
  assert.equal(RECORD_SETTINGS_DEFAULT.camera, '');
});
