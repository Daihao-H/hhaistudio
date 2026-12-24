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

/* 2026-12-21: the pen tool left the toolbar. Keyframes are added by a right press on the clip, on the property line
   the clip menu shows — the same ClipCurveOverlay, with no tool to switch to first. */

test('the pen tool is gone from the timeline: no mode, no picker entry, no key wiring', () => {
  assert.doesNotMatch(timeline, /mode === 'pen'/);
  assert.doesNotMatch(timeline, /data-pen-mode/);
  assert.doesNotMatch(timeline, /canPen=/);
  assert.doesNotMatch(timeline, /action === 'pen-mode'/);
  assert.match(timeline, /export type TimelineMode = 'select' \| 'split' \| 'brush' \| TimelineTool/);
});

test('clip trim stays on the pointer and the curve shares the single parameter line', () => {
  assert.match(timeline, /able\.resize && width > 6 && !floating/);
  assert.doesNotMatch(timeline, /data-volume-line|startVolume/);
  assert.match(timeline, /mode === 'select' && Boolean\(onKeyframeEdit && keyframeClipOf\)/);
  assert.match(timeline, /<ClipCurveOverlay/);
  assert.doesNotMatch(timeline, /able\.resize && width > 6 && !floating && !remapping \?/);
});

test('the curve is drawn inside the clip, and still labels its single undo step', () => {
  assert.doesNotMatch(timeline, /PenCurveStrip/);
  assert.match(timeline, /import \{ ClipCurveOverlay \}/);
  assert.match(timeline, /<ClipCurveOverlay[\s\S]*?editable=\{curveEditable\}/);
  assert.match(timeline, /keyframeClipOf\(block\)/);
  assert.match(timeline, /onKeyframeEdit\(block, channel, 'history\.stepPenCurve'\)/);
  assert.match(project, /historyKey = 'history\.stepEdit'/);
  assert.match(project, /edit\(ops, historyKey\)/);
});

test('all five languages name the curve channels, hint and history step', () => {
  for (const [lang, words] of Object.entries({ en, es, ja, ko, zhCN })) {
    const timelineWords = (words as { timeline: Record<string, unknown> }).timeline;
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
