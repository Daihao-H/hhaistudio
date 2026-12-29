import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { after, before, test } from 'node:test';

/* the models as the library publishes them, listed with their sums in the package's local-models.json: two
   transcription models, a big one of two files and a small one */
const host = mkdtempSync(join(tmpdir(), 'library-host-'));
const files = { 'models/whisper-large-v3-turbo/encoder.onnx': 'onnx bytes', 'models/whisper-large-v3-turbo/config.json': 'vocab bytes' };
const whisper = { 'models/whisper-small/config.json': '{}' };
for (const [rel, body] of Object.entries({ ...files, ...whisper })) { mkdirSync(join(host, rel, '..'), { recursive: true }); writeFileSync(join(host, rel), body); }
const listed = (/** @type {Record<string, string>} */ some) => Object.entries(some).map(([path, body]) => ({ path, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }));
const pkg = mkdtempSync(join(tmpdir(), 'library-package-'));
writeFileSync(join(pkg, 'local-models.json'), JSON.stringify({ version: 1, models: [{ id: 'whisper-small', files: listed(whisper) }, { id: 'whisper-large-v3-turbo', files: listed(files) }] }));
const library = createServer((req, res) => {
  /* only what is in the fake library's folder */
  const at = resolve(host, decodeURIComponent(req.url ?? '').replace(/^\/library\//, ''));
  try {
    if (!at.startsWith(host + sep)) throw new Error('outside');
    res.end(readFileSync(at));
  } catch { res.writeHead(404); res.end(); }
});

/** @type {import('node:http').Server} */
let api;
let base = '';
before(async () => {
  await new Promise((done) => library.listen(0, '127.0.0.1', () => done(undefined)));
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (library.address()).port}/library`;
  process.env.OPENFILM_LIBRARY_CACHE = mkdtempSync(join(tmpdir(), 'library-cache-'));
  process.env.OPENFILM_BUILT_IN_LIBRARY = pkg;
  /* the choices of Settings → Services, which a model coming or going moves: the test's own */
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'local-models-home-'));
  /* the person's own weights on this computer are listed beside the library's (src/local-weights.mjs): an empty
     folder, so that this test says the same thing on a computer that has none and on one that has them */
  process.env.HHAI_SFX_WEIGHTS = mkdtempSync(join(tmpdir(), 'local-models-weights-'));
  /* v04 权重链把 prefs 的模型根目录追加在链尾（src/local-weights.mjs）：也指到同一个空目录，
     让模型清单在任何机器上都一样（不读到本机真实的模型根目录与其内容）。
     ACE Music V1 Flash 是一个「文件夹即服务」的引擎（studio/server/ace-music.mjs）：本机真装了它时，
     music 一栏会只剩它一个候选，测试里的音乐生成就会去起那个服务。指到一个空文件夹 —— prefs 里明确给过的
     文件夹不会回退到别处 —— 于是这台机器有没有装 ACE Music，这个文件说的都是同一件事。 */
  writeFileSync(join(process.env.OPENFILM_HOME, 'prefs.json'), JSON.stringify({
    modelRoot: process.env.HHAI_SFX_WEIGHTS, modelFolders: [],
    aceMusicDir: mkdtempSync(join(tmpdir(), 'local-models-no-ace-music-')),
  }));
  const { localModelsRoute } = await import('./local-models.mjs');
  const { json } = await import('./http.mjs');
  api = createServer((req, res) => {
    /* pathname only: a query (?path=, the folders API's) is read by the route itself */
    const parts = new URL(req.url ?? '', 'http://studio').pathname.split('/').filter(Boolean).slice(2);
    localModelsRoute(req, res, parts).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) }));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (api.address()).port}/api/local-models`;
});
after(() => { library.close(); api.close(); for (const one of [project, process.env.OPENFILM_HOME, process.env.OPENFILM_LIBRARY_CACHE, process.env.HHAI_SFX_WEIGHTS, pkg]) { if (one) try { rmSync(one, { recursive: true, force: true }); } catch { /* 已被删掉 */ } } });

const call = async (/** @type {string} */ path, method = 'GET', body = undefined) => {
  const res = await fetch(`${base}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, models: /** @type {{ models?: any[] }} */ (await res.json()).models };
};

/** The API's answer as it is, with what it says about a failure. */
const ask = async (/** @type {string} */ path, method = 'GET', body = undefined) => {
  const res = await fetch(`${base}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, answer: /** @type {any} */ (await res.json().catch(() => ({}))) };
};

/**
 * 生成是任务化的：POST 立刻回 202 + taskId，结果从 runs/<id> 取。
 * 等它结束（成功或失败），返回最后那条状态。
 * @param {{ status: number, answer: any }} started
 */
const awaitRun = async (started) => {
  assert.equal(started.status, 202, 'the request only starts the run');
  assert.equal(started.answer.state, 'running');
  assert.equal(typeof started.answer.taskId, 'string');
  for (let i = 0; i < 100; i++) {
    const data = /** @type {any} */ (await (await fetch(`${base}/runs/${started.answer.taskId}`)).json());
    if (data.state === 'running') { await new Promise((done) => setTimeout(done, 50)); continue; }
    return data;
  }
  throw new Error('the run did not end');
};

/** A project of its own, with the film the routes want. */
const project = mkdtempSync(join(tmpdir(), 'local-models-project-'));
writeFileSync(join(project, 'film.html'), '<html></html>');

test('a local model is installed, turned off and on, and uninstalled', async () => {
  /* the library's own models, each with where it stands; the services of their own (ACE Music V1 Flash) are listed
     beside them and have their own tests below */
  const ownModels = (/** @type {any[] | undefined} */ list) => list
    ?.filter((m) => m.id !== 'ace-music-v1-flash')
    .map((m) => [m.id, m.kind, m.by, m.installed, m.on, m.builtIn]);
  let { models } = await call('');
  assert.deepEqual(ownModels(models), [
    ['whisper-small', 'asr', 'OpenAI', false, false, false], ['whisper-large-v3-turbo', 'asr', 'OpenAI', false, false, false]]);
  const turbo = () => models?.find((m) => m.id === 'whisper-large-v3-turbo');
  assert.equal(turbo().bytes, 21, 'its files\' size');

  assert.equal((await call('/whisper-large-v3-turbo', 'PUT', { on: true })).status, 409, 'not before it is installed');
  ({ models } = await call('/whisper-large-v3-turbo/install', 'POST'));
  for (let i = 0; i < 100 && !turbo().installed; i++) {
    await new Promise((done) => setTimeout(done, 100));
    ({ models } = await call(''));
  }
  assert.equal(turbo().installed, true, 'fetched and checked, in a process of its own');
  assert.equal(turbo().on, true);

  ({ models } = await call('/whisper-large-v3-turbo', 'PUT', { on: false }));
  assert.deepEqual([turbo().installed, turbo().on], [true, false], 'kept, not used');
  ({ models } = await call('/whisper-large-v3-turbo', 'PUT', { on: true }));
  assert.equal(turbo().on, true);

  ({ models } = await call('/whisper-large-v3-turbo', 'DELETE'));
  assert.deepEqual([turbo().installed, turbo().on], [false, false]);
  for (const rel of Object.keys(files)) assert.equal(existsSync(join(/** @type {string} */ (process.env.OPENFILM_LIBRARY_CACHE), rel)), false, `${rel} thrown away`);

  assert.equal((await call('/someone-else', 'DELETE')).status, 404);
});

test('a model that is part of the checkout cannot be uninstalled', async () => {
  for (const [rel, body] of Object.entries(files)) { mkdirSync(join(pkg, rel, '..'), { recursive: true }); writeFileSync(join(pkg, rel), body); }
  const { models } = await call('/whisper-large-v3-turbo/install', 'POST');
  const turbo = models?.find((m) => m.id === 'whisper-large-v3-turbo');
  assert.deepEqual([turbo.installed, turbo.builtIn], [true, true]);
  assert.equal((await call('/whisper-large-v3-turbo', 'DELETE')).status, 409);
  /* gone from the checkout again for the next test: not installed, and what it made goes too */
  rmSync(join(pkg, 'models'), { recursive: true, force: true });
  assert.equal((await call('')).models?.find((m) => m.id === 'whisper-large-v3-turbo').installed, false);
});

test('a transcription model installed makes transcripts when nothing else was chosen for them, and uninstalled stops', async () => {
  const { readSettings } = await import('./keys.mjs');
  const { chooseProvider } = await import('./providers/index.mjs');
  assert.equal(await chooseProvider('asr'), null);
  let { models } = await call('/whisper-small/install', 'POST');
  for (let i = 0; i < 100 && !models?.find((m) => m.id === 'whisper-small').installed; i++) {
    await new Promise((done) => setTimeout(done, 100));
    ({ models } = await call(''));
  }
  assert.equal((await readSettings()).use.asr, 'local', 'the kind goes to it once it is here');
  assert.equal((await chooseProvider('asr'))?.id, 'local');
  await assert.rejects(chooseProvider('cutout', { via: 'local' }), /No local model for cutout is installed/);

  await call('/whisper-small', 'PUT', { on: false });
  assert.equal((await readSettings()).use.asr, undefined, 'off: it makes nothing');
  await call('/whisper-small', 'PUT', { on: true });
  assert.equal((await readSettings()).use.asr, 'local');
  await call('/whisper-small', 'DELETE');
  assert.equal((await readSettings()).use.asr, undefined);
});

test('the voice engines on this computer are said as they are', async () => {
  const { status, answer } = await ask('/voices');
  assert.equal(status, 200);
  assert.ok(answer.models.length >= 2, 'the service and the engine families');
  for (const model of answer.models) {
    assert.ok('available' in model, `${model.id}: whether it can run`);
    if (!model.available) {
      assert.ok(model.code, `${model.id}: why it cannot`);
      assert.ok(model.reason, `${model.id}: said in words`);
    }
  }
});

test('a speech run that names no voice says so in one line, with what to do about it', async () => {
  const { status, answer } = await ask('/generate', 'POST', { folder: project, verb: 'tts', text: '你好，世界。' });
  assert.equal(status, 400);
  assert.equal(answer.code, 'voice-missing');
  assert.match(answer.error, /[一-鿿]/, 'in Chinese');
  assert.ok(answer.action, 'and what to do about it');
});

test('a speech run without words says what is missing', async () => {
  const { status, answer } = await ask('/generate', 'POST', { folder: project, verb: 'tts' });
  assert.equal(status, 400);
  assert.equal(answer.code, 'bad-request');
});

test('a voice that cannot be made here says so in Chinese, with what to do about it', async () => {
  const { status, answer } = await ask('/generate', 'POST', { folder: project, verb: 'clon', reference: 'assets/nothing.wav' });
  assert.ok(status >= 400, 'it did not happen');
  assert.ok(answer.code, 'the failure has a code');
  assert.ok(answer.action, 'and what to do about it');
});

test('a kind that is not one of them is refused', async () => {
  const { status } = await ask('/generate', 'POST', { folder: project, verb: 'picture' });
  assert.equal(status, 400);
});

/* U-001：steps/seed 三处防御。checkArgs 只收字符串，透传处必须 String 化并钳制 —— 前端发 number/空白串/NaN
   时不得再出现裸 `--steps` / `--seed` 报错；本机没装 sfx/music 模型，参数检查通过后会在选模型处停下（仍 ≥400）。 */
test('steps/seed 为 number、空白串或 NaN 时，参数检查不再拒收（防御①）', async () => {
  for (const steps of [8, ' ', 'abc', null, 999]) {
    const end = await awaitRun(await ask('/generate', 'POST', { folder: project, verb: 'sfx', prompt: 'a knock', steps }));
    assert.equal(end.state, 'failed', `steps=${String(steps)}: 本机没有 sfx 模型`);
    assert.doesNotMatch(end.error?.message ?? '', /--steps needs a value/, `steps=${String(steps)}: 透传的是合法字符串或缺省`);
    assert.doesNotMatch(end.error?.message ?? '', /--steps is a whole number/, `steps=${String(steps)}: 超上限 999 已钳到 64`);
  }
  for (const seed of [12345, ' ', 'abc', null]) {
    const end = await awaitRun(await ask('/generate', 'POST', { folder: project, verb: 'music', prompt: 'a tune', seed }));
    assert.equal(end.state, 'failed', `seed=${String(seed)}: 本机没有 music 模型`);
    assert.doesNotMatch(end.error?.message ?? '', /--seed needs a value/, `seed=${String(seed)}: 同款 bug 连带修复`);
  }
});

test('VERBS 的 steps default 生效：CLI 路径无 steps 不报错（防御②）', async () => {
  const { checkArgs } = await import('./get.mjs');
  const sfx = await checkArgs(project, 'sfx', { prompt: 'a knock', out: 'knock' });
  const music = await checkArgs(project, 'music', { prompt: 'a tune', out: 'tune' });
  assert.equal(sfx.steps, 8, 'sfx 缺省补 8');
  assert.equal(music.steps, 8, 'music 缺省补 8');
});

/* U-101：模型文件夹 API（API-040~044）。夹具：一个合法的 ace_step 权重、一个家族不明的权重、一个空目录。 */
const scanDir = mkdtempSync(join(tmpdir(), 'local-models-scan-'));
mkdirSync(join(scanDir, 'ace-step'), { recursive: true });
writeFileSync(join(scanDir, 'ace-step', 'acestep-v15-turbo-q8_0.gguf'), 'gguf bytes');
mkdirSync(join(scanDir, 'random'), { recursive: true });
writeFileSync(join(scanDir, 'random', 'noise.gguf'), 'noise bytes');
const emptyDir = mkdtempSync(join(tmpdir(), 'local-models-empty-'));
const aceId = `scan:${encodeURIComponent(join(scanDir, 'ace-step', 'acestep-v15-turbo-q8_0.gguf'))}`;

test('model folders: add / dedupe / empty reject / select / remove / root（API-040~044）', async () => {
  /* 出厂态：根目录 = 测试自己的空目录（遮蔽过），无模型无文件夹 */
  let { status, answer } = await ask('/folders');
  assert.equal(status, 200);
  assert.deepEqual([answer.models, answer.folders, answer.selected, answer.rootExists], [[], [], null, true]);

  /* 添加：非法路径 / 不存在 / 空目录，逐一拒绝且不入列 */
  assert.equal((await ask('/folders', 'POST', { path: 'not\\absolute' })).status, 400, '相对路径拒绝');
  assert.equal((await ask('/folders', 'POST', { path: join(tmpdir(), 'not-there-at-all') })).status, 400, '不存在的目录拒绝');
  ({ status, answer } = await ask('/folders', 'POST', { path: emptyDir }));
  assert.equal(status, 400);
  assert.equal(answer.code, 'folder-empty');
  assert.equal((await ask('/folders')).answer.folders.length, 0, '被拒的目录不入列');

  /* 合法目录入列；扫描只收录白名单家族（unknown 不进）；同一目录重复添加 → duplicate 且幂等 */
  ({ status, answer } = await ask('/folders', 'POST', { path: scanDir }));
  assert.equal(status, 200);
  assert.deepEqual(answer.folders, [resolve(scanDir)]);
  /* E3: the id is the folder-relative form (`scan:<root>|<rel>`), not the old absolute path */
  const ace = answer.models.find((/** @type {any} */ m) => m.rel === 'ace-step/acestep-v15-turbo-q8_0.gguf');
  assert.ok(ace, 'ace_step 权重被扫描收录');
  assert.deepEqual([ace.kind, ace.family, ace.name], ['music', 'ace_step', 'acestep-v15-turbo-q8_0']);
  assert.equal(answer.models.some((/** @type {any} */ m) => m.rel === 'random/noise.gguf'), false, 'unknown 家族不收录');
  ({ status, answer } = await ask('/folders', 'POST', { path: scanDir }));
  assert.equal(status, 400);
  assert.equal(answer.code, 'duplicate');
  assert.equal((await ask('/folders')).answer.folders.length, 1, '重复添加不改变列表');

  /* 选中：必须在当前 models 里；指向被移除目录下模型的选择随移除清掉 */
  assert.equal((await ask('/folders/selected', 'PUT', { id: 'scan:nowhere' })).status, 404);
  /* a legacy absolute id (as older builds wrote it) is still accepted, and the choice is written relatively (§3.3-4) */
  ({ status } = await ask('/folders/selected', 'PUT', { id: aceId }));
  assert.equal(status, 200);
  assert.equal((await ask('/folders')).answer.selected, ace.id);
  ({ status, answer } = await ask(`/folders?path=${encodeURIComponent(scanDir)}`, 'DELETE'));
  assert.equal(status, 200);
  assert.deepEqual(answer.folders, []);
  assert.equal(answer.selected, null, '选中的模型在被移除的目录下，选择一并清掉');
  assert.equal((await ask(`/folders?path=${encodeURIComponent(scanDir)}`, 'DELETE')).status, 404, '再删一次 → 404');

  /* 根目录：相对路径拒绝、null 恢复出厂默认、根目录不可删 */
  assert.equal((await ask('/folders/root', 'PUT', { path: 'relative/path' })).status, 400);
  ({ status, answer } = await ask('/folders/root', 'PUT', { path: null }));
  assert.equal(status, 200);
  const { defaultModelRoot } = await import('../../src/local-weights.mjs');
  const fallbackRoot = defaultModelRoot();
  assert.equal(answer.root, fallbackRoot);
  assert.equal((await ask(`/folders?path=${encodeURIComponent(fallbackRoot)}`, 'DELETE')).status, 400, '根目录不能移除');
  /* 收尾：根目录指回测试的空目录，别把本机真实内容留给后面的用例 */
  await ask('/folders/root', 'PUT', { path: process.env.HHAI_SFX_WEIGHTS });
});

test('a folder model that has gone missing is said before the engine runs（424，中文含模型名）', async () => {
  const gone = join(tmpdir(), 'not-there', 'ace-step', 'vanished.gguf');
  const { status, answer } = await ask('/generate', 'POST', { folder: project, verb: 'sfx', prompt: 'a knock', model: `scan:${encodeURIComponent(gone)}` });
  assert.equal(status, 424);
  assert.equal(answer.code, 'model-missing');
  assert.match(answer.error, /模型文件已不在：vanished，请重新选择/);
});

test('a scan id naming a file of no family in the whitelist is refused', async () => {
  const { status } = await ask('/generate', 'POST', { folder: project, verb: 'sfx', prompt: 'a knock', model: `scan:${encodeURIComponent(join(scanDir, 'random', 'noise.gguf'))}` });
  assert.equal(status, 400);
});

/* T5 验收发现：yue2 没有默认风格，空 style 会让引擎拒绝，服务端归类成没有 action 的 engine-failed。
   前置成 bad-request，带一句可执行的话。夹具：一个 yue2 家族的权重。 */
const yueDir = mkdtempSync(join(tmpdir(), 'local-models-yue2-'));
mkdirSync(join(yueDir, 'yue2'), { recursive: true });
writeFileSync(join(yueDir, 'yue2', 'yue2-3b-q4_0.gguf'), 'gguf bytes');
const yueId = `scan:${encodeURIComponent(join(yueDir, 'yue2', 'yue2-3b-q4_0.gguf'))}`;

test('music with yue2 and no style is refused before the engine runs, with what to do', async () => {
  for (const style of [undefined, '', '   ']) {
    const { status, answer } = await ask('/generate', 'POST', {
      folder: project, verb: 'music', prompt: 'a warm tune', model: yueId,
      ...(style === undefined ? {} : { style }),
    });
    assert.equal(status, 400, `style=${JSON.stringify(style)}`);
    assert.equal(answer.code, 'bad-request');
    assert.match(answer.error, /风格/, 'in Chinese, saying what is missing');
    assert.match(answer.action, /风格/, 'and how to give it');
  }
});

test('music with yue2 and a style is not refused by that check', async () => {
  const end = await awaitRun(await ask('/generate', 'POST', { folder: project, verb: 'music', prompt: 'a warm tune', model: yueId, style: '温暖钢琴' }));
  assert.equal(end.state, 'failed', 'this computer has no music model, so it still fails at the model');
  assert.ok(end.error?.message);
  assert.doesNotMatch(end.error.message, /风格/, 'but not for the style');
  assert.notEqual(end.error.code, 'bad-request');
});

test('music with ace-step and no style is not refused', async () => {
  const end = await awaitRun(await ask('/generate', 'POST', { folder: project, verb: 'music', prompt: 'a warm tune', model: 'ace-step-1.5-turbo' }));
  assert.equal(end.state, 'failed');
  assert.doesNotMatch(end.error?.message ?? '', /风格/);
  assert.notEqual(end.error?.code, 'bad-request');
});

/** 一次生成从请求里搬到了后台：POST 只回 202，失败也留在 runs/<id> 里等界面回来取 */
test('a run starts at once and leaves its failure where the interface can find it', async () => {
  const started = await ask('/generate', 'POST', { folder: project, verb: 'sfx', prompt: 'a knock', taskId: 'r-poll-me' });
  assert.deepEqual([started.status, started.answer.taskId, started.answer.state], [202, 'r-poll-me', 'running']);
  assert.equal(typeof started.answer.deadlineAt, 'number');
  let end = /** @type {any} */ (await (await fetch(`${base}/runs/r-poll-me`)).json());
  for (let i = 0; i < 100 && end.state === 'running'; i++) {
    await new Promise((done) => setTimeout(done, 50));
    end = /** @type {any} */ (await (await fetch(`${base}/runs/r-poll-me`)).json());
  }
  assert.equal(end.taskId, 'r-poll-me');
  assert.notEqual(end.state, 'running', 'the run has ended by now');
  if (end.state === 'failed') assert.equal(typeof end.error?.message, 'string');
  else assert.equal(typeof end.result?.path, 'string');
});

/** A run nobody started is gone; waiting on one that is gone is 404 (the clock only lives while it runs). */
test('the run status of a task that is not running', async () => {
  const res = await fetch(`${base}/runs/nosuchrun12345`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { taskId: 'nosuchrun12345', state: 'gone' });
  const ext = await fetch(`${base}/runs/nosuchrun12345/extend`, { method: 'POST', body: '{}' });
  assert.equal(ext.status, 404);
});

/** A transcription long enough to be heard in windows says where it has got to (providers/local.mjs reports it). */
test('a transcription reports how far it has got, and says nothing of one that is not running', async () => {
  const { beginTask, endTask, reportTask } = await import('../../src/task-progress.mjs');
  const idle = /** @type {any} */ (await (await fetch(`${base}/transcribe-progress/nothing-running`)).json());
  assert.deepEqual(idle, { phase: 'idle', pct: 0 });
  beginTask('t-progress', 'analyse');
  try {
    reportTask('t-progress', 'analyse', 33.4);
    let at = /** @type {any} */ (await (await fetch(`${base}/transcribe-progress/t-progress`)).json());
    assert.deepEqual([at.phase, at.pct], ['analyse', 33]);
    reportTask('t-progress', 'analyse', 67);
    at = await (await fetch(`${base}/transcribe-progress/t-progress`)).json();
    assert.equal(at.pct, 67);
  } finally { endTask('t-progress'); }
});


/* ── ACE Music V1 Flash：不是资料库里的权重，是本机的音乐服务（studio/server/ace-music.mjs）。它必须在
   `/api/local-models` 里出现 —— 音乐工作台的下拉读的就是这份清单；列表里没有它，用户就「在下拉里找不到
   ACE Music」。目录在不在，两种情形各说各的。 ── */

/** 这台测试机上的 prefs.json（OPENFILM_HOME 由 before() 建好）。 */
const prefsAt = () => join(/** @type {string} */ (process.env.OPENFILM_HOME), 'prefs.json');
const readPrefsFile = () => JSON.parse(readFileSync(prefsAt(), 'utf8'));

test('ACE Music 的目录不在这里时：它照样在清单里，并说清去哪里指定位置', async () => {
  const { models } = await call('');
  const ace = models?.find((m) => m.id === 'ace-music-v1-flash');
  assert.ok(ace, '音乐一档里要有它，工作台的下拉才选得到');
  assert.equal(ace.kind, 'music');
  assert.equal(ace.name, 'ACE Music V1 Flash');
  assert.equal(ace.by, 'ACE Music (TimeDomain)');
  assert.match(ace.license, /ACE Music/, '名字与协议来自 ABOUT');
  assert.deepEqual([ace.installed, ace.on], [false, false], '目录不在：没有可用的模型');
  assert.equal(ace.external, true, '没有要下载的，也没有要删的：它是本机的一个文件夹');
  assert.equal(ace.code, 'engine-missing');
  assert.match(ace.reason, /设置 → 服务 → 本机服务/, '说清去哪里指定它的位置');
});

test('ACE Music 的目录在时：清单里它是 music 一档可用的模型，没有 code', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ace-music-found-'));
  mkdirSync(join(folder, 'acemusic-windows-amd64'), { recursive: true });
  writeFileSync(join(folder, 'acemusic-windows-amd64', 'acemusic.exe'), 'not run here');
  mkdirSync(join(folder, 'models'), { recursive: true });
  const before = readPrefsFile();
  writeFileSync(prefsAt(), JSON.stringify({ ...before, aceMusicDir: folder }));
  try {
    const { models } = await call('');
    const ace = models?.find((m) => m.id === 'ace-music-v1-flash');
    assert.ok(ace, '目录在：它就在清单里');
    assert.equal(ace.kind, 'music');
    assert.deepEqual([ace.installed, ace.on], [true, true], '找到就能选、能生成（服务在生成时自己起来）');
    assert.equal(ace.code, undefined, '没有失败的原因可说');
    assert.equal(ace.reason, undefined);
    /* 它和资料库的 music 模型并列在同一档：下拉里按这条清单列，选哪条由 providers.state 决定
       （这份测试的资料库只有两个 whisper，所以 music 一档这里只有它） */
    assert.equal(ace.kind, 'music');
  } finally {
    writeFileSync(prefsAt(), JSON.stringify(before));
  }
});

