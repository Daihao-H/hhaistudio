/**
 * 全局快捷键（F9）在主进程、preload、页面三处的接线：读源码核对，不真起 Electron，也不真按 F9。
 *
 * 要守住的三件事：
 *   1. F9 真的注册了全局快捷键，退出时注销（不注销就会一直占着别人的 F9）；
 *   2. 从桌面开录时用的是「上次那一次的选择」，而且区域要按现在的屏幕重查一遍（换过显示器就换默认）；
 *   3. 主进程开录与结束都广播录制状态，页面订阅它——否则 F9 录完的文件躺在临时夹里，页面还是一副空闲样子。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const here = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const main = here('./main.mjs');
const preload = here('./preload.cjs');

test('F9 注册成全局快捷键，退出时全部注销', () => {
  assert.match(main, /import \{ RECORD_HOTKEY, hotkeyIntent, recalledJob, recordStateNote, savedNote, savedRecall \} from '\.\/record-hotkeys\.mjs';/);
  assert.match(main, /globalShortcut\.register\(RECORD_HOTKEY, \(\) => \{ void toggleRecording\(\); \}\)/);
  /* 被别的软件占着、系统不允许：记一行日志就算了，面板照旧能录 */
  assert.match(main, /record: \$\{RECORD_HOTKEY\} is taken by another app/);
  assert.match(main, /globalShortcut\.unregisterAll\(\)/);
});

test('按 F9 开录：上次那一次的选择，区域按现在的屏幕再查一遍', () => {
  const at = main.indexOf('const toggleRecording = async () => {');
  assert.ok(at > 0, 'F9 的处理还在');
  const body = main.slice(at, main.indexOf('/* 注册失败', at));
  /* 在录就停：与页面、悬浮条同一个收场 */
  assert.match(body, /const intent = hotkeyIntent\(\{ running: recordState\.running, available: here\.available \}\);/);
  assert.match(body, /recordState\.stop\(\); else recordWorker\?\.stop\(\)|recordState\.stop\(\);\s*\n\s*else recordWorker\?\.stop\(\)/);
  /* 没录就开：读回上次的选择，过 recordOptions 再开 */
  assert.match(body, /const \{ options, post \} = readRecall\(\);/);
  assert.match(body, /recordOptions\(options, \{ bounds: recordScreenBounds\(\), systemAudio: recordSystemAudioCapability\(\) \}\)/);
  assert.match(body, /beginRecording\(\{/);
  /* 录不起来（旧区域不在屏幕上）不许开一段坏的 */
  assert.match(body, /if \(!checked\.ok\)/);
});

test('上一次的选择写在 userData 里，只在开录成功之后写', () => {
  assert.match(main, /const recordLastPath = \(\) => join\(DATA, 'record-last\.json'\);/);
  const start = main.indexOf("ipcMain.handle('desktop:record:start'");
  const body = main.slice(start, main.indexOf("ipcMain.handle('desktop:record:displays'", start));
  assert.match(body, /\}, checked\.post\);\s*\n\s*\/\* 记住这一次[\s\S]{0,80}\*\/\s*\n\s*writeRecall\(checked\.options, checked\.post\);/);
  /* 先 beginRecording（它会在已经在录时抛）再记：录不起来的选择不该成为下次的默认 */
  assert.ok(body.indexOf('beginRecording({') < body.indexOf('writeRecall(checked.options, checked.post)'));
  /* 写不进去只是没有"上次"，不是录不了 */
  assert.match(main, /record: last job not saved/);
});

test('开录与结束都广播录制状态，页面订阅得到', () => {
  const begin = main.indexOf('const beginRecording = (job, post = {}) => {');
  const body = main.slice(begin, main.indexOf('/* 内部验证入口', begin));
  assert.match(body, /broadcast\('desktop:record:state', recordStateNote\(true, recordState\.startedAt\)\);/);
  assert.match(body, /broadcast\('desktop:record:state', recordStateNote\(false, null\)\);/);
  /* 页面那头：preload 转发、类型里有、面板订阅并走同一条保存路径 */
  assert.match(preload, /onState: on\('desktop:record:state'\)/);
});

test('没开工程时录完发一条通知，有工程时留给面板', () => {
  const at = main.indexOf('const noticeSaved = (last) => {');
  assert.ok(at > 0, '通知那一段还在');
  const body = main.slice(at, main.indexOf('const readRecall = () => {', at));
  assert.match(body, /const open = tabs \? tabs\.get\(tabs\.activeId\(\)\)\?\.projectId \?\? null : null;/);
  assert.match(body, /if \(open \|\| !last\?\.rawPath \|\| !Notification\.isSupported\(\)\) \{/);
  assert.match(body, /savedNote\(app\.getLocale\(\), basename\(last\.rawPath\)\)/);
  assert.match(body, /shell\.showItemInFolder\(last\.rawPath\)/);
  /* 只在 F9 起的那一段里发 */
  const begin = main.indexOf('const beginRecording = (job, post = {}) => {');
  const started = main.slice(begin, main.indexOf('/* 内部验证入口', begin));
  assert.match(started, /recordState\.last = await postRecord\(merged, post\);\s*\n\s*if \(fromHotkey\) noticeSaved\(recordState\.last\);/);
});

test('页面侧：onState 订阅与收尾只有一份（不多入口、不重复进素材）', () => {
  const button = readFileSync(new URL('../../../packages/openfilm/studio/ui/src/components/ScreenRecordButton.tsx', import.meta.url), 'utf8');
  const host = readFileSync(new URL('../../../packages/openfilm/studio/ui/src/lib/host.ts', import.meta.url), 'utf8');
  assert.match(host, /onState\?\(listener: \(state: HostRecordState\) => void\): \(\) => void;/);
  assert.match(button, /bridge\.onState\?\.\(settle\)/);
  /* 自己点停止与广播的"停了"可能同时到：一次录制只收尾一次 */
  assert.match(button, /const finishing = React\.useRef\(false\);/);
  assert.match(button, /if \(!bridge \|\| finishing\.current\) return;/);
  /* 以前那条"结束就退回空闲"的轮询会丢掉文件，已经删掉 */
  assert.ok(!button.includes("if (status.running) return;\n        if (status.error)"));
});
