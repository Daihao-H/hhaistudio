import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentShadowTap, applyShadowTool, toolFromUpdate } from './agent-shadow.ts';

const FILM = '/projects/one/film.html';

const write = (text: string, toolCallId = 'c1') => ({
  sessionUpdate: 'tool_call',
  toolCallId,
  title: 'Write film.html',
  kind: 'edit',
  rawInput: { file_path: FILM, content: text },
});

const edit = (oldText: string, newText: string, toolCallId = 'c2') => ({
  sessionUpdate: 'tool_call',
  toolCallId,
  title: 'Edit film.html',
  kind: 'edit',
  rawInput: { file_path: FILM, old_string: oldText, new_string: newText },
});

const multi = (edits: Array<{ oldText: string; newText: string }>, toolCallId = 'c3') => ({
  sessionUpdate: 'tool_call',
  toolCallId,
  title: 'MultiEdit film.html',
  kind: 'edit',
  rawInput: { file_path: FILM, edits },
});

test('a Write starts the text and an Edit applies on that baseline', () => {
  const first = toolFromUpdate(write('<section><iframe src="a.html"></iframe></section>'));
  assert.ok(first);
  assert.equal(first.tool, 'write');
  const started = applyShadowTool(null, first);
  assert.ok(!('discard' in started));
  assert.equal(started.stale, false);

  const next = toolFromUpdate(edit('a.html', 'b.html'));
  assert.ok(next);
  const applied = applyShadowTool(started.text, next);
  assert.ok(!('discard' in applied));
  assert.equal(applied.text, '<section><iframe src="b.html"></iframe></section>');
});

test('an Edit without a baseline is discarded, not applied to an empty film', () => {
  const next = toolFromUpdate(edit('a.html', 'b.html'))!;
  assert.deepEqual(applyShadowTool(null, next), { discard: true });
});

test('an Edit whose old text is gone keeps the last frame and says it is stale', () => {
  const next = toolFromUpdate(edit('missing', 'b.html'))!;
  const applied = applyShadowTool('<section>a.html</section>', next);
  assert.ok(!('discard' in applied));
  assert.equal(applied.text, '<section>a.html</section>');
  assert.equal(applied.stale, true);
});

test('a MultiEdit applies in order; one step that cannot apply drops the whole call', () => {
  const good = toolFromUpdate(multi([{ oldText: 'a', newText: 'b' }, { oldText: 'b', newText: 'c' }]))!;
  const applied = applyShadowTool('a', good);
  assert.ok(!('discard' in applied));
  assert.equal(applied.text, 'c');

  const bad = toolFromUpdate(multi([{ oldText: 'a', newText: 'b' }, { oldText: 'nope', newText: 'c' }]))!;
  assert.deepEqual(applyShadowTool('a', bad), { discard: true });
});

test('only writes of film.html are shadow events', () => {
  const other = { ...write('x'), rawInput: { file_path: '/projects/one/page.html', content: 'x' } };
  assert.equal(toolFromUpdate(other), null);
  const noFile = { ...write('x'), title: 'Write page.html', rawInput: { content: 'x' } };
  assert.equal(toolFromUpdate(noFile), null);
});

test('a turn-start is sent once, seq grows, a repeated call id is sent once, and turn-end closes it', () => {
  let cwd = '/projects/one';
  const tap = new AgentShadowTap(() => cwd);
  const events = [
    ...tap.push({ key: 'k', kind: 'update', update: write('<section>a</section>', 'c1') }),
    ...tap.push({ key: 'k', kind: 'update', update: write('<section>a</section>', 'c1') }),
    ...tap.push({ key: 'k', kind: 'update', update: edit('a', 'b', 'c2') }),
  ];
  assert.deepEqual(events.map((e) => e.kind), ['turn-start', 'tool', 'tool']);
  assert.equal(new Set(events.map((e) => e.seq)).size, events.length);
  assert.deepEqual(tap.snapshot(), {
    kind: 'turn-start', turnId: events[0].turnId, cwd, seq: events.at(-1)!.seq, snapshot: '<section>b</section>',
  });
  const end = tap.push({ key: 'k', kind: 'done', ok: true });
  assert.equal(end[0].kind, 'turn-end');
  assert.equal(tap.snapshot(), null);
});

test('a page that arrives mid-turn gets the full snapshot and can apply the next Edit', () => {
  const tap = new AgentShadowTap(() => '/projects/one');
  tap.push({ key: 'k', kind: 'update', update: write('<section>one</section>', 'c1') });
  tap.push({ key: 'k', kind: 'update', update: edit('one', 'two', 'c2') });
  const snapshot = tap.snapshot();
  assert.ok(snapshot && snapshot.kind === 'turn-start');
  assert.equal(snapshot.snapshot, '<section>two</section>');
  const next = toolFromUpdate(edit('two', 'three', 'c3'))!;
  const applied = applyShadowTool(snapshot.snapshot!, next);
  assert.ok(!('discard' in applied));
  assert.equal(applied.text, '<section>three</section>');
});

test('a page with no project hears nothing', () => {
  const tap = new AgentShadowTap(() => null);
  assert.deepEqual(tap.push({ key: 'k', kind: 'update', update: write('x') }), []);
  assert.equal(tap.snapshot(), null);
});

test('a new turn starts again after one ended, and the tap keeps no text for it on its own', () => {
  const tap = new AgentShadowTap(() => '/projects/one');
  tap.push({ key: 'k', kind: 'update', update: write('<section>a</section>', 'c1') });
  tap.push({ key: 'k', kind: 'done', ok: true });
  const events = tap.push({ key: 'k', kind: 'update', update: edit('a', 'b', 'c2') });
  /* the call is handed on; the page's own film.html is its baseline (use-film) */
  assert.deepEqual(events.map((e) => e.kind), ['turn-start', 'tool']);
  assert.equal(tap.snapshot(), null);
});