/* 新机器上（从没指定过目录）：ACE Music 要能和 ACE-Step 一样「检索一下就加上」——它的目录从环境变量来，
   指错了要明确拒绝，不许把「需要指定目录」说成「未安装 / 要下载」。 */
test('新机器：ACE Music 的目录靠 HHAI_ACEMUSIC_DIR 找到，指错了给的是「需要指定目录」', async () => {
  const before = readPrefsFile();
  /* 「从没指定过」：prefs 里没有 aceMusicDir 这一项（指定过的话，prefs 是唯一答案，见 aceMusicFolder） */
  const fresh = { ...before };
  delete fresh.aceMusicDir;
  writeFileSync(prefsAt(), JSON.stringify(fresh));
  const real = mkdtempSync(join(tmpdir(), 'ace-music-env-'));
  mkdirSync(join(real, 'acemusic-windows-amd64'), { recursive: true });
  writeFileSync(join(real, 'acemusic-windows-amd64', 'acemusic.exe'), 'not run here');
  mkdirSync(join(real, 'models'), { recursive: true });
  const hadEnv = process.env.HHAI_ACEMUSIC_DIR;
  try {
    /* 目录在环境变量指的地方：清单里它就是可用的 music 模型（选了就能生成，服务在生成时自己起来） */
    process.env.HHAI_ACEMUSIC_DIR = real;
    const found = (await call('')).models?.find((m) => m.id === 'ace-music-v1-flash');
    assert.ok(found, '新机器上它也要在音乐一档里，下拉才检索得到');
    assert.deepEqual([found.installed, found.on, found.external], [true, true, true]);

    /* 指到一个不是 ACE 的文件夹（prefs 里给的就是答案，哪怕给错了）：说「需要指定目录」，不是「没装、要下载」 */
    writeFileSync(prefsAt(), JSON.stringify({ ...fresh, aceMusicDir: mkdtempSync(join(tmpdir(), 'ace-music-wrong-')) }));
    const { models } = await call('');
    const ace = models?.find((m) => m.id === 'ace-music-v1-flash');
    assert.ok(ace, '指错了也照样在清单里');
    assert.deepEqual([ace.installed, ace.on], [false, false]);
    assert.equal(ace.code, 'engine-missing');
    assert.match(ace.reason, /指定/, '说的是「去指定目录」');
    assert.doesNotMatch(ace.reason, /安装|下载|未安装/, '不是「没装 / 要下载」——它是本机的一个文件夹');

    /* 选错文件夹被明确拒绝，并说清该选哪一层；选对了写进 prefs，之后不靠环境变量也认得 */
    const { setAceMusicFolder } = await import('./ace-music.mjs');
    assert.throws(() => setAceMusicFolder(fresh.aceMusicDir ?? ''), /无效/);
    assert.throws(() => setAceMusicFolder('/definitely/not/ace'), /不是 ACE Music V1 Flash/);
    delete process.env.HHAI_ACEMUSIC_DIR;
    assert.equal(setAceMusicFolder(real), real);
    const kept = (await call('')).models?.find((m) => m.id === 'ace-music-v1-flash');
    assert.deepEqual([kept?.installed, kept?.on], [true, true], '指定一次之后就记住了');
  } finally {
    if (hadEnv === undefined) delete process.env.HHAI_ACEMUSIC_DIR; else process.env.HHAI_ACEMUSIC_DIR = hadEnv;
    writeFileSync(prefsAt(), JSON.stringify(before));
  }
});

