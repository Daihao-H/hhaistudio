#!/usr/bin/env node
/**
 * 把 assets/fonts.json 里列的免费字体取到 assets/fonts/。
 *
 * 字体是二进制、又是可以随时重下的公开资产，所以按 `library/models/` 的老规矩不入库：仓库里只留
 * 清单（fonts.json，人读）、锁（fonts.lock.json，机器读：sha256 与字体自己声明的家族名）和许可证
 * 正文，二进制由本脚本在打包前取齐。release.mjs 发现缺字体会直接报错并指到这里。
 *
 * 用法：
 *   node scripts/fetch-fonts.mjs           取齐缺的，核对已有的，写锁与 manifest
 *   node scripts/fetch-fonts.mjs --check   只核对（CI / 打包前闸门），缺或不符即非零退出
 *   node scripts/fetch-fonts.mjs --pin     允许改写锁里的 sha256（上游发新版时才用）
 *   node scripts/fetch-fonts.mjs --force   不论有没有都重下
 *
 * 取到的东西：
 *   assets/fonts/*.ttf            字体本体（不进包的东西只有这里的来源）
 *   assets/fonts/licenses/*.txt   每一份上游许可正文（OFL 要求随字体一起发）
 *   assets/fonts/manifest.json    运行时清单（bundled-fonts.mjs 读它：文件、家族、样式、哈希）
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get } from 'node:https';
import { inflateRawSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '..');
const assets = join(desktop, 'assets');
const out = join(assets, 'fonts');
const catalogPath = join(assets, 'fonts.json');
const lockPath = join(assets, 'fonts.lock.json');
const manifestPath = join(out, 'manifest.json');
const licenses = join(out, 'licenses');

const argv = new Set(process.argv.slice(2));
const check = argv.has('--check');
const pin = argv.has('--pin');
const force = argv.has('--force');

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

/* ── 取一个公开文件（跟重定向；GitHub 的 release 会跳到 objects.githubusercontent.com） ── */

function fetchBuffer(url, redirects = 0) {
  return new Promise((ok, fail) => {
    const request = get(url, { headers: { 'user-agent': 'hhaistudio-fonts', accept: '*/*' } }, (response) => {
      const { statusCode = 0, headers } = response;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        response.resume();
        if (redirects >= 6) { fail(new Error(`${url}: too many redirects`)); return; }
        const next = new URL(headers.location, url).toString();
        fetchBuffer(next, redirects + 1).then(ok, fail);
        return;
      }
      if (statusCode !== 200) {
        response.resume();
        fail(new Error(`${url}: HTTP ${statusCode}`));
        return;
      }
      const chunks = [];
      let done = 0;
      const total = Number(headers['content-length'] ?? 0);
      response.on('data', (chunk) => { chunks.push(chunk); done += chunk.length; });
      response.on('end', () => ok({ buffer: Buffer.concat(chunks), total }));
      response.on('error', fail);
      if (total && done > total) fail(new Error(`${url}: more bytes than announced`));
    });
    request.on('error', fail);
    request.setTimeout(120_000, () => { request.destroy(new Error(`${url}: timed out`)); });
  });
}

/* 这条线路给大文件会偶发 ECONNRESET：同一个地址重试三次，退避 2 s、5 s */
async function fetchWithRetry(url, attempts = 3) {
  let last = null;
  for (let i = 0; i < attempts; i += 1) {
    try { return await fetchBuffer(url); } catch (error) {
      last = error;
      if (i < attempts - 1) await new Promise((done) => setTimeout(done, i === 0 ? 2000 : 5000));
    }
  }
  throw last;
}

/* ── 从 zip 里取一个成员（官方的字体包是 zip：得意黑只发包，不发单个 ttf） ── */

function zipMember(zip, wanted) {
  /* EOCD 在尾部，注释最长 65535：从后往前找 PK\x05\x06 */
  let eocd = -1;
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 65_535); at -= 1) {
    if (zip.readUInt32LE(at) === 0x06054b50) { eocd = at; break; }
  }
  if (eocd < 0) throw new Error('zip: no end-of-central-directory record');
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('zip: broken central directory');
    const method = zip.readUInt16LE(at + 10);
    const compressed = zip.readUInt32LE(at + 20);
    const plain = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (name === wanted || name.endsWith(`/${wanted}`)) {
      if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`zip: broken local header for ${name}`);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(start, start + compressed);
      if (method === 0) return Buffer.from(body);
      if (method === 8) return inflateRawSync(body);
      throw new Error(`zip: ${name} uses compression ${method}, only store and deflate are read`);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`zip: no member named ${wanted}`);
}

