// @ts-check
/**
 * The voice library as the API answers it (studio/server/local-voices.mjs): the voices that are there, a voice made
 * from a sample, and the sentence that says why a voice cannot be made here.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { SAMPLE_RULES } from '../../src/audio-sample.mjs';

/** The voices are kept in the person's own folder, and the weights are none (this computer's own are not needed). */
const home = mkdtempSync(join(tmpdir(), 'local-voices-route-home-'));
process.env.OPENFILM_HOME = home;
const weights = mkdtempSync(join(tmpdir(), 'local-voices-route-weights-'));
process.env.HHAI_SFX_WEIGHTS = weights;
/* v04 权重链尾追加 prefs 的模型根目录：也指到测试自己的空目录，绝不读到本机真实的模型根目录 */
writeFileSync(join(home, 'prefs.json'), JSON.stringify({ modelRoot: weights, modelFolders: [] }));
/* the voice service of its own is nowhere: this computer has no engine that can make a voice */
process.env.HHAI_INDEXTTS_URL = 'http://127.0.0.1:9';

const { voicesRoute } = await import('./local-voices.mjs');
const { json } = await import('./http.mjs');
const { saveVoice } = await import('../../src/local-voices.mjs');

/** @type {import('node:http').Server} */
let api;
let base = '';
before(async () => {
  api = createServer((req, res) => {
    const parts = (req.url ?? '').split('/').filter(Boolean).slice(2);
    voicesRoute(req, res, parts).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) }));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (api.address()).port}/api/voices`;
});
after(() => { api.close(); rmSync(home, { recursive: true, force: true }); rmSync(weights, { recursive: true, force: true }); });

/**
 * @param {string} path @param {string} [method] @param {unknown} [body]
 */
const call = async (path, method = 'GET', body = undefined) => {
  const res = await fetch(`${base}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, answer: /** @type {any} */ (await res.json().catch(() => ({}))) };
};

/** A plain 16 kHz mono WAV of `seconds`, with a sound in it. @param {number} seconds */
function wav(seconds) {
  const rate = 16000;
  const samples = Math.round(rate * seconds);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + samples * 2, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(samples * 2, 40);
  const body = Buffer.alloc(samples * 2);
  for (let at = 0; at < samples; at++) body.writeInt16LE(Math.round(Math.sin(at / 20) * 12000), at * 2);
  return Buffer.concat([head, body]);
}

/** Whether ffmpeg is here (reading a sample into a plain recording needs it). */
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the voices that are there are listed, each with its small waveform', async () => {
  const voice = await saveVoice({ name: '小夏', sample: wav(5), seconds: 5, engine: 'indextts2', model: 'indextts2', language: 'zh' });
  const { status, answer } = await call('');
  assert.equal(status, 200);
  assert.equal(answer.voices.length, 1);
  assert.equal(answer.voices[0].id, voice.id);
  assert.equal(answer.voices[0].name, '小夏');
  assert.equal(answer.voices[0].seconds, 5);
  assert.equal(answer.voices[0].waveform.length, 64);

  const one = await call(`/${voice.id}`);
  assert.equal(one.status, 200);
  assert.equal(one.answer.voice.name, '小夏');
  const gone = await call(`/${voice.id}`, 'DELETE');
  assert.equal(gone.status, 200);
  assert.equal((await call('')).answer.voices.length, 0);
});

test('a voice that is not there is a 404', async () => {
  assert.equal((await call('/v-nothing-like-this')).status, 404);
});

test('a request without a sample says what is missing', async () => {
  const { status, answer } = await call('', 'POST', { name: '没有样本' });
  assert.equal(status, 400);
  assert.match(answer.error, /sample|reference/);
});

test('a voice that cannot be made here says so in Chinese, with what to do about it', async (t) => {
  if (!hasFfmpeg) return t.skip('ffmpeg is not on the PATH');
  /* 指名 IndexTTS 2：它只靠 HHAI_INDEXTTS_URL（上面指到没人听的端口）。不指名时落到的 audio.cpp 与它随包的
     MOSS 权重是这台电脑上真实存在的，有引擎的机器会正确返回 200 —— 那条断言只在「这台电脑没有引擎」时成立，
     不是本测试要证明的事。指名后 424 与机器上装了什么无关。 */
  const { status, answer } = await call('', 'POST', { name: '试试', sample: wav(5).toString('base64'), model: 'indextts2' });
  assert.equal(status, 424, 'the engine cannot run here');
  assert.ok(['runtime-missing', 'engine-missing', 'weights-missing'].includes(answer.code), `the code is said: ${answer.code}`);
  assert.match(answer.error, /[一-鿿]/, 'in Chinese');
  assert.ok(answer.action, 'and what to do about it');
});

test('a sample too short is refused, with what to do about it', async (t) => {
  if (!hasFfmpeg) return t.skip('ffmpeg is not on the PATH');
  const { status, answer } = await call('', 'POST', { name: '太短', sample: wav(1).toString('base64') });
  assert.equal(status, 400);
  assert.equal(answer.code, 'sample-bad');
  /* 太短的那条说的是下限（src/voices.mjs 的 checkSample），不是整个区间 */
  assert.match(answer.action, new RegExp(`${SAMPLE_RULES.minSeconds} 秒以上`));
});
