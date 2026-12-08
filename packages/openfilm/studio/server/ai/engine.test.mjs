import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { readMade } from '../canvas-history.mjs';
import { HttpError } from '../http.mjs';
import { createAI } from './index.mjs';
import { createEngine } from './engine.mjs';

/**
 * A project folder, an AI module that tells what happens into `events`, and an engine behind it whose ComfyUI is a
 * fake: it makes real bytes, so the whole chain (file → project → noted → told) is the real one.
 */
const world = (/** @type {{ moss?: object, local?: object }} */ o = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'of-engine-'));
  /** @type {any[]} */
  const events = [];
  const project = async (/** @type {string} */ id) => (id === 'p1' ? { path: root } : null);
  /** @type {ReturnType<typeof createEngine>} */
  let engine;
  const ai = createAI({
    emit: (at, event) => events.push({ at, ...event }),
    project,
    submit: (run) => engine.submit(run),
    cancel: (taskId) => engine.cancel(taskId),
  });
  engine = createEngine({
    ai,
    project,
    moss: {
      mossFound: () => true,
      mossReadyNow: () => true,
      videoReadyNow: () => true,
      generateImage: async () => ({ bytes: Buffer.from('png-bytes'), model: 'moss_image_int8' }),
      generateVideo: async () => ({ bytes: Buffer.from('mp4-bytes'), model: 'h3', filename: 'clip_00001_.mp4' }),
      ...(o.moss ?? {}),
    },
    local: o.local,
  });
  return { root, events, ai, engine, close: () => rmSync(root, { recursive: true, force: true }) };
};

const call = async (/** @type {any} */ ai, /** @type {string} */ method, /** @type {string | string[]} */ path, /** @type {unknown} */ body) => {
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

/** Wait until it is so, or say so. */
const until = async (/** @type {() => boolean} */ done, ms = 10_000) => {
  const until_ = Date.now() + ms;
  while (!done()) {
    if (Date.now() > until_) throw new Error('waited too long');
    await new Promise((done_) => setTimeout(done_, 10));
  }
};

/** A prepared run of one card, and its token. */
const prepare = (/** @type {any} */ ai, /** @type {string} */ workflow, /** @type {Record<string, unknown>} */ inputs) =>
  call(ai, 'POST', `workflows/${workflow}/prepare`, { projectId: 'p1', tabId: 'tab-a', inputs });

test('the engine says what it can run, and says plainly what it cannot', () => {
  const engine = createEngine({ moss: { mossFound: () => false } });
  assert.deepEqual(engine.channels, ['local-comfyui', 'studio-api'], 'the channels it really has behind them');
  for (const platform of ['comfyui-mirror', 'runninghub-cn', 'runninghub-global']) {
    const said = engine.describe(platform);
    assert.equal(said.connected, false, platform);
    assert.match(said.reason, /还没有接入/, platform);
    assert.deepEqual(said.kinds, [], platform);
  }
  const local = engine.describe('local-comfyui');
  assert.equal(local.connected, false);
  assert.match(local.reason, /没有 ComfyUI/);
  assert.deepEqual(local.kinds, []);
  const ready = createEngine({ moss: { mossFound: () => true, mossReadyNow: () => true, videoReadyNow: () => true } }).describe('local-comfyui');
  assert.equal(ready.connected, true);
  assert.deepEqual(ready.kinds, ['image', 'video']);
});

test('a platform that is not in this repository is refused, and says which one it is', async () => {
  const engine = createEngine({});
  for (const platform of ['comfyui-mirror', 'runninghub-cn', 'runninghub-global']) {
    await assert.rejects(
      () => engine.submit({ task: { taskId: 't1', channel: platform, workflowId: 'moss_image_int8', projectId: 'p1' }, inputs: { prompt: 'a fox' }, refs: [], seed: 1, index: 0 }),
      (e) => e instanceof HttpError && e.status === 400 && e.extra?.code === 'engine-unavailable' && /还没有接入/.test(e.message),
      platform,
    );
  }
});

test('a picture the local engine makes is in the project, noted, and told', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai, 'moss_image_int8', { prompt: 'a fox' });
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await until(() => w.ai.tasks.get(made.body.taskId)?.state === 'done');
    const task = w.ai.tasks.get(made.body.taskId);
    assert.equal(task?.state, 'done');
    assert.deepEqual(task?.resultPaths?.length, 1);
    const path = /** @type {string} */ (task?.resultPaths?.[0]);
    assert.match(path, /^assets\/image\//);
    assert.equal(existsSync(join(w.root, path)), true, 'the file is in the project');
    assert.deepEqual((await readMade(w.root)).map((one) => [one.path, one.make, one.prompt, one.via]), [[path, 'image', 'a fox', 'ai:moss_image_int8']]);
    assert.deepEqual(w.events.map((one) => [one.type, one.task?.state]), [
      ['ai-task', 'queued'], ['ai-task', 'preparing'], ['ai-task', 'running'], ['ai-task', 'done'], ['ai-made', undefined],
    ]);
  } finally { w.close(); }
});

