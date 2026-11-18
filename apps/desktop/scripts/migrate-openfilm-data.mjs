#!/usr/bin/env node
/**
 * One-time migration of an upstream OpenFilm's data into HHAIStudio's own (~/.hhai-studio), so a person who already
 * used the upstream keeps their projects, their saved clips and their settings after switching to HHAIStudio.
 *
 * What moves (and where it lands):
 *
 *   · the settings   ~/.openfilm/prefs.json              → ~/.hhai-studio/prefs.json
 *                    (a `projectsFolder` in it is taken out: the library is HHAIStudio's own default afterwards)
 *   · the run lock   ~/.openfilm/run.json                → ~/.hhai-studio/run.json   (only when its process is gone:
 *                                                              a live upstream Studio must not be taken over)
 *   · the projects   ~/Videos/OpenFilm/Projects/*         → ~/.hhai-studio/projects/*
 *                    <this repo>/projects/*               → ~/.hhai-studio/projects/*
 *   · the saved      ~/Videos/OpenFilm/Saved/*            → ~/.hhai-studio/Saved/*
 *   · the exports    ~/.openfilm/exports/*               → ~/.hhai-studio/exports/*
 *   · the skills     ~/.openfilm/skills/*                → ~/.hhai-studio/Skills/*        (--skills)
 *   · the credentials ~/.openfilm/providers.json          → ~/.hhai-studio/providers.json  (--keys)
 *   · the assets     ~/.openfilm/library/*               → ~/.hhai-studio/library/*       (--library-cache)
 *
 * Rules it keeps to:
 *   · dry-run by default: nothing is written unless --apply is given;
 *   · never overwrites: a target that is already there is skipped, and one that differs is reported as a conflict;
 *   · writes atomically (a .part- file, then a rename) and keeps the source's mtime;
 *   · copies only — the source is never deleted, so the upstream keeps working;
 *   · idempotent: what is already there and identical is skipped on the next run;
 *   · every run writes a manifest (JSONL) and can be rolled back with it.
 *
 * Usage:
 *   node apps/desktop/scripts/migrate-openfilm-data.mjs                      # dry-run: prints the plan
 *   node apps/desktop/scripts/migrate-openfilm-data.mjs --apply              # does it (projects, saved, exports, settings)
 *   node apps/desktop/scripts/migrate-openfilm-data.mjs --apply --skills     # and the personal skills
 *   node apps/desktop/scripts/migrate-openfilm-data.mjs --apply --keys       # and the credentials (re-sign-in is easier)
 *   node apps/desktop/scripts/migrate-openfilm-data.mjs --apply --library-cache # and the asset library (models, stickers, audio)
 *   node apps/desktop/scripts/migrate-openfilm-data.mjs --apply --target D:\\somewhere   # into another folder (a rehearsal)
 *   node apps/desktop/scripts/migrate-openfilm-data.mjs --rollback --manifest <path>
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const UPSTREAM_HOME = join(homedir(), '.openfilm');
const UPSTREAM_ROOT = join(homedir(), process.platform === 'darwin' ? 'Movies' : 'Videos', 'OpenFilm');
const UPSTREAM_PROJECTS = join(UPSTREAM_ROOT, 'Projects');
const UPSTREAM_SAVED = join(UPSTREAM_ROOT, 'Saved');
const REPO_PROJECTS = join(REPO, 'projects');

/** @param {string[]} argv */
function parseArgs(argv) {
  const flags = new Set();
  let manifest = '';
  let target = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--manifest') { manifest = argv[i + 1] ?? ''; i += 1; continue; }
    if (arg === '--target') { target = argv[i + 1] ?? ''; i += 1; continue; }
    if (arg.startsWith('--manifest=')) { manifest = arg.slice('--manifest='.length); continue; }
    if (arg.startsWith('--target=')) { target = arg.slice('--target='.length); continue; }
    if (arg.startsWith('--')) flags.add(arg);
  }
  return { flags, manifest, target };
}

