#!/usr/bin/env node
/**
 * HHAIStudio · 上游数据迁移入口（随正式安装包附带在 tools\migrate\ 下）
 *
 * 把上游 OpenFilm 的既有数据导入 HHAIStudio 自己的目录（~\.hhai-studio）：
 *   · 脚本① migrate-library.mjs      —— 项目库（整项目搬，项目级改名）
 *   · 脚本② migrate-openfilm-data.mjs —— 设置 / 运行锁 / 项目文件 / 素材库缓存等
 *
 * 顺序固定：先 ① 再 ②（两个脚本都靠 id / sha 判重，重复执行不会产生副本）。
 * 两个脚本**默认只预演**（不改任何文件），只有 --apply 才写盘；本入口负责
 * 「自检 → 询问确认 → 执行 → 摘要」四步，并且**不削弱**脚本本身的安全属性：
 * 只复制不删源、不覆盖同名内容、失败不半途留残骸。
 *
 * 每次运行（预演也是）都会在目标 home 下留一份报告：
 *   <目标 home>\migration-logs\<时间戳>\report.json   —— 给程序看的完整结果
 *   <目标 home>\migration-logs\<时间戳>\迁移报告.md   —— 给人看的中文摘要
 * 报告写在自己的数据目录里，**不写进安装目录**。报告里的每一条结论都由本入口
 * 读文件系统得出（不是脚本的自述）：来源目录与文件数、逐项结果、耗时、目标清单，
 * 以及迁移后的校验结论（数量对账 + 关键文件哈希抽样 + 目标可读性）。
 *
 * 用法：
 *   node migrate-t1.mjs            交互：自检 → 确认 → 执行 → 摘要
 *   node migrate-t1.mjs --yes      不询问，直接执行（给自动化用）
 *   node migrate-t1.mjs --dry-run  只做自检，不询问也不执行（也会留下预演报告）
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));

/**
 * The two migration scripts: beside this file (the installed layout, tools\migrate\), or in the repo (a developer's
 * checkout, where they live in scripts\ and apps\desktop\scripts\). The installed layout always finds them beside.
 */
const scriptAt = (name, ...fallback) => {
  const beside = join(HERE, name);
  if (existsSync(beside)) return beside;
  for (const parts of fallback) {
    const at = resolve(HERE, ...parts);
    try { if (statSync(at).isFile()) return at; } catch { /* not there */ }
  }
  return beside;
};
const LIBRARY_SCRIPT = scriptAt('migrate-library.mjs', ['..', '..', '..', 'scripts', 'migrate-library.mjs']);
const DATA_SCRIPT = scriptAt('migrate-openfilm-data.mjs', ['..', 'scripts', 'migrate-openfilm-data.mjs']);

const HOME = homedir();
const UPSTREAM_HOME = join(HOME, '.openfilm');
const UPSTREAM_ROOT = join(HOME, platform === 'darwin' ? 'Movies' : 'Videos', 'OpenFilm');
const UPSTREAM_LIBRARY = join(UPSTREAM_ROOT, 'Projects');
const UPSTREAM_SAVED = join(UPSTREAM_ROOT, 'Saved');
/** This checkout's own projects (the developer build keeps them beside the repo). */
const REPO_PROJECTS = join(resolve(HERE, '..', '..', '..'), 'projects');

const YES = process.argv.includes('--yes') || process.argv.includes('-y');
const DRY_ONLY = process.argv.includes('--dry-run');

/** The flags that belong to the two migration scripts and are handed on to them (both take --target the same way:
 *  it is HHAIStudio's home, the library lands in <target>\projects). */
const PASS_THROUGH = ['--skills', '--keys', '--with-cache', '--library-cache', '--target'];
const extra = [];
for (let i = 0; i < process.argv.length; i += 1) {
  if (!PASS_THROUGH.includes(process.argv[i])) continue;
  extra.push(process.argv[i]);
  if (process.argv[i] === '--target' && process.argv[i + 1]) { extra.push(process.argv[i + 1]); i += 1; }
}
/** Where the data lands: HHAIStudio's home, unless another one is named (a rehearsal). */
const TARGET_HOME = extra.includes('--target') ? extra[extra.indexOf('--target') + 1] : join(HOME, '.hhai-studio');
/** Whether one of the optional switches was given (they are handed on to the scripts). */
const HAS = (name) => extra.includes(name);

