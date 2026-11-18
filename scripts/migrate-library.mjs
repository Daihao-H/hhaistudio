#!/usr/bin/env node
/**
 * T1 — the one-time migration of the library: the projects made under the upstream OpenFilm are copied into
 * HHAIStudio's own library (~/.hhai-studio/projects), so a person who already had films does not lose them when the
 * app is rebranded.
 *
 * The rules, which are what make this safe to run at any time:
 *   · it only copies — the upstream's folders are never moved, renamed or deleted; the person keeps the upstream app
 *     working, with its own library, beside the new one;
 *   · it is idempotent — a project that is already in the new library is left alone, so running it again changes
 *     nothing and says the same thing;
 *   · it never overwrites, and it never deletes anything of the person's: a name that is taken in the new library —
 *     by a project, or by a folder the person made themselves — is not overwritten but stepped over (the copy is
 *     given a free name beside it), and nothing already in the library is removed to make room;
 *   · a project that fails to copy (a file held by another program, a disk that is full) is reported and the rest
 *     carry on; nothing half-copied is left behind.
 *
 * Run it:  node scripts/migrate-library.mjs [--apply] [--dry-run] [--from <folder>] [--to <folder>] [--target <home>]
 *   --dry-run   say what would be copied, change nothing (the default: nothing is written without --apply)
 *   --apply     do the copy (the only way anything is written)
 *   --from      the upstream's library (else ~/Videos/OpenFilm/Projects, ~/Movies/OpenFilm/Projects on a Mac)
 *   --to        HHAIStudio's library (else ~/.hhai-studio/projects)
 *   --target    HHAIStudio's home, like the other migration script takes it: the library is <target>/projects
 *               (--to wins when both are given)
 *
 * The two scripts are run in one fixed order, the library first and the rest after:
 *   node scripts/migrate-library.mjs [--apply]
 *   node apps/desktop/scripts/migrate-openfilm-data.mjs [--apply]
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, utimesSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : '';
};

/** The upstream's own library: where its projects were made before the rebrand. */
export const upstreamLibrary = () => value('--from')
  || join(homedir(), process.platform === 'darwin' ? 'Movies' : 'Videos', 'OpenFilm', 'Projects');

/** HHAIStudio's own home: where its data lives (the other migration script takes the target the same way). */
export const ownHome = () => value('--target') || join(homedir(), '.hhai-studio');

/** HHAIStudio's own library: the one the app shows now (apps/desktop/src/flavor.mjs `LIBRARY`). */
export const ownLibrary = () => value('--to') || join(ownHome(), 'projects');

/**
 * A project's own id, read from its `.film/id` — what tells one project from another that shares its name. Null for a
 * folder that has none (a project that lost its id still holds a film).
 */
const projectId = (folder) => {
  try {
    const id = readFileSync(join(folder, '.film', 'id'), 'utf8').trim();
    return id || null;
  } catch {
    return null;
  }
};

/** Whether a folder holds a film: what makes it a project (packages/openfilm/src/locations.mjs `libraryProjects`). */
const holdsFilm = (folder) => existsSync(join(folder, 'film.html')) || existsSync(join(folder, '.film', 'id'));

/** The projects in a library: its folders that hold a film, not the hidden ones. */
export function libraryProjects(root) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && holdsFilm(join(root, d.name)))
      .map((d) => join(root, d.name));
  } catch {
    return [];
  }
}

/** The name a project takes in the new library when its own name is taken there by another project. */
const freeName = (name, taken) => {
  if (!taken.has(name.toLowerCase())) return name;
  let n = 2;
  while (taken.has(`${name} ${n}`.toLowerCase())) n++;
  return `${name} ${n}`;
};

/**
 * Copy a folder tree, file by file, keeping the source's timestamps.
 *
 * fs.cpSync is not used on purpose: on Windows it dies with a native crash (STATUS_STACK_OVERRUN, 0xC0000409)
 * as soon as a path in the tree holds a non-ASCII character — a project named in the person's own language
 * ("未命名"), an asset called "巡天遥看八千年". That is a crash of the process, not an error a try/catch can hold,
 * so the copy is done here, where every file is handled on its own and a file that cannot be read is reported.
 *
 * @param {string} from the folder to copy
 * @param {string} to where it lands
 */
function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) {
      copyTree(source, target);
    } else {
      copyFileSync(source, target);
      const st = statSync(source);
      utimesSync(target, st.atime, st.mtime);
    }
  }
  try {
    const st = statSync(from);
    utimesSync(to, st.atime, st.mtime);
  } catch { /* the folder's own timestamp is a nicety, not the point */ }
}

