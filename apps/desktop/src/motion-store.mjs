// Motion projects are part of the project, not a second file to keep: they sit in the project folder as
// `.film/motion/<id>.bae` and travel inside `.hgc` beside the timeline. BAE still needs a real path on disk, so
// this module mirrors one motion into a hidden working copy and copies it back when BAE saves. Nothing here
// knows about BAE's process; the caller starts it against `openMotion().file`.
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { motionPath, maxMotions } from './hgc-sequence.mjs';

/** Shared clip-source matcher (same module the UI imports). */
export { motionIdOf } from '../../../packages/openfilm/src/motion-ref.mjs';

/** A motion project never grows past the `.hgc` snapshot budget, so saving can always keep it inside Project.hgc. */
export const motionLimit = 30 * 1024 * 1024;
/** The file BAE opens inside a working copy folder. Fixed, so a stale copy is obviously the same slot. */
const workFile = 'project.bae';
/** Records the stored `.bae` hash the work copy was last mirrored from / stored back to (draft detection). */
const baseMark = '.base-sha';

const hash = (value) => createHash('sha256').update(String(value)).digest('hex');
const bytesHash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Per-`(project, id)` promise chain: concurrent writes of one motion never interleave their temp files or renames. */
const chains = new Map();
async function withLock(root, id, run) {
  const key = (await projectKey(root)) + '\0' + id;
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(run);
  chains.set(key, next);
  try {
    return await next;
  } finally {
    if (chains.get(key) === next) chains.delete(key);
  }
}

