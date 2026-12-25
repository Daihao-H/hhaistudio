/**
 * dub-script.mjs 服务端集成测试：真实 HTTP server + 内存假引擎桥（模拟耗时/失败/取消与最大并发统计），
 * 产物写入临时项目目录的真实 WAV，验证真实时长探测、SRT/VTT 双文件落盘与下载、音色样本试听路由。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

process.env.CODEBUDDY_SAFE_DELETE_ENABLED = '0';
const home = mkdtempSync(join(tmpdir(), 'dub-script-home-'));
process.env.OPENFILM_HOME = home;
const weights = mkdtempSync(join(tmpdir(), 'dub-script-weights-'));
process.env.HHAI_SFX_WEIGHTS = weights;
process.env.HHAI_INDEXTTS_URL = 'http://127.0.0.1:9';
writeFileSync(join(home, 'prefs.json'), JSON.stringify({ modelRoot: weights, modelFolders: [] }));

const { dubScriptRoute, setDubScriptTestHooks, resetDubScriptForTest, buildSrt, normalizeCues } = await import('./dub-script.mjs');
const { voicesRoute } = await import('./local-voices.mjs');
const { json } = await import('./http.mjs');
const { saveVoice } = await import('../../src/local-voices.mjs');

/** 标准 16 kHz 单声道 WAV 字节（不依赖 ffmpeg）。 */
function wav(seconds) {
  const rate = 16000;
  const samples = Math.round(rate * seconds);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + samples * 2, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(samples * 2, 40);
  const body = Buffer.alloc(samples * 2);
  for (let at = 0; at < samples; at++) body.writeInt16LE(Math.round(Math.sin(at / 20) * 9000), at * 2);
  return Buffer.concat([head, body]);
}

const projectA = mkdtempSync(join(tmpdir(), 'dub-script-projA-'));
const projectB = mkdtempSync(join(tmpdir(), 'dub-script-projB-'));

let voiceA = '';
let voiceB = '';
/** @type {import('node:http').Server} */
let api;
let base = '';

before(async () => {
  voiceA = (await saveVoice({ name: '角色甲样本', sample: wav(5), seconds: 5, engine: 'breeze', model: 'breeze_tts_2' })).id;
  voiceB = (await saveVoice({ name: '角色乙样本', sample: wav(5), seconds: 5, engine: 'breeze', model: 'breeze_tts_2' })).id;
  api = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const all = url.pathname.split('/').filter(Boolean);
    if (all[1] === 'dub-script') {
      dubScriptRoute(req, res, all.slice(2)).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) }));
      return;
    }
    if (all[1] === 'voices') {
      voicesRoute(req, res, all.slice(2)).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) }));
      return;
    }
    json(res, 404, { error: 'not found' });
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (api.address()).port}/api`;
});

after(async () => {
  resetDubScriptForTest();
  await new Promise((done) => api.close(() => done(undefined)));
  rmSync(home, { recursive: true, force: true });
  rmSync(weights, { recursive: true, force: true });
  rmSync(projectA, { recursive: true, force: true });
  rmSync(projectB, { recursive: true, force: true });
});

const call = async (path, method = 'GET', body = undefined) => {
  const res = await fetch(`${base}${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  return { status: res.status, answer: /** @type {any} */ (await res.json().catch(() => ({}))) };
};

/** 可控假引擎桥：记录每次 start 的 body、并发峰值、取消次数，并写出真实 WAV 文件供时长探测。 */
function makeFakeBridge(configure = {}) {
  const tasks = new Map();
  const calls = [];
  const state = { active: 0, maxActive: 0, cancelCalls: 0, failPredicate: configure.failPredicate ?? (() => false) };

  const finish = (t) => {
    if (t.phase === 'finished') return;
    t.phase = 'finished';
    if (t.counted) { state.active = Math.max(0, state.active - 1); t.counted = false; }
    if (t.cancelled) {
      t.response = { status: 200, body: { taskId: t.id, state: 'failed', error: { code: 'cancelled', message: 'cancelled' } } };
      return;
    }
    if (t.fail) {
      t.response = { status: 200, body: { taskId: t.id, state: 'failed', error: { code: 'engine-failed', message: configure.failReason?.(t.body) || '假引擎故意失败' } } };
      return;
    }
    const rel = `audio/vo/${t.id}.wav`;
    mkdirSync(join(projectA, 'audio', 'vo'), { recursive: true });
    writeFileSync(join(projectA, rel), wav(t.seconds));
    t.response = { status: 200, body: { taskId: t.id, state: 'done', result: { ok: true, taskId: t.id, path: rel, seconds: t.seconds } } };
  };

  const bridge = {
    calls,
    state,
    async start(body) {
      calls.push({ ...body });
      const t = {
        id: body.taskId,
        body: { ...body },
        seconds: configure.durationSec ? configure.durationSec(body) : 2.25,
        deadline: Date.now() + (configure.latencyMs ?? 25),
        phase: 'running',
        cancelled: false,
        fail: state.failPredicate(body),
        counted: true,
        response: null,
      };
      tasks.set(t.id, t);
      state.active += 1;
      state.maxActive = Math.max(state.maxActive, state.active);
      return { status: 202, body: { ok: true, taskId: t.id, state: 'running' } };
    },
    async status(taskId) {
      const t = tasks.get(taskId);
      if (!t) return { status: 200, body: { taskId, state: 'gone' } };
      if (t.phase === 'running' && Date.now() >= t.deadline) finish(t);
      if (t.phase === 'running') return { status: 200, body: { taskId, state: 'running' } };
      return t.response;
    },
    async cancel(taskId) {
      state.cancelCalls += 1;
      const t = tasks.get(taskId);
      if (!t) return { status: 404, body: { error: 'no such run' } };
      t.cancelled = true;
      finish(t);
      return { status: 200, body: { ok: true, taskId } };
    },
  };
  return bridge;
}

