// @ts-check
/**
 * 打包 ComfyUI 运行时的独立安装包。主程序不再把 4 GB 的 ComfyUI 文件夹随包分发：这个安装包内嵌
 * `runtime.7z` 与自带的 7za.exe，安装时解压到 `%USERPROFILE%\.hhai-studio\runtime\comfyui`，
 * 主程序（mossFolder()）会直接找到它，用户只需再放入三个 MOSS-Image 权重文件。
 *
 * 用法：
 *   node scripts/pack-comfyui-installer.mjs --archive .release/comfyui-runtime.7z
 *        [--sevenzip <7za.exe>] [--version 0.6.9] [--out dist-comfyui] [--makensis <makensis.exe>]
 *
 * 需要 makensis：优先 --makensis，其次环境变量 MAKENSIS，再次 electron-builder 的缓存，最后 PATH。
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256File } from '../src/runtime/hash.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '..');
const installerDir = resolve(desktop, '..', 'comfyui-installer');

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
const version = String(said.version ?? JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).version);
const outDir = resolve(desktop, String(said.out ?? 'dist-comfyui'));
const archive = resolve(desktop, String(said.archive ?? '.release/comfyui-runtime.7z'));

/** 7za.exe：--sevenzip → electron-builder 产物里的 7zip-bin → 仓库 node_modules 里的 7zip-bin。 */
function find7za() {
  if (said.sevenzip && existsSync(String(said.sevenzip))) return String(said.sevenzip);
  const candidates = [
    join(desktop, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'),
    resolve(desktop, '..', '..', 'node_modules', '.pnpm', '7zip-bin@5.1.1', 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'),
  ];
  return candidates.find((one) => existsSync(one)) ?? '';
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

if (!existsSync(archive)) {
  console.error(`usage: --archive <runtime.7z>（找不到 ${archive}）`);
  process.exit(2);
}
const sevenzip = find7za();
if (!sevenzip) {
  console.error('usage: --sevenzip <7za.exe>（找不到 7za.exe）');
  process.exit(2);
}

/* 暂存只放解压器；1.7 GB 的归档由 NSIS 的 File 直接引用，不复制第二份。 */
const stage = join(installerDir, 'stage');
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
copyFileSync(sevenzip, join(stage, '7za.exe'));

mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `HHAIStudio-ComfyUI-${version}-setup.exe`);
const makensis = findMakensis();
console.log(`makensis: ${makensis}`);
console.log(`archive : ${archive} (${(statSync(archive).size / 1024 / 1024).toFixed(1)} MiB)`);
execFileSync(makensis, [
  '/INPUTCHARSET', 'UTF8',
  `/DARCHIVE=${archive}`,
  `/DSEVENZIP=${join(stage, '7za.exe')}`, `/DVERSION=${version}`, `/DOUTFILE=${outFile}`,
  join(installerDir, 'installer.nsi'),
], { stdio: 'inherit' });

rmSync(stage, { recursive: true, force: true });
const size = statSync(outFile).size;
/* NSIS 3 的安装程序一旦超过 2 GB 就会直接退出（连 Section 都不执行），这里提前拦住 */
if (size >= 2 * 1024 ** 3) {
  console.error(`\n${basename(outFile)} 已超过 2 GB（${(size / 1024 ** 3).toFixed(2)} GiB），NSIS 无法运行，请换更小的归档。`);
  process.exit(3);
}
console.log(`\n${basename(outFile)}  ${(size / 1024 / 1024).toFixed(1)} MiB  sha256 ${await sha256File(outFile)}`);