test('a clip the local engine makes is in the project, noted, and told', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai, 'sulphur3_h3_video', { prompt: 'a fox walks' });
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox walks' } });
    await until(() => w.ai.tasks.get(made.body.taskId)?.state === 'done');
    const task = w.ai.tasks.get(made.body.taskId);
    const path = /** @type {string} */ (task?.resultPaths?.[0]);
    assert.match(path, /^assets\/video\//);
    assert.deepEqual((await readMade(w.root)).map((one) => [one.path, one.make]), [[path, 'video']]);
  } finally { w.close(); }
});

test('a sound the local engine makes is taken where it put it, and noted', async () => {
  /** @type {any[]} */
  const asked = [];
  const w = world({
    local: {
      runAudio: async (run) => {
        asked.push(run);
        /* the local audio engine puts its file in the project itself */
        const rel = 'assets/audio/sfx/ai-1-0.wav';
        mkdirSync(join(run.root, 'assets/audio/sfx'), { recursive: true });
        writeFileSync(join(run.root, rel), 'wav');
        return { path: rel, model: 'local-audio' };
      },
    },
  });
  try {
    const ready = await prepare(w.ai, 'moss_image_int8', { prompt: 'a dog barks', make: 'sfx', seconds: 4 });
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a dog barks', make: 'sfx', seconds: 4 } });
    await until(() => w.ai.tasks.get(made.body.taskId)?.state === 'done');
    const task = w.ai.tasks.get(made.body.taskId);
    assert.deepEqual(task?.resultPaths, ['assets/audio/sfx/ai-1-0.wav']);
    assert.deepEqual((await readMade(w.root)).map((one) => [one.path, one.make]), [['assets/audio/sfx/ai-1-0.wav', 'sfx']]);
    assert.equal(asked[0].verb, 'sfx');
    assert.equal(asked[0].seconds, 4);
    assert.equal(asked[0].prompt, 'a dog barks');
  } finally { w.close(); }
});

test('a card the engine does not know what it makes is refused, and says so', async () => {
  const w = world();
  try {
    const ready = await prepare(w.ai, 'krea2', { prompt: 'a fox' });
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await until(() => w.ai.tasks.get(made.body.taskId)?.state === 'failed');
    const task = w.ai.tasks.get(made.body.taskId);
    assert.equal(task?.state, 'failed');
    assert.match(task?.error ?? '', /没有说清楚/);
  } finally { w.close(); }
});

test('a workflow the person imported runs: the engine reads its card back out of the project', async () => {
  const w = world();
  try {
    /* 导入一张卡：它在项目里，内置表里没有 */
    const imported = await call(w.ai, 'POST', 'workflows/import', { projectId: 'p1', json: { nodes: [] }, category: 'custom', media: 'image' });
    assert.equal(imported.status, 200);
    const id = /** @type {any} */ (imported.body.workflow).id;
    assert.match(id, /^custom:[a-f0-9]{4,}$/);
    /* 它跑得起来：引擎从项目里读回这张卡，知道它是画面的 */
    const ready = await prepare(w.ai, id, { prompt: 'a fox' });
    assert.equal(ready.status, 200);
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await until(() => w.ai.tasks.get(made.body.taskId)?.state === 'done');
    const task = w.ai.tasks.get(made.body.taskId);
    assert.equal(task?.state, 'done', `the imported card ran: ${task?.error ?? ''}`);
    assert.match(/** @type {string} */ (task?.resultPaths?.[0]), /^assets\/image\//);
  } finally { w.close(); }
});

test('a machine without ComfyUI is told so, and the task fails with that reason', async () => {
  const w = world({ moss: { mossFound: () => false } });
  try {
    const ready = await prepare(w.ai, 'moss_image_int8', { prompt: 'a fox' });
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await until(() => w.ai.tasks.get(made.body.taskId)?.state === 'failed');
    const task = w.ai.tasks.get(made.body.taskId);
    assert.equal(task?.state, 'failed');
    assert.match(task?.error ?? '', /没有 ComfyUI/);
  } finally { w.close(); }
});

test('a run that is stopped is stopped: the engine is told to let go', async () => {
  /** @type {any[]} */
  const stopped = [];
  const w = world({
    moss: {
      generateImage: async (asked) => new Promise((_, fail) => {
        asked.signal.addEventListener('abort', () => { stopped.push('aborted'); fail(new Error('the run was stopped')); }, { once: true });
      }),
    },
  });
  try {
    const ready = await prepare(w.ai, 'moss_image_int8', { prompt: 'a fox' });
    const made = await call(w.ai, 'POST', 'generate', { token: ready.body.token, projectId: 'p1', tabId: 'tab-a', inputs: { prompt: 'a fox' } });
    await until(() => w.events.some((one) => one.task?.state === 'preparing'));
    const cancelled = await call(w.ai, 'POST', `tasks/${made.body.taskId}/cancel`);
    assert.deepEqual([cancelled.status, cancelled.body.task.state], [200, 'canceled']);
    await until(() => stopped.length > 0);
    assert.deepEqual(stopped, ['aborted'], 'the engine was told to let go');
  } finally { w.close(); }
});
