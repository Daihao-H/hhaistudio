// @ts-check
/**
 * The models on this computer, kept as a folder-relative index so that moving the folder to another machine keeps them
 * recognised (E3, §3.3). A model is never stored by its absolute path: the roots are the only machine-specific thing,
 * and an entry is `{ root, relPath }` — change the root once and everything under it is found again.
 *
 *   roots        the person's model folders, then the weights the installer brought, then `~/.hhai-studio/models`
 *                (src/local-weights.mjs `weightRootChain`): a root that is gone is skipped with a warning, never thrown
 *   index        `.hhai-studio/models-index.json`: one entry per model file, reused while the root's mtime is unchanged
 *   scan         at most 20k files / 5s per root; hitting either limit marks the answer partial and the next scan goes on
 *   relPath      never absolute, never `..`: resolved inside its root and checked again after `realpath`, so a link or
 *                junction cannot lead out of it (`modelPathOf` returns null for any path that would)
 *   size         an entry that is there but shorter than the index says is incomplete, and is refused before an engine
 *                starts (`modelProblem`) instead of failing later inside CUDA
 *
 * Paths come back relative to their root, with `/`, exactly as the scanner (`studio/server/sfx-weights.mjs`) gives them.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { architecture, duplicateHints } from './model-inventory.mjs';
import { readdir, lstat, stat as inspect } from 'node:fs/promises';
import { detectService } from '../studio/server/service-manifests.mjs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { familyOf, isServiceInstall } from '../studio/server/sfx-weights.mjs';
import { weightRootChain } from './local-weights.mjs';

/** How deep a root is read, the root itself being 0. */
const MAX_DEPTH = 8;
/** The model files an engine runs (the same six the scanner takes). */
const EXTS = new Set(['gguf', 'pth', 'ckpt', 'pt', 'safetensors', 'onnx']);
/** Folders never worth looking in（含 Python 运行时：ComfyUI 的 python_embeded 一个就有五万多个文件，进去只有白等）。 */
const SKIP = new Set(['node_modules', '__pycache__', 'site-packages', 'dist-packages', 'venv', '.venv',
  'python_embeded', 'python', 'dlls', 'libs', 'include', 'scripts', 'tcl', 'tcl8', 'tk', 'doc', 'fonts']);
/** 目录名是否跳过：Python/Node 运行时，加上 torch-cu128 之类独立运行时与 Studio 的 _config-backup-* 配置备份。 */
/** @param {string} name */
function skippable(name) {
  const low = String(name).toLowerCase();
  if (SKIP.has(low)) return true;
  return /^torch(?:[-_]cu\d+|audio|vision|gen)?$/i.test(low) || low.startsWith('_config-backup');
}
/** The most files one root's scan reads, and the most time it takes; past either the answer is partial (§3.3-3). */
export const MAX_SCAN_FILES = 20_000;
export const MAX_SCAN_MS = 5_000;
/** The prefix of a model id that names a scanned weight, as the Settings page and the generate routes use it. */
export const SCAN = 'scan:';
/** The index file's shape, so a newer Studio's file is not read as this one's. Version 3 drops what version 2 held:
 *  roots that are gone, and service folders whose checkpoints were once listed as TTS models (`gpt`, `s2mel`, `feat*`).
 *  Version 4: the picture / video / 3D families got a kind of their own (image, video, 3d) and the directory fallbacks
 *  (`3d/`, `video/`, `image/`) — every entry written by version 3 has to be read again, or it keeps `kind: null`. */
const INDEX_VERSION = 4;

/**
 * The use each family is offered for. The scanner recognises more families than Studio runs; only these are listed.
 * The picture, video and 3D families are ComfyUI's own weights (found in the person's model root, Z:\MX on this
 * machine): Studio does not run them as a local audio engine, but the scan lists them by what they are, so a total of
 * the folder's models is not missing half of it.
 * @type {Record<string, 'music' | 'sfx' | 'tts' | 'clon' | 'image' | 'video' | '3d' | 'cutout'>}
 */
