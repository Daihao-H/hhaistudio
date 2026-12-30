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

test('the timeline toolbar no longer carries an AI SFX button: that place is 「裁切」 now', () => {
  assert.doesNotMatch(timeline, /data-timeline-seed-audio-entry/, 'the AI SFX button is gone from the toolbar');
  assert.doesNotMatch(timeline, /testId="timeline-seed-audio"/, 'no toolbar hook for it either');
  assert.match(timeline, /data-timeline-crop-entry=""/, 'the crop entry stands there');
  assert.match(timeline, /testId="timeline-crop"/);
  assert.match(timeline, /label=\{t\('stageCrop\.bar'\)\}/, 'it reads 裁切');
  assert.doesNotMatch(timeline, /label=\{t\('audioGen\.entry'\)\}/, 'the canvas/audio-page button keeps its own name');
});

test('「AI 音效」 stays one name in one place, and the crop entry is named apart from it', () => {
  const zh = readFileSync(new URL('../i18n/zh-CN.ts', import.meta.url), 'utf8');
  const value = (key: string) => zh.match(new RegExp(`${key}: '([^']+)'`))?.[1];
  assert.equal(value('timelineEntry'), 'AI 音效');
  assert.notEqual(value('entry'), 'AI 音效', 'the two audio entries read differently');
  assert.equal(value('bar'), '裁切', 'the toolbar entry says 裁切, not 裁剪');
  assert.ok(value('needPick'), 'crop without a picture clip says what to do');
});

test('the crop button sits where the audio button was: right of the smart cut, left of 画面音效, outside the folding group', () => {
  const at = timeline.indexOf('data-timeline-crop-entry');
  assert.ok(at > 0, 'the entry exists');
  const smart = timeline.indexOf('testId="smart-cut"');
  assert.ok(smart > 0 && smart < at, 'to the right of the smart cut');
  assert.doesNotMatch(timeline.slice(smart, at), /data-timeline-toolbar-lowfreq/, 'nothing folds between them');
  assert.doesNotMatch(timeline.slice(at, at + 420), /data-timeline-more-action/, 'one place for one thing: not repeated in More');
  const lowfreq = timeline.indexOf('data-timeline-toolbar-lowfreq');
  assert.ok(lowfreq > 0 && lowfreq > at, 'the entry is outside the folding group');
  const sfx = timeline.indexOf('testId="timeline-video-sfx"');
  assert.ok(sfx > 0 && sfx > at, '画面音效 still follows it');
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