/* ── 报告与迁移后校验 ────────────────────────────────────────────────────────────
   这一层只读上游、只写 <目标 home>\migration-logs\。迁移本身仍由两个脚本完成，本文件
   不碰它们的任何行为；报告里的每一条结论都来自文件系统本身（不是脚本的自述），
   有差异就点名，不猜、不替用户改。 */

/** What each group of the migration is: where it comes from, where it lands, how it is called in the report. */
const GROUPS = {
  settings: { label: '界面设置（prefs.json）', source: UPSTREAM_HOME, target: () => join(TARGET_HOME, 'prefs.json') },
  'run-lock': { label: '运行锁（run.json）', source: UPSTREAM_HOME, target: () => join(TARGET_HOME, 'run.json') },
  credentials: { label: '账号与密钥（providers.json）', source: UPSTREAM_HOME, target: () => join(TARGET_HOME, 'providers.json') },
  projects: { label: '项目库', source: '上游项目库 + 本仓库的 projects', target: () => join(TARGET_HOME, 'projects') },
  saved: { label: '复用素材（Saved）', source: UPSTREAM_SAVED, target: () => join(TARGET_HOME, 'Saved') },
  exports: { label: '导出的成品', source: join(UPSTREAM_HOME, 'exports'), target: () => join(TARGET_HOME, 'exports') },
  skills: { label: '个人技能', source: join(UPSTREAM_HOME, 'skills'), target: () => join(TARGET_HOME, 'Skills') },
  'library-cache': { label: '素材库缓存（模型 / 贴纸 / 音频）', source: join(UPSTREAM_HOME, 'library'), target: () => join(TARGET_HOME, 'library') },
};

/** A file's own bytes, as a digest. */
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Every file under a folder (empty when it is not there). */
function filesUnder(dir) {
  /** @type {string[]} */
  const out = [];
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const at = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(at));
    else if (entry.isFile()) out.push(at);
  }
  return out;
}

/** The id inside a project (.film/id): what tells one project from another that shares its name. */
const projectId = (folder) => { try { return readFileSync(join(folder, '.film', 'id'), 'utf8').trim() || null; } catch { return null; } };

/** The projects in a library, as full paths: its folders that hold a film. */
function projectPaths(root) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => join(root, d.name))
      .filter((folder) => existsSync(join(folder, 'film.html')) || existsSync(join(folder, '.film', 'id')));
  } catch {
    return [];
  }
}

/**
 * The project folder in the new library a source project landed in: the same id first, then the same name, then a
 * free name it was given beside a taken one (scripts/migrate-library.mjs `freeName`).
 */
function projectTarget(name, id) {
  const lib = join(TARGET_HOME, 'projects');
  /** @type {string[]} */
  let names = [];
  try { names = readdirSync(lib, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name); } catch { names = []; }
  if (id) for (const n of names) if (projectId(join(lib, n)) === id) return join(lib, n);
  const lower = name.toLowerCase();
  for (const n of names) if (n.toLowerCase() === lower) return join(lib, n);
  for (const n of names) if (n.toLowerCase().startsWith(`${lower} `)) return join(lib, n);
  return join(lib, name);
}

/**
 * What the migration moves, file by file: every source with the target it lands in. The two scripts decide this
 * themselves; this map is what the report and the check are built on — the check reads the files themselves, it
 * does not take the scripts' word for it.
 */
