/**
 * 下载层的状态、预算与残片清理（studio/server/library.mjs）：P1-4 那几件事——
 * 预算按体积算（139 MB 不再被 30 秒砍断）、大文件不限时可取消可续传、残片按规矩清、状态分四态。
 *
 * 用真的 HTTP 服务与一个 5 MiB 的文件（不下载外部数据，也不下 139 MB）：要证的正是「断了能不能接上」
 * 「清得对不对」「状态说得准不准」「能不能叫停」。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { cancelLibraryFetch, downloadBudget, fetchLibrary, libraryFileState } from './library.mjs';

/** 一个 5 MiB 的文件：够走完分片与续传，又不慢。 */
const SIZE = 5 * 1024 * 1024;
const REL = 'models/download-state/small.bin';
const source = mkdtempSync(join(tmpdir(), 'dl-state-source-'));
const sourceFile = join(source, 'small.bin');
{
  const bytes = Buffer.allocUnsafe(SIZE);
  let x = 0x12345678;
  for (let at = 0; at < SIZE; at++) { x = (x * 1103515245 + 12345) >>> 0; bytes[at] = x & 0xff; }
  writeFileSync(sourceFile, bytes);
}
const whole = readFileSync(sourceFile);
const sha = createHash('sha256').update(whole).digest('hex');
const CHECK = { bytes: SIZE, sha256: sha };

/** 开着的服务：测试结束一律关掉，否则进程走不了。 */
const open = [];

/**
 * 一个能说话的服务：认 Range；第 `cutFrom` 条连接起（默认第 2 条）给这么多字节就掐断——模拟「网断了」。
 * @param {{ cutAfter?: number | null, cutFrom?: number, slow?: boolean, status?: number }} [o]
 */
function serve(o = {}) {
  /** @type {(string | undefined)[]} */
  const asked = [];
  let sent = 0;
  let connections = 0;
  const server = createServer(async (req, res) => {
    asked.push(req.headers.range);
    if (o.status) { res.writeHead(o.status); res.end(); return; }
    const mine = connections++;
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const from = match ? Number(match[1]) : 0;
    const to = match && match[2] ? Math.min(Number(match[2]), SIZE - 1) : SIZE - 1;
    if (match) res.writeHead(206, { 'content-range': `bytes ${from}-${to}/${SIZE}`, 'content-length': String(to - from + 1) });
    else res.writeHead(200, { 'content-length': String(SIZE) });
    let gave = 0;
    for (let at = from; at <= to; at += 64 * 1024) {
      const chunk = whole.subarray(at, Math.min(at + 64 * 1024, to + 1));
      if (o.cutAfter != null && one.cut && mine >= (o.cutFrom ?? 1) && gave + chunk.length > o.cutAfter) {
        const keep = o.cutAfter - gave;
        if (keep > 0) { res.write(chunk.subarray(0, keep)); sent += keep; }
        res.destroy();
        return;
      }
      res.write(chunk);
      sent += chunk.length;
      gave += chunk.length;
      if (o.slow) await new Promise((done) => setTimeout(done, 20));
    }
    res.end();
  });
  const one = {
    asked,
    /** 掐断可以随时关掉：同一个源，第一次断、第二次通——这才是「续传」的样子 */
    cut: true,
    get sent() { return sent; },
    listen: () => new Promise((done) => server.listen(0, '127.0.0.1', () => done(/** @type {import('node:net').AddressInfo} */ (server.address()).port))),
    close: () => { server.closeAllConnections?.(); server.close(); },
  };
  open.push(one);
  return one;
}

after(() => { for (const one of open) one.close(); });

/** 一个空的缓存目录。 */
const cache = () => mkdtempSync(join(tmpdir(), 'dl-state-cache-'));

/** 缓存目录里剩下的半成品有几个（一个文件只应有一个半成品）。 */
function partsIn(dir) {
  /** @type {string[]} */
  const found = [];
  const walk = (/** @type {string} */ at) => {
    for (const name of readdirSync(at, { withFileTypes: true })) {
      const next = join(at, name.name);
      if (name.isDirectory()) walk(next);
      else if (name.name.endsWith('.part-download')) found.push(next);
    }
  };
  try { walk(dir); } catch { /* 目录还没有 */ }
  return found;
}

