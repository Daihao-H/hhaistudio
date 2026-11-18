#!/usr/bin/env node
/**
 * HHAIStudio · 诊断信息导出（随正式安装包附带在 tools\diagnostics\ 下）
 *
 * 业务方在出问题的机器上双击「导出诊断信息.cmd」，就会在这台机器上生成一个 zip：
 * 应用版本与安装路径、Studio home 的结构（不含内容）、最近的应用日志、端口占用快照、
 * 操作系统与显卡摘要、一份复现步骤模板。把它发给客服即可远程排障。
 *
 * 用打包 app 自身当 Node 跑（electronFuses.runAsNode + ELECTRON_RUN_AS_NODE=1），
 * 所以用户不需要另外装任何运行时。
 *
 * **不收进包的东西**（硬约束）：key / token / 账号信息、上游项目内容、视频素材、用户文档。
 * 日志里可能出现的长串（48 位的 key、Authorization 头）一律脱敏后才落盘。
 *
 * 用法：node collect-diagnostics.mjs [--out <目录>] [--no-zip]
 */
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import {
  closeSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync,
} from 'node:fs';
import { arch, homedir, hostname, platform, release, totalmem, cpus, tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/**
 * The install folder: <install>\tools\diagnostics\ -> <install>.
 * Found by walking up until a resources\app.asar shows up (that is the real
 * install root). When this runs from a developer's checkout there is no
 * app.asar above the file, so the unpacked build of the checkout is used
 * instead — the version is then read from that build.
 */
function findInstallRoot() {
  let dir = HERE;
  for (let i = 0; i < 5; i += 1) {
    if (existsSync(join(dir, 'resources', 'app.asar'))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  const unpacked = resolve(HERE, '..', '..', '.release', 'win-x64', 'out', 'win-unpacked');
  if (existsSync(join(unpacked, 'resources', 'app.asar'))) return unpacked;
  return resolve(HERE, '..', '..');
}
const INSTALL = findInstallRoot();
const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : '';
};
const NO_ZIP = argv.includes('--no-zip');

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const STAGE = join(tmpdir(), `hhai-diagnostics-${stamp}`);

/* ------------------------------------------------------------------ 脱敏 */

/** long hex/base64 runs: the Studio key is 48 hex chars; tokens look like this */
function scrub(text) {
  if (typeof text !== 'string') return '';
  return text
    /* an auth header: everything after it on that line goes */
    .replace(/("?(?:authorization|x-studio-key)"?\s*[:=]\s*)([^\r\n]*)/gi, '$1<redacted>')
    /* a bearer/basic token wherever it shows up */
    .replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 <redacted>')
    /* the other secret-bearing fields */
    .replace(/("?(?:key|token|secret|password)"?\s*[:=]\s*)("?)[^\s"',}]+/gi, '$1<redacted>')
    .replace(/\b[0-9a-f]{32,}\b/gi, '<redacted>')
    .replace(/\b[A-Za-z0-9_\-]{40,}\b/g, '<redacted>');
}

/** a value that must never leave the machine */
const SECRET_KEYS = new Set(['key', 'token', 'secret', 'password', 'authorization', 'apiKey', 'api_key']);

/** an object's fields with the secret ones replaced */
function redactObject(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_KEYS.has(k)) {
      /* the marker is plain '<redacted>': scrub() below must not mangle it */
      out[k] = '<redacted>';
    } else if (v && typeof v === 'object') {
      out[k] = redactObject(v);
    } else {
      out[k] = typeof v === 'string' ? scrub(v) : v;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ 小工具 */

const lines = [];
const say = (s = '') => { lines.push(s); console.log(s); };

function write(name, text) {
  const at = join(STAGE, name);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, scrub(text), 'utf8');
  return at;
}

function tryExec(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout: 20000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

/** the app's version: out of resources\app.asar's package.json (read-only, header only) */
function appVersion() {
  const asar = join(INSTALL, 'resources', 'app.asar');
  let fd = null;
  try {
    fd = openSync(asar, 'r');
    const head = Buffer.alloc(64 * 1024);
    readSync(fd, head, 0, head.length, 0);
    const jsonSize = head.readUInt32LE(12);
    if (!jsonSize || jsonSize > head.length - 16) return null;
    const index = JSON.parse(head.subarray(16, 16 + jsonSize).toString('utf8'));
    const entry = index.files?.['package.json'];
    if (!entry) return null;
    const data = Buffer.alloc(entry.size);
    readSync(fd, data, 0, entry.size, 16 + Number(entry.offset));
    return JSON.parse(data.toString('utf8'));
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * The checkout's own version, when this runs from the repository (there is no
 * app.asar above the file then). The installed copy reads the real, shipped
 * version out of app.asar; this is only the developer's fallback.
 */
function repoVersion() {
  let dir = HERE;
  for (let i = 0; i < 6; i += 1) {
    const pkg = join(dir, 'apps', 'desktop', 'package.json');
    if (existsSync(pkg)) {
      try { return JSON.parse(readFileSync(pkg, 'utf8')); } catch { return null; }
    }
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

/** the list of a folder: names, sizes, mtimes — never the content */
function listTree(root, maxDepth = 2, maxEntries = 400) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth || out.length >= maxEntries) return;
    let items = [];
    try { items = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= maxEntries) return;
      const full = join(dir, item.name);
      let size = '';
      let mtime = '';
      try { const s = statSync(full); size = s.isDirectory() ? '<dir>' : String(s.size); mtime = s.mtime.toISOString(); } catch { /* no access */ }
      out.push(`${full}\t${size}\t${mtime}`);
      if (item.isDirectory()) walk(full, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

/* ------------------------------------------------------------------ 采集 */

mkdirSync(STAGE, { recursive: true });
say('HHAIStudio · 诊断信息导出');
say('='.repeat(64));
say(`安装目录 : ${INSTALL}`);
say(`本机     : ${hostname()}  (${platform()} ${release()}, ${arch()})`);
say(`临时目录 : ${STAGE}`);
say('');

/* 1. the app itself */
say('[1/6] 应用与安装布局');
const pkg = appVersion();
const repoPkg = pkg ? null : repoVersion();
const exe = join(INSTALL, 'HHAIStudio.exe');
const exeInfo = existsSync(exe) ? statSync(exe) : null;
const layout = listTree(join(INSTALL, 'tools'), 2);
write('01-应用与安装布局.txt', [
  `HHAIStudio 诊断信息`,
  `导出时间     : ${new Date().toISOString()}`,
  `安装目录     : ${INSTALL}`,
  `可执行文件   : ${exe}${exeInfo ? `  (${exeInfo.size} B, ${exeInfo.mtime.toISOString()})` : '  [不在安装目录（开发构建？）]'}`,
  `版本(随包)   : ${pkg ? `${pkg.name} ${pkg.version}` : (repoPkg ? `${repoPkg.version}  [仓库源码版本；正式安装包里读的是 app.asar 里的版本]` : '[读不到 app.asar 的 package.json]')}`,
  `Node/Electron: ${process.versions.node} / ${process.versions.electron ?? '(以 Node 模式运行，无 Electron 版本号)'}`,
  '',
  '── 安装目录 tools\\ 的内容 ──',
  ...layout,
  '',
  '── 安装目录顶层 ──',
  ...listTree(INSTALL, 0),
].join('\n'));
say(`      版本: ${pkg ? pkg.version : (repoPkg ? repoPkg.version : '[未知]')}`);

/* 2. the studio home: structure only */
say('[2/6] Studio home 的结构（只记名字与大小，不收内容）');
const home = process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');
write('02-Studio-home-结构.txt', [
  `Studio home : ${home}`,
  '',
  '── 顶层 ──',
  ...listTree(home, 1),
  '',
  '── 说明 ──',
  '这里只有名字、大小、修改时间；项目内容、素材、文档一律没有收进包。',
].join('\n'));

/* 3. run.json, with the key redacted */
say('[3/6] 运行锁（key 已脱敏）');
const runAt = join(home, 'run.json');
let runInfo = '没有 run.json（应用此刻没有在运行）';
if (existsSync(runAt)) {
  try {
    const j = JSON.parse(readFileSync(runAt, 'utf8'));
    const red = redactObject(j);
    const keyLen = typeof j?.key === 'string' ? j.key.length : 0;
    runInfo = [
      '（字段：pid / origin / filmOrigin / key —— key 一律脱敏）',
      ...Object.entries(red).map(([k, v]) => `  ${k} = ${typeof v === 'object' ? JSON.stringify(v) : v}`),
      ...(keyLen ? [`  （原长度 ${keyLen} 字符）`] : []),
    ].join('\n');
  } catch (e) {
    runInfo = `run.json 读不出来：${e.message}`;
  }
}
write('03-运行锁-run.json-脱敏.txt', runInfo);

/* 4. the logs (scrubbed) */
say('[4/6] 最近的应用日志');
const logDir = join(home, 'logs');
let logCount = 0;
if (existsSync(logDir)) {
  mkdirSync(join(STAGE, 'logs'), { recursive: true });
  for (const name of readdirSync(logDir)) {
    if (!/\.(log|txt)$/i.test(name)) continue;
    const from = join(logDir, name);
    try {
      const size = statSync(from).size;
      if (size > 2 * 1024 * 1024) continue;
      /* the log is read and scrubbed, never copied as it is: a key or an
         Authorization header in there must not leave the machine */
      writeFileSync(join(STAGE, 'logs', name), scrub(readFileSync(from, 'utf8')), 'utf8');
      logCount++;
    } catch {
      /* one unreadable log must not stop the export */
    }
  }
}
if (!logCount) write('logs/说明.txt', `没有找到日志（${logDir} 里没有 .log/.txt）。`);
say(`      收进包 ${logCount} 个日志文件（已脱敏）`);

/* 5. the ports */
say('[5/6] 端口占用快照');
const net = tryExec('netstat', ['-ano']);
const wanted = [4747, 4748, 4749, 4757, 4777];
const portLines = net.split(/\r?\n/).filter((l) => wanted.some((p) => new RegExp(`[:.]${p}\\s`).test(l)));
write('05-端口占用.txt', [
  `采样时间 : ${new Date().toISOString()}`,
  '关注端口 : 4747（上游）/ 4748（正式版）/ 4749 / 4757（dev）/ 4777（preview）',
  '',
  ...(portLines.length ? portLines : ['（这些端口都没有监听）']),
].join('\n'));
say(`      ${portLines.length} 行相关端口记录`);

/* 6. the system and the repro template */
say('[6/6] 操作系统、显卡与复现步骤模板');
const gpu = tryExec('powershell', ['-NoProfile', '-Command',
  "Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,AdapterRAM | Format-List | Out-String -Width 200"]);
const os = tryExec('powershell', ['-NoProfile', '-Command',
  "Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,OSArchitecture,TotalVisibleMemorySize,FreePhysicalMemory | Format-List | Out-String -Width 200"]);
write('06-系统与显卡.txt', [
  '── 操作系统 ──',
  os.trim() || `（读不到：${os === '' ? 'powershell 无输出或不可用' : ''}）`,
  '',
  '── 显卡 ──',
  gpu.trim() || '（读不到）',
  '',
  '── Node 视角 ──',
  `平台 ${platform()} ${release()}  架构 ${arch()}`,
  `CPU 核数 ${cpus().length}   内存 ${(totalmem() / 1024 / 1024 / 1024).toFixed(1)} GB`,
  `主机名 ${hostname()}`,
].join('\n'));

write('07-复现步骤-请填写.md', [
  '# 复现步骤（请填写，填完再把 zip 发出去）',
  '',
  '1. 你在做什么？（比如：导出 MP4 时卡住 / 打开项目后白屏 / 点了某个按钮没反应）',
  '2. 怎么触发的？按顺序写：',
  '   - ',
  '   - ',
  '3. 期望的结果是什么？',
  '4. 实际看到了什么？（有报错就把窗口里的字抄下来，或截图放进 zip）',
  '5. 这个问题是一直有，还是最近才出现？什么时候开始的？',
  '6. 这台机器上装过上游 OpenFilm 吗？（装了也没关系，两边数据是分开的）',
  '7. 还可以接受的表现是什么？（比如：只要能导出 MP4 就行）',
  '',
  '---',
  '',
  '（说明：这个 zip 里不含 key、不含账号信息、不含你的项目内容、不含视频素材、不含个人文档。）',
].join('\n'));

write('README-这个zip里有什么.txt', [
  'HHAIStudio 诊断信息包',
  `生成时间：${new Date().toISOString()}`,
  '',
  '里面有什么：',
  '  01-应用与安装布局.txt   应用版本、安装目录、tools\\ 的结构',
  '  02-Studio-home-结构.txt  Studio home 的目录结构（只有名字与大小）',
  '  03-运行锁-run.json-脱敏.txt  运行锁的非敏感字段（key 已脱敏）',
  '  04-logs/                最近的应用日志（已脱敏）',
  '  05-端口占用.txt         4747/4748/4749/4757/4777 的监听快照',
  '  06-系统与显卡.txt       操作系统与显卡摘要',
  '  07-复现步骤-请填写.md    请你填完再发出去',
  '',
  '里面没有什么（不会发出去）：',
  '  · key / token / 账号信息（一律脱敏）',
  '  · 你的项目内容、视频素材、文档',
  '  · 上游 OpenFilm 的任何数据',
].join('\n'));

/* ------------------------------------------------------------------ 打包 */

function crc32(buf) {
  let c;
  const table = crc32.table ?? (crc32.table = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })());
  let crc = -1;
  for (let i = 0; i < buf.length; i += 1) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

/** a zip file with deflated entries (no dependency: node's own zlib) */
function writeZip(outFile, root) {
  const files = [];
  const walk = (dir) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, item.name);
      if (item.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(root);
  const local = [];
  const central = [];
  let offset = 0;
  for (const full of files) {
    const name = full.slice(root.length + 1).split('\\').join('/');
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = readFileSync(full);
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const data = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);   // the name is UTF-8
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);       // time
    lh.writeUInt16LE(0x21, 12);    // date: 1980-01-01
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    local.push(lh, nameBuf, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  writeFileSync(outFile, Buffer.concat([...local, centralBuf, eocd]));
  return files.length;
}

let zipAt = '(未打包)';
if (!NO_ZIP) {
  const desktop = tryExec('powershell', ['-NoProfile', '-Command', '[Environment]::GetFolderPath("Desktop")']).trim();
  const outDir = argOf('--out') || (desktop && existsSync(desktop) ? desktop : tmpdir());
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `HHAIStudio-诊断信息-${stamp}.zip`);
  const n = writeZip(file, STAGE);
  zipAt = file;
  say('');
  say(`打包完成：${n} 个文件 -> ${file}`);
  say(`大小：${(statSync(file).size / 1024).toFixed(1)} KB`);
} else {
  /* 散装文件：给了 --out 就拷到那儿去。不给就留在临时目录里（路径下面会打印出来）。 */
  const outDir = argOf('--out');
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    for (const item of readdirSync(STAGE, { withFileTypes: true })) {
      const from = join(STAGE, item.name);
      const to = join(outDir, item.name);
      if (item.isDirectory()) cpSync(from, to, { recursive: true });
      else copyFileSync(from, to);
    }
    zipAt = outDir;
    say('');
    say(`散装文件已放到：${outDir}`);
  }
}

say('');
say('='.repeat(64));
if (NO_ZIP) {
  say('导出完成。请打开「07-复现步骤-请填写.md」填一下，');
  say('连同这个文件夹一起发给客服。');
} else {
  say('导出完成。请打开 zip 里的「07-复现步骤-请填写.md」填一下，');
  say('连同 zip 一起发给客服。');
}
say('（这个包里没有 key、没有账号信息、没有你的项目和素材。）');
say('');
say(NO_ZIP ? `文件位置：${zipAt}` : `zip：${zipAt}`);
say(`（采集用的临时目录在 ${STAGE}，不需要了可以删。）`);
process.exit(0);
