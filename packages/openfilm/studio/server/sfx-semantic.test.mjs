import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { flushAll } from './lib/json-store.mjs';
import { manifest } from '../../src/library-semantic.mjs';
import { libraryFileFetched } from './library.mjs';
import { init, readAnalysesByIds, upsertLibrary, writeAnalysis } from './sfx-library.mjs';
import { _resetForTest, backfillTextEmbeddings, cos, embedQuery, ensureEmbedder, isSemanticLoading, passageOfLocal } from './sfx-semantic.mjs';

const DIMS = 384;

/** 假的 embedder：按文本生成确定的 384 维单位向量，便于断言前缀与字段隔离。 */
function fakeEmbed(calls = []) {
  return async (text) => {
    calls.push(text);
    const v = new Float32Array(DIMS);
    let h = 2166136261;
    for (const ch of text) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    for (let i = 0; i < DIMS; i++) { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; v[i] = ((h >>> 0) / 0xffffffff) * 2 - 1; }
    const norm = Math.hypot(...v) || 1;
    for (let i = 0; i < DIMS; i++) v[i] /= norm;
    return v;
  };
}

let home;
before(() => { home = join(mkdtempSync(join(tmpdir(), 'u302-semantic-')), 'sfx'); init(home); });
after(() => { flushAll(); _resetForTest(); rmSync(dirname(home), { recursive: true, force: true }); });

function seedAsset() {
  upsertLibrary({
    assets: [{ id: 'iso-1', name: 'doom_impact', path: join(home, 'clips', 'doom_impact.wav'), kind: 'audio', duration: 1.5, createdAt: '2020-01-01T00:00:00Z', meta: { folders: ['沉重撞击'] } }],
    tags: { 'iso-1': ['沉重', 'impact'] },
  });
}

test('向量字段隔离（落盘）：音色指纹逐值未变，textEmbedding 为 384 维且不同', async () => {
  seedAsset();
  const fingerprint = Array.from({ length: 8 }, (_, i) => (i + 1) / 10);
  writeAnalysis({ assetId: 'iso-1', duration: 1.5, embedding: fingerprint, analyzedAt: '2020-01-01T00:00:00Z' });
  const before = readAnalysesByIds(['iso-1'], { withEmbedding: true, withTextEmbedding: true })['iso-1'];
  assert.deepEqual(before.embedding, fingerprint);
  assert.deepEqual(before.textEmbedding, [], '补向量前没有 textEmbedding');

  const calls = [];
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => fakeEmbed(calls) });
  assert.equal(await backfillTextEmbeddings(), 1, '补齐一条');
  assert.equal(await backfillTextEmbeddings(), 0, '二次补向量幂等：已补齐的不再算');

  const after = readAnalysesByIds(['iso-1'], { withEmbedding: true, withTextEmbedding: true })['iso-1'];
  assert.deepEqual(after.embedding, fingerprint, '音色指纹逐值未变');
  assert.equal(after.textEmbedding.length, DIMS, '文本向量 384 维');
  assert.notDeepEqual(after.textEmbedding, fingerprint, '两向量不同');
  assert.ok(calls.some((t) => t.startsWith('passage: sound: ') && t.includes('doom_impact') && t.includes('撞击') && t.includes('沉重')), calls.join(' | '));

  flushAll();
  const dir = join(home, 'data', 'library', 'detail');
  const raw = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  assert.ok(raw.includes('textEmbedding'), 'textEmbedding 已落 detail 分片');
  assert.ok(raw.includes('embedding'), 'embedding 仍在 detail 分片');
});

test('单例去重 + 失败置回 null 可重试 + 加载中状态信号', async () => {
  let loads = 0;
  let loadingSeen = false;
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => { loads++; loadingSeen = isSemanticLoading(); return fakeEmbed(); } });
  const all = await Promise.all(Array.from({ length: 10 }, () => ensureEmbedder()));
  assert.equal(loads, 1, '并发 10 次只加载一次');
  assert.ok(all.every((f) => f === all[0]), '同一实例');
  assert.equal(loadingSeen, true, '加载期信号可见');
  assert.equal(isSemanticLoading(), false, '加载完信号复位');

  let attempts = 0;
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => { attempts++; if (attempts === 1) throw new Error('download boom'); return fakeEmbed(); } });
  await assert.rejects(ensureEmbedder(), /download boom/);
  assert.equal(isSemanticLoading(), false, '失败后信号复位');
  assert.equal(typeof await ensureEmbedder(), 'function', '第二次重试成功');
  assert.equal(attempts, 2);
});

