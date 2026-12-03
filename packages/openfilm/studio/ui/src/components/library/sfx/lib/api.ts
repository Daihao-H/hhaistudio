/**
 * The sounds on this computer, as the studio server lists them (studio/server/sfx-library.mjs): a page of the
 * library, the folders it scans, one asset's audio as a URL an <audio> can take, and one asset's waveform.
 *
 * Everything answers with the state it changed, so a caller can take the result as the new truth.
 */
import type { AssetAnalysis, LibrarySort } from './types.ts';

/** One indexed asset, as the drawer shows and filters it. */
export interface SfxAsset {
  id: string;
  name: string;
  path: string;
  /** the folder it sits in; '' for one found loose at the root of a scanned folder */
  folder: string;
  kind: string;
  /** seconds */
  duration: number;
  /** bytes */
  size: number;
  tags: string[];
  /** its extension without the dot, lower case */
  ext: string;
  /** semantic/fusion mode only: the server's read-only match info, so the UI never re-scores (API-NEW-02) */
  readonly match?: {
    score: number;
    durationDiff: number;
    matchSource: 'semantic' | 'keyword';
    semanticScore: number | null;
  };
  /* —— 以下四组只在请求带 `meta: 1` 时出现，供筛选 / 排序用（A2-15..17）。
     老调用方拿到的字段与以前逐字相同，不会因为多出这几项而改变形状判断。 —— */
  /** Eagle 元数据（colors / shapes / star / lastUsedAt / format …），没导入过为 null */
  readonly meta?: Record<string, unknown> | null;
  /** ISO 8601 UTC；排序键 createdAt 用 */
  readonly createdAt?: string;
  /** UCS 分类 id；'' = 未分类 */
  readonly ucsCatId?: string;
  /** 服务端测过的摘要（时长 / 采样率 / 声道 / RMS / 峰值位置），没分析过就没有这个键 */
  readonly analysis?: {
    duration: number;
    sampleRate: number;
    channels: number;
    rms: number;
    peakOffset: number;
  };
}

/** One subfolder of a scanned folder, as the left-hand tree lists it (empty folders too). */
export interface SfxFolder {
  /** path within the root, forward slashes: `drums/loops` */
  path: string;
  name: string;
  /** 1 for a folder right under the root */
  depth: number;
}

/** A folder the library scans, and when it last did. */
export interface SfxRoot {
  /** the folder's path, which the server also uses as its id (DELETE /roots/<path>) */
  id: string;
  path: string;
  /** whether it picks up the sounds in its subfolders too */
  recursive: boolean;
  /** when the last scan of it finished (ISO); '' before the first */
  lastScanAt: string;
  /** the folder's own mtime at that scan (ms since the epoch), to tell whether a rescan is due */
  lastRootMtime: number;
  /** when it was added (ISO); kept in roots.json, and left out of some listings */
  createdAt?: string;
  /** a `.library` root: Eagle owns its folder tree, so category actions differ from a plain disk folder */
  eagle?: boolean;
}

/** One page of the library, with the roots it was read from and the size of the whole library. */
export interface SfxPage {
  version: number;
  roots: SfxRoot[];
  items: SfxAsset[];
  total: number;
}

/** What a page asks for: where to start, how many, and what to narrow by. */
export interface LibraryPageParams {
  offset?: number;
  limit?: number;
  /** words to look for in names, folders and tags */
  q?: string;
  folder?: string;
  tag?: string;
  /** several tags at once: all of them must be on the sound (AND), sent as repeated `tag` params */
  tags?: string[];
  /** target duration in seconds (API-NEW-01); 0<sec≤3600, empty keeps the old behavior */
  sec?: number;
  /** 1 enables semantic fusion ranking (API-NEW-02); default 0 */
  semantic?: 0 | 1;
  /* —— 筛选维度（与服务端 filterSpecOf 一一对应；数组维度内部 OR、维度之间 AND） —— */
  /** 左栏视角；'all' 不传 */
  quick?: 'all' | 'uncategorized' | 'untagged' | 'recent' | 'random';
  colors?: readonly string[];
  shapes?: readonly string[];
  /** 0..5；0 = 未评分 */
  ratings?: readonly number[];
  /** 小写扩展名（不带点） */
  formats?: readonly string[];
  /** UCS 分类 id；'' = 未分类 */
  ucs?: readonly string[];
  /** 标签维度：true / 缺省 = 同时包含（AND，服务端默认）；false = 包含任一（OR，发 matchAll=0） */
  matchAll?: boolean;
  durationMin?: number;
  durationMax?: number;
  sampleRate?: number;
  channels?: number;
  rmsMin?: number;
  rmsMax?: number;
  peakOffsetMin?: number;
  peakOffsetMax?: number;
  /* —— 排序 —— */
  /** 排序键；不传 = 既有顺序（检索分→名称 / createdAt→名称）。'random' 配合 seed 可复现随机 */
  sort?: LibrarySort | 'random';
  /** 'random' 排序的种子 */
  seed?: number;
  /** 1 = 每条多带 meta / createdAt / ucsCatId / analysis（筛选与排序要用） */
  meta?: 0 | 1;
}

