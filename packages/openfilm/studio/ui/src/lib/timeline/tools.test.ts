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
  razor: ['split', null, null, null, null],
  slip: ['slip', null, null, null, null],
  brush: ['paint', null, 'paint', null, null],
  text: [null, null, 'text', null, null],
};

test('the four toolbar tools each have one keymap action, and every action maps back', () => {
  assert.equal(TOOL_IDS.length, 4, 'razor, slip, brush, text: the six others left the toolbar on 2026-12-21');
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
  /* the pointer is the default mode, not a pick: A / V, U, ⇧A, ⇧B, H and ⇧R no longer switch tools */
  assert.equal(toolOfAction('select-mode'), null);
  for (const retired of ['pen-mode', 'track-mode', 'ripple-mode', 'hand-mode', 'shape-mode'] as const) {
    assert.equal(toolOfAction(retired), null, `${retired} is off the toolbar`);
  }
});

test('all three schemes give every toolbar tool a key, with no key used twice', () => {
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

test('the retired keys stay bound in every scheme, they just no longer pick a tool', () => {
  const of = schemeKeymap('openfilm', false);
  const key = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), of, false);
  assert.equal(key('a'), 'select-mode');
  assert.equal(key('v'), 'select-mode');
  assert.equal(key('b'), 'split-mode');
  assert.equal(key('y'), 'slip-mode');
  assert.equal(key('t'), 'text-mode');
  assert.equal(key('r'), 'brush-mode');
  /* kept so a custom scheme can still rebind them */
  assert.equal(key('a', { shiftKey: true }), 'track-mode');
  assert.equal(key('b', { shiftKey: true }), 'ripple-mode');
  assert.equal(key('h'), 'hand-mode');
  assert.equal(key('r', { shiftKey: true }), 'shape-mode');
  assert.equal(key('u'), 'pen-mode');
});

test('Premiere and FCP keep their own razor, select and the retired tool keys', () => {
  const premiere = schemeKeymap('premiere', false);
  const pk = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), premiere, false);
  assert.equal(pk('c'), 'split-mode', 'Premiere\'s C stays the razor');
  assert.equal(pk('v'), 'select-mode', 'Premiere\'s V stays select');
  assert.equal(pk('y'), 'slip-mode');
  assert.equal(pk('t'), 'text-mode');
  assert.equal(pk('a'), 'track-mode', 'retired, still bound');

  const fcp = schemeKeymap('fcp', false);
  const fk = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), fcp, false);
  assert.equal(fk('b'), 'split-mode', 'the blade stays B');
  assert.equal(fk('a'), 'select-mode', 'FCP\'s A stays select');
  assert.equal(fk('t', { shiftKey: true }), 'text-mode');
  assert.equal(fk('y'), 'slip-mode');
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

test('razor, slip and text never fall back to move', () => {
  for (const tool of ['razor', 'slip', 'text'] as const) {
    for (const hit of HITS) assert.notEqual(toolGesture(tool, hit), 'move', `${tool} × ${hit}`);
  }
  assert.equal(toolGesture('razor', 'clip-body'), 'split');
  assert.equal(toolGesture('slip', 'clip-body'), 'slip');
  assert.equal(toolGesture('text', 'lane-empty'), 'text');
});

test('text acts only on empty lanes', () => {
  for (const hit of HITS) {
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

test('nextTool cycles the toolbar tools, and the pointer picks the first of them', () => {
  const available = availableTools({ split: true, brush: true, text: true });
  assert.deepEqual(available, TOOL_IDS);
  assert.equal(nextTool('select', available), 'razor', 'from the pointer the button picks the first tool');
  assert.equal(nextTool('razor', available), 'slip');
  assert.equal(nextTool('text', available), 'razor', 'and wraps');
  assert.deepEqual(availableTools({ split: true }), ['razor', 'slip'], 'slip needs no callback');
  assert.equal(nextTool('slip', availableTools({ split: true })), 'razor');
  assert.deepEqual(nextTool('select', []), 'select', 'no tools: stay put');
});

test('a vanished capability returns the state to the pointer', () => {
  const before = availableTools({ brush: true, text: true });
  const after = availableTools({ brush: false, text: false });
  assert.ok(before.includes('brush') && before.includes('text'));
  for (const gone of ['brush', 'text'] as const) {
    assert.ok(!after.includes(gone));
    assert.equal(nextTool(gone, after), 'select');
  }
});

test('tools that need a callback are unavailable until the host provides it', () => {
  assert.deepEqual(availableTools(), ['slip'], 'the razor needs onSplit, the brush onBrushPlace, text a caption track');
  assert.deepEqual(availableTools({ split: true, brush: true, text: true }), TOOL_IDS);
});

test('each tool has its own cursor and scope hint key', () => {
  assert.equal(new Set(TOOL_IDS.map(cursorOf)).size >= 3, true);
  assert.equal(new Set(TOOL_IDS.map(toolScopeKey)).size, TOOL_IDS.length);
  for (const tool of TOOL_IDS) {
    assert.ok(cursorOf(tool).length > 0, `${tool}: a cursor`);
    assert.match(toolScopeKey(tool), /^timeline\.toolScope/);
  }
  assert.equal(cursorOf('select'), 'default', 'the pointer keeps the arrow');
  assert.equal(toolScopeKey('select'), 'timeline.toolScopeSelect');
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
