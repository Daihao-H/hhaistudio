import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* 「AI 音频生成」在时间轴上的入口（2026-12-17）：在此之前时间轴只有一个不写在界面上的手势（双击音频片段），
   界面上没有任何入口。这里钉住三件事：工具条上那一颗按钮、它调的到底是不是 SeedAudio 那一个面板、
   以及它没有被塞进「更多」菜单里重复一遍。 */

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const projectView = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');

test('the timeline toolbar carries the SeedAudio entry as one button of its own', () => {
  assert.match(timeline, /onSeedAudio\?: \(\) => void;/);
  assert.match(timeline, /^\s*onSeedAudio,$/m, 'the prop is destructured');
  assert.match(timeline, /data-timeline-seed-audio-entry=""/);
  assert.match(timeline, /testId="timeline-seed-audio"/);
  assert.match(timeline, /label=\{t\('audioGen\.timelineEntry'\)\}/, 'the timeline calls it 「AI 音效」');
  assert.doesNotMatch(timeline, /label=\{t\('audioGen\.entry'\)\}/, 'the canvas button keeps its own name');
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
  /* it follows 「智能切分」 straight away: the two generate-from-the-timeline entries stand together */
  const smart = timeline.indexOf('testId="smart-cut"');
  assert.ok(smart > 0 && smart < at, 'to the right of the smart cut');
  assert.doesNotMatch(timeline.slice(smart, at), /data-timeline-toolbar-lowfreq/, 'nothing folds between them');
  assert.doesNotMatch(timeline.slice(at, at + 420), /data-timeline-more-action/, 'one place for one thing: not repeated in More');
  assert.equal(timeline.match(/data-timeline-more-action="seed-audio"/g), null, 'nothing of the sort in the More menu');
  /* the low-frequency group is the one that folds away when narrow; this button stands before it, i.e. outside it */
  const lowfreq = timeline.indexOf('data-timeline-toolbar-lowfreq');
  assert.ok(lowfreq > 0 && lowfreq > at, 'the entry is outside the folding group');
  /* and it is before 「AI 音效」: the two AI-audio entries sit together, generation first */
  const sfx = timeline.indexOf('testId="timeline-video-sfx"');
  assert.ok(sfx > 0 && sfx > at, 'the two entries are neighbours');
});

test('the timeline button opens the one SeedAudio panel the project already mounts', () => {
  assert.match(projectView, /onSeedAudio=\{openSeedAudioPanel\}/);
  assert.match(projectView, /const openSeedAudioPanel = useSeedAudioPanel\(\(s\) => s\.openPanel\);/);
  assert.equal(projectView.match(/<SeedAudioPanelHost/g)?.length, 1, 'one host, so one panel to open');
  /* the audio page's button is untouched: the entry added is the missing one, not a replacement */
  assert.match(projectView, /data-audio-node-generate/);
});

test('the hidden gesture stays: a double click on an audio clip still opens the panel with its own record', () => {
  assert.match(timeline, /useSeedAudioPanel\.getState\(\)\.openPanel\(meta\?\.origin \?\? null, block\.clipId \?\? block\.id\)/);
  assert.match(timeline, /AUDIO_DOUBLE_CLICK_MS/);
});