/**
 * Copy the projects of `from` into `to`: what each one did, and why.
 * @param {{ from?: string, to?: string, dryRun?: boolean }} [options]
 * @returns {{ copied: string[], skipped: string[], renamed: { from: string, to: string }[], failed: { folder: string, reason: string }[] }}
 */
export function migrate({ from = upstreamLibrary(), to = ownLibrary(), dryRun = false } = {}) {
  const result = { copied: [], skipped: [], renamed: [], failed: [] };
  const source = resolve(from);
  const target = resolve(to);
  if (!existsSync(source)) return result;

  /* the names and ids the new library already has, so a project of the same name is never overwritten.
     Every name in the library counts, not only the projects': a folder the person made themselves is theirs, and
     a copy that landed on it would replace it — so such a name is taken too and the copy is given another one. */
  const takenNames = new Set();
  const takenIds = new Set();
  for (const folder of libraryProjects(target)) {
    const id = projectId(folder);
    if (id) takenIds.add(id);
  }
  try {
    for (const entry of readdirSync(target, { withFileTypes: true })) {
      if (entry.name === '.migrating') continue;   /* ours: the staging folder of a run that was interrupted */
      takenNames.add(entry.name.toLowerCase());
    }
  } catch { /* the library is not there yet: nothing is taken */ }

  for (const folder of libraryProjects(source)) {
    const name = basename(folder);
    const id = projectId(folder);
    /* the same project is already there: by its id, or — for one that lost its id — by its name. Nothing to do, and
       it is never copied twice. */
    if ((id && takenIds.has(id)) || (!id && takenNames.has(name.toLowerCase()))) {
      result.skipped.push(name);
      continue;
    }
    /* the name is taken there by another project (a different one): this one is copied beside it, under a free name */
    const toName = freeName(name, takenNames);
    takenNames.add(toName.toLowerCase());
    if (id) takenIds.add(id);
    if (dryRun) {
      result.copied.push(name);
      if (toName !== name) result.renamed.push({ from: name, to: toName });
      continue;
    }
    /* copied into a folder of its own first, then moved into place: a project that fails to copy leaves nothing
       behind, and a folder already there is never half written */
    const staging = join(target, '.migrating', name);
    const at = join(target, toName);
    try {
      mkdirSync(join(target, '.migrating'), { recursive: true });
      rmSync(staging, { recursive: true, force: true });   /* our own leftover of an interrupted run */
      copyTree(folder, staging);
      /* nothing is deleted to make room: the name was chosen among everything the library holds, and if something
         is there after all, it is left alone and the copy is reported as not done */
      if (existsSync(at)) throw new Error(`${at} is there after all: it was left alone.`);
      renameSync(staging, at);
      try { rmdirSync(join(target, '.migrating')); } catch { /* other copies are still on their way */ }
      result.copied.push(name);
      if (toName !== name) result.renamed.push({ from: name, to: toName });
    } catch (e) {
      rmSync(staging, { recursive: true, force: true });
      result.failed.push({ folder: name, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}

/** Whether anything failed to copy. */
export const hasFailures = (result) => result.failed.length > 0;

/** What the script says it did, in words a person reads. */
export function report(result, { dryRun = false } = {}) {
  const lines = [];
  const verb = dryRun ? 'would be copied' : 'copied';
  const { copied, skipped, renamed, failed } = result;
  if (copied.length) lines.push(`${copied.length} project${copied.length === 1 ? '' : 's'} ${verb}: ${copied.join(', ')}`);
  else lines.push('no project to copy');
  if (skipped.length) lines.push(`${skipped.length} already there, left alone: ${skipped.join(', ')}`);
  for (const r of renamed) lines.push(`  “${r.from}” is taken there by something else, so it was copied as “${r.to}”`);
  if (failed.length) for (const f of failed) lines.push(`  “${f.folder}” was not copied: ${f.reason}`);
  lines.push('the upstream’s own folders were not changed');
  return lines;
}

/* run it: node scripts/migrate-library.mjs */
if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/migrate-library.mjs')) {
  /* the safe default, the same as the other migration script: nothing is written without --apply.
     --dry-run is still accepted and means the same thing. */
  const dryRun = !flag('--apply');
  const from = upstreamLibrary();
  const to = ownLibrary();
  if (!existsSync(from)) {
    console.log(`There is no upstream library at ${from}: nothing to migrate.`);
    process.exit(0);
  }
  console.log(dryRun ? 'Dry run — nothing is copied (add --apply to do it):' : 'Migrating the library…');
  console.log(`  from: ${realpathSync(from)}`);
  console.log(`  to:   ${to}`);
  const result = migrate({ from, to, dryRun });
  for (const line of report(result, { dryRun })) console.log(line);
  if (hasFailures(result)) process.exitCode = 1;
}
