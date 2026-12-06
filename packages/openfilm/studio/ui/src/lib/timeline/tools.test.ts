import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_IDS, actionOf, schemeKeymap } from '../keymap.ts';
import type { KeyPress } from '../timeline-keys.ts';
import { en } from '../../i18n/en.ts';
import { zhCN } from '../../i18n/zh-CN.ts';
import {
  availableTools,
  cursorOf,
  nextTool,
  toolAction,
  toolGesture,
  toolOfAction,
  toolScopeKey,
  TOOLS,
  TOOL_IDS,
  trackRangeAt,
  type TimelineTool,
  type ToolHit,
} from './tools.ts';

const HITS: readonly ToolHit[] = ['clip-body', 'clip-trim', 'lane-empty', 'ruler', 'stage'];
const press = (key: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods,
});

/** The whole authorization table, written out so a change to any cell is a deliberate test change. */
const MATRIX: Record<TimelineTool, readonly (string | null)[]> = {
  select: ['move', 'trim', null, null, null],
  track: ['track-select', null, 'track-select', null, null],
  ripple: [null, 'ripple-trim', null, null, null],
  razor: ['split', null, null, null, null],
  slip: ['slip', null, null, null, null],
  pen: ['keyframe', null, null, null, null],
  brush: ['paint', null, 'paint', null, null],
  hand: ['pan', 'pan', 'pan', 'pan', null],
  text: [null, null, 'text', null, null],
  shape: [null, null, null, null, 'shape'],
};

test('the ten tools each have one keymap action, and every action maps back', () => {
  assert.equal(TOOL_IDS.length, 10);
  assert.equal(new Set(TOOL_IDS).size, TOOLS.length);
  assert.equal(new Set(TOOLS.map((t) => t.action)).size, TOOLS.length);
  for (const tool of TOOL_IDS) {
    assert.ok(ACTION_IDS.includes(toolAction(tool)), `${tool}: a known action`);
    assert.equal(toolOfAction(toolAction(tool)), tool);
  }
  assert.deepEqual(TOOLS.map((t) => t.id), TOOL_IDS);
});

test('a key that is not a tool action does not silently select the select tool', () => {
  assert.equal(toolOfAction(null), null);
  assert.equal(toolOfAction(undefined), null);
  assert.equal(toolOfAction('undo'), null);
  assert.equal(toolOfAction('split'), null);
});

test('all three schemes give every tool a key, with no key used twice', () => {
  for (const scheme of ['openfilm', 'premiere', 'fcp'] as const) {
    for (const mac of [true, false]) {
      const keymap = schemeKeymap(scheme, mac);
      const seen = new Map<string, string>();
      for (const tool of TOOL_IDS) {
        const keys = keymap[toolAction(tool)];
        assert.ok(keys.length > 0, `${scheme} ${tool}: a key`);
        for (const combo of keys) {
          const at = `${mac ? 'mac' : 'win'}:${combo}`;
          assert.ok(!seen.has(at), `${scheme}: ${at} already used by ${seen.get(at)}`);
          seen.set(at, tool);
        }
      }
    }
  }
});

test('OpenFilm tool keys: A/V select, ⇧A track, ⇧B ripple, B razor, Y slip, H hand, T text, ⇧R shape', () => {
  const of = schemeKeymap('openfilm', false);
  const key = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), of, false);
  assert.equal(key('a'), 'select-mode');
  assert.equal(key('v'), 'select-mode');
  assert.equal(key('a', { shiftKey: true }), 'track-mode');
  assert.equal(key('b', { shiftKey: true }), 'ripple-mode');
  assert.equal(key('b'), 'split-mode');
  assert.equal(key('y'), 'slip-mode');
  assert.equal(key('h'), 'hand-mode');
  assert.equal(key('t'), 'text-mode');
  assert.equal(key('r', { shiftKey: true }), 'shape-mode');
  /* the keys Studio had do not move to another action */
  assert.equal(key('u'), 'pen-mode');
  assert.equal(key('r'), 'brush-mode');
});

test('Premiere and FCP map the six new actions to their own keys', () => {
  const premiere = schemeKeymap('premiere', false);
  const pk = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), premiere, false);
  assert.equal(pk('a'), 'track-mode');
  assert.equal(pk('b'), 'ripple-mode');
  assert.equal(pk('y'), 'slip-mode');
  assert.equal(pk('h'), 'hand-mode');
  assert.equal(pk('t'), 'text-mode');
  assert.equal(pk('r', { shiftKey: true }), 'shape-mode');
  assert.equal(pk('v'), 'select-mode', 'Premiere\'s V stays select');
  assert.equal(pk('c'), 'split-mode', 'Premiere\'s C stays the razor');

  const fcp = schemeKeymap('fcp', false);
  const fk = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), fcp, false);
  assert.equal(fk('a', { shiftKey: true }), 'track-mode');
  assert.equal(fk('t'), 'ripple-mode');
  assert.equal(fk('y'), 'slip-mode');
  assert.equal(fk('h'), 'hand-mode');
  assert.equal(fk('t', { shiftKey: true }), 'text-mode');
  assert.equal(fk('r', { shiftKey: true }), 'shape-mode');
  assert.equal(fk('a'), 'select-mode', 'FCP\'s A stays select');
});