/* ── 时长上限通道与输出名：上限和目标是两个字段；同一分钟内也不能撞名（原来只到分钟，并发必覆盖） ── */

test('maxSeconds 是 3–600 的上限，坏数字当场 400；stamp 同一分钟内也不重名', async () => {
  const { askedMaxDuration, stamp } = await import('./local-models.mjs');
  assert.equal(askedMaxDuration({ maxSeconds: 90 }), 90);
  assert.equal(askedMaxDuration({ maxSeconds: '90' }), 90, '网络层给的是字符串');
  assert.equal(askedMaxDuration({}), null);
  assert.equal(askedMaxDuration({ maxSeconds: '' }), null);
  assert.throws(() => askedMaxDuration({ maxSeconds: 'abc' }), /maxSeconds/);
  assert.throws(() => askedMaxDuration({ maxSeconds: 2 }), /3 to 600/);
  assert.throws(() => askedMaxDuration({ maxSeconds: 601 }), /3 to 600/);
  /* V3.6 勘误: the same second used to make two names match about one time in fourteen, and the later one
     wrote over the earlier one. Every name of this process is its own now — and the pressure test stays. */
  const names = new Set(Array.from({ length: 1000 }, () => stamp()));
  assert.equal(names.size, 1000, '1000 calls must be 1000 names');
  assert.equal(names.size, 1000, '1000 次调用必须 1000 个名字');
  assert.match([...names][0], /^\d{8}-\d{6}-[0-9a-f]{8}$/);
  /* 请求体的 maxSeconds 要变成 get.mjs 认得的 --max-duration，且只有声明了这个 flag 的 verb 才透传 */
  const source = readFileSync(new URL('./local-models.mjs', import.meta.url), 'utf8');
  assert.match(source, /'max-duration': String\(maxSeconds\)/);
  assert.match(source, /maxSeconds !== null && takes\('max-duration'\)/);
});

