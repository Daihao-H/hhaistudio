/**
 * Eagle `.library` reader.
 *
 * Eagle keeps its own index in `<library>/metadata.json`. A real library stores
 * one item per `images/<id>.info/metadata.json`; an exported/simple library may
 * put the item array straight into the root metadata. Audio files usually sit
 * beside their `.info` metadata. This module only reads: HHAIStudio never edits
 * an Eagle library, so opening one cannot disturb the user's Eagle app.
 */
import fs from 'node:fs';
import path from 'node:path';

const AUDIO_EXTENSIONS = new Set(['wav', 'mp3', 'flac', 'aac', 'm4a', 'ogg', 'oga', 'opus', 'aiff', 'aif', 'wma']);

/** Signed by the files that can change a library's contents; see `scanEagleLibraryCached`. */
function cacheStamp(root) {
  const one = (file) => {
    try {
      const st = fs.statSync(file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return '-';
    }
  };
  return [one(path.join(root, 'metadata.json')), one(path.join(root, 'folders.json')), one(path.join(root, 'images'))].join('|');
}

/**
 * Eagle's own folders can hold tens of thousands of `.info/metadata.json`
 * files. A library tree is opened more than once (scan, folder rail, retry),
 * so keep the last read for a short while keyed by root metadata / images dir /
 * data.folders.json mtime. 30 s also catches item metadata edits, which do not
 * change the library root's own mtime.
 */
const scanCache = new Map();

export function scanEagleLibraryCached(library, { maxAgeMs = 30_000 } = {}) {
  const root = path.resolve(library);
  const stamp = cacheStamp(root);
  const held = scanCache.get(root);
  if (held && held.stamp === stamp && Date.now() - held.at <= maxAgeMs) return held.value;
  const value = scanEagleLibrary(root);
  scanCache.set(root, { stamp, at: Date.now(), value });
  return value;
}

export function invalidateEagleLibraryCache(library) {
  scanCache.delete(path.resolve(library));
}

const forward = (value) => String(value ?? '').replace(/\\/g, '/');
const isAudio = (ext) => AUDIO_EXTENSIONS.has(String(ext ?? '').trim().replace(/^\./, '').toLowerCase());

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** A `.library` folder is one whose root carries Eagle's metadata.json. */
export function isEagleLibrary(dir) {
  try {
    if (!fs.statSync(dir).isDirectory()) return false;
  } catch {
    return false;
  }
  return fs.existsSync(path.join(dir, 'metadata.json'));
}

/**
 * Expand Eagle's folder tree into `id -> full path` plus the whole flat list,
 * ancestors included. A nameless node never makes a path, but its children do.
 */
function folderMaps(nodes) {
  const byId = new Map();
  const leaves = new Map();
  const all = [];
  const walk = (list, parent) => {
    for (const node of Array.isArray(list) ? list : []) {
      const name = String(node?.name ?? '').trim();
      const full = !name ? parent : parent ? `${parent}/${name}` : name;
      if (name) {
        if (node.id != null) {
          byId.set(String(node.id), full);
          leaves.set(String(node.id), name);
        }
        all.push(full);
      }
      walk(node?.children, full);
    }
  };
  walk(nodes, '');
  return { byId, leaves, all: [...new Set(all)] };
}

function folderDefinitions(library, libraryMeta) {
  let nodes = Array.isArray(libraryMeta?.folders) ? libraryMeta.folders : null;
  if (!nodes?.length) {
    const fallback = readJson(path.join(library, 'folders.json'));
    // folders.json is normally the same tree array; tolerate `{ folders: [...] }`.
    nodes = Array.isArray(fallback) ? fallback : Array.isArray(fallback?.folders) ? fallback.folders : [];
  }
  return folderMaps(nodes);
}

/**
 * Just the category tree — `metadata.json` is a few hundred KB and lists every
 * folder, while each asset has its own metadata file. The rail only needs the
 * tree, so opening a 60k-item library must not read 60k item files.
 */
export function readEagleFolders(library) {
  const root = path.resolve(library);
  const rootMeta = readJson(path.join(root, 'metadata.json'));
  if (rootMeta == null) throw new Error(`不是 Eagle 素材库（缺少 metadata.json）：${root}`);
  return folderDefinitions(root, rootMeta).all;
}

/** Find one audio file inside an item's `.info` directory. */
function audioInInfoDir(dir, declaredExt, preferredName) {
  const wantedExt = String(declaredExt ?? '').trim().replace(/^\./, '').toLowerCase();
  const preferred = String(preferredName ?? '').trim();
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return '';
  }
  const files = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('._')).map((entry) => entry.name);
  if (preferred) {
    for (const ext of wantedExt ? [wantedExt] : [...AUDIO_EXTENSIONS]) {
      const hit = files.find((name) => name.toLowerCase() === `${preferred}.${ext}`.toLowerCase());
      if (hit) return path.join(dir, hit);
    }
  }
  const declared = files.find((name) => path.extname(name).slice(1).toLowerCase() === wantedExt && isAudio(wantedExt));
  if (declared) return path.join(dir, declared);
  const any = files.find((name) => isAudio(path.extname(name).slice(1)));
  return any ? path.join(dir, any) : '';
}

