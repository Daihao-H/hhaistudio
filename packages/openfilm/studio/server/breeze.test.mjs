// @ts-check
/**
 * Breeze TTS 2 is VoiceLab, a service of its own on this computer (breeze.mjs): what the page is told about it, the
 * voices it offers, what a run posts to it and where the answer is kept, and that stopping it never stops a copy the
 * person started. A small HTTP server stands in for VoiceLab here: no Python is started, no weight is read.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

/* a VoiceLab folder of the same shape as a real one: python\python.exe and app\server\app.py */
const voiceLab = mkdtempSync(join(tmpdir(), 'breeze-voicelab-'));
mkdirSync(join(voiceLab, 'python'), { recursive: true });
mkdirSync(join(voiceLab, 'app', 'server'), { recursive: true });
writeFileSync(join(voiceLab, 'python', 'python.exe'), '');
writeFileSync(join(voiceLab, 'app', 'server', 'app.py'), '');
const home = mkdtempSync(join(tmpdir(), 'breeze-home-'));
process.env.OPENFILM_HOME = home;
const prefsFile = join(home, 'prefs.json');
/** @param {number} port @param {string} [folder] */
const setPrefs = (port, folder = voiceLab) => writeFileSync(prefsFile, JSON.stringify({ breezeFolder: folder, breezePort: port }));

const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(60, 7)]);
/** @type {{ loaded: boolean, phase: string, busy: boolean, ratio: number, error: string | null }} */
const state = { loaded: false, phase: 'loading', busy: false, ratio: 0.4, error: null };
/** @type {{ headers: Record<string, string | string[] | undefined>, body: string } | null} */
let lastTts = null;
let presetsAsked = 0;
/** a run that never answers, until /api/cancel ends it: the cancellation test */
let slow = false;
let cancelAsked = 0;
/** @type {import('node:http').ServerResponse | null} */
let held = null;

/** @param {import('node:http').ServerResponse} res @param {unknown} body */
const send = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
/** @param {import('node:http').IncomingMessage} req */
const readAll = async (req) => { const chunks = []; for await (const one of req) chunks.push(one); return Buffer.concat(chunks).toString('utf8'); };

const fake = createServer(async (req, res) => {
  const path = new URL(req.url ?? '/', 'http://fake').pathname;
  if (path === '/api/status') return send(res, { loaded: state.loaded, phase: state.phase, busy: state.busy, error: state.error, device: 'cpu' });
  if (path === '/api/progress') return send(res, { active: !state.loaded, ratio: state.ratio, stage: 'model_load' });
  if (path === '/api/model/load') { state.phase = 'loading'; return send(res, { ok: true }); }
  if (path === '/api/cancel') { cancelAsked += 1; held?.destroy(); held = null; return send(res, { ok: true }); }
  if (path === '/api/presets') { presetsAsked += 1; return send(res, { items: [{ id: 'p1', name: '我的音色' }, { id: 'p2' }] }); }
  if (path === '/api/tts') {
    lastTts = { headers: req.headers, body: await readAll(req) };
    if (slow) { held = res; return undefined; }
    res.writeHead(200, { 'content-type': 'audio/wav', 'x-duration': '1.5' });
    return res.end(WAV);
  }
  res.writeHead(404);
  res.end();
});

/** @type {import('node:http').Server} */
let api;
let base = '';
let port = 0;
before(async () => {
  await new Promise((done) => fake.listen(0, '127.0.0.1', () => done(undefined)));
  port = /** @type {import('node:net').AddressInfo} */ (fake.address()).port;
  setPrefs(port);
  const { breezeRoute } = await import('./breeze.mjs');
  const { json } = await import('./http.mjs');
  api = createServer((req, res) => {
    const parts = new URL(req.url ?? '', 'http://studio').pathname.split('/').filter(Boolean).slice(2);
    breezeRoute(req, res, parts).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) }));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (api.address()).port}/api/breeze`;
});
after(() => { fake.close(); api.close(); });

/** @param {string} path */
const get = async (path) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, answer: /** @type {any} */ (await res.json()) };
};
/** @param {string} path */
const post = async (path) => {
  const res = await fetch(`${base}${path}`, { method: 'POST' });
  return { status: res.status, answer: /** @type {any} */ (await res.json()) };
};
/** @param {string} path @param {unknown} body */
const put = async (path, body) => {
  const res = await fetch(`${base}${path}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, answer: /** @type {any} */ (await res.json()) };
};
/** @param {() => boolean} ok */
const waitUntil = async (ok) => {
  for (let i = 0; i < 120 && !ok(); i += 1) await new Promise((done) => setTimeout(done, 50));
};

