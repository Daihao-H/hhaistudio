import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cancelDubScriptRun,
  createDubScriptCaptions,
  dubAudioPlayUrl,
  dubSrtDownloadUrl,
  fetchDubScriptRun,
  retryDubScriptRun,
  startDubScriptRun,
  voiceSampleAudioUrl,
} from './dub-script-api.ts';

function fakeFetch(handler: (url: string, init: RequestInit) => { status?: number; body: unknown }) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: u, method, ...(body !== undefined ? { body } : {}) });
    const out = handler(u, init ?? {});
    const status = out.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => out.body,
    } as unknown as Response;
  }) as typeof fetch;
  return { impl, calls };
}

const sampleRun = {
  id: 'run/1',
  model: 'breeze_tts_2',
  state: 'running',
  cancelRequested: false,
  createdAt: 1,
  updatedAt: 2,
  summary: { total: 2, queued: 1, running: 1, done: 0, failed: 0, cancelled: 0 },
  rows: [],
};

test('start / fetch / cancel / retry hit the expected endpoints and payloads', async () => {
  const { impl, calls } = fakeFetch((url) => ({ status: 202, body: { run: sampleRun, echoed: url } }));
  const started = await startDubScriptRun({
    folder: 'D:/proj a',
    projectId: 'p1',
    model: 'breeze_tts_2',
    rows: [{ rowId: 'r1', text: '你好', voiceId: 'v1', speed: 1.1 }],
  }, impl);
  assert.equal(started.run.id, 'run/1');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, '/api/dub-script/runs');
  assert.equal((calls[0].body as { rows: unknown[] }).rows.length, 1);

  await fetchDubScriptRun('run/1', impl);
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[1].url, '/api/dub-script/runs/run%2F1');

  await cancelDubScriptRun('run/1', impl);
  assert.equal(calls[2].method, 'POST');
  assert.equal(calls[2].url, '/api/dub-script/runs/run%2F1/cancel');
  assert.equal(calls[2].body, undefined);

  await retryDubScriptRun('run/1', ['r1', 'r2'], impl);
  assert.equal(calls[3].method, 'POST');
  assert.equal(calls[3].url, '/api/dub-script/runs/run%2F1/retry');
  assert.deepEqual(calls[3].body, { rowIds: ['r1', 'r2'] });

  await retryDubScriptRun('run/1', undefined, impl);
  assert.deepEqual(calls[4].body, {}, 'no rowIds retries all failed/cancelled rows via empty body');
});

test('createDubScriptCaptions posts cues and returns server caption descriptor', async () => {
  const cap = { ok: true, vttSrc: 'captions/a.vtt', srtSrc: 'captions/a.srt', text: 'WEBVTT', srtText: '1', cueCount: 1 };
  const { impl, calls } = fakeFetch(() => ({ body: cap }));
  const got = await createDubScriptCaptions({ folder: 'D:/proj', name: 'test', cues: [{ startSec: 0, endSec: 2, text: 'hi' }] }, impl);
  assert.deepEqual(got, cap);
  assert.equal(calls[0].url, '/api/dub-script/captions');
  assert.equal(calls[0].method, 'POST');
});

test('non-2xx responses throw server error message, or HTTP status when no error field', async () => {
  const { impl } = fakeFetch(() => ({ status: 400, body: { error: '音色库里没有这个音色。' } }));
  await assert.rejects(fetchDubScriptRun('x', impl), /音色库里没有这个音色。/);

  const { impl: impl2 } = fakeFetch(() => ({ status: 409, body: {} }));
  await assert.rejects(cancelDubScriptRun('x', impl2), /HTTP 409/);

  const { impl: impl3 } = fakeFetch(() => ({ status: 500, body: null as unknown as Record<string, unknown> }));
  await assert.rejects(createDubScriptCaptions({ cues: [] }, impl3), /HTTP 500/);
});

test('download, sample audio and playback URLs encode path segments', () => {
  assert.equal(voiceSampleAudioUrl('音色 1'), `/api/voices/${encodeURIComponent('音色 1')}/audio`);
  assert.equal(
    dubSrtDownloadUrl('D:/我的 项目', 'captions/a b.srt'),
    `/api/dub-script/srt-file?folder=${encodeURIComponent('D:/我的 项目')}&src=${encodeURIComponent('captions/a b.srt')}`,
  );
  assert.equal(dubAudioPlayUrl('saved/generated/vo 1.wav'), `/api/saved/file?path=${encodeURIComponent('saved/generated/vo 1.wav')}`);
});
