/**
 * The sounds on this computer, as the studio server lists them (studio/server/sfx-library.mjs): a page of the
 * library, the folders it scans, one asset's audio as a URL an <audio> can take, and one asset's waveform.
 *
 * Everything answers with the state it changed, so a caller can take the result as the new truth.
 */
import type { AssetAnalysis } from './types.ts';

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
  /** target duration in seconds (API-NEW-01); 0<sec≤3600, empty keeps the old behavior */
  sec?: number;
  /** 1 enables semantic fusion ranking (API-NEW-02); default 0 */
  semantic?: 0 | 1;
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/sfx-library${path}`, {
    method, cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

/** `{ offset: 0, q: '' }` → `?offset=0`: empty and missing values left out, so the server sees no filter at all. */
function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

/** A page of the library: `offset`/`limit` for the list, `q`/`folder`/`tag` to narrow it, `sec`/`semantic` for match ranking. */
export function libraryPage(params: LibraryPageParams = {}): Promise<SfxPage> {
  return call<SfxPage>(query({
    offset: params.offset, limit: params.limit, q: params.q, folder: params.folder, tag: params.tag,
    sec: params.sec, semantic: params.semantic,
  }));
}

/** Frame-matched page: keywords `q` plus target `sec`; semantic stays off unless the caller opts in via libraryPage. */
export function matchSfx(q: string, sec: number, limit = 12): Promise<SfxPage> {
  return libraryPage({ q, sec, limit });
}

/** The folders the library scans. */
export async function listRoots(): Promise<SfxRoot[]> {
  const data = await call<{ roots: SfxRoot[] }>('/roots');
  return data.roots;
}

/** Scan one more folder: `recursive` picks up its subfolders as well. */
export async function addRoot(path: string, recursive: boolean): Promise<SfxRoot[]> {
  const data = await call<{ roots: SfxRoot[] }>('/roots', 'POST', { path, recursive });
  return data.roots;
}

/** Stop scanning a folder. The server keys roots by their path, so `id` is that path. */
export async function removeRoot(id: string): Promise<SfxRoot[]> {
  const data = await call<{ roots: SfxRoot[] }>(`/roots/${encodeURIComponent(id)}`, 'DELETE');
  return data.roots;
}

/** Look for new, changed and gone sounds now, instead of at the next scheduled scan. */
export function scanNow(): Promise<{ started: boolean }> {
  return call<{ started: boolean }>('/scan', 'POST');
}

/** An asset's audio, for an <audio src> or a fetch. */
export function fileUrl(path: string): string {
  return `/api/sfx-library/file?path=${encodeURIComponent(path)}`;
}

/** One asset's waveform peaks (and whatever else was measured with them). */
export function loadPeaks(id: string): Promise<AssetAnalysis> {
  return call<AssetAnalysis>(`/peaks?id=${encodeURIComponent(id)}`);
}

/** Many at once — every shard of a page read in one answer, so a page of 200 sounds is one request, not 200. Ids with
    no analysis are simply absent from the answer. */
export function loadPeaksOf(ids: string[]): Promise<Record<string, AssetAnalysis>> {
  if (!ids.length) return Promise.resolve({});
  return call<{ analyses: Record<string, AssetAnalysis> }>(`/peaks?ids=${encodeURIComponent(ids.join(','))}`).then((r) => r.analyses ?? {});
}
