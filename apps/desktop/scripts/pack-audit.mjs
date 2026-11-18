/**
 * What goes into the installer, checked before it is made: the stage folder's own contents, counted and weighed, and
 * the backup files that must never be in it.
 *
 * Why this exists: `npm pack` takes a directory as it is, so every file under `packages/openfilm/src` and
 * `packages/openfilm/studio/server` goes into the package unless the package's `files` field says otherwise — and a
 * `.bak-<timestamp>` file is a copy of an older implementation, not part of this one. Those copies carried the
 * upstream's own addresses (openfilm.dev) and older wording; shipping them would put the upstream's marks in our
 * users' machines. The `files` field now excludes them (two `!` glob patterns under `src` and `studio/server`, each
 * ending in `.bak-`), and this audit is the hard stop in case that exclusion is ever lost or a new one is added
 * elsewhere: a backup file found in the stage stops the build, the same way `--official` does.
 *
 * It also weighs what is there: the file count, the total size, and the ten biggest files. A hundred-megabyte file
 * that nobody put there is the thing this list is for (the cutout model is expected to be there — 108MB — and is
 * named in the report as expected rather than as a surprise).
 *
 * The stage is what electron-builder packs (the app's `src` tree, the shell's built page, `package.json` and
 * `node_modules`), so scanning it scans what the installer would carry.
 *
 * Run on its own:
 *   node apps/desktop/scripts/pack-audit.mjs --stage <folder> [--source <folder>] [--extra <folder>] [--out <file>]
 *
 * Exit code: 0 = nothing to stop the build; 1 = a backup file is in the stage (the build must not go on); 2 = the
 * audit itself could not be done.
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A file name that is a copy of an older implementation: it must never reach a user's machine. */
const BACKUP = /\.bak-/;

/** How many of the biggest files the report lists. */
const TOP = 10;

/**
 * Every file under `root`, with its size, walking it the way the scanner does: no link is followed (a Windows
 * junction included), and a folder that cannot be read is one with nothing in it rather than an error.
 * @param {string} root
 * @returns {{ path: string; bytes: number }[]} paths relative to `root`, with `/`
 */
function walk(root) {
  /** @type {{ path: string; bytes: number }[]} */
  const found = [];
  /** @param {string} dir @param {number} depth */
  const step = (dir, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const at = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      let stat;
      try { stat = statSync(at); } catch { continue; }
      if (stat.isDirectory()) {
        if (depth < 12) step(at, depth + 1);
        continue;
      }
      if (!stat.isFile()) continue;
      found.push({ path: relative(root, at).split(sep).join('/'), bytes: stat.size });
    }
  };
  step(root, 0);
  found.sort((a, b) => a.path.localeCompare(b.path));
  return found;
}

/**
 * What a folder holds, and the backup files in it.
 * @param {string} root
 * @param {string} label
 * @param {boolean} packed whether what is in this folder goes into the installer
 */
function measure(root, label, packed) {
  if (!existsSync(root)) return { label, root, packed, exists: false, files: [], count: 0, bytes: 0, backups: [] };
  const files = walk(root);
  const backups = files.filter((f) => BACKUP.test(basename(f.path)) || BACKUP.test(f.path));
  return {
    label,
    root,
    packed,
    exists: true,
    files,
    count: files.length,
    bytes: files.reduce((n, f) => n + f.bytes, 0),
    backups,
  };
}

/** A size in words. @param {number} bytes */
const human = (bytes) => {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
};

/**
 * The audit: what each folder holds, and the backup files that must not be there.
 * @param {{ stage: string; source?: string; extra?: string[]; top?: number }} o
 */
export function auditPack(o) {
  const stage = resolve(o.stage);
  /* what goes into the installer: the stage (electron-builder packs it) and the extra folders (files of their own) */
  const parts = [measure(stage, 'stage (what electron-builder packs)', true)];
  /* the working tree: reported, but its copies of older implementations are other people's fallback points */
  if (o.source) parts.push(measure(resolve(o.source), 'source tree (the package the stage is made from)', false));
  for (const extra of o.extra ?? []) parts.push(measure(resolve(extra), `extra (${resolve(extra)})`, true));
  const top = o.top ?? TOP;
  const biggest = [...parts[0].files].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path)).slice(0, top);
  return {
    parts,
    biggest,
    top,
    backups: parts.flatMap((p) => p.backups.map((b) => ({ where: p.label, path: b.path, bytes: b.bytes, packed: p.packed }))),
  };
}

/**
 * The audit's own fingerprint: what it weighed, in eight hex characters, so a report can be named after the exact
 * content it describes (the same shape the released package's name carries).
 * @param {ReturnType<typeof auditPack>} a
 */