const { flags, manifest: manifestArg, target: targetArg } = parseArgs(process.argv.slice(2));
/** Where the data lands: HHAIStudio's own home, unless another is named (a rehearsal). */
const HOME = targetArg ? resolve(targetArg) : join(homedir(), '.hhai-studio');
const APPLY = flags.has('--apply');
const ROLLBACK = flags.has('--rollback');

/**
 * A file's own bytes, as a digest. @param {string} file
 */
function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/**
 * A JSON file, parsed (null when there is none, or it does not read): the settings Studio keeps.
 * @param {string} file
 */
function readPrefs(file) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** @param {string} dir */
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

/** A process that is still there? (the run lock names one) */
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === 'EPERM'; }
}

/**
 * What would move, and what would not: every file with its source, its target, its size and what the run would do
 * with it (copy, skip: it is already there, conflict: it is there and differs).
 */
function buildPlan() {
  /** @type {{ group: string, source: string, target: string, size: number, sha: string, action: string, why?: string }[]} */
  const items = [];
  /** @type {string[]} */
  const notes = [];
  /** @type {string[]} */
  const highlights = [];
  let cached = 0;

  const add = (group, source, target) => {
    let size = 0;
    let sha = '';
    try { const st = statSync(source); size = st.size; sha = sha256(source); } catch { return; }
    let action = 'copy';
    let why = '';
    if (existsSync(target)) {
      let same = false;
      try { same = sha256(target) === sha; } catch { same = false; }
      action = same ? 'skip' : 'conflict';
      why = same ? 'the target already holds the same bytes' : 'the target holds something else: left alone';
    }
    items.push({ group, source, target, size, sha, action, why });
  };

  /**
   * Add a file whose bytes are not the source's own: a rewritten one (the settings, with the upstream's library
   * location taken out). Same comparison with what is already there: identical bytes are left alone, different
   * ones are a conflict and are never overwritten.
   */
  const addContent = (group, source, target, content) => {
    const sha = createHash('sha256').update(content).digest('hex');
    const size = content.length;
    let action = 'copy';
    let why = '';
    if (existsSync(target)) {
      let same = false;
      try { same = sha256(target) === sha; } catch { same = false; }
      action = same ? 'skip' : 'conflict';
      why = same ? 'the target already holds the same bytes' : 'the target holds something else: left alone';
    }
    items.push({ group, source, target, size, sha, action, why, content });
  };

  const addTree = (group, from, to) => {
    for (const file of filesUnder(from)) {
      const rel = relative(from, file);
      /* the render cache is made again when it is needed: it is not the person's work, so it stays behind */
      if (!flags.has('--with-cache') && (rel.split(/[\\/]/).includes('cache'))) {
        cached += 1;
        continue;
      }
      add(group, file, join(to, rel));
    }
  };

  /* the settings: what Studio remembers about the person. The library it may name is the upstream's own place:
     that key is taken out, so after the migration the library is HHAIStudio's default (<home>/projects) — the old
     absolute path may not even exist on the new machine, and the custom choice can be made again in the app. */
  const prefsAt = join(UPSTREAM_HOME, 'prefs.json');
  const prefs = readPrefs(prefsAt);
  const chosen = prefs && typeof prefs.projectsFolder === 'string' ? prefs.projectsFolder.trim() : '';
  if (chosen) {
    const stripped = { ...prefs };
    delete stripped.projectsFolder;
    addContent('settings', prefsAt, join(HOME, 'prefs.json'), Buffer.from(`${JSON.stringify(stripped, null, 2)}\n`, 'utf8'));
    highlights.push(`上游的项目库位置 = ${chosen}；迁移后改为 HHAIStudio 的默认库 ${join(HOME, 'projects')}（该键已从迁过去的 prefs.json 中剔除，原设置不再沿用）`);
  } else {
    add('settings', prefsAt, join(HOME, 'prefs.json'));
  }
  /* the run lock: only when the Studio it names is gone (a live one must not be taken over) */
  const runAt = join(UPSTREAM_HOME, 'run.json');
  if (existsSync(runAt)) {
    let pid = 0;
    try { pid = JSON.parse(readFileSync(runAt, 'utf8')).pid ?? 0; } catch { pid = 0; }
    if (alive(pid)) notes.push(`run.json 指向仍在运行的上游 Studio（pid ${pid}）：不迁移运行锁，否则新应用会去接管并关闭它`);
    else add('run-lock', runAt, join(HOME, 'run.json'));
  }
  /* the credentials: only when asked for */
  if (flags.has('--keys')) add('credentials', join(UPSTREAM_HOME, 'providers.json'), join(HOME, 'providers.json'));
  else notes.push('凭据（providers.json）：未纳入（需要 --keys；更简单的做法是在新应用里重新签到）');
  /* the projects: the upstream's library and the one this repo's CLI used */
  addTree('projects', UPSTREAM_PROJECTS, join(HOME, 'projects'));
  addTree('projects', REPO_PROJECTS, join(HOME, 'projects'));
  /* the saved clips and files */
  addTree('saved', UPSTREAM_SAVED, join(HOME, 'Saved'));
  /* the exports */
  addTree('exports', join(UPSTREAM_HOME, 'exports'), join(HOME, 'exports'));
  /* the personal skills */
  if (flags.has('--skills')) addTree('skills', join(UPSTREAM_HOME, 'skills'), join(HOME, 'Skills'));
  else notes.push('个人技能（~/.openfilm/skills）：未纳入（需要 --skills）');
  /* the asset library: the models, stickers and audio the app looks for in its own home (studio/server/library.mjs
     `libraryCache`, which is the shared home's `library`) */
  if (flags.has('--library-cache')) addTree('library-cache', join(UPSTREAM_HOME, 'library'), join(HOME, 'library'));
  else notes.push('素材库缓存（~/.openfilm/library：模型、贴纸、音频）：未纳入（需要 --library-cache；没有它，应用会重新下载）');

  return { items, notes, highlights, cached };
}

