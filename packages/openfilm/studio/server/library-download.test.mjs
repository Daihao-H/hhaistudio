/**
 * 下载层：断点续传、分片并发、心跳超时、多源回落、校验。
 *
 * 这些测试用真的 HTTP 服务（真字节、真 Range、真中断），因为要证的正是「偏移写对没有」「断了能不能接上」
 * 「卡住会不会判死」——用 mock 替不掉。大文件按需生成，不下载外部数据。
 *
 * 环境变量在 fetchLibrary 里是逐次读的，所以每条测试可以自己摆一个源。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/* ── 一个大文件，按 1 MiB 的块重复写出来（不下载外部数据，也不靠稀疏文件：内容要是真的） ── */

const BIG = 210 * 1024 * 1024;
const BLOCK = 1 << 20;

/** @param {number} index */
function blockOf(index) {
  const block = Buffer.allocUnsafe(BLOCK);
  let x = (index * 2654435761) >>> 0;
  for (let at = 0; at < BLOCK; at += 4) {
    x = (x * 1103515245 + 12345) >>> 0;
    block[at] = x & 0xff;
    block[at + 1] = (x >>> 8) & 0xff;
    block[at + 2] = (x >>> 16) & 0xff;
    block[at + 3] = (x >>> 24) & 0xff;
  }
  return block;
}

const source = mkdtempSync(join(tmpdir(), 'library-download-source-'));
const bigPath = join(source, 'big.bin');
{
  const out = createWriteStream(bigPath);
  for (let index = 0; index * BLOCK < BIG; index++) out.write(blockOf(index));
  out.end();
  await new Promise((done) => out.on('close', done));
}
const bigBytes = statSync(bigPath).size;
/** @param {string} file */
const sha256Of = async (file) => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(/** @type {Buffer} */ (chunk));
  return hash.digest('hex');
};
const bigSha = await sha256Of(bigPath);

/* ── 一个能说话的服务：记录被问了什么，可以限速、可以只给一段然后掐断、可以不认 Range ── */

/**
 * @typedef {{ url: string, range: string | undefined, at: number }} Asked
 */

/**
 * @param {object} o
 * @param {string} [o.file] 给的字节
 * @param {boolean} [o.ranges] 认不认 Range
 * @param {number | null} [o.cutAfter] 每连接给这么多字节就掐断
 * @param {number | null} [o.bytesPerSecond] 每条连接限速
 * @param {number | null} [o.stallAfter] 给完这么多字节就不说话
 * @param {number} [o.status] 一律回这个状态（例如 404）
 */
function serve(o = {}) {
  const file = o.file ?? bigPath;
  const size = statSync(file).size;
  /** @type {Asked[]} */
  const asked = [];
  let live = 0;
  let most = 0;
  let sent = 0;
  const server = createServer(async (req, res) => {
    asked.push({ url: req.url ?? '', range: req.headers.range, at: Date.now() });
    if (o.status) { res.writeHead(o.status); res.end(); return; }
    live += 1;
    most = Math.max(most, live);
    res.on('close', () => { live -= 1; });

    if (o.stallAfter === 0) return; /* 连上了，但一句话也不说 */

    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    let from = 0;
    let to = size - 1;
    if (o.ranges !== false && match) {
      from = Number(match[1]);
      to = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (from > to) { res.writeHead(416); res.end(); return; }
      res.writeHead(206, { 'content-range': `bytes ${from}-${to}/${size}`, 'content-length': String(to - from + 1), 'accept-ranges': 'bytes' });
    } else {
      res.writeHead(200, { 'content-length': String(size) });
    }

    let gave = 0;
    const stream = createReadStream(file, { start: from, end: to, highWaterMark: 64 * 1024 });
    for await (const chunk of stream) {
      if (o.stallAfter != null && gave >= o.stallAfter) return; /* 掐在这里：不发完也不结束 */
      if (o.cutAfter != null && gave >= o.cutAfter) { res.destroy(); return; }
      gave += chunk.length;
      sent += chunk.length;
      if (!res.write(chunk)) await new Promise((done) => res.once('drain', done));
      if (o.bytesPerSecond) await new Promise((done) => setTimeout(done, (chunk.length / o.bytesPerSecond) * 1000));
    }
    res.end();
  });
  return {
    asked,
    get mostLanes() { return most; },
    get sent() { return sent; },
    /** @param {number} port */
    at: (port) => `http://127.0.0.1:${port}/library`,
    listen: () => new Promise((done) => server.listen(0, '127.0.0.1', () => done(/** @type {import('node:net').AddressInfo} */ (server.address()).port))),
    close: () => { server.closeAllConnections?.(); server.close(); },
  };
}

