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
 * 用法：
 *   node migrate-t1.mjs            交互：自检 → 确认 → 执行 → 摘要
 *   node migrate-t1.mjs --yes      不询问，直接执行（给自动化用）
 *   node migrate-t1.mjs --dry-run  只做自检，不询问也不执行
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const LIBRARY_SCRIPT = join(HERE, 'migrate-library.mjs');
const DATA_SCRIPT = join(HERE, 'migrate-openfilm-data.mjs');

const HOME = homedir();
const UPSTREAM_HOME = join(HOME, '.openfilm');
const UPSTREAM_LIBRARY = join(HOME, platform === 'darwin' ? 'Movies' : 'Videos', 'OpenFilm', 'Projects');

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
if (!work) {
  console.log('');
  console.log('没有需要迁移的内容：上游的数据已经在 HHAIStudio 的目录里了。');
  console.log('（重复运行不会产生副本，也不会覆盖任何东西。）');
  process.exit(0);
}

if (DRY_ONLY) {
  console.log('');
  console.log('--dry-run：只做了自检，什么都没有改。');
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
line();
console.log('现在可以打开 HHAIStudio 看结果：');
console.log('  · 项目列表里能看到迁过来的项目');
console.log('  · 设置 → 通用 → 「项目库位置」显示的是 HHAIStudio 自己的默认库');
console.log('（同一台机器上再跑一次这个入口是安全的：不会产生副本，也不会覆盖任何东西。）');
process.exit(0);
