// @ts-check
/**
 * The shared budget and queue (src/task-budget.mjs): a permit only when both video and system memory fit, foreground
 * before background, the order people asked in within one priority, and hot models kept inside the same budget with an
 * LRU that never touches a running task. Time is injected, so nothing here waits.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createScheduler, FOREGROUND_KINDS, normalizePriority } from './task-budget.mjs';

const CHINESE = /[\u4e00-\u9fff]/;

test('a task that fits starts at once; one that does not waits with a readable reason', () => {
  let clock = 1000;
  const scheduler = createScheduler({ totalVramGb: 12, totalRamMb: 32000, now: () => clock });
  const first = scheduler.acquire({ id: 'a', kind: 'cutout', vramGb: 8, ramMb: 8000 });
  assert.equal(first.ok, true);
  assert.equal(first.permit.id, 'a');
  assert.equal(first.permit.priority, 1, 'a cutout is foreground');
  assert.equal(first.permit.startedAt, 1000);

  const snapshot = scheduler.snapshot();
  assert.equal(snapshot.active.length, 1);
  assert.equal(snapshot.usedVramGb, 8);
  assert.equal(snapshot.usedRamMb, 8000);
  assert.equal(snapshot.freeVramGb, 4);
  assert.equal(snapshot.freeRamMb, 24000);

  const second = scheduler.acquire({ id: 'b', kind: 'batch', vramGb: 8, ramMb: 8000 });
  assert.equal(second.ok, false);
  assert.equal(second.queued, true);
  assert.equal(second.position, 1);
  assert.match(second.reason, CHINESE);
  assert.match(second.reason, /显存/);
  assert.equal(scheduler.snapshot().active.length, 1, 'nothing is loaded beside it');
});

test('release returns the memory and drain starts what now fits', () => {
  let clock = 1000;
  const scheduler = createScheduler({ totalVramGb: 12, totalRamMb: 32000, now: () => clock });
  scheduler.acquire({ id: 'a', kind: 'cutout', vramGb: 8, ramMb: 8000 });
  scheduler.acquire({ id: 'b', kind: 'batch', vramGb: 8, ramMb: 8000 });
  assert.equal(scheduler.drain().length, 0, 'the first task has not ended yet');

  clock = 5000;
  assert.equal(scheduler.release('a'), true);
  assert.equal(scheduler.release('a'), false, 'releasing twice is harmless but not true');
  const started = scheduler.drain();
  assert.equal(started.length, 1);
  assert.equal(started[0].id, 'b');
  assert.equal(started[0].startedAt, 5000);
  assert.deepEqual(scheduler.snapshot().queued, []);
});

test('foreground jumps ahead of a waiting background batch, and starts first after a release', () => {
  const scheduler = createScheduler({ totalVramGb: 8, totalRamMb: 32000, now: () => 0 });
  scheduler.acquire({ id: 'big', kind: 'batch', vramGb: 8, ramMb: 8000 });

  const background = scheduler.acquire({ id: 'bg', kind: 'batch', vramGb: 4, ramMb: 4000 });
  assert.equal(background.position, 1);
  const foreground = scheduler.acquire({ id: 'fg', kind: 'tts', vramGb: 4, ramMb: 4000 });
  assert.equal(foreground.queued, true);
  assert.equal(foreground.position, 1, 'the audition is ahead of the batch');
  assert.equal(scheduler.snapshot().queued.map((one) => one.id).join(','), 'fg,bg');

  scheduler.release('big');
  assert.deepEqual(scheduler.drain().map((one) => one.id), ['fg', 'bg']);
});

test('within one priority the order asked in is kept', () => {
  const scheduler = createScheduler({ totalVramGb: 4, totalRamMb: 16000, now: () => 0 });
  scheduler.acquire({ id: 'running', kind: 'batch', vramGb: 4, ramMb: 4000 });
  scheduler.acquire({ id: 'first', kind: 'batch', vramGb: 4, ramMb: 4000 });
  const second = scheduler.acquire({ id: 'second', kind: 'batch', vramGb: 4, ramMb: 4000 });
  assert.equal(second.position, 2);

  scheduler.cancel('running');
  assert.deepEqual(scheduler.drain().map((one) => one.id), ['first'], 'the queue stops at the first that fits');
  scheduler.release('first');
  assert.deepEqual(scheduler.drain().map((one) => one.id), ['second']);
});

test('system memory alone can hold a task back', () => {
  const scheduler = createScheduler({ totalVramGb: 24, totalRamMb: 8000, now: () => 0 });
  scheduler.acquire({ id: 'asr', kind: 'asr', vramGb: 0, ramMb: 6000 });
  const blocked = scheduler.acquire({ id: 'sfx', kind: 'sfx', vramGb: 0, ramMb: 4000 });
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /内存不足/);
  assert.match(blocked.reason, CHINESE);
});

test('an amount larger than the whole budget never starts', () => {
  const scheduler = createScheduler({ totalVramGb: 0, totalRamMb: 0, now: () => 0 });
  const one = scheduler.acquire({ id: 'one', vramGb: 1 });
  assert.equal(one.queued, true);
  assert.match(one.reason, CHINESE);
  assert.deepEqual(scheduler.drain(), []);
  assert.equal(scheduler.snapshot().active.length, 0);
});

test('cancel removes a waiting task or frees a running one; a missing id is false', () => {
  const scheduler = createScheduler({ totalVramGb: 4, totalRamMb: 16000, now: () => 0 });
  scheduler.acquire({ id: 'running', kind: 'batch', vramGb: 4, ramMb: 4000 });
  scheduler.acquire({ id: 'waiting', kind: 'batch', vramGb: 4, ramMb: 4000 });
  assert.equal(scheduler.cancel('waiting'), true);
  assert.deepEqual(scheduler.snapshot().queued, []);
  assert.equal(scheduler.cancel('running'), true);
  assert.equal(scheduler.snapshot().usedVramGb, 0);
  assert.equal(scheduler.cancel('never'), false);
  assert.equal(scheduler.cancel(undefined), false);
});

test('the same id cannot be loaded or queued twice', () => {
  const scheduler = createScheduler({ totalVramGb: 4, totalRamMb: 16000, now: () => 0 });
  scheduler.acquire({ id: 'a', kind: 'batch', vramGb: 4, ramMb: 4000 });
  const again = scheduler.acquire({ id: 'a', kind: 'batch', vramGb: 1, ramMb: 1000 });
  assert.equal(again.ok, false);
  assert.equal(again.queued, false);
  assert.match(again.reason, CHINESE);

  scheduler.acquire({ id: 'b', kind: 'batch', vramGb: 4, ramMb: 4000 });
  const waitingAgain = scheduler.acquire({ id: 'b', kind: 'batch', vramGb: 1, ramMb: 1000 });
  assert.equal(waitingAgain.queued, true);
  assert.equal(waitingAgain.position, 1);
});

test('a priority can be named, and a kind can imply it', () => {
  assert.equal(normalizePriority('foreground', 'batch'), 1);
  assert.equal(normalizePriority('background', 'cutout'), 0);
  assert.equal(normalizePriority(undefined, 'tts'), 1);
  assert.equal(normalizePriority(undefined, 'sfx'), 0);
  assert.equal(normalizePriority(2, 'batch'), 1);
  assert.equal(normalizePriority(-1, 'tts'), 0);
  assert.ok(FOREGROUND_KINDS.has('cutout'));
  assert.ok(!FOREGROUND_KINDS.has('batch'));
});

test('hot models stay inside the budget and LRU pushes the oldest idle one out', () => {
  let clock = 0;
  const scheduler = createScheduler({ totalVramGb: 12, totalRamMb: 32000, now: () => clock });
  assert.deepEqual(scheduler.markHot({ id: 'm1', vramGb: 4, ramMb: 2000 }), { ok: true, evicted: [] });
  clock = 100;
  scheduler.markHot({ id: 'm2', vramGb: 4, ramMb: 2000 });
  clock = 200;
  scheduler.markHot({ id: 'm3', vramGb: 4, ramMb: 2000 });
  assert.equal(scheduler.hotModels().length, 3);

  clock = 300;
  const fourth = scheduler.markHot({ id: 'm4', vramGb: 4, ramMb: 2000 });
  assert.equal(fourth.ok, true);
  assert.deepEqual(fourth.evicted, ['m1']);
  assert.deepEqual(scheduler.hotModels().map((one) => one.id).sort(), ['m2', 'm3', 'm4']);
});

test('a model a running task is using is never evicted to make room', () => {
  const scheduler = createScheduler({ totalVramGb: 8, totalRamMb: 32000, now: () => 0 });
  scheduler.acquire({ id: 'm1', kind: 'batch', vramGb: 4, ramMb: 4000 });
  scheduler.acquire({ id: 'm2', kind: 'batch', vramGb: 4, ramMb: 4000 });
  scheduler.markHot({ id: 'm1', vramGb: 4 });
  scheduler.markHot({ id: 'm2', vramGb: 4 });

  const refused = scheduler.markHot({ id: 'm3', vramGb: 4 });
  assert.equal(refused.ok, false);
  assert.match(refused.reason ?? '', CHINESE);
  assert.deepEqual(scheduler.hotModels().map((one) => one.id).sort(), ['m1', 'm2'], 'the set is unchanged');
});

test('evictIdle names the untouched models and skips those in use', () => {
  let clock = 0;
  const scheduler = createScheduler({ totalVramGb: 24, totalRamMb: 32000, now: () => clock });
  scheduler.markHot({ id: 'busy', vramGb: 4 });
  scheduler.acquire({ id: 'busy', kind: 'batch', vramGb: 4, ramMb: 4000 });
  clock = 100;
  scheduler.markHot({ id: 'warm', vramGb: 4 });
  clock = 200;
  scheduler.markHot({ id: 'used', vramGb: 4 });
  clock = 900;
  scheduler.touch('used');

  clock = 5000;
  assert.deepEqual(scheduler.evictIdle(5000, 4200), ['warm']);
  assert.deepEqual(scheduler.hotModels().map((one) => one.id).sort(), ['busy', 'used']);
  assert.deepEqual(scheduler.evictIdle(() => 5001, 4200), [], 'nothing else has been idle that long');
});

test('a hot model larger than the whole budget is refused without disturbing the others', () => {
  const scheduler = createScheduler({ totalVramGb: 12, totalRamMb: 32000, now: () => 0 });
  scheduler.markHot({ id: 'kept', vramGb: 4 });
  const tooBig = scheduler.markHot({ id: 'huge', vramGb: 16 });
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.reason ?? '', CHINESE);
  assert.deepEqual(scheduler.hotModels().map((one) => one.id), ['kept']);
  assert.equal(scheduler.markHot({ id: '' }).ok, false);
});

test('a permit can release itself, and snapshot reports the queue it sees', () => {
  const scheduler = createScheduler({ totalVramGb: 4, totalRamMb: 16000, now: () => 0 });
  const first = scheduler.acquire({ id: 'a', vramGb: 4, ramMb: 4000 });
  assert.equal(first.ok, true);
  scheduler.acquire({ id: 'b', vramGb: 4, ramMb: 4000 });
  assert.equal(first.permit.release(), true);
  const snapshot = scheduler.snapshot();
  assert.equal(snapshot.usedVramGb, 0);
  assert.deepEqual(snapshot.queued.map((one) => one.position), [1]);
  assert.deepEqual(snapshot.hot, []);
});
