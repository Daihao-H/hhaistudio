// @ts-check
/**
 * 装机包里只留本平台的原生库（2026-12-03，1.0.10 打包线）。
 *
 * 根因：几个 npm 包把「所有平台」的二进制装在同一个包里——
 *   - onnxruntime-node：bin/napi-v6/<平台>/<CPU>/（win32/darwin/linux × x64/arm64，约 307 MB）
 *   - 7zip-bin：win/ mac/ linux/（约 9 MB）
 *   - @earendil-works/pi-tui：native/<平台>/prebuilds/<平台>-<CPU>/
 * npm 不按目标平台筛选，electron-builder 也只是照抄 stage，于是 macOS/Linux 的原生库被原样塞进
 * Windows 安装包（实测 29 个文件、170,861,197 B ≈ 162.9 MB），装到任何一台机器上都跑不起来。
 *
 * 做法：在 stage（electron-builder 真正打包的目录）里按「包自己的加载规则」定点剔除：
 *   - onnxruntime-node/lib/binding.js 加载 `../bin/napi-v6/${process.platform}/${process.arch}/...`
 *   - 7zip-bin/index.js 取 `<平台目录>/${process.arch}/7za`
 *   - pi-tui 的 native/<平台> 只被同平台加载
 * 因此每个包只保留「目标平台 + 目标 CPU」那一份，其余目录整棵删掉。
 *
 * 三条硬规矩：
 *   1. 只按包自己的目录约定定点删，不按文件扩展名扫（`.so` 可能是 WASM：quickjs-wasi 的扩展是
 *      00 61 73 6d 的 WebAssembly 模块，与平台无关，删了会坏掉 quickjs）。
 *   2. 目标平台/CPU 那一份不存在时，只警告、不删（宁可多带，也不能把能跑的那份删掉）。
 *   3. 删完再扫一遍全 stage 的原生二进制（按 PE/ELF/Mach-O 文件头判平台与 CPU），还有别的平台的
 *      就停下构建——这是新加的门禁，不是为了让某个检查变绿而放宽判据。
 *
 * 源码树（packages/openfilm/node_modules、apps/desktop/node_modules）一个字节都不动：剔的是 stage，
 * 下次 npm install 会重新装齐，随时可回滚。
 *
 * 单独运行：
 *   node apps/desktop/scripts/prune-foreign-native.mjs --stage <folder> --platform=win32 --arch=x64 [--dry-run] [--json]
 * 退出码：0 = 没有别的平台的原生库；1 = 还有（构建应停）；2 = 参数或扫描本身出错。
 */
import { closeSync, existsSync, openSync, readSync, rmSync, statSync, readdirSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Node 的平台名（与 process.platform 同名）。 */
export const PLATFORM = { win: 'win32', mac: 'darwin', linux: 'linux' };

/** 各个包给「平台目录」起的名字不一样，这里各记各的。 */
const ONNX_OS_DIRS = ['win32', 'darwin', 'linux'];
const SEVENZIP_OS_DIRS = ['win', 'mac', 'linux'];
const PITUI_OS_DIRS = ['win32', 'darwin', 'linux'];
/** 7zip-bin 的平台目录名与 node 平台名不同。 */
const SEVENZIP_OS_NAME = { win32: 'win', darwin: 'mac', linux: 'linux' };

/**
 * @typedef {object} Removal
 * @property {string} path 相对 stage 的路径（用 '/'）
 * @property {number} bytes
 * @property {string} reason 为什么删
 */

/**
 * 一个目录下的子目录名（不跟符号链接）。
 * @param {string} dir
 * @returns {string[]}
 */
function listDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.isSymbolicLink())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * 目录里所有文件的相对路径与大小。
 * @param {string} dir
 * @returns {{ path: string, bytes: number }[]}
 */