test('the authorization matrix authorizes only the listed tool × hit pairs', () => {
  for (const tool of TOOL_IDS) {
    for (const hit of HITS) {
      const at = HITS.indexOf(hit);
      assert.equal(toolGesture(tool, hit), MATRIX[tool][at], `${tool} × ${hit}`);
    }
  }
});

test('select never splits or selects a track, and its clip body is move only', () => {
  assert.equal(toolGesture('select', 'clip-body'), 'move');
  for (const hit of HITS) {
    const gesture = toolGesture('select', hit);
    assert.notEqual(gesture, 'split');
    assert.notEqual(gesture, 'track-select');
    assert.notEqual(gesture, 'slip');
  }
});

test('track, razor, slip, hand, text and shape never fall back to move', () => {
  for (const tool of ['track', 'razor', 'slip', 'hand', 'text', 'shape'] as const) {
    for (const hit of HITS) assert.notEqual(toolGesture(tool, hit), 'move', `${tool} × ${hit}`);
  }
  assert.equal(toolGesture('track', 'clip-body'), 'track-select');
  assert.equal(toolGesture('razor', 'clip-body'), 'split');
  assert.equal(toolGesture('slip', 'clip-body'), 'slip');
});

test('hand pans only inside the timeline; shape only on the stage; text only on empty lanes', () => {
  for (const hit of HITS) {
    const hand = toolGesture('hand', hit);
    assert.equal(hand, hit === 'stage' ? null : 'pan', `hand × ${hit}`);
    assert.equal(toolGesture('shape', hit), hit === 'stage' ? 'shape' : null, `shape × ${hit}`);
    assert.equal(toolGesture('text', hit), hit === 'lane-empty' ? 'text' : null, `text × ${hit}`);
  }
});

test('trackRangeAt takes clips that have not ended by the press, in order, without duplicates', () => {
  const blocks = [
    { id: 'before', startMs: 0, endMs: 1000 },
    { id: 'spanning', startMs: 1000, endMs: 4000 },
    { id: 'after', startMs: 4000, endMs: 6000 },
  ];
  assert.deepEqual(trackRangeAt(blocks, 0), ['before', 'spanning', 'after'], 'a clip starting at 0 is included');
  assert.deepEqual(trackRangeAt(blocks, 1000), ['spanning', 'after'], 'a clip ending exactly at the press is out');
  assert.deepEqual(trackRangeAt(blocks, 2500), ['spanning', 'after']);
  assert.deepEqual(trackRangeAt(blocks, 4000), ['after']);
  assert.deepEqual(trackRangeAt(blocks, 6000), [], 'past the track end');
  assert.deepEqual(trackRangeAt([], 100), []);
});

test('nextTool cycles only through available tools', () => {
  const available = availableTools({ split: true, brush: true, pen: true, text: true });
  assert.deepEqual(available, TOOL_IDS);
  assert.equal(nextTool('select', available), 'track');
  assert.equal(nextTool('shape', available), 'select');
  const few = availableTools({ split: true });
  assert.deepEqual(few, ['select', 'track', 'ripple', 'razor', 'slip', 'hand', 'shape']);
  assert.equal(nextTool('slip', few), 'hand');
  assert.equal(nextTool('shape', few), 'select');
  assert.deepEqual(nextTool('select', []), 'select', 'no tools: stay put');
});

test('a vanished capability returns the state to select and keeps the tool out of the picker', () => {
  const before = availableTools({ brush: true, pen: true, text: true });
  const after = availableTools({ brush: false, pen: false, text: false });
  assert.ok(before.includes('brush') && before.includes('pen') && before.includes('text'));
  for (const gone of ['brush', 'pen', 'text'] as const) {
    assert.ok(!after.includes(gone));
    assert.equal(nextTool(gone, after), 'select');
  }
  assert.ok(after.includes('select'));
});

test('tools that need a callback are unavailable until the host provides it', () => {
  assert.deepEqual(availableTools(), ['select', 'track', 'ripple', 'slip', 'hand', 'shape']);
  assert.deepEqual(availableTools({ split: true, brush: true, pen: true, text: true }), TOOL_IDS);
});

test('each tool has its own cursor and scope hint key', () => {
  assert.equal(new Set(TOOL_IDS.map(cursorOf)).size >= 4, true);
  assert.equal(new Set(TOOL_IDS.map(toolScopeKey)).size, TOOL_IDS.length);
  for (const tool of TOOL_IDS) {
    assert.ok(cursorOf(tool).length > 0, `${tool}: a cursor`);
    assert.match(toolScopeKey(tool), /^timeline\.toolScope/);
  }
  assert.equal(cursorOf('hand'), 'grab');
});

test('English and Chinese name every tool, scope and reason', () => {
  for (const words of [en, zhCN]) {
    const timeline = (words as unknown as { timeline: Record<string, unknown> }).timeline;
    for (const tool of TOOLS) {
      assert.ok(String(timeline[tool.labelKey.split('.')[1]!]).trim(), `${tool.id}: a name`);
      assert.ok(String(timeline[tool.scopeKey.split('.')[1]!]).trim(), `${tool.id}: a scope`);
      if (tool.reasonKey) {
        const reasons = timeline.toolUnavailable as Record<string, string>;
        assert.ok(reasons[tool.reasonKey.split('.')[2]!]?.trim(), `${tool.id}: a reason`);
      }
    }
  }
});
