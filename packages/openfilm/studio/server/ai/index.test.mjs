import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { readMade } from '../canvas-history.mjs';
import { HttpError } from '../http.mjs';
import { createAI } from './index.mjs';
import { seedOf } from './tasks.mjs';

/** A project folder, a folder outside it, and an AI module that tells what happens into `events`. */
const world = (/** @type {{ submit?: (run: any) => unknown, cancel?: (taskId: string) => unknown, project?: (id: string) => Promise<{ path: string } | null> }} */ o = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'of-ai-'));
  const outside = mkdtempSync(join(tmpdir(), 'of-ai-out-'));
  /** @type {any[]} */
  const events = [];
  const ai = createAI({
    emit: (at, event) => events.push({ at, ...event }),
    project: async (id) => (id === 'p1' ? { path: root } : null),
    ...o,
  });
  return { root, outside, events, ai, close: () => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); } };
};

const call = async (/** @type {ReturnType<typeof createAI>} */ ai, /** @type {string} */ method, /** @type {string | string[]} */ path, /** @type {unknown} */ body) => {
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { this.status = s; }, end(/** @type {string} */ b) { this.body = b; } };
  const url = Array.isArray(path) ? `/api/ai/${path.join('/')}` : `/api/ai/${path}`;
  const parts = Array.isArray(path) ? path : path.split('?')[0].split('/').filter(Boolean);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url });
  try {
    await ai.route(/** @type {any} */ (req), /** @type {any} */ (res), parts);
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra ?? {}) } };
    throw e;
  }
};

