/**
 * 「加入时间线」: the five sound entries and the strip of image/video results each carry one button, the button is the
 * only thing that asks for the insertion (nothing is put on the timeline by itself), the page stays where it is, and a
 * result with no file — or one whose file was deleted — is not offered.
 *
 * There is no browser here: what is drawn is read as it is written, and the words are read from the five tables.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const near = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

const page = read('AIPage.tsx');
const section = read('AudioSection.tsx');
const strip = read('ResultStrip.tsx');
const button = read('AddToTimelineButton.tsx');
const presence = read('media-presence.ts');
const project = read('../ProjectView.tsx');
const resultList = near('library/audio/AudioResultList.tsx');
const online = near('library/audio/OnlineMusicPanel.tsx');
const generate = near('library/sfx/AiGeneratePanel.tsx');
const seed = near('library/seed-audio/SeedAudioPanel.tsx');

test('one way out: the project hands the page its own insertion, and the page hands it to every entry', () => {
  /* ProjectView injects one callback, built on `addMedia` — the media pane's "+" — and says it landed with a toast */
  assert.match(project, /const addAiToTimeline = React\.useCallback\(async \(media: AiTimelineMedia\): Promise<boolean> => \{/);
  assert.match(project, /const landed = await addMedia\(\{ path, name, dir: '', size: 0, kind, mtimeMs: 0/);
  assert.match(project, /toast\.show\(t\('ai\.addTimeline\.added'\)\.replace\('\{name\}', name\)\);/);
  assert.match(project, /onAddToTimeline=\{addAiToTimeline\}/);
  /* the page keeps the callback and gives it to the sound section and the strip; it writes no insertion of its own */
  assert.match(page, /onAddToTimeline\?: AiAddToTimeline;/);
  assert.match(page, /onAddToTimeline=\{onAddToTimeline\}/);
  assert.match(page, /<ResultStrip[\s\S]{0,400}onAddToTimeline=\{onAddToTimeline\}/);
  assert.doesNotMatch(page, /api\.edit\(/);
});

test('the five sound entries each hand their made file to that callback', () => {
  /* 配音 */
  assert.match(section, /addToTimeline\('tts'\)/);
  /* 音乐·生成 and 音乐·在线搜索 */
  assert.equal((section.match(/addToTimeline\('music'\)/g) ?? []).length, 2);
  /* 音效 */
  assert.match(section, /addToTimeline\('sfx'\)/);
  /* Seed Audio */
  assert.match(section, /addToTimeline\('seed-audio'\)/);
  /* every one of them is handed to the panel that draws the result */
  assert.match(section, /<AudioWorkbench[^>]*onAdd=\{addToTimeline\('tts'\)\}/);
  assert.match(section, /<OnlineMusicPanel[^>]*onAdd=\{addToTimeline\('music'\)\}/);
  assert.equal((section.match(/<AiGeneratePanel[^>]*onAdd=\{addToTimeline\('/g) ?? []).length, 2);
  assert.match(section, /<SeedAudioPanel[^>]*onAdd=\{addToTimeline\('seed-audio'\)\}/);
});

test('every result card carries the button: the five entries and the image/video strip', () => {
  /* 配音: the workbench's rows */
  assert.match(resultList, /<AddToTimelineButton/);
  /* 音乐·在线搜索 */
  assert.match(online, /data-ai-add-timeline=""/);
  /* 音乐·生成 and 音效·生成 (the same panel, opened with either verb) */
  assert.match(generate, /<AddToTimelineButton/);
  /* Seed Audio */
  assert.match(seed, /data-ai-add-timeline=""/);
  /* the image and video tabs' results */
  assert.match(strip, /data-ai-add-timeline=""/);
});

test('nothing is put on the timeline by itself: the click is the only caller', () => {
  /* the page only passes the callback down: no effect of its own calls it */
  assert.doesNotMatch(page, /useEffect\([\s\S]{0,240}onAddToTimeline/);
  assert.doesNotMatch(strip, /useEffect\([\s\S]{0,240}onAddToTimeline/);
  /* Seed Audio's automatic backfill is off where the page asks for a click, and the box is not shown there */
  assert.match(section, /automaticInsert=\{false\}/);
  assert.match(seed, /if \(!automaticInsert\) return false;/);
  assert.match(seed, /\{automaticInsert \? \(/);
  /* the button itself does nothing but call what it was handed */
  assert.match(button, /onClick=\{\(\) => \{ void onAdd\?\.\(\); \}\}/);
});

test('a result with no file, or one whose file is gone, is disabled and says why', () => {
  assert.match(button, /const reason = !path \? t\('ai\.addTimeline\.noPath'\)/);
  assert.match(button, /: present === false \? t\('ai\.addTimeline\.gone'\)/);
  assert.match(button, /const off = Boolean\(reason\) \|\| busy \|\| done;/);
  assert.match(button, /disabled=\{off\}/);
  /* whether a file is still there is asked of the project (and of Saved, for a file kept there) */
  assert.match(presence, /await api\.files\(projectId\)/);
  assert.match(presence, /'\/api\/saved\/files\/abs'/);
  /* the strip and the panels that draw their own buttons say the same */
  assert.match(strip, /disabled=\{timelineState\.busy \|\| present\[one\.path\] === false\}/);
  assert.match(strip, /present\[one\.path\] === false \? t\('ai\.addTimeline\.gone'\)/);
  assert.match(online, /disabled=\{present\[take\.path\] === false\}/);
  assert.match(seed, /present\[one\.path\] === false \?/);
});

test('five languages carry the words, with the same placeholders', () => {
  const tables = { en, es, ja, ko, zhCN } as const;
  const keys = ['button', 'added', 'noPath', 'gone', 'unavailable'] as const;
  const at = (table: unknown, key: string): unknown => (table as { ai: { addTimeline: Record<string, unknown> } }).ai.addTimeline[key];
  const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((one) => one[0]).sort();
  for (const [name, table] of Object.entries(tables)) {
    for (const key of keys) {
      const text = at(table, key);
      assert.equal(typeof text, 'string', `${name} has ai.addTimeline.${key}`);
      assert.ok(String(text).trim(), `${name} says ai.addTimeline.${key}`);
      assert.deepEqual(placeholders(String(text)), placeholders(String(at(en, key))), `${name}: ${key} has the same placeholders`);
    }
    if (name === 'en') continue;
    assert.notEqual(at(table, 'button'), at(en, 'button'), `${name} says its own for the button`);
  }
});
