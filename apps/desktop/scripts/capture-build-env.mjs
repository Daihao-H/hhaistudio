/**
 * What the build was made with: a snapshot of the build machine and the build's own inputs, written next to the
 * released package in .release\artifacts, so that a package can be traced back to the environment that made it
 * months later (a rebuild is not bit-for-bit repeatable: the timestamps inside the installer differ).
 *
 *   node scripts\capture-build-env.mjs --artifact=HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3
 *
 * It reads only; it builds nothing and touches no released file.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(desktop, '..', '..');
const artifacts = join(desktop, '.release', 'artifacts');

const artifact = (process.argv.find((a) => a.startsWith('--artifact='))?.slice('--artifact='.length) ?? '').trim()
  || 'HHAIStudio-Setup-x64-0.3.2-r1icon-g2-EF99E4A3';
const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

/** A command's first line of output, or a note that it could not run. */
function tryRun(cmd, args, cwd) {
  try {
    return String(execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).split('\n')[0].trim();
  } catch (error) {
    return `(could not run ${cmd}: ${error.message.split('\n')[0]})`;
  }
}

/** A file's sha256 and size. */
function fileFacts(file) {
  if (!existsSync(file)) return { exists: false, sha256: '(no such file)', bytes: 0 };
  const bytes = readFileSync(file);
  return { exists: true, sha256: createHash('sha256').update(bytes).digest('hex').toUpperCase(), bytes: bytes.length };
}

