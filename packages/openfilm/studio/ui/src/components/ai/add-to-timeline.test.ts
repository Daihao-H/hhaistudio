/**
 * 「加入时间线」: 配音、音乐、音效、Seed Audio 的结果卡片各带一枚按钮，按钮是唯一发起插入的东西（不会自己往时间线
 * 上放），没有文件——或文件已被删掉——的不给按。
 *
 * The AI page and its own sound section are gone (its sound work is the library's now); the button and the library
 * panels that draw it are still here, and this is what they are held to.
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

const button = read('AddToTimelineButton.tsx');
const presence = read('media-presence.ts');
const project = read('../ProjectView.tsx');
const resultList = near('library/audio/AudioResultList.tsx');
const online = near('library/audio/OnlineMusicPanel.tsx');
const generate = near('library/sfx/AiGeneratePanel.tsx');
const seed = near('library/seed-audio/SeedAudioPanel.tsx');

test('the page that used to hand the insertion down is gone, and the button is the library panels’ own', () => {
  /* the AI page (and its own insertion callback in the project) was taken out: nothing of it is left to wire */
  assert.doesNotMatch(project, /addAiToTimeline/);
  assert.doesNotMatch(project, /<AIPage /);
  /* the library's own panels draw the button; the button does nothing but call what it was handed */
  assert.match(resultList, /<AddToTimelineButton/);
  assert.match(generate, /<AddToTimelineButton/);
  assert.match(button, /onClick=\{\(\) => \{ void onAdd\?\.\(\); \}\}/);
});

test('every panel that draws its own insertion marks it the same way', () => {
  assert.match(online, /data-ai-add-timeline=""/);
  assert.match(seed, /data-ai-add-timeline=""/);
});

test('nothing is put on the timeline by itself: the click is the only caller', () => {
  /* Seed Audio's automatic backfill is off where the panel asks for a click, and the box is not shown there */
  assert.match(seed, /if \(!automaticInsert\) return false;/);
  assert.match(seed, /\{automaticInsert \? \(/);
});

test('a result with no file, or one whose file is gone, is disabled and says why', () => {
  assert.match(button, /const reason = !path \? t\('ai\.addTimeline\.noPath'\)/);
  assert.match(button, /: present === false \? t\('ai\.addTimeline\.gone'\)/);
  assert.match(button, /const off = Boolean\(reason\) \|\| busy \|\| done;/);
  assert.match(button, /disabled=\{off\}/);
  /* whether a file is still there is asked of the project (and of Saved, for a file kept there) */
  assert.match(presence, /await api\.files\(projectId\)/);
  assert.match(presence, /'\/api\/saved\/files\/abs'/);
  /* the panels that draw their own buttons say the same */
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
