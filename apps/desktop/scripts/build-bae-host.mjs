/**
 * Build bae-host (native/bae-host/baeHost.cs → runtime/bae-host/baeHost.exe).
 *
 * 它是「把 BAE 的窗口挂进我们那一页」的那一小段 Win32：Electron 没有 SetParent，node 也没有 ffi，
 * 所以它是个常驻的小程序（stdin 一行一条命令）。用 Windows 自带的 .NET Framework 4 的 csc 编，
 * 不引任何第三方库、不占包体（十 KB 级）。
 *
 * 用法：node scripts/build-bae-host.mjs [--out=<目录>]
 * 打包（scripts/release.mjs）把 runtime/bae-host 作为 resources/bae-host 随包；src/bae.mjs 认它。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(desktop, 'native', 'bae-host', 'baeHost.cs');
const outArg = process.argv.find((a) => a.startsWith('--out='))?.slice('--out='.length) ?? '';
const outDir = outArg ? resolve(outArg) : join(desktop, 'runtime', 'bae-host');

/** Windows 自带的 C# 编译器（.NET Framework 4.x，Win10/11 一定有；64 位优先）。 */
function compiler() {
  const roots = [process.env.WINDIR ? join(process.env.WINDIR, 'Microsoft.NET', 'Framework64') : '', process.env.WINDIR ? join(process.env.WINDIR, 'Microsoft.NET', 'Framework') : ''];
  for (const root of roots) {
    if (!root || !existsSync(root)) continue;
    for (const version of ['v4.0.30319', 'v3.5']) {
      const exe = join(root, version, 'csc.exe');
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}

if (!existsSync(source)) throw new Error(`bae-host source is missing: ${source}`);
const csc = compiler();
if (!csc) throw new Error('csc.exe not found: bae-host needs the .NET Framework 4 compiler that ships with Windows');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'baeHost.exe');
execFileSync(csc, ['/nologo', '/optimize+', '/target:exe', '/platform:anycpu', `/out:${out}`, source], { stdio: 'inherit' });
if (!existsSync(out)) throw new Error(`bae-host was not written: ${out}`);
console.log(`bae-host: ${out} (${(statSync(out).size / 1024).toFixed(1)} KiB)`);
