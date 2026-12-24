import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../i18n/en.ts';
import { zhCN } from '../i18n/zh-CN.ts';

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const drag = readFileSync(new URL('./useBlockDrag.ts', import.meta.url), 'utf8');
const dragLib = readFileSync(new URL('../lib/timeline-drag.ts', import.meta.url), 'utf8');
const keymap = readFileSync(new URL('../lib/keymap.ts', import.meta.url), 'utf8');
const tools = readFileSync(new URL('../lib/timeline/tools.ts', import.meta.url), 'utf8');

const between = (source: string, from: string, to: string): string => {
  const a = source.indexOf(from);
  const b = source.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `both markers present: ${from} … ${to}`);
  return source.slice(a, b);
};

test('the timeline root and toolbar name the active tool, and a non-select tool shows its scope', () => {
  assert.match(timeline, /data-timeline-tool=\{mode\}/);
  assert.match(timeline, /data-tool-scope=""/);
  assert.match(timeline, /\{mode !== 'select' \? \(/);
  assert.match(timeline, /t\(toolScopeKey\(mode\)\)/);
});

test('the picker renders the four toolbar tools with a stable hook and explains the disabled ones', () => {
  assert.match(timeline, /data-timeline-tool=\{item.id\}/);
  assert.match(timeline, /aria-disabled=\{item.disabled\}/);
  assert.match(timeline, /data-tool-reason=""/);
  assert.match(timeline, /id: 'razor', label: t\('timeline\.modeSplit'\)/);
  assert.match(timeline, /item\('slip', t\('timeline\.modeSlip'\), 'slip-mode'/);
  assert.match(timeline, /id: 'brush' as const, label: t\('timeline\.modeBrush'\)/);
  assert.match(timeline, /item\('text', t\('timeline\.modeText'\), 'text-mode'/);
  assert.match(timeline, /const next = nextTool\(mode, tools\)/);
  /* 2026-12-21: the selection, track-select, ripple, pen, hand and shape buttons are gone */
  for (const gone of [
    /item\('select', t\('timeline\.modeSelect'\)/,
    /item\('track', t\('timeline\.modeTrack'\)/,
    /item\('ripple', t\('timeline\.modeRipple'\)/,
    /id: 'pen' as const/,
    /item\('hand', t\('timeline\.modeHand'\)/,
    /item\('shape', t\('timeline\.modeShape'\)/,
  ]) assert.doesNotMatch(timeline, gone);
});

test('tool keys are read through toolOfAction, the pointer key is the only legacy one, and Esc returns to it', () => {
  assert.match(timeline, /const legacy = action === 'select-mode' \? 'select' : null;/);
  assert.match(timeline, /const tool = legacy \?\? toolOfAction\(action\)/);
  assert.match(timeline, /if \(action !== 'select-mode' && !tool\) return;/);
  assert.match(timeline, /if \(!tool \|\| \(tool !== 'select' && !tools\.includes\(tool\)\)\) return;/);
  assert.match(timeline, /if \(e\.key === 'Escape' && mode !== 'select'\) \{[\s\S]*?setMode\('select'\)/);
  /* the retired actions keep their keys in lib/keymap, so a custom scheme can still rebind them */
  for (const id of ['track-mode', 'ripple-mode', 'slip-mode', 'hand-mode', 'text-mode', 'shape-mode', 'pen-mode']) {
    assert.match(keymap, new RegExp(`\\{ id: '${id}'`), `the action ${id}`);
  }
});

test('every clip-body press is dispatched by the authorization matrix, with no silent move', () => {
  assert.match(timeline, /toolGesture\(mode, 'clip-body'\)/);
  assert.match(timeline, /if \(gesture === null \|\| gesture === 'pan' \|\| gesture === 'text' \|\| gesture === 'shape'\) return;/);
  assert.match(timeline, /if \(gesture !== 'move'\) return;/);
  /* ⌘/Ctrl and ⇧ alike ask gestureOnPress: ⇧ is the disc, ⌘/Ctrl the old add-or-take-away */
  assert.match(timeline, /if \(\(e\.metaKey \|\| e\.ctrlKey \|\| e\.shiftKey\) && gesture === 'move'\)/);
});

test('the slip gesture is wired from the press to a planEdges slip and one undo step', () => {
  assert.match(timeline, /drag\.start\(e, block, 'slip', inGroup \? current : own\)/);
  assert.match(drag, /mode === 'slip' \? 'history\.stepSlipped'/);
  assert.match(drag, /ids\.map\(\(id\) => \(\{ id, kind: 'slip' as const \}\)\)/);
  assert.match(drag, /kind: 'slip', deltaMs: plan\.deltaMs/);
  assert.match(drag, /Math\.abs\(last\.tip\?\.deltaMs \?\? 0\) < 1/);
  assert.match(drag, /startMs: geom\.startMs,\s*endMs: geom\.endMs,[\s\S]*?tip: \{ kind: 'slip'/, 'the clip stays where it was');
});

test('the text tool adds a caption at the press and explains a missing caption track', () => {
  const press = between(timeline, "if (gesture === 'text')", "if (gesture === 'paint')");
  assert.match(press, /onAddCaption\(captionRow\.src, at\)/);
  assert.match(press, /setNotice\(t\('timeline\.toolUnavailable\.text'\)\)/);
  assert.match(timeline, /const captionRow = tracks\.find\(\(track\) => track\.captions\)\?\.captions/);
});

test('select still moves a clip after the 5 px threshold, and clicking alone writes nothing', () => {
  assert.match(timeline, /drag\.start\(e, block, 'move', inGroup \? current : own\)/);
  assert.match(dragLib, /export const DRAG_THRESHOLD_PX = 5;/);
  assert.match(drag, /if \(!dragging\) \{\s*if \(!dragLifted\(edgeMode, dx, dy\)\) return;/);
  assert.match(drag, /if \(!last\.droppable \|\| slipTooSmall \|\| !lastPlan\?\.ops\.length \|\| !commit\)/);
});

test('the tool table is the only gesture authority, and the old mode name stays compatible', () => {
  assert.match(tools, /export type TimelineTool =/);
  assert.match(tools, /'select'\s*\|\s*'razor'\s*\|\s*'slip'\s*\|\s*'brush'\s*\|\s*'text'/);
  assert.match(tools, /export function toolGesture\(tool: TimelineTool, hit: ToolHit\)/);
  assert.match(tools, /export function toolOfAction\(/);
  assert.match(tools, /export function availableTools\(/);
  assert.match(tools, /export function nextTool\(/);
  assert.match(tools, /export function trackRangeAt\(/);
  assert.match(tools, /export function cursorOf\(/);
  assert.match(tools, /export function toolScopeKey\(/);
  assert.match(timeline, /export type TimelineMode = 'select' \| 'split' \| 'brush' \| TimelineTool/);
});

test('English and Chinese carry every toolbar tool, scope, shortcut label and slip history step', () => {
  for (const words of [en, zhCN]) {
    const timelineWords = (words as unknown as { timeline: Record<string, unknown> }).timeline;
    for (const key of [
      'modeSplit', 'modeSlip', 'modeBrush', 'modeText',
      'toolScopeRazor', 'toolScopeSlip', 'toolScopeBrush', 'toolScopeText', 'toolScopeSelect',
    ]) assert.ok(String(timelineWords[key]).trim(), `${key}`);
    const tip = timelineWords.tip as Record<string, string>;
    assert.ok(tip.slip?.trim(), 'timeline.tip.slip');
    const actions = (words as unknown as { settings: { shortcuts: { actions: Record<string, string> } } }).settings.shortcuts.actions;
    for (const id of ['split-mode', 'slip-mode', 'brush-mode', 'text-mode']) {
      assert.ok(actions[id]?.trim(), `${id}`);
    }
    const history = (words as unknown as { history: Record<string, string> }).history;
    assert.ok(history.stepSlipped?.trim(), 'history.stepSlipped');
  }
});