/* ── 读字体自己声明的名字（家族、样式、全名）：注册表项与清单都用它，不靠文件名猜 ── */

function faces(buffer) {
  const found = [];
  const walk = (base) => {
    const tag = buffer.readUInt32BE(base);
    if (tag === 0x74746366) { /* 'ttcf'：一个文件里几套字体，逐个看 */
      const count = buffer.readUInt32BE(base + 8);
      for (let i = 0; i < count; i += 1) walk(buffer.readUInt32BE(base + 12 + i * 4));
      return;
    }
    const tables = buffer.readUInt16BE(base + 4);
    let nameAt = -1;
    let fvar = false;
    for (let i = 0; i < tables; i += 1) {
      const record = base + 12 + i * 16;
      const name = buffer.toString('latin1', record, record + 4);
      const offset = buffer.readUInt32BE(record + 8);
      if (name === 'name') nameAt = base + offset;
      if (name === 'fvar') fvar = true;
    }
    if (nameAt < 0) return;
    const count2 = buffer.readUInt16BE(nameAt + 2);
    const strings = nameAt + buffer.readUInt16BE(nameAt + 4);
    const picked = {};
    for (let i = 0; i < count2; i += 1) {
      const record = nameAt + 6 + i * 12;
      const platform = buffer.readUInt16BE(record);
      const encoding = buffer.readUInt16BE(record + 2);
      const language = buffer.readUInt16BE(record + 4);
      const id = buffer.readUInt16BE(record + 6);
      const length = buffer.readUInt16BE(record + 8);
      const offset = buffer.readUInt16BE(record + 10);
      /* 只认 Windows 的 Unicode（3/1）与 Mac Roman 的英文（1/0）：其余编码不猜 */
      const unicode = platform === 3 && (encoding === 1 || encoding === 10);
      const roman = platform === 1 && encoding === 0;
      if (!unicode && !roman) continue;
      /* 优先英文（0x409），其次任意。OpenType 的 name 表是 UTF-16BE，Node 只解 UTF-16LE，先换字节序 */
      const rank = language === 0x409 ? 2 : 1;
      let value;
      if (unicode) {
        const raw = Buffer.from(buffer.subarray(strings + offset, strings + offset + length));
        if (raw.length % 2 === 0) raw.swap16();
        value = raw.toString('utf16le').replace(/[\u0000]+$/, '');
      } else {
        /* Mac Roman 与 ASCII 在字体名用到的范围内相同 */
        value = buffer.toString('latin1', strings + offset, strings + offset + length);
      }
      const key = String(id);
      if (!value.trim()) continue;
      if (!picked[key] || rank > picked[key].rank) picked[key] = { value: value.trim(), rank };
    }
    const family = picked['16']?.value ?? picked['1']?.value;
    const subfamily = picked['17']?.value ?? picked['2']?.value ?? 'Regular';
    const full = picked['4']?.value ?? (family ? `${family} ${subfamily}`.trim() : null);
    if (family && full) found.push({ family, subfamily: subfamily === 'Regular' ? 'Regular' : subfamily, full, variable: fvar });
  };
  walk(0);
  return found;
}

/* ── 主流程 ── */

function slugify(text) {
  return text.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
}