/* ── ACE Music 计划级参数与源歌通道（§3.2）：校验在进 asked 之前做完；receipt 尾部 JSON 读不出编号不碍事（X8） ── */

test('askedAceMusic 六项进 asked 前校验，坏数字当场 400；tailReceiptOf 只认尾部顶格的 receipt JSON', async () => {
  const { askedAceMusic, tailReceiptOf } = await import('./local-models.mjs');
  /* 什么都不给：六项全是「没有」——不给就不透传，不替用户挑默认值 */
  assert.deepEqual(askedAceMusic({}),
    { bpm: null, keyscale: '', timesignature: null, leaveScore: false, sourceSong: '', keepSeconds: null });
  /* 网络层给的是字符串/布尔：数字收字符串，keyscale 收字符串并去空白 */
  assert.deepEqual(
    askedAceMusic({ bpm: '96', keyscale: ' C major ', timesignature: '6', leaveScore: true,
      sourceSong: 'a'.repeat(32), keepSeconds: '45' }),
    { bpm: 96, keyscale: 'C major', timesignature: 6, leaveScore: true, sourceSong: 'a'.repeat(32), keepSeconds: 45 });
  /* 边界外的当场 400，说清是谁错了 */
  assert.throws(() => askedAceMusic({ bpm: 19 }), /from 20 to 300/);
  assert.throws(() => askedAceMusic({ bpm: 301 }), /from 20 to 300/);
  assert.throws(() => askedAceMusic({ timesignature: 13 }), /from 1 to 12/);
  assert.throws(() => askedAceMusic({ keepSeconds: 0 }), /from 1 to 600/);
  assert.throws(() => askedAceMusic({ keepSeconds: 601 }), /from 1 to 600/);
  assert.throws(() => askedAceMusic({ sourceSong: '../etc/passwd' }), /sourceSong/, '源歌是 ACE 给的编号，不是路径');
  /* receipt 是 provider 印的最后一行：顶层 { 顶格（行首无缩进），从后往前找，坏了返回 null 绝不抛 */
  const line = '\n[get] writing the music…\n{"provider":"local","model":"ace-music-v1-flash","aceSongId":"abc123"}';
  assert.deepEqual(tailReceiptOf(line), { provider: 'local', model: 'ace-music-v1-flash', aceSongId: 'abc123' });
  assert.equal(tailReceiptOf('no json at all'), null);
  assert.equal(tailReceiptOf('\nnot json {oops'), null);
  assert.equal(tailReceiptOf('\n[1,2,3]'), null, '尾部不是对象也不算 receipt');
  assert.equal(tailReceiptOf(''), null);
  assert.equal(tailReceiptOf(/** @type {string} */ (/** @type {unknown} */ (null))), null, 'text 不是字符串也一样安静');
});

