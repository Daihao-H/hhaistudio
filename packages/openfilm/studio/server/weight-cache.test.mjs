// @ts-check
/**
 * 热权重缓存层（weight-cache.mjs）的测试：补缺失、重复跳过、预算拦住、半截文件不算数、挂给 ComfyUI 的段只列有内容的类别。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync, utimesSync, statfsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_BUDGET_GB, auditCache, cacheBudgetBytes, cacheDir, cacheSections, cacheStatus, findSource, hashFile, readManifest, sweepPartials, warmCache, yamlSection } from './weight-cache.mjs';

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

/** 默认落点：本 profile 的 home 放得下就用 home，否则退到装得下的本地盘，绝不落网络盘或别的 profile。 */
function assertDefaultCacheDir(home) {
  const got = cacheDir({});
  const need = DEFAULT_BUDGET_GB * 1024 ** 3 + 3 * 1024 ** 3;
  let room = 0;
  try { const s = statfsSync(home); room = s.bavail * s.bsize; } catch { /* 不存在 */ }
  const expected = room >= need
    ? join(home, 'weight-cache')
    : join(`${[...'CDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => {
      try { const s = statfsSync(`${l}:\\`); return s.bavail * s.bsize >= need; } catch { return false; }
    }) ?? 'C'}:\\`, 'HHAiStudio', 'weight-cache');
  assert.equal(got, expected);
}

test('默认落点是系统盘的 ~/.hhai-studio/weight-cache，预算 14 GB', () => {
  assertDefaultCacheDir(process.env.OPENFILM_HOME || join(homedir(),'.hhai-studio'));
  /* 明确指定的目录「里面已经有缓存」就直接用它：空目录时 cacheDir 会回退到本机已搬好的那份（这台机 E:\HHAiStudio\weight-cache
     里真有文件时，写死 D:\elsewhere 的旧断言会读到 E 盘那份），所以用一个放了文件的临时目录来测「指定即用」 */
  const named = mkdtempSync(join(tmpdir(), 'hhai-named-cache-'));
  try {
    /* cacheHasFiles 认的是「类别子目录里有文件」（vae/… 这种布局），不是根目录下的散文件 */
    mkdirSync(join(named, 'vae'));
    writeFileSync(join(named, 'vae', 'probe.bin'), 'x');
    assert.equal(cacheDir({ weightCacheDir: named }), named);
  } finally { rmSync(named, { recursive: true, force: true }); }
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
    const file=join(b.cache,'vae','a.safetensors');
    utimesSync(file,1000000,1000000);
    const before=statSync(file).mtimeMs;
    const again = await warmCache({ sources: [b.store], entries, dir: b.cache, budgetBytes: 1024 ** 3 });
    assert.equal(statSync(file).mtimeMs,before);
    assert.deepEqual(again.copied, []);
    assert.deepEqual(again.kept, ['vae/a.safetensors', 'loras/b.safetensors']);
  } finally { b.done(); }
});

