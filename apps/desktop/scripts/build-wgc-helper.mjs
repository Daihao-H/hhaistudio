#!/usr/bin/env node
/**
 * build-wgc-helper.mjs — 把随包的 Windows 采集 helper 编出来（OpenScreen 的 wgc-capture，MIT）。
 *
 * 产物两个可执行文件，落进 `apps/desktop/runtime/wgc-capture/`，打包时由 release.mjs 的 extraResources
 * 带进安装包（`resources/wgc-capture/`）：
 *   · wgc-capture.exe   —— 屏幕/窗口录制（Windows Graphics Capture + Media Foundation H.264），本仓库打了区域裁剪补丁
 *   · cursor-sampler.exe —— 光标位置/形状/左键点击采样，录制时由主进程另起一个进程读它的 NDJSON
 *
 * 为什么要有这个脚本：上游只发安装包、不发预编译 helper；源码里的 CMake 工程需要 MSVC + Windows SDK。
 * 本脚本负责找到 vcvars64.bat、配置 CMake（Ninja），再把两个 exe 拷到 runtime 目录，并打印体积与哈希，
 * 让对方能核对"这个二进制确实是从这份源码编出来的"。
 *
 * 用法：
 *   node apps/desktop/scripts/build-wgc-helper.mjs            # 配置 + 编译 + 拷贝
 *   node apps/desktop/scripts/build-wgc-helper.mjs --check    # 只检查产物在不在、是不是比源码新
 *   node apps/desktop/scripts/build-wgc-helper.mjs --clean    # 先删构建目录再编
 *
 * 环境变量：
 *   HHAI_WGC_BUILD_DIR  —— 构建目录（默认 %TEMP%\hhai-wgc-build）
 *   HHAI_VCVARS         —— 直接指定 vcvars64.bat（多版本 VS 并存时用）
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, copyFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const SRC = path.join(APP, 'native', 'wgc-capture');
const OUT = path.join(APP, 'runtime', 'wgc-capture');
const BUILD = process.env.HHAI_WGC_BUILD_DIR || path.join(os.tmpdir(), 'hhai-wgc-build');
const PRODUCTS = ['wgc-capture.exe', 'cursor-sampler.exe'];

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');

/** Windows 上 vcvars64.bat 的几个常见位置，按 Visual Studio 版本从新到旧。 */
function findVcvars() {
  if (process.env.HHAI_VCVARS && existsSync(process.env.HHAI_VCVARS)) return process.env.HHAI_VCVARS;
  const roots = [
    'C:\\Program Files\\Microsoft Visual Studio',
    'C:\\Program Files (x86)\\Microsoft Visual Studio',
  ];
  const found = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const version of readdirSync(root)) {
      const editions = path.join(root, version);
      if (!existsSync(editions)) continue;
      let editions_ = [];
      try { editions_ = readdirSync(editions); } catch { continue; }
      for (const edition of editions_) {
        const candidate = path.join(editions, edition, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
        if (existsSync(candidate)) found.push(candidate);
      }
    }
  }
  return found.sort().reverse()[0] ?? null;
}

function hasNinja() {
  const probe = spawnSync('ninja', ['--version'], { encoding: 'utf8', shell: false });
  return probe.status === 0;
}

function newestSourceMtime() {
  let newest = 0;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const info = statSync(full);
      if (info.isDirectory()) walk(full);
      else newest = Math.max(newest, info.mtimeMs);
    }
  };
  walk(SRC);
  return newest;
}

function report() {
  for (const name of PRODUCTS) {
    const file = path.join(OUT, name);
    if (!existsSync(file)) {
      console.log(`missing  ${name}`);
      continue;
    }
    const bytes = readFileSync(file);
    console.log(
      `${name}  ${(bytes.length / 1024).toFixed(0)} KB  sha256=${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`,
    );
  }
}

if (checkOnly) {
  const built = PRODUCTS.every((name) => existsSync(path.join(OUT, name)));
  if (!built) {
    console.log('wgc-capture: 产物不全（先跑一次不带 --check 的构建）');
    report();
    process.exit(1);
  }
  const oldest = Math.min(...PRODUCTS.map((name) => statSync(path.join(OUT, name)).mtimeMs));
  if (oldest < newestSourceMtime()) {
    console.log('wgc-capture: 产物比源码旧（源码改过，需要重编）');
    report();
    process.exit(1);
  }
  console.log('wgc-capture: 产物齐全且不旧于源码');
  report();
  process.exit(0);
}

if (process.platform !== 'win32') {
  console.error('wgc-capture: 只能在 Windows 上构建（Windows Graphics Capture + Media Foundation）');
  process.exit(1);
}

const vcvars = findVcvars();
if (!vcvars) {
  console.error('wgc-capture: 找不到 vcvars64.bat —— 装 Visual Studio 的「使用 C++ 的桌面开发」或设 HHAI_VCVARS');
  process.exit(1);
}

if (args.has('--clean') && existsSync(BUILD)) rmSync(BUILD, { recursive: true, force: true });
mkdirSync(BUILD, { recursive: true });

const generator = hasNinja() ? ['-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release'] : [];
const configure = `cmake -S "${SRC}" -B "${BUILD}" ${generator.join(' ')}`.trim();
const build = `cmake --build "${BUILD}" --config Release --parallel`;
/* 走一个临时 .cmd：vcvars64.bat 的路径带空格，Node 给 cmd /c 转义引号时会用反斜杠，而 cmd 只认双引号，
   两层引号无论怎么写都会被打散。落成批处理文件就没有这层转义。 */
const scriptFile = path.join(BUILD, 'build-wgc.cmd');
writeFileSync(scriptFile, [
  '@echo off',
  `call "${vcvars}" >nul`,
  `${configure}`,
  'if errorlevel 1 exit /b 1',
  `${build}`,
  'exit /b %errorlevel%',
  '',
].join('\r\n'), 'utf8');

console.log(`wgc-capture: vcvars=${vcvars}`);
console.log(`wgc-capture: build=${BUILD}${generator.length ? ' (Ninja)' : ' (default generator)'}`);
const started = Date.now();
const run = spawnSync('cmd.exe', ['/c', scriptFile], { stdio: 'inherit', windowsHide: true });
if (run.status !== 0) {
  console.error(`wgc-capture: 编译失败（exit ${run.status ?? run.error?.message ?? '?'}）`);
  process.exit(1);
}

/* Ninja 单配置产物在构建目录根上；Visual Studio 多配置产物在 Release/ 下，两种都认。 */
const candidates = [BUILD, path.join(BUILD, 'Release')];
mkdirSync(OUT, { recursive: true });
const copied = [];
for (const name of PRODUCTS) {
  const from = candidates.map((dir) => path.join(dir, name)).find((file) => existsSync(file));
  if (!from) {
    console.error(`wgc-capture: 编完了但找不到 ${name}`);
    process.exit(1);
  }
  copyFileSync(from, path.join(OUT, name));
  copied.push(name);
}
console.log(`wgc-capture: ${copied.join(' + ')} → runtime/wgc-capture（${((Date.now() - started) / 1000).toFixed(0)} s）`);
/* 许可正文跟着二进制走：安装包里 resources/wgc-capture/LICENSE 就是它，THIRD_PARTY_NOTICES.md 指过来 */
copyFileSync(path.join(SRC, 'LICENSE'), path.join(OUT, 'LICENSE'));
report();


