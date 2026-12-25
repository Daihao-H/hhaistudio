/**
 * 一条音乐执行单元的生命周期：请求体、轮询、成功、失败、取消，全用假的 fetch 和短的轮询间隔跑完，
 * 不联网、不等两分钟。取消必须真的通知服务端，否则界面停了、引擎还在占显卡。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMusicResumer, createMusicRunner, musicRunBody, type MusicRunRequest } from './music-run.ts';

interface Call { url: string; method?: string; body?: unknown }
const reply = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body });

/** A transport that answers the POST first and then each poll answer in order; every call is recorded. */
function transport(post: unknown, polls: unknown[]) {
  const calls: Call[] = [];
  const http = async (url: string, init?: RequestInit) => {
    const call: Call = { url, method: init?.method };
    if (typeof init?.body === 'string') call.body = JSON.parse(init.body);
    calls.push(call);
    if (url === '/api/local-models/generate') return reply(post);
    if (url === '/api/local-models/generate/cancel') return reply({ ok: true });
    return reply(polls.shift() ?? { state: 'running' });
  };
  return { calls, http };
}

const base: MusicRunRequest = {
  folder: 'D:/project', verb: 'music', model: 'ace-music-v1-flash', prompt: 'warm piano',
  taskId: 'r1', out: 'music-20261213-153045-1-a3f1', seed: 42, maxSeconds: 90, style: 'warm piano',
};

test('the body carries the unique out, the seed and only the duration field this engine takes', () => {
  const body = musicRunBody(base);
  assert.equal(body.out, base.out);
  assert.equal(body.seed, 42);
  assert.equal(body.maxSeconds, 90);
  assert.equal('seconds' in body, false, 'ACE 的上限不能当成目标发');
  const auto = musicRunBody({ ...base, maxSeconds: undefined, seconds: undefined });
  assert.equal('seconds' in auto, false);
  assert.equal('maxSeconds' in auto, false, '自动档一个时长字段都不发');
  const step = musicRunBody({ ...base, seconds: 60, maxSeconds: undefined });
  assert.equal(step.seconds, 60);
  assert.equal('maxSeconds' in step, false);
});

test('success: POST then poll to done, with the real length from the made file', async () => {
  const { calls, http } = transport({ taskId: 'srv-9' }, [
    { state: 'running' },
    { state: 'done', result: { path: 'assets/audio/music/song.wav', seconds: 74.2 } },
  ]);
  const fractions: number[] = [];
  const run = createMusicRunner({ fetch: http, intervalMs: 0 });
  const outcome = await run(base, new AbortController().signal, (f) => fractions.push(f));
  assert.deepEqual(outcome, { localPath: 'assets/audio/music/song.wav', durationMs: 74200, seed: 42, seconds: 74.2 });
  assert.equal(calls[0].url, '/api/local-models/generate');
  assert.equal((calls[0].body as { taskId: string }).taskId, 'r1');
  assert.equal(calls[1].url, '/api/local-models/runs/srv-9', 'use the id the server gave back');
  assert.equal(fractions.at(-1), 1);
  assert.equal(calls.some((c) => c.url === '/api/local-models/generate/cancel'), false);
});

test('a probe supplies the length when the task result has no measured seconds', async () => {
  const { http } = transport({ taskId: 'srv-10' }, [
    { state: 'done', result: { path: 'assets/audio/music/song.wav' } },
  ]);
  const run = createMusicRunner({ fetch: http, intervalMs: 0, probe: async () => 31_000 });
  const outcome = await run(base, new AbortController().signal, () => {});
  assert.equal(outcome.durationMs, 31_000);
});

test('failure: the server’s own words come back, not a generic "something went wrong"', async () => {
  const { http } = transport({}, [{ state: 'failed', error: { message: '显存不足', code: 'service' } }]);
  const run = createMusicRunner({ fetch: http, intervalMs: 0 });
  await assert.rejects(run(base, new AbortController().signal, () => {}), /显存不足/);
});

test('a refusal on submission is said at once, without polling', async () => {
  const http = async () => reply({ error: '没有找到 ACE Music V1 Flash 的目录' }, false, 424);
  const run = createMusicRunner({ fetch: http, intervalMs: 0 });
  await assert.rejects(run(base, new AbortController().signal, () => {}), /没有找到 ACE Music/);
});

test('cancellation tells the server and settles as a cancellation', async () => {
  const controller = new AbortController();
  const { calls, http } = transport({}, [
    { state: 'running' },
    { state: 'done', result: { path: 'assets/audio/music/song.wav', seconds: 30 } },
  ]);
  const run = createMusicRunner({
    fetch: http, intervalMs: 0,
    afterSubmit: () => controller.abort(),
  });
  await assert.rejects(run(base, controller.signal, () => {}), (e: unknown) => (e as Error).name === 'AbortError');
  const cancel = calls.find((c) => c.url === '/api/local-models/generate/cancel');
  assert.ok(cancel, 'the engine must be told to stop; otherwise the card stays busy');
  assert.deepEqual(cancel.body, { taskId: 'r1' });
});

test('"gone" is forgiven a few times, then becomes a failure, not an endless poll', async () => {
  const { http } = transport({}, [{ state: 'gone' }, { state: 'gone' }, { state: 'gone' }, { state: 'failed', error: { message: '任务已经结束' } }]);
  const run = createMusicRunner({ fetch: http, intervalMs: 0 });
  await assert.rejects(run(base, new AbortController().signal, () => {}), /结果没有留下/);
});

test('resume follows a saved task id without starting a second song', async () => {
  const { calls, http } = transport({}, [
    { state: 'done', result: { path: 'assets/audio/music/saved.wav', seconds: 46 } },
  ]);
  const resume = createMusicResumer({ fetch: http, intervalMs: 0 });
  const outcome = await resume({ taskId: 'saved-task', seed: 7, out: 'music-earlier' }, new AbortController().signal, () => {});
  assert.equal(outcome.localPath, 'assets/audio/music/saved.wav');
  assert.equal(outcome.durationMs, 46000);
  assert.equal(calls.some((c) => c.url === '/api/local-models/generate'), false, '续看不能再生成一遍');
  assert.equal(calls[0].url, '/api/local-models/runs/saved-task');
});
