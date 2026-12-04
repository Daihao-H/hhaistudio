import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { flushAll } from './lib/json-store.mjs';
import { belongsToRoot, isAudioPath } from './lib/media-files.mjs';
import { HttpError, json } from './http.mjs';
import { counts, fileInRoots, indexLibrary, init, libraryPage, libraryPageSemantic, listTags, moveLibraryFolder, readAnalysesByIds, readLibraryRoots, setAssetsUcs, setAssetTags, sfxLibraryRoute, syncLibraryRoots, upsertAnalyses, upsertLibrary, upsertLibraryRoot, writeAnalysis } from './sfx-library.mjs';
import { _resetForTest } from './sfx-semantic.mjs';
import { compareFuse, fuseScore, rankFallback } from '../ui/src/components/library/sfx/lib/match.ts';

/** A smallest legal WAV: a 44 byte header and a few PCM samples. */
function wav(samples = 8, rate = 8000) {
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin(i / 2) * 8000), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); /* PCM */
  head.writeUInt16LE(1, 22); /* mono */
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

let home;
let root = '';
let cache;
/** A folder of sounds of this test's own, added as one of the library's folders. */
function sounds(name, files) {
  const dir = join(home, name);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  upsertLibraryRoot(dir, true);
  root = dir;
  return dir;
}

/** 假的 e5 embedder：按文本生成确定的 384 维单位向量（语义单测全走它，绝不下载真模型）。 */
function fakeEmbed(calls = []) {
  return async (text) => {
    calls.push(text);
    const v = new Float32Array(384);
    let h = 2166136261;
    for (const ch of text) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    for (let i = 0; i < 384; i++) { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; v[i] = ((h >>> 0) / 0xffffffff) * 2 - 1; }
    const norm = Math.hypot(...v) || 1;
    for (let i = 0; i < 384; i++) v[i] /= norm;
    return v;
  };
}

before(() => {
  /* realpath now: macOS's tmpdir is /var/folders/…, a symlink to /private/var/…, and the library stores folders
     as the resolved path. A folder named the unresolved way is then outside every root, and move/delete answer
     400 for a file plainly inside it. */
  home = join(realpathSync(mkdtempSync(join(tmpdir(), 'of-sfx-library-'))), 'sfx-library');
  // 全程隔离：settings/共享 home/模型缓存都不许碰到本机真实目录；POST /scan 触发的
  // backfill 也注入假 embedder，单元测试永不发起 ≈139MB 下载
  cache = mkdtempSync(join(tmpdir(), 'of-sfx-libcache-'));
  process.env.OPENFILM_HOME = join(cache, 'home');
  process.env.OPENFILM_LIBRARY_CACHE = join(cache, 'library');
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => fakeEmbed() });
  init(home);
});

after(() => {
  /* the stores keep a debounced write each: land them before the folder goes */
  flushAll();
  _resetForTest();
  delete process.env.OPENFILM_HOME;
  delete process.env.OPENFILM_LIBRARY_CACHE;
  rmSync(cache, { recursive: true, force: true });
  rmSync(dirname(home), { recursive: true, force: true });
});

test('a folder of sounds is walked into an index: each sound once, named, its folder and extension kept', () => {
  const dir = sounds('one', { 'a.wav': wav(), 'sub/b.wav': wav(16), 'c.mp3': '' });
  const before = counts().assetCount;
  const walk = indexLibrary();
  assert.equal(walk.indexed, 3);
  assert.equal(walk.scanned, 3);
  assert.equal(counts().assetCount - before, 3);
  const page = libraryPage({ folder: 'sub' });
  assert.equal(page.total, 1);
  const [item] = page.items;
  assert.deepEqual(Object.keys(item).sort(), ['duration', 'ext', 'folder', 'id', 'kind', 'name', 'path', 'size', 'tags']);
  assert.equal(item.name, 'b');
  assert.equal(item.folder, 'sub');
  assert.equal(item.ext, 'wav');
  assert.equal(item.kind, 'audio');
  assert.ok(item.path.startsWith(dir.replace(/\\/g, '/')), 'its path, as found');
  assert.ok(item.size > 44, 'its bytes, as found');
  assert.ok(typeof page.version === 'number', 'the index it was read at');
  assert.deepEqual(page.roots.map((one) => one.path), [dir]);
});

test('walking twice adds nothing: the same sounds, the same count, no file written twice', () => {
  const dir = sounds('two', { 'x.wav': wav(), 'y.wav': wav(12), 'z.mp3': '' });
  const added = indexLibrary();
  assert.equal(added.indexed, 3);
  const count = counts().assetCount;
  const total = libraryPage({}).total;
  /* the second walk: the folder has not changed, so nothing is added and nothing is rewritten */
  const again = indexLibrary(true);
  assert.equal(again.indexed, 0);
  assert.deepEqual(again.added, []);
  assert.deepEqual(again.changed, []);
  assert.equal(counts().assetCount, count);
  assert.equal(libraryPage({}).total, total);
  assert.equal(libraryPage({}).items.filter((one) => one.path.startsWith(dir.replace(/\\/g, '/'))).length, 3);
});

test('a page of the index: limit and offset take different sounds, total is what the filter holds', () => {
  sounds('three', { 'kit/01.wav': wav(), 'kit/02.wav': wav(), 'kit/03.wav': wav(), 'kit/04.wav': wav(), 'kit/05.wav': wav() });
  indexLibrary();
  const first = libraryPage({ folder: 'kit', limit: 2, offset: 0 });
  const next = libraryPage({ folder: 'kit', limit: 2, offset: 2 });
  assert.equal(first.total, 5);
  assert.equal(next.total, 5);
  assert.equal(first.items.length, 2);
  assert.equal(next.items.length, 2);
  const ids = new Set([...first.items, ...next.items].map((one) => one.id));
  assert.equal(ids.size, 4, 'no sound on two pages');
  const rest = libraryPage({ folder: 'kit', limit: 2, offset: 4 });
  assert.equal(rest.items.length, 1);
  assert.equal(new Set([...ids, ...rest.items.map((one) => one.id)]).size, 5, 'every sound once');
  /* a limit over the most the page takes is the most, not what was asked */
  assert.equal(libraryPage({ folder: 'kit', limit: 1000 }).items.length, 5);
});

test('searching by a word finds the sound by its name', () => {
  sounds('four', { 'zephyrjingle-01.wav': wav(), 'rain.wav': wav() });
  indexLibrary();
  const hits = libraryPage({ q: 'zephyrjingle' });
  assert.equal(hits.total, 1);
  assert.equal(hits.items[0].name, 'zephyrjingle-01');
  /* a name that is not there: nothing, rather than everything */
  assert.equal(libraryPage({ q: 'nosuchwordanywhere' }).total, 0);
});

test('peaks are kept in a shard of their own and read back by the sound\'s id', () => {
  const page = libraryPage({ folder: 'kit', limit: 1 });
  const id = page.items[0].id;
  writeAnalysis({ assetId: id, duration: 2, sampleRate: 48000, channels: 1, rms: 0.2, peakOffset: 0, peaks: [0.25, 0.5, 1], analyzedAt: new Date().toISOString() });
  const found = readAnalysesByIds([id], { withPeaks: true, withEmbedding: false })[id];
  assert.equal(found.assetId, id);
  assert.equal(found.duration, 2);
  assert.equal(found.sampleRate, 48000);
  assert.deepEqual(found.peaks, [0.25, 0.5, 1]);
  assert.deepEqual(found.embedding, []);
  /* the summary is what a page reads: no peaks of 65,000 sounds in it */
  const other = readAnalysesByIds([id], { withPeaks: false, withEmbedding: false })[id];
  assert.deepEqual(other.peaks, []);
});

test('a sound is played from its own folder only: anything outside, or a path climbing out, is refused', () => {
  const dir = sounds('five', { 'sub/b.wav': wav() });
  indexLibrary();
  assert.ok(belongsToRoot(join(dir, 'a', 'b.wav'), [{ path: dir }]), 'inside');
  assert.equal(belongsToRoot(join(dirname(dir), 'other.wav'), [{ path: dir }]), false, 'beside it');
  assert.equal(belongsToRoot(`${dir}2/c.wav`, [{ path: dir }]), false, 'a folder whose name only starts the same');
  /* the route's own check: `..` is resolved away before it is judged, so climbing out is outside the folder */
  assert.equal(fileInRoots(join(dir, 'sub', 'b.wav')), realpathSync(join(dir, 'sub', 'b.wav')));
  for (const bad of [join(dir, '..', 'outside.wav'), join(dirname(dir), 'elsewhere.wav'), 'sub/b.wav', '..\\b.wav', '']) {
    assert.throws(() => fileInRoots(bad), (e) => e instanceof HttpError && (e.status === 403 || e.status === 404), bad);
  }
});