function filesUnder(dir) {
  /** @type {{ path: string, bytes: number }[]} */
  const found = [];
  /**
   * @param {string} at
   * @param {number} depth
   */
  const step = (at, depth) => {
    let entries;
    try { entries = readdirSync(at, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = join(at, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (depth < 12) step(full, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      let bytes = 0;
      try { bytes = statSync(full).size; } catch { continue; }
      found.push({ path: relative(dir, full).split(sep).join('/'), bytes });
    }
  };
  step(dir, 0);
  return found;
}

/**
 * stage 里这个包的所有安装位置（顶层、@scope/ 下、以及嵌套的 node_modules 里）。
 * npm 会不会把某个包提升到顶层会随依赖树变化，按名字找才靠得住。
 * @param {string} stage @param {string} name
 * @returns {string[]}
 */
export function findPackageDirs(stage, name) {
  /** @type {string[]} */
  const found = [];
  const top = join(stage, 'node_modules');
  if (!existsSync(top)) return found;
  const parts = name.split('/');
  const leaf = parts[parts.length - 1];
  const scope = parts.length > 1 ? parts[0] : null;
  /**
   * @param {string} nmDir @param {number} depth
   */
  const walk = (nmDir, depth) => {
    if (depth > 6) return;
    let entries;
    try { entries = readdirSync(nmDir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const at = join(nmDir, entry.name);
      /* 有 scope 的包（@scope/name）：只进那个 scope 找 */
      if (scope) {
        if (entry.name !== scope) continue;
        let inner;
        try { inner = readdirSync(at, { withFileTypes: true }); } catch { continue; }
        for (const one of inner) {
          if (!one.isDirectory() || one.isSymbolicLink()) continue;
          if (one.name === leaf) found.push(join(at, one.name));
        }
        continue;
      }
      if (entry.name === leaf) { found.push(at); continue; }
      /* 没找着的包，往 @scope 里和嵌套的 node_modules 里再看 */
      if (entry.name.startsWith('@')) {
        let inner;
        try { inner = readdirSync(at, { withFileTypes: true }); } catch { continue; }
        for (const one of inner) {
          if (!one.isDirectory() || one.isSymbolicLink()) continue;
          const ip = join(at, one.name);
          if (one.name === leaf) { found.push(ip); continue; }
          const nested = join(ip, 'node_modules');
          if (existsSync(nested)) walk(nested, depth + 1);
        }
        continue;
      }
      const nested = join(at, 'node_modules');
      if (existsSync(nested)) walk(nested, depth + 1);
    }
  };
  walk(top, 0);
  return found;
}

/**
 * 目录的总字节。
 * @param {string} dir
 * @returns {number}
 */
function dirBytes(dir) {
  return filesUnder(dir).reduce((n, f) => n + f.bytes, 0);
}

/**
 * 相对 stage 的路径（用 '/'）。
 * @param {string} stage @param {string} at
 * @returns {string}
 */
function relFrom(stage, at) {
  return relative(stage, at).split(sep).join('/');
}

/**
 * 文件头若干字节。
 * @param {string} file @param {number} [n]
 * @returns {Buffer | null}
 */
function head(file, n = 8) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(n);
    const read = readSync(fd, buf, 0, n, 0);
    return buf.subarray(0, read);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* 已经关了 */ } }
  }
}

/**
 * 一个二进制是给哪个平台、哪个 CPU 的。认文件头，不认扩展名。
 * WebAssembly 返回 null：它与平台无关（quickjs-wasi 的 .so 就是这种）。
 * @param {string} file
 * @returns {{ platform: string, arch: string } | null}
 */
export function binaryTarget(file) {
  const h = head(file);
  if (!h || h.length < 4) return null;
  /* WebAssembly：00 61 73 6d —— 与平台无关 */
  if (h[0] === 0x00 && h[1] === 0x61 && h[2] === 0x73 && h[3] === 0x6d) return null;
  /* PE / MZ（Windows）：机器类型在 PE 头的 +4 处 */
  if (h[0] === 0x4d && h[1] === 0x5a) {
    const off = head(file, 0x40);
    if (!off || off.length < 0x40) return { platform: 'win32', arch: 'unknown' };
    const lfanew = off.readUInt32LE(0x3c);
    const pe = head(file, lfanew + 6);
    if (!pe || pe.length < lfanew + 6 || pe.subarray(lfanew, lfanew + 4).toString('latin1') !== 'PE\0\0') {
      return { platform: 'win32', arch: 'unknown' };
    }
    const machine = pe.readUInt16LE(lfanew + 4);
    const arch = machine === 0x8664 ? 'x64' : machine === 0xaa64 ? 'arm64' : machine === 0x014c ? 'ia32' : 'unknown';
    return { platform: 'win32', arch };
  }
  /* ELF（Linux）：e_machine 在 +18 处 */
  if (h[0] === 0x7f && h[1] === 0x45 && h[2] === 0x4c && h[3] === 0x46) {
    const full = head(file, 20);
    const machine = full && full.length >= 20 ? full.readUInt16LE(18) : 0;
    const arch = machine === 0x3e ? 'x64' : machine === 0xb7 ? 'arm64' : machine === 0x03 ? 'ia32' : 'unknown';
    return { platform: 'linux', arch };
  }
  /* Mach-O（macOS）：cputype 在 +4 处；fat 二进制也按目标 CPU 记 */
  const mac = [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca];
  const be = h.readUInt32BE(0);
  const le = h.readUInt32LE(0);
  if (mac.includes(be) || mac.includes(le)) {
    const full = head(file, 8);
    const cputype = full && full.length >= 8 ? full.readUInt32BE(4) : 0;
    const arch = cputype === 0x01000007 ? 'x64' : cputype === 0x0100000c ? 'arm64' : 'unknown';
    return { platform: 'darwin', arch };
  }
  return null;
}

