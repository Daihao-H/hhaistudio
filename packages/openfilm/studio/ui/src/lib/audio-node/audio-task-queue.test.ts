import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AudioTaskQueue, clampConcurrency, DEFAULT_CONCURRENCY, MAX_CONCURRENCY, MIN_CONCURRENCY, taskErrorOf,
  type AudioTaskInput,
} from './audio-task-queue.ts';

/** A job whose finishing the test decides, so nothing depends on timing. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((ok, no) => { resolve = ok; reject = no; });
  return { promise, resolve, reject };
}

/** A queue that only moves when the test says so: every run waits on a gate. */
function gated() {
  const gates: ReturnType<typeof deferred<{ localPath: string }>>[] = [];
  const started: string[] = [];
  const queue = new AudioTaskQueue(() => 1_000);
  const submit = (label: string, extra: Partial<AudioTaskInput> = {}) => {
    const gate = deferred<{ localPath: string }>();
    gates.push(gate);
    const task = queue.submit({
      kind: 'generate', label, params: { label }, run: async (signal, progress) => {
        started.push(label);
        progress(0.5);
        if (signal.aborted) throw new Error('aborted');
        return gate.promise;
      },
      ...extra,
    });
    return { task, gate };
  };
  /* let every promise callback in the queue run before the test looks */
  const settle = () => new Promise<void>((ok) => { setImmediate(ok); });
  return { queue, submit, gates, started, settle };
}

test('task queue: submitting does not block, and a job is running only once a slot is free', async () => {
  const { queue, submit, started, settle } = gated();
  const a = submit('a');
  const b = submit('b');
  const c = submit('c');
  await settle();
  assert.deepEqual(started, ['a', 'b'], 'two slots are open by default');
  assert.equal(queue.get(a.task.id)?.state, 'running');
  assert.equal(queue.get(c.task.id)?.state, 'pending');
  assert.equal(queue.get(c.task.id)?.position, 0, 'the third waits behind nobody else');
  a.gate.resolve({ localPath: 'a.wav' });
  b.gate.resolve({ localPath: 'b.wav' });
  await settle();
  await settle();
  assert.equal(queue.get(a.task.id)?.state, 'done');
  assert.deepEqual(queue.get(a.task.id)?.result, { localPath: 'a.wav' });
  assert.equal(queue.get(c.task.id)?.state, 'running', 'the queued one took the slot it was waiting for');
  assert.equal(queue.get(c.task.id)?.position, -1);
});

test('task queue: progress is kept between 0 and 1 and stops once the job is over', async () => {
  const { queue, submit, settle } = gated();
  const a = submit('a');
  await settle();
  assert.equal(queue.get(a.task.id)?.progress, 0.5);
  a.gate.resolve({ localPath: 'a.wav' });
  await settle();
  await settle();
  assert.equal(queue.get(a.task.id)?.progress, 1);
});

test('task queue: a job that holds the card runs alone, and nothing else starts under it', async () => {
  const { queue, submit, started, settle } = gated();
  const card = submit('stem', { kind: 'stem', exclusive: true });
  const other = submit('gen');
  await settle();
  assert.deepEqual(started, ['stem'], 'the card job is running and the other one is not');
  assert.equal(queue.get(other.task.id)?.state, 'pending');
  card.gate.resolve({ localPath: 'stem.wav' });
  await settle();
  await settle();
  assert.deepEqual(started, ['stem', 'gen'], 'the ordinary job starts once the card is free');
});

test('task queue: a cancelled job that is waiting never runs', async () => {
  const { queue, submit, started, settle } = gated();
  submit('a');
  submit('b');
  const c = submit('c');
  await settle();
  assert.equal(queue.cancel(c.task.id), true);
  assert.equal(queue.get(c.task.id)?.state, 'canceled');
  assert.deepEqual(started, ['a', 'b'], 'a job cancelled while it waited was never started');
});

test('task queue: cancelling a running job signals it and leaves it cancelled when it settles', async () => {
  const { queue, submit, settle } = gated();
  const a = submit('a');
  await settle();
  assert.equal(queue.cancel(a.task.id), true);
  /* the run itself notices the signal and gives up */
  a.gate.reject(new Error('aborted'));
  await settle();
  await settle();
  assert.equal(queue.get(a.task.id)?.state, 'canceled');
  assert.equal(queue.get(a.task.id)?.error, undefined, 'a cancelled job is not a failed one');
});

test('task queue: a job that finishes after its cancellation is still cancelled', async () => {
  const { queue, submit, settle } = gated();
  const a = submit('a');
  await settle();
  queue.cancel(a.task.id);
  a.gate.resolve({ localPath: 'a.wav' });
  await settle();
  await settle();
  assert.equal(queue.get(a.task.id)?.state, 'canceled');
});

