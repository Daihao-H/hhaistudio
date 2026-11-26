// @ts-check
/**
 * IndexTTS 2 is a service of its own on this computer (indextts.mjs): what the page is told about it, the folder it is
 * in, and that a missing folder is answered in Chinese with what to do. A small HTTP server stands in for the service
 * here (its /api/v1/health): no Python is started, no weight is read.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

/* an IndexTTS folder of the same shape as a real one: server.py and start_server.bat */
const indextts = mkdtempSync(join(tmpdir(), 'indextts-folder-'));
writeFileSync(join(indextts, 'server.py'), '');
writeFileSync(join(indextts, 'start_server.bat'), '');
writeFileSync(join(indextts, 'stop_server.bat'), '');
const home = mkdtempSync(join(tmpdir(), 'indextts-home-'));
process.env.OPENFILM_HOME = home;
const prefsFile = join(home, 'prefs.json');
/** @param {number} port @param {string} folder */
const setPrefs = (port, folder = indextts) => {
  process.env.HHAI_INDEXTTS_URL = `http://127.0.0.1:${port}`;
  writeFileSync(prefsFile, JSON.stringify({ indexttsFolder: folder }));
};

/** @type {{ loaded: boolean }} */
const state = { loaded: false };
/** How many times the service was asked to load its model. */
let loadAsked = 0;

const fake = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://fake').pathname;
  if (path === '/api/v1/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ model_loaded: state.loaded }));
  }
  if (path === '/api/v1/model/load' && req.method === 'POST') {
    loadAsked += 1;
    state.loaded = true;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, model_loaded: true }));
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
  const { indexttsRoute } = await import('./indextts.mjs');
  const { json } = await import('./http.mjs');
  api = createServer((req, res) => {
    const parts = new URL(req.url ?? '', 'http://studio').pathname.split('/').filter(Boolean).slice(2);
    indexttsRoute(req, res, parts).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) }));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (api.address()).port}/api/local-indextts`;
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

/** A port nothing listens on. */
const freePort = async () => {
  const idle = createServer();
  await new Promise((done) => idle.listen(0, '127.0.0.1', () => done(undefined)));
  const at = /** @type {import('node:net').AddressInfo} */ (idle.address()).port;
  await new Promise((done) => idle.close(() => done(undefined)));
  return at;
};

/** @param {() => boolean} ok */
const waitUntil = async (ok) => {
  for (let i = 0; i < 120 && !ok(); i += 1) await new Promise((done) => setTimeout(done, 50));
};

test('the status says where IndexTTS is, whether it answers, and whether its model is loaded', async () => {
  const loading = (await get('/status')).answer;
  assert.equal(loading.folder, indextts);
  assert.equal(loading.configured, true);
  assert.equal(loading.running, true);
  assert.equal(loading.ready, false);
  assert.equal(loading.loading, true);
  assert.equal(loading.progress, null, 'IndexTTS reports no load ratio');
  assert.equal(loading.port, port, 'the port is the one in HHAI_INDEXTTS_URL');
  assert.match(loading.message, /模型还没加载/, 'what is going on, in Chinese');
  assert.ok(!loading.error);
  assert.match(loading.license, /IndexTTS 2/, 'the licence is said wherever the engine is');

  state.loaded = true;
  const ready = (await get('/status')).answer;
  assert.equal(ready.ready, true);
  assert.equal(ready.loading, false);
  assert.match(ready.message, /已就绪/);
  state.loaded = false;
});

test('the folder is checked before it is kept: server.py and start_server.bat in it', async () => {
  const { readPrefs } = await import('./prefs.mjs');
  const bad = await put('/folder', { path: join(home, 'nowhere') });
  assert.equal(bad.status, 400);
  assert.equal(bad.answer.code, 'bad-request');
  assert.match(bad.answer.error, /IndexTTS 2/);
  assert.match(bad.answer.action, /IndexTTS2\.0_v4/);
  assert.equal(readPrefs().indexttsFolder, indextts, 'what was there before is kept');

  const relative = await put('/folder', { path: 'some/relative' });
  assert.equal(relative.status, 400, 'an absolute path is asked for');

  const mine = mkdtempSync(join(tmpdir(), 'indextts-other-'));
  writeFileSync(join(mine, 'server.py'), '');
  writeFileSync(join(mine, 'start_server.bat'), '');
  const good = await put('/folder', { path: mine });
  assert.equal(good.status, 200);
  assert.equal(good.answer.configured, true);
  assert.equal(good.answer.folder, mine);
  assert.equal(readPrefs().indexttsFolder, mine);
  setPrefs(port);
});

test('start reuses the instance already answering, and asks it to load its model', async () => {
  state.loaded = false;
  const { status, answer } = await post('/start');
  assert.equal(status, 200);
  assert.equal(answer.ok, true);
  assert.equal(answer.running, true);
  await waitUntil(() => loadAsked > 0 && state.loaded);
  assert.ok(loadAsked > 0, 'the model was asked to load');
  assert.equal((await get('/status')).answer.ready, true, 'the page sees it ready once loaded');
});

test('ensureIndextts loads the model before a run, so no click on Start is needed', async () => {
  state.loaded = false;
  const { ensureIndextts } = await import('./indextts.mjs');
  const { port: at } = await ensureIndextts({ timeoutMs: 5000 });
  assert.equal(at, port);
  assert.equal(state.loaded, true);
  assert.equal((await get('/status')).answer.ready, true);
});

test('the engine entry is offered when its folder is found, and says why when it is not', async () => {
  const { indexttsEngine } = await import('./indextts.mjs');
  const found = indexttsEngine();
  assert.equal(found.id, 'indextts2');
  assert.equal(found.available, true);
  assert.deepEqual(found.kinds, ['tts', 'clon']);

  const dead = await freePort();
  setPrefs(dead, join(home, 'nowhere'));
  const missing = indexttsEngine();
  assert.equal(missing.available, false);
  assert.equal(missing.code, 'engine-missing');
  assert.match(missing.reason, /IndexTTS 2/);
  setPrefs(port);
});

test('a folder that is not IndexTTS says so in Chinese, with 424, and nothing is started', async () => {
  const dead = await freePort();
  setPrefs(dead, join(home, 'nowhere'));
  const { status, answer } = await post('/start');
  assert.equal(status, 424);
  assert.equal(answer.code, 'indextts-missing');
  assert.match(answer.error, /没有找到 IndexTTS 2/);
  assert.match(answer.action, /设置/, 'what to do is said too');
  assert.ok(!/Traceback|python\.py/.test(answer.error), 'never the service\'s own words');
  setPrefs(port);
});

test('an unknown path is a 404', async () => {
  const { status } = await get('/nothing');
  assert.equal(status, 404);
});
