// @ts-check
/**
 * 打包 CUDA 运行时的独立安装包（0.6.0）。主程序不再下载 CUDA：这个安装包把引擎、ggml 后端和 CUDA 的 DLL
 * 装到 `%LOCALAPPDATA%\HHAIStudio\cuda\<arch>`，并写下 `cuda.json`。新机器 = 主程序安装包 + 本安装包 + 大模型文件。
 *
 * 用法：
 *   node scripts/pack-cuda-installer.mjs --source "F:\HHAiAudio\deps\audio.cpp\cuda12.4" [--gpu-arch 8.6]
 *        [--version 0.6.0] [--out dist-cuda] [--makensis <makensis.exe>]
 *
 * `--gpu-arch` 只用来决定目录名（8.6 → sm86）；安装包本身不再按架构下载。
 * 需要 makensis：优先环境变量 MAKENSIS，其次 electron-builder 的缓存，最后 PATH 里的 makensis。
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archDirOf } from '../src/runtime/cuda.mjs';
import { sha256File } from '../src/runtime/hash.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '..');
const installerDir = resolve(desktop, '..', 'cuda-installer');

/** `--name value` 与 `--name=value` 都认。 */
function args(argv) {
  /** @type {Record<string, string>} */
  const said = {};
  for (let i = 0; i < argv.length; i++) {
    const one = argv[i];
    if (!one.startsWith('--')) continue;
    const eq = one.indexOf('=');
    if (eq > 0) { said[one.slice(2, eq)] = one.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { said[one.slice(2)] = next; i++; } else { said[one.slice(2)] = 'true'; }
  }
  return said;
}

const said = args(process.argv.slice(2));
const source = resolve(String(said.source ?? ''));
const gpuArch = String(said['gpu-arch'] ?? '8.6');
const arch = String(said['arch-dir'] ?? archDirOf(gpuArch));
const outDir = resolve(desktop, String(said.out ?? 'dist-cuda'));
const version = String(said.version ?? JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).version);

if (!said.source || !existsSync(join(source, 'audiocpp_cli.exe')) || !existsSync(join(source, 'audiocpp_server.exe')) || !existsSync(join(source, 'ggml-cuda.dll'))) {
  console.error('usage: --source <engine folder with audiocpp_cli.exe, audiocpp_server.exe and ggml-cuda.dll> [--gpu-arch 8.6] [--version 0.6.0] [--out dist-cuda]');
  process.exit(2);
}

/** makensis：环境变量 → electron-builder 的缓存（版本取目录里最新的）→ PATH。 */
function findMakensis() {
  if (said.makensis && existsSync(String(said.makensis))) return String(said.makensis);
  if (process.env.MAKENSIS && existsSync(process.env.MAKENSIS)) return process.env.MAKENSIS;
  const cache = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'electron-builder', 'Cache', 'nsis');
  if (existsSync(cache)) {
    for (const versionDir of readdirSync(cache).filter((one) => one.startsWith('nsis-')).sort().reverse()) {
      for (const candidate of [join(cache, versionDir, 'makensis.exe'), join(cache, versionDir, 'Bin', 'makensis.exe')]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return 'makensis';
}

/* 暂存：引擎目录 + cuda.json（主程序的标记）。用暂存而不是源目录，避免往构建机源目录里写文件。 */
const stage = join(installerDir, 'stage');
rmSync(stage, { recursive: true, force: true });
cpSync(source, stage, { recursive: true });
const files = readdirSync(stage, { withFileTypes: true }).filter((one) => one.isFile()).map((one) => one.name).sort();
writeFileSync(join(stage, 'cuda.json'), `${JSON.stringify({
  arch, version, engine: 'audiocpp_cli.exe', files,
}, null, 2)}\n`);

mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `HHAIStudio-CUDA-${arch}-${version}-setup.exe`);
const makensis = findMakensis();
console.log(`makensis: ${makensis}`);
execFileSync(makensis, [
  `/DSOURCE=${stage}`, `/DARCH=${arch}`, `/DVERSION=${version}`, `/DOUTFILE=${outFile}`,
  join(installerDir, 'installer.nsi'),
], { stdio: 'inherit' });

rmSync(stage, { recursive: true, force: true });
const size = statSync(outFile).size;
console.log(`\n${basename(outFile)}  ${(size / 1024 / 1024).toFixed(1)} MiB  sha256 ${await sha256File(outFile)}`);