/** Which library the same panel reads: the person's sounds, or their local music (separate roots and index). */
export type LibraryScope = 'sfx' | 'music';

const baseOf = (scope: LibraryScope = 'sfx') => (scope === 'music' ? '/api/music-library' : '/api/sfx-library');

async function call<T>(path: string, method = 'GET', body?: unknown, scope: LibraryScope = 'sfx'): Promise<T> {
  const res = await fetch(`${baseOf(scope)}${path}`, {
    method, cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

/** A page of the library: `offset`/`limit` for the list, `q`/`folder`/`tag` to narrow it, `sec`/`semantic` for match ranking. */
export function libraryPage(params: LibraryPageParams = {}, scope: LibraryScope = 'sfx'): Promise<SfxPage> {
  const search = new URLSearchParams();
  const put = (key: string, value: string | number | undefined) => {
    if (value === undefined || value === '') return;
    search.set(key, String(value));
  };
  put('offset', params.offset);
  put('limit', params.limit);
  put('q', params.q);
  put('folder', params.folder);
  put('tag', params.tag);
  put('sec', params.sec);
  put('semantic', params.semantic);
  /* 多个标签用重复参数送出（`?tag=a&tag=b`）：服务端按 AND 取交集 */
  for (const one of params.tags ?? []) {
    const tag = String(one).trim();
    if (tag) search.append('tag', tag);
  }
  /* 筛选 / 排序 / 富字段（服务端 GET 路由同一套参数名，见 sfx-library.mjs 的 asked 对象） */
  put('quick', params.quick === 'all' ? undefined : params.quick);
  for (const one of params.colors ?? []) search.append('color', one);
  for (const one of params.shapes ?? []) search.append('shape', one);
  for (const one of params.ratings ?? []) search.append('rating', String(one));
  for (const one of params.formats ?? []) search.append('format', one);
  for (const one of params.ucs ?? []) search.append('ucs', one);
  put('matchAll', params.matchAll === undefined ? undefined : params.matchAll ? 1 : 0);
  put('durationMin', params.durationMin);
  put('durationMax', params.durationMax);
  put('sampleRate', params.sampleRate);
  put('channels', params.channels);
  put('rmsMin', params.rmsMin);
  put('rmsMax', params.rmsMax);
  put('peakOffsetMin', params.peakOffsetMin);
  put('peakOffsetMax', params.peakOffsetMax);
  put('sort', params.sort);
  put('seed', params.seed);
  put('meta', params.meta);
  const text = search.toString();
  return call<SfxPage>(text ? `?${text}` : '', 'GET', undefined, scope);
}

/** Frame-matched page: keywords `q` plus target `sec`; semantic stays off unless the caller opts in via libraryPage. */
export function matchSfx(q: string, sec: number, limit = 12): Promise<SfxPage> {
  return libraryPage({ q, sec, limit });
}

/** The folders the library scans. */
export async function listRoots(scope: LibraryScope = 'sfx'): Promise<SfxRoot[]> {
  const data = await call<{ roots: SfxRoot[] }>('/roots', 'GET', undefined, scope);
  return data.roots;
}

/** Scan one more folder: `recursive` picks up its subfolders as well. */
export async function addRoot(path: string, recursive: boolean, scope: LibraryScope = 'sfx'): Promise<SfxRoot[]> {
  const data = await call<{ roots: SfxRoot[] }>('/roots', 'POST', { path, recursive }, scope);
  return data.roots;
}

/** Stop scanning a folder. The server keys roots by their path, so `id` is that path. */
export async function removeRoot(id: string, scope: LibraryScope = 'sfx'): Promise<SfxRoot[]> {
  const data = await call<{ roots: SfxRoot[] }>(`/roots/${encodeURIComponent(id)}`, 'DELETE', undefined, scope);
  return data.roots;
}

/** The subfolders of one scanned folder (empty ones too), sorted by path — what the left-hand tree draws. */
export async function listFolders(root: string, scope: LibraryScope = 'sfx'): Promise<SfxFolder[]> {
  const data = await call<{ folders: SfxFolder[] }>(`/folders?root=${encodeURIComponent(root)}`, 'GET', undefined, scope);
  return data.folders;
}

/** Make a folder under a scanned one (`path` is relative to it, `a/b` for a folder inside `a`). */
export function createFolder(root: string, path: string, scope: LibraryScope = 'sfx'): Promise<{ ok: boolean; folder: string; path: string }> {
  return call<{ ok: boolean; folder: string; path: string }>('/folders', 'POST', { root, path }, scope);
}

/** Drop a folder. Without `mode` the server only takes an empty one and says how many files are still in it otherwise;
    `mode: 'index'` drops just the entries (files stay), `mode: 'delete'` removes the folder and its files for good. */
export function deleteFolder(
  root: string,
  path: string,
  options: { mode?: 'index' | 'delete' } = {},
  scope: LibraryScope = 'sfx',
): Promise<{ ok: boolean; folder: string; path: string; removed?: number; deleted?: number }> {
  return call<{ ok: boolean; folder: string; path: string; removed?: number; deleted?: number }>(
    '/folders', 'DELETE', { root, path, ...options }, scope,
  );
}

/** Rename a folder in place (`name` is its new last segment). */
export function renameFolder(root: string, path: string, name: string, scope: LibraryScope = 'sfx'):
Promise<{ ok: boolean; folder: string; path: string }> {
  return call<{ ok: boolean; folder: string; path: string }>('/folders/rename', 'POST', { root, path, name }, scope);
}

/** How many files (and bytes) a folder holds — what a delete confirmation needs before it promises anything. */
export interface SfxFolderStats {
  folder: string;
  path: string;
  files: number;
  bytes: number;
  /** how many of them are in the index right now */
  indexed: number;
}

export function folderStats(root: string, path: string, scope: LibraryScope = 'sfx'): Promise<SfxFolderStats> {
  return call<SfxFolderStats>(
    `/folders/stats?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`, 'GET', undefined, scope,
  );
}

/** A folder moved to another folder (or to the root, `to: ''`); both paths are relative to the root. */
export function moveFolder(root: string, from: string, to: string, scope: LibraryScope = 'sfx'):
Promise<{ ok: boolean; from: string; to: string; folder: string; path: string; version: number }> {
  return call<{ ok: boolean; from: string; to: string; folder: string; path: string; version: number }>(
    '/folders/move', 'POST', { root, from, to }, scope,
  );
}

/** One tag and how many sounds of this library carry it. */
export interface SfxTag {
  tag: string;
  count: number;
}

/** Every tag of this library (the person's and AI's), most used first — the rail's tag list. */
export function listTags(scope: LibraryScope = 'sfx'): Promise<SfxTag[]> {
  return call<{ tags: SfxTag[] }>('/tags', 'GET', undefined, scope).then((data) =>
    (Array.isArray(data.tags) ? data.tags : []).filter((one) => one && typeof one.tag === 'string' && one.tag));
}

/** How tags are written: add (default), take the given ones off, or replace the person's tags on the sound. */
export type SfxTagMode = 'add' | 'remove' | 'replace';

/** Put the same tags on a batch of sounds (or take them off); `ucs:` system tags are never touched. */
export function setAssetTags(ids: string[], tags: string[], mode: SfxTagMode = 'add', scope: LibraryScope = 'sfx'):
Promise<{ changed: number; version: number }> {
  return call<{ ok: boolean; changed: number; version: number }>('/tags', 'POST', { ids, tags, mode }, scope);
}

/** Move one indexed sound into a folder of its own root ('' is the root itself); the server rescans and answers once. */
export function moveAsset(root: string, from: string, to: string, scope: LibraryScope = 'sfx'):
Promise<{ ok: boolean; item: SfxAsset; from: string; to: string; version: number }> {
  return call<{ ok: boolean; item: SfxAsset; from: string; to: string; version: number }>('/move', 'POST', { root, from, to }, scope);
}

/** Move several at once: one rescan, and the ones that could not move are named with the reason. */
export function moveMany(root: string, froms: string[], to: string, scope: LibraryScope = 'sfx'):
Promise<{ ok: boolean; moved: number; failed: { from: string; error: string }[]; version: number }> {
  return call<{ ok: boolean; moved: number; failed: { from: string; error: string }[]; version: number }>(
    '/move-many', 'POST', { root, froms, to }, scope,
  );
}

/** What an import did: copied, left alone (already here or a name taken), and the ones that failed. */
export interface SfxImportResult {
  ok: boolean;
  imported: number;
  skipped: number;
  failed: { path: string; error: string }[];
  version: number;
}

/** Copy files and folders (absolute paths, from anywhere on this computer) into a scanned folder. */
export function importAssets(
  root: string,
  folder: string,
  paths: string[],
  options: { keepStructure?: boolean; onDuplicate?: 'skip' | 'rename' | 'overwrite' } = {},
  scope: LibraryScope = 'sfx',
): Promise<SfxImportResult> {
  return call<SfxImportResult>('/import', 'POST', { root, folder, paths, ...options }, scope);
}

/** What dropping entries from the index did. `note: 'trash-unavailable'` means the files are still on disk. */
export interface SfxDeleteResult {
  ok: boolean;
  removed: number;
  note: string | null;
  version: number;
}

/** Drop entries from the index (by id or path); the files themselves are never touched here. */
export function deleteAssets(
  body: { paths?: string[]; ids?: string[]; trash?: boolean },
  scope: LibraryScope = 'sfx',
): Promise<SfxDeleteResult> {
  return call<SfxDeleteResult>('/delete', 'POST', body, scope);
}

/** Look for new, changed and gone sounds now, instead of at the next scheduled scan. */
export function scanNow(scope: LibraryScope = 'sfx'): Promise<{ started: boolean }> {
  return call<{ started: boolean }>('/scan', 'POST', undefined, scope);
}

/** An asset's audio, for an <audio src> or a fetch. */
export function fileUrl(path: string, scope: LibraryScope = 'sfx'): string {
  return `${baseOf(scope)}/file?path=${encodeURIComponent(path)}`;
}

/** One asset's waveform peaks (and whatever else was measured with them), from its own library. */
export function loadPeaks(id: string, scope: LibraryScope = 'sfx'): Promise<AssetAnalysis> {
  return call<AssetAnalysis>(`/peaks?id=${encodeURIComponent(id)}`, 'GET', undefined, scope);
}

/** Many at once — every shard of a page read in one answer, so a page of 200 sounds is one request, not 200. Ids with
    no analysis are simply absent from the answer. The scope must follow the list: music and sfx may share asset ids. */
export function loadPeaksOf(ids: string[], scope: LibraryScope = 'sfx'): Promise<Record<string, AssetAnalysis>> {
  if (!ids.length) return Promise.resolve({});
  return call<{ analyses: Record<string, AssetAnalysis> }>(`/peaks?ids=${encodeURIComponent(ids.join(','))}`, 'GET', undefined, scope)
    .then((r) => r.analyses ?? {});
}

/** The system's own multiple-file dialog (studio/server/folder-picker.mjs `pickFiles`, POST /api/pick-files): the paths
    chosen, none when it was cancelled. Throws `HTTP 501` when this computer has no dialog to open. */
export async function pickFiles(title: string): Promise<string[]> {
  const res = await fetch('/api/pick-files', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  const data = await res.json().catch(() => ({})) as { paths?: unknown; error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return Array.isArray(data.paths) ? data.paths.filter((p): p is string => typeof p === 'string') : [];
}
