import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentCursorQueue, clampCount, cursorLabel, DEFAULT_CURSORS, MAX_CURSORS, MIN_CURSORS,
  type CursorSettings,
} from './agent-cursors.ts';
import type { AgentShadowEvent, ShadowTool } from './agent-shadow.ts';

const on: CursorSettings = { enabled: true, count: 3 };
const off: CursorSettings = { enabled: false, count: 3 };

const write = (callId: string, content = '<section></section>'): AgentShadowEvent => ({
  kind: 'tool', turnId: 't1', callId, seq: 1, tool: 'write', file: '/p/film.html', write: { content },
});
const edit = (callId: string): AgentShadowEvent => ({
  kind: 'tool', turnId: 't1', callId, seq: 2, tool: 'edit', file: '/p/film.html',
  edit: { oldText: 'a', newText: 'b' },
});
const start: AgentShadowEvent = { kind: 'turn-start', turnId: 't1', cwd: '/p', seq: 0 };
const end: AgentShadowEvent = { kind: 'turn-end', turnId: 't1', ok: true, seq: 9 };

test('clampCount bounds the count to 1..6 and falls back on NaN', () => {
  assert.equal(clampCount(0), MIN_CURSORS);
  assert.equal(clampCount(99), MAX_CURSORS);
  assert.equal(clampCount(3.7), 4);
  assert.equal(clampCount(Number.NaN), DEFAULT_CURSORS);
});

test('cursorLabel names the write and the edit batch', () => {
  assert.equal(cursorLabel({ tool: 'write', file: 'f', write: { content: '' } }), 'write');
  assert.equal(cursorLabel({ tool: 'edit', file: 'f', edit: { oldText: 'a', newText: 'b' } }), 'edit');
  const multi: ShadowTool = { tool: 'multiedit', file: 'f', edits: [
    { oldText: 'a', newText: 'b' }, { oldText: 'c', newText: 'd' },
  ] };
  assert.equal(cursorLabel(multi), 'edit ×2');
});

test('a tool event starts one cursor on the next free worker', () => {
  let now = 1000;
  const q = new AgentCursorQueue(() => now);
  q.push(start, on);
  const first = q.push(write('c1'), on);
  assert.equal(first.length, 1);
  assert.equal(first[0].phase, 'begin');
  assert.equal(first[0].worker, 0);
  assert.equal(first[0].label, 'write');

  now += 100;
  const second = q.push(edit('c2'), on);
  assert.equal(second.length, 1);
  assert.equal(second[0].worker, 1);
});

test('frames walk begin -> land -> end and emit end exactly once', () => {
  let now = 0;
  const q = new AgentCursorQueue(() => now);
  q.push(start, on);
  q.push(write('c1'), on);

  const early = q.frames(now + 390, 1000, on);
  assert.equal(early[0].phase, 'begin');
  assert.ok(early[0].progress > 0.4 && early[0].progress < 0.6);

  const landed = q.frames(now + 800, 1000, on);
  assert.equal(landed[0].phase, 'land');

  const done = q.frames(now + 1100, 1000, on);
  assert.equal(done.length, 1);
  assert.equal(done[0].phase, 'end');

  assert.equal(q.frames(now + 1200, 1000, on).length, 0);
});

test('the count caps live cursors and the oldest is replaced', () => {
  let now = 0;
  const q = new AgentCursorQueue(() => now);
  const two: CursorSettings = { enabled: true, count: 2 };
  q.push(start, two);
  q.push(write('c1'), two);
  now += 10;
  q.push(write('c2'), two);
  now += 10;
  const third = q.push(write('c3'), two);
  assert.equal(third.length, 1);
  const frames = q.frames(now, 1000, two);
  assert.equal(frames.length, 2);
  assert.equal(new Set(frames.map((f) => f.worker)).size, 2);
});

test('turn-end drains all cursors; later events are ignored until a new turn', () => {
  let now = 0;
  const q = new AgentCursorQueue(() => now);
  q.push(start, on);
  q.push(write('c1'), on);
  q.push(edit('c2'), on);
  const drained = q.push(end, on);
  assert.equal(drained.length, 2);
  assert.ok(drained.every((f) => f.phase === 'end'));
  assert.equal(q.push(write('c3'), on).length, 0);
  assert.equal(q.frames(now, 1000, on).length, 0);
});

test('disabled settings produce no cursors and clear what was there', () => {
  let now = 0;
  const q = new AgentCursorQueue(() => now);
  q.push(start, on);
  q.push(write('c1'), on);
  assert.equal(q.push(edit('c2'), off).length, 0);
  assert.equal(q.frames(now, 1000, off).length, 0);
});