const lock = fileFacts(join(root, 'pnpm-lock.yaml'));
const electronPkg = join(root, 'node_modules', '.pnpm', 'node_modules', 'electron', 'package.json');
const electronVersion = existsSync(electronPkg) ? JSON.parse(readFileSync(electronPkg, 'utf8')).version : '(not found)';
const builderPkg = join(root, 'node_modules', '.pnpm', 'node_modules', 'electron-builder', 'package.json');
const builderVersion = existsSync(builderPkg) ? JSON.parse(readFileSync(builderPkg, 'utf8')).version : '(not found)';
const systemNode = join('C:\\Program Files', 'nodejs', 'node.exe');
const pinnedNode = join(root, 'tools', 'node', 'node.exe');
/* the system's own npm and pnpm: their CLI scripts, run by the pinned Node (the shim in .release\shim does the same) */
const npmCli = join('C:\\Program Files', 'nodejs', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const pnpmCli = join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
const npmVersion = existsSync(npmCli) ? tryRun(process.execPath, [npmCli, '-v'], root) : '(npm not found)';
const pnpmVersion = existsSync(pnpmCli) ? tryRun(process.execPath, [pnpmCli, '--version'], root) : '(pnpm not found)';

const envVars = [
  ['ELECTRON_MIRROR', 'the Electron build to download'],
  ['ELECTRON_CUSTOM_DIR', 'the Electron version folder in that mirror'],
  ['ELECTRON_BUILDER_BINARIES_MIRROR', 'electron-builder\'s own tools (nsis, winCodeSign, 7za)'],
  ['OPENFILM_DOWNLOAD_MIRROR', 'the ffmpeg build to download'],
  ['OPENFILM_FFMPEG_CACHE_DIR', 'where the pinned ffmpeg file is kept between builds (no download when it is there)'],
  ['OPENFILM_PLAYWRIGHT_CACHE', 'the headless browser\'s cache folder, copied into the package'],
  ['NODE_OPTIONS', 'the shim that makes npm/pnpm run under the pinned Node'],
  ['CSC_IDENTITY_AUTO_DISCOVERY', 'electron-builder: no certificate is looked for when it is false'],
];

const lines = [];
lines.push(`# 构建环境快照 —— ${artifact}`);
lines.push('');
lines.push('> 这份快照记录的是**产出这个包的那台机器和那组输入**，不是一次新的构建。');
lines.push('> 用途：日后有人拿着这个包问「它是用什么做出来的」，答案在这份文件里。');
lines.push('> 重建不保证逐字节相同（安装器里的时间戳每次都不同），指纹变了要重新采集。');
lines.push('');
lines.push('## 产物');
lines.push('');
lines.push(`- 名称            : ${artifact}`);
lines.push(`- 产物路径        : ${join(desktop, '.release', 'win-x64', 'out', 'HHAIStudio-Setup-x64.exe')}`);
lines.push(`- 不可变副本      : ${join(artifacts, `${artifact}.exe`)}`);
lines.push(`- 指纹旁注        : ${join(artifacts, `${artifact}.sha256.txt`)}`);
lines.push(`- 快照生成时间    : ${new Date().toLocaleString('zh-CN')} (${stamp})`);
lines.push('');
lines.push('## 工具版本');
lines.push('');
lines.push(`| 项 | 值 |`);
lines.push(`| --- | --- |`);
lines.push(`| 构建用 Node | ${existsSync(pinnedNode) ? `${process.version} (${pinnedNode})` : '(pinned node not found)'} |`);
lines.push(`| 系统 Node | ${existsSync(systemNode) ? tryRun(systemNode, ['-v'], root) : '(not installed)'} |`);
lines.push(`| npm（系统真 npm.exe） | ${npmVersion} |`);
lines.push(`| pnpm | ${pnpmVersion} |`);
lines.push(`| electron | ${electronVersion} |`);
lines.push(`| electron-builder | ${builderVersion} |`);
lines.push(`| pnpm-lock.yaml | sha256 ${lock.sha256} (${lock.bytes} 字节) |`);
lines.push('');
lines.push('> 构建机必须用 `tools\\node\\node.exe`（22.23.5）：Node 25 的 `fs.cpSync` 在 Windows 上遇到非 ASCII 路径会崩。');
lines.push('> `npm` / `pnpm` 要用系统真 npm.exe（经 `.release\\shim` 的 node 副本转发，`.release\\shim\\shim.cjs` 预加载）。');
lines.push('');
lines.push('## 构建时用到的环境变量');
lines.push('');
lines.push('| 变量 | 本次的值 | 作用 |');
lines.push('| --- | --- | --- |');
for (const [name, what] of envVars) {
  const value = process.env[name];
  lines.push(`| ${name} | ${value ? value : '(未设置)'} | ${what} |`);
}
lines.push('');
lines.push('## 已知坑（写下来免得下次再踩）');
lines.push('');
lines.push('1. **Electron 镜像必须用** `https://registry.npmmirror.com/-/binary/electron/`。');
lines.push('   配成 `/mirrors/electron/` 再加 `ELECTRON_CUSTOM_DIR=v44.9.3`，会去请求不存在的 `v44.9.3/` 路径。');
lines.push('2. **本机 github.com 不可达**，所以 OpenFilm 的下载走 `OPENFILM_DOWNLOAD_MIRROR=https://ghfast.top`。');
lines.push('3. **构建会先清空自己的目录**（`.release\\win-x64`，`out\\` 也在里面）：一次失败的构建会把上一次的安装包一起弄没。');
lines.push('   所以：重建前先确认 `artifacts\\` 里的不可变副本还在；要做试验性重建，用 `--work-dir=<别的目录>`。');
lines.push('4. **构建成功后要自己采集指纹**（大小 + SHA256 + 时间戳），并把 `artifacts\\` 里的副本和旁注一起更新；');
lines.push('   旧指纹作废，旁注里要留作废清单。');
lines.push('5. 正式包的版本号不要在这个阶段单独改：`release.mjs` 会断言安装后的包与 lockfile 一致，改版本号要跟着改依赖。');
lines.push('6. **上一份产物被占用时，构建第一步清空目录会 EBUSY 直接失败**（2026-11-18 实测）：另一个构建、杀软扫描或');
lines.push('   打开中的资源管理器都可能抓着那个 .exe。`build-windows-release.ps1` 会先做一次改名探测并给出提示。');
lines.push('7. **一键入口**：`scripts\\build-windows-release.ps1` 固化了上面这些变量，并负责「构建前留档旧指纹、构建后采集指纹三件套、');
lines.push('   跑签名核对」。`-Plan` 只打印计划不构建；`-Trial` 走独立目录，不碰正式包。');
lines.push('8. **ffmpeg 不再每次重下**：`OPENFILM_FFMPEG_CACHE_DIR` 指向的目录里存着钉住的那份文件（201 MB），');
lines.push('   校验 sha256 一致就直接用，不联网。');
lines.push('');
lines.push('## 复核命令');
lines.push('');
lines.push('```bat');
lines.push(':: 推荐：一键入口（固化镜像/缓存/签名，构建后自动采集指纹三件套并核对签名）');
lines.push('powershell -NoProfile -ExecutionPolicy Bypass -File apps\\desktop\\scripts\\build-windows-release.ps1 -Plan');
lines.push('');
lines.push(':: 本机复现这次构建（不带 --sign，即未签名的正式包；本版无自动更新，--feed 已移除）');
lines.push('set PATH=D:\\HHAiStudio\\apps\\desktop\\.release\\shim;%PATH%');
lines.push('set NODE_OPTIONS=--require D:\\HHAiStudio\\apps\\desktop\\.release\\shim\\shim.cjs');
lines.push('set ELECTRON_MIRROR=https://registry.npmmirror.com/-/binary/electron/');
lines.push('set ELECTRON_CUSTOM_DIR=v44.9.3');
lines.push('set ELECTRON_BUILDER_BINARIES_MIRROR=https://registry.npmmirror.com/-/binary/electron-builder-binaries/');
lines.push('set OPENFILM_DOWNLOAD_MIRROR=https://ghfast.top');
lines.push('set OPENFILM_FFMPEG_CACHE_DIR=D:\\HHAiStudio\\apps\\desktop\\.release\\cache');
lines.push('set OPENFILM_PLAYWRIGHT_CACHE=%LOCALAPPDATA%\\ms-playwright');
lines.push('D:\\HHAiStudio\\tools\\node\\node.exe scripts\\release.mjs --platform=win --arch=x64');
lines.push('```');
lines.push('');
lines.push('## 其它开关');
lines.push('');
lines.push('| 开关 | 作用 |');
lines.push('| --- | --- |');
lines.push('| `--work-dir=<绝对路径>` | 必须是尚未存在的绝对路径；不传时在 `.release\\builds\\build-XXXXXX` 原子创建唯一新目录。不会清空或复用任何已有/历史目录 |');
lines.push('| `--locales=en-US,zh-CN,ja,ko,es` | 只留这几个 Electron 自带语言包（55 个共 48.3 MiB，留 5 个省 45.0 MiB；应用自身的词包不受影响）。**不加就是全留** |');
lines.push('');

const file = join(artifacts, `${artifact}.build-env-${stamp}.md`);
writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
console.log(file);
console.log(`${statSync(file).size} bytes`);
