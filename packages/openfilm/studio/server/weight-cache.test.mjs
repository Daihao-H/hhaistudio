// @ts-check
/**
 * 热权重缓存层（weight-cache.mjs）的测试：补缺失、重复跳过、预算拦住、半截文件不算数、挂给 ComfyUI 的段只列有内容的类别。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_BUDGET_GB, cacheBudgetBytes, cacheDir, cacheSections, cacheStatus, findSource, sweepPartials, warmCache } from './weight-cache.mjs';

/** 一个临时的「总仓」与「缓存」两地，测试完删掉。 */
function bench() {
  const base = mkdtempSync(join(tmpdir(), 'hhai-cache-'));
  const store = join(base, 'store');
  const cache = join(base, 'cache');
  mkdirSync(store, { recursive: true });
  return { base, store, cache, done: () => rmSync(base, { recursive: true, force: true }) };
}

/** 在 store 里摆一个「权重」文件。 @param {string} store @param {string} cat @param {string} file @param {string} body */
function put(store, cat, file, body) {
  mkdirSync(join(store, cat), { recursive: true });
  writeFileSync(join(store, cat, file), body);
}

test('默认落点是系统盘的 ~/.hhai-studio/weight-cache，预算 14 GB', () => {
  assert.equal(cacheDir({}), join(homedir(), '.hhai-studio', 'weight-cache'));
  assert.equal(cacheDir({ weightCacheDir: 'D:\\elsewhere' }), 'D:\\elsewhere');
  assert.equal(cacheBudgetBytes({}), DEFAULT_BUDGET_GB * 1024 ** 3);
  assert.equal(cacheBudgetBytes({ weightCacheGB: 0 }), 0);
  assert.equal(cacheBudgetBytes({ weightCacheGB: 4.5 }), Math.round(4.5 * 1024 ** 3));
});

test('缺的补上、已有的跳过（不会每次重复搬十几 GB）', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    put(b.store, 'loras', 'b.safetensors', 'bb');
    const entries = /** @type {[string, string][]} */ ([['vae', 'a.safetensors'], ['loras', 'b.safetensors']]);
    const first = await warmCache({ sources: [b.store], entries, dir: b.cache, budgetBytes: 1024 ** 3 });
    assert.deepEqual(first.copied, ['vae/a.safetensors', 'loras/b.safetensors']);
    assert.equal(readFileSync(join(b.cache, 'vae', 'a.safetensors'), 'utf8'), 'aaaa');
    const again = await warmCache({ sources: [b.store], entries, dir: b.cache, budgetBytes: 1024 ** 3 });
    assert.deepEqual(again.copied, []);
    assert.deepEqual(again.kept, ['vae/a.safetensors', 'loras/b.safetensors']);
  } finally { b.done(); }
});

test('总仓里没有这个文件：跳过并写明原因，不炸', async () => {
  const b = bench();
  try {
    const got = await warmCache({ sources: [b.store], entries: /** @type {[string, string][]} */ ([['vae', 'none.safetensors']]), dir: b.cache, budgetBytes: 1024 ** 3 });
    assert.equal(got.copied.length, 0);
    assert.match(got.skipped[0]?.why ?? '', /总仓里没有/);
  } finally { b.done(); }
});

test('预算放不下就跳过，绝不硬塞（系统盘只剩 31 GB）', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'big.safetensors', 'x'.repeat(64));
    const got = await warmCache({ sources: [b.store], entries: /** @type {[string, string][]} */ ([['vae', 'big.safetensors']]), dir: b.cache, budgetBytes: 10 });
    assert.equal(got.copied.length, 0);
    assert.match(got.skipped[0]?.why ?? '', /超出预算/);
    assert.equal((await cacheStatus(b.cache)).files.length, 0);
  } finally { b.done(); }
});

test('写到一半的 .partial 不算缓存里的文件，下次开机会被清掉', async () => {
  const b = bench();
  try {
    mkdirSync(join(b.cache, 'vae'), { recursive: true });
    writeFileSync(join(b.cache, 'vae', 'half.safetensors.partial'), 'half');
    writeFileSync(join(b.cache, 'vae', 'done.safetensors'), 'done');
    const seen = await cacheStatus(b.cache);
    assert.deepEqual(seen.files.map((one) => one.path), ['vae/done.safetensors']);
    await sweepPartials(b.cache);
    assert.deepEqual((await cacheStatus(b.cache)).files.map((one) => one.path), ['vae/done.safetensors']);
  } finally { b.done(); }
});

test('挂给 ComfyUI 的段：只列真有文件的类别，缓存还是空的时候一段都不挂', async () => {
  const b = bench();
  try {
    assert.deepEqual(cacheSections(b.cache), []);
    assert.deepEqual(cacheSections(''), []);
    put(b.cache, 'vae', 'a.safetensors', 'aa');
    mkdirSync(join(b.cache, 'loras'), { recursive: true });
    assert.deepEqual(cacheSections(b.cache), [{ at: b.cache, cats: ['vae'] }]);
  } finally { b.done(); }
});

test('先在哪个根里找到就用哪个（与引擎的根顺序一致）', () => {
  const b = bench();
  try {
    const first = join(b.store, 'one');
    const second = join(b.store, 'two');
    put(second, 'vae', 'a.safetensors', 'aa');
    assert.equal(findSource([first, second], 'vae', 'a.safetensors'), join(second, 'vae', 'a.safetensors'));
    assert.equal(findSource([first], 'vae', 'a.safetensors'), '');
  } finally { b.done(); }
});