test('isolated profile, read-only planning and unavailable disk capacity',async t=>{
  const b=bench(),old=process.env.OPENFILM_HOME;
  try {
    process.env.OPENFILM_HOME=b.base;
    assertDefaultCacheDir(b.base);
    put(b.store,'vae','a','audio');
    const opts={sources:[b.store],dir:b.cache,budgetBytes:1024,entries:/** @type {[string,string][]} */([['vae','a']])};
    assert.deepEqual((await warmCache({...opts,dryRun:true})).copied,['vae/a']);
    await assert.rejects(fs.stat(b.cache),{code:'ENOENT'});
    t.mock.method(fs,'statfs',async()=>{throw Error('unavailable')});
    assert.match((await warmCache(opts)).skipped[0].why,/空间/);
    await assert.rejects(fs.stat(join(b.cache,'vae','a')),{code:'ENOENT'});
  } finally {
    if (old===undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME=old;
    b.done();
  }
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

test('缓存那一节必须写 is_default，否则只会排在 ComfyUI 自带 extra_model_paths 之后', () => {
  const preferred = yamlSection(0, { at: 'D:\\cache', cats: ['vae', 'loras'], preferred: true }).join('\n');
  assert.match(preferred, /is_default: true/);
  assert.match(preferred, /base_path: D:\/cache/);
  const plain = yamlSection(1, { at: 'F:/store', cats: ['vae'] }).join('\n');
  assert.doesNotMatch(plain, /is_default/);
  assert.match(plain, /^hhai_1:/);
});

test('同名但大小不符的旧副本要换掉：缓存排在最前，半截文件不能冒充权重', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaaaaaa');
    put(b.cache, 'vae', 'a.safetensors', 'aa');
    const got = await warmCache({ sources: [b.store], entries: /** @type {[string, string][]} */ ([['vae', 'a.safetensors']]), dir: b.cache, budgetBytes: 1024 ** 3 });
    assert.deepEqual(got.copied, ['vae/a.safetensors']);
    assert.equal(readFileSync(join(b.cache, 'vae', 'a.safetensors'), 'utf8'), 'aaaaaaaa');
    const status = await cacheStatus(b.cache);
    assert.equal(status.bytes, 8);
  } finally { b.done(); }
});

test('总仓离线时缓存里的那一份照常算数（不删、不重搬）', async () => {
  const b = bench();
  try {
    put(b.cache, 'vae', 'a.safetensors', 'aa');
    const got = await warmCache({ sources: [join(b.store, 'gone')], entries: /** @type {[string, string][]} */ ([['vae', 'a.safetensors']]), dir: b.cache, budgetBytes: 1024 ** 3 });
    assert.deepEqual(got.kept, ['vae/a.safetensors']);
    assert.equal(got.skipped.length, 0);
  } finally { b.done(); }
});

test('缓存目录建不了时整层跳过，不抛也不留半截（路径被文件占了）', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    const taken = join(b.base, 'taken');
    writeFileSync(taken, 'x');
    const got = await warmCache({ sources: [b.store], entries: /** @type {[string, string][]} */ ([['vae', 'a.safetensors']]), dir: taken, budgetBytes: 1024 ** 3 });
    assert.equal(got.copied.length, 0);
    assert.match(got.skipped[0]?.why ?? '', /缓存目录建不了/);
    assert.equal(readFileSync(taken, 'utf8'), 'x');
  } finally { b.done(); }
});

test('每个文件真搬之前先等调用方放行（beforeCopy），进度按 copy→done 走', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    put(b.store, 'loras', 'b.safetensors', 'bb');
    const entries = /** @type {[string, string][]} */ ([['vae', 'a.safetensors'], ['loras', 'b.safetensors']]);
    /** @type {string[]} */
    const gates = [];
    /** @type {string[]} */
    const seen = [];
    const got = await warmCache({ sources: [b.store], entries, dir: b.cache, budgetBytes: 1024 ** 3,
      beforeCopy: async (one) => { gates.push(`${one.file}:${one.bytes}`); },
      onProgress: (one) => { seen.push(`${one.phase}:${one.file}`); },
    });
    assert.deepEqual(gates, ['vae/a.safetensors:4', 'loras/b.safetensors:2']);
    assert.deepEqual(seen, ['copy:vae/a.safetensors', 'done:vae/a.safetensors', 'copy:loras/b.safetensors', 'done:loras/b.safetensors']);
    assert.deepEqual(got.copied, ['vae/a.safetensors', 'loras/b.safetensors']);
  } finally { b.done(); }
});

test('已有的副本不过 beforeCopy（没必要为一个不搬的文件让盘）', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    put(b.cache, 'vae', 'a.safetensors', 'aaaa');
    let asked = 0;
    const got = await warmCache({ sources: [b.store], entries: /** @type {[string, string][]} */ ([['vae', 'a.safetensors']]),
      dir: b.cache, budgetBytes: 1024 ** 3, beforeCopy: async () => { asked += 1; } });
    assert.equal(asked, 0);
    assert.deepEqual(got.kept, ['vae/a.safetensors']);
  } finally { b.done(); }
});

test('beforeCopy 拒绝（引擎一直在出图）就中止这次搬运：不留半截，错误交给调用方', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    put(b.store, 'loras', 'b.safetensors', 'bb');
    const entries = /** @type {[string, string][]} */ ([['vae', 'a.safetensors'], ['loras', 'b.safetensors']]);
    await assert.rejects(
      warmCache({ sources: [b.store], entries, dir: b.cache, budgetBytes: 1024 ** 3,
        beforeCopy: async () => { throw new Error('busy'); } }),
      /busy/,
    );
    assert.deepEqual(readdirSyncSafe(b.cache), []);
  } finally { b.done(); }
});