const FAMILY_KIND = {
  ace_step: 'music', yue2: 'music', songgeneration: 'music',
  stable_audio: 'sfx', hunyuan_foley: 'sfx', thinksound: 'sfx', controlfoley: 'sfx',
  moss_tts_nano: 'tts', index_tts2: 'tts', qwen3_tts: 'tts', qwen_tts: 'tts', voxtral_tts: 'tts',
  kugelaudio: 'tts', inflect_v2: 'tts',
  cosyvoice3: 'clon', fish_audio: 'clon',
  /* ComfyUI 的图片权重：MOSS-Image、Ideogram 4.6、Flux 的 VAE、图片超分（Kandinsky SR / RelayVSR）、视觉编码器 */
  moss_image: 'image', ideogram_46: 'image', flux: 'image', kandinsky_sr: 'image', relayvsr: 'image', clip_vision: 'image',
  /* 视频权重：MiniMax H3（diffusion_models 与 loras 都在 video\minimax-h3 下） */
  minimax_h3: 'video',
  /* 3D 权重：Pixal3D、TRELLIS 2 的 VAE、UniRig 骨骼/蒙皮、MoGe 几何、MIA 姿态 */
  pixal3d: '3d', trellis_3d: '3d', unirig: '3d', moge: '3d', mia: '3d', mesh_3d: '3d',
  /* 去背景（图片这一档的抠图）：BiRefNet */
  birefnet: 'cutout',
};

/** The use a family is offered for, or null when Studio does not run it. @param {string} family */
export function familyKind(family) {
  return FAMILY_KIND[String(family ?? '')] ?? null;
}

/**
 * The roots to look in, first to last, whether or not each is there (a gone one is skipped, not thrown).
 * @returns {{ root: string, source: string }[]}
 */
export function modelRootChain() {
  return weightRootChain();
}

/**
 * The roots that are there, in resolution order: the person's, the bundled ones, then the home folder (§3.3-3).
 * @returns {string[]}
 */
export function modelRoots() {
  return modelRootChain().map(({ root }) => root).filter(isFolder);
}