/** The plan as lines. */
function report(plan) {
  const lines = [];
  const groups = [...new Set(plan.items.map((i) => i.group))];
  lines.push('');
  lines.push(`HHAIStudio 数据迁移 · ${APPLY ? '执行' : '预演（dry-run，不写入任何文件）'}`);
  lines.push('='.repeat(96));
  lines.push(`源（上游）      ${UPSTREAM_HOME}`);
  lines.push(`                ${UPSTREAM_PROJECTS}`);
  lines.push(`                ${REPO_PROJECTS}`);
  lines.push(`                ${UPSTREAM_SAVED}`);
  lines.push(`目标（HHAIStudio） ${HOME}`);
  lines.push('');
  if (plan.highlights.length) {
    lines.push('注意：');
    for (const h of plan.highlights) lines.push(`   · ${h}`);
    lines.push('');
  }
  for (const group of groups) {
    const items = plan.items.filter((i) => i.group === group);
    const bytes = items.reduce((sum, i) => sum + i.size, 0);
    const counts = { copy: 0, skip: 0, conflict: 0 };
    for (const i of items) counts[i.action] += 1;
    lines.push(`【${group}】 ${items.length} 个文件 · ${(bytes / 1024 / 1024).toFixed(2)} MB · 待复制 ${counts.copy} · 已有跳过 ${counts.skip} · 冲突 ${counts.conflict}`);
    for (const item of items) {
      const mark = item.action === 'copy' ? '复制' : item.action === 'skip' ? '跳过' : '冲突';
      lines.push(`   [${mark}] ${item.source}`);
      lines.push(`          → ${item.target}`);
      if (item.content) lines.push('          （写过去的是改写后的内容：剔除了 projectsFolder）');
    }
    lines.push('');
  }
  if (plan.cached || plan.notes.length) {
    lines.push('说明：');
    if (plan.cached) lines.push(`   · 渲染缓存（.film/cache）${plan.cached} 个文件未纳入：它是算出来的，不是作品；需要一并迁移时加 --with-cache`);
    for (const note of plan.notes) lines.push(`   · ${note}`);
    lines.push('');
  }
  const toCopy = plan.items.filter((i) => i.action === 'copy');
  const conflicts = plan.items.filter((i) => i.action === 'conflict');
  lines.push(`合计：待复制 ${toCopy.length} · 已有跳过 ${plan.items.filter((i) => i.action === 'skip').length} · 冲突 ${conflicts.length}`);
  if (conflicts.length) {
    lines.push('冲突清单（不会覆盖，需要人工处理）：');
    for (const c of conflicts) lines.push(`   ! ${c.target}`);
  }
  if (!APPLY) {
    lines.push('');
    lines.push('这是预演：没有写入任何文件。确认无误后加上 --apply 执行。');
  }
  lines.push('');
  return lines.join('\n');
}