/* ── 内容级校验（B-4）────────────────────────────────────────────────────────────────────── */

test('auditCache 第一次给每个文件记下 SHA-256，清单落在缓存根；第二次（清单还新）不重算', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    put(b.cache, 'vae', 'a.safetensors', 'aaaa');
    const first = await auditCache(b.cache, { sources: [b.store] });
    assert.equal(first.files, 1);
    assert.equal(first.hashed, 1);
    assert.deepEqual(first.bad, []);
    const said = await readManifest(b.cache);
    const entry = said.entries['vae/a.safetensors'];
    assert.equal(entry.bytes, 4);
    assert.equal(entry.sha256, await hashFile(join(b.cache, 'vae', 'a.safetensors')));
    assert.ok(entry.from.endsWith('a.safetensors'), '来源要记下来');

    const again = await auditCache(b.cache, { sources: [b.store] });
    assert.equal(again.hashed, 0, '清单新鲜且尺寸没变就不该重算');
    assert.deepEqual(again.bad, []);
  } finally { b.done(); }
});

test('同尺寸但内容被换掉的文件：清单能指出哪一条对不上（尺寸相等看不出，哈希看得出）', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    put(b.cache, 'vae', 'a.safetensors', 'aaaa');
    await auditCache(b.cache, { sources: [b.store] });
    /* 同尺寸、不同内容：模拟手工替换或损坏。清单还在保鲜期内是"信任清单"的，所以要 maxAgeMs: 0 强制重算 */
    writeFileSync(join(b.cache, 'vae', 'a.safetensors'), 'bbbb');
    const got = await auditCache(b.cache, { sources: [b.store], maxAgeMs: 0 });
    assert.equal(got.bad.length, 1);
    assert.match(got.bad[0].rel, /vae\/a\.safetensors/);
    assert.match(got.bad[0].why, /内容与清单不符/);
  } finally { b.done(); }
});

test('清单里有、盘上没了：算一条坏账并从清单里清掉（缓存被手工删过）', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    put(b.cache, 'vae', 'a.safetensors', 'aaaa');
    await auditCache(b.cache, { sources: [b.store] });
    rmSync(join(b.cache, 'vae', 'a.safetensors'), { force: true });
    const got = await auditCache(b.cache, { sources: [b.store] });
    assert.equal(got.files, 0);
    assert.ok(got.bad.some((one) => /清单里有，缓存里没有/.test(one.why)));
    const said = await readManifest(b.cache);
    assert.deepEqual(Object.keys(said.entries), []);
  } finally { b.done(); }
});

test('被判「内容不对」的副本，下一轮 warm 会被换掉（哪怕尺寸一模一样）', async () => {
  const b = bench();
  try {
    put(b.store, 'vae', 'a.safetensors', 'aaaa');
    put(b.cache, 'vae', 'a.safetensors', 'aaaa');
    const entries = /** @type {[string, string][]} */ ([['vae', 'a.safetensors']]);
    await auditCache(b.cache, { sources: [b.store] });
    writeFileSync(join(b.cache, 'vae', 'a.safetensors'), 'bbbb');
    const flagged = await auditCache(b.cache, { sources: [b.store], maxAgeMs: 0 });
    assert.equal(flagged.bad.length, 1);
    const said = await readManifest(b.cache);
    assert.equal(Object.keys(said.condemned).length, 1);
    const round = await warmCache({ sources: [b.store], entries, dir: b.cache, budgetBytes: 1024 ** 3 });
    assert.deepEqual(round.copied, ['vae/a.safetensors']);
    assert.equal(readFileSync(join(b.cache, 'vae', 'a.safetensors'), 'utf8'), 'aaaa');
    /* 修好之后再核一遍：坏账清空、罚单撤销 */
    const after = await auditCache(b.cache, { sources: [b.store], maxAgeMs: 0 });
    assert.deepEqual(after.bad, []);
    assert.deepEqual(Object.keys((await readManifest(b.cache)).condemned), []);
  } finally { b.done(); }
});

/** @param {string} at */
function readdirSyncSafe(at) {
  try { return readdirSync(at); } catch { return []; }
}