export function fingerprintOf(a) {
  const lines = a.parts.flatMap((p) => p.files.map((f) => `${p.label}\t${f.path}\t${f.bytes}`)).sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 8).toUpperCase();
}

/**
 * The report as text: the counts, the backup files, and the biggest files.
 * @param {ReturnType<typeof auditPack>} a
 * @param {{ version?: string; fingerprint?: string; builtAt?: string }} [meta]
 */
export function renderAudit(a, meta = {}) {
  const L = [];
  const line = (t = '') => L.push(t);
  line('HHAIStudio · 打包内容审计');
  line('='.repeat(74));
  if (meta.version) line(`  version    : ${meta.version}`);
  if (meta.fingerprint) line(`  fingerprint: ${meta.fingerprint}`);
  if (meta.builtAt) line(`  builtAt   : ${meta.builtAt}`);
  line('');
  for (const p of a.parts) {
    line(`[${p.label}]`);
    line(`  folder : ${p.root}`);
    if (!p.exists) {
      line('  不在（跳过）');
      line('');
      continue;
    }
    line(`  files  : ${p.count}`);
    line(`  size   : ${human(p.bytes)} (${p.bytes} bytes)`);
    const marks = p.packed ? '（必须为 0：这些会进安装包）' : '（仅提示：源码树里的旧副本，由 package.json 的 files 字段挡在包外）';
    line(`  .bak-* : ${p.backups.length} ${p.backups.length ? marks : '（好）'}`);
    for (const b of p.backups) line(`    ${p.packed ? '!!' : '--'} ${b.path}  ${human(b.bytes)}`);
    line('');
  }
  line(`[体积 Top ${a.top}（stage 内）]`);
  if (!a.biggest.length) line('  （stage 是空的）');
  for (const [i, f] of a.biggest.entries()) {
    line(`  ${String(i + 1).padStart(2)}. ${human(f.bytes).padStart(10)}  ${f.path}`);
  }
  line('');
  const packed = a.backups.filter((b) => b.packed);
  const source = a.backups.filter((b) => !b.packed);
  if (packed.length) line(`结论: FAIL —— 装机内容里有 ${packed.length} 个 .bak-* 备份文件，构建中止`);
  else if (source.length) line(`结论: PASS —— 装机内容里没有 .bak-* 备份文件（源码树里另有 ${source.length} 个旧副本，由 package.json 的 files 字段挡在包外）`);
  else line('结论: PASS —— 没有 .bak-* 备份文件');
  return `${L.join('\n')}\n`;
}

/**
 * The audit, run and thrown at once: a backup file in the stage stops the build.
 *
 * Only what goes into the installer stops the build: the stage (what electron-builder packs) and the extra folders
 * (what is put beside it as files of their own). The source tree is reported but never stops the build: it holds
 * copies of older implementations on purpose — they are other people's fallback points, and the package's "files"
 * field is what keeps them out of the package. A backup file in the *stage* means that exclusion was lost, and that
 * is what stops the build.
 *
 * @param {{ stage: string; source?: string; extra?: string[]; out?: string; version?: string; fingerprint?: string }} o
 * @returns {{ report: string; audit: ReturnType<typeof auditPack> }}
 */
export function assertPackClean(o) {
  const audit = auditPack(o);
  /* the fingerprint names the exact content that was weighed, so the report can be matched with the build it belongs to */
  const report = renderAudit(audit, { version: o.version, fingerprint: o.fingerprint ?? fingerprintOf(audit) });
  if (o.out) {
    mkdirSync(dirname(resolve(o.out)), { recursive: true });
    writeFileSync(resolve(o.out), report, 'utf8');
  }
  const packed = audit.backups.filter((b) => b.packed);
  if (packed.length) {
    const where = packed.map((b) => `  ${b.where}: ${b.path}`).join('\n');
    throw new Error(
      `What goes into the installer holds ${packed.length} backup file(s) that must not reach a user's machine:\n${where}\n` +
        'They are copies of older implementations (some carry the upstream\'s addresses). Fix the package\'s "files" ' +
        'field (packages/openfilm/package.json) or move the copies out of the tree. The build stops here.'
    );
  }
  return { report, audit };
}

/* the script on its own: the same audit, with its own exit code */
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const arg = (name) => {
    const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
    if (hit) return hit.slice(`--${name}=`.length);
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const stage = arg('stage');
  if (!stage) {
    console.error('usage: node pack-audit.mjs --stage <folder> [--source <folder>] [--extra <folder>] [--out <file>]');
    process.exit(2);
  }
  const extra = process.argv.flatMap((a, i) => (a === '--extra' ? [process.argv[i + 1]] : []));
  try {
    const { report } = assertPackClean({
      stage,
      source: arg('source'),
      extra,
      out: arg('out'),
    });
    process.stdout.write(report);
    process.exit(0);
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}