/** 许可正文存成什么名字：ofl/<家族>/OFL.txt 用家族目录名，别处用「仓库名-文件名」（lxgwwenkai-ofl）。 */
function licenseSlug(url) {
  const path = new URL(url).pathname;
  const ofl = path.match(/\/ofl\/([^/]+)\//);
  if (ofl) return ofl[1];
  const parts = path.split('/').filter(Boolean);
  const repo = parts[1] ?? parts[0] ?? 'ofl';
  const base = (parts.at(-1) ?? 'license').replace(/\.[a-z]+$/i, '');
  return slugify(`${repo}-${base}`) || 'ofl';
}

async function main() {
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : { fonts: {} };
  if (!lock.fonts) lock.fonts = {};
  mkdirSync(out, { recursive: true });
  mkdirSync(licenses, { recursive: true });

  const rows = [];
  const manifest = [];
  const problems = [];
  let bytes = 0;

  for (const entry of catalog.fonts) {
    const target = join(out, entry.file);
    const pinned = lock.fonts[entry.file]?.sha256 ?? null;
    let state = 'kept';
    let buffer = null;

    if (force || !existsSync(target) || (pinned && sha256(readFileSync(target)) !== pinned)) {
      if (check) {
        problems.push(`${entry.file}: 缺失或与锁不符（--check 不下文件，先跑一次 fetch）`);
        state = 'missing';
      } else {
        /* 一个文件取不下来不该让整张单子作废：记下来，接着取别的，最后一起报 */
        try {
          const fetched = await fetchWithRetry(entry.url);
          buffer = entry.member ? zipMember(fetched.buffer, entry.member) : fetched.buffer;
          state = 'new';
        } catch (error) {
          problems.push(`${entry.file}: ${error.message}`);
          state = 'failed';
        }
      }
    }

    if (buffer) {
      const digest = sha256(buffer);
      if (pinned && pinned !== digest && !pin) {
        problems.push(`${entry.file}: sha256 与锁不符（上游换了文件？确认后用 --pin 重锁）`);
        state = 'mismatch';
      } else {
        writeFileSync(target, buffer);
        lock.fonts[entry.file] = { ...(lock.fonts[entry.file] ?? {}), sha256: digest, url: entry.url, ...(entry.member ? { member: entry.member } : {}) };
        if (pinned && pinned !== digest) state = 're-pinned';
      }
    }

    if (existsSync(target)) {
      const body = readFileSync(target);
      const digest = sha256(body);
      if (pinned && pinned !== digest && state === 'kept') {
        problems.push(`${entry.file}: 磁盘上的文件与锁不符`);
        state = 'mismatch';
      }
      if (!lock.fonts[entry.file]) lock.fonts[entry.file] = { sha256: digest, url: entry.url };
      const read = faces(body);
      const face = read[0] ?? null;
      if (!face) problems.push(`${entry.file}: 读不出字体自己的名字表`);
      bytes += body.length;
      /* 可变字体（一个文件套住整个字重轴）在名字表里报的是默认实例的样式（"Thin"、"ExtraLight"），
         当成一条字体去登记会变成「Noto Sans SC Thin」，和它在字体菜单里是一整个家族的事实不符：
         可变字体按家族名登记，样式写 Variable。 */
      const variable = face?.variable ?? false;
      manifest.push({
        file: entry.file,
        sha256: digest,
        bytes: body.length,
        family: face?.family ?? entry.familyZh,
        familyZh: entry.familyZh,
        style: variable ? 'Variable' : (face?.subfamily ?? entry.styleZh),
        styleZh: entry.styleZh,
        full: variable ? (face?.family ?? null) : (face?.full ?? null),
        variable,
        faces: read.length,
        license: entry.license,
      });
      rows.push({ file: entry.file, family: face?.family ?? '?', mb: body.length / 1024 / 1024, state });
    }
  }

  /* 许可正文：按 URL 去重，一个来源一份 */
  const seen = new Set();
  for (const entry of catalog.fonts) {
    if (seen.has(entry.license)) continue;
    seen.add(entry.license);
    const name = licenseSlug(entry.license);
    const target = join(licenses, `${name}.txt`);
    if (existsSync(target) && !force) continue;
    if (check) { if (!existsSync(target)) problems.push(`许可正文缺失: ${target}`); continue; }
    try {
      const { buffer } = await fetchWithRetry(entry.license);
      writeFileSync(target, buffer);
    } catch (error) {
      problems.push(`许可正文取不到（${entry.license}）: ${error.message}`);
    }
  }

  if (!check) {
    lock.version = catalog.version;
    lock.updated = new Date().toISOString().slice(0, 10);
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    writeFileSync(manifestPath, `${JSON.stringify({ version: catalog.version, fonts: manifest }, null, 2)}\n`);
  }

  const width = Math.max(...rows.map((r) => r.file.length), 10);
  for (const row of rows) {
    console.log(`${row.state.padEnd(8)} ${row.file.padEnd(width)}  ${String(row.mb.toFixed(1)).padStart(6)} MB  ${row.family}`);
  }
  console.log(`\n${rows.length} 个文件，${(bytes / 1024 / 1024).toFixed(1)} MB，落在 ${out}`);
  if (problems.length) {
    console.error(`\n${problems.length} 处问题：`);
    for (const one of problems) console.error(`  - ${one}`);
    process.exitCode = 1;
  }
}

await main();