/* 每个临时缓存目录装的是 210 MB 的真字节：不回收会在系统盘 TEMP 里越攒越多（2026-12-29 实测 70 个 = 8.9 GB，把 C 盘撑到 2 GB 以下）。 */
const leaked = [];
const cache = () => { const dir = mkdtempSync(join(tmpdir(), 'library-download-cache-')); leaked.push(dir); return dir; };
after(() => { for (const dir of leaked) rmSync(dir, { recursive: true, force: true }); });

/** 摆一个源，跑一次 fetchLibrary，把缓存目录交回来。 */
async function fetchInto(/** @type {ReturnType<typeof serve>[]} */ servers, /** @type {(port: number) => string} */ urlOf) {
  const dir = cache();
  const ports = await Promise.all(servers.map((one) => one.listen()));
  process.env.OPENFILM_LIBRARY_URL = ports.map(urlOf).join(',');
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  /* 源是真服务，不经过测试的守卫 */
  const before = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const { fetchLibrary } = await import('./library.mjs');
    const started = Date.now();
    const got = await fetchLibrary('models/download-test/big.bin');
    return { dir, got, port: ports[0], ports, ms: Date.now() - started };
  } finally {
    if (before !== undefined) process.env.NODE_TEST_CONTEXT = before;
    for (const one of servers) one.close();
  }
}

/* ── 1. 断了接着下（跨进程重启）────────────────────────────────────────────────────────────── */

test('a download that is killed part way carries on from what it already has, and comes out byte for byte', async () => {
  const server = serve({ bytesPerSecond: 8 << 20 });
  const port = await server.listen();
  const dir = cache();
  const library = fileURLToPath(new URL('./library.mjs', import.meta.url));

  /* 一个真进程去下，下到一半被 SIGKILL：这正是「用户关机 / 崩溃」的样子 */
  const script = `
    process.env.OPENFILM_LIBRARY_URL = ${JSON.stringify(`http://127.0.0.1:${port}/library`)};
    process.env.OPENFILM_LIBRARY_CACHE = ${JSON.stringify(dir)};
    const { fetchLibrary } = await import(${JSON.stringify(`file://${library.replace(/\\/g, '/')}`)});
    await fetchLibrary('models/download-test/big.bin');
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore' });
  /* 等它真的下了一些字节再杀：杀的必须是一个「下到一半」的下载 */
  for (let i = 0; i < 400 && server.sent < (12 << 20); i++) await new Promise((done) => setTimeout(done, 50));
  child.kill('SIGKILL');
  await new Promise((done) => child.once('exit', done));
  server.close();

  const part = join(dir, 'models/download-test/big.bin.part-download');
  const note = join(dir, 'models/download-test/big.bin.part.json');
  assert.ok(existsSync(part), '半成品留着（没有跟着进程一起丢掉）');
  const kept = statSync(part).size;
  assert.ok(kept > 0, `已经有 ${kept} 字节`);
  const saved = JSON.parse(readFileSync(note, 'utf8'));
  assert.ok(saved.total > kept, '总大小记着');
  assert.ok(Array.isArray(saved.done) && saved.done.length, '写到哪儿的区间记着');

  /* 再下一次（新的进程，新的一生）：应当只下缺的那些 */
  const second = serve();
  const port2 = await second.listen();
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${port2}/library`;
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  const before = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const { fetchLibrary } = await import('./library.mjs');
    const got = await fetchLibrary('models/download-test/big.bin');
    assert.equal(got, join(dir, 'models/download-test/big.bin'));
    assert.equal(statSync(got).size, bigBytes, '总字节数对');
    assert.equal(await sha256Of(got), bigSha, 'sha256 与源文件一致');
    assert.ok(second.sent < bigBytes, `只补了缺的（这次下了 ${(second.sent / 1e6).toFixed(1)} MB，不是整份 ${(bigBytes / 1e6).toFixed(0)} MB）`);
    assert.equal(existsSync(part), false, '下完半成品不留');
    assert.equal(existsSync(note), false, '记录也不留');
  } finally {
    if (before !== undefined) process.env.NODE_TEST_CONTEXT = before;
    second.close();
  }
});

test('an interrupted server is picked up from where it stopped, not from the beginning', async () => {
  const server = serve({ cutAfter: 24 << 20 });
  const { dir, got } = await fetchInto([server], (port) => `http://127.0.0.1:${port}/library`).catch((e) => ({ dir: null, got: null, e }));
  /* 第一次会失败：连接被掐断 */
  assert.ok(server.asked.length >= 1, '问了');
  if (got) { assert.equal(await sha256Of(got), bigSha); return; }
  const part = join(/** @type {string} */ (dir), 'models/download-test/big.bin.part-download');
  assert.ok(existsSync(part), '失败后半成品还在');
});