function itemsInInfoDirs(library) {
  const images = path.join(library, 'images');
  let entries;
  try {
    entries = fs.readdirSync(images, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const infoDir = path.join(images, entry.name);
    const item = readJson(path.join(infoDir, 'metadata.json'));
    if (!item || typeof item !== 'object' || item.isDeleted) continue;
    const ext = String(item.ext ?? '').trim().replace(/^\./, '').toLowerCase();
    if (!isAudio(ext)) continue;
    const audio = audioInInfoDir(infoDir, ext, item.name);
    if (audio) found.push({ item, file: audio });
  }
  return found;
}

function itemPathFrom(arrayItem, library) {
  const declaredExt = String(arrayItem?.ext ?? '').trim().replace(/^\./, '').toLowerCase();
  if (!isAudio(declaredExt)) return '';
  const declared = typeof arrayItem?.path === 'string' ? arrayItem.path.trim() : '';
  if (declared) {
    const at = path.isAbsolute(declared) ? declared : path.join(library, declared);
    try {
      if (fs.statSync(at).isFile()) return at;
    } catch { /* fall through to Eagle's by-id layout */ }
  }
  const id = String(arrayItem?.id ?? '').trim();
  const ext = String(arrayItem?.ext ?? '').trim().replace(/^\./, '').toLowerCase();
  if (!id || !isAudio(ext)) return '';
  for (const dir of [path.join(library, 'images', `${id}.info`), path.join(library, 'images'), path.join(library, 'files'), library]) {
    const near = audioInInfoDir(dir, ext, arrayItem?.name);
    if (near) return near;
    const exact = path.join(dir, `${id}.${ext}`);
    try { if (fs.statSync(exact).isFile()) return exact; } catch { /* next */ }
  }
  return '';
}

/**
 * Make one logical category in an Eagle library. `.library` stores categories
 * as ids in `metadata.json`, not as disk folders; writing a real directory there
 * would never appear in Eagle. Used only when the person explicitly asks for a
 * new folder in an Eagle root.
 */
export function createEagleFolder(library, relPath) {
  const root = path.resolve(library);
  const metaFile = path.join(root, 'metadata.json');
  const meta = readJson(metaFile);
  if (!meta || Array.isArray(meta) || typeof meta !== 'object') {
    throw new Error('这个 Eagle 库的 metadata.json 是导出格式，不能在其中新建文件夹');
  }
  const segments = String(relPath ?? '').replace(/\\/g, '/').split('/').map((one) => one.trim()).filter(Boolean);
  if (!segments.length) throw new Error('文件夹名不能为空');
  if (!Array.isArray(meta.folders)) meta.folders = [];
  let level = meta.folders;
  let parent = null;
  for (let at = 0; at < segments.length; at++) {
    const segment = segments[at];
    const hit = level.find((node) => String(node?.name ?? '').trim() === segment);
    if (hit) {
      if (at === segments.length - 1) throw new Error(`文件夹已存在：${segments.join('/')}`);
      parent = hit;
      if (!Array.isArray(hit.children)) hit.children = [];
      level = hit.children;
      continue;
    }
    const created = {
      id: `hhai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: segment,
      children: [],
    };
    level.push(created);
    parent = created;
    level = created.children;
  }
  const tmp = `${metaFile}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), 'utf8');
  fs.renameSync(tmp, metaFile);
  scanCache.delete(root);
  return { folder: segments.join('/'), path: parent?.id ?? segments.join('/') };
}

function itemRow(item, file, maps, arrayLayout) {
  if (!file) return null;
  const id = String(item?.id ?? path.basename(file)).trim();
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!isAudio(ext)) return null;
  const folderIds = Array.isArray(item?.folders) ? item.folders.map(String) : [];
  const folders = folderIds.map((folderId) => maps.byId.get(folderId)).filter(Boolean);
  /* Eagle exports sometimes copy every level's name into tags; those are
     categories, not words, so drop any segment of an actual folder path. */
  const folderNames = new Set(folders.flatMap((one) => one.split('/')).filter(Boolean));
  const tags = (Array.isArray(item?.tags) ? item.tags : [])
    .map((tag) => String(tag).trim())
    .filter((tag) => tag && !folderNames.has(tag) && !folders.includes(tag));
  const rawDuration = Number(item?.duration);
  // Real Eagle metadata says seconds; the exported array format says milliseconds.
  const duration = Number.isFinite(rawDuration) && rawDuration > 0
    ? (arrayLayout ? rawDuration / 1000 : rawDuration)
    : 0;
  return {
    id,
    name: String(item?.name ?? '').trim() || path.basename(file, path.extname(file)),
    path: forward(file),
    ext,
    tags: [...new Set(tags)],
    folders: [...new Set(folders)],
    duration,
    star: Math.min(5, Math.max(0, Math.trunc(Number(item?.star) || 0))),
    annotation: String(item?.annotation ?? '').trim(),
  };
}