/** Unique temp name per writer + atomic rename, so no `.partial` collision and no half-written `.bae` on crash. */
async function atomicWrite(file, bytes) {
  const tmp = `${file}.${process.pid}.${randomUUID()}.partial`;
  try {
    await writeFile(tmp, bytes, { flag: 'wx' });
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(tmp, file);
        break;
      } catch (error) {
        const code = error?.code;
        if ((code === 'EPERM' || code === 'EEXIST' || code === 'EBUSY') && attempt < 4) {
          await sleep(30 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}

const readBytesOrNull = async (path) => readFile(path).catch((e) => {
  if (e.code === 'ENOENT') return null;
  throw e;
});

async function writeBaseMark(dir, sha) {
  await atomicWrite(join(dir, baseMark), Buffer.from(sha, 'utf8'));
}

/** `%LOCALAPPDATA%\HHAIStudio\motion` — same root the desktop app keeps its own state under. */
export function motionWorkRoot() {
  const base = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
  return join(base, 'HHAIStudio', 'motion');
}

/** A fresh id for a motion nobody has saved yet: stable inside the project, lower case for the snapshot name. */
export function newMotionId() {
  return 'm' + randomUUID().replaceAll('-', '').slice(0, 16);
}

/** Where a motion's rendered picture lives once it is on the timeline: `assets/motion/<id>.mp4` in the project. */
export function motionAsset(root, id) {
  checkId(id);
  return join(root, 'assets', 'motion', id + '.mp4');
}

function checkId(id) {
  if (typeof id !== 'string' || !motionPath(`.film/motion/${id}.bae`)) throw Error('无效的动效编号');
}

/** The project folder's motion directory, created on demand. */
export async function motionFolder(root) {
  const dir = join(root, '.film', 'motion');
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Every motion stored in the project, newest first. Cheap: directory listing plus sizes, no file bodies. */
export async function listMotions(root) {
  const dir = join(root, '.film', 'motion');
  const folder = await lstat(dir).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  if (!folder) return [];
  if (!folder.isDirectory()) throw Error('动效目录无效');
  const names = (await readdir(dir)).filter((name) => motionPath(`.film/motion/${name}`));
  if (names.length > maxMotions) throw Error('动效数量超出限制');
  const items = [];
  for (const name of names) {
    const info = await stat(join(dir, name)).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    if (!info?.isFile()) continue;
    items.push({ id: name.slice(0, -4), bytes: info.size, at: info.mtime.toISOString() });
  }
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** Read one stored motion. Refuses anything that is not a plain file inside the project's own folder. */
export async function readMotion(root, id) {
  checkId(id);
  const file = join(root, '.film', 'motion', id + '.bae');
  const info = await lstat(file);
  if (!info.isFile()) throw Error('动效文件无效');
  if (info.size > motionLimit) throw Error('动效工程超出大小上限，请精简后再保存');
  return readFile(file);
}

/** Locked body of writeMotion: call only inside `withLock` (or via writeMotion). */
async function writeMotionInner(root, id, bytes) {
  checkId(id);
  if (!(bytes instanceof Uint8Array)) throw Error('动效数据无效');
  if (bytes.length > motionLimit) throw Error('动效工程超出大小上限，请精简后再保存');
  const dir = await motionFolder(root);
  const file = join(dir, id + '.bae');
  await atomicWrite(file, bytes);
  return { id, file, bytes: bytes.length };
}

/**
 * Store bytes as the project's motion. Serialised per `(project, id)` and written via a unique temp file, so
 * concurrent saves commit cleanly in order instead of fighting over one `.partial`.
 */
export async function writeMotion(root, id, bytes) {
  return withLock(root, id, () => writeMotionInner(root, id, bytes));
}

async function workPath(root, id, workRoot) {
  checkId(id);
  const key = hash(await projectKey(root)).slice(0, 20);
  const dir = join(workRoot, key, id);
  return { dir, file: join(dir, workFile) };
}

/** The project's real path, so two spellings of one folder share a mirror instead of clobbering each other. */
async function projectKey(root) {
  const real = await realpath(root).catch(() => String(root));
  return real.toLowerCase();
}

/**
 * Save a motion's work copy back into the project (`storeFromWork` is the only way work flows back to stored).
 * The whole read-work → write-stored step holds the per-motion lock, and `base-sha` advances on success only,
 * so a failed write never marks dirty work as clean.
 */
export async function storeFromWork(root, id, workRoot = motionWorkRoot(), opts = {}) {
  return withLock(root, id, async () => {
    const work = await workPath(root, id, workRoot);
    const bytes = await readBytesOrNull(work.file);
    if (!bytes) throw Error('动效工作副本已不存在，请重新打开');
    const storedPath = join(root, '.film', 'motion', id + '.bae');
    const currentStored = await readBytesOrNull(storedPath);
    const currentSha = currentStored ? bytesHash(currentStored) : null;
    const expectedBase = opts.expectedBaseSha !== undefined && opts.expectedBaseSha !== null && opts.expectedBaseSha !== '' ? String(opts.expectedBaseSha) : null;
    /* #03 基线条件写：镜像打开之后工程里的 .bae 被别处改过（恢复版本 / 另一处写入），拒绝让旧基线的同步盲盖过去。
       用户看过冲突提示后显式点重试（force:true）才允许以当前草稿为准覆盖。 */
    if (opts.force !== true && expectedBase !== null && currentSha !== expectedBase) {
      throw Object.assign(Error('工程里的动效存档已被别处更新，本次旧同步未覆盖；未同步草稿已保留在工作副本，确认后点「重试」以当前草稿为准覆盖'), { code: 'MOTION_BASE_CHANGED' });
    }
    const stored = await writeMotionInner(root, id, bytes);
    const sha = bytesHash(bytes);
    await writeBaseMark(work.dir, sha);
    return { ...stored, baseSha: sha };
  });
}

/**
 * Give BAE a path to work on: the hidden working copy of the stored project.
 *
 * Never silently clobbers a newer, unsynced working copy: if `project.bae` differs from both the stored
 * `.bae` and the last synced baseline (`base-sha`), it is kept on disk and reported as `recovered: true`
 * (`state: 'unsynced-work'`) so the user can keep editing, store it, or explicitly pass `{ overwrite: true }`.
 * Pass `{ overwrite: true }` only for an explicit user-confirmed restore/discard of the draft.
 */
export async function openMotion(root, id, workRoot = motionWorkRoot(), opts = {}) {
  checkId(id);
  const work = await workPath(root, id, workRoot);
  await mkdir(work.dir, { recursive: true });
  return withLock(root, id, async () => {
    const stored = join(root, '.film', 'motion', id + '.bae');
    const storedBytes = await readBytesOrNull(stored);
    const workBytes = await readBytesOrNull(work.file);
    const markRaw = await readFile(join(work.dir, baseMark), 'utf8').catch((e) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    const mark = markRaw?.trim() || null;

    const putStored = async (bytes) => {
      await atomicWrite(work.file, bytes);
      await writeBaseMark(work.dir, bytesHash(bytes));
    };

    if (opts.overwrite === true) {
      if (storedBytes) {
        await putStored(storedBytes);
        return { id, dir: work.dir, file: work.file, state: 'overwritten', recovered: false, baseSha: bytesHash(storedBytes) };
      }
      return { id, dir: work.dir, file: work.file, state: 'empty', recovered: false, baseSha: null };
    }

    if (!workBytes) {
      if (storedBytes) {
        await putStored(storedBytes);
        return { id, dir: work.dir, file: work.file, state: 'created', recovered: false, baseSha: bytesHash(storedBytes) };
      }
      return { id, dir: work.dir, file: work.file, state: 'empty', recovered: false, baseSha: null };
    }

    const workSha = bytesHash(workBytes);
    if (!storedBytes) {
      // Stored copy was removed behind our back: the work copy may be the only surviving draft — keep it.
      return { id, dir: work.dir, file: work.file, state: 'work-only', recovered: true, pendingWork: true, baseSha: null };
    }
    const storedSha = bytesHash(storedBytes);
    if (workSha === storedSha) {
      if (mark !== storedSha) await writeBaseMark(work.dir, storedSha);
      return { id, dir: work.dir, file: work.file, state: 'clean', recovered: false, baseSha: storedSha };
    }
    if (mark && workSha === mark) {
      // Work copy is just an untouched mirror of an older stored version — safe to refresh.
      await putStored(storedBytes);
      return { id, dir: work.dir, file: work.file, state: 'refreshed', recovered: false, baseSha: storedSha };
    }
    // Work copy differs from baseline: unsynced edits (or legacy unknown baseline). Preserve, never clobber.
    return { id, dir: work.dir, file: work.file, state: 'unsynced-work', recovered: true, pendingWork: true, baseSha: storedSha };
  });
}

/**
 * Remove a motion from the project (`removeMotion` ≠ `discardWork`):
 * - deletes `.film/motion/<id>.bae` from the project;
 * - moves the active working copy aside to `removed-<timestamp>.bae` (keeps bytes recoverable on disk if they
 *   were unsynced, while guaranteeing a later `openMotion` of the same id cannot silently read the old draft).
 * Idempotent: removing a motion twice is harmless.
 */
export async function removeMotion(root, id, workRoot = motionWorkRoot()) {
  checkId(id);
  return withLock(root, id, async () => {
    await unlink(join(root, '.film', 'motion', id + '.bae')).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    const work = await workPath(root, id, workRoot);
    const workInfo = await lstat(work.file).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
    if (workInfo?.isFile()) {
      await rename(work.file, join(work.dir, `removed-${Date.now()}-${randomUUID().slice(0, 6)}.bae`)).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      });
    }
    await rm(join(work.dir, baseMark), { force: true }).catch(() => {});
  });
}

/** Explicitly discard the working copy of a motion (user chose to throw away unsynced edits). */
export async function discardWork(root, id, workRoot = motionWorkRoot()) {
  checkId(id);
  return withLock(root, id, async () => {
    const work = await workPath(root, id, workRoot);
    await rm(work.dir, { recursive: true, force: true });
  });
}