test('task queue: a failed job keeps its request and says why, and can be run again', async () => {
  const { queue, submit, settle } = gated();
  const a = submit('a');
  await settle();
  a.gate.reject(Object.assign(new Error('额度用完了'), { code: 'quota' }));
  await settle();
  await settle();
  const failed = queue.get(a.task.id);
  assert.equal(failed?.state, 'error');
  assert.deepEqual(failed?.error, { kind: 'quota', message: '额度用完了', retryable: true });
  assert.deepEqual(failed?.params, { label: 'a' }, 'what it was asked to do is kept for the retry');
  assert.equal(queue.retry(a.task.id), true);
  assert.equal(queue.get(a.task.id)?.state, 'running', 'the retry goes straight into a free slot');
});

test('task queue: only a failed or cancelled job can be run again', async () => {
  const { queue, submit, settle } = gated();
  const a = submit('a');
  await settle();
  assert.equal(queue.retry(a.task.id), false, 'a running job is not started twice');
  assert.equal(queue.retry('no-such-task'), false);
  a.gate.resolve({ localPath: 'a.wav' });
  await settle();
  await settle();
  assert.equal(queue.retry(a.task.id), false, 'a finished job is not run again from here');
});

test('task queue: a content-review refusal says it is not worth sending again unchanged', () => {
  assert.deepEqual(taskErrorOf(Object.assign(new Error('内容审核未通过'), { code: 'moderation' })),
    { kind: 'moderation', message: '内容审核未通过', retryable: false });
  assert.equal(taskErrorOf(Object.assign(new Error('密钥无效'), { code: 'auth' })).retryable, false);
  assert.equal(taskErrorOf(new Error('boom')).kind, 'unknown');
  assert.equal(taskErrorOf(new Error('boom')).retryable, true);
  assert.equal(taskErrorOf('a string').message, 'a string');
});

test('task queue: the same request is known to be in flight, so the button can refuse it', async () => {
  const { queue, submit, settle } = gated();
  submit('a');
  await settle();
  assert.equal(queue.isQueued('generate', { label: 'a' }), true);
  assert.equal(queue.isQueued('generate', { label: 'b' }), false);
  assert.equal(queue.isQueued('stem', { label: 'a' }), false, 'another kind of work is not the same request');
});

test('task queue: concurrency is kept between 1 and 4 and a change lets queued work in', async () => {
  const { queue, submit, started, settle } = gated();
  assert.equal(queue.getConcurrency(), DEFAULT_CONCURRENCY);
  submit('a');
  submit('b');
  submit('c');
  submit('d');
  submit('e');
  await settle();
  assert.deepEqual(started, ['a', 'b']);
  queue.setConcurrency(MAX_CONCURRENCY);
  await settle();
  assert.deepEqual(started, ['a', 'b', 'c', 'd']);
  assert.equal(clampConcurrency(0), MIN_CONCURRENCY);
  assert.equal(clampConcurrency(99), MAX_CONCURRENCY);
  assert.equal(clampConcurrency(Number.NaN), DEFAULT_CONCURRENCY);
  assert.equal(clampConcurrency(2.4), 2);
});

test('task queue: clearing finished work leaves what is still waiting or running', async () => {
  const { queue, submit, settle } = gated();
  const a = submit('a');
  submit('b');
  const c = submit('c');
  await settle();
  a.gate.resolve({ localPath: 'a.wav' });
  await settle();
  await settle();
  queue.clearFinished();
  assert.equal(queue.get(a.task.id), null);
  assert.ok(queue.get(c.task.id), 'the one still running is kept');
  assert.equal(queue.list().length, 2);
});

test('task queue: the newest job is listed first', async () => {
  const { queue, submit, settle } = gated();
  submit('a');
  submit('b');
  await settle();
  assert.deepEqual(queue.list().map((t) => t.label), ['b', 'a']);
});

test('task queue: a subscriber is told when anything changes and stops being told after unsubscribing', async () => {
  const { queue, submit, settle } = gated();
  let calls = 0;
  const off = queue.subscribe(() => { calls += 1; });
  const a = submit('a');
  await settle();
  assert.ok(calls > 0);
  const before = calls;
  a.gate.resolve({ localPath: 'a.wav' });
  await settle();
  await settle();
  assert.ok(calls > before, 'finishing a job tells the subscriber');
  off();
  const after = calls;
  queue.submit({ kind: 'generate', label: 'z', params: null, run: async () => ({}) });
  await settle();
  assert.equal(calls, after);
});