function buildMap() {
  /** @type {{ group: string, source: string, target: string, root: string, expect: Buffer | null }[]} */
  const items = [];
  const add = (group, source, target, root, expect = null) => items.push({ group, source, target, root, expect });
  const addTree = (group, from, to) => {
    for (const file of filesUnder(from)) add(group, file, join(to, relative(from, file)), from);
  };

  /* the settings: the upstream's library location is taken out of them on the way */
  const prefsAt = join(UPSTREAM_HOME, 'prefs.json');
  if (existsSync(prefsAt)) {
    let expect = null;
    try {
      const raw = JSON.parse(readFileSync(prefsAt, 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const stripped = { ...raw };
        delete stripped.projectsFolder;
        expect = Buffer.from(`${JSON.stringify(stripped, null, 2)}\n`, 'utf8');
      }
    } catch { expect = null; }
    add('settings', prefsAt, join(TARGET_HOME, 'prefs.json'), UPSTREAM_HOME, expect);
  }
  /* the run lock: only when the Studio it names is gone (a live one must not be taken over) */
  const runAt = join(UPSTREAM_HOME, 'run.json');
  if (existsSync(runAt)) {
    let pid = 0;
    try { pid = JSON.parse(readFileSync(runAt, 'utf8')).pid ?? 0; } catch { pid = 0; }
    if (!alive(pid)) add('run-lock', runAt, join(TARGET_HOME, 'run.json'), UPSTREAM_HOME);
  }
  /* the credentials: only when asked for (and only when the upstream really has them) */
  if (HAS('--keys')) {
    const providersAt = join(UPSTREAM_HOME, 'providers.json');
    if (existsSync(providersAt)) add('credentials', providersAt, join(TARGET_HOME, 'providers.json'), UPSTREAM_HOME);
  }
  /* the projects: each upstream project lands in the new library under a name that is free there */
  for (const root of [UPSTREAM_LIBRARY, REPO_PROJECTS]) {
    for (const project of projectPaths(root)) {
      const to = projectTarget(basename(project), projectId(project));
      for (const file of filesUnder(project)) {
        const rel = relative(project, file);
        /* the render cache is made again when it is needed: it is not the person's work */
        if (!HAS('--with-cache') && rel.split(/[\\/]/).includes('cache')) continue;
        add('projects', file, join(to, rel), project);
      }
    }
  }
  /* the saved clips and files, the exports, the personal skills, the asset library */
  addTree('saved', UPSTREAM_SAVED, join(TARGET_HOME, 'Saved'));
  addTree('exports', join(UPSTREAM_HOME, 'exports'), join(TARGET_HOME, 'exports'));
  if (HAS('--skills')) addTree('skills', join(UPSTREAM_HOME, 'skills'), join(TARGET_HOME, 'Skills'));
  if (HAS('--library-cache')) addTree('library-cache', join(UPSTREAM_HOME, 'library'), join(TARGET_HOME, 'library'));
  return items;
}

/** The files that were already in the target home before the run (so a report can say "copied" and not "was there"). */
function targetSnapshot() {
  return new Set(filesUnder(TARGET_HOME).map((f) => f.toLowerCase()));
}

/**
 * What each mapped file became: is it there, can it be read, and do its bytes match the source's. Key files are
 * hashed for certain; the rest is sampled, so the check stays quick on a big library.
 */
function inspect(items, before, { dryRun = false } = {}) {
  const isKey = (item) => /(^|[\\/])(film\.html|id|prefs\.json|run\.json|providers\.json)$/.test(item.target);
  const step = Math.max(1, Math.ceil(items.length / 120));
  /** @type {{ group: string, source: string, target: string, status: string, why: string }[]} */
  const out = [];
  /** @type {{ group: string, source: string, target: string, status: string, why: string }[]} */
  const diffs = [];
  let hashed = 0;
  let sampled = 0;
  items.forEach((item, i) => {
    const wasThere = before.has(item.target.toLowerCase());
    const line = { group: item.group, source: item.source, target: item.target, status: '', why: '' };
    if (!existsSync(item.target)) {
      line.status = dryRun ? 'planned' : 'missing';
      line.why = dryRun ? '将要复制到这里' : '目标里没有这个文件：迁移没有写进去';
      if (!dryRun) diffs.push({ ...line });
      out.push(line);
      return;
    }
    try { readFileSync(item.target); } catch {
      line.status = 'unreadable';
      line.why = '目标文件打不开：读它的时候出错了';
      diffs.push({ ...line });
      out.push(line);
      return;
    }
    if (!isKey(item) && i % step !== 0) {
      line.status = wasThere ? 'skipped' : 'copied';
      line.why = '（抽样之外，未逐字节核对）';
      sampled += 1;
      out.push(line);
      return;
    }
    let same = false;
    try {
      const want = item.expect ? createHash('sha256').update(item.expect).digest('hex') : sha256(item.source);
      same = want === sha256(item.target);
    } catch { same = false; }
    hashed += 1;
    if (same) {
      line.status = wasThere ? 'skipped' : 'copied';
      line.why = wasThere ? '目标里已经有同样的内容：没有重复复制' : '已复制，字节与源一致';
    } else {
      line.status = dryRun ? 'conflict' : 'differ';
      line.why = wasThere ? '目标里已有同名内容且字节不同：脚本按规矩没有覆盖' : '目标与源的字节不一致';
      diffs.push({ ...line });
    }
    out.push(line);
  });
  const totals = out.reduce((acc, line) => { acc[line.status] = (acc[line.status] ?? 0) + 1; return acc; }, /** @type {Record<string, number>} */ ({}));
  return {
    items: out,
    totals,
    diffs,
    verification: { status: diffs.length ? 'diff' : 'pass', checked: out.length, hashed, sampled, differences: diffs },
  };
}

/** The sources that were scanned, with what each holds (the count the rollback check compares against). */
function sourceSummary(items) {
  /** @type {Map<string, { path: string, group: string, files: number, bytes: number }>} */
  const byRoot = new Map();
  for (const item of items) {
    const key = `${item.group}|${item.root}`;
    const row = byRoot.get(key) ?? { path: item.root, group: item.group, files: 0, bytes: 0 };
    row.files += 1;
    try { row.bytes += statSync(item.source).size; } catch { /* the source is gone: it is counted, but it has no size */ }
    byRoot.set(key, row);
  }
  return [...byRoot.values()].map((r) => ({ path: r.path, group: r.group, label: GROUPS[r.group]?.label ?? r.group, files: r.files, bytes: r.bytes }));
}

/** The local time, as it reads in a report (not UTC: the person reads their own clock). */
const stamp = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

/** Where a run's reports go: in the target home, never in the install folder. The stamp is the local time. */
function reportDir() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const mark = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  return join(TARGET_HOME, 'migration-logs', mark);
}