test('the status says where VoiceLab is, whether it answers, and how far a load is', async () => {
  const loading = (await get('/status')).answer;
  assert.equal(loading.folder, voiceLab);
  assert.equal(loading.configured, true);
  assert.equal(loading.running, true);
  assert.equal(loading.ready, false);
  assert.equal(loading.loading, true);
  assert.equal(loading.progress, 0.4, 'the load ratio, 0–1');
  assert.equal(loading.port, port);
  assert.match(loading.message, /模型正在加载/, 'what is going on, in Chinese');
  assert.ok(!loading.error);
  assert.match(loading.license, /非商业/, 'the licence is said wherever the engine is');

  state.loaded = true;
  state.phase = 'ready';
  state.ratio = 0;
  const ready = (await get('/status')).answer;
  assert.equal(ready.ready, true);
  assert.equal(ready.loading, false);
  assert.equal(ready.progress, null, 'nothing to report once it is ready');
});

test('the folder is checked before it is kept: Python and the service script in it', async () => {
  const { readPrefs } = await import('./prefs.mjs');
  const bad = await put('/folder', { path: join(home, 'nowhere') });
  assert.equal(bad.status, 400);
  assert.equal(bad.answer.code, 'bad-request');
  assert.match(bad.answer.error, /VoiceLab/);
  assert.match(bad.answer.action, /BreezeTTS2_V3/);
  assert.equal(readPrefs().breezeFolder, voiceLab, 'what was there before is kept');

  const relative = await put('/folder', { path: 'some/relative' });
  assert.equal(relative.status, 400, 'an absolute path is asked for');

  const mine = mkdtempSync(join(tmpdir(), 'breeze-other-'));
  mkdirSync(join(mine, 'python'), { recursive: true });
  mkdirSync(join(mine, 'app', 'server'), { recursive: true });
  writeFileSync(join(mine, 'python', 'python.exe'), '');
  writeFileSync(join(mine, 'app', 'server', 'app.py'), '');
  const good = await put('/folder', { path: mine });
  assert.equal(good.status, 200);
  assert.equal(good.answer.configured, true);
  assert.equal(good.answer.folder, mine);
  assert.equal(readPrefs().breezeFolder, mine);
  setPrefs(port);
});

test('start reuses the instance already answering, and comes back once its model is loaded', async () => {
  const { status, answer } = await post('/start');
  assert.equal(status, 200);
  assert.equal(answer.ok, true);
  assert.equal(answer.running, true);
  assert.equal(answer.ready, true);
  assert.equal(answer.loading, false);
  assert.match(answer.message, /就绪/);
});

test('a cancelled run tells VoiceLab to stop, and is answered as cancelled', async () => {
  const { breezeSpeech } = await import('./breeze.mjs');
  slow = true;
  lastTts = null;
  const before = cancelAsked;
  const ctrl = new AbortController();
  const pending = breezeSpeech({ port, text: '慢一点读', signal: ctrl.signal }).then(() => null, (/** @type {any} */ e) => e);
  await waitUntil(() => Boolean(lastTts));
  ctrl.abort();
  const err = await pending;
  assert.equal(err?.code, 'cancelled');
  await waitUntil(() => cancelAsked > before);
  assert.ok(cancelAsked > before, 'VoiceLab was told to cancel');
  slow = false;
  held = null;
});