/** 会被当成原生库看的文件：扩展名或 7-Zip 的可执行文件名。 */
const NATIVE_NAMES = new Set(['7za', '7za.exe', '7z', '7zz', '7zzs']);
const NATIVE_EXT = new Set(['.node', '.dll', '.so', '.dylib', '.exe']);

/**
 * 一个文件是否值得按原生库检查。
 * @param {string} name
 * @returns {boolean}
 */
function looksNative(name) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  return NATIVE_EXT.has(ext) || NATIVE_NAMES.has(name.toLowerCase());
}

/**
 * onnxruntime-node：<包>/bin/napi-v6/<平台>/<CPU>/。
 * 加载点是 lib/binding.js 的 `../bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node`，
 * 只会用到其中一份。
 * @param {string} stage @param {string} platform @param {string} arch
 * @returns {{ removals: Removal[], warnings: string[] }}
 */
function planOnnx(stage, platform, arch) {
  /** @type {Removal[]} */
  const removals = [];
  /** @type {string[]} */
  const warnings = [];
  for (const pkgDir of findPackageDirs(stage, 'onnxruntime-node')) {
    const root = join(pkgDir, 'bin', 'napi-v6');
    if (!existsSync(root)) continue;
    for (const os of listDirs(root)) {
      if (!ONNX_OS_DIRS.includes(os)) continue;
      const osDir = join(root, os);
      if (os !== platform) {
        removals.push({ path: relFrom(stage, osDir), bytes: dirBytes(osDir), reason: `别的操作系统（${os}）` });
        continue;
      }
      const target = join(osDir, arch);
      if (!existsSync(target)) {
        warnings.push(`onnxruntime-node 没有 ${platform}/${arch} 这一份，${os} 下的都留着（不删能跑的那份）。`);
        continue;
      }
      for (const cpu of listDirs(osDir)) {
        if (cpu === arch) continue;
        const cpuDir = join(osDir, cpu);
        removals.push({ path: relFrom(stage, cpuDir), bytes: dirBytes(cpuDir), reason: `别的 CPU（${cpu}）` });
      }
    }
  }
  return { removals, warnings };
}

/**
 * 7zip-bin：<包>/<平台目录>/<CPU>/7za(.exe)。加载点是 index.js 的 `win|mac|linux` + process.arch。
 * @param {string} stage @param {string} platform @param {string} arch
 * @returns {{ removals: Removal[], warnings: string[] }}
 */
function plan7zip(stage, platform, arch) {
  /** @type {Removal[]} */
  const removals = [];
  /** @type {string[]} */
  const warnings = [];
  const targetOs = SEVENZIP_OS_NAME[platform] ?? platform;
  for (const pkgDir of findPackageDirs(stage, '7zip-bin')) {
    for (const os of listDirs(pkgDir)) {
      if (!SEVENZIP_OS_DIRS.includes(os)) continue;
      const osDir = join(pkgDir, os);
      if (os !== targetOs) {
        removals.push({ path: relFrom(stage, osDir), bytes: dirBytes(osDir), reason: `别的操作系统（${os}）` });
        continue;
      }
      if (!existsSync(join(osDir, arch))) {
        warnings.push(`7zip-bin 没有 ${targetOs}/${arch} 这一份，${os} 下的都留着（不删能跑的那份）。`);
        continue;
      }
      for (const cpu of listDirs(osDir)) {
        if (cpu === arch) continue;
        const cpuDir = join(osDir, cpu);
        removals.push({ path: relFrom(stage, cpuDir), bytes: dirBytes(cpuDir), reason: `别的 CPU（${cpu}）` });
      }
    }
  }
  return { removals, warnings };
}