/**
 * Read a `.library` into sound-library rows. Folders are logical categories;
 * their ids are never exposed as physical paths, so a caller can filter by the
 * same folder strings it shows in the rail.
 *
 * @param {string} library absolute `.library` directory
 */
export function scanEagleLibrary(library) {
  const root = path.resolve(library);
  const rootMeta = readJson(path.join(root, 'metadata.json'));
  if (rootMeta == null) {
    throw new Error(`不是 Eagle 素材库（缺少 metadata.json）：${root}`);
  }
  const maps = folderDefinitions(root, rootMeta);
  const arrayLayout = Array.isArray(rootMeta);
  const raw = arrayLayout
    ? rootMeta.map((item) => ({ item, file: itemPathFrom(item, root) }))
    : itemsInInfoDirs(root);
  const items = [];
  let skipped = 0;
  for (const { item, file } of raw) {
    const row = itemRow(item, file, maps, arrayLayout);
    if (!row) { skipped += 1; continue; }
    items.push(row);
  }
  items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.path < b.path ? -1 : 1));
  return {
    library: forward(root),
    items,
    folders: maps.all,
    total: raw.length,
    audio: items.length,
    skipped,
    arrayLayout,
  };
}

function pickAudio(entries, ext, preferredName) {
  const wantedExt = String(ext ?? '').trim().replace(/^\./, '').toLowerCase();
  const preferred = String(preferredName ?? '').trim();
  const files = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('._')).map((entry) => entry.name);
  if (preferred) {
    for (const candidate of wantedExt ? [wantedExt] : [...AUDIO_EXTENSIONS]) {
      const hit = files.find((name) => name.toLowerCase() === `${preferred}.${candidate}`.toLowerCase());
      if (hit) return hit;
    }
  }
  const declared = files.find((name) => path.extname(name).slice(1).toLowerCase() === wantedExt && isAudio(wantedExt));
  if (declared) return declared;
  return files.find((name) => isAudio(path.extname(name).slice(1))) ?? '';
}

/** Fan out thousands of independent small reads, but not so wide that a spinning disk thrashes. */
async function mapLimit(list, limit, work) {
  const out = new Array(list.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(Math.max(1, limit), list.length) }, async () => {
    while (true) {
      const at = next++;
      if (at >= list.length) return;
      out[at] = await work(list[at], at);
    }
  });
  await Promise.all(lanes);
  return out;
}

/**
 * The same rows as `scanEagleLibrary`, but reading each `.info` directory and
 * its metadata.json in parallel. A 60k-item Eagle library on a local disk was
 * taking minutes serially — mostly thousands of open/read/close round trips,
 * not JSON parsing. This is the path used by the background scan/import.
 */
export async function scanEagleLibraryParallel(library, { concurrency = 32, maxAgeMs = 300_000 } = {}) {
  const root = path.resolve(library);
  const stamp = cacheStamp(root);
  const held = scanCache.get(root);
  if (held && held.stamp === stamp && Date.now() - held.at <= maxAgeMs) return held.value;
  const rootMeta = readJson(path.join(root, 'metadata.json'));
  if (rootMeta == null) throw new Error(`不是 Eagle 素材库（缺少 metadata.json）：${root}`);
  if (Array.isArray(rootMeta)) {
    const value = scanEagleLibrary(root);
    scanCache.set(root, { stamp, at: Date.now(), value });
    return value;
  }
  const maps = folderDefinitions(root, rootMeta);
  const images = path.join(root, 'images');
  let entries;
  try {
    entries = await fs.promises.readdir(images, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  let skipped = 0;
  const rows = await mapLimit(dirs, concurrency, async (entry) => {
    const infoDir = path.join(images, entry.name);
    try {
      const [children, text] = await Promise.all([
        fs.promises.readdir(infoDir, { withFileTypes: true }),
        fs.promises.readFile(path.join(infoDir, 'metadata.json'), 'utf8'),
      ]);
      const item = JSON.parse(text);
      if (!item || typeof item !== 'object' || item.isDeleted) { skipped += 1; return null; }
      const ext = String(item.ext ?? '').trim().replace(/^\./, '').toLowerCase();
      if (!isAudio(ext)) { skipped += 1; return null; }
      const audioName = pickAudio(children, ext, item.name);
      if (!audioName) { skipped += 1; return null; }
      return itemRow(item, path.join(infoDir, audioName), maps, false);
    } catch {
      skipped += 1;
      return null;
    }
  });
  const items = rows.filter(Boolean);
  items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.path < b.path ? -1 : 1));
  const value = {
    library: forward(root),
    items,
    folders: maps.all,
    total: dirs.length,
    audio: items.length,
    skipped,
    arrayLayout: false,
  };
  scanCache.set(root, { stamp, at: Date.now(), value });
  return value;
}
