// @ts-check
/**
 * The work folders a generation task uses: the normalized sample the engine reads, the file it writes, the report it
 * leaves behind. Nothing of this belongs to the person — it is scratch space, and it goes away when the task is done.
 *
 *   <work root>/<kind>-<stamp>-<pid>-<rand>/
 *     .owner      the process that owns it (its pid), so a leftover can be told from a running one
 *
 * **Nothing is left behind.** A task that ends, is cancelled or fails removes its own folder (`withWorkDir`), and
 * what a killed process could not remove is picked up later: `cleanStaleWorkDirs()` looks at the `.owner` file, and a
 * folder whose owner is gone (the pid is not running any more) is removed. It is called when the app starts, so a
 * machine that was switched off in the middle of a task cleans itself the next time it is opened. A folder that is
 * still owned by a running process is left alone, and a folder older than `maxAgeMs` with no owner is removed too
 * (a task that was killed between making the folder and writing the owner file).
 *
 * The work root is `OPENFILM_AUDIO_WORK`, else the temp folder of this machine (`%TEMP%\hhai-audio`). It is **not**
 * inside HHAIStudio's home: the person's home holds their work, not the engine's scratch.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

/** Where the scratch lives. Not in the person's home: it is the engine's, and it is thrown away. */
export const workRoot = () => (process.env.OPENFILM_AUDIO_WORK ?? '').trim() || join(tmpdir(), 'hhai-audio');

/** A folder older than this with nobody owning it is a leftover: gone. */
export const STALE_MS = 6 * 60 * 60 * 1000;

/** Whether a process is still running. @param {number} pid */
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return /** @type {{ code?: string }} */ (e)?.code === 'EPERM'; }
}

/**
 * A new work folder, with its owner written down.
 * @param {string} [kind] what it is for (`sample`, `clone`, `generate`, ...)
 * @param {{ root?: string }} [options]
 * @returns {string}
 */
export function makeWorkDir(kind = 'task', { root = workRoot() } = {}) {
  mkdirSync(root, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const at = mkdtempSync(join(root, `${kind}-${stamp}-`));
  writeFileSync(join(at, '.owner'), `${process.pid}\n`, 'utf8');
  return at;
}

/**
 * Whether a folder is one of ours to remove (inside the work root, and named like a work folder).
 * @param {string} dir
 * @param {{ root?: string }} [options]
 */
export function isWorkDir(dir, { root = workRoot() } = {}) {
  const base = resolve(root);
  const at = resolve(dir);
  if (!at.startsWith(base + sep)) return false;
  const name = at.slice(base.length + 1);
  return name.length > 0 && !name.includes(sep);
}

/**
 * Remove one work folder. Only ever a folder inside the work root.
 * @param {string} dir
 * @param {{ root?: string }} [options]
 * @returns {boolean}
 */
export function cleanWorkDir(dir, { root = workRoot() } = {}) {
  if (!isWorkDir(dir, { root })) return false;
  rmSync(dir, { recursive: true, force: true });
  return true;
}

/**
 * What a leftover folder is: whose it was, and whether that one is still running.
 * @param {string} dir
 * @returns {{ owner: number | null, alive: boolean, ageMs: number }}
 */
export function workDirOwner(dir) {
  let owner = null;
  try {
    const raw = readFileSync(join(dir, '.owner'), 'utf8').trim();
    const n = Number(raw);
    if (Number.isInteger(n) && n > 0) owner = n;
  } catch { /* no owner file */ }
  let ageMs = 0;
  /* 文件系统记的时间戳比 Date.now() 细（NTFS 到 100 纳秒），刚建的目录算出负数是常事。
     负数一律当 0（就是刚建的）：否则一个"比 0 还新"的目录会被当成旧的扫掉，而时钟往前跳过的目录反而永远扫不掉。 */
  try { ageMs = Math.max(0, Date.now() - statSync(dir).mtimeMs); } catch { /* gone */ }
  return { owner, alive: owner !== null ? alive(owner) : false, ageMs };
}

/**
 * Remove the folders a killed process left behind: the ones whose owner is gone, and the ones nobody owns that are
 * older than `maxAgeMs`. What a running process owns is left alone.
 * @param {{ root?: string, maxAgeMs?: number }} [options]
 * @returns {string[]} the folders that were removed
 */
export function cleanStaleWorkDirs({ root = workRoot(), maxAgeMs = STALE_MS } = {}) {
  let names = [];
  try { names = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
  const removed = [];
  for (const name of names) {
    const at = join(root, name);
    const { owner, alive: running, ageMs } = workDirOwner(at);
    if (running) continue;
    if (owner === null && ageMs < maxAgeMs) continue;
    try {
      rmSync(at, { recursive: true, force: true });
      removed.push(at);
    } catch { /* still busy; it goes next time */ }
  }
  return removed;
}

/**
 * Run a task in its own work folder, and take the folder away afterwards — whether it ended, failed or was cancelled.
 * @template T
 * @param {string} kind
 * @param {(dir: string) => Promise<T> | T} body
 * @param {{ root?: string }} [options]
 * @returns {Promise<T>}
 */
export async function withWorkDir(kind, body, { root = workRoot() } = {}) {
  const dir = makeWorkDir(kind, { root });
  try {
    return await body(dir);
  } finally {
    try { cleanWorkDir(dir, { root }); } catch { /* it goes with the next sweep */ }
  }
}

/**
 * The work folders that are there right now, and who owns them (for the log and for the doctor).
 * @param {{ root?: string }} [options]
 */
export function workDirs({ root = workRoot() } = {}) {
  let names = [];
  try { names = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
  return names.map((name) => {
    const at = join(root, name);
    const { owner, alive: running, ageMs } = workDirOwner(at);
    return { dir: at, owner, running, ageMs };
  });
}

/** Whether the work root is there at all (the doctor asks). @param {{ root?: string }} [options] */
export const workRootExists = ({ root = workRoot() } = {}) => existsSync(root);