/** Copy one file, atomically, keeping its mtime. A rewritten one (the settings) is written as it is. */
function copyOne(item) {
  mkdirSync(dirname(item.target), { recursive: true });
  const part = `${item.target}.part-${randomUUID()}`;
  if (item.content) writeFileSync(part, item.content);
  else copyFileSync(item.source, part);
  try {
    const st = statSync(item.source);
    utimesSync(part, st.atime, st.mtime);
  } catch { /* the source is gone: the copy keeps the time of the write */ }
  renameSync(part, item.target);
}

/** A manifest of what a run did, to roll it back with. */
function manifestPath() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = join(HOME, 'migration', stamp);
  mkdirSync(dir, { recursive: true });
  return join(dir, 'manifest.jsonl');
}

/** Put back what a run copied: only what it created, and only if it is untouched since. */
function rollback(manifest) {
  if (!manifest || !existsSync(manifest)) {
    console.error(`找不到 manifest：${manifest || '(未给 --manifest)'}`);
    return 1;
  }
  const lines = readFileSync(manifest, 'utf8').split('\n').filter(Boolean);
  let removed = 0;
  let kept = 0;
  for (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.action !== 'copy') continue;
    if (!existsSync(entry.target)) { kept += 1; continue; }
    let same = false;
    try { same = sha256(entry.target) === entry.sha256; } catch { same = false; }
    if (!same) {
      console.log(`   跳过（已被改动）：${entry.target}`);
      kept += 1;
      continue;
    }
    rmSync(entry.target, { force: true });
    removed += 1;
    console.log(`   已移除：${entry.target}`);
  }
  console.log(`\n回滚完成：移除 ${removed} 个本次创建的文件，保留 ${kept} 个（未创建或已被改动）。`);
  return 0;
}

if (ROLLBACK) {
  console.log('HHAIStudio 数据迁移 · 回滚');
  console.log('='.repeat(96));
  process.exit(rollback(manifestArg));
}

/* stale .part- files of an interrupted run are cleaned up first */
const stale = filesUnder(HOME).filter((f) => f.includes('.part-'));
for (const file of stale) { rmSync(file, { force: true }); }

const plan = buildPlan();
console.log(report(plan));

if (!APPLY) process.exit(0);

/* apply */
const at = manifestPath();
const written = [];
let copied = 0;
let skipped = 0;
let conflicts = 0;
for (const item of plan.items) {
  if (item.action === 'skip') { skipped += 1; continue; }
  if (item.action === 'conflict') { conflicts += 1; continue; }
  copyOne(item);
  copied += 1;
  written.push(JSON.stringify({
    source: item.source, target: item.target, action: 'copy', group: item.group,
    size: item.size, sha256: item.sha, at: new Date().toISOString(),
  }));
  console.log(`   已复制 ${item.target}`);
}
writeFileSync(at, `${written.join('\n')}${written.length ? '\n' : ''}`, 'utf8');
console.log(`\n执行完成：复制 ${copied} · 已有跳过 ${skipped} · 冲突 ${conflicts}`);
console.log(`manifest：${at}`);
console.log(`回滚：node apps/desktop/scripts/migrate-openfilm-data.mjs --rollback --manifest "${at}"`);
process.exit(0);