/** The report, as a person reads it: what was looked at, what moved, what did not, and whether it checks out. */
function reportMarkdown(report) {
  const L = [];
  L.push('# HHAIStudio 上游数据迁移报告');
  L.push('');
  L.push(`- 模式：**${report.mode === 'dry-run' ? '预演（dry-run，没有写入任何文件）' : '执行'}**`);
  L.push(`- 开始：${report.startedAt}`);
  L.push(`- 结束：${report.endedAt}（耗时 ${(report.durationMs / 1000).toFixed(1)} 秒）`);
  L.push(`- 目标目录：\`${report.target.home}\``);
  L.push(`- 开关：${report.flags.length ? report.flags.map((f) => `\`${f}\``).join('、') : '（无）'}`);
  L.push(`- 校验结论：**${report.verification.status === 'pass' ? '通过' : report.verification.status === 'plan' ? '预演（没有执行迁移，也没有做校验）' : '有差异（见下方差异清单）'}**`);
  L.push('');
  L.push('> 上游的目录一个字节都没有被改动过：迁移只复制，不删源。');
  L.push('');
  L.push('## 1. 扫描到的来源');
  L.push('');
  L.push('| 来源 | 是什么 | 文件数 | 大小 |');
  L.push('|---|---|---|---|');
  for (const s of report.sources) L.push(`| \`${s.path}\` | ${s.label} | ${s.files} | ${(s.bytes / 1024 / 1024).toFixed(2)} MB |`);
  if (!report.sources.length) L.push('| （没有扫到任何来源） | — | 0 | 0 |');
  L.push('');
  L.push('## 2. 目标路径清单');
  L.push('');
  for (const t of report.targets) L.push(`- \`${t}\``);
  L.push('');
  L.push('## 3. 结果');
  L.push('');
  const t = report.totals;
  L.push(`- 复制成功：${t.copied ?? 0}`);
  L.push(`- 已存在而跳过：${t.skipped ?? 0}`);
  L.push(`- 将要复制（预演）：${t.planned ?? 0}`);
  L.push(`- 有差异：${t.differ ?? 0}　冲突（预演中就会撞名）：${t.conflict ?? 0}`);
  L.push(`- 未能迁移（目标里没有）：${t.missing ?? 0}　打不开：${t.unreadable ?? 0}`);
  L.push('');
  for (const s of report.scripts) {
    L.push(`- ${s.name}：退出码 ${s.exitCode}${s.exitCode === 0 ? '（正常）' : '（**有问题**）'}`);
  }
  L.push('');
  if (report.differences.length) {
    L.push('## 4. 差异清单（逐条点名，没有猜测）');
    L.push('');
    for (const d of report.differences) L.push(`- [${d.status}] \`${d.source}\` → \`${d.target}\`：${d.why}`);
    L.push('');
  } else if (report.mode === 'dry-run') {
    L.push('## 4. 差异清单');
    L.push('');
    L.push('- 这次是预演：没有迁移，也没有校验；上面「将要复制」的清单就是会做的事。');
    L.push('- 没有发现冲突（目标里没有同名不同内容的东西）。');
    L.push('');
  } else {
    L.push('## 4. 差异清单');
    L.push('');
    L.push('- 没有差异：来源与目标一一对上，关键文件的字节一致，目标文件都能打开。');
    L.push('');
  }
  L.push('## 5. 校验做了什么');
  L.push('');
  if (report.mode === 'dry-run') {
    L.push('- 预演没有动任何文件，因此没有做迁移后的校验；下面记的是「将要做什么」。');
  } else {
    L.push(`- 数量对账：比对了 ${report.verification.checked} 个文件的来源与目标；`);
    L.push(`- 关键文件哈希抽样：逐字节核对了 ${report.verification.hashed} 个（film.html、.film/id、prefs.json 等一定是全量核对）；`);
    L.push(`- 其余 ${report.verification.sampled} 个没有逐字节核对，只核对了「在不在、能不能打开」——哈希按组均匀取样，不全量比对。`);
  }
  L.push('');
  L.push('## 6. 想撤回这次迁移');
  L.push('');
  L.push('- 源数据始终保留在上游的目录里，**撤回 = 删掉我们迁移出去的那一份**，上游不受任何影响。');
  L.push('- 步骤见随包的 `迁移上游数据.md` 第 7 节（那里有逐条核对的命令）。');
  L.push('- 本报告的「扫描到的来源」一节记着每个来源目录的**迁移前文件数**，撤回后照着它数一遍即可确认源没被动过。');
  L.push('');
  return `${L.join('\n')}\n`;
}

