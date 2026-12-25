/**
 * feed-server.mjs — 把一个目录直接当「更新源」发出去的最小 HTTP 服务（零依赖）。
 *
 * 为什么需要它：`src/updates.mjs` 的源只要一个地址，里面放 `latest.yml` + 安装包就行。没有对象存储时，
 * 拿这台机器当源最省事：目录一挂，隧道一接，`%APPDATA%\HHAIStudio\update.json` 指过来就能更新。
 *
 * 用法：
 *   node apps/desktop/scripts/feed-server.mjs --dir <目录> --port 8741
 *   node apps/desktop/scripts/feed-server.mjs --dir <目录> --port 8741 --host 0.0.0.0
 *
 * 与静态服务器不同的两点，都是为更新器写的：
 *   1. `latest.yml` **按请求动态生成**：`files[].url` 用请求的 Host 拼成绝对地址。所以隧道域名每次重启变了，
 *      也不用改文件、不用重发——更新器拿到的是它自己访问的那个域名。
 *   2. 支持 `Range`（206）与 `HEAD`：910 MB 的包断了要能续，不看进度也知道大小。
 *
 * 只读：只认 GET/HEAD，只发 `--dir` 里的文件（路径穿越直接 404），不列目录、不写盘。
 */
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** `--key value` / `--flag`。 */
function parseArgs(argv) {
  const at = (name, fallback = '') => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? (argv[i + 1] ?? fallback) : fallback;
  };
  const dir = at('dir');
  if (!dir) throw new Error('用法：node scripts/feed-server.mjs --dir <目录> [--port 8741] [--host 127.0.0.1]');
  return {
    dir: resolve(dir),
    port: Number(at('port', '8741')) || 8741,
    host: at('host', '0.0.0.0'),
  };
}

/** 目录里最大的那个安装包（`*.exe`），找不到就 null。 */
export function pickInstaller(dir) {
  const files = readdirSync(dir)
    .filter((name) => /\.exe$/i.test(name))
    .map((name) => ({ name, size: statSync(join(dir, name)).size }))
    .sort((a, b) => b.size - a.size);
  return files[0]?.name ?? null;
}

/** 版本号：安装包名里的 `-v1.2.3`，没有就用 apps/desktop/package.json。 */
function versionOf(file) {
  const m = /-v(\d+\.\d+\.\d+)/.exec(file ?? '');
  if (m) return m[1];
  try {
    return JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8')).version;
  } catch { return '0.0.0'; }
}

/** 一个文件的 base64 sha512（electron-builder 的写法），缓存起来，只算一次。 */
function sha512OfFile(path, cache) {
  if (cache.has(path)) return cache.get(path);
  const hash = createHash('sha512').update(readFileSync(path)).digest('base64');
  cache.set(path, hash);
  return hash;
}

const MIME = {
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.exe': 'application/octet-stream',
  '.blockmap': 'application/octet-stream',
  '.zip': 'application/octet-stream',
};

export function createFeedServer({ dir, version, installer, sha512, log = () => {} }) {
  return createServer((req, res) => {
    const started = Date.now();
    const url = new URL(req.url ?? '/', 'http://localhost');
    let path;
    try { path = decodeURIComponent(url.pathname); }
    catch { res.writeHead(400).end('bad request'); return; }
    const host = req.headers.host ?? 'localhost';
    const proto = (req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() || 'http';
    const base = `${proto}://${host}`;
    const done = (code) => log(`${code} ${req.method} ${path} ${Date.now() - started}ms${req.headers.range ? ` range=${req.headers.range}` : ''}`);

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end('method not allowed');
      return done(405);
    }

    /* 动态 latest.yml：url 指向「访问者用的那个域名」，隧道换域名也不用改文件 */
    if (path === '/latest.yml' || path === '/latest.yaml') {
      const yml = [
        `version: ${version}`,
        'files:',
        `  - url: ${base}/${encodeURIComponent(installer)}`,
        `    sha512: ${sha512}`,
        `    size: ${statSync(join(dir, installer)).size}`,
        `path: ${installer}`,
        `sha512: ${sha512}`,
        `releaseDate: '${new Date().toISOString()}'`,
        '',
      ].join('\n');
      res.writeHead(200, { 'content-type': MIME['.yml'], 'cache-control': 'no-store', 'content-length': Buffer.byteLength(yml) });
      res.end(req.method === 'HEAD' ? undefined : yml);
      return done(200);
    }

    /* 文件：只认 dir 里的名字，路径穿越一律 404 */
    const want = path.replace(/^\//, '');
    const file = join(dir, want);
    if (!want || want.includes('/') || want.includes('\\') || dirname(file) !== dir || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return done(404);
    }

    const size = statSync(file).size;
    const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
        return done(416);
      }
      res.writeHead(206, {
        'content-type': type,
        'content-length': end - start + 1,
        'content-range': `bytes ${start}-${end}/${size}`,
        'accept-ranges': 'bytes',
      });
      if (req.method === 'HEAD') { res.end(); return done(206); }
      createReadStream(file, { start, end }).pipe(res);
      return done(206);
    }

    res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' });
    if (req.method === 'HEAD') { res.end(); return done(200); }
    createReadStream(file).pipe(res);
    return done(200);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { dir, port, host } = parseArgs(process.argv.slice(2));
  const installer = pickInstaller(dir);
  if (!installer) throw new Error(`${dir} 里没有 .exe 安装包`);
  const version = versionOf(installer);
  const cache = new Map();
  const sha512 = sha512OfFile(join(dir, installer), cache);
  const logPath = join(dir, 'feed-access.log');
  const log = (line) => {
    const stamp = new Date().toISOString();
    process.stdout.write(`${stamp} ${line}\n`);
    try { appendFileSync(logPath, `${stamp} ${line}\n`); } catch { /* 日志写不进去不影响服务 */ }
  };
  const server = createFeedServer({ dir, version, installer, sha512, log });
  server.listen(port, host, () => {
    const size = statSync(join(dir, installer)).size;
    log(`feed ${version} · ${installer} · ${size} B · http://${host}:${port}/ · dir=${dir}`);
    log(`  latest.yml → http://127.0.0.1:${port}/latest.yml`);
    log(`  安装包     → http://127.0.0.1:${port}/${encodeURIComponent(installer)}`);
  });
}
