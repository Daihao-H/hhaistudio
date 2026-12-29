// Motion projects are part of the project, not a second file to keep: they sit in the project folder as
// `.film/motion/<id>.bae` and travel inside `.hgc` beside the timeline. BAE still needs a real path on disk, so
// this module mirrors one motion into a hidden working copy and copies it back when BAE saves. Nothing here
// knows about BAE's process; the caller starts it against `openMotion().file`.
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { motionPath, maxMotions } from './hgc-sequence.mjs';

/** A motion project never grows past the `.hgc` snapshot budget, so saving can always keep it inside Project.hgc. */
export const motionLimit = 30 * 1024 * 1024;
/** The file BAE opens inside a working copy folder. Fixed, so a stale copy is obviously the same slot. */
const workFile = 'project.bae';

const hash = (value) => createHash('sha256').update(String(value)).digest('hex');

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

/** The motion a timeline clip plays: its source is the rendered asset, so the name is the binding. */
export function motionIdOf(src) {
  const match = /(?:^|\/)assets\/motion\/([a-z0-9]{1,32})\.(?:mp4|mov|webm|m4v)$/i.exec(String(src ?? ''));
  return match ? match[1].toLowerCase() : null;
}

function checkId(id) {
  if (typeof id !== 'string' || !motionPath(`.film/motion/${id}.bae`)) throw Error('无效的动效编号');
  return id;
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

/**
 * Store bytes as the project's motion. Write-then-rename keeps a crash from leaving half a project behind, the
 * same way the timeline's own files are written.
 */
export async function writeMotion(root, id, bytes) {
  checkId(id);
  if (!(bytes instanceof Uint8Array)) throw Error('动效数据无效');
  if (bytes.length > motionLimit) throw Error('动效工程超出大小上限，请精简后再保存');
  const dir = await motionFolder(root);
  const file = join(dir, id + '.bae');
  const pending = file + '.partial';
  await writeFile(pending, bytes, { flag: 'w' });
  await rename(pending, file);
  return { id, file, bytes: bytes.length };
}

export async function removeMotion(root, id) {
  checkId(id);
  await unlink(join(root, '.film', 'motion', id + '.bae')).catch((e) => { if (e.code !== 'ENOENT') throw e; });
}

/** Keep the project's own copy as the truth: take whatever the working copy holds now. */
export async function storeFromWork(root, id, workRoot = motionWorkRoot()) {
  const work = await workPath(root, id, workRoot);
  const bytes = await readFile(work.file).catch((e) => {
    if (e.code === 'ENOENT') throw Error('动效工作副本已不存在，请重新打开');
    throw e;
  });
  return writeMotion(root, id, bytes);
}

/**
 * Give BAE a path to work on: a hidden copy of the stored project. Existing motions are mirrored verbatim, a new
 * one starts as an empty folder for BAE to create its project in. Returns the file to open.
 */
export async function openMotion(root, id, workRoot = motionWorkRoot()) {
  checkId(id);
  const { dir, file } = await workPath(root, id, workRoot);
  await mkdir(dir, { recursive: true });
  const stored = join(root, '.film', 'motion', id + '.bae');
  const info = await lstat(stored).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  if (info) {
    if (!info.isFile()) throw Error('动效文件无效');
    await copyFile(stored, file);
  }
  return { id, dir, file };
}

/** The BUILD folder must not grow without bound: drop a motion's mirror when the person leaves it for good. */
export async function discardWork(root, id, workRoot = motionWorkRoot()) {
  checkId(id);
  const { dir } = await workPath(root, id, workRoot);
  await rm(dir, { recursive: true, force: true });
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