/** Write the report: the JSON for programs, the Markdown for people. Never into the install folder. */
function writeReport(report) {
  try {
    const dir = reportDir();
    mkdirSync(dir, { recursive: true });
    const jsonAt = join(dir, 'report.json');
    const mdAt = join(dir, '迁移报告.md');
    writeFileSync(jsonAt, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    writeFileSync(mdAt, reportMarkdown(report), 'utf8');
    return { dir, jsonAt, mdAt };
  } catch (e) {
    console.log(`  （报告没能写下来：${e instanceof Error ? e.message : String(e)}）`);
    return null;
  }
}

/** The report of a run: what was looked at, what moved, what did not, and whether it checks out. */
function makeReport({ mode, inspected, scripts, startedAt, startedMs, sources, notes = [] }) {
  const differences = [...inspected.diffs];
  for (const s of scripts) {
    if (s.exitCode === 0) continue;
    differences.push({ group: s.name, source: '（脚本执行）', target: '—', status: 'failed', why: `脚本退出码 ${s.exitCode}：${s.reason || '见运行输出'}` });
  }
  const endedMs = Date.now();
  const dry = mode === 'dry-run';
  return {
    tool: 'HHAIStudio 上游数据迁移',
    version: 1,
    mode,
    startedAt,
    endedAt: stamp(),
    durationMs: endedMs - startedMs,
    host: { platform: process.platform, node: process.version },
    flags: extra.filter((a) => a.startsWith('--')),
    upstream: { home: UPSTREAM_HOME, root: UPSTREAM_ROOT, library: UPSTREAM_LIBRARY, saved: UPSTREAM_SAVED },
    target: { home: TARGET_HOME },
    sources,
    targets: [...new Set(Object.values(GROUPS).map((g) => g.target()))],
    totals: inspected.totals,
    items: inspected.items,
    scripts,
    verification: {
      ...inspected.verification,
      status: differences.length ? 'diff' : dry ? 'plan' : 'pass',
      differences,
    },
    differences,
    notes,
  };
}

/** Why a script stopped: the last lines it said, in one sentence. */
function scriptReason(run) {
  const lines = run.out.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.slice(-3).join(' / ').slice(0, 400);
}

/** The projects in a library: its folders that hold a film (film.html or .film/id). */
function projectsIn(root) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .filter((d) => existsSync(join(root, d.name, 'film.html')) || existsSync(join(root, d.name, '.film', 'id')))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

/** A process that is still there? (the Studio's run lock names one) */
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === 'EPERM'; }
}