test('the API: a page as JSON, a folder added and refused when it is not one, a sound streamed, peaks by id', async () => {
  const dir = sounds('six', { 'hit.wav': wav(32) });
  indexLibrary();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const rest = url.pathname.replace(/^\/api\/sfx-library\/?/, '');
    const parts = rest ? rest.split('/').map(decodeURIComponent) : [];
    sfxLibraryRoute(req, res, parts).catch((e) => json(res, e instanceof HttpError ? e.status : 500, { error: e.message }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}/api/sfx-library`;
  try {
    const page = await (await fetch(`${base}?limit=1&q=hit`)).json();
    assert.equal(page.total, 1);
    assert.equal(page.items[0].name, 'hit');
    assert.ok(page.roots.some((one) => one.id === dir && one.path === dir), 'the folder it came from, by its path');
    assert.ok(page.roots.every((one) => one.id === one.path));
    const sound = page.items[0].path;
    const bytes = await fetch(`${base}/file?path=${encodeURIComponent(sound)}`);
    assert.equal(bytes.status, 200);
    assert.match(bytes.headers.get('content-type'), /^audio\/wav/);
    assert.equal((await bytes.arrayBuffer()).byteLength, 44 + 64);
    const refused = await fetch(`${base}/file?path=${encodeURIComponent(join(dir, '..', 'elsewhere.wav'))}`);
    assert.equal(refused.status, 403);
    assert.equal((await fetch(`${base}/roots`, { method: 'POST', body: JSON.stringify({ path: 'not/absolute' }) })).status, 400);
    const newRoot = await (await fetch(`${base}/roots`, { method: 'POST', body: JSON.stringify({ path: join(home, 'six') }) })).json();
    assert.ok(newRoot.roots.some((one) => one.path === join(home, 'six')));
    /* Explorer's "copy as path" puts quotes around it, and a trailing separator is common too: both name the same folder */
    const quoted = await fetch(`${base}/roots`, { method: 'POST', body: JSON.stringify({ path: `"${join(home, 'six')}\\"` }) });
    assert.equal(quoted.status, 200);
    assert.ok((await quoted.json()).roots.some((one) => one.path === join(home, 'six')));
    /* an Eagle library whose metadata.json cannot be read is refused in words, not accepted to fail later in the rail */
    const eagleBad = join(home, 'eagle-bad.library');
    mkdirSync(eagleBad, { recursive: true });
    writeFileSync(join(eagleBad, 'metadata.json'), '{not json');
    const bad = await fetch(`${base}/roots`, { method: 'POST', body: JSON.stringify({ path: eagleBad }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /Eagle/);
    /* an exported (array) Eagle library is read, and said to be one */
    const eagleOk = join(home, 'eagle-ok.library');
    mkdirSync(eagleOk, { recursive: true });
    writeFileSync(join(eagleOk, 'metadata.json'), '[]');
    const ok = await fetch(`${base}/roots`, { method: 'POST', body: JSON.stringify({ path: eagleOk }) });
    assert.equal(ok.status, 200);
    assert.ok((await ok.json()).roots.some((one) => one.path === eagleOk && one.eagle === true));
    assert.equal((await (await fetch(`${base}/scan`, { method: 'POST' })).json()).started, true);
    assert.equal((await fetch(`${base}/peaks?id=nosuch`)).status, 404);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    /* an imported sound that only carries a duration gets a real waveform the first time a row asks for it */
    if (spawnSync('ffmpeg', ['-version']).status === 0) {
      const id = page.items[0].id;
      const answer = await (await fetch(`${base}/peaks?ids=${encodeURIComponent(id)}`)).json();
      assert.ok(answer.analyses[id]?.peaks?.length > 0, 'peaks were worked out from the file');
      const single = await (await fetch(`${base}/peaks?id=${encodeURIComponent(id)}`)).json();
      assert.equal(single.assetId, id);
      assert.ok(single.peaks.length > 0);
    }
  } finally {
    await new Promise((done) => server.close(done));
  }
});

// ---- U-301：sec 时长排序（API-NEW-01）------------------------------------

/** 受控时长素材：名字都带 pulse 好固定 q，createdAt 递增让「改动前的既有顺序」可预测。 */
function seedSec() {
  const base = join(home, 'sec');
  upsertLibrary({ assets: [
    ['a-short', 'pulse-short', 1, '2020-01-01T00:00:00Z'],
    ['b-mid', 'pulse-mid', 5, '2020-01-02T00:00:00Z'],
    ['c-long', 'pulse-long', 30, '2020-01-03T00:00:00Z'],
    ['d-unknown', 'pulse-unknown', 0, '2020-01-04T00:00:00Z'],
    ['e-near3a', 'pulse-aaa', 2, '2020-01-05T00:00:00Z'],
    ['f-near3b', 'pulse-bbb', 4, '2020-01-06T00:00:00Z'],
  ].map(([id, name, duration, createdAt]) => ({ id, name, duration, createdAt, path: join(base, `${name}.wav`), kind: 'audio' })) });
}

const secNames = (page) => page.items.map((one) => one.name);

test('sec 非常真：固定 q，sec=1 与 sec=5 首条时长不同、顺序反转', () => {
  seedSec();
  const near1 = libraryPage({ q: 'pulse', sec: 1.0, limit: 50 });
  const near5 = libraryPage({ q: 'pulse', sec: 5.0, limit: 50 });
  // |d-1|: short=0, aaa=1, bbb=3, mid=4, long=29, unknown=Inf
  assert.deepEqual(secNames(near1), ['pulse-short', 'pulse-aaa', 'pulse-bbb', 'pulse-mid', 'pulse-long', 'pulse-unknown']);
  // |d-5|: mid=0, bbb=1, aaa=3, short=4, long=25, unknown=Inf
  assert.deepEqual(secNames(near5), ['pulse-mid', 'pulse-bbb', 'pulse-aaa', 'pulse-short', 'pulse-long', 'pulse-unknown']);
  assert.notEqual(near1.items[0].duration, near5.items[0].duration, '首条候选时长不同');
  assert.equal(near1.items[0].duration, 1);
  assert.equal(near5.items[0].duration, 5);
  assert.equal(secNames(near1).indexOf('pulse-short'), 0);
  assert.equal(secNames(near5).indexOf('pulse-short'), 3);
  assert.equal(secNames(near5).indexOf('pulse-mid'), 0);
  assert.equal(secNames(near1).indexOf('pulse-mid'), 3);
});

test('sec 非法一律 400 逐字错误；缺省/空逐字段回归改动前', () => {
  seedSec();
  for (const bad of [0, -1, 3601, NaN, Infinity, -Infinity, 'abc']) {
    assert.throws(() => libraryPage({ q: 'pulse', sec: bad }),
      (e) => e instanceof HttpError && e.status === 400 && e.message === 'sec must be seconds between 0 and 3600',
      `sec=${String(bad)}`);
  }
  assert.equal(libraryPage({ q: 'pulse', sec: 3600 }).total, 6, '上界合法');
  assert.equal(libraryPage({ q: 'pulse', sec: 0.0001 }).total, 6, '下界合法');
  // 改动前 golden：q='pulse' 全是同分(10)，按名称序；这份顺序必须与 sec 落地前逐字段一致
  const golden = ['pulse-aaa', 'pulse-bbb', 'pulse-long', 'pulse-mid', 'pulse-short', 'pulse-unknown'];
  for (const sec of [undefined, '', null]) {
    const page = libraryPage({ q: 'pulse', limit: 50, sec });
    assert.deepEqual(secNames(page), golden, `sec=${String(sec)} 走老路`);
    assert.equal(page.total, 6);
    assert.deepEqual(Object.keys(page.items[0]).sort(), ['duration', 'ext', 'folder', 'id', 'kind', 'name', 'path', 'size', 'tags'], 'SfxPage item 字段未变');
  }
  assert.deepEqual(libraryPage({ q: 'pulse', limit: 50 }), libraryPage({ q: 'pulse', limit: 50, sec: '' }), '空 sec 与完全不传逐字段相同');
  // 无 q 的老路（createdAt → name）：sec 缺省时受控素材的相对顺序不变
  const all = secNames(libraryPage({ limit: 50 })).filter((name) => name.startsWith('pulse-'));
  assert.deepEqual(all, ['pulse-short', 'pulse-mid', 'pulse-long', 'pulse-unknown', 'pulse-aaa', 'pulse-bbb']);
});

test('sec 排序：未知时长排末尾，同差沿用既有关键词分/名称序', () => {
  seedSec();
  const names = secNames(libraryPage({ q: 'pulse', sec: 3, limit: 50 }));
  // |d-3|: aaa=1, bbb=1, mid=2, short=2, long=27, unknown(0)=末尾
  assert.deepEqual(names, ['pulse-aaa', 'pulse-bbb', 'pulse-mid', 'pulse-short', 'pulse-long', 'pulse-unknown']);
  assert.equal(names.at(-1), 'pulse-unknown', 'duration=0 排末尾');
  assert.equal(libraryPage({ q: 'pulse', sec: 3, limit: 50 }).items.at(-1).duration, 0);
  assert.ok(names.indexOf('pulse-aaa') < names.indexOf('pulse-bbb'), '同差 1：名称序 aaa<bbb');
  assert.ok(names.indexOf('pulse-mid') < names.indexOf('pulse-short'), '同差 2：名称序 mid<short');
});

test('API: sec 非法回 400 逐字错误体，合法 sec 仍回 SfxPage 且 limit 切片照旧', async () => {
  seedSec();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const rest = url.pathname.replace(/^\/api\/sfx-library\/?/, '');
    const parts = rest ? rest.split('/').map(decodeURIComponent) : [];
    sfxLibraryRoute(req, res, parts).catch((e) => json(res, e instanceof HttpError ? e.status : 500, { error: e.message }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}/api/sfx-library`;
  try {
    for (const bad of ['0', '-1', '3601', 'NaN', 'abc', 'Infinity']) {
      const r = await fetch(`${base}?q=pulse&sec=${bad}`);
      assert.equal(r.status, 400, `sec=${bad}`);
      assert.equal(await r.text(), '{"error":"sec must be seconds between 0 and 3600"}', `sec=${bad} 错误体逐字`);
    }
    const ok = await (await fetch(`${base}?q=pulse&sec=5&limit=2`)).json();
    assert.deepEqual(Object.keys(ok).sort(), ['items', 'roots', 'total', 'version'], 'SfxPage 结构不变');
    assert.equal(ok.total, 6);
    assert.equal(ok.items[0].duration, 5, '服务端已按 sec 排好，首条就是 5 秒');
    assert.equal(ok.items.length, 2, 'limit 切片照旧');
    const empty = await (await fetch(`${base}?q=pulse&sec=&limit=2`)).json();
    const absent = await (await fetch(`${base}?q=pulse&limit=2`)).json();
    assert.deepEqual(empty, absent, '空 sec 与缺省逐字段一致');
  } finally {
    await new Promise((done) => server.close(done));
  }
});

// ---- U-303：semantic=1 语义融合排序（API-NEW-02）--------------------------

/** 语义夹具素材（都命中 q='沉重' 才进候选池）；withVec=false 的不写 textEmbedding；可只播子集控制候选池。 */
async function seedSemantic(...wanted) {
  const base = join(home, 'sem');
  const rows = [
    ['sem-a', 'doom_impact', 5, '2020-01-01T00:00:00Z', ['沉重撞击'], true],
    ['sem-b', '沉重关门', 5, '2020-01-02T00:00:00Z', [], true],
    ['sem-c', 'long_steps', 30, '2020-01-03T00:00:00Z', ['沉重'], true],
    ['sem-d', 'heavy_door', 5, '2020-01-04T00:00:00Z', ['沉重'], true],
    ['sem-e', 'far_steps', 30, '2020-01-05T00:00:00Z', ['沉重'], true],
    ['sem-f', 'no_vec_one', 5, '2020-01-06T00:00:00Z', ['沉重', '无向量'], false],
    ['sem-g', 'no_vec_two', 5, '2020-01-07T00:00:00Z', ['沉重', '无向量'], false],
  ].filter(([id]) => !wanted.length || wanted.includes(id));
  upsertLibrary({ assets: rows.map(([id, name, duration, createdAt, tags]) => ({
    id, name, duration, createdAt, kind: 'audio', path: join(base, `${name}.wav`), meta: { folders: tags },
  })), tags: Object.fromEntries(rows.map(([id, , , , tags]) => [id, tags])) });
  // 文本向量由假 embedder 决定：+VQ（cos=1）/ −VQ（cos=-1），与查询 'query: 沉重' 同源同确定
  const vq = Array.from(await fakeEmbed()('query: 沉重'));
  const flipped = vq.map((x) => -x);
  upsertAnalyses(rows.filter(([, , , , , withVec]) => withVec).map(([id, , duration]) => ({
    assetId: id, duration,
    textEmbedding: id === 'sem-b' || id === 'sem-d' ? flipped : vq,
  })));
}

const semNames = (page) => page.items.map((one) => one.name);

test('语义有效：semantic=1 与 semantic=0 排序不同，语义命中者进前列', async () => {
  await seedSemantic('sem-a', 'sem-b', 'sem-c');
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => fakeEmbed() });
  // semantic=0（纯 sec 排序）：a/b 时长差同为 0 → 次级按关键词分 → b(10) 在 a(4) 前
  const plain = libraryPage({ q: '沉重', sec: 5, limit: 50 });
  assert.deepEqual(semNames(plain), ['沉重关门', 'doom_impact', 'long_steps']);
  assert.ok(plain.items.every((one) => !('match' in one)), '非语义模式无 match 字段');
  // semantic=1：a 的 sem=1（cos=1）抬到 b（kw=1、sem=0）前面 —— 顺序反转，非常真
  const fused = await libraryPageSemantic({ q: '沉重', sec: 5, limit: 50 });
  assert.deepEqual(semNames(fused), ['doom_impact', '沉重关门', 'long_steps']);
  const [a, b] = fused.items;
  assert.equal(a.match.matchSource, 'semantic');
  assert.equal(a.match.durationDiff, 0);
  assert.ok(Math.abs(a.match.semanticScore - 1) < 1e-9, 'cos(query, textEmbedding)=1');
  assert.ok(Math.abs(b.match.semanticScore + 1) < 1e-9, '反向向量 cos=-1');
  // 与 UI match.ts fuseScore 交叉对拍：同输入同分（权重 0.55/0.20/0.25 逐字一致）
  const kwA = 4 / 10;
  const expected = fuseScore(1 / (1 + a.match.durationDiff), kwA, (a.match.semanticScore + 1) / 2);
  assert.ok(Math.abs(a.match.score - expected) < 1e-9, `fuseScore 对拍 ${a.match.score} vs ${expected}`);
  assert.deepEqual(Object.keys(a.match).sort(), ['durationDiff', 'matchSource', 'score', 'semanticScore'], 'match 只读四字段');
});

