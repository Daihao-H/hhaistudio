import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { zhCN } from '../i18n/zh-CN.ts';

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const runtime = readFileSync(new URL('../../../../src/timeline.mjs', import.meta.url), 'utf8');

test('Timeline has a real pen mode in the picker and keyboard handler', () => {
  assert.match(timeline, /export type TimelineMode = 'select' \| 'split' \| 'brush' \| 'pen'/);
  assert.match(timeline, /data-pen-mode=\{mode === 'pen' \? '' : undefined\}/);
  assert.match(timeline, /canPen=\{Boolean\(onKeyframeEdit && keyframeClipOf\)\}/);
  assert.match(timeline, /id: 'pen' as const, label: t\('timeline\.modePen'\)/);
  assert.match(timeline, /action !== 'pen-mode'/);
  assert.match(timeline, /action === 'pen-mode' \? 'pen'/);
});

test('pen mode selects clips without moving them and leaves empty space out of marquee', () => {
  assert.match(timeline, /if \(mode === 'pen'\) \{\s*if \(e\.button !== 0\) return;\s*e\.preventDefault\(\);\s*setSelected\(\[block\.id\]\);/);
  assert.match(timeline, /mode === 'pen' \? undefined : startMarquee\(e\)/);
  assert.match(timeline, /mode === 'brush' \|\| mode === 'pen' \? \{ cursor: 'crosshair' \}/);
});

test('pen mode isolates clip trim and shares the single parameter line', () => {
  assert.match(timeline, /able\.resize && width > 6 && !floating && mode !== 'pen'/);
  assert.doesNotMatch(timeline, /data-volume-line|startVolume/);
  assert.match(timeline, /mode === 'select' \|\| mode === 'pen'/);
  assert.match(timeline, /<ClipCurveOverlay/);
  assert.doesNotMatch(timeline, /able\.resize && width > 6 && !floating && !remapping \?/);
});

test('pen mode draws the curve inside the clip, and still labels its single undo step', () => {
  assert.doesNotMatch(timeline, /PenCurveStrip/);
  assert.match(timeline, /import \{ ClipCurveOverlay \}/);
  assert.match(timeline, /<ClipCurveOverlay[\s\S]*?editable=\{curveEditable\}/);
  assert.match(timeline, /keyframeClipOf\(block\)/);
  assert.match(timeline, /onKeyframeEdit\(block, channel, 'history\.stepPenCurve'\)/);
  assert.match(project, /historyKey = 'history\.stepEdit'/);
  assert.match(project, /edit\(ops, historyKey\)/);
});

test('all five languages name the pen mode, channels, hint and history step', () => {
  for (const [lang, words] of Object.entries({ en, es, ja, ko, zhCN })) {
    const timelineWords = (words as { timeline: Record<string, unknown> }).timeline;
    for (const key of ['modePen']) assert.ok(String(timelineWords[key]).trim(), `${lang}: ${key}`);
    const pen = timelineWords.pen as Record<string, unknown>;
    for (const key of ['title', 'opacity', 'volume', 'interpolation', 'hint']) assert.ok(String(pen[key]).trim(), `${lang}: pen.${key}`);
    const history = (words as { history: Record<string, unknown> }).history;
    assert.ok(String(history.stepPenCurve).trim(), `${lang}: history.stepPenCurve`);
  }
});

test('the runtime multiplies fade gain by the clip’s current animated opacity', () => {
  assert.match(runtime, /getComputedStyle\(c\.el\)\.opacity/);
  assert.match(runtime, /c\.base \* k/);
});
