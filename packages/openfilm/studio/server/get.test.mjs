import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VERBS, WHERE_TO_CONNECT, catalog, checkArgs, runGet, services } from './get.mjs';
import { wav } from './providers/common.mjs';
import { changeSettings, providersFile } from './keys.mjs';
import { listProviders } from './providers/index.mjs';
import { startStudio } from './server.mjs';
import { filmHtml } from '../../src/film-doc.mjs';

/* OpenFilm's service is asked what it offers: nowhere here (a port that refuses at once) */
process.env.OPENFILM_API_URL ??= 'http://127.0.0.1:9';

/**
 * A fake OpenAI on 127.0.0.1 (OPENFILM_OPENAI_URL points here), answering as it does. `refuse`, when set, answers every
 * request instead. `calls` records every request.
 */
let service, base, scratch, testHome, emptyWeights;
const calls = [];
/** @type {((call: object) => [number, unknown]) | null} */
let refuse = null;

/** WAV bytes (16-bit mono, 24 kHz); wavSeconds reads the byte rate, so this plays 1 second */
const SPEECH = Buffer.from(wav(new Uint8Array(2 * 24000), 24000));
const SAID = 'Hello there.';

function answer(call) {
  if (call.path === '/v1/audio/speech') return [200, SPEECH];
  if (call.path === '/v1/audio/transcriptions') {
    return [200, { text: 'One two.', duration: 1, language: 'en', words: [{ word: 'One', start: 0.1, end: 0.4 }, { word: 'two.', start: 0.5, end: 0.9 }] }];
  }
  if (call.path === '/v1/responses') {
    return [200, { output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ lines: [] }) }] }] }];
  }
  return [404, {}];
}

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'of-get-'));
  service = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const url = new URL(req.url, 'http://x');
    const call = { method: req.method, path: url.pathname, headers: req.headers, body: Buffer.concat(chunks) };
    calls.push(call);
    const [status, body] = (refuse ?? answer)(call);
    if (Buffer.isBuffer(body)) res.writeHead(status, { 'content-type': 'application/octet-stream' }).end(body);
    else res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((done) => service.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${service.address().port}`;
  testHome = mkdtempSync(join(tmpdir(), 'get-test-home-'));
  emptyWeights = mkdtempSync(join(tmpdir(), 'get-test-empty-weights-'));
  Object.assign(process.env, { OPENFILM_HOME: testHome, OPENFILM_LIBRARY: join(scratch, 'library'), OPENFILM_OPENAI_URL: base });
  /* v04 权重链尾追加 prefs 的模型根目录：指到测试自己的空目录，别让本机真实权重改变 local provider 的可用性 */
  writeFileSync(join(testHome, 'prefs.json'), JSON.stringify({ modelRoot: emptyWeights, modelFolders: [] }));
  for (const p of [...listProviders(), { env: 'GOOGLE_API_KEY' }]) delete process.env[p.env];
});
after(() => {
  service.close();
  rmSync(testHome, { recursive: true, force: true });
  rmSync(emptyWeights, { recursive: true, force: true });
});

/** A kind that is not connected, as the note names it: with the services that make it. */
const unconnected = (verb) => {
  const names = listProviders().filter((p) => p.verbs.includes(verb)).map((p) => p.name).sort((a, b) => a.localeCompare(b));
  return `${verb} (${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]})`;
};
const CONNECT_ONE = `Each works only once the person connects a service that makes it. ${WHERE_TO_CONNECT}`;

beforeEach(async () => {
  calls.length = 0;
  refuse = null;
  rmSync(providersFile(), { force: true });
  await changeSettings((s) => { s.keys.openai = 'sk-test-0123456789'; s.use = { tts: 'openai', asr: 'openai', image: 'openai', translate: 'openai' }; });
});

let projects = 0;
function project(film = { stage: { w: 1920, h: 1080 }, tracks: [] }) {
  const root = join(scratch, `p${++projects}`);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'film.html'), filmHtml(film));
  return root;
}

test('tts: the file lands, and the receipt says what landed, not what it cost', async () => {
  const root = project();
  const receipt = JSON.parse(await runGet(root, 'tts', { out: 'intro', text: SAID, voice: 'marin' }));
  assert.equal(receipt.src, 'assets/audio/vo/intro.wav');
  assert.equal(receipt.dur, 1);
  assert.equal(receipt.transcript, 'none: the service does not time words; `get asr --src` makes one');
  assert.ok(existsSync(join(root, 'assets/audio/vo/intro.wav')));
  /* OpenAI times no words, so a voice-over has no transcript to write: get asr makes one */
  assert.equal(existsSync(join(root, 'assets/audio/vo/intro.vtt')), false);
  assert.equal(calls.find((c) => c.path === '/v1/audio/speech').headers.authorization, 'Bearer sk-test-0123456789');
});

test('asr: the words it times land as a transcript beside the recording', async () => {
  const root = project();
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets/talk.wav'), SPEECH);
  const receipt = JSON.parse(await runGet(root, 'asr', { src: 'assets/talk.wav' }));
  assert.equal(receipt.text, 'One two.');
  assert.equal(receipt.transcript, 'assets/talk.vtt');
  const vtt = readFileSync(join(root, 'assets/talk.vtt'), 'utf8');
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /One <00:00:00\.\d{3}>two\./);
});

test('music takes --max-duration as a ceiling, kept apart from the --sec target', async () => {
  const root = project();
  const only = await checkArgs(root, 'music', { out: 'song', prompt: 'jazz', 'max-duration': '90' });
  assert.equal(only['max-duration'], 90);
  assert.equal(only.sec, undefined, '上限不是目标：自动档两样都不发，手动档对 ACE 只发上限');
  const both = await checkArgs(root, 'music', { out: 'song', prompt: 'jazz', sec: '60', 'max-duration': '90' });
  assert.deepEqual([both.sec, both['max-duration']], [60, 90]);
  await assert.rejects(checkArgs(root, 'music', { out: 'song', prompt: 'jazz', 'max-duration': '900' }), /from 3 to 600/);
  await assert.rejects(checkArgs(root, 'sfx', { out: 'hit', prompt: 'tap', 'max-duration': '90' }), /sfx has no --max-duration/);
});

test('music takes the ACE plan flags and the source-song pair; sfx still refuses them', async () => {
  const root = project();
  /* 计划级参数 + 留乐谱 + 源歌对：数字进 checkArgs 前是字符串，出来是数字；布尔 flag 出来是 true */
  const song = 'a'.repeat(32);
  const plan = await checkArgs(root, 'music', {
    out: 'song', prompt: 'jazz', bpm: '96', keyscale: 'C major', timesignature: '4',
    'leave-score': 'true', 'source-song': song, 'keep-seconds': '45',
  });
  assert.deepEqual([plan.bpm, plan.keyscale, plan.timesignature, plan['leave-score'], plan['source-song'], plan['keep-seconds']],
    [96, 'C major', 4, true, song, 45]);
  /* 边界外的当场被拒，说清范围 */
  await assert.rejects(checkArgs(root, 'music', { out: 'song', prompt: 'jazz', bpm: '19' }), /from 20 to 300/);
  await assert.rejects(checkArgs(root, 'music', { out: 'song', prompt: 'jazz', timesignature: '13' }), /from 1 to 12/);
  await assert.rejects(checkArgs(root, 'music', { out: 'song', prompt: 'jazz', 'keep-seconds': '601' }), /from 1 to 600/);
  /* 源歌是 ACE 的会话编号，不是项目路径：`id` 类型不做路径校验，否则合法的编号也会被拒 */
  await assert.ok(checkArgs(root, 'music', { out: 'song', prompt: 'jazz', 'source-song': song }));
  /* 只有 ACE 的分支读这些 flag：audio.cpp 那条路（sfx 等）不认识，未声明的 flag 在这里就被拒 */
  await assert.rejects(checkArgs(root, 'sfx', { out: 'hit', prompt: 'tap', bpm: '96' }), /sfx has no --bpm/);
  await assert.rejects(checkArgs(root, 'sfx', { out: 'hit', prompt: 'tap', 'source-song': song }), /sfx has no --source-song/);
});

test('a run with nothing connected says which services make it, and where to connect one', async () => {
  await changeSettings((s) => { delete s.keys.openai; });
  const root = project();
  await assert.rejects(runGet(root, 'tts', { out: 'intro', text: SAID, voice: 'marin' }), new RegExp(`Not connected here: ${unconnected('tts').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
});

test('catalog: only the verbs something connected makes, with the ones that are not named', async () => {
  const { verbs, note } = await catalog();
  assert.ok(verbs.some((v) => v.verb === 'tts'));
  assert.ok(verbs.some((v) => v.verb === 'image'));
  for (const v of verbs) assert.ok(VERBS[v.verb], v.verb);
  const missing = ['music', 'sfx', 'cutout', 'video'].filter((v) => !verbs.some((x) => x.verb === v));
  if (missing.length) assert.match(note ?? '', /Not connected here: /);
  assert.equal(verbs.some((v) => v.verb === 'call'), false, 'listed only once there is one');
  const video = await catalog('video');
  assert.deepEqual(video.verbs.map((v) => v.verb), ['video'], 'offered, so its help is shown');
  assert.match(video.note ?? '', /Not connected here: video/);
});

test('the services list names only what is left, and what each makes', async () => {
  const text = services();
  assert.match(text, /OpenAI \(voice-over, images, transcripts, subtitle translation\)/);
  assert.doesNotMatch(text, /ElevenLabs|fal\.ai|Brave|Tavily|Keenable|Pexels|Pixabay|Azure|Groq|Inworld|Cartesia|MiMo/);
});

