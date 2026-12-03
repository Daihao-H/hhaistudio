/**
 * check-asar-imports.mjs — 构建期断言：打包后 app.asar 里每个 runtime 模块的相对静态 import 都必须能解析到包内的目标文件。
 *
 * 目的（BUG-001 的教训）：源码树里能跑、打进包却找不到的跨树 import（例如 server import 了 `ui/src`，
 * 而打包只带 `ui/dist`）会在安装后启动即 ERR_MODULE_NOT_FOUND。构建期就拦下，比装完再崩便宜得多。
 *
 * 关键点（旧版 `asar-import-audit.mjs` 的假阴性来源）：
 *   · `node_modules/hhai-studio/**` 等条目在 asar header 里是 `unpacked:true`、**没有 offset**，内容在
 *     `<app.asar>.unpacked/` 磁盘上。必须读磁盘，否则这批模块被静默跳过（SKIPPED_NO_CONTENT）。
 *   · import 说明符用 Node 内置 `vm.SourceTextModule` 真解析（只取 dependencySpecifiers = 静态 import + re-export），
 *     注释与模板字符串里的 `import ... from '...'` 字样不会误报。
 *
 * 用法（必须带 --experimental-vm-modules，SourceTextModule 才可用）：
 *   node --experimental-vm-modules check-asar-imports.mjs <app.asar> [更多 asar...]
 * 退出码：0 = 全部可解析；1 = 有不可解析相对导入 / 解析错误 / 读不到内容（**构建必须失败**）；2 = 用法/文件缺失；3 = 运行环境缺 SourceTextModule。
 *
 * 只审相对说明符（./ ../）。裸模块名（'electron'、'openfilm'）由 node_modules 解析，不在此列。
 * 动态 import() 在运行期才失败，不属于链接期断裂，本审计不覆盖。
 */
import { readFileSync, existsSync } from 'node:fs';
import { posix, join } from 'node:path';
import vm from 'node:vm';

if (typeof vm.SourceTextModule !== 'function') {
  console.error('check-asar-imports: vm.SourceTextModule 不可用 —— 必须以 `node --experimental-vm-modules` 运行（否则无法真解析 import，拒绝静默跳过）。');
  process.exit(3);
}

const EXTS = ['', '.mjs', '.js', '.cjs', '.json', '.node', '/index.mjs', '/index.js', '/index.cjs', '/index.json'];

function loadAsar(asarPath) {
  const buf = readFileSync(asarPath);
  const jsonLen = buf.readUInt32LE(12);
  const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString('utf8'));
  const dataStart = 8 + buf.readUInt32LE(4); // 含 4 字节对齐填充
  const unpackedDir = asarPath + '.unpacked';
  const entries = new Map();
  const walk = (node, prefix) => {
    for (const [name, v] of Object.entries(node.files ?? {})) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (v.files) walk(v, p);
      else entries.set(p, v);
    }
  };
  walk(header, '');
  const readEntry = (p) => {
    const e = entries.get(p);
    if (!e) return null;
    if (e.unpacked) {
      const disk = join(unpackedDir, ...p.split('/'));
      return existsSync(disk) ? readFileSync(disk) : null;
    }
    const off = Number(e.offset);
    if (!Number.isFinite(off)) return null;
    return buf.subarray(dataStart + off, dataStart + off + e.size);
  };
  return { entries, readEntry };
}

/** 静态导入说明符（真解析；解析失败抛错，由调用方记为 PARSE_ERROR，不静默跳过） */
function staticSpecifiers(text, path) {
  if (path.endsWith('.cjs')) {
    // CommonJS：先编译一次确认语法正常，再取 require('...') 的相对说明符
    vm.compileFunction(text, ['exports', 'require', 'module', '__filename', '__dirname'], { filename: path });
    return [...text.matchAll(/\brequire\(\s*['"](\.[^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  }
  const m = new vm.SourceTextModule(text, { identifier: path });
  return [...m.dependencySpecifiers];
}

function auditAsar(asarPath) {
  const { entries, readEntry } = loadAsar(asarPath);
  const targets = [...entries.keys()].filter((p) =>
    /\.(mjs|cjs|js)$/.test(p) &&
    (p.startsWith('src/') || p.startsWith('node_modules/hhai-studio/') || p.startsWith('shell/')) &&
    !/\.test\.mjs$/.test(p) && !p.includes('/ui/dist/'));

  const exists = (p) => entries.has(p);
  const resolves = (fromPath, spec) => {
    const target = posix.normalize(posix.join(posix.dirname(fromPath), spec));
    for (const ext of EXTS) if (exists(target + ext)) return target + ext;
    return null;
  };

  const missing = [];
  const parseErrors = [];
  const skipped = [];
  let importCount = 0;
  for (const p of targets) {
    const buf = readEntry(p);
    if (!buf) { skipped.push(p); continue; }
    let specs;
    try { specs = staticSpecifiers(buf.toString('utf8'), p); } catch (e) { parseErrors.push({ p, msg: e.message }); continue; }
    for (const s of specs) {
      if (!s.startsWith('.')) continue;
      importCount++;
      if (!resolves(p, s)) missing.push({ from: p, spec: s });
    }
  }

  console.log('ASAR=' + asarPath);
  console.log('  ASAR_FILES=' + entries.size + '  UNPACKED_ENTRIES=' + [...entries.values()].filter((v) => v.unpacked).length);
  console.log('  AUDITED_MODULES=' + targets.length + '  STATIC_RELATIVE_IMPORTS=' + importCount);
  console.log('  SKIPPED_NO_CONTENT=' + skipped.length + '  PARSE_ERRORS=' + parseErrors.length);
  for (const s of skipped) console.log('    SKIP(no content readable)  ' + s);
  for (const e of parseErrors) console.log('    PARSE_ERROR  ' + e.p + ' :: ' + e.msg);
  const grouped = new Map();
  for (const m of missing) {
    const k = m.from + '  ->  ' + m.spec;
    grouped.set(k, (grouped.get(k) ?? 0) + 1);
  }
  console.log('  MISSING=' + missing.length);
  for (const [k, v] of [...grouped.entries()].sort()) console.log('    MISSING  ' + k + (v > 1 ? ` (x${v})` : ''));
  return { missing: missing.length, parseErrors: parseErrors.length, skipped: skipped.length };
}

const asars = process.argv.slice(2).filter((a) => !a.startsWith('-'));
if (!asars.length) { console.error('usage: node --experimental-vm-modules check-asar-imports.mjs <app.asar>'); process.exit(2); }

let bad = 0;
let broken = 0;
for (const a of asars) {
  if (!existsSync(a)) { console.error('NOT FOUND: ' + a); broken++; continue; }
  const r = auditAsar(a);
  // SKIPPED 也算失败：它就是旧版静默跳过的入口，绝不能让它在退化时变成假绿灯
  if (r.missing || r.parseErrors || r.skipped) bad++;
}
console.log(bad ? 'RESULT=FAIL (unresolvable imports / parse errors / unreadable content)' : 'RESULT=PASS (all static relative imports resolve)');
process.exit(broken ? 2 : bad ? 1 : 0);