test('降级：模型不可用 / 池内无向量 → keyword + 0.70dur+0.30kw，返回 200 不是错误', async () => {
  await seedSemantic();
  // (i) 模型加载抛错（下载失败/校验不符同类）：有向量也降级
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => { throw new Error('model gone'); } });
  const off = await libraryPageSemantic({ q: '沉重', sec: 5, limit: 50 });
  assert.equal(off.items[0].match.matchSource, 'keyword');
  assert.ok(off.items.every((one) => one.match.semanticScore === null), '降级 semanticScore=null');
  // 0.70/0.30：b(dur=1,kw=1)=1.0 第一；与 UI rankFallback 对拍
  const b = off.items.find((one) => one.id === 'sem-b');
  const a = off.items.find((one) => one.id === 'sem-a');
  assert.equal(off.items[0].id, 'sem-b', '降级后时长差0+kw满分者第一');
  const expectedB = rankFallback(1 / (1 + b.match.durationDiff), 1);
  assert.ok(Math.abs(b.match.score - expectedB) < 1e-9, `rankFallback 对拍 b ${b.match.score}`);
  const expectedA = rankFallback(1 / (1 + a.match.durationDiff), 0.4);
  assert.ok(Math.abs(a.match.score - expectedA) < 1e-9, `rankFallback 对拍 a ${a.match.score}`);
  // (ii) 模型可用但候选池全部无向量：同样降级
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => fakeEmbed() });
  const noVec = await libraryPageSemantic({ q: '沉重', tag: '无向量', limit: 50 });
  assert.deepEqual(semNames(noVec), ['no_vec_one', 'no_vec_two']);
  assert.equal(noVec.items[0].match.matchSource, 'keyword');
  assert.ok(noVec.items.every((one) => one.match.semanticScore === null));
});

test('时长主导（A-P3-10）：语义压不过时长；无 sec 时 dur=0 重归一 0.45kw+0.55sem', async () => {
  await seedSemantic();
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => fakeEmbed() });
  // d：时长正好=sec（dur=1）但 sem=0；e：时长差 25（dur≈0.038）但 sem=1 —— 时长必须赢
  const withSec = await libraryPageSemantic({ q: '沉重', sec: 5, limit: 50 });
  const d = withSec.items.find((one) => one.id === 'sem-d');
  const e = withSec.items.find((one) => one.id === 'sem-e');
  assert.ok(withSec.items.indexOf(d) < withSec.items.indexOf(e), '时长 exact 者排前，0.25 的语义翻不了盘');
  assert.ok(d.match.score > e.match.score);
  const expectedD = fuseScore(1 / (1 + d.match.durationDiff), 0.4, (d.match.semanticScore + 1) / 2);
  assert.ok(Math.abs(d.match.score - expectedD) < 1e-9, 'fuseScore 对拍 d');
  // 无 sec：dur=0 → 0.45kw+0.55sem，此时 sem 主导、e 反超 d
  const noSec = await libraryPageSemantic({ q: '沉重', limit: 50 });
  const dn = noSec.items.find((one) => one.id === 'sem-d');
  const en = noSec.items.find((one) => one.id === 'sem-e');
  assert.ok(noSec.items.indexOf(en) < noSec.items.indexOf(dn), 'dur=0 时语义项反超');
  const expectedEn = 0.45 * 0.4 + 0.55 * ((en.match.semanticScore + 1) / 2);
  assert.ok(Math.abs(en.match.score - expectedEn) < 1e-9, '0.45kw+0.55sem 边界公式对拍');
  // 同分 tiebreak 与 compareFuse 逐字一致：score↓ → durationDiff↑ → sem↓ → id↑
  assert.deepEqual(Object.keys(d.match).sort(), ['durationDiff', 'matchSource', 'score', 'semanticScore']);
  assert.ok(compareFuse({ score: 2, durationDiff: 1, sem: 0, id: 'x' }, { score: 1, durationDiff: 0, sem: 9, id: 'y' }) < 0, 'score 降序优先');
  assert.ok(compareFuse({ score: 1, durationDiff: 2, sem: 0, id: 'x' }, { score: 1, durationDiff: 1, sem: 9, id: 'y' }) > 0, '同分时长差升序');
  assert.ok(compareFuse({ score: 1, durationDiff: 1, sem: 1, id: 'x' }, { score: 1, durationDiff: 1, sem: 9, id: 'y' }) > 0, '再同 sem 降序');
  assert.ok(compareFuse({ score: 1, durationDiff: 1, sem: 1, id: 'x' }, { score: 1, durationDiff: 1, sem: 1, id: 'y' }) < 0, '最后 id 升序');
});