async function waitRun(runId, predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const { answer } = await call(`/dub-script/runs/${runId}`);
    last = answer.run;
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`waitRun timed out: ${JSON.stringify(last)}`);
}

beforeEach(() => {
  resetDubScriptForTest();
});

test('run creation validates rows, voices and project folder with specific error codes', async () => {
  const baseBody = { folder: projectA, model: 'breeze_tts_2', rows: [{ rowId: 'a', text: '你好', voiceId: voiceA }] };
  assert.equal((await call('/dub-script/runs', 'POST', { ...baseBody, rows: [] })).answer.code, 'rows-empty');
  assert.equal((await call('/dub-script/runs', 'POST', { ...baseBody, rows: [{ rowId: 'a', text: '   ', voiceId: voiceA }] })).answer.code, 'row-text-empty');
  assert.equal((await call('/dub-script/runs', 'POST', { ...baseBody, rows: [{ rowId: 'a', text: '你好', voiceId: '' }] })).answer.code, 'row-voice-missing');
  assert.equal((await call('/dub-script/runs', 'POST', { ...baseBody, rows: [{ rowId: 'a', text: '你好', voiceId: 'voice-not-exist-xyz' }] })).answer.code, 'voice-missing');
  assert.equal((await call('/dub-script/runs', 'POST', { ...baseBody, folder: join(projectA, 'no-such-subdir') })).answer.code, 'project-missing');
});

test('batch runs strictly serially across rows and across concurrent batches, measures real WAV durations, isolates row failures', async () => {
  const bridge = makeFakeBridge({
    latencyMs: 30,
    durationSec: (body) => (body.text.includes('第一句') ? 2.0 : 3.5),
    failPredicate: (body) => body.text.includes('坏台词'),
  });
  setDubScriptTestHooks({ bridge, pollMs: 10 });

  const b1 = await call('/dub-script/runs', 'POST', {
    folder: projectA, model: 'breeze_tts_2',
    rows: [
      { rowId: 'r1', text: '第一句你好', voiceId: voiceA },
      { rowId: 'r2', text: '坏台词第二句', voiceId: voiceB },
      { rowId: 'r3', text: '第三句再见', voiceId: voiceA },
    ],
  });
  const b2 = await call('/dub-script/runs', 'POST', {
    folder: projectB, model: 'breeze_tts_2',
    rows: [{ rowId: 'x1', text: '另一批第一句', voiceId: voiceB }],
  });
  assert.equal(b1.status, 202);
  assert.equal(b2.status, 202);

  const [done1, done2] = await Promise.all([
    waitRun(b1.answer.run.id, (r) => r.state === 'done'),
    waitRun(b2.answer.run.id, (r) => r.state === 'done'),
  ]);
  assert.equal(bridge.state.maxActive, 1, `任意时刻最多一个本地合成任务在跑，实际峰值 ${bridge.state.maxActive}`);
  assert.equal(done1.summary.total, 3);
  assert.equal(done1.summary.done, 2);
  assert.equal(done1.summary.failed, 1);
  const [row1, row2, row3] = done1.rows;
  assert.equal(row1.status, 'done');
  assert.equal(row1.durationMs, 2000, '实测 WAV 时长 2.0s = 2000ms');
  assert.ok(row1.path.startsWith('audio/vo/'));
  assert.equal(row2.status, 'failed');
  assert.match(row2.error, /假引擎故意失败/);
  assert.equal(row3.durationMs, 3500);
  assert.equal(done2.rows[0].status, 'done');

  // 单行重试只重跑指定行，已 done 的行不重跑
  bridge.state.failPredicate = () => false;
  const startCountBefore = bridge.calls.length;
  await call(`/dub-script/runs/${done1.id}/retry`, 'POST', { rowIds: ['r2'] });
  const retried = await waitRun(done1.id, (r) => r.rows[1].status === 'done');
  assert.equal(retried.summary.done, 3);
  assert.equal(bridge.calls.length - startCountBefore, 1, '重试只新起了 1 个合成任务（只跑 r2，不动 r1/r3）');
  assert.equal(bridge.calls.at(-1).voice, voiceB);
});