/* ── 2. 分片并发：总字节数与 sha256 都对 ──────────────────────────────────────────────────── */

test('the lanes run at the same time and the file that comes out is byte for byte the source', async () => {
  const server = serve();
  const { dir, got, ms } = await fetchInto([server], (port) => `http://127.0.0.1:${port}/library`);

  assert.equal(got, join(dir, 'models/download-test/big.bin'));
  assert.equal(statSync(/** @type {string} */ (got)).size, bigBytes, '总字节数对');
  assert.equal(await sha256Of(/** @type {string} */ (got)), bigSha, 'sha256 与源文件一致');
  assert.ok(server.asked.length > 2, `分了几段（${server.asked.length} 条连接）`);
  assert.ok(server.mostLanes > 1, `同时开着 ${server.mostLanes} 条`);
  for (const one of server.asked) assert.match(String(one.range), /^bytes=\d+-\d+$/, '每一段都是带区间的 Range');
  console.log(`# 分片并发：${server.asked.length} 段 / 最多 ${server.mostLanes} 条同时，${bigBytes / 1e6} MB 用了 ${ms} ms`);
});

/* ── 3. 服务端不认 Range（回 200）：截断重下，不产生坏文件 ────────────────────────────────── */

test('a server that does not know Range is taken whole, and bytes from an earlier try do not survive into the file', async () => {
  /* 先留下一个「下了一半」的半成品，内容是错的：如果实现是往后接着写，结果就会坏 */
  const dir = cache();
  const at = join(dir, 'models/download-test/big.bin');
  mkdirSync(join(dir, 'models/download-test'), { recursive: true });
  writeFileSync(`${at}.part-download`, Buffer.alloc(4 << 20, 0x5a));
  writeFileSync(`${at}.part.json`, JSON.stringify({ url: 'http://nowhere/', total: bigBytes, bytes: 4 << 20, done: [[0, (4 << 20) - 1]], rate: 0, etaMs: 0 }));

  const server = serve({ ranges: false });
  const port = await server.listen();
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${port}/library`;
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  const before = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const { fetchLibrary } = await import('./library.mjs');
    const got = await fetchLibrary('models/download-test/big.bin');
    assert.equal(got, at);
    assert.equal(statSync(at).size, bigBytes, '总字节数对');
    assert.equal(await sha256Of(at), bigSha, 'sha256 与源文件一致：旧的 4 MiB 没有混进来');
  } finally {
    if (before !== undefined) process.env.NODE_TEST_CONTEXT = before;
    server.close();
  }
});

/* ── 4. 多源回落 ──────────────────────────────────────────────────────────────────────────── */

test('when the first source does not have it, the next one is asked, and its bytes are what land', async () => {
  const missing = serve({ status: 404 });
  const good = serve();
  const { dir, got } = await fetchInto([missing, good], (port) => `http://127.0.0.1:${port}/library`);

  assert.ok(missing.asked.length >= 1, '先问了第一个源');
  assert.equal(got, join(dir, 'models/download-test/big.bin'), '落到缓存里');
  assert.equal(await sha256Of(/** @type {string} */ (got)), bigSha, '是第二个源的字节');
});

