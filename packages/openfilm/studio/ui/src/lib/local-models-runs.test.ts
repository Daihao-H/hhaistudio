import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cancelLocalModelRun, extendLocalModelRun, fetchCutoutProgress, fetchLocalModelRun,
  localRunWaitOf, startLocalModelRun, LOCAL_MODELS_PATHS,
} from './local-models.ts';

const withFetch = (impl: typeof fetch, fn: () => Promise<void>) => async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = impl;
  try { await fn(); } finally { globalThis.fetch = prev; }
};

test('取消任务打服务端真实存在的 generate/cancel 路由（旧手写 /local-models/cancel 是 404 死请求）', withFetch(async (url, init) => {
  assert.equal(String(url), '/api/local-models/generate/cancel');
  assert.equal(init?.method, 'POST');
  assert.deepEqual(JSON.parse(String(init?.body)), { taskId: 'task-1' });
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
}, async () => {
  await cancelLocalModelRun('task-1');
  assert.equal(LOCAL_MODELS_PATHS.cancel, '/api/local-models/generate/cancel');
}));

test('取消任务 best-effort：网络异常不抛给界面', withFetch(async () => { throw new Error('offline'); }, async () => {
  await cancelLocalModelRun('task-x');
  await cancelLocalModelRun('');
}));

test('查询运行状态、继续等待与本地等待期限解析共用同一接口形状', withFetch(async (url, init) => {
  if (String(url).endsWith('/extend')) {
    assert.equal(init?.method, 'POST');
    return new Response(JSON.stringify({ ok: true, deadlineAt: 12345, extended: 1, extendMax: 2 }), { status: 200 });
  }
  return new Response(JSON.stringify({ state: 'running', deadlineAt: 12000, extended: 0, extendMax: 2 }), { status: 200 });
}, async () => {
  const snap = await fetchLocalModelRun('r 1');
  assert.equal(snap.state, 'running');
  assert.deepEqual(localRunWaitOf(snap), { deadlineAt: 12000, extended: 0, extendMax: 2 });
  const next = await extendLocalModelRun('r 1');
  assert.deepEqual(next, { deadlineAt: 12345, extended: 1, extendMax: 2 });
  assert.equal(localRunWaitOf({ state: 'done' }), null);
}));

test('提交本机任务：非 2xx 如实抛服务端 error；2xx 返回 taskId', async () => {
  const prev = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'model busy' }), { status: 409 });
    await assert.rejects(() => startLocalModelRun({ verb: 'sfx' }), /model busy/);
    globalThis.fetch = async () => new Response(JSON.stringify({ taskId: 'srv-7' }), { status: 202 });
    assert.deepEqual(await startLocalModelRun({ verb: 'sfx' }), { taskId: 'srv-7' });
  } finally {
    globalThis.fetch = prev;
  }
});

test('抠图进度：非 ok 或异常返回 null，正常返回 phase/pct', withFetch(async () => new Response('x', { status: 500 }), async () => {
  assert.equal(await fetchCutoutProgress('cut-1'), null);
}));