/**
 * @earendil-works/pi-tui：<包>/native/<平台>/prebuilds/<平台>-<CPU>/*.node。
 * @param {string} stage @param {string} platform @param {string} arch
 * @returns {{ removals: Removal[], warnings: string[] }}
 */
function planPiTui(stage, platform, arch) {
  /** @type {Removal[]} */
  const removals = [];
  /** @type {string[]} */
  const warnings = [];
  for (const pkgDir of findPackageDirs(stage, '@earendil-works/pi-tui')) {
    const root = join(pkgDir, 'native');
    if (!existsSync(root)) continue;
    for (const os of listDirs(root)) {
      if (!PITUI_OS_DIRS.includes(os)) continue;
      const osDir = join(root, os);
      if (os !== platform) {
        removals.push({ path: relFrom(stage, osDir), bytes: dirBytes(osDir), reason: `别的操作系统（${os}）` });
        continue;
      }
      const prebuilds = join(osDir, 'prebuilds');
      if (!existsSync(prebuilds)) continue;
      const target = `${platform}-${arch}`;
      if (!existsSync(join(prebuilds, target))) {
        warnings.push(`pi-tui 没有 ${target} 这一份，${os} 下的都留着（不删能跑的那份）。`);
        continue;
      }
      for (const entry of listDirs(prebuilds)) {
        if (entry === target) continue;
        const dir = join(prebuilds, entry);
        removals.push({ path: relFrom(stage, dir), bytes: dirBytes(dir), reason: `别的 CPU（${entry}）` });
      }
    }
  }
  return { removals, warnings };
}

/**
 * 该删什么：只按上面三条包自己的目录约定，不按扩展名扫。
 * @param {{ stage: string, platform: string, arch: string }} o
 * @returns {{ removals: Removal[], warnings: string[] }}
 */
export function planForeignNative(o) {
  const stage = resolve(o.stage);
  /** @type {Removal[]} */
  const removals = [];
  /** @type {string[]} */
  const warnings = [];
  for (const plan of [planOnnx, plan7zip, planPiTui]) {
    const one = plan(stage, o.platform, o.arch);
    removals.push(...one.removals);
    warnings.push(...one.warnings);
  }
  removals.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  return { removals, warnings };
}

/**
 * 全 stage（以及一并装进去的其它目录）扫一遍原生二进制，看有没有别的平台的（按文件头判，不按扩展名）。
 * @param {{ stage?: string, roots?: string[], platform: string, arch: string }} o
 * @returns {{ path: string, bytes: number, platform: string, arch: string }[]}
 */
export function scanForeignNative(o) {
  /** @type {{ dir: string, prefix: string }[]} */
  const targets = [];
  if (o.stage) targets.push({ dir: resolve(o.stage), prefix: '' });
  for (const one of o.roots ?? []) {
    const dir = resolve(one);
    targets.push({ dir, prefix: `${basename(dir)}/` });
  }
  /** @type {{ path: string, bytes: number, platform: string, arch: string }[]} */
  const foreign = [];
  for (const { dir: root, prefix } of targets) {
    /**
     * @param {string} dir @param {number} depth
     */
    const step = (dir, depth) => {
      let entries;
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const at = join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (depth < 12) step(at, depth + 1);
          continue;
        }
        if (!entry.isFile() || !looksNative(entry.name)) continue;
        const target = binaryTarget(at);
        if (!target) continue; /* WASM 之类：与平台无关 */
        if (target.platform === o.platform && (target.arch === o.arch || target.arch === 'unknown')) continue;
        let bytes = 0;
        try { bytes = statSync(at).size; } catch { continue; }
        foreign.push({ path: `${prefix}${relFrom(root, at)}`, bytes, platform: target.platform, arch: target.arch });
      }
    };
    step(root, 0);
  }
  foreign.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  return foreign;
}

/**
 * 一段人话里的字节数。
 * @param {number} bytes
 * @returns {string}
 */