test('API: semantic=1 走同一 GET 路由，无 q 跳过语义，sec 非法仍 400 逐字', async () => {
  await seedSemantic();
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => fakeEmbed() });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const rest = url.pathname.replace(/^\/api\/sfx-library\/?/, '');
    const parts = rest ? rest.split('/').map(decodeURIComponent) : [];
    sfxLibraryRoute(req, res, parts).catch((e) => json(res, e instanceof HttpError ? e.status : 500, { error: e.message }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}/api/sfx-library`;
  try {
    const fused = await (await fetch(`${base}?q=${encodeURIComponent('沉重')}&sec=5&semantic=1&limit=2`)).json();
    assert.deepEqual(Object.keys(fused).sort(), ['items', 'roots', 'total', 'version'], 'SfxPage 结构不变');
    assert.equal(fused.items[0].match.matchSource, 'semantic', '同一路由的语义模式');
    const plain = await (await fetch(`${base}?q=${encodeURIComponent('沉重')}&semantic=0&limit=2`)).json();
    assert.ok(plain.items.every((one) => !('match' in one)), 'semantic=0 无 match');
    const noQ = await (await fetch(`${base}?semantic=1&limit=2`)).json();
    assert.ok(noQ.items.every((one) => !('match' in one)), '无 q 跳过语义（§4.7.1）');
    const bad = await fetch(`${base}?q=${encodeURIComponent('沉重')}&sec=0&semantic=1`);
    assert.equal(bad.status, 400);
    assert.equal(await bad.text(), '{"error":"sec must be seconds between 0 and 3600"}', 'sec 校验与语义模式共用');
    assert.equal((await fetch(`${base}/nope`)).status, 404, '0 新路由：未知子路径仍 404');
  } finally {
    await new Promise((done) => server.close(done));
  }
});

// ---- M-1 回归：无变化的快速路径也推进 lastScanAt --------------------------

test('内容无变化再次扫描走快速路径：lastScanAt 仍推进，健康目录不误报不可达', async () => {
  const dirA = sounds('m1a', { 'one.wav': wav() });
  const dirB = sounds('m1b', { 'two.wav': wav() });
  const mine = () => readLibraryRoots().filter((row) => row.path === dirA || row.path === dirB);
  // 预热一轮：无论走完整还是快速路径，此后两根 lastScanAt 非空、lastRootMtime 已对齐
  syncLibraryRoots();
  const snap = mine();
  assert.equal(snap.length, 2);
  assert.ok(snap.every((row) => row.lastScanAt !== ''), '预热后 lastScanAt 已有值');
  // nowIso 是毫秒精度：隔开两轮，保证时间戳严格可比
  await new Promise((done) => setTimeout(done, 5));
  // 内容无变化（最常见场景）再扫：必然进快速路径，diff 全空
  const fast = syncLibraryRoots();
  assert.deepEqual(fast, { added: [], changed: [], removed: [], scanned: 0, skippedRoots: [] }, '快速路径零动作');
  // 修复点：快速路径 return 前逐根 touch —— 协调器拿「扫描前快照 lastScanAt 是否推进」
  // 判不可达，快速路径不 touch 会把所有健康目录误报成「无法访问文件夹，已跳过」
  const after = mine();
  for (const row of after) {
    const before = snap.find((one) => one.path === row.path);
    assert.ok(row.lastScanAt > before.lastScanAt, `lastScanAt 推进 ${before.lastScanAt} → ${row.lastScanAt}`);
  }
  assert.equal(fast.skippedRoots.length, 0, '无不可达目录被误标');
  // 另一面：快速路径里不可达的根不打时间戳（与完整路径同一原则）——盘掉了，
  // 协调器靠它 lastScanAt 不推进判出不可达，健康根的推进不被它拖累
  const dirC = sounds('m1c', { 'three.wav': wav() });
  syncLibraryRoots();
  const snapC = readLibraryRoots().find((row) => row.path === dirC);
  assert.ok(snapC.lastScanAt !== '', 'dirC 预热已打时间戳');
  rmSync(dirC, { recursive: true, force: true });
  await new Promise((done) => setTimeout(done, 5));
  const mixed = syncLibraryRoots();
  assert.deepEqual(mixed, { added: [], changed: [], removed: [], scanned: 0, skippedRoots: [] }, '快速路径 diff 形状不变');
  const rowC = readLibraryRoots().find((row) => row.path === dirC);
  assert.equal(rowC.lastScanAt, snapC.lastScanAt, '不可达根 lastScanAt 不推进（可被判不可达）');
  for (const row of mine().filter((one) => one.path !== dirC)) {
    const before = snap.find((one) => one.path === row.path);
    assert.ok(row.lastScanAt > before.lastScanAt, '健康根不受盘掉影响，照常推进');
  }
});

// ---- R7：本地音效管理器的真实文件夹（新建 / 移动 / 只删空目录）--------------

/** 起一个只服务 /api/sfx-library 的服务器：返回 base 与关闭函数。 */
async function startApi() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const rest = url.pathname.replace(/^\/api\/sfx-library\/?/, '');
    const parts = rest ? rest.split('/').map(decodeURIComponent) : [];
    sfxLibraryRoute(req, res, parts).catch((e) => json(res, e instanceof HttpError ? e.status : 500, { error: e.message }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    base: `http://127.0.0.1:${server.address().port}/api/sfx-library`,
    close: () => new Promise((done) => server.close(done)),
  };
}