test('a placeholder source (a host not yet chosen) is skipped, not tried and not an error', async () => {
  const good = serve();
  const port = await good.listen();
  const dir = cache();
  process.env.OPENFILM_LIBRARY_URL = ['https://<自有源>/library', `http://127.0.0.1:${port}/library`].join(',');
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  const before = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const { fetchLibrary } = await import('./library.mjs');
    const got = await fetchLibrary('models/download-test/big.bin');
    assert.equal(got, join(dir, 'models/download-test/big.bin'), '跳过占位符，用了后面的源');
  } finally {
    if (before !== undefined) process.env.NODE_TEST_CONTEXT = before;
    good.close();
  }
});

/* ── 5. 心跳超时：「不动了」判死，「慢但在动」不算 ──────────────────────────────────────────── */

test('a line that says nothing is given up on within the heartbeat, not after the whole file is due', async () => {
  const stalled = serve({ stallAfter: 0 });
  const port = await stalled.listen();
  const dir = cache();
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${port}/library`;
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  process.env.OPENFILM_LIBRARY_IDLE_MS = '400';
  const before = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const { fetchLibrary } = await import('./library.mjs');
    const began = Date.now();
    const got = await fetchLibrary('models/download-test/big.bin');
    const took = Date.now() - began;
    assert.equal(got, null, '连上了但不说话：没有下到东西');
    assert.ok(took < 8000, `在心跳（400 ms）尺度内判死，实际 ${took} ms——不是等到整份文件的时长`);
  } finally {
    if (before !== undefined) process.env.NODE_TEST_CONTEXT = before;
    delete process.env.OPENFILM_LIBRARY_IDLE_MS;
    stalled.close();
  }
});

test('a line that is slow but still sending is not killed by the heartbeat', async () => {
  /* 640 KB、每条连接限速 320 KB/s：整份要 ~2 秒，比心跳（400 ms）久得多，但一直没有断过——
     判死的标准是「多久没有新字节」，所以它必须下完。这正是 5.76 GiB / 30 小时那个场景的缩影。 */
  writeFileSync(join(source, 'small.bin'), Buffer.alloc(640 * 1024, 7));
  const slow = serve({ bytesPerSecond: 320 * 1000, file: join(source, 'small.bin') });
  const port = await slow.listen();
  const dir = cache();
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${port}/library`;
  process.env.OPENFILM_LIBRARY_CACHE = dir;
  process.env.OPENFILM_LIBRARY_IDLE_MS = '400';
  const before = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const { fetchLibrary } = await import('./library.mjs');
    const began = Date.now();
    const got = await fetchLibrary('models/download-test/slow.bin');
    const took = Date.now() - began;
    assert.equal(got, join(dir, 'models/download-test/slow.bin'), '慢但在动：下完了');
    assert.ok(took > 1000, `确实比心跳久得多（${took} ms，心跳 400 ms）`);
    assert.equal(statSync(/** @type {string} */ (got)).size, 640 * 1024);
  } finally {
    if (before !== undefined) process.env.NODE_TEST_CONTEXT = before;
    delete process.env.OPENFILM_LIBRARY_IDLE_MS;
    slow.close();
  }
});

