import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BATCH, createTaskTable, deriveBatch, seedOf } from './tasks.mjs';

const ask = { channel: /** @type {const} */ ('local-comfyui'), workflowId: 'krea2', projectId: 'p1' };

test('a task is made queued, with nothing made up about how far it is', () => {
  const tasks = createTaskTable({ id: () => 't1', now: () => 1000 });
  const { fresh, task } = tasks.create(ask);
  assert.equal(fresh, true);
  assert.deepEqual(task, { taskId: 't1', state: 'queued', channel: 'local-comfyui', workflowId: 'krea2', projectId: 'p1', progress: null, stage: null, at: 1000 });
  assert.deepEqual(tasks.get('t1'), task);
  assert.deepEqual(tasks.get('nope'), null);
});

test('a task only goes forwards: queued, preparing, running, then one of the ends', () => {
  const tasks = createTaskTable({ id: () => 't1' });
  tasks.create(ask);
  assert.equal(tasks.update('t1', { state: 'running' }).ok, true, 'a short run may skip a stage');
  assert.deepEqual(tasks.update('t1', { state: 'preparing' }), { ok: false, code: 'bad-transition', task: tasks.get('t1') }, 'never back');
  assert.equal(tasks.update('t1', { state: 'queued' }).code, 'bad-transition');
  assert.equal(tasks.update('t1', { state: 'finished' }).code, 'bad-state', 'not a state at all');
  assert.equal(tasks.get('t1')?.state, 'running');
  assert.equal(tasks.update('t1', { state: 'done' }).ok, true);
  assert.equal(tasks.get('t1')?.state, 'done');
  assert.equal(typeof tasks.get('t1')?.endedAt, 'number', 'an end is stamped');
  for (const state of ['running', 'failed', 'canceled', 'timeout', 'done']) {
    assert.equal(tasks.update('t1', { state }).ok, false, `an ended task stays ended (${state})`);
  }
  assert.equal(tasks.update('t1', { progress: 50 }).code, 'bad-transition', 'nor its progress');
  assert.equal(tasks.update('nope', { state: 'done' }).code, 'no-task');
  assert.equal(tasks.get('t1')?.state, 'done');
});

test('what is told of a task is kept in shape; what is not is left out', () => {
  const tasks = createTaskTable({ id: () => 't1' });
  tasks.create(ask);
  const told = tasks.update('t1', { state: 'running', progress: 42, stage: 'sampling', resultPaths: ['assets/image/a.png', 7, ''], error: '   ' });
  assert.equal(told.ok, true);
  assert.deepEqual(told.ok && told.task, { ...tasks.get('t1'), state: 'running', progress: 42, stage: 'sampling', resultPaths: ['assets/image/a.png'] });
  const junk = tasks.update('t1', { progress: 'half', stage: 7, resultPaths: 'assets', error: 42 });
  assert.deepEqual(junk.ok && junk.task, told.ok && told.task, 'nothing of it was taken');
  assert.equal(tasks.update('t1', { progress: null, stage: null }).ok && tasks.get('t1')?.progress, null, 'null is a value: not sampling');
  assert.equal(tasks.update('t1', { error: 'ComfyUI said no' }).ok && tasks.get('t1')?.error, 'ComfyUI said no');
});

test('the same request asked twice makes no second task while the first is unfinished', () => {
  let n = 0;
  const tasks = createTaskTable({ id: () => `t${++n}` });
  const first = tasks.create({ ...ask, key: 'k1' });
  const second = tasks.create({ ...ask, key: 'k1' });
  assert.equal(first.fresh, true);
  assert.equal(second.fresh, false);
  assert.equal(second.task.taskId, first.task.taskId);
  assert.equal(tasks.size(), 1);
  tasks.update(first.task.taskId, { state: 'failed' });
  const third = tasks.create({ ...ask, key: 'k1' });
  assert.equal(third.fresh, true, 'once it is over, the key is free');
  assert.equal(tasks.size(), 2);
  assert.equal(tasks.create({ ...ask, key: 'k2' }).fresh, true, 'another key is another task');
});

test("a project's tasks are listed newest first, and only that project's", () => {
  let at = 0;
  let n = 0;
  const tasks = createTaskTable({ id: () => `t${++n}`, now: () => ++at });
  tasks.create({ ...ask, projectId: 'p1' });
  tasks.create({ ...ask, projectId: 'p2' });
  tasks.create({ ...ask, projectId: 'p1' });
  assert.deepEqual(tasks.list('p1').map((one) => one.taskId), ['t3', 't1']);
  assert.deepEqual(tasks.list('p2').map((one) => one.taskId), ['t2']);
  assert.equal(tasks.list().length, 3);
  assert.equal(tasks.list('p3').length, 0);
});

test('a batch derives its seeds as seed + i * seedStep * size, and one key for each task', () => {
  const batch = deriveBatch({ fingerprint: 'fp', size: 3, seed: 100, seedStep: 2 });
  assert.deepEqual([batch.size, batch.seed, batch.seedStep], [3, 100, 2]);
  assert.deepEqual([0, 1, 2].map((i) => seedOf(batch, i)), [100, 106, 112]);
  assert.equal(new Set(batch.keys).size, 3, 'a key each');
  assert.deepEqual(deriveBatch({ fingerprint: 'fp', size: 3, seed: 100, seedStep: 2 }), batch, 'the same request is the same batch');
  assert.notDeepEqual(deriveBatch({ fingerprint: 'other', size: 3, seed: 100, seedStep: 2 }).keys, batch.keys, 'another request is another batch');
});

test('a batch is from one to sixteen tasks; a seed that is not given is drawn once', () => {
  assert.equal(deriveBatch({ fingerprint: 'fp' }).size, 1);
  assert.equal(deriveBatch({ fingerprint: 'fp', size: 0 }).size, 1);
  assert.equal(deriveBatch({ fingerprint: 'fp', size: -4 }).size, 1);
  assert.equal(deriveBatch({ fingerprint: 'fp', size: 500 }).size, MAX_BATCH);
  assert.equal(deriveBatch({ fingerprint: 'fp', size: 'many' }).size, 1);
  assert.equal(deriveBatch({ fingerprint: 'fp', seed: -1 }).seed >= 0, true);
  assert.equal(deriveBatch({ fingerprint: 'fp', seed: 12.9 }).seed, 12);
  assert.equal(deriveBatch({ fingerprint: 'fp', seed: 5, seedStep: 0 }).seedStep, 1);
  assert.equal(deriveBatch({ fingerprint: 'fp', seed: 5, seedStep: 3.7 }).seedStep, 3);
});
