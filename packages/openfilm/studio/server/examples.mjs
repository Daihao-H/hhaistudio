// @ts-check
/**
 * The example films the Projects window offers: an index (examples.json) that comes with OpenFilm (examples-index/),
 * or one OPENFILM_EXAMPLES_INDEX names (another address, or a file on this computer, for tests and development).
 * Each example is a folder of its repository, opened with the same fetch as "Get from GitHub". There is no default
 * network read: without a bundled copy and without the environment naming one, no examples are shown and nothing is
 * fetched (EXAMPLES_OFF_REASON says why). Unreadable, or not an index: no examples.
 *
 *   { "repo": "https://github.com/openfilm/examples", "branch": "main",
 *     "examples": [{ "folder": "one-prompt", "title": "…", "description": "…", "poster": "one-prompt/look.png", "duration": "1:29" }] }
 *
 * An index read from a file on this computer (trying a new one) has its posters and previews served by Studio from
 * the folder it is in (`/api/examples/file/<path>`), so they show before the repository has them.
 *
 * The copy that comes with OpenFilm (examples-index, `pnpm examples:sync`) is read in place, posters and previews
 * served from it; nothing is asked of GitHub unless OPENFILM_EXAMPLES_INDEX names an address.
 *
 * `repo` and `branch` default to the repository the index is read from; `poster` (and `video`, a short preview played
 * under the pointer) is an address, or a path in the repository; `duration` is seconds or "m:ss". Optional:
 * `category` (what kind of film it is, as the examples window groups them: a short word such as "launch" or
 * "explainer"), `segments` (its parts, so one can be pointed at: `[{ "title": "S2-Hook", "from": 12, "to": 30 }]`).
 */
import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The index and its posters that come with OpenFilm (`pnpm examples:sync`). */
export const BUNDLED_INDEX = fileURLToPath(new URL('../../examples-index/', import.meta.url));
export const BUNDLED_EXAMPLES = join(BUNDLED_INDEX, 'examples.json');
export const EXAMPLES_OFF_REASON = '示例库索引未随包提供，已跳过';
const DEFAULT_REPO = { owner: 'openfilm', repo: 'examples', branch: 'main' };
/* an index read is kept a while; one that failed is tried again sooner */
const KEEP_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const NAME = /^[\w.-]+$/;

/** The index to read: the environment's, else the bundled copy; '' when there is none (no network fallback). */
let offSaid = false;
function examplesSource() {
  const named = process.env.OPENFILM_EXAMPLES_INDEX?.trim();
  if (named) return named;
  if (existsSync(BUNDLED_EXAMPLES)) return BUNDLED_EXAMPLES;
  if (!offSaid) {
    offSaid = true;
    if (process.env.OPENFILM_STUDIO_WORKER === '1') console.log(`[examples] ${EXAMPLES_OFF_REASON}`);
  }
  return '';
}

/**
 * @typedef {{ title: string, from: number, to: number }} ExampleSegment
 * @typedef {{ id: string, title: string, description: string, poster: string | null, video: string | null,
 *   duration: number | null, url: string, category: string | null, segments: ExampleSegment[],
 *   local: boolean }} Example
 */

/** "1:29" or 89 → 89; anything else → null. @param {unknown} value */
export function exampleSeconds(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const m = typeof value === 'string' ? /^(?:(\d+):)?(\d{1,2}):(\d{2})$|^(\d+(?:\.\d+)?)$/.exec(value.trim()) : null;
  if (!m) return null;
  if (m[4]) return Number(m[4]) || null;
  return (Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) || null;
}

/** A path inside the repository: names joined by slashes, no `..`. @param {unknown} path */
const repoPath = (path) => typeof path === 'string' && path.split('/').every((p) => NAME.test(p) && p !== '.' && p !== '..');

/**
 * The examples an index lists, each with the address that fetches it. Entries that are not well formed are left out.
 * @param {unknown} raw @param {string} [source] where the index was read (its repository, when it is GitHub's raw files)
 * @returns {Example[]}
 */