test('the voices are the built-in designs, and VoiceLab\'s presets when it answers — and are only the designs when it does not', async () => {
  const { status, answer } = await get('/voices');
  assert.equal(status, 200);
  assert.match(answer.license, /非商业许可/);
  const designs = answer.voices.filter((/** @type {any} */ v) => v.kind === 'design');
  assert.ok(designs.length >= 12 && designs.length <= 20, `${designs.length} designs`);
  assert.ok(designs.every((/** @type {any} */ v) => (v.lang === 'zh' || v.lang === 'en') && typeof v.instruction === 'string' && v.instruction));
  const preset = answer.voices.find((/** @type {any} */ v) => v.id === 'preset:p1');
  assert.deepEqual(preset, { id: 'preset:p1', name: '我的音色', lang: 'clone', kind: 'preset' });
  assert.ok(answer.voices.some((/** @type {any} */ v) => v.id === 'preset:p2' && v.name === 'p2'), 'a preset without a name is still usable');
  assert.ok(presetsAsked > 0);

  /* nothing answers on this port: the designs alone, and still a 200 */
  const closed = createServer();
  await new Promise((done) => closed.listen(0, '127.0.0.1', () => done(undefined)));
  const dead = /** @type {import('node:net').AddressInfo} */ (closed.address()).port;
  await new Promise((done) => closed.close(() => done(undefined)));
  setPrefs(dead);
  const alone = await get('/voices');
  assert.equal(alone.status, 200);
  assert.equal(alone.answer.voices.length, designs.length);
  assert.ok(alone.answer.voices.every((/** @type {any} */ v) => v.kind === 'design'));
  setPrefs(port);
});

test('a run posts the words, the voice and the seed, and keeps the audio it answers with', async () => {
  const { breezeSpeech } = await import('./breeze.mjs');
  const out = join(home, 'breeze.wav');
  const made = await breezeSpeech({ port, text: '你好，[笑] 今天怎么样？', instruction: '温暖、稍慢的女声', presetId: 'preset:p1', seed: 42, out });
  assert.ok(lastTts);
  assert.equal(lastTts.headers['content-type']?.toString().startsWith('multipart/form-data'), true);
  for (const part of ['name="mode"', 'direction', 'name="text"', '今天怎么样', 'name="instruction"', '温暖、稍慢的女声', 'name="preset_id"', 'p1', 'name="seed"', '42']) {
    assert.ok(lastTts.body.includes(part), part);
  }
  /* 引导强度默认 1（VoiceLab 自己的默认值）：4 实测会让音高失控，出「电话音」 */
  assert.ok(lastTts.body.includes('name="cfg_scale"\r\n\r\n1'), 'the guidance strength defaults to 1');
  assert.ok(!lastTts.body.includes('preset:p1'), 'the preset id is VoiceLab\'s own, without the page\'s prefix');
  assert.ok(existsSync(out));
  assert.deepEqual(readFileSync(out), WAV, 'what it answered with is what is kept');
  assert.equal(made.duration, 1.5, 'the seconds it reports are kept');

  /* a clone: the reference audio and its transcript, and cfg_scale 1.0 — VoiceLab refuses 4 for cloning */
  const sample = join(home, 'sample.wav');
  writeFileSync(sample, Buffer.from('reference audio'));
  await breezeSpeech({ port, text: '这是克隆出来的。', refAudio: sample, refText: '这是我的声音样本。' });
  assert.ok(lastTts);
  for (const part of ['name="mode"', 'clone', 'name="ref_audio"', 'sample.wav', 'name="ref_text"', '这是我的声音样本。', 'name="cfg_scale"', '1.0']) {
    assert.ok(lastTts.body.includes(part), part);
  }
  assert.ok(!lastTts.body.includes('preset_id'));
  assert.ok(!lastTts.body.includes('name="instruction"'));

  /* 说了要用多强的引导，就照着说 */
  await breezeSpeech({ port, text: '慢一点。', instruction: '温柔的女声', cfgScale: 2, out: join(home, 'breeze2.wav') });
  assert.ok(lastTts);
  assert.ok(lastTts.body.includes('name="cfg_scale"\r\n\r\n2'), 'the guidance strength asked for is the one sent');
});