test('cancel stops current synthesis via bridge and marks remaining rows cancelled without starting them', async () => {
  const bridge = makeFakeBridge({ latencyMs: 60_000 });
  setDubScriptTestHooks({ bridge, pollMs: 10 });
  const created = await call('/dub-script/runs', 'POST', {
    folder: projectA, model: 'breeze_tts_2',
    rows: [
      { rowId: 'c1', text: '第一句长任务', voiceId: voiceA },
      { rowId: 'c2', text: '第二句不该开始', voiceId: voiceB },
      { rowId: 'c3', text: '第三句不该开始', voiceId: voiceA },
    ],
  });
  const id = created.answer.run.id;
  await waitRun(id, (r) => r.rows[0].status === 'running');
  const cancelled = await call(`/dub-script/runs/${id}/cancel`, 'POST');
  assert.equal(cancelled.answer.run.cancelRequested, true);
  assert.equal(cancelled.answer.run.summary.cancelled, 2, '还在排队的两句立即被标记取消');
  const finished = await waitRun(id, (r) => r.state === 'cancelled');
  assert.equal(finished.rows.every((r) => r.status === 'cancelled'), true);
  assert.ok(bridge.state.cancelCalls >= 1, '调用了底层任务的取消接口');
  assert.equal(bridge.calls.length, 1, '取消后排队的句子一个都没再启动');
  // 幂等：已完成批次再 cancel 不报错
  assert.equal((await call(`/dub-script/runs/${id}/cancel`, 'POST')).status, 200);
  assert.equal((await call('/dub-script/runs/no-such-run')).status, 404);
});

test('captions endpoint writes both .vtt for timeline and .srt entity file with unique names, and serves SRT download', async () => {
  const cues = [
    { startSec: 0, endSec: 2.5, text: '张三：你好' },
    { startSec: 2.7, endSec: 5, text: '第二句台词' },
  ];
  const r1 = await call('/dub-script/captions', 'POST', { folder: projectA, name: '多人配音:测试', cues });
  assert.equal(r1.status, 200);
  assert.match(r1.answer.vttSrc, /^captions\/.*\.vtt$/);
  assert.match(r1.answer.srtSrc, /^captions\/.*\.srt$/);
  assert.ok(!r1.answer.srtSrc.includes(':'), '文件名里的非法字符被清理');

  const srtDisk = readFileSync(join(projectA, r1.answer.srtSrc), 'utf8');
  assert.equal(srtDisk, '1\n00:00:00,000 --> 00:00:02,500\n张三：你好\n\n2\n00:00:02,700 --> 00:00:05,000\n第二句台词\n');
  const vttDisk = readFileSync(join(projectA, r1.answer.vttSrc), 'utf8');
  assert.ok(vttDisk.startsWith('WEBVTT'));
  assert.match(vttDisk, /00:00:00\.000 --> 00:00:02\.500/);

  // 同名再生成不覆盖已有文件
  const r2 = await call('/dub-script/captions', 'POST', { folder: projectA, name: '多人配音:测试', cues });
  assert.notEqual(r2.answer.srtSrc, r1.answer.srtSrc);
  assert.ok(readFileSync(join(projectA, r1.answer.srtSrc), 'utf8').includes('张三：你好'));

  // SRT 下载接口返回附件且内容一致；路径穿越拒绝
  const dl = await fetch(`${base}/dub-script/srt-file?folder=${encodeURIComponent(projectA)}&src=${encodeURIComponent(r1.answer.srtSrc)}`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-type') ?? '', /subrip/);
  assert.match(dl.headers.get('content-disposition') ?? '', /attachment/);
  assert.equal(await dl.text(), srtDisk);
  assert.equal((await fetch(`${base}/dub-script/srt-file?folder=${encodeURIComponent(projectA)}&src=${encodeURIComponent('../package.json')}`)).status, 400);

  assert.equal((await call('/dub-script/captions', 'POST', { folder: projectA, cues: [] })).answer.code, 'cues-empty');
  assert.equal((await call('/dub-script/captions', 'POST', { folder: projectA, cues: [{ startSec: -1, endSec: 2, text: '负时间' }] })).answer.code, 'cue-time-bad');
});

test('pure buildSrt/normalizeCues and voice sample audio route (/api/voices/<id>/audio)', async () => {
  assert.equal(buildSrt(normalizeCues([{ startSec: 1.2344, endSec: 1.2, text: ' 短句 ' }])), '1\n00:00:01,234 --> 00:00:01,284\n短句\n');
  assert.throws(() => normalizeCues([]), /字幕/);

  const audio = await fetch(`${base}/voices/${encodeURIComponent(voiceA)}/audio`);
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get('content-type'), 'audio/wav');
  const buf = Buffer.from(await audio.arrayBuffer());
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.length, wav(5).length, '返回的正是 5 秒 16kHz 样本 WAV 的字节数');
  assert.equal((await fetch(`${base}/voices/does-not-exist-404/audio`)).status, 404);
});