/** A prepared run of one image, and its token. */
const prepare = (/** @type {ReturnType<typeof createAI>} */ ai, /** @type {Record<string, unknown>} */ over = {}) =>
  call(ai, 'POST', 'workflows/krea2/prepare', { projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' }, ...over });
/** The moment the engine's promise chain has run. */
const settleMicrotasks = () => new Promise((done) => setTimeout(done, 0));

test('a run is prepared, confirmed once, and its tasks are told of as queued', async () => {
  const w = world();
  try {
    const before = Date.now();
    const ready = await prepare(w.ai, { options: { batchSize: 2, seed: 100, seedStep: 1 } });
    assert.equal(ready.status, 200);
    assert.match(ready.body.token, /^[0-9a-f]{64}$/);
    assert.ok(Math.abs(ready.body.expiresAt - before - 5 * 60 * 1000) < 5000, 'five minutes');
    assert.match(ready.body.inputsHash, /^[0-9a-f]{64}$/);
    assert.deepEqual({ size: ready.body.batch.size, seed: ready.body.batch.seed, seedStep: ready.body.batch.seedStep, keys: ready.body.batch.keys.length }, { size: 2, seed: 100, seedStep: 1, keys: 2 });
    assert.deepEqual([ready.body.cost, ready.body.warnings], [null, []], 'no cost is made up before the catalog is in');
    assert.deepEqual(w.events, [], 'nothing is made, and nothing is told, before the confirmation');

    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    assert.equal(made.status, 200);
    assert.equal(made.body.taskIds.length, 2);
    assert.equal(made.body.taskId, made.body.taskIds[0]);
    assert.deepEqual(w.events.map((one) => [one.at, one.type, one.task.state, one.task.workflowId, one.task.channel]), [
      [w.root, 'ai-task', 'queued', 'krea2', 'local-comfyui'], [w.root, 'ai-task', 'queued', 'krea2', 'local-comfyui'],
    ]);
    assert.deepEqual(w.events[0].task, { ...w.events[0].task, progress: null, stage: null, batch: made.body.batch });

    const again = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    assert.deepEqual([again.status, again.body.code], [410, 'token-unknown'], 'the token is spent');

    const listed = await call(w.ai, 'GET', 'tasks?projectId=p1');
    /* 列出来的是最新的在前（tasks.list 的契约），而 taskIds 是做出来的顺序：
       两者在同一毫秒里可能一样，跨一毫秒就反过来。所以这里比的是那两张卡，不比它们的先后。 */
    assert.deepEqual(
      listed.body.tasks.map((/** @type {any} */ one) => one.taskId).sort(),
      [...made.body.taskIds].sort(),
    );
    assert.equal((await call(w.ai, 'GET', `tasks/${made.body.taskId}`)).body.taskId, made.body.taskId);
    assert.deepEqual(await call(w.ai, 'GET', 'tasks/nope'), { status: 404, body: { error: 'no such task', code: 'no-task' } });
    assert.deepEqual((await call(w.ai, 'GET', 'tasks?projectId=p2')).body.tasks, []);
    assert.deepEqual((await call(w.ai, 'GET', 'nonsense')).body.code, 'no-such-api');
    assert.equal(w.ai.tokens.size(), 0);
  } finally { w.close(); }
});

test('what is confirmed must be what was prepared: the project, the tab, the inputs, the reference files, the workflow', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai, { refs: ['/pictures/a.png'] });
    const token = ready.body.token;
    const wrong = [
      { inputs: { prompt: 'a wolf' } },
      { refs: ['/pictures/b.png'] },
      { refs: [] },
      { tabId: 'tab-b' },
      { projectId: 'p2' },
      { workflowId: 'other' },
      { platform: 'runninghub-cn' },
    ];
    for (const over of wrong) {
      const refused = await call(w.ai, 'POST', 'generate', { token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' }, refs: ['/pictures/a.png'], ...over });
      assert.equal(refused.status, 409, JSON.stringify(over));
      assert.equal(refused.body.code, 'token-mismatch', JSON.stringify(over));
    }
    assert.deepEqual(w.events, [], 'nothing was made');
    const made = await call(w.ai, 'POST', 'generate', { token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' }, refs: ['/pictures/a.png'] });
    assert.equal(made.status, 200, 'and the run as prepared still goes');
    assert.equal((await call(w.ai, 'POST', 'generate', { token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' }, refs: ['/pictures/a.png'] })).body.code, 'token-unknown');
  } finally { w.close(); }
});

test('a batch hands each task its own seed, and the same request asked again makes no second batch', async () => {
  /** @type {any[]} */
  const handed = [];
  const w = world({ submit: (run) => { handed.push(run); } });
  try {
    const ready = await prepare(w.ai, { options: { batchSize: 3, seed: 100, seedStep: 2 } });
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await settleMicrotasks();
    assert.deepEqual(handed.map((one) => one.seed), [0, 1, 2].map((i) => seedOf(made.body.batch, i)));
    assert.deepEqual(handed.map((one) => one.index), [0, 1, 2]);
    assert.deepEqual(handed[0].inputs, { prompt: 'a fox' });
    assert.equal(handed[0].task.taskId, made.body.taskIds[0]);

    /* the same request again: the same keys, the tasks that hold them */
    const twice = await prepare(w.ai, { options: { batchSize: 3, seed: 100, seedStep: 2 } });
    assert.deepEqual(twice.body.batch, ready.body.batch);
    const again = await call(w.ai, 'POST', 'generate', { token: twice.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await settleMicrotasks();
    assert.deepEqual(again.body.taskIds, made.body.taskIds, 'no second batch');
    assert.equal(handed.length, 3, 'and nothing was handed over twice');
    assert.equal(w.events.length, 3);
  } finally { w.close(); }
});

test("an engine that will not take a run fails its task, and the pages are told why", async () => {
  const w = world({ submit: () => { throw new Error('ComfyUI is not running'); } });
  try {
    const ready = await prepare(w.ai);
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await settleMicrotasks();
    assert.deepEqual(w.events.map((one) => [one.type, one.task.state, one.task.error]), [['ai-task', 'queued', undefined], ['ai-task', 'failed', 'ComfyUI is not running']]);
    assert.equal(w.ai.tasks.get(made.body.taskId)?.state, 'failed');
    /* an ended task is over: nothing takes it back */
    assert.equal((await w.ai.report(made.body.taskId, { state: 'running' })).code, 'bad-transition');
  } finally { w.close(); }
});

test("how a task goes is told as it goes, in the contract's words, and a local run's own states are translated", async () => {
  /** @type {string[]} */
  const stopped = [];
  const w = world({ cancel: (taskId) => { stopped.push(taskId); } });
  try {
    const ready = await prepare(w.ai);
    const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    assert.equal((await w.ai.report(taskId, { state: 'preparing', stage: 'loading' })).ok, true);
    const sampling = await w.ai.reportMoss(taskId, { state: 'sampling', stage: 'sampling', percent: 40, pct: 40, message: '正在采样 4/10…' });
    assert.deepEqual(sampling.ok && [sampling.task.state, sampling.task.progress, sampling.task.stage], ['running', 40, 'sampling']);
    const loading = await w.ai.reportMoss(taskId, { state: 'loading', stage: 'loading', percent: null, pct: null });
    assert.deepEqual(loading.ok && [loading.task.state, loading.task.progress, loading.task.stage], ['running', null, 'loading'], 'another node loading while it samples: the task stays running, with no made-up percentage');
    const decoding = await w.ai.reportMoss(taskId, { state: 'decoding', stage: 'decoding', percent: 100, pct: 100 });
    assert.deepEqual(decoding.ok && [decoding.task.state, decoding.task.progress], ['running', null]);
    assert.deepEqual(await w.ai.reportMoss(taskId, { state: 'warming-up' }), { ok: false, code: 'bad-state' });
    const failed = await w.ai.reportMoss(taskId, { state: 'failed', stage: 'failed', message: '显存不足' });
    assert.deepEqual(failed.ok && [failed.task.state, failed.task.error], ['failed', '显存不足']);
    assert.deepEqual(w.events.map((one) => one.task.state), ['queued', 'preparing', 'running', 'running', 'running', 'failed']);

    /* a task that is over cannot be cancelled; one that is not, is */
    const ready2 = await prepare(w.ai);
    const second = await call(w.ai, 'POST', 'generate', { token: ready2.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    const cancelled = await call(w.ai, 'POST', `tasks/${second.body.taskId}/cancel`);
    assert.deepEqual([cancelled.status, cancelled.body.ok, cancelled.body.task.state], [200, true, 'canceled']);
    assert.deepEqual(stopped, [second.body.taskId]);
    assert.equal(w.events.at(-1)?.task.state, 'canceled');
    const once = await call(w.ai, 'POST', `tasks/${second.body.taskId}/cancel`);
    assert.deepEqual([once.status, once.body.ok, once.body.task.state], [200, false, 'canceled']);
    assert.equal((await call(w.ai, 'POST', 'tasks/nope/cancel')).status, 404);
  } finally { w.close(); }
});

test('a result is in the project first, then noted, and only then told — and a voice is noted like any other sound', async () => {
  /** @type {Array<{ type: string, noted: boolean }>} */
  const seen = [];
  const w = world();
  const spy = (/** @type {string} */ at, /** @type {any} */ event) => {
    /* what the page would find if it looked the moment it heard */
    const noted = event.type === 'ai-made' ? existsSync(join(w.root, '.film/canvas-made.json')) && readFileSync(join(w.root, '.film/canvas-made.json'), 'utf8').includes(event.made.path) : false;
    seen.push({ type: event.type, noted });
  };
  w.ai = createAI({ emit: spy, project: async (id) => (id === 'p1' ? { path: w.root } : null) });
  try {
    const ready = await prepare(w.ai);
    const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    const made = join(w.outside, 'dawn.png');
    writeFileSync(made, 'png');
    const settled = await w.ai.settle(taskId, { files: [{ path: made, make: 'image' }], prompt: 'a fox', model: 'krea2' });
    const path = settled.made[0].path;
    assert.match(path, /^assets\/image\/dawn\.png$/, 'copied into the project, under assets/<media>/');
    assert.equal(readFileSync(join(w.root, path), 'utf8'), 'png');
    assert.deepEqual((await readMade(w.root)).map((one) => [one.path, one.make, one.prompt, one.via, one.model]), [[path, 'image', 'a fox', 'ai:krea2', 'krea2']]);
    assert.deepEqual(settled.task.resultPaths, [path]);
    assert.equal(settled.task.state, 'done');
    assert.deepEqual(seen, [{ type: 'ai-task', noted: false }, { type: 'ai-task', noted: false }, { type: 'ai-made', noted: true }], 'the task, then the result; and the result was already noted when it was told');
    assert.equal(seen[1].noted, false);

    /* a voice: into the history and the library, never a canvas node */
    const voice = join(w.outside, 'line.mp3');
    writeFileSync(voice, 'mp3');
    const again = await prepare(w.ai, { inputs: { prompt: 'say it' } });
    const second = await call(w.ai, 'POST', 'generate', { token: again.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'say it' } });
    const said = await w.ai.settle(second.body.taskId, { files: [{ path: voice, make: 'tts' }], prompt: 'say it' });
    assert.match(said.made[0].path, /^assets\/audio\/line\.mp3$/);
    assert.equal(said.made[0].make, 'tts');
    assert.equal(existsSync(join(w.root, '.film/canvas.json')), false, 'no board was touched');
    /* one result, once: a task that is done takes nothing more */
    await assert.rejects(() => w.ai.settle(taskId, { files: [{ path: voice, make: 'tts' }] }), (e) => e.status === 409 && e.extra?.code === 'task-ended');
  } finally { w.close(); }
});

test('a result the engine wrote into the project itself is taken where it is', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai);
    const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    mkdirSync(join(w.root, 'assets/image'), { recursive: true });
    writeFileSync(join(w.root, 'assets/image/here.png'), 'png');
    const settled = await w.ai.settle(taskId, { files: [{ path: 'assets/image/here.png', make: 'image' }] });
    assert.deepEqual(settled.made.map((/** @type {any} */ one) => one.path), ['assets/image/here.png']);
    assert.deepEqual((await readMade(w.root)).map((one) => one.path), ['assets/image/here.png'], 'noted once, not copied');
    const more = await prepare(w.ai, { inputs: { prompt: 'again' } });
    const second = await call(w.ai, 'POST', 'generate', { token: more.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'again' } });
    const absolute = await w.ai.settle(second.body.taskId, { files: [{ path: join(w.root, 'assets/image/here.png'), make: 'image' }] });
    assert.equal(absolute.made[0].path, 'assets/image/here.png', 'an absolute path in the project is the same file');
    assert.equal((await readMade(w.root)).length, 1, 'and a path already noted is not noted twice');
  } finally { w.close(); }
});

test('when noting is refused the file stays where it is, the task fails, and no result is told', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai);
    const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    mkdirSync(join(w.root, '.film'), { recursive: true });
    writeFileSync(join(w.root, '.film/sneaky.png'), 'png');
    await assert.rejects(() => w.ai.settle(taskId, { files: [{ path: '.film/sneaky.png', make: 'image' }] }), (e) => e.status === 400 && e.extra?.code === 'bad-made-path');
    assert.equal(existsSync(join(w.root, '.film/sneaky.png')), true, 'the file is left: never deleted');
    assert.deepEqual(w.events.map((one) => [one.type, one.task?.state]), [['ai-task', 'queued'], ['ai-task', 'failed']], 'no ai-made');
    assert.equal(w.ai.tasks.get(taskId)?.state, 'failed');

    const other = await prepare(w.ai);
    const second = await call(w.ai, 'POST', 'generate', { token: other.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    const odd = join(w.outside, 'odd.png');
    writeFileSync(odd, 'png');
    await assert.rejects(() => w.ai.settle(second.body.taskId, { files: [{ path: odd, make: 'audio' }] }), (e) => e.status === 400 && e.extra?.code === 'bad-made-kind');
    assert.equal(existsSync(join(w.root, 'assets')), false, 'nothing was copied in');
    /* the files it said it made were refused: the run is over, not waiting for a result that will not come */
    assert.equal(w.ai.tasks.get(second.body.taskId)?.state, 'failed');
    await assert.rejects(() => w.ai.settle(second.body.taskId, { files: [] }), (e) => e.status === 409 && e.extra?.code === 'task-ended');
    await assert.rejects(() => w.ai.settle('nope', { files: [{ path: odd, make: 'image' }] }), (e) => e.status === 404 && e.extra?.code === 'no-task');

    /* an empty list of files is refused before anything is claimed: that task is still waiting */
    const third = await prepare(w.ai);
    const thirdTask = await call(w.ai, 'POST', 'generate', { token: third.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await assert.rejects(() => w.ai.settle(thirdTask.body.taskId, { files: [] }), (e) => e.status === 400 && e.extra?.code === 'bad-request');
    assert.equal(w.ai.tasks.get(thirdTask.body.taskId)?.state, 'queued');
    assert.deepEqual((await readMade(w.root)), []);
  } finally { w.close(); }
});

test('a kind that only looks like one is refused before anything is copied into the project', async () => {
  const w = world();
  try {
    const odd = join(w.outside, 'odd.png');
    writeFileSync(odd, 'png');
    /* every one of these is a key of Object.prototype, not a kind Studio notes */
    for (const make of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) {
      /* a run of its own: the one before it is over (a refused settle ends it) */
      const ready = await prepare(w.ai);
      const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
      await assert.rejects(() => w.ai.settle(taskId, { files: [{ path: odd, make }] }), (e) => e.status === 400 && e.extra?.code === 'bad-made-kind', make);
      assert.equal(existsSync(join(w.root, 'assets')), false, `nothing was copied in for ${make}`);
      assert.equal(w.ai.tasks.get(taskId)?.state, 'failed', `the run is over for ${make}`);
    }
    assert.deepEqual(await readMade(w.root), []);
    assert.deepEqual(w.events.map((one) => one.type), Array(10).fill('ai-task'), 'only tasks were told, and no result');
  } finally { w.close(); }
});

test('a settle that is refused once the results started landing ends the task, and tells the pages', async () => {
  let alive = true;
  /** @type {any} */
  let w;
  w = world({ project: async (id) => (id === 'p1' && alive ? { path: w.root } : null) });
  try {
    /* a file with no path */
    const ready = await prepare(w.ai);
    const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await assert.rejects(() => w.ai.settle(taskId, { files: [{ path: '', make: 'image' }] }), (e) => e.status === 400 && e.extra?.code === 'bad-request');
    assert.equal(w.ai.tasks.get(taskId)?.state, 'failed', 'not left queued for ever');
    assert.deepEqual(w.events.map((one) => [one.type, one.task?.state]), [['ai-task', 'queued'], ['ai-task', 'failed']]);

    /* a project that is gone while the results were landing */
    const other = await prepare(w.ai);
    const second = await call(w.ai, 'POST', 'generate', { token: other.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    alive = false;
    await assert.rejects(() => w.ai.settle(second.body.taskId, { files: [{ path: join(w.outside, 'x.png'), make: 'image' }] }), (e) => e.status === 404 && e.extra?.code === 'no-project');
    assert.equal(w.ai.tasks.get(second.body.taskId)?.state, 'failed', 'the run is over too');
    assert.match(w.ai.tasks.get(second.body.taskId)?.error ?? '', /no such project/);
  } finally { w.close(); }
});

test('a file the engine says it made but is not there ends the task, and says why', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai);
    const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await assert.rejects(
      () => w.ai.settle(taskId, { files: [{ path: join(w.outside, 'never-written.png'), make: 'image' }] }),
      (e) => e instanceof HttpError && e.status === 400 && e.extra?.code === 'bad-made-file',
    );
    const task = w.ai.tasks.get(taskId);
    assert.equal(task?.state, 'failed', 'not left running for ever');
    assert.match(task?.error ?? '', /no such file or directory|ENOENT/i);
    assert.deepEqual(w.events.map((one) => [one.type, one.task?.state]), [['ai-task', 'queued'], ['ai-task', 'failed']], 'the pages are told, and no result is');
    assert.deepEqual(await readMade(w.root), []);
  } finally { w.close(); }
});

test('a task cannot be taken back while its results are landing: no cancel, no other end, and then it is done', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai);
    const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    const made = join(w.outside, 'dawn.png');
    writeFileSync(made, 'png');
    /* settle takes its claim before its first await, so both of these are asked while the files are being brought in */
    const landing = w.ai.settle(taskId, { files: [{ path: made, make: 'image' }] });
    const cancelled = await call(w.ai, 'POST', `tasks/${taskId}/cancel`);
    assert.deepEqual([cancelled.status, cancelled.body.code], [409, 'task-landing']);
    assert.deepEqual(await w.ai.report(taskId, { state: 'failed', error: 'too late' }), { ok: false, code: 'task-landing' });
    assert.deepEqual(await w.ai.reportMoss(taskId, { state: 'timeout', message: 'too late' }), { ok: false, code: 'task-landing' });

    const settled = await landing;
    assert.equal(settled.task.state, 'done', 'the task it said it would finish, it finishes');
    assert.deepEqual(settled.task.resultPaths, [settled.made[0].path]);
    assert.deepEqual(w.events.map((one) => [one.type, one.task?.state ?? null]), [['ai-task', 'queued'], ['ai-task', 'done'], ['ai-made', null]]);
    /* and once it is over, it is over */
    assert.deepEqual((await call(w.ai, 'POST', `tasks/${taskId}/cancel`)).body.ok, false);
  } finally { w.close(); }
});

test('a run is prepared on the platform asked for, or on none that Studio does not run on', async () => {
  const w = world();
  try {
    /* not a platform: refused here, with nothing prepared and nothing made up */
    for (const platform of ['nonsense-platform', 'studio-api', 'LOCAL-COMFYUI', 7]) {
      const refused = await prepare(w.ai, { platform });
      assert.deepEqual([refused.status, refused.body.code], [400, 'bad-platform'], String(platform));
    }
    assert.equal(w.ai.tokens.size(), 0);
    assert.deepEqual(w.events, []);

    /* one it does run on: the token is bound to it, and confirming with the same platform goes */
    const ready = await prepare(w.ai, { platform: 'runninghub-cn' });
    assert.equal(ready.status, 200);
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' }, platform: 'runninghub-cn' });
    assert.equal(made.status, 200);
    assert.equal(w.ai.tasks.get(made.body.taskId)?.channel, 'runninghub-cn');
    /* and another one is still refused, without spending the token */
    const other = await prepare(w.ai, { inputs: { prompt: 'a wolf' } });
    const wrong = await call(w.ai, 'POST', 'generate', { token: other.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a wolf' }, platform: 'comfyui-mirror' });
    assert.deepEqual([wrong.status, wrong.body.code], [409, 'token-mismatch']);
    /* none given, or null: the default platform, not a mismatch */
    const plain = await prepare(w.ai, { inputs: { prompt: 'a bird' } });
    assert.equal((await call(w.ai, 'POST', 'generate', { token: plain.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a bird' }, platform: null })).status, 200);
  } finally { w.close(); }
});

test('a project that is gone between preparing and confirming does not take the token with it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-ai-gone-'));
  /** @type {any[]} */
  const events = [];
  let there = true;
  const ai = createAI({ emit: (at, event) => events.push({ at, ...event }), project: async (id) => (id === 'p1' && there ? { path: root } : null) });
  try {
    const ready = await call(ai, 'POST', 'workflows/krea2/prepare', { projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    assert.equal(ready.status, 200);
    there = false;
    const gone = await call(ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    assert.deepEqual([gone.status, gone.body.code], [404, 'no-project']);
    assert.equal(ai.tokens.size(), 1, 'the run is still waiting to be confirmed');
    assert.deepEqual(events, [], 'and nothing was made');
    there = true;
    const made = await call(ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    assert.equal(made.status, 200, 'it goes when the project is back');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an engine that gives up after its results have landed does not take the task back', async () => {
  /** @type {(why: Error) => void} */
  let late = () => {};
  /** how many times the engine was handed a task: without this the test would pass even if it never was */
  let handed = 0;
  const w = world({ submit: () => { handed += 1; return new Promise((_, reject) => { late = reject; }); } });
  try {
    const ready = await prepare(w.ai);
    const { body: { taskId } } = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await settleMicrotasks();
    assert.equal(handed, 1, 'the engine was handed the task: the rest is about what it does with it');
    const made = join(w.outside, 'dawn.png');
    writeFileSync(made, 'png');
    /* the engine's promise is still open when the result lands, and it gives up after */
    const landing = w.ai.settle(taskId, { files: [{ path: made, make: 'image' }] });
    late(new Error('the engine gave up afterwards'));
    const settled = await landing;
    assert.equal(settled.task.state, 'done', 'the results are in the project: the task is done, not failed');
    assert.deepEqual(w.events.map((one) => [one.type, one.task?.state ?? null]), [['ai-task', 'queued'], ['ai-task', 'done'], ['ai-made', null]]);
  } finally { w.close(); }
});

test('a run not gone on with is let go, and a project that is not there is refused before anything is made', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai);
    assert.deepEqual(await call(w.ai, 'POST', 'workflows/krea2/prepare/cancel', { token: ready.body.token, projectId: 'p1', tabId: 'tab-b' }), { status: 200, body: { ok: false } });
    assert.deepEqual(await call(w.ai, 'POST', 'workflows/krea2/prepare/cancel', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a' }), { status: 200, body: { ok: true } });
    assert.equal((await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } })).body.code, 'token-unknown');

    assert.deepEqual((await prepare(w.ai, { projectId: 'p2' })).body.code, 'no-project');
    assert.equal((await prepare(w.ai, { inputs: 'a fox' })).status, 400);
    assert.equal((await prepare(w.ai, { tabId: '' })).status, 400);
    assert.equal((await call(w.ai, 'POST', ['workflows', '', 'prepare'], { projectId: 'p1', tabId: 'tab-a', inputs: {} })).status, 400);
    assert.equal(w.ai.tokens.size(), 0);
  } finally { w.close(); }
});

test('nothing of a run outlives the server: another one starting on the same project knows no task', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai);
    await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    const restarted = createAI({ project: async (id) => (id === 'p1' ? { path: w.root } : null) });
    assert.deepEqual(restarted.tasks.list('p1'), []);
    assert.equal(existsSync(join(w.root, '.film/canvas-made.json')), false, 'and nothing was written to the project for a run that has no result');
  } finally { w.close(); }
});

test('the workflow catalog is a route of this API too, and the cards are there', async () => {
  const w = world();
  try {
    const listed = await call(w.ai, 'GET', 'workflows?projectId=p1');
    assert.equal(listed.status, 200);
    assert.ok(listed.body.workflows.length > 0, 'the cards that ship with the app');
    assert.ok(listed.body.workflows.some((/** @type {any} */ one) => one.id === 'moss_image_int8'));
    const one = await call(w.ai, 'GET', 'workflows/moss_image_int8?projectId=p1');
    assert.equal(one.body.id, 'moss_image_int8');
    assert.equal(one.body.media, 'image');
    assert.deepEqual((await call(w.ai, 'GET', 'workflows/nope')).body.code, 'no-such-workflow');
    /* the prepare of a card is still this module's own */
    assert.equal((await call(w.ai, 'POST', 'workflows/moss_image_int8/prepare', { projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } })).status, 200);
  } finally { w.close(); }
});

test('a run can be asked again: a new task, made of the old one, and the engine takes it', async () => {
  /** @type {any[]} */
  const handed = [];
  const w = world({ submit: (run) => { handed.push(run); } });
  try {
    const ready = await prepare(w.ai);
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    const again = await call(w.ai, 'POST', `tasks/${made.body.taskId}/retry`, { inputs: { prompt: 'a wolf' } });
    assert.equal(again.status, 200);
    assert.ok(again.body.taskId);
    assert.notEqual(again.body.taskId, made.body.taskId, 'a run again is a new task: one result, once');
    await settleMicrotasks();
    assert.equal(handed.length, 2);
    assert.deepEqual(handed[1].inputs, { prompt: 'a wolf' });
    assert.equal(handed[1].task.workflowId, 'krea2');
    assert.equal(handed[1].task.channel, 'local-comfyui');
    assert.deepEqual(w.events.map((one) => [one.type, one.task?.state]), [['ai-task', 'queued'], ['ai-task', 'queued']]);
    /* without inputs there is nothing to run */
    assert.deepEqual((await call(w.ai, 'POST', `tasks/${made.body.taskId}/retry`, {})).body.code, 'bad-request');
    assert.deepEqual((await call(w.ai, 'POST', 'tasks/nope/retry', { inputs: { prompt: 'x' } })).body.code, 'no-task');
  } finally { w.close(); }
});

test('a card that is not there is refused when the run is prepared, not when it is run', async () => {
  const w = world({ workflow: async (_root, id) => (id === 'krea2' ? { id: 'krea2' } : null) });
  try {
    /* 拼错的卡 id：在这里就被拒，不会先发一个 token */
    const wrong = await call(w.ai, 'POST', 'workflows/does-not-exist/prepare', { projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    assert.equal(wrong.status, 404);
    assert.equal(wrong.body.code, 'no-workflow');
    assert.equal(w.ai.tokens.size(), 0, 'and no token was handed out');
    /* 真的有的卡：照旧 */
    assert.equal((await prepare(w.ai)).status, 200);
  } finally { w.close(); }
});

test('which platforms can run here is asked for and answered: the engine says which, and why not', async () => {
  const w = world({ describe: (platform) => ({ platform, name: platform, connected: platform === 'local-comfyui', kinds: platform === 'local-comfyui' ? ['image'] : [], reason: platform === 'local-comfyui' ? '' : '这个平台还没有接入。' }) });
  try {
    const said = await call(w.ai, 'GET', 'platforms');
    assert.equal(said.status, 200);
    assert.equal(said.body.platforms.length, 4, 'the four platforms the contract has');
    assert.deepEqual(said.body.platforms.map((/** @type {any} */ one) => [one.platform, one.connected]), [
      ['local-comfyui', true], ['comfyui-mirror', false], ['runninghub-cn', false], ['runninghub-global', false],
    ]);
    assert.match(said.body.platforms[1].reason, /还没有接入/, 'and it says why the other one cannot');
  } finally { w.close(); }
});