export function readExamples(raw, source = BUNDLED_EXAMPLES) {
  const index = /** @type {any} */ (raw);
  if (!index || typeof index !== 'object' || !Array.isArray(index.examples)) return [];
  /* an address such as .../<owner>/<repo>/<branch>/examples.json names its repository; no host need be assumed */
  const fromSource = (() => {
    try {
      const parts = new URL(source).pathname.split('/').filter(Boolean);
      return parts.at(-1) === 'examples.json' && parts.length >= 4 ? parts.slice(-4, -1) : null;
    } catch { return null; }
  })();
  const fromRepo = typeof index.repo === 'string' ? /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(index.repo) : null;
  const owner = fromRepo?.[1] ?? fromSource?.[0] ?? DEFAULT_REPO.owner;
  const repo = fromRepo?.[2] ?? fromSource?.[1] ?? DEFAULT_REPO.repo;
  const branch = typeof index.branch === 'string' && /^[\w.-]+$/.test(index.branch) ? index.branch : fromSource?.[2] ?? DEFAULT_REPO.branch;
  /** @type {Example[]} */
  const out = [];
  for (const entry of index.examples.slice(0, 50)) {
    if (!entry || typeof entry !== 'object' || !repoPath(entry.folder) || typeof entry.title !== 'string' || !entry.title.trim()) continue;
    const local = !/^https?:\/\//.test(source);
    /* the bundled copy serves its own posters; an index read from an address resolves them beside itself */
    const media = (/** @type {unknown} */ v) => (typeof v === 'string' && /^https:\/\//.test(v) ? v
      : !repoPath(v) ? null
        : local ? `/api/examples/file/${String(v).split('/').map(encodeURIComponent).join('/')}`
          : new URL(String(v), source).href);
    const segments = Array.isArray(entry.segments) ? entry.segments.slice(0, 40).flatMap((/** @type {any} */ g) => {
      const [from, to] = [exampleSeconds(g?.from) ?? (g?.from === 0 ? 0 : null), exampleSeconds(g?.to)];
      return typeof g?.title === 'string' && g.title.trim() && from != null && to != null && to > from ? [{ title: g.title.trim().slice(0, 60), from, to }] : [];
    }) : [];
    out.push({
      id: entry.folder,
      title: entry.title.trim().slice(0, 80),
      description: typeof entry.description === 'string' ? entry.description.trim().slice(0, 300) : '',
      poster: media(entry.poster),
      video: media(entry.video),
      duration: exampleSeconds(entry.duration),
      url: `https://github.com/${owner}/${repo}/tree/${branch}/${entry.folder}`,
      category: typeof entry.category === 'string' && /^[\w-]{1,30}$/.test(entry.category) ? entry.category : null,
      segments,
      /* a folder that comes with this copy (the bundled index or one read from a file), so it needs no download:
         starting it copies that folder into the library (projects.mjs importProject) */
      local,
    });
  }
  return out;
}

/**
 * A file beside an index read from this computer (its posters and previews), or null: a path inside its folder only.
 * @param {string} path @param {{ source?: string }} [options]
 */
export function exampleFile(path, { source = examplesSource() } = {}) {
  if (!repoPath(path) || !source) return null;
  if (/^https?:\/\//.test(source)) return null;
  return join(dirname(source), ...path.split('/'));
}

/** @type {Map<string, { at: number, ok: boolean, examples: Example[] }>} */
const cache = new Map();

/** @type {Map<string, Promise<Example[]>>} */
const reading = new Map();

/**
 * The examples, read from the bundled index or the one the environment names (cached a while). Never fails and never
 * asks the network unless the environment names an address: no bundled copy means no examples, and nothing fetched.
 * @param {{ source?: string, fetchImpl?: typeof fetch }} [options]
 */
export async function listExamples({ source = examplesSource(), fetchImpl = fetch } = {}) {
  if (!source) return [];
  const kept = cache.get(source);
  if (kept && Date.now() - kept.at < (kept.ok ? KEEP_MS : RETRY_MS)) return kept.examples;
  return readIndex(source, fetchImpl);
}

/** The index read now (one read at a time). */
function readIndex(/** @type {string} */ source, /** @type {typeof fetch} */ fetchImpl) {
  if (!reading.has(source)) {
    reading.set(source, fetchIndex(source, fetchImpl).finally(() => reading.delete(source)));
  }
  return /** @type {Promise<Example[]>} */ (reading.get(source));
}

async function fetchIndex(/** @type {string} */ source, /** @type {typeof fetch} */ fetchImpl) {
  let examples = /** @type {Example[]} */ ([]);
  let ok = false;
  try {
    const raw = /^https?:\/\//.test(source)
      ? await fetchImpl(source, { signal: AbortSignal.timeout(5000) }).then((res) => (res.ok ? res.json() : null))
      : JSON.parse(await readFile(source, 'utf8'));
    examples = readExamples(raw, source);
    ok = raw != null;
  } catch { /* offline, private, or not an index: none */ }
  /* a failed read keeps the last good one */
  const kept = cache.get(source);
  if (!ok && kept?.ok) { kept.at = Date.now() - KEEP_MS + RETRY_MS; return kept.examples; }
  cache.set(source, { at: Date.now(), ok, examples });
  return examples;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * An example's folder on this computer, for an agent to read how it is made (a part of it pointed at from the chat):
 * fetched from its repository into Studio's cache (`<home>/cache/examples/<id>`, fetched again after a day), or, for an
 * index read from a file, its folder beside the index. Throws when there is no such example or it cannot be fetched.
 * @param {string} id
 * @param {{ home: string, source?: string, fetchFolder: (url: string, into: string) => Promise<string>, now?: () => number }} options
 *   `fetchFolder`: a repository folder's address fetched into a folder (fetch-repo.mjs), → where it landed
 */
export async function exampleFolder(id, { home, source = examplesSource(), fetchFolder, now = Date.now }) {
  if (!repoPath(id) || id.includes('/') || !source) throw new Error('There is no such example.');
  if (!/^https?:\/\//.test(source)) {
    const dir = join(dirname(source), id);
    if (existsSync(join(dir, 'film.html'))) return dir;
    throw new Error('There is no such example.');
  }
  const example = (await listExamples({ source })).find((e) => e.id === id);
  if (!example) throw new Error('There is no such example.');
  const cache = join(home, 'cache', 'examples');
  const dir = join(cache, id);
  try { if (now() - statSync(dir).mtimeMs < DAY && existsSync(join(dir, 'film.html'))) return dir; } catch { /* not kept yet */ }
  await mkdir(cache, { recursive: true });
  const work = await mkdtemp(join(cache, `.${id}-`));
  try {
    const landed = await fetchFolder(example.url, work);
    await rm(dir, { recursive: true, force: true });
    await rename(landed, dir);
    return dir;
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