const human = (bytes) => {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
};

/**
 * 剔掉别的平台的原生库，然后扫一遍确认。
 * @param {{ stage: string, roots?: string[], platform: string, arch: string, dryRun?: boolean }} o
 * @returns {{ removals: Removal[], warnings: string[], foreign: { path: string, bytes: number, platform: string, arch: string }[], bytes: number, report: string }}
 */
export function pruneForeignNative(o) {
  const stage = resolve(o.stage);
  const plan = planForeignNative({ stage, platform: o.platform, arch: o.arch });
  if (!o.dryRun) {
    for (const one of plan.removals) {
      rmSync(join(stage, one.path.split('/').join(sep)), { recursive: true, force: true });
    }
  }
  const foreign = scanForeignNative({ stage, roots: o.roots, platform: o.platform, arch: o.arch });
  const bytes = plan.removals.reduce((n, r) => n + r.bytes, 0);
  const L = [];
  const line = (t = '') => L.push(t);
  line('HHAIStudio · 非本平台原生库剔除');
  line('='.repeat(74));
  line(`  stage    : ${stage}`);
  line(`  platform : ${o.platform}/${o.arch}`);
  line(`  removed  : ${plan.removals.length} 项，${human(bytes)} (${bytes} bytes)${o.dryRun ? ' 〔试算，未删〕' : ''}`);
  line('');
  for (const r of plan.removals) line(`  - ${r.path}  ${human(r.bytes)}  ${r.reason}`);
  if (!plan.removals.length) line('  （没有别的平台的原生库）');
  if (plan.warnings.length) {
    line('');
    line('  注意：');
    for (const w of plan.warnings) line(`  ! ${w}`);
  }
  line('');
  line(`  复扫结果：还有别的平台的原生库 ${foreign.length} 个${foreign.length ? '（构建应停）' : '（好）'}`);
  for (const f of foreign) line(`  !! ${f.path}  ${human(f.bytes)}  ${f.platform}/${f.arch}`);
  line('');
  const report = `${L.join('\n')}\n`;
  return { removals: plan.removals, warnings: plan.warnings, foreign, bytes, report };
}

/**
 * 别的平台的原生库还在，就不让构建继续。
 * @param {{ stage?: string, roots?: string[], platform: string, arch: string }} o
 * @returns {{ path: string, bytes: number, platform: string, arch: string }[]}
 */
export function assertNoForeignNative(o) {
  const foreign = scanForeignNative(o);
  if (!foreign.length) return foreign;
  const where = foreign.map((f) => `  ${f.path}  ${human(f.bytes)}  ${f.platform}/${f.arch}`).join('\n');
  throw new Error(
    `The staged package still carries ${foreign.length} native librar${foreign.length === 1 ? 'y' : 'ies'} for another ` +
      `platform (${o.platform}/${o.arch} is what is built):\n${where}\n` +
      'They can never run here and only make the installer bigger. Teach scripts/prune-foreign-native.mjs the package ' +
      'that carries them, or remove them from the stage. The build stops here.'
  );
}

/* 脚本单独运行时：同样的门禁，自己的退出码 */
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const arg = (name) => {
    const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
    if (hit) return hit.slice(`--${name}=`.length);
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const stage = arg('stage');
  const platform = arg('platform');
  const arch = arg('arch');
  if (!stage || !platform || !arch) {
    console.error('usage: node prune-foreign-native.mjs --stage <folder> --platform=win32|darwin|linux --arch=x64|arm64 [--root <folder>] [--dry-run] [--json]');
    process.exit(2);
  }
  if (!existsSync(resolve(stage))) {
    console.error(`The stage does not exist: ${stage}`);
    process.exit(2);
  }
  const dryRun = process.argv.includes('--dry-run');
  const extraRoots = process.argv.flatMap((a, i) => (a === '--root' ? [process.argv[i + 1]] : []));
  try {
    const result = pruneForeignNative({ stage, roots: extraRoots, platform, arch, dryRun });
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({
        stage: resolve(stage), platform, arch, dryRun,
        removed: result.removals, warnings: result.warnings, foreign: result.foreign, bytes: result.bytes,
      }, null, 2));
    } else {
      process.stdout.write(result.report);
    }
    process.exit(result.foreign.length ? 1 : 0);
  } catch (e) {
    console.error(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(2);
  }
}