/** Where the index lives: beside the preferences, in Studio's home. @returns {string} */
export function indexFile() {
  return join(process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio'), 'models-index.json');
}

/** Whether `path` is a folder that is there. @param {string} path */
function isFolder(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

/** Whether a folder is worth looking in. @param {string} name */
const worthLookingIn = (name) => !name.startsWith('.') && !skippable(name);

/** A file's extension, lowercased. @param {string} name */
const extOf = (name) => {
  const dot = name.lastIndexOf('.');
  return dot < 1 ? '' : name.slice(dot + 1).toLowerCase();
};

/** The quantisation a weight's file name says, or null. @param {string} name */
function quantOf(name) {
  const found = /(?:^|[-_.])(q\d(?:_[a-z0-9]+)?|f16|f32|bf16)(?=[-_.]|$)/i.exec(name);
  return found ? found[1].toLowerCase() : null;
}

/**
 * @typedef {{ root: string, relPath: string, family: string, name: string, quant: string | null, size: number, sha256: string | null, kind: 'music' | 'sfx' | 'tts' | 'clon' | 'image' | 'video' | '3d' | 'cutout' | null }} ModelEntry
 * @typedef {{ mtimeMs: number, at: number, partial: boolean, entries: ModelEntry[] }} RootIndex
 */

let cache = /** @type {{ version: number, roots: Record<string, RootIndex> } | null} */ (null);

/** The index as this process last read or wrote it. @returns {{ version: number, roots: Record<string, RootIndex> }} */
function index() {
  if (cache) return cache;
  /** @type {{ version: number, roots: Record<string, RootIndex> }} */
  let loaded = { version: INDEX_VERSION, roots: {} };
  try {
    const raw = JSON.parse(readFileSync(indexFile(), 'utf8'));
    if (raw?.version === INDEX_VERSION && raw.roots && typeof raw.roots === 'object' && !Array.isArray(raw.roots)) loaded = raw;
  } catch { /* no index yet: it is built by the first scan */ }
  cache = loaded;
  if (pruneRoots()) saveIndex();
  return /** @type {{ version: number, roots: Record<string, RootIndex> }} */ (cache);
}

/**
 * Drop what the index still says of a root that is gone, or of a folder that is a service's own (`isServiceInstall`):
 * a service's checkpoints were never models, and a root that moved must not leave its old entries behind. True when
 * something was dropped.
 * @returns {boolean}
 */
function pruneRoots() {
  if (!cache) return false;
  let changed = false;
  for (const key of Object.keys(cache.roots)) {
    if (!isFolder(key) || isServiceInstall(key)) {
      delete cache.roots[key];
      changed = true;
    }
  }
  return changed;
}

/** Write the index back, best effort: a read-only home must not stop a scan. */
function saveIndex() {
  if (!cache) return;
  try {
    mkdirSync(dirname(indexFile()), { recursive: true });
    writeFileSync(indexFile(), `${JSON.stringify(cache, null, 2)}\n`);
  } catch { /* the index is a cache, not the person's data */ }
}

/** What the index knows of a root, or null. @param {string} root @returns {RootIndex | null} */
function cachedRoot(root) {
  return index().roots[resolve(root).toLowerCase()] ?? null;
}

/** Forget everything this process read: what a test (or a root that changed under us) needs. */
export function forgetIndex() {
  cache = null;
  listings.clear();
  listingCost = 0;
}

/**
 * One root's files, read at most `maxFiles` / `maxMs` deep; `partial` says the limit stopped it early. The index is
 * reused while the root's own mtime is unchanged (a file added or removed at its top level) and `fresh` is false.
 * @param {string} root
 * @param {{ fresh?: boolean, maxFiles?: number, maxMs?: number, now?: () => number }} [opts]
 * @returns {{ root: string, exists: boolean, partial: boolean, entries: ModelEntry[] }}
 */
export function scanModelRoot(root, opts = {}) {
  const at = resolve(root);
  let stat;
  try { stat = statSync(at); } catch { return { root: at, exists: false, partial: false, entries: [] }; }
  if (!stat.isDirectory()) return { root: at, exists: false, partial: false, entries: [] };
  /* a service's own folder (VoiceLab, IndexTTS 2) is never a folder of weights — not even when it is the root itself */
  if (isServiceInstall(at)) return { root: at, exists: true, partial: false, entries: [] };
  const kept = cachedRoot(at);
  if (!opts.fresh && kept && kept.mtimeMs === stat.mtimeMs) {
    return { root: at, exists: true, partial: kept.partial, entries: kept.entries };
  }
  const maxFiles = opts.maxFiles ?? MAX_SCAN_FILES;
  const maxMs = opts.maxMs ?? MAX_SCAN_MS;
  const now = opts.now ?? (() => Date.now());
  const started = now();
  /** @type {ModelEntry[]} */
  const entries = [];
  let partial = false;
  /**
   * @param {string} dir @param {number} depth
   */
  const walk = (dir, depth) => {
    if (partial) return;
    if (entries.length >= maxFiles || now() - started >= maxMs) { partial = true; return; }
    let listing;
    try { listing = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of listing) {
      if (entries.length >= maxFiles || now() - started >= maxMs) { partial = true; return; }
      const file = join(dir, item.name);
      /* a link or a junction: what it leads to is not this root's */
      if (item.isSymbolicLink()) continue;
      try { if (lstatSync(file).isSymbolicLink()) continue; } catch { continue; }
      if (item.isDirectory()) {
        /* a service's own folder (VoiceLab, IndexTTS 2) is not a folder of weights: its checkpoints belong to it */
        /* 目录深度超限时标 partial，不再静默当“没搜到”；服务目录（ComfyUI/ACE/TTS/Tela）不进 */
        if (worthLookingIn(item.name)) {
          if (depth < MAX_DEPTH && !isServiceInstall(file)) walk(file, depth + 1);
          else if (depth >= MAX_DEPTH) partial = true;
        }
        continue;
      }
      if (!item.isFile() || !EXTS.has(extOf(item.name))) continue;
      const relPath = file.slice(at.length + (at.endsWith(sep) ? 0 : 1)).split(sep).join('/');
      const family = familyOf(relPath);
      entries.push({
        root: at, relPath, family, name: basename(file, extname(file)), quant: quantOf(item.name),
        size: sizeOf(file), sha256: null, kind: familyKind(family),
      });
    }
  };
  walk(at, 0);
  index().roots[at.toLowerCase()] = { mtimeMs: stat.mtimeMs, at: now(), partial, entries };
  saveIndex();
  return { root: at, exists: true, partial, entries };
}

// Cache only directory membership in memory. Weight sizes, service manifests,
// configs and duplicate fingerprints still get checked on every import.
/** @type {Map<string,{stamp:string,items:import('node:fs').Dirent[]}>} */
const listings = new Map();
let listingCost = 0;
/** @param {string} dir @param {string} stamp @param {import('node:fs').Dirent[]} items */
function rememberListing(dir,stamp,items) {
  const old = listings.get(dir);
  if (old) {
    listingCost -= old.items.length+1;
    listings.delete(dir);
  }
  if (items.length >= MAX_SCAN_FILES) return;
  listings.set(dir,{stamp,items});
  listingCost += items.length+1;
  for (const [key,entry] of listings) {
    if (listingCost <= MAX_SCAN_FILES*2) break;
    listingCost -= entry.items.length+1;
    listings.delete(key);
  }
}

/**
 * Manual import yields between folders. Never publish an incomplete index.
 * @param {string} root @param {{limit?:number,signal?:AbortSignal}} [options]
 */
export async function discoverLibrary(root, { limit, signal } = {}) {
  /* 显式传 limit 时按旧语义计所有条目（调用方用它强制限制扫描量）；默认扫描只按模型文件计配额，
     避免 python_embeded / torch-cu128 等运行时里的几万个非模型文件把整库标成 partial */
  const explicitLimit = typeof limit === 'number';
  const budget = limit ?? MAX_SCAN_FILES;
  const at = resolve(root);
  const start = await inspect(at);
  /** @type {ModelEntry[]} */
  const entries = [];
  /** @type {{kind:string,path:string}[]} */
  const services = [];
  let partial = false;
  /** @type {{path:string,relPath:string,size:number,stamp:string}[]} */
  const files = [];
  /** @type {{name:string,dir:string}[]} */
  const architectures = [];
  let visited = 0;
  let reusedFolders = 0;
  let readFolders = 0;
  /** @param {string} dir @param {number} depth */
  async function visit(dir, depth) {
    signal?.throwIfAborted();
    const info = await (depth===0 ? inspect : lstat)(dir,{bigint:true}).catch(()=>null);
    if (!info?.isDirectory() || info.isSymbolicLink()) { partial=true; return; }
    const stamp = [info.dev,info.ino,info.mtimeNs,info.ctimeNs,info.birthtimeNs].join(':');
    const old = listings.get(dir);
    const hit = old?.stamp === stamp;
    const items = hit ? old.items : await readdir(dir, { withFileTypes: true }).catch(() => null);
    if (!items) { partial = true; return; }
    if (hit) reusedFolders++;
    else readFolders++;
    rememberListing(dir,stamp,items);
    const names = new Set(items.map(i => i.name.toLowerCase()));
    const service = detectService(dir);
    if (service) { services.push({ kind: service, path: dir }); return; }
    if (names.has('models') && (names.has('acemusic.exe') || names.has('acemusic-windows-amd64'))) {
      const program = names.has('acemusic.exe') ? join(dir,'acemusic.exe') : join(dir,'acemusic-windows-amd64','acemusic.exe');
      if ((await inspect(program).catch(() => null))?.isFile()) {
        services.push({ kind: 'ace', path: dir }); return;
      }
    }
    if (names.has('comfyui') && (names.has('python_embeded') || names.has('python'))
        && (await inspect(join(dir,'ComfyUI','main.py')).catch(() => null))?.isFile()) {
      services.push({ kind: 'comfy', path: dir }); return;
    }
    /* Tela 引擎目录：记录为 tela 服务后不再下钻 app/src2（含 fuzz 语料坏 safetensors、测试文件与缓存）；
       Tela 大权重由 tela.mjs 按权重搜索目录单独解析 */
    if (names.has('app') && (existsSync(join(dir, 'app', 'bin', 'tela.exe')) || existsSync(join(dir, 'app', 'bin', 'tela')))) {
      services.push({ kind: 'tela', path: dir }); return;
    }
    if (items.some(i=>i.isFile() && EXTS.has(extOf(i.name)))) {
      const config = items.find(i=>i.isFile() && i.name.toLowerCase()==='config.json');
      if (config) {
        const name = await architecture(join(dir,config.name)).catch(()=>'');
        if (name) architectures.push({name,dir:dir.slice(at.length).split(sep).filter(Boolean).join('/') || '.'});
      }
    }
    for (const item of items) {
      signal?.throwIfAborted();
      if (!item.name.startsWith('.') && !worthLookingIn(item.name) && item.isDirectory()) continue;
      const isModelFile = item.isFile() && EXTS.has(extOf(item.name));
      if ((explicitLimit || isModelFile) && ++visited > budget) { partial = true; return; }
      const file = join(dir,item.name);
      if (item.isDirectory() && worthLookingIn(item.name)) {
        if (depth < MAX_DEPTH) await visit(file, depth + 1);
        else partial = true;
      } else if (item.isFile() && EXTS.has(extOf(item.name))) {
        const relPath = file.slice(at.length + (at.endsWith(sep) ? 0 : 1)).split(sep).join('/');
        const family = familyOf(relPath);
        const info = await lstat(file).catch(() => null);
        if (!info?.isFile() || info.isSymbolicLink()) { partial = true; continue; }
        files.push({path:file,relPath,size:info.size,stamp:[info.size,info.mtimeMs,info.ctimeMs,info.ino].join(':')});
        entries.push({ root: at, relPath, family, name: basename(file,extname(file)), quant: quantOf(item.name),
          size: info.size, sha256: null, kind: familyKind(family) });
      }
    }
  }
  await visit(at,0);
  signal?.throwIfAborted();
  const hints = partial ? {duplicates:[],reused:0,unreadable:0} : await duplicateHints(files,signal);
  signal?.throwIfAborted();
  if (!partial && (entries.some(e => e.kind) || cachedRoot(at))) {
    index().roots[at.toLowerCase()] = { mtimeMs: start.mtimeMs, at: Date.now(), partial, entries };
    saveIndex();
  }
  return { entries, services, partial, architectures, reusedFolders, readFolders, ...hints };
}

/** A file's size, or 0 when it cannot be read. @param {string} file */
function sizeOf(file) {
  try { return statSync(file).size; } catch { return 0; }
}

/**
 * Every model under the given roots (or the whole chain when none is named), one entry per `{ root, relPath }`; a root
 * that is not there is skipped and said in `warnings` rather than stopping the chain (E3-c). `partial` is true when a
 * limit stopped a scan early (E3-d).
 * @param {{ roots?: string[], kind?: string, fresh?: boolean, maxFiles?: number, maxMs?: number }} [opts]
 * @returns {{ entries: ModelEntry[], warnings: { root: string, code: 'root-missing' }[], partial: boolean }}
 */
export function scanModels(opts = {}) {
  const roots = opts.roots ?? modelRootChain().map(({ root }) => root);
  /** @type {ModelEntry[]} */
  const entries = [];
  /** @type {{ root: string, code: 'root-missing' }[]} */
  const warnings = [];
  let partial = false;
  const seen = new Set();
  for (const root of roots) {
    const one = scanModelRoot(root, { fresh: opts.fresh, ...(opts.maxFiles === undefined ? {} : { maxFiles: opts.maxFiles }), ...(opts.maxMs === undefined ? {} : { maxMs: opts.maxMs }) });
    if (!one.exists) { warnings.push({ root: resolve(root), code: 'root-missing' }); continue; }
    partial = partial || one.partial;
    for (const entry of one.entries) {
      if (opts.kind && entry.kind !== opts.kind) continue;
      const key = `${entry.root.toLowerCase()}|${entry.relPath.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(entry);
    }
  }
  return { entries, warnings, partial };
}

/**
 * The id a model is named by: `scan:` and its `{ root, relPath }`, URL-encoded. The root travels too (it is the one
 * machine-specific value), but the file itself is only ever known relatively, so moving the folder under another root
 * is a change of this one field (§3.3-1).
 * @param {string} root @param {string} relPath
 */
export function scanId(root, relPath) {
  return `${SCAN}${encodeURIComponent(`${resolve(root)}|${relPath.split(sep).join('/')}`)}`;
}

/**
 * What a `scan:` id names: its root and relative path. A legacy id (an absolute path, as older builds wrote it) is
 * still understood, so a choice made before this change keeps working (§3.3-4); it is marked `legacy` and is not
 * written back. Null when the id is not a `scan:` one, or its encoding is broken.
 * @param {unknown} id
 * @returns {{ root: string, relPath: string, legacy: boolean } | null}
 */
export function scanRef(id) {
  if (typeof id !== 'string' || !id.startsWith(SCAN)) return null;
  let decoded;
  try { decoded = decodeURIComponent(id.slice(SCAN.length)); } catch { return null; }
  const bar = decoded.indexOf('|');
  if (bar > 0) {
    const root = decoded.slice(0, bar);
    const relPath = decoded.slice(bar + 1).split('\\').join('/');
    if (!isAbsolute(root) || !relPathSafe(relPath)) return null;
    return { root: resolve(root), relPath, legacy: false };
  }
  /* 老数据：id 里是绝对路径（旧版本写的）；仍可用，但新写入一律走 scanId */
  if (isAbsolute(decoded) && !decoded.startsWith('\\\\')) {
    return { root: dirname(decoded), relPath: basename(decoded), legacy: true };
  }
  return null;
}

/** Whether a relative path is one that cannot leave its root: no absolute form, no drive, no UNC, no `..`. @param {string} relPath */
export function relPathSafe(relPath) {
  if (typeof relPath !== 'string' || !relPath) return false;
  if (isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath) || relPath.startsWith('\\\\') || relPath.startsWith('//')) return false;
  return !relPath.split(/[\\/]/).some((part) => part === '..' || part === '');
}

/** Whether `file` is inside `root` (both resolved; Windows is case-insensitive). @param {string} root @param {string} file */
function inside(root, file) {
  const one = resolve(root).toLowerCase().replace(/[\\/]+$/, '');
  const other = resolve(file).toLowerCase();
  return other === one || other.startsWith(`${one}${sep}`) || other.startsWith(`${one}/`);
}

/**
 * Where a model id (or a `{ root, relPath }` pair) points, made safe: its relative path is resolved inside its root,
 * and the real path is checked again so a link or junction cannot lead out (E3-e). Null when the id is malformed, the
 * path is absolute or climbs out, or the file is not there — a caller says which of those it is (`modelProblem`).
 * @param {unknown} idOrRef
 * @returns {{ root: string, relPath: string, abs: string, legacy: boolean } | null}
 */
export function modelPathOf(idOrRef) {
  const ref = typeof idOrRef === 'string' ? scanRef(idOrRef)
    : idOrRef && typeof idOrRef === 'object' ? /** @type {{ root?: unknown, relPath?: unknown, legacy?: boolean }} */ (idOrRef) : null;
  if (!ref || typeof ref.root !== 'string' || typeof ref.relPath !== 'string') return null;
  if (!ref.legacy && !relPathSafe(ref.relPath)) return null;
  if (ref.legacy && (isAbsolute(ref.relPath) || ref.relPath.includes('..'))) return null;
  const abs = resolve(ref.root, ...ref.relPath.split('/'));
  if (!inside(ref.root, abs)) return null;
  let realRoot;
  try { realRoot = realpathSync(ref.root); } catch { return null; }
  let realAbs;
  try { realAbs = realpathSync(abs); }
  catch {
    /* not there (any more): the folder is still checked, so the caller can say "missing" rather than "invalid" */
    try { realAbs = join(realpathSync(dirname(abs)), basename(abs)); } catch { return null; }
  }
  if (!inside(realRoot, realAbs)) return null;
  return { root: ref.root, relPath: ref.relPath, abs, legacy: ref.legacy === true };
}

/** A size as a person reads it. @param {number} bytes */
export function sizeText(bytes) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * Why a model cannot be run, or null when it can: the id is malformed, the file is not there, or it is there but
 * shorter than the index says (a half copy). The message says what is short, before an engine is started (§3.3-5).
 * @param {unknown} idOrRef
 * @param {{ expectedSize?: number }} [opts] a size the index does not know (an import's manifest)
 * @returns {{ code: 'bad-request' | 'model-missing' | 'model-incomplete', message: string, action: string, detail?: string } | null}
 */
export function modelProblem(idOrRef, opts = {}) {
  const path = modelPathOf(idOrRef);
  if (!path) {
    /* a legacy absolute id whose folder is gone cannot be made safe to resolve, but it is still a missing file */
    const legacy = typeof idOrRef === 'string' ? scanRef(idOrRef) : null;
    if (legacy?.legacy) {
      return {
        code: 'model-missing',
        message: `模型文件已不在：${basename(legacy.relPath, extname(legacy.relPath))}，请重新选择。`,
        action: '在模型下拉里另选一个，或把权重文件放回原处。',
        detail: join(legacy.root, legacy.relPath),
      };
    }
    return {
      code: 'bad-request',
      message: '模型 id 无效（路径越界或编码不正确），请重新选择本地模型。',
      action: '在模型下拉里另选一个。',
    };
  }
  let stat;
  try { stat = statSync(path.abs); } catch { stat = null; }
  if (!stat?.isFile()) {
    return {
      code: 'model-missing',
      message: `模型文件已不在：${basename(path.abs)}，请重新选择。`,
      action: '在模型下拉里另选一个，或把权重文件放回原处。',
      detail: path.abs,
    };
  }
  const known = cachedRoot(path.root)?.entries.find((one) => one.relPath === path.relPath)?.size;
  const expected = typeof opts.expectedSize === 'number' && opts.expectedSize > 0 ? opts.expectedSize : known;
  /* shorter than the index saw: a copy stopped halfway. A file that grew (a complete re-copy, an upgrade) is fine. */
  if (expected && stat.size < expected) {
    return {
      code: 'model-incomplete',
      message: `模型文件不完整（应为 ${sizeText(expected)}，实际 ${sizeText(stat.size)}），请重新拷贝。`,
      action: '把这个模型文件重新完整复制一遍，或从模型下拉里换一个。',
      detail: `${path.root}/${path.relPath}`,
    };
  }
  return null;
}
