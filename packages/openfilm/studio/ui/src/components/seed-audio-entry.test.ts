import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* Seed Audio / AI 音频入口合一（去重批次 3）：
   这里钉住四件事：
   1. 时间线工具条上的「AI 音效」按钮仍在原位、名字不变、不进「更多」菜单；
   2. 不再挂载第二套生成弹窗（旧 `SeedAudioPanelHost` / `SeedAudioGenPanel` 已退役）；
   3. 三个旧入口（时间线按钮、音频页按钮、双击音频片段）统一预填参数并跳素材库唯一工作台；
   4. `SeedAudioPanel` 在抽屉里真实可达（`seed-audio` 进了 `CATEGORIES`，不再只挂画布节点）。 */

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const projectView = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const libraryDrawer = readFileSync(new URL('./library/LibraryDrawer.tsx', import.meta.url), 'utf8');

test('the timeline toolbar carries the AI SFX entry as one button of its own', () => {
  assert.match(timeline, /onSeedAudio\?: \(\) => void;/);
  assert.match(timeline, /^\s*onSeedAudio,$/m, 'the prop is destructured');
  assert.match(timeline, /data-timeline-seed-audio-entry=""/);
  assert.match(timeline, /testId="timeline-seed-audio"/);
  assert.match(timeline, /label=\{t\('audioGen\.timelineEntry'\)\}/, 'the timeline calls it 「AI 音效」');
  assert.doesNotMatch(timeline, /label=\{t\('audioGen\.entry'\)\}/, 'the canvas/audio-page button keeps its own name');
});

test('one name, one button: 「AI 音效」 and the picture-side entry never share a label', () => {
  const zh = readFileSync(new URL('../i18n/zh-CN.ts', import.meta.url), 'utf8');
  const value = (key: string) => zh.match(new RegExp(`${key}: '([^']+)'`))?.[1];
  assert.equal(value('timelineEntry'), 'AI 音效');
  assert.notEqual(value('entry'), 'AI 音效', 'the two toolbar entries read differently');
});

test('the button sits on the toolbar itself: never inside the More menu, never behind a width breakpoint', () => {
  const at = timeline.indexOf('data-timeline-seed-audio-entry');
  assert.ok(at > 0, 'the entry exists');
  const smart = timeline.indexOf('testId="smart-cut"');
  assert.ok(smart > 0 && smart < at, 'to the right of the smart cut');
  assert.doesNotMatch(timeline.slice(smart, at), /data-timeline-toolbar-lowfreq/, 'nothing folds between them');
  assert.doesNotMatch(timeline.slice(at, at + 420), /data-timeline-more-action/, 'one place for one thing: not repeated in More');
  assert.equal(timeline.match(/data-timeline-more-action="seed-audio"/g), null, 'nothing of the sort in the More menu');
  const lowfreq = timeline.indexOf('data-timeline-toolbar-lowfreq');
  assert.ok(lowfreq > 0 && lowfreq > at, 'the entry is outside the folding group');
  const sfx = timeline.indexOf('testId="timeline-video-sfx"');
  assert.ok(sfx > 0 && sfx > at, 'the two entries are neighbours');
});

test('no second Seed Audio popup panel is mounted; every entry jumps to the one library workbench', () => {
  assert.doesNotMatch(projectView, /<SeedAudioPanelHost|SeedAudioGenPanel|useSeedAudioPanel/);
  assert.doesNotMatch(timeline, /useSeedAudioPanel/);

  /* 时间线「AI 音效」→ sfx 工作台 */
  assert.match(projectView, /onSeedAudio=\{openTimelineSfx\}/);
  assert.match(projectView, /timelineSfxJumpIntent\(\)/);
  /* 音频页「AI 音频生成」→ Seed Audio 工作台（文生音频） */
  assert.match(projectView, /data-audio-node-generate/);
  assert.match(projectView, /onClick=\{openAudioPageSeedAudio\}/);
  assert.match(projectView, /audioPageSeedAudioJumpIntent\(\)/);
  /* 请求经 LibraryDrawer 的统一 audioRequest 判别联合通道分发预填 */
  assert.match(projectView, /audioRequest=\{audioRequest\}/);
  assert.match(libraryDrawer, /audioRequestCategory\(audioRequest\)/);
  assert.match(libraryDrawer, /initial=\{seedAudioInitial\}/);
});

test('Seed Audio workbench is reachable inside the library drawer itself', () => {
  assert.match(libraryDrawer, /'music', 'sfx', 'seed-audio',/, 'seed-audio is in CATEGORIES so tabs and cat lookup see it');
  assert.match(libraryDrawer, /cat === 'seed-audio' \? <SeedAudioPanel/);
  const iconSource = readFileSync(new URL('./library/icons.tsx', import.meta.url), 'utf8');
  assert.match(iconSource, /'seed-audio':/);
});

test('the hidden gesture stays: double-clicking an audio clip opens its matching workbench with its own record', () => {
  assert.match(timeline, /onSeedAudioClip\?: \(origin: AudioOrigin \| null, clipId: string\) => void;/);
  assert.match(timeline, /onSeedAudioClip\(meta\?\.origin \?\? null, block\.clipId \?\? block\.id\)/);
  assert.match(timeline, /AUDIO_DOUBLE_CLICK_MS/);
  assert.match(projectView, /onSeedAudioClip=\{openAudioClipWorkbench\}/);
  assert.match(projectView, /audioClipJumpIntent\(origin, videoPath \? \{ videoPath \} : \{\}\)/);
  assert.match(projectView, /contextVideoForAudioClip\(timelineTracks, clipId\)/);
});

test('generated audio placed from the library writes its origin back onto the clip data-audio record', () => {
  assert.match(projectView, /how\.origin \? withAudioMetaOps\(plan\.ops, audioMetaFor\(/);
  assert.match(projectView, /\.\.\.\(file\.origin \? \{ origin: file\.origin \} : \{\}\)/);
  assert.match(projectView, /clip\.attrs = audioMetaAttrs\(audioMetaFor\(/);
  assert.match(libraryDrawer, /addWorkbenchMade = .*addMade\(path, durationMs, undefined, origin\)/);
  assert.match(libraryDrawer, /onAdd=\{addWorkbenchMade\}/);
});