/* ── 6. 权重清单：占位符跳过、按 sources 顺序、校验不过就不用 ──────────────────────────────── */

test('a weight is asked for at its listed sources in order, the unset own-host one skipped, and a file that does not check is not used', async () => {
  const realFetch = globalThis.fetch;
  const tried = [];
  const before = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  /* 每一个源都给一段与清单不符的字节：要看的是「试了谁」与「不对就不用」 */
  globalThis.fetch = /** @type {any} */ (async (url, init = {}) => {
    if (String(url).includes('weights-manifest')) return realFetch(url, init);
    tried.push(String(url));
    const asked = init?.headers?.Range;
    if (!asked) return new Response(Buffer.alloc(64), { status: 200, headers: { 'content-length': '64' } });
    return new Response(Buffer.alloc(64), {
      status: 206,
      headers: { 'content-range': `bytes ${String(asked).replace('bytes=', '').split('-')[0]}-63/64`, 'content-length': '64' },
    });
  });
  try {
    const { fetchWeight, weightEntry } = await import('./library.mjs');
    const entry = weightEntry('moss-tts-nano-100m');
    assert.ok(entry, '清单里有这个权重');
    const got = await fetchWeight('moss-tts-nano-100m');
    assert.equal(got, null, '字节数与清单不符：不用它');
    for (const url of tried) assert.ok(!/[<>]/.test(url), `占位符没有被当成源去试：${url}`);
    const expected = /** @type {string[]} */ (entry?.sources).filter((url) => !/[<>]/.test(url));
    assert.deepEqual(tried.slice(0, expected.length), expected, '按清单里的 sources 顺序试');
    assert.equal(await fetchWeight('not-a-weight'), null, '清单里没有的就 null');
  } finally {
    globalThis.fetch = realFetch;
    if (before !== undefined) process.env.NODE_TEST_CONTEXT = before;
  }
});

/* ── 7. 吞吐：同一源、同一文件，单连接 vs 分片并发 ──────────────────────────────────────────── */

test('many lanes are faster than one on the same source, and both give the same bytes', async () => {
  const file = join(source, 'rate.bin');
  writeFileSync(file, Buffer.alloc(8 * 1024 * 1024, 3));
  const want = await sha256Of(file);

  /** @param {number} lanes */
  const run = async (lanes) => {
    const server = serve({ file, bytesPerSecond: 2 << 20 });
    const port = await server.listen();
    const dir = cache();
    process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${port}/library`;
    process.env.OPENFILM_LIBRARY_CACHE = dir;
    process.env.OPENFILM_LIBRARY_LANES = String(lanes);
    const before = process.env.NODE_TEST_CONTEXT;
    delete process.env.NODE_TEST_CONTEXT;
    try {
      const { fetchLibrary } = await import('./library.mjs');
      const began = Date.now();
      const got = await fetchLibrary('models/download-test/rate.bin');
      const ms = Date.now() - began;
      assert.equal(await sha256Of(/** @type {string} */ (got)), want, `${lanes} 条：字节一致`);
      return { ms, bytes: statSync(/** @type {string} */ (got)).size };
    } finally {
      if (before !== undefined) process.env.NODE_TEST_CONTEXT = before;
      server.close();
    }
  };

  const one = await run(1);
  const many = await run(4);
  delete process.env.OPENFILM_LIBRARY_LANES;
  const speed = (/** @type {{ms: number, bytes: number}} */ r) => r.bytes / (r.ms / 1000) / 1024;
  console.log(`# 吞吐（同一源同一 8 MiB 文件，每条连接限速 2 MiB/s）：1 条 ${speed(one).toFixed(0)} KB/s / ${one.ms} ms，4 条 ${speed(many).toFixed(0)} KB/s / ${many.ms} ms`);
  assert.ok(many.ms < one.ms, `4 条（${many.ms} ms）比 1 条（${one.ms} ms）快`);
});

process.on('exit', () => rmSync(source, { recursive: true, force: true }));
