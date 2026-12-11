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
import { elapsedLabel, screenRecordProblemOf, screenRecordWhyKey } from '../lib/screen-record.ts';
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
  assert.match(project, /<ScreenRecordButton bridge=\{studioHost\?\.screenRecording \?\? null\} onSave=\{saveScreenRecording\} onProblem=\{toast\.showError\} \/>/);
  /* 在顶栏里：`data-titlebar` 与它右端的留白之间，且在工作区页签之后 */
  const bar = project.indexOf('data-titlebar');
  const end = project.indexOf('--titlebar-right-x');
  const it = project.indexOf('<ScreenRecordButton');
  const tabs = project.indexOf('<WorkspacePageTabs');
  assert.ok(bar > 0 && end > bar, 'the top bar is there');
  assert.ok(it > tabs && it > bar && it < end, 'the button sits after the page tabs, inside the top bar');
});

test('three states: not recording, recording (a red dot, the time, Stop), unavailable with a reason', () => {
  /* 未录制：图标 + 文案，点一下开始 */
  assert.match(button, /const label = phase === 'stopping' \? t\('screenRecord\.saving'\) : t\('screenRecord\.start'\);/);
  assert.match(button, /<Video size=\{13\} \/>/);
  /* 录制中：红点、计时、明确的停止按钮 */
  assert.match(button, /data-screen-record-state="recording"/);
  assert.match(button, /animate-pulse rounded-full bg-\[var\(--err\)\]/);
  assert.match(button, /elapsedLabel\(seconds\)/);
  assert.match(button, /data-screen-record-stop=""/);
  assert.match(button, /\{t\('screenRecord\.stop'\)\}/);
  /* 不可用：禁用 + 原因，点击什么也不做 */
  assert.match(button, /data-screen-record-state="unavailable"/);
  assert.match(button, /aria-disabled="true"/);
  assert.match(button, /label=\{t\(screenRecordWhyKey\(why\)\)\}/);
  assert.match(button, /onClick=\{\(\) => \{\}\}/);
});

test('the button calls the bridge the app already has: start, stop, status', () => {
  assert.match(button, /await bridge\.start\(\)/);
  assert.match(button, /await bridge\.stop\(\)/);
  assert.match(button, /bridge\.status\(\)/);
  /* 桥接来自 preload 的 record.*，主进程的三个通道都在 */
  assert.match(bridge, /record: HostScreenRecording;/);
  assert.match(bridge, /screenRecording: native\.record,/);
  assert.match(main, /'desktop:record:start'/);
  assert.match(main, /'desktop:record:stop'/);
  assert.match(main, /'desktop:record:status'/);
});

test('the recorded file goes into the media by the import path, and a toast says where', () => {
  assert.match(project, /const saveScreenRecording = React\.useCallback\(async \(rawPath: string\): Promise<string> => \{/);
  assert.match(project, /await onBring\(\[rawPath\], 'assets', 'copy'\)/);
  assert.match(project, /await api\.files\(projectId\)\.then\(setRawListing, \(\) => \{\}\);/);
  assert.match(project, /toast\.show\(t\('screenRecord\.saved'\)\.replace\('\{path\}', landed\)\);/);
  /* 不放到时间线：这一段里没有 insert/edit */
  const body = project.slice(project.indexOf('const saveScreenRecording'), project.indexOf('const onRelink'));
  assert.doesNotMatch(body, /\binsert\b|\bedit\(/);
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
  const base = placeholders(Object.values(en.screenRecord).join(' '));
  assert.deepEqual(base, ['{error}', '{path}']);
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

test('the unavailable button draws disabled with its reason; the idle one draws the way to start', async () => {
  const { ScreenRecordButton } = await load('/src/components/ScreenRecordButton.tsx');
  const none = renderToStaticMarkup(React.createElement(ScreenRecordButton, {
    bridge: null, onSave: async () => '', onProblem: () => {},
  }));
  assert.match(none, /data-screen-record-state="unavailable"/);
  assert.match(none, /aria-disabled="true"/);
  const bridgeStub = {
    start: async () => ({ ok: true }),
    stop: async () => ({ ok: true }),
    status: async () => ({ available: true, reason: null, running: false, startedAt: null, last: null, error: null }),
  };
  const idle = renderToStaticMarkup(React.createElement(ScreenRecordButton, {
    bridge: bridgeStub, onSave: async () => '', onProblem: () => {},
  }));
  assert.match(idle, /data-screen-record-state="idle"/);
  assert.doesNotMatch(idle, /data-screen-record-state="unavailable"/);
  assert.doesNotMatch(idle, /aria-disabled="true"/);
});