/** Is HHAIStudio running right now? (its Studio writes run.json into the release home) */
function appRunning() {
  const at = join(TARGET_HOME, 'run.json');
  try {
    const pid = JSON.parse(readFileSync(at, 'utf8')).pid ?? 0;
    return alive(pid) ? pid : 0;
  } catch {
    return 0;
  }
}

/** Run one of the migration scripts; never throws, and keeps what it said. */
function runScript(script, args) {
  try {
    const out = execFileSync(process.execPath, [script, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, out: `${out}` };
  } catch (e) {
    return { code: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

/** The totals line of the plan: "合计：待复制 N · 已有跳过 N · 冲突 N". */
function totals(out) {
  const line = out.split('\n').find((l) => l.startsWith('合计')) ?? '';
  const number = (label) => {
    const m = line.match(new RegExp(`${label}\\s*(\\d+)`));
    return m ? Number(m[1]) : 0;
  };
  return { line, copy: number('待复制'), skip: number('已有跳过'), conflict: number('冲突') };
}

/** The lines of a report that matter to a person (the results, not the whole plan). */
function resultLines(out) {
  return out.split('\n').filter((l) =>
    /project.*(would be copied|copied)|already there|is taken there by something else|was not copied|^执行完成|^合计|no project to copy/.test(l));
}

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise((resolve) => rl.question(question, (answer) => resolve(answer)));
  } finally {
    rl.close();
  }
}

function line(char = '=') {
  console.log(char.repeat(64));
}

const started = { at: stamp(), ms: Date.now() };

console.log('HHAIStudio · 上游数据迁移');
line();
console.log(`迁移工具：${HERE}`);
console.log(`上游数据：${UPSTREAM_HOME}`);
console.log(`上游项目库：${UPSTREAM_LIBRARY}`);
console.log(`导入到　：${TARGET_HOME}`);
line();

const upProjects = projectsIn(UPSTREAM_LIBRARY);
const upHome = existsSync(UPSTREAM_HOME);
const targetProjects = projectsIn(join(TARGET_HOME, 'projects'));
console.log('【自检】');
console.log(`  上游的 Studio 目录：${upHome ? '存在' : '不存在'}`);
console.log(`  上游的项目：${upProjects.length ? upProjects.join('、') : '（没有）'}`);
console.log(`  HHAIStudio 现有项目：${targetProjects.length ? targetProjects.join('、') : '（没有）'}`);

const runningPid = appRunning();
if (runningPid) {
  console.log('');
  console.log(`【注意】HHAIStudio 似乎还在运行（进程 ${runningPid}）。`);
  console.log('  建议先把它完全退出（窗口右上角 ×），否则它正在写的文件会被判为「冲突」而跳过。');
}
line();

if (!upHome && !upProjects.length) {
  console.log('');
  console.log('没有检测到上游 OpenFilm 的数据，不需要迁移。');
  console.log('（上游的目录：' + UPSTREAM_HOME + ' / ' + UPSTREAM_LIBRARY + '）');
  process.exit(0);
}

/* the two plans, printed as the scripts say them */
console.log('');
console.log('【预演：待迁清单】');
const plan1 = runScript(LIBRARY_SCRIPT, ['--dry-run', ...extra]);
console.log(plan1.out.trim());
const plan2 = runScript(DATA_SCRIPT, ['--dry-run', ...extra]);
console.log(plan2.out.trim());
line();

const work = totals(plan2.out).copy > 0 || /project[s]? would be copied/.test(plan1.out);

/* what moves, and what was already in the target before this run (for the report and the check) */
const map = buildMap();
const before = targetSnapshot();

/** Write this run's report and say where it went. */
const saveReport = (mode, inspected, scripts, notes = []) => {
  const report = makeReport({ mode, inspected, scripts, startedAt: started.at, startedMs: started.ms, sources: sourceSummary(map), notes });
  const at = writeReport(report);
  if (at) {
    console.log('');
    console.log('【报告】');
    console.log(`  摘要：${at.mdAt}`);
    console.log(`  JSON：${at.jsonAt}`);
    console.log(`  校验：${report.verification.status === 'pass' ? '通过（来源与目标一一对上，关键文件字节一致）' : report.verification.status === 'plan' ? '预演（没有执行迁移，也没有做校验）' : `有差异 ${report.differences.length} 处（报告第 4 节逐条列出了）`}`);
  }
  return report;
};

if (!work) {
  console.log('');
  console.log('没有需要迁移的内容：上游的数据已经在 HHAIStudio 的目录里了。');
  console.log('（重复运行不会产生副本，也不会覆盖任何东西。）');
  saveReport('dry-run', inspect(map, before, { dryRun: true }), [
    { name: '项目库迁移（预演）', exitCode: plan1.code, reason: '' },
    { name: '其余数据迁移（预演）', exitCode: plan2.code, reason: '' },
  ], ['没有需要迁移的内容：上游的数据已经在 HHAIStudio 的目录里了。']);
  process.exit(0);
}

if (DRY_ONLY) {
  console.log('');
  console.log('--dry-run：只做了自检，什么都没有改。');
  saveReport('dry-run', inspect(map, before, { dryRun: true }), [
    { name: '项目库迁移（预演）', exitCode: plan1.code, reason: '' },
    { name: '其余数据迁移（预演）', exitCode: plan2.code, reason: '' },
  ], ['这是预演：没有写入任何文件；报告里写的是「将要做什么」。']);
  process.exit(0);
}

if (!YES) {
  console.log('');
  const answer = await ask('确认执行迁移吗？输入 YES 继续（其它任何键取消）：');
  if (String(answer).trim().toUpperCase() !== 'YES') {
    console.log('已取消，什么都没有改动。');
    process.exit(0);
  }
}

console.log('');
console.log('【执行中】');
const run1 = runScript(LIBRARY_SCRIPT, ['--apply', ...extra]);
const run2 = runScript(DATA_SCRIPT, ['--apply', ...extra]);

const failed = [
  { name: '项目库迁移', result: run1 },
  { name: '其余数据迁移', result: run2 },
].filter((x) => x.result.code !== 0);

const scripts = [
  { name: '项目库迁移', exitCode: run1.code, reason: scriptReason(run1) },
  { name: '其余数据迁移', exitCode: run2.code, reason: scriptReason(run2) },
];

if (failed.length) {
  console.log('');
  console.log('【迁移未完成】');
  for (const f of failed) {
    console.log(`  ${f.name} 退出码 ${f.result.code}：`);
    for (const l of resultLines(f.result.out)) console.log(`    ${l}`);
    if (!resultLines(f.result.out).length) console.log(`    ${f.result.out.trim().split('\n').slice(-6).join('\n    ')}`);
  }
  console.log('');
  console.log('  没有半途残骸：脚本先写临时文件再改名，失败的文件不会写进去；已写成功的部分保留，可以重跑（重跑不会重复拷贝）。');
  console.log('  上游的数据没有被删除，可以随时重试。');
  /* a report even when it did not finish: what got in, and what did not */
  saveReport('apply', inspect(buildMap(), before), scripts, ['迁移未完成：修好原因后可以再跑一次（重跑不会重复拷贝）。']);
  process.exit(failed[0].result.code || 1);
}

const t = totals(run2.out);
console.log('');
console.log('【结果】');
for (const l of [...resultLines(run1.out), ...resultLines(run2.out)]) console.log(`  ${l}`);
console.log('');
console.log(`  导入到：${TARGET_HOME}`);
console.log(`  复制 ${t.copy} 个文件 · 跳过 ${t.skip} 个（已存在且一致） · 冲突 ${t.conflict} 个`);
if (t.conflict) {
  console.log('  冲突的文件没有被覆盖（两边内容不同，脚本不强行覆盖）：');
  for (const l of run2.out.split('\n').filter((x) => x.startsWith('   ! '))) console.log(`    ${l.trim()}`);
}
console.log('  上游的数据原样保留，没有被删除；上游应用仍可照常使用。');
/* the manifest of this run: what it copied, so it can be rolled back with it */
const manifest = run2.out.split('\n').find((l) => l.startsWith('manifest：'))?.replace(/^manifest：/, '').trim() ?? '';
if (manifest) console.log(`  清单（想撤销时用）：${manifest}`);
/* the report and the check: what landed, read from the files themselves */
saveReport('apply', inspect(buildMap(), before), scripts);
line();
console.log('现在可以打开 HHAIStudio 看结果：');
console.log('  · 项目列表里能看到迁过来的项目');
console.log('  · 设置 → 通用 → 「项目库位置」显示的是 HHAIStudio 自己的默认库');
console.log('（同一台机器上再跑一次这个入口是安全的：不会产生副本，也不会覆盖任何东西。）');
process.exit(0);