const sha256Of = (/** @type {string} */ file) => createHash('sha256').update(readFileSync(file)).digest('hex');

test('预算按体积算：小文件仍有基础预算，大文件不限时（只靠心跳、可取消、可续传）', () => {
  const small = downloadBudget(5 * 1024 * 1024);
  assert.equal(small.unlimited, false, '5 MiB：不是大文件');
  assert.equal(small.ms, 30000, '基础预算 30 秒（旧行为）');

  const big = downloadBudget(139 * 1024 * 1024);
  assert.equal(big.unlimited, true, '139 MB：不设总时长上限');
  assert.equal(big.ms, null);
  assert.ok(big.expectedMs >= 139 * 1000, `按 1 MiB/s 至少要 139 秒（实际 ${Math.round(big.expectedMs / 1000)} 秒）`);

  /* 体积再大，预算也不会缩回 30 秒：那是 P1-4 的病根 */
  const huge = downloadBudget(5 * 1024 * 1024 * 1024);
  assert.equal(huge.unlimited, true);
  assert.ok(huge.expectedMs > 139 * 1000, '5 GiB 的预期时间比 139 MB 更长');
});

test('断了能接上：磁盘上只有一个半成品，最后改名并过了 sha', async () => {
  const dir = cache();
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  /* 第一条连接（探针）正常，之后的连接都给一半就断——这就是「网断了」的样子 */
  const cut = serve({ cutAfter: 512 * 1024, cutFrom: 1 });
  const port = await cut.listen();
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${port}/library`;

  const first = await fetchLibrary(REL, { check: CHECK });
  assert.equal(first, null, '第一次：连接被掐断，没有下成');
  const part = join(dir, 'models', 'download-state', 'small.bin.part-download');
  assert.ok(existsSync(part), '半成品留着（下次接着下）');
  assert.equal(partsIn(dir).length, 1, '磁盘上只有一个 .part-download');
  const failed = libraryFileState(REL);
  assert.equal(failed.state, 'failed', '失败要说清：不是"在下"，也不是"就绪"');
  assert.ok(failed.error, '失败有原因');
  assert.equal(failed.bytes, statSync(part).size, '已下了多少');
  assert.equal(failed.total, SIZE, '一共要多少');

  /* 同一个源，这次通了：应当只补缺的那些字节 */
  const sentBefore = cut.sent;
  cut.cut = false;
  const got = await fetchLibrary(REL, { check: CHECK });
  assert.equal(got, join(dir, 'models', 'download-state', 'small.bin'), '落到最终位置');
  assert.equal(statSync(/** @type {string} */ (got)).size, SIZE, '总字节数对');
  assert.equal(sha256Of(/** @type {string} */ (got)), sha, 'sha256 与源一致');
  assert.equal(partsIn(dir).length, 0, '下完不留半成品');
  assert.ok(cut.sent - sentBefore < SIZE, `只补了缺的（这次 ${cut.sent - sentBefore} 字节，不是整份 ${SIZE}）`);
  assert.equal(libraryFileState(REL).state, 'ready');
});

test('残片按规矩清：过期的、源不对的、记录读不出的都清；下完的文件不动', async () => {
  const dir = cache();
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  const server = serve();
  const port = await server.listen();
  const host = `http://127.0.0.1:${port}/library`;
  process.env.OPENFILM_LIBRARY_URL = host;
  const at = join(dir, 'models', 'download-state', 'small.bin');
  mkdirSync(join(dir, 'models', 'download-state'), { recursive: true });
  const note = (/** @type {string} */ url) => JSON.stringify({ url, total: SIZE, bytes: 1024, done: [[0, 1023]], rate: 0, etaMs: 0 });

  /* 1. 过期：太久的半成品没人续了，清掉重下 */
  writeFileSync(`${at}.part-download`, Buffer.alloc(1024, 1));
  writeFileSync(`${at}.part.json`, note(`${host}/models/download-state/small.bin`));
  const old = new Date(Date.now() - 48 * 3600_000);
  utimesSync(`${at}.part-download`, old, old);
  process.env.OPENFILM_LIBRARY_STALE_MS = '1000';
  const afterStale = await fetchLibrary(REL, { check: CHECK });
  assert.equal(afterStale, at, '下成了');
  assert.ok(server.sent >= SIZE, '过期的半成品被清掉，重新下了整份');
  delete process.env.OPENFILM_LIBRARY_STALE_MS;

  /* 2. 换源但同一个文件（另一个域名/端口的镜像）：不是换文件，可以接着下 */
  rmSync(at, { force: true });
  writeFileSync(`${at}.part-download`, Buffer.alloc(1024, 2));
  writeFileSync(`${at}.part.json`, note('http://elsewhere:9999/library/models/download-state/small.bin'));
  const before = server.sent;
  await fetchLibrary(REL, { check: CHECK });
  assert.ok(server.sent - before < SIZE, `镜像源不算换文件，接着下了（这次 ${server.sent - before} 字节）`);

  /* 3. 换文件（路径不同）：字节是别的文件的，清掉 */
  rmSync(at, { force: true });
  writeFileSync(`${at}.part-download`, Buffer.alloc(1024, 2));
  writeFileSync(`${at}.part.json`, note('http://elsewhere/library/models/download-state/other.bin'));
  const before2 = server.sent;
  await fetchLibrary(REL, { check: CHECK });
  assert.ok(server.sent - before2 >= SIZE, '换了文件的半成品被清掉，重新下了整份');

  /* 4. 记录读不出：来路不明，清掉 */
  rmSync(at, { force: true });
  writeFileSync(`${at}.part-download`, Buffer.alloc(1024, 3));
  const before3 = server.sent;
  await fetchLibrary(REL, { check: CHECK });
  assert.ok(server.sent - before3 >= SIZE, '没有记录的半成品被清掉，重新下了整份');

  /* 5. 下完的文件不动：它不是半成品 */
  const kept = statSync(at).mtimeMs;
  const asked = server.asked.length;
  await fetchLibrary(REL, { check: CHECK });
  assert.equal(server.asked.length, asked, '已有的文件不再问源');
  assert.equal(statSync(at).mtimeMs, kept, '下完的文件没有被清');
});