test('a folder that is not VoiceLab says so in Chinese, with 424, and nothing is started', async () => {
  /* a port nothing answers on, so that the folder is what this is about */
  const idle = createServer();
  await new Promise((done) => idle.listen(0, '127.0.0.1', () => done(undefined)));
  const free = /** @type {import('node:net').AddressInfo} */ (idle.address()).port;
  await new Promise((done) => idle.close(() => done(undefined)));
  setPrefs(free, join(home, 'nowhere'));
  const { status, answer } = await post('/start');
  assert.equal(status, 424);
  assert.equal(answer.code, 'breeze-missing');
  assert.match(answer.error, /没有找到 Breeze TTS 2/);
  assert.match(answer.action, /设置/, 'what to do is said too');
  assert.ok(!/Traceback|python\.exe/.test(answer.error), 'never the engine\'s own words');
  setPrefs(port);
});

test('a python that cannot start fails with 424, says why, and what to do', async () => {
  const broken = mkdtempSync(join(tmpdir(), 'breeze-broken-'));
  mkdirSync(join(broken, 'python'), { recursive: true });
  mkdirSync(join(broken, 'app', 'server'), { recursive: true });
  /* a folder of the right shape, but `python.exe` is no program: spawn answers with an error, no Python is run */
  writeFileSync(join(broken, 'python', 'python.exe'), 'this is not an executable');
  writeFileSync(join(broken, 'app', 'server', 'app.py'), '');
  const idle = createServer();
  await new Promise((done) => idle.listen(0, '127.0.0.1', () => done(undefined)));
  const free = /** @type {import('node:net').AddressInfo} */ (idle.address()).port;
  await new Promise((done) => idle.close(() => done(undefined)));
  setPrefs(free, broken);
  const { status, answer } = await post('/start');
  assert.equal(status, 424);
  assert.equal(answer.code, 'engine-missing');
  assert.match(answer.error, /没有启动|没有回应/, 'what went wrong');
  assert.match(answer.action, /目录|驱动|内存/, 'and what to check');
  setPrefs(port);
});

test('stop leaves alone an instance the person started', async () => {
  const { stopBreeze } = await import('./breeze.mjs');
  const said = await stopBreeze();
  assert.equal(said.stopped, false);
  assert.equal(said.external, true);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/status`)).ok, true, 'it is still there');

  const viaApi = await post('/stop');
  assert.equal(viaApi.status, 200);
  assert.equal(viaApi.answer.stopped, false);
  assert.equal(viaApi.answer.external, true);
});

/** A port nothing listens on: `liveStatus` is null and `portOpen` is false there. */
async function closedPort() {
  const idle = createServer();
  await new Promise((done) => idle.listen(0, '127.0.0.1', () => done(undefined)));
  const free = /** @type {import('node:net').AddressInfo} */ (idle.address()).port;
  await new Promise((done) => idle.close(() => done(undefined)));
  return free;
}

/**
 * 2026-12-29 一台新装机上，状态轮询与生成撞在一起，同一个端口被拉起三个 python：只有第一个绑上 7870，
 * 另两个 `[Errno 10048]` 退掉，界面刷的是「409 正在生成或加载中」。同一个端口只许起一个。
 */
test('two callers arriving together spawn one VoiceLab, not two', async () => {
  const { startBreeze, testHooks } = await import('./breeze.mjs');
  const { EventEmitter } = await import('node:events');
  const free = await closedPort();
  setPrefs(free);
  let spawned = 0;
  /** the shape spawnSidecar listens on: pid + streams + exit; nothing is really started */
  const child = Object.assign(new EventEmitter(), { pid: 4242, stdout: null, stderr: null, kill() {}, unref() {} });
  testHooks.spawn = () => { spawned += 1; return /** @type {any} */ (child); };
  try {
    const both = await Promise.allSettled([startBreeze({ waitMs: 0 }), startBreeze({ waitMs: 0 })]);
    assert.equal(spawned, 1, 'one spawn is enough; the second sees own.child and only waits');
    assert.ok(both.every((one) => one.status === 'rejected'), 'waitMs 0 时两次都如实说「没有回应」');
  } finally {
    child.emit('exit', 1);
    delete testHooks.spawn;
    setPrefs(port);
  }
});
