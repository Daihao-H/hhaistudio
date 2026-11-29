import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryBank, TrackSession } from './tracking-session.mjs';

const shots = [
  { from: 0, to: 12, start: 0, end: 1 },
  { from: 12, to: 24, start: 1, end: 2 },
];
const session = (options = {}) => new TrackSession({ shots, ...options });

test('the memory bank keeps the newest frames, seven by default', () => {
  const bank = new MemoryBank();
  assert.equal(bank.limit, 7);
  for (let frame = 0; frame < 9; frame += 1) bank.add({ frame });
  assert.equal(bank.size, 7);
  assert.deepEqual(bank.frames.map((entry) => entry.frame), [2, 3, 4, 5, 6, 7, 8]);
  bank.clear();
  assert.equal(bank.size, 0);
});

test('inside a shot the run carries its memory on', () => {
  const run = session();
  assert.deepEqual(run.beginFrame(0), { frame: 0, shot: 0, boundary: false, reset: false, action: 'keep', prompt: null });
  assert.equal(run.remember({ frame: 0 }), true);
  assert.deepEqual(run.beginFrame(5), { frame: 5, shot: 0, boundary: false, reset: false, action: 'keep', prompt: null });
});

test('a cut clears the memory and pauses for the new shot’s name', () => {
  const run = session();
  run.beginFrame(0);
  run.remember({ frame: 0 });
  run.remember({ frame: 1 });
  assert.equal(run.memory.size, 2);

  const cut = run.beginFrame(12);
  assert.deepEqual(cut, { frame: 12, shot: 1, boundary: true, reset: true, action: 'pause', prompt: null });
  assert.equal(run.memory.size, 0, 'the old picture’s memory is gone');
  assert.equal(run.resets, 1);
  assert.equal(run.pending, true);
  assert.equal(run.remember({ frame: 12 }), false, 'nothing is remembered while the run waits');

  assert.deepEqual(run.beginFrame(13), { frame: 13, shot: 1, boundary: false, reset: false, action: 'pause', prompt: null });
});

test('a confirmed prompt starts the new shot, and the run goes on', () => {
  const run = session();
  run.beginFrame(0);
  run.beginFrame(12);
  const started = run.confirmPrompt(12, { mode: 'person+held' });
  assert.deepEqual(started, { frame: 12, shot: 1, boundary: false, reset: false, action: 'continue', prompt: { mode: 'person+held' } });
  assert.equal(run.pending, false);
  assert.equal(run.remember({ frame: 12 }), true);
  assert.equal(run.memory.size, 1);
  assert.equal(run.beginFrame(13).action, 'keep');
});

test('the continue policy re-applies the last prompt on the new shot’s first frame', () => {
  const run = session({ policy: 'continue' });
  run.confirmPrompt(0, { mode: 'person-only' });
  run.remember({ frame: 0 });
  const cut = run.beginFrame(12);
  assert.deepEqual(cut, { frame: 12, shot: 1, boundary: true, reset: true, action: 'continue', prompt: { mode: 'person-only' } });
  assert.equal(run.memory.size, 0);
  assert.equal(run.pending, false);
  assert.equal(run.remember({ frame: 12 }), true);
});

test('a cut back to an earlier shot resets just the same', () => {
  const run = session();
  run.beginFrame(0);
  run.beginFrame(12);
  run.confirmPrompt(12);
  const back = run.beginFrame(4);
  assert.equal(back.shot, 0);
  assert.equal(back.reset, true);
  assert.equal(back.action, 'pause');
  assert.equal(run.resets, 2);
});

test('shots are checked before they are used', () => {
  assert.throws(() => new TrackSession({ shots: [] }), /at least one shot/);
  assert.throws(() => new TrackSession({ shots: [{ from: 4, to: 4 }] }), /to above from/);
  assert.throws(() => new TrackSession({ shots, policy: 'stop' }), /pause.*continue/);
  const run = session();
  assert.equal(run.shotAt(-3), 0);
  assert.equal(run.shotAt(11.9), 0);
  assert.equal(run.shotAt(12), 1);
  assert.equal(run.shotAt(100), 1);
});
