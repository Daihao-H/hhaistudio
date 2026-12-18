/**
 * Work-dir guard for scripts/release.mjs.
 *
 * No build may ever wipe an existing directory again: an explicit --work-dir is accepted only when it is an
 * absolute, non-existing, non-redirected path outside the repository (or a fresh direct child of
 * apps/desktop/.release/builds), and without a --work-dir the build atomically creates a brand new unique folder
 * under apps/desktop/.release/builds. Every invalid form fails before any write or packaging step.
 */
import { lstatSync, mkdirSync, mkdtempSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';

export class WorkDirError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WorkDirError';
  }
}

const lower = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
const inside = (parent, child) => {
  const rel = relative(resolve(parent), resolve(child));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};
const equalsOrInside = (parent, child) => lower(resolve(parent)) === lower(resolve(child)) || inside(parent, child);

function statOrNull(target) {
  try { return lstatSync(target); } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }
}

function assertNoRedirect(target) {
  if (statOrNull(target)) throw new WorkDirError(`work dir already exists: ${target}`);
  let current = dirname(resolve(target));
  for (;;) {
    const st = statOrNull(current);
    if (st) {
      /* lstat on Windows reports junctions/symlinks with isSymbolicLink(); comparing realpath strings here would
         wrongly refuse legitimate 8.3 short names (ADMINI~1 vs Administrator). */
      if (st.isSymbolicLink()) throw new WorkDirError(`redirectable/symlink path refused: ${current}`);
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

export function parseWorkDirArg(argv) {
  const hits = argv.filter((arg) => arg === '--work-dir' || arg.startsWith('--work-dir='));
  if (hits.length === 0) return { mode: 'auto' };
  if (hits.length > 1) throw new WorkDirError('duplicate --work-dir arguments refused');
  const hit = hits[0];
  if (hit === '--work-dir') throw new WorkDirError('--work-dir needs --work-dir=<absolute path>; split arguments refused');
  const raw = hit.slice('--work-dir='.length);
  if (!raw || !raw.trim()) throw new WorkDirError('empty --work-dir refused');
  if (raw !== raw.trim()) throw new WorkDirError('--work-dir must not have surrounding whitespace');
  if (!isAbsolute(raw)) throw new WorkDirError('--work-dir must be an absolute path');
  if (raw.split(/[\\/]+/).includes('..')) throw new WorkDirError('path traversal (..) in --work-dir refused');
  if (raw.includes(String.fromCharCode(0))) throw new WorkDirError('NUL byte in --work-dir refused');
  return { mode: 'explicit', path: resolve(raw) };
}

function validateExplicit(target, ctx) {
  const repo = resolve(ctx.repoRoot);
  const desktop = resolve(ctx.desktop);
  const home = resolve(ctx.home ?? homedir());
  const buildsRoot = join(desktop, '.release', 'builds');
  const root = parse(target).root;
  if (lower(resolve(target)) === lower(resolve(root))) throw new WorkDirError('filesystem root refused');
  if (equalsOrInside(target, repo)) throw new WorkDirError('work dir must not contain the repository');
  if (equalsOrInside(target, home)) throw new WorkDirError('work dir must not contain the home directory');
  if (lower(target) === lower(repo)) throw new WorkDirError('repository root refused');
  if (inside(repo, target)) {
    const managed = lower(dirname(target)) === lower(buildsRoot) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(basename(target));
    if (!managed) throw new WorkDirError('inside the repository only a fresh child of apps/desktop/.release/builds is allowed');
  }
  const protectedUserDirs = [
    join(home, '.hhai-studio'),
    join(home, 'AppData', 'Roaming', 'HHAIStudio'),
    join(home, 'AppData', 'Local', 'HHAIStudio'),
    join(home, 'AppData', 'Local', 'Programs'),
    join(home, 'Desktop'), join(home, 'Documents'), join(home, 'Downloads'),
    join(home, 'Pictures'), join(home, 'Videos'), join(home, 'Music'),
  ];
  for (const dir of protectedUserDirs) {
    if (equalsOrInside(dir, target)) throw new WorkDirError(`protected user path refused: ${dir}`);
  }
  if (process.platform === 'win32' && /^[a-z]:\\(windows|program files|program files \(x86\)|programdata)(\\|$)/i.test(target)) {
    throw new WorkDirError('system directory refused');
  }
  assertNoRedirect(target);
  return { buildsRoot, managedParent: lower(dirname(target)) === lower(buildsRoot) };
}

function ensureControlledParent(parent, parentOfParent) {
  const outer = statOrNull(parentOfParent);
  if (!outer || !outer.isDirectory() || outer.isSymbolicLink()) {
    throw new WorkDirError(`controlled parent is missing or not a real directory: ${parentOfParent}`);
  }
  let st = statOrNull(parent);
  if (!st) { mkdirSync(parent); st = statOrNull(parent); }
  if (!st || !st.isDirectory() || st.isSymbolicLink()) throw new WorkDirError(`controlled parent is not a real directory: ${parent}`);
}

export function prepareWorkDir(argv, ctx) {
  const parsed = parseWorkDirArg(argv);
  if (parsed.mode === 'auto') {
    const buildsRoot = join(resolve(ctx.desktop), '.release', 'builds');
    ensureControlledParent(buildsRoot, dirname(buildsRoot));
    const work = mkdtempSync(join(buildsRoot, 'build-'));
    return { work, explicit: false };
  }
  const check = validateExplicit(parsed.path, ctx);
  if (check.managedParent) {
    ensureControlledParent(check.buildsRoot, dirname(check.buildsRoot));
  } else {
    const parent = dirname(parsed.path);
    const st = statOrNull(parent);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) throw new WorkDirError(`parent directory must exist and be a real directory: ${parent}`);
  }
  try {
    mkdirSync(parsed.path);
  } catch (error) {
    if (error && error.code === 'EEXIST') throw new WorkDirError(`work dir already exists or was claimed concurrently: ${parsed.path}`);
    throw new WorkDirError(`cannot create work dir: ${error.message}`);
  }
  return { work: parsed.path, explicit: true };
}