/** 打一条 JSON 请求（body 省略时就是不带体） */
function call(base, method, p, body) {
  return fetch(`${base}/${p}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** 索引里的 path 是正斜杠的 */
const fsPath = (p) => p.replace(/\\/g, '/');

test('R7 新建文件夹：建在根下、二级可建；重名 / 非法名 / 越界 / 未登记根都是 400 中文错误', async () => {
  const dir = sounds('r7a', { 'kick.wav': wav() });
  indexLibrary();
  const { base, close } = await startApi();
  try {
    const made = await call(base, 'POST', 'folders', { root: dir, path: 'drums' });
    assert.equal(made.status, 200);
    const created = await made.json();
    assert.equal(created.ok, true);
    assert.equal(created.folder, 'drums');
    assert.equal(created.path, fsPath(join(dir, 'drums')));
    assert.ok(statSync(join(dir, 'drums')).isDirectory(), '磁盘上真的建出来了');

    const deeper = await (await call(base, 'POST', 'folders', { root: dir, path: 'drums/loops' })).json();
    assert.equal(deeper.folder, 'drums/loops');
    assert.ok(statSync(join(dir, 'drums', 'loops')).isDirectory());

    const again = await call(base, 'POST', 'folders', { root: dir, path: 'drums' });
    assert.equal(again.status, 400);
    assert.match((await again.json()).error, /已存在/);

    const bads = ['..', '../outside', 'drums/../../outside', '/abs', 'C:\\abs', 'a<b', 'a|b', 'con', 'lpt1.wav', 'drums.', 'drums ', 'drums//loops', '   '];
    for (const bad of bads) {
      const res = await call(base, 'POST', 'folders', { root: dir, path: bad });
      assert.equal(res.status, 400, `非法名应 400：${bad}`);
      const { error } = await res.json();
      assert.ok(/[\u4e00-\u9fa5]/.test(error), `中文可读：${bad} → ${error}`);
    }

    const notRoot = await call(base, 'POST', 'folders', { root: join(home, 'not-a-root'), path: 'x' });
    assert.equal(notRoot.status, 400);
    assert.ok(!existsSync(join(home, 'not-a-root', 'x')), '没在未登记目录下建东西');
  } finally {
    await close();
  }
});

test('R7 移动：移动后 folder 与路径跟着变，跨目录移动与移回根目录都通，越界/目标不存在 400', async () => {
  const dir = sounds('r7b', { 'kick.wav': wav(), 'sub/snare.wav': wav() });
  indexLibrary();
  const { base, close } = await startApi();
  try {
    await call(base, 'POST', 'folders', { root: dir, path: 'drums' });
    await call(base, 'POST', 'folders', { root: dir, path: 'fx' });

    const kick = join(dir, 'kick.wav');
    const movedRes = await call(base, 'POST', 'move', { root: dir, from: kick, to: 'drums' });
    assert.equal(movedRes.status, 200);
    const moved = await movedRes.json();
    assert.equal(moved.ok, true);
    assert.equal(moved.item.folder, 'drums');
    assert.equal(moved.item.name, 'kick');
    assert.equal(moved.item.path, fsPath(join(dir, 'drums', 'kick.wav')));
    assert.equal(existsSync(kick), false, '原位置没有它了');
    assert.ok(existsSync(join(dir, 'drums', 'kick.wav')), '新位置有它');
    assert.equal(libraryPage({ folder: 'drums' }).total, 1, '按文件夹筛得到');
    assert.equal(libraryPage({ folder: 'drums' }).items[0].id, moved.item.id);

    const cross = await (await call(base, 'POST', 'move', { root: dir, from: join(dir, 'sub', 'snare.wav'), to: 'fx' })).json();
    assert.equal(cross.item.folder, 'fx');
    assert.equal(libraryPage({ folder: 'fx' }).total, 1);
    assert.equal(
      libraryPage({ folder: 'sub' }).items.filter((one) => one.path.startsWith(`${fsPath(join(dir, 'sub'))}/`)).length,
      0,
      '旧文件夹里没有它了',
    );

    const back = await (await call(base, 'POST', 'move', { root: dir, from: cross.item.path, to: '' })).json();
    assert.equal(back.item.folder, '', 'to 为空 = 根目录');
    assert.equal(back.item.path, fsPath(join(dir, 'snare.wav')));
    assert.ok(existsSync(join(dir, 'snare.wav')));

    const still = join(dir, 'snare.wav');
    const refused = [
      { root: dir, from: join(dirname(dir), 'outside.wav'), to: '' },
      { root: dir, from: still, to: '../outside' },
      { root: dir, from: still, to: 'C:\\abs' },
      { root: dir, from: still, to: 'nosuch-folder' },
      { root: dir, from: join(dir, 'nosuch.wav'), to: '' },
      { root: join(home, 'not-a-root'), from: still, to: '' },
    ];
    for (const body of refused) {
      const res = await call(base, 'POST', 'move', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      const { error } = await res.json();
      assert.ok(/[\u4e00-\u9fa5]/.test(error), `${JSON.stringify(body)} → ${error}`);
    }
    assert.ok(existsSync(still), '被拒绝的移动一个文件都没动');
  } finally {
    await close();
  }
});

test('R7 删文件夹：非空 400 并说明还有几个文件，空目录删成功，根目录本身不能删', async () => {
  const dir = sounds('r7c', { 'a.wav': wav() });
  indexLibrary();
  const { base, close } = await startApi();
  try {
    await call(base, 'POST', 'folders', { root: dir, path: 'busy' });
    await call(base, 'POST', 'folders', { root: dir, path: 'empty-one' });
    const moved = await (await call(base, 'POST', 'move', { root: dir, from: join(dir, 'a.wav'), to: 'busy' })).json();
    assert.equal(moved.item.folder, 'busy');

    const busy = await call(base, 'DELETE', 'folders', { root: dir, path: 'busy' });
    assert.equal(busy.status, 400);
    assert.equal((await busy.json()).error, '文件夹里还有 1 个文件，请先清空或移走');
    assert.ok(statSync(join(dir, 'busy')).isDirectory(), '非空目录没被删');

    const empty = await call(base, 'DELETE', 'folders', { root: dir, path: 'empty-one' });
    assert.equal(empty.status, 200);
    assert.equal((await empty.json()).folder, 'empty-one');
    assert.equal(existsSync(join(dir, 'empty-one')), false, '空目录删掉了');

    assert.equal((await call(base, 'DELETE', 'folders', { root: dir, path: 'empty-one' })).status, 400, '已经不在了');
    assert.equal((await call(base, 'DELETE', 'folders', { root: dir, path: '.' })).status, 400, '根目录本身不能删');
    assert.equal((await call(base, 'DELETE', 'folders', { root: dir, path: '../r7a' })).status, 400, '越界');

    await call(base, 'POST', 'move', { root: dir, from: moved.item.path, to: '' });
    assert.equal((await call(base, 'DELETE', 'folders', { root: dir, path: 'busy' })).status, 200, '清空后即可删');
  } finally {
    await close();
  }
});

test('R7 列出文件夹：刚建的空目录立刻在树里，名字/层级正确、按路径排序，隐藏与超过 4 层的不列', async () => {
  const dir = sounds('r7d', { 'kick.wav': wav() });
  indexLibrary();
  const { base, close } = await startApi();
  try {
    for (const p of ['drums', 'drums/loops', 'fx']) {
      assert.equal((await call(base, 'POST', 'folders', { root: dir, path: p })).status, 200, p);
    }
    mkdirSync(join(dir, '.hidden'), { recursive: true });
    mkdirSync(join(dir, 'deep', '1', '2', '3', '4'), { recursive: true });

    const res = await fetch(`${base}/folders?root=${encodeURIComponent(dir)}`);
    assert.equal(res.status, 200);
    const { folders } = await res.json();
    assert.deepEqual(
      folders.map((one) => one.path),
      ['deep', 'deep/1', 'deep/1/2', 'deep/1/2/3', 'drums', 'drums/loops', 'fx'],
      '空目录在内、按路径排序、第 5 层不列、隐藏目录不列',
    );
    const byPath = Object.fromEntries(folders.map((one) => [one.path, one]));
    assert.deepEqual(byPath.drums, { path: 'drums', name: 'drums', depth: 1 });
    assert.deepEqual(byPath['drums/loops'], { path: 'drums/loops', name: 'loops', depth: 2 });
    assert.deepEqual(byPath['deep/1/2/3'], { path: 'deep/1/2/3', name: '3', depth: 4 });
    assert.ok(!folders.some((one) => one.name === 'kick' || one.path.includes('kick')), '文件不是文件夹');
  } finally {
    await close();
  }
});

test('R7 列出文件夹：未登记的根 / 缺 root 一律 400 中文错误', async () => {
  const { base, close } = await startApi();
  try {
    const unregistered = await fetch(`${base}/folders?root=${encodeURIComponent(join(home, 'not-registered'))}`);
    assert.equal(unregistered.status, 400);
    assert.match((await unregistered.json()).error, /根目录/);
    const missing = await fetch(`${base}/folders`);
    assert.equal(missing.status, 400);
    assert.match((await missing.json()).error, /根目录/);
  } finally {
    await close();
  }
});

test('R8 导入：整包复制进指定文件夹并保留结构，原件不动，再导一次按同名同大小跳过', async () => {
  const dir = sounds('r8a', { 'lib.wav': wav() });
  indexLibrary();
  const pack = join(home, 'outside-pack');
  mkdirSync(join(pack, 'Drums'), { recursive: true });
  writeFileSync(join(pack, 'Drums', 'r8a-tom.wav'), wav(12));
  writeFileSync(join(pack, 'r8a-crash.wav'), wav(16));
  const { base, close } = await startApi();
  try {
    assert.equal((await call(base, 'POST', 'folders', { root: dir, path: 'imported' })).status, 200);
    const first = await call(base, 'POST', 'import', { root: dir, folder: 'imported', paths: [pack], keepStructure: true });
    assert.equal(first.status, 200);
    const done = await first.json();
    assert.equal(done.imported, 2, '两个都复制进来');
    assert.equal(done.skipped, 0);
    assert.deepEqual(done.failed, []);
    assert.ok(existsSync(join(dir, 'imported', 'outside-pack', 'Drums', 'r8a-tom.wav')), '保留整包的目录结构');
    assert.ok(existsSync(join(dir, 'imported', 'outside-pack', 'r8a-crash.wav')));
    assert.ok(existsSync(join(pack, 'r8a-crash.wav')), '原件留在原处');
    assert.equal(libraryPage({ q: 'r8a-crash' }).items.length, 1, '复制件已进索引');

    const twice = await (await call(base, 'POST', 'import', { root: dir, folder: 'imported', paths: [pack], keepStructure: true })).json();
    assert.equal(twice.imported, 0, '第二次不重复复制');
    assert.equal(twice.skipped, 2);
  } finally {
    await close();
  }
});

test('R8 导入：只为音视频落盘，不是音视频的文件报失败而不是悄悄复制', async () => {
  const dir = sounds('r8b', { 'lib.wav': wav() });
  indexLibrary();
  const loose = join(home, 'loose.txt');
  writeFileSync(loose, 'not audio');
  const { base, close } = await startApi();
  try {
    const res = await call(base, 'POST', 'import', { root: dir, paths: [loose] });
    assert.equal(res.status, 200);
    const done = await res.json();
    assert.equal(done.imported, 0);
    assert.equal(done.failed.length, 1);
    assert.match(done.failed[0].error, /音频|视频/);
    assert.ok(!existsSync(join(dir, 'loose.txt')));
  } finally {
    await close();
  }
});

test('R8 批量移出库：只删索引，文件仍在磁盘；回收站降级时带 note', async () => {
  const dir = sounds('r8c', { 'r8c-a.wav': wav(10), 'r8c-b.wav': wav(20) });
  indexLibrary();
  const { base, close } = await startApi();
  try {
    const paths = libraryPage({ q: 'r8c-' }).items.map((one) => one.path);
    assert.equal(paths.length, 2);
    const res = await call(base, 'POST', 'delete', { paths, trash: true });
    assert.equal(res.status, 200);
    const done = await res.json();
    assert.equal(done.removed, 2);
    assert.equal(done.note, 'trash-unavailable');
    assert.equal(libraryPage({ q: 'r8c-' }).items.length, 0, '索引里没有了');
    assert.ok(existsSync(join(dir, 'r8c-a.wav')) && existsSync(join(dir, 'r8c-b.wav')), '文件一个不少');
  } finally {
    await close();
  }
});

test('R8 文件夹规模 / 改名 / 两种删除口径', async () => {
  const dir = sounds('r8d', { 'drums/r8d-kick.wav': wav(10), 'drums/r8d-snare.wav': wav(20) });
  indexLibrary();
  const { base, close } = await startApi();
  try {
    const stats = await (await fetch(`${base}/folders/stats?root=${encodeURIComponent(dir)}&path=drums`)).json();
    assert.equal(stats.files, 2);
    assert.equal(stats.indexed, 2);
    assert.ok(stats.bytes > 0);

    const renamed = await call(base, 'POST', 'folders/rename', { root: dir, path: 'drums', name: 'percussion' });
    assert.equal(renamed.status, 200);
    assert.ok(existsSync(join(dir, 'percussion', 'r8d-kick.wav')), '磁盘上换了名字');
    assert.ok(libraryPage({ q: 'r8d-kick' }).items[0].path.includes('/percussion/'), '索引跟着换');

    assert.equal((await call(base, 'DELETE', 'folders', { root: dir, path: 'percussion', mode: 'index' })).status, 200);
    assert.equal(libraryPage({ q: 'r8d-' }).items.length, 0, '索引条目清空');
    assert.ok(existsSync(join(dir, 'percussion', 'r8d-kick.wav')), '仅从库中移除不删文件');

    indexLibrary();
    assert.equal((await call(base, 'DELETE', 'folders', { root: dir, path: 'percussion', mode: 'delete' })).status, 200);
    assert.ok(!existsSync(join(dir, 'percussion')), '连同文件删除');
    assert.equal(libraryPage({ q: 'r8d-' }).items.length, 0);
  } finally {
    await close();
  }
});

test('R8 批量移动：一次重扫，撞名的单独失败并说明原因', async () => {
  const dir = sounds('r8e', { 'r8e-a.wav': wav(10), 'r8e-b.wav': wav(20), 'to/r8e-a.wav': wav(30) });
  indexLibrary();
  const { base, close } = await startApi();
  try {
    const page = libraryPage({ q: 'r8e-' });
    const a = page.items.find((one) => one.name === 'r8e-a' && !one.path.includes('/to/'));
    const b = page.items.find((one) => one.name === 'r8e-b');
    /* 顶层 a 与 to/a 同名：b 搬得动，顶层 a 会撞上 to/r8e-a.wav */
    assert.ok(a && b);
    const res = await call(base, 'POST', 'move-many', { root: dir, froms: [b.path, a.path], to: 'to' });
    assert.equal(res.status, 200);
    const done = await res.json();
    assert.equal(done.moved, 1, 'b 搬走，a 撞名失败');
    assert.equal(done.failed.length, 1);
    assert.match(done.failed[0].error, /同名/);
    assert.ok(existsSync(join(dir, 'to', 'r8e-b.wav')));
    assert.ok(existsSync(join(dir, 'r8e-a.wav')), '失败的那条原地不动');
    assert.ok(libraryPage({ q: 'r8e-b' }).items[0].path.includes('/to/r8e-b.wav'), '索引已更新');
  } finally {
    await close();
  }
});

test('Eagle .library: 扫描进索引时自动带出分类和标签，且根被识别为 eagle', () => {
  const dir = sounds('eagle', {});
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'metadata.json'), JSON.stringify({
    folders: [{ id: 'rain', name: '雨声', children: [] }],
  }));
  const info = join(dir, 'images', 'e1.info');
  mkdirSync(info, { recursive: true });
  writeFileSync(join(info, 'e1.wav'), wav(12));
  writeFileSync(join(info, 'metadata.json'), JSON.stringify({
    id: 'e1', name: 'Eagle 雨夜', ext: 'wav', folders: ['rain'], tags: ['雨声', '夜晚'], duration: 3.5,
  }));
  indexLibrary(true);
  const page = libraryPage({ q: 'Eagle 雨夜' });
  assert.equal(page.total, 1);
  const [item] = page.items;
  assert.equal(item.name, 'Eagle 雨夜');
  assert.equal(item.folder, '雨声');
  assert.deepEqual(item.tags, ['夜晚']);
  assert.equal(item.duration, 3.5);
  assert.equal(readLibraryRoots().find((one) => one.path === dir)?.eagle, true);
});

test('标签：自定义标签可加 / 去 / 覆盖，ucs: 系统标签受保护，清单带计数', () => {
  sounds('tag1', { 'tag-a.wav': wav(8), 'tag-b.wav': wav(9), 'tag-c.wav': wav(10) });
  indexLibrary();
  const items = libraryPage({ q: 'tag-' }).items;
  const a = items.find((one) => one.name === 'tag-a');
  const b = items.find((one) => one.name === 'tag-b');
  assert.ok(a && b);

  /* 空白、重复、ucs: 前缀都被窄化掉；两条素材各加一次。标签名带 r9- 前缀，
     避免与前面用例（Eagle 里的「夜晚」等）撞计数 */
  const added = setAssetTags({ ids: [a.id, b.id], tags: ['r9-rain', ' r9-rain ', 'r9-night', '', 'ucs:ambience'], mode: 'add' });
  assert.equal(added.changed, 2);
  assert.deepEqual(libraryPage({ q: 'tag-a' }).items[0].tags, ['r9-rain', 'r9-night']);

  /* 清单：两个计数都对，顺序按计数降序 */
  const listed = listTags().tags;
  assert.equal(listed.find((one) => one.tag === 'r9-rain')?.count, 2);
  assert.equal(listed.find((one) => one.tag === 'r9-night')?.count, 2);
  assert.ok(!listed.some((one) => one.tag === 'ucs:ambience'), 'ucs: 标签不许从手动入口写进来');

  /* 多标签 = 交集 */
  assert.equal(libraryPage({ tags: ['r9-rain', 'r9-night'] }).total, 2);
  setAssetTags({ ids: [a.id], tags: ['r9-night'], mode: 'remove' });
  assert.deepEqual(libraryPage({ q: 'tag-a' }).items[0].tags, ['r9-rain']);
  assert.equal(libraryPage({ tags: ['r9-rain', 'r9-night'] }).total, 1, '去掉一个后只剩 b 同时命中');

  /* replace 只覆盖用户标签；UCS 系统标签原样保留在最前 */
  setAssetsUcs([{ assetId: a.id, catId: 'RAIN' }]);
  setAssetTags({ ids: [a.id], tags: ['钢琴'], mode: 'replace' });
  assert.deepEqual(libraryPage({ q: 'tag-a' }).items[0].tags, ['ucs:RAIN', '钢琴']);

  /* 空列表 + remove 清空用户标签，不留下空数组 */
  setAssetTags({ ids: [a.id], tags: ['钢琴'], mode: 'remove' });
  assert.deepEqual(libraryPage({ q: 'tag-a' }).items[0].tags, ['ucs:RAIN']);
});

test('文件夹移动：拖到另一文件夹 / 根，自身与子目录、重名都拒绝，索引跟着换', async () => {
  const dir = sounds('movef', {
    'a/one.wav': wav(8), 'a/two.wav': wav(9), 'a/inner/three.wav': wav(10), 'b/keep.wav': wav(11),
  });
  indexLibrary();
  const { base, close } = await startApi();
  try {
    /* a 整体搬进 b，子目录跟着走 */
    const moved = await call(base, 'POST', 'folders/move', { root: dir, from: 'a', to: 'b' });
    assert.equal(moved.status, 200);
    const done = await moved.json();
    assert.equal(done.to, 'b/a');
    assert.ok(existsSync(join(dir, 'b', 'a', 'inner', 'three.wav')));
    assert.ok(!existsSync(join(dir, 'a')));
    assert.equal(libraryPage({ folder: 'b/a' }).total, 3, '索引里的目录跟着换');

    /* 搬回根 */
    const back = await call(base, 'POST', 'folders/move', { root: dir, from: 'b/a', to: '' });
    assert.equal(back.status, 200);
    assert.ok(existsSync(join(dir, 'a', 'one.wav')));

    /* 移到自身 / 自己的子目录：400 */
    assert.equal((await call(base, 'POST', 'folders/move', { root: dir, from: 'a', to: 'a' })).status, 400);
    assert.equal((await call(base, 'POST', 'folders/move', { root: dir, from: 'a', to: 'a/inner' })).status, 400);

    /* 目标下已有同名文件夹：400，源保持不动 */
    await call(base, 'POST', 'folders', { root: dir, path: 'b/a' });
    assert.equal((await call(base, 'POST', 'folders/move', { root: dir, from: 'a', to: 'b' })).status, 400);
    assert.ok(existsSync(join(dir, 'a', 'one.wav')));

    /* 直接调函数也走同一套规矩 */
    assert.throws(() => moveLibraryFolder(dir, 'a', 'a/inner'), /子目录/);
  } finally {
    await close();
  }
});

test('常见音频格式：wav/mp3/flac/aac/m4a/ogg/oga/opus/aiff/aif/wma/caf 都算音频', () => {
  for (const ext of ['wav', 'mp3', 'flac', 'aac', 'm4a', 'ogg', 'oga', 'opus', 'aiff', 'aif', 'wma', 'caf']) {
    assert.equal(isAudioPath(`C:\\sounds\\clip.${ext.toUpperCase()}`), true, ext);
  }
  assert.equal(isAudioPath('C:\\sounds\\notes.txt'), false);
  assert.equal(isAudioPath('C:\\sounds\\no-extension'), false);
});

// ---- A2-15/16/17：筛选 / 排序 / meta=1（与 UI 模型层同口径）----------------

/**
 * 筛选 / 排序夹具：7 条同前缀素材（q='fxfs' 正好框住），每个维度都有命中与不命中两侧。
 *
 * 走 `upsertLibrary` 直接写索引（不落磁盘）：star / shapes / colors / format / lastUsedAt
 * 与分析摘要都受控；id 用 `fxfs-*`、标签用 `fxfs-t*`，与别的夹具不撞。
 * 名字按字母序 alpha…golf 对应 id 1..7，排序断言直接看 id 序即可。
 */
function seedFilterSet() {
  const base = join(home, 'fxfs');
  const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
  const inTwoDays = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
  upsertLibrary({
    assets: [
      { id: 'fxfs-1', name: 'fxfs-alpha', path: join(base, 'alpha.wav'), kind: 'audio', duration: 2, createdAt: '2021-01-01T00:00:00Z',
        meta: { colors: ['#ff0000'], shapes: ['Impact', 'HIT'], star: 5, lastUsedAt: hourAgo } },
      { id: 'fxfs-2', name: 'fxfs-bravo', path: join(base, 'bravo.mp3'), kind: 'audio', duration: 4, createdAt: '2021-01-02T00:00:00Z',
        meta: { colors: ['#1e90ff'], shapes: ['ambience'], star: 3, lastUsedAt: inTwoDays } },
      { id: 'fxfs-3', name: 'fxfs-charlie', path: join(base, 'charlie.flac'), kind: 'audio', duration: 10, createdAt: '2021-01-03T00:00:00Z',
        meta: { colors: ['#00ff00'], shapes: ['ambience', 'loop'], star: 0, lastUsedAt: '2021-06-01T00:00:00Z' } },
      { id: 'fxfs-4', name: 'fxfs-delta', path: join(base, 'delta.wav'), kind: 'audio', duration: 30, createdAt: '2021-01-04T00:00:00Z',
        meta: { star: 2 } },
      { id: 'fxfs-5', name: 'fxfs-echo', path: join(base, 'echo.wav'), kind: 'audio', duration: 6, createdAt: '2021-01-05T00:00:00Z',
        meta: { star: 3.4, format: 'AIFF', lastUsedAt: '2021-07-01T00:00:00Z' } },
      { id: 'fxfs-6', name: 'fxfs-foxtrot', path: join(base, 'foxtrot.wav'), kind: 'audio', duration: 8, createdAt: '2021-01-06T00:00:00Z',
        meta: {} },
      { id: 'fxfs-7', name: 'fxfs-golf', path: join(base, 'golf.wav'), kind: 'audio', duration: 1, createdAt: '2021-01-07T00:00:00Z',
        meta: { star: 7, folders: ['fxfs-group'] } },
    ],
    tags: { 'fxfs-4': ['fxfs-t1', 'fxfs-t2'], 'fxfs-5': ['fxfs-t2'], 'fxfs-6': ['fxfs-t1'] },
  });
  upsertAnalyses([
    { assetId: 'fxfs-1', duration: 2, sampleRate: 48000, channels: 2, rms: 0.9, peakOffset: 0.1, analyzedAt: '2021-02-01T00:00:00Z' },
    { assetId: 'fxfs-2', duration: 4, sampleRate: 44100, channels: 1, rms: 0.2, peakOffset: 0.8, analyzedAt: '2021-02-01T00:00:00Z' },
    { assetId: 'fxfs-3', duration: 10, sampleRate: 48000, channels: 1, rms: 0.4, peakOffset: 0.3, analyzedAt: '2021-02-01T00:00:00Z' },
    { assetId: 'fxfs-4', duration: 30, sampleRate: 44100, channels: 2, rms: 0.6, peakOffset: 0.5, analyzedAt: '2021-02-01T00:00:00Z' },
    { assetId: 'fxfs-5', duration: 6, sampleRate: 48000, channels: 1, rms: 0.7, peakOffset: 0.9, analyzedAt: '2021-02-01T00:00:00Z' },
  ]);
  setAssetsUcs([{ assetId: 'fxfs-2', catId: 'IMPACT' }, { assetId: 'fxfs-3', catId: 'FOLEY' }]);
}

const fxIds = (page) => page.items.map((one) => one.id);
const FX_ALL = ['fxfs-1', 'fxfs-2', 'fxfs-3', 'fxfs-4', 'fxfs-5', 'fxfs-6', 'fxfs-7'];

test('A2-15 筛选：颜色 / 形状 / 评分 / 格式 / UCS / 视角 / 标签 AND-OR / 时长与分析维度都真的收窄结果', () => {
  seedFilterSet();
  const ids = (extra) => fxIds(libraryPage({ q: 'fxfs', limit: 50, ...extra }));
  assert.deepEqual(ids({}), FX_ALL, '不筛选时 7 条按名称序');

  /* 视角（quick） */
  assert.deepEqual(ids({ quick: 'uncategorized' }), ['fxfs-1', 'fxfs-2', 'fxfs-3', 'fxfs-4', 'fxfs-5', 'fxfs-6'], '有 folders 的 7 被排除');
  assert.deepEqual(ids({ quick: 'untagged' }), ['fxfs-1', 'fxfs-2', 'fxfs-3', 'fxfs-7'], '只有 ucs: 系统标签的算未打标签');
  assert.deepEqual(ids({ quick: 'recent' }), ['fxfs-1', 'fxfs-3', 'fxfs-5'], '未来时间（超容差）当没有记录');
  assert.equal(libraryPage({ q: 'fxfs', quick: 'random', limit: 50 }).total, 7, 'random 不改集合，只影响排序');

  /* 颜色（OR）；#1e90ff 落在蓝桶、#0000ff 会落 indigo，这里用真实分桶 */
  assert.deepEqual(ids({ color: ['red'] }), ['fxfs-1']);
  assert.deepEqual(ids({ color: ['blue'] }), ['fxfs-2']);
  assert.deepEqual(ids({ color: ['red', 'blue'] }), ['fxfs-1', 'fxfs-2']);

  /* 形状（OR；大小写不敏感） */
  assert.deepEqual(ids({ shape: ['IMPACT'] }), ['fxfs-1']);
  assert.deepEqual(ids({ shape: ['ambience'] }), ['fxfs-2', 'fxfs-3']);
  assert.deepEqual(ids({ shape: ['loop', 'hit'] }), ['fxfs-1', 'fxfs-3']);

  /* 评分：0 是合法一档；四舍五入与 0..5 夹取 */
  assert.deepEqual(ids({ rating: [5] }), ['fxfs-1', 'fxfs-7'], '7 的 star=7 夹到 5');
  assert.deepEqual(ids({ rating: [3] }), ['fxfs-2', 'fxfs-5'], '3.4 四舍五入为 3');
  assert.deepEqual(ids({ rating: [0] }), ['fxfs-3', 'fxfs-6']);

  /* 格式：meta.format 优先，否则扩展名；大小写 / 前导点不敏感 */
  assert.deepEqual(ids({ format: ['wav'] }), ['fxfs-1', 'fxfs-4', 'fxfs-6', 'fxfs-7'], '5 的 meta.format 覆盖了 .wav');
  assert.deepEqual(ids({ format: ['.AIFF'] }), ['fxfs-5']);
  assert.deepEqual(ids({ format: ['mp3'] }), ['fxfs-2']);

  /* UCS：空串 = 未分类，不能被当空参数丢掉 */
  assert.deepEqual(ids({ ucs: ['IMPACT'] }), ['fxfs-2']);
  assert.deepEqual(ids({ ucs: ['FOLEY', 'IMPACT'] }), ['fxfs-2', 'fxfs-3']);
  assert.deepEqual(ids({ ucs: [''] }), ['fxfs-1', 'fxfs-4', 'fxfs-5', 'fxfs-6', 'fxfs-7']);

  /* 标签：缺省 / matchAll=1 是交集；matchAll=0 是并集（界面「包含任一」） */
  assert.deepEqual(ids({ tags: ['fxfs-t1', 'fxfs-t2'] }), ['fxfs-4']);
  assert.deepEqual(ids({ tags: ['fxfs-t1', 'fxfs-t2'], matchAll: 1 }), ['fxfs-4'], '显式 AND 与旧行为一致');
  assert.deepEqual(ids({ tags: ['fxfs-t1', 'fxfs-t2'], matchAll: 0 }), ['fxfs-4', 'fxfs-5', 'fxfs-6'], 'OR = 含任一');
  assert.deepEqual(ids({ tags: ['fxfs-t1'] }), ['fxfs-4', 'fxfs-6']);

  /* 时长（analysis 优先，其次行上的 duration） */
  assert.deepEqual(ids({ durationMin: 6 }), ['fxfs-3', 'fxfs-4', 'fxfs-5', 'fxfs-6']);
  assert.deepEqual(ids({ durationMin: 6, durationMax: 8 }), ['fxfs-5', 'fxfs-6']);
  assert.deepEqual(ids({ durationMax: 2 }), ['fxfs-1', 'fxfs-7']);

  /* 分析维度：没有分析结果的 6 / 7 在这些维度下一律不出现 */
  assert.deepEqual(ids({ sampleRate: 48000 }), ['fxfs-1', 'fxfs-3', 'fxfs-5']);
  assert.deepEqual(ids({ sampleRate: 8000 }), []);
  assert.deepEqual(ids({ channels: 2 }), ['fxfs-1', 'fxfs-4']);
  assert.deepEqual(ids({ channels: 1 }), ['fxfs-2', 'fxfs-3', 'fxfs-5']);
  assert.deepEqual(ids({ rmsMin: 0.5 }), ['fxfs-1', 'fxfs-4', 'fxfs-5']);
  assert.deepEqual(ids({ rmsMax: 0.5 }), ['fxfs-2', 'fxfs-3']);
  assert.deepEqual(ids({ peakOffsetMin: 0.7 }), ['fxfs-2', 'fxfs-5']);
  assert.deepEqual(ids({ peakOffsetMax: 0.4 }), ['fxfs-1', 'fxfs-3']);

  /* 维度之间 AND：红了但不够长，一条都不剩 */
  assert.deepEqual(ids({ color: ['red'], durationMin: 5 }), []);
  assert.deepEqual(ids({ color: ['red'], durationMax: 5 }), ['fxfs-1']);
  assert.equal(libraryPage({ q: 'fxfs', color: ['red'], durationMin: 5 }).total, 0, 'total 跟着筛选收窄');
});

test('A2-16 排序：name / duration / createdAt / lastUsed / loudness / star / UCS 降级都在服务端排好，random 同种子可复现', () => {
  seedFilterSet();
  const ids = (extra) => fxIds(libraryPage({ q: 'fxfs', limit: 50, ...extra }));

  assert.deepEqual(ids({ sort: 'name' }), FX_ALL);
  assert.deepEqual(ids({ sort: 'duration' }), ['fxfs-4', 'fxfs-3', 'fxfs-6', 'fxfs-5', 'fxfs-2', 'fxfs-1', 'fxfs-7'], '时长降序，同长按名称');
  assert.deepEqual(ids({ sort: 'createdAt' }), ['fxfs-7', 'fxfs-6', 'fxfs-5', 'fxfs-4', 'fxfs-3', 'fxfs-2', 'fxfs-1'], '创建时间降序');
  assert.deepEqual(ids({ sort: 'lastUsed' }), ['fxfs-2', 'fxfs-1', 'fxfs-5', 'fxfs-3', 'fxfs-4', 'fxfs-6', 'fxfs-7'], '最近使用降序（未来时间只是排前，不参与 recent 筛选），无记录按名称排末尾');
  assert.deepEqual(ids({ sort: 'loudness' }), ['fxfs-1', 'fxfs-5', 'fxfs-4', 'fxfs-3', 'fxfs-2', 'fxfs-6', 'fxfs-7'], 'RMS 降序');
  assert.deepEqual(ids({ sort: 'star' }), ['fxfs-7', 'fxfs-1', 'fxfs-5', 'fxfs-2', 'fxfs-4', 'fxfs-3', 'fxfs-6'], '星级按原始 star（7 > 5 > 3.4 > 3 > 2 > 0）');
  assert.deepEqual(ids({ sort: 'ucs' }), FX_ALL, '没有 UCS 树序就降级为名称，不假装排序');

  /* 排序先于切片：第二页接在第一页后面，不是「先切再做局部排序」 */
  const first = ids({ sort: 'duration', limit: 3, offset: 0 });
  const second = ids({ sort: 'duration', limit: 3, offset: 3 });
  assert.deepEqual(first, ['fxfs-4', 'fxfs-3', 'fxfs-6']);
  assert.deepEqual(second, ['fxfs-5', 'fxfs-2', 'fxfs-1']);
  assert.deepEqual([...first, ...second], ids({ sort: 'duration' }).slice(0, 6));
  assert.equal(libraryPage({ q: 'fxfs', sort: 'duration' }).total, 7, 'total 是排序后的整集');

  /* 随机：同种子同顺序、集合不变、换种子换顺序 */
  const seed42 = ids({ sort: 'random', seed: 42 });
  const again42 = ids({ sort: 'random', seed: 42 });
  assert.deepEqual(seed42, again42, '同一种子逐条可复现');
  assert.deepEqual([...seed42].sort(), [...FX_ALL].sort(), '随机不丢条');
  assert.notDeepEqual(ids({ sort: 'random', seed: 7 }), seed42, '换种子顺序不同');

  /* 不传 sort：保持既有顺序（同分按名称），不是随机 */
  assert.deepEqual(ids({}), FX_ALL);
});

test('A2-16 size 排序：按真实文件字节降序（先取整库指针再做切片）', () => {
  const dir = join(home, 'fxsize');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a-small.wav'), wav(4)); // 52 字节
  writeFileSync(join(dir, 'b-big.wav'), wav(64)); // 172 字节
  writeFileSync(join(dir, 'c-mid.wav'), wav(20)); // 84 字节
  upsertLibraryRoot(dir, true);
  indexLibrary(true);
  assert.equal(libraryPage({ q: 'fxsize' }).total, 3, '三条都进了索引');
  assert.deepEqual(libraryPage({ q: 'fxsize', sort: 'size', limit: 10 }).items.map((one) => one.name),
    ['b-big', 'c-mid', 'a-small'], '字节降序');
  assert.deepEqual(libraryPage({ q: 'fxsize', limit: 10 }).items.map((one) => one.name),
    ['a-small', 'b-big', 'c-mid'], '不排序仍是名称序（保证上面的断言真的在验 size）');
});

test('A2-17 meta=1：富字段按需带出，默认页仍是 9 键；GET 查询串重复参数 = OR', async () => {
  seedFilterSet();
  const plain = libraryPage({ q: 'fxfs', limit: 50 });
  assert.deepEqual(Object.keys(plain.items[0]).sort(), ['duration', 'ext', 'folder', 'id', 'kind', 'name', 'path', 'size', 'tags'], '老调用方字段逐字不变');

  const rich = libraryPage({ q: 'fxfs', meta: 1, limit: 50 });
  const byId = Object.fromEntries(rich.items.map((one) => [one.id, one]));
  assert.deepEqual(Object.keys(byId['fxfs-1']).sort(),
    ['analysis', 'createdAt', 'duration', 'ext', 'folder', 'id', 'kind', 'meta', 'name', 'path', 'size', 'tags', 'ucsCatId'],
    'meta=1 多出 meta / createdAt / ucsCatId / analysis');
  assert.equal(byId['fxfs-1'].createdAt, '2021-01-01T00:00:00Z');
  assert.equal(byId['fxfs-1'].meta.star, 5);
  assert.deepEqual(byId['fxfs-1'].analysis, { duration: 2, sampleRate: 48000, channels: 2, rms: 0.9, peakOffset: 0.1 });
  assert.equal(byId['fxfs-2'].ucsCatId, 'IMPACT');
  assert.equal(byId['fxfs-7'].folder, 'fxfs-group', 'meta.folders 的首项就是卡片的目录');
  assert.ok(!('analysis' in byId['fxfs-6']), '没分析过就不带 analysis 键');

  /* 同一套参数经 GET 查询串：重复 color = OR、重复 tag + matchAll=0 = OR、sort 与 meta 都生效 */
  const { base, close } = await startApi();
  try {
    const red = await (await fetch(`${base}?q=fxfs&color=red&meta=1&limit=50`)).json();
    assert.equal(red.total, 1);
    assert.equal(red.items[0].id, 'fxfs-1');
    assert.ok(red.items[0].meta, 'HTTP 路径也按 meta=1 带富字段');
    const both = await (await fetch(`${base}?q=fxfs&color=red&color=blue`)).json();
    assert.equal(both.total, 2, '重复 color 参数是 OR');
    const either = await (await fetch(`${base}?q=fxfs&tag=fxfs-t1&tag=fxfs-t2&matchAll=0`)).json();
    assert.equal(either.total, 3, 'matchAll=0 走并集');
    const and = await (await fetch(`${base}?q=fxfs&tag=fxfs-t1&tag=fxfs-t2`)).json();
    assert.equal(and.total, 1, '缺省 matchAll 仍是交集（旧行为）');
    const sorted = await (await fetch(`${base}?q=fxfs&sort=duration&limit=3`)).json();
    assert.deepEqual(sorted.items.map((one) => one.id), ['fxfs-4', 'fxfs-3', 'fxfs-6']);
    assert.equal(sorted.total, 7, 'total 是筛选后的整集，不是本页');
    const unclassified = await (await fetch(`${base}?q=fxfs&ucs=&limit=50`)).json();
    assert.equal(unclassified.total, 5, '?ucs= 是「未分类」，不是「不限」');
  } finally {
    await close();
  }
});

// ---- A3-13/14：布尔检索（AND / OR / NOT / 括号 / 中文操作符）----------------

/** 布尔夹具：4 条素材，term1 / term2 两个唯一标签拼出全部真值表。 */
function seedBooleanSet() {
  const base = join(home, 'fxbool');
  upsertLibrary({
    assets: [
      { id: 'fxb-1', name: 'fxb-one', path: join(base, 'one.wav'), kind: 'audio', duration: 1, createdAt: '2020-02-01T00:00:00Z' },
      { id: 'fxb-2', name: 'fxb-two', path: join(base, 'two.wav'), kind: 'audio', duration: 1, createdAt: '2020-02-02T00:00:00Z' },
      { id: 'fxb-3', name: 'fxb-three', path: join(base, 'three.wav'), kind: 'audio', duration: 1, createdAt: '2020-02-03T00:00:00Z' },
      { id: 'fxb-4', name: 'fxb-four', path: join(base, 'four.wav'), kind: 'audio', duration: 1, createdAt: '2020-02-04T00:00:00Z' },
    ],
    tags: { 'fxb-1': ['fxbterm1', 'fxbterm2'], 'fxb-2': ['fxbterm1'], 'fxb-3': ['fxbterm2'] },
  });
}

test('A3-13/14 布尔检索：AND / OR / NOT / 括号 / 中文操作符与 UI 解析器一致，坏表达式 400', () => {
  seedBooleanSet();
  const ids = (q) => fxIds(libraryPage({ q, limit: 50 }));
  assert.deepEqual(ids('fxbterm1 AND fxbterm2'), ['fxb-1']);
  assert.deepEqual(ids('fxbterm1 fxbterm2'), ['fxb-1'], '相邻词默认 AND');
  assert.deepEqual(ids('fxbterm1 OR fxbterm2'), ['fxb-1', 'fxb-2', 'fxb-3'], 'OR 命中任一，顺序沿用 createdAt');
  assert.deepEqual(ids('fxbterm1 NOT fxbterm2'), ['fxb-2'], 'NOT 绑定更紧');
  assert.deepEqual(ids('(fxbterm1 OR fxbterm2) AND NOT fxb-two'), ['fxb-1', 'fxb-3'], '括号分组 + NOT 名称');
  assert.deepEqual(ids('fxbterm1 且 非 fxb-two'), ['fxb-1'], '中文操作符与英文同义');
  assert.deepEqual(ids('fxb-one'), ['fxb-1'], '普通词不走布尔求值');
  assert.deepEqual(ids('fxbterm1 && fxbterm2'), ['fxb-1'], '符号操作符');

  for (const bad of ['fxbterm1 AND', 'AND fxbterm1', '(fxbterm1', 'fxbterm1 AND "oops']) {
    assert.throws(() => libraryPage({ q: bad }),
      (e) => e instanceof HttpError && e.status === 400 && e.message === 'invalid boolean query', bad);
  }
});