test('断网已缓存仍可用；缓存缺失 + 断网抛出可降级的错误', async () => {
  const cache = join(mkdtempSync(join(tmpdir(), 'u302-cache-')), 'library');
  /* e5 已随包：把随包根指向临时空目录，才能单独测「缓存缺失」这一支 */
  const builtIn = mkdtempSync(join(tmpdir(), 'u302-empty-built-in-'));
  writeFileSync(join(builtIn, 'models.json'), readFileSync(new URL('../../library/models.json', import.meta.url)));
  const prevBuiltIn = process.env.OPENFILM_BUILT_IN_LIBRARY;
  process.env.OPENFILM_BUILT_IN_LIBRARY = builtIn;
  const m = manifest();
  assert.ok(m, '本机有 models.json 清单');
  for (const f of m.files) {
    const at = join(cache, ...f.path.split('/'));
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, 'dummy');
  }
  const prevCache = process.env.OPENFILM_LIBRARY_CACHE;
  const prevFetch = globalThis.fetch;
  process.env.OPENFILM_LIBRARY_CACHE = cache;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const hit = await libraryFileFetched(m.tokenizer);
    assert.ok(hit && hit.endsWith('vocab.bin'), '已缓存文件不碰网络');
    assert.equal(await libraryFileFetched('models/multilingual-e5-small/missing.bin'), null, '缺文件断网返回 null');

    _resetForTest({ load: async () => fakeEmbed() });
    assert.equal(typeof await ensureEmbedder(), 'function', '缓存在、断网仍加载成功');

    rmSync(cache, { recursive: true, force: true });
    mkdirSync(cache, { recursive: true });
    _resetForTest({ load: async () => fakeEmbed() });
    await assert.rejects(ensureEmbedder(), /model files unavailable/, '缓存缺失断网抛错供 U-303 降级');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevCache === undefined) delete process.env.OPENFILM_LIBRARY_CACHE; else process.env.OPENFILM_LIBRARY_CACHE = prevCache;
    if (prevBuiltIn === undefined) delete process.env.OPENFILM_BUILT_IN_LIBRARY; else process.env.OPENFILM_BUILT_IN_LIBRARY = prevBuiltIn;
    _resetForTest();
    rmSync(dirname(cache), { recursive: true, force: true });
    rmSync(builtIn, { recursive: true, force: true });
  }
});

test('查询前缀 / 空查询跳过信号 / 余弦复用', async () => {
  const calls = [];
  _resetForTest({ file: async (rel) => `/fake/${rel}`, load: async () => fakeEmbed(calls) });
  assert.equal(await embedQuery('   '), null, '空查询返回跳过信号');
  assert.equal(calls.length, 0, '空查询不加载模型');
  const v = await embedQuery('沉重的关门声');
  assert.equal(calls.length, 1);
  assert.equal(calls[0], 'query: 沉重的关门声', 'E5 query: 前缀');
  assert.equal(v.length, DIMS);
  assert.equal(cos([1, 0], [1, 0]), 1);
  assert.ok(Math.abs(cos([1, 0], [0, 1])) < 1e-9);
  assert.equal(cos([1, 0], [1, 0, 0]), 0, '维度不符返回 0');
});

test('passageOfLocal 格式', () => {
  const p = passageOfLocal({ name: 'doom_impact', folder: '沉重撞击', tags: ['沉重', 'impact'] });
  assert.ok(p.startsWith('passage: sound: '), p);
  assert.ok(p.includes('doom_impact') && p.includes('沉重撞击'));
  assert.ok(p.includes('沉重') && p.includes('impact'));
  assert.equal(passageOfLocal({}).startsWith('passage: sound: '), true, '空素材也带前缀');
});