test('songHasScoreOf 从侧车歌记录里读 hasScore；没记录、坏了、没这字段都不抛，答 null', async () => {
  const { songHasScoreOf } = await import('./local-models.mjs');
  const { songRecordPath } = await import('./ace-music.mjs');
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const id = `songhasscore-${Date.now().toString(16)}`;
  const record = songRecordPath(id);
  assert.equal(songHasScoreOf(id), null, '记录还没有：null，不抛');
  try {
    mkdirSync(record.slice(0, record.lastIndexOf(sep)), { recursive: true });
    writeFileSync(record, JSON.stringify({ id, hasScore: true }));
    assert.equal(songHasScoreOf(id), true);
    writeFileSync(record, JSON.stringify({ id }));
    assert.equal(songHasScoreOf(id), null, '记录里没说 hasScore：null');
    writeFileSync(record, 'not json at all');
    assert.equal(songHasScoreOf(id), null, '记录坏了：null，绝不把成功的生成变成失败');
  } finally {
    rmSync(record, { force: true });
  }
});

/* 六项都要真的进 asked，且只有声明了 flag 的 verb 才透传（checkArgs 会拒未声明的 flag，这里守在前面） */
test('ACE 六项进 asked 的通道在源码里，flag 声明与透传一一对应', async () => {
  const source = readFileSync(new URL('./local-models.mjs', import.meta.url), 'utf8');
  for (const [flag, asked] of [
    ["bpm", "bpm: String(ace.bpm)"], ["keyscale", "keyscale: ace.keyscale"],
    ["timesignature", "timesignature: String(ace.timesignature)"], ["leave-score", "'leave-score': 'true'"],
    ["source-song", "'source-song': ace.sourceSong"], ["keep-seconds", "'keep-seconds': String(ace.keepSeconds)"],
  ]) {
    assert.match(source, new RegExp(`${asked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), `--${flag} 要进 asked`);
    assert.match(source, new RegExp(`takes\\('${flag}'\\)`), `--${flag} 要被 takes() 守着`);
  }
});

test('discover routes a mixed library once, preserves selections, and never registers a service as a weight',async()=>{
  const root = mkdtempSync(join(tmpdir(),'studio-mixed-library-'));
  try {
    for (const path of ['ace-step/acestep-v15-turbo-q8_0.gguf','stable-audio/stable-audio-3-small-sfx.gguf',
      'moss-tts-nano/moss-tts-nano-q8_0.gguf','index/server.py','index/start_server.bat','index/gpt.pth']) {
      mkdirSync(join(root,path,'..'),{recursive:true});
      writeFileSync(join(root,path),'fixture');
    }
    const before = (await ask('/folders?kind=tts')).answer.selected;
    const result = await ask('/folders/discover','POST',{path:root});
    assert.equal(result.status,200);
    assert.deepEqual(result.answer.added.sort(),['music','sfx','tts']);
    assert.equal(result.answer.services[0].kind,'indextts2');
    assert.deepEqual((await ask('/folders/discover','POST',{path:root})).answer.added,[]);
    for (const kind of ['music','sfx','tts']) {
      const state = (await ask('/folders?kind='+kind)).answer;
      assert.equal(state.folders.filter(p=>p===root).length,1);
      if(kind==='tts') assert.equal(state.selected,before);
    }
    assert.equal((await ask('/folders/discover','POST',{path:'not-absolute'})).status,400);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
