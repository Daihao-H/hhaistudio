/**
 * 音乐面板这一轮的接线自验：时长两档、数量默认 2、N 条执行单元、逐条结果与重试、种子回填、
 * 实际时长显示、两级撤销，以及 ACE 下三个参考音频模式置灰。都是源码级断言（组件要真跑需要 Electron
 * 文件夹对话框与本机引擎），执行单元与策略本身则由 lib/audio-node 的纯逻辑测试覆盖。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (/** @type {string} */ url) => readFileSync(new URL(url, import.meta.url), 'utf8');
const panel = read('library/sfx/AiGeneratePanel.tsx');
const workbench = read('library/audio/AudioWorkbench.tsx');
const sparkle = read('ai/SparkleMenu.tsx');
const en = read('../i18n/en.ts');
const zh = read('../i18n/zh-CN.ts');
const lyricsAt = panel.indexOf('id="ai-audio-lyrics"');
const styleAt = panel.indexOf('id="ai-audio-style"');
const sparkleAt = panel.indexOf('data-ai-style-sparkle');

test('时长两档：默认自动（不发字段），手动档是上限，ACE 用 maxSeconds、ace_step 用 seconds', () => {
  assert.match(panel, /useState<MusicDurationMode>\('auto'\)/);
  assert.match(panel, /data-duration-block=""/);
  assert.match(panel, /id: 'auto', label: t\('aiAudio\.duration\.auto'\)/);
  assert.match(panel, /id: 'limit', label: t\('aiAudio\.duration\.limit'\)/);
  assert.match(panel, /data-duration-seconds=""/);
  assert.match(panel, /resolveMusicDuration\(\{ mode: durationMode/);
  assert.match(panel, /ace \? 'aiAudio\.duration\.limitHint' : 'aiAudio\.duration\.limitHintStep'/);
  assert.match(panel, /\.\.\.askedDuration/);
});

test('数量默认 2、档位 1/2/4，一次点击派生 N 条，去重键含 seed 与 out', () => {
  assert.match(panel, /useState<number>\(MUSIC_COUNT_DEFAULT\)/);
  assert.match(panel, /data-count-block=""/);
  assert.match(panel, /MUSIC_COUNT_CHOICES\.map\(\(n\)/);
  assert.match(panel, /deriveMusicSeeds\(base, count\)/);
  assert.match(panel, /if \(base === null\) setSeed\(String\(seeds\[0\]\)\)/, '没填种子要随机并回填给用户看');
  assert.match(panel, /rows\.forEach\(\(row, i\) => \{/);
  assert.match(panel, /musicOutName\('music', i, at\)/);
  assert.match(panel, /params: \{ verb: 'music', folder: root, taskId: row\.taskId, out: row\.out, seed: row\.seed/);
  assert.match(panel, /audioTaskQueue\.submit\(\{/);
});

test('每条各自出结果：成功、失败、取消、重试都按行来，实际时长带「约」显示', () => {
  assert.match(panel, /data-music-results=""/);
  assert.match(panel, /data-music-result="" data-music-state=/);
  assert.match(panel, /data-music-result-duration=""/);
  assert.match(panel, /t\('aiAudio\.result\.seconds'\)\.replace\('\{n\}'/);
  assert.match(panel, /data-music-cancel=""/);
  assert.match(panel, /data-music-retry=""/);
  assert.match(panel, /audioTaskQueue\.cancel\(one\.id\)/);
  assert.match(panel, /audioTaskQueue\.retry\(one\.id\)/);
  assert.match(panel, /JSON\.stringify\(\{ songs: rows\.map\(/, 'sessionStorage 记 N 条，不是 1 条');
});

test('风格框挂单键提示词助手，歌词框没有；两级撤销都在', () => {
  assert.ok(styleAt > 0 && lyricsAt > 0 && sparkleAt > lyricsAt, '助手在风格框旁（歌词框之后）');
  assert.match(panel, /<SparkleMenu single busy=\{optimizing\}/);
  assert.match(panel, /api\.aiPromptOptimize\(\{ text: style, media: 'music', \.\.\.\(projectId \? \{ projectId \} : \{\}\) \}\)/);
  assert.match(panel, /setStyleHistory\(\(history\) => \[\.\.\.history, answer\.text\]\)/);
  assert.match(panel, /data-ai-style-undo=""/);
  assert.match(panel, /data-ai-style-restore=""/);
  assert.match(sparkle, /single \? null : \(/);
  assert.match(sparkle, /open && !single/);
});

test('ACE Music：复刻/续写放行（源歌表单，不用参考音频），「转风格」仍置灰并说明，歌词没被碰', () => {
  assert.match(workbench, /aceChosen = domain === 'music' && typeof chosenModel === 'string' && isAceMusic\(chosenModel\)/);
  assert.match(workbench, /const aceModeOff = \(id: string\) => aceChosen && id === 'style'/);
  assert.match(workbench, /data-ace-modes-off=""/);
  assert.match(workbench, /disabled=\{off\} title=\{off \? t\('aiAudio\.acemusicModesOff'\)/);
  assert.match(workbench, /\|\| aceModeOff\(mode\.id\)/);
  assert.match(workbench, /data-ace-source-block=""/, '复刻/续写换成源歌表单');
  assert.match(en, /acemusicModesOff: '/);
  assert.match(zh, /acemusicModesOff: '/);
  assert.doesNotMatch(panel.slice(lyricsAt, lyricsAt + 500), /SparkleMenu/, '歌词框永远不挂提示词助手');
});

test('音乐/音效的四个模式收进 ⋯ 菜单：当前模式在行内点名，菜单里带勾与置灰理由', () => {
  assert.match(workbench, /data-audio-modes-toggle=""/, '⋯ 是唯一的模式入口');
  assert.match(workbench, /data-audio-mode-current=""/, '行内仍点名当前模式');
  assert.match(workbench, /<Popover open=\{modesOpen\} onOpenChange=\{setModesOpen\} placement="auto" align="end"/);
  assert.match(workbench, /role="option" data-audio-mode=\{one\.id\}/, '菜单项仍是 data-audio-mode，键盘与旧脚本都认');
  assert.match(workbench, /aria-selected=\{chosen\} aria-disabled=\{off \|\| undefined\}/);
  assert.match(workbench, /\{chosen \? <Check size=\{12\}/, '选中的那项带勾');
  assert.doesNotMatch(workbench, /role="tablist"[\s\S]{0,200}data-audio-mode/, '模式不再是横排 tab');
  assert.match(en, /modeMenu: '/);
  assert.match(zh, /modeMenu: '/);
});