test('人可以叫停：停了之后半成品留着，状态是失败（可重试）', async () => {
  const dir = cache();
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  const slow = serve({ slow: true });
  const port = await slow.listen();
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${port}/library`;

  const job = fetchLibrary(REL, { check: CHECK });
  /* 等它真的开始写字节再叫停：否则连半成品都还没有 */
  for (let i = 0; i < 200 && libraryFileState(REL).bytes === 0; i++) await new Promise((done) => setTimeout(done, 20));
  assert.equal(libraryFileState(REL).state, 'downloading', '在下');
  assert.ok(libraryFileState(REL).bytes > 0, '已经在写了');
  assert.equal(cancelLibraryFetch(REL), true, '叫停了');
  const got = await job;
  assert.equal(got, null, '没有下成');
  assert.equal(partsIn(dir).length, 1, '半成品留着：下次接着下');
  const stopped = libraryFileState(REL);
  assert.equal(stopped.state, 'failed', '停下来说清是失败（可重试），不是还在下');
  assert.ok(stopped.bytes > 0, '下了多少也说了');
});

test('什么都没下过时，状态是「不在」，不是「失败」', () => {
  const dir = cache();
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  const state = libraryFileState('models/download-state/never-seen.bin');
  assert.equal(state.state, 'absent');
  assert.equal(state.bytes, 0);
  assert.equal(state.total, null);
  assert.equal(state.error, null);
});

test('sha 不过的，下完了也不用它：半成品被扔掉，不留「看起来装好了」的文件', async () => {
  const dir = cache();
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  const server = serve();
  const port = await server.listen();
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${port}/library`;

  const got = await fetchLibrary(REL, { check: { bytes: SIZE, sha256: 'f'.repeat(64) } });
  assert.equal(got, null, '字节对不上 sha：不用它');
  assert.equal(existsSync(join(dir, 'models', 'download-state', 'small.bin')), false, '没有留下看起来装好了的文件');
  assert.equal(partsIn(dir).length, 0, '半成品也被扔掉了');
});
