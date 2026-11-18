// @ts-check
/**
 * Semantic search of the library: what is asked and what each thing is, as vectors of one small multilingual sentence
 * model (multilingual-e5-small, int8, src/sentence-model.mjs), compared by cosine, so `sad goodbye at a train station`
 * finds a farewell on strings with no word in common. library-search.mjs merges its order with the keyword search's,
 * by reciprocal rank.
 *
 * The comparing is OpenFilm's service's (`POST /v1/library/search`, free, no account, the words of the search and
 * nothing else): it keeps the model and every thing's vector, so this computer keeps only the library's catalog and
 * its keyword index, and downloads and runs no model. Offline, the service not answering, or the words not allowed to
 * go out: the keyword search alone.
 *
 * The words go out only when the person agreed to it (Settings → Services, `librarySemanticRemote`: off until they
 * turn it on). Until then, and whenever the service does not answer, nothing leaves this computer. The address is
 * OPENFILM_API_URL (a flavor or a deployment may name another), else the upstream's — our own domain is not settled
 * yet, so that one is a placeholder (src/library-remote.mjs). What went out, and why it did not, is said by
 * semanticState() and written to Studio's log (never the words themselves).
 *
 *   library/vectors.i8, vectors.json   each thing's vector, made with the model (scripts/library-vectors.mjs) from
 *                                      what it is (passageOf), as the service searches them: published with the
 *                                      library, not part of the package
 *   library/models.json                the model's files and its runtime, for making them
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSettings } from '../studio/server/keys.mjs';
import { serviceUrl } from '../studio/server/providers/common.mjs';
import { builtInRoot, libraryFileFetched } from '../studio/server/library.mjs';
import { loadEmbedder } from './sentence-model.mjs';
import { DEFAULT_API, REMOTE_NO_ANSWER_REASON, REMOTE_OFF_BY_CHOICE_REASON, REMOTE_OFF_REASON, remoteAllowed } from './library-remote.mjs';

/** @typedef {{ path: string, bytes: number, sha256: string }} ModelFile */
/** @typedef {{ version: number, model: string, dims: number, onnx: string, tokenizer: string, runtime: string, files: ModelFile[] }} Manifest */

/** The model and its runtime, as library/models.json lists them; null without one. @returns {Manifest | null} */
export function manifest() {
  try { return JSON.parse(readFileSync(join(builtInRoot(), 'models.json'), 'utf8')); } catch { return null; }
}

/** @type {Promise<(text: string) => Promise<Float32Array>> | null} */
let loading = null;

/**
 * The model run here, from the library's files on this computer, fetching a published file first when it is not here
 * yet (the e5 model ships on demand, not in the package). Failed loads clear the singleton so a later call retries.
 */
export function embedder(m = /** @type {Manifest} */ (manifest())) {
  if (!m) return Promise.reject(new Error('no library model manifest'));
  loading ??= (async () => {
    /* 清单里每个文件的大小与 sha256：下完要过这一关才算数 */
    const checks = new Map((m.files ?? []).map((f) => [f.path, { bytes: f.bytes, sha256: f.sha256 }]));
    const at = (/** @type {string} */ rel) => libraryFileFetched(rel, { check: checks.get(rel) ?? {} });
    const [runtime, onnx, tokenizer] = await Promise.all([at(m.runtime), at(m.onnx), at(m.tokenizer)]);
    if (!runtime || !onnx || !tokenizer) throw new Error('semantic model files unavailable');
    return loadEmbedder({ runtime, onnx, tokenizer });
  })();
  // 失败置回 null 允许重试：??= 只认 null， rejected promise 不会自己清掉
  loading.catch(() => { loading = null; });
  return loading;
}

/* ── the things' vectors ─────────────────────────────────────────────────────────────────────────────────────── */

/**
 * What a thing is, in the words its vector is made from: its category, names (English and Chinese), what it is about,
 * its group, its tags (English and Chinese), how lively it is and its tempo.
 * @param {{ cat: string, group: string, name: Record<string, string>, about?: string, tags?: string[], energy?: number, bpm?: number }} item
 * @param {{ byId: Map<string, { name: Record<string, string> }> }} vocab the tags (library-words.mjs vocabulary)
 * @param {{ name: Record<string, string> } | undefined} group
 */
export function passageOf(item, vocab, group) {
  const tags = (item.tags ?? []).map((t) => vocab.byId.get(t)?.name).filter(Boolean);
  const lively = ['', 'very calm', 'calm', 'moderate', 'lively', 'very energetic'][item.energy ?? 0] ?? '';
  return [`passage: ${item.cat}: ${item.name.en} (${item.name['zh-CN']}).`, item.about ?? '', group ? `${group.name.en}.` : '',
    tags.length ? `${tags.map((n) => n?.en).join(', ')}. ${tags.map((n) => n?.['zh-CN']).join('，')}.` : '',
    [lively, item.bpm ? `${item.bpm} bpm` : ''].filter(Boolean).join(', ')].filter(Boolean).join(' ');
}

/** How long a search waits for the service before it goes on with keywords alone. */
export const SEARCH_TIMEOUT_MS = 2500;
/** What was asked lately, and what the service said (a Studio running asks the same again as the person types). */
const asked = new Map();

/** @typedef {{ used: boolean, reason: string, cat: string, at: string }} SemanticState */

/** The last search's own account: whether the words went out, and why they did not. @type {SemanticState} */
let last = { used: false, reason: REMOTE_OFF_REASON, cat: '', at: '' };
/** What was already said, so the same thing is not said again and again (a person typing is many searches). */
let said = '';

/**
 * The last semantic search's account of the person's words: whether they went out, and why they did not. The page
 * shows the reason; the log says it too.
 * @returns {SemanticState & { base: string }}
 */
export function semanticState() {
  return { ...last, base: serviceUrl('API', DEFAULT_API) };
}

/**
 * Say what this search did with the words: in the state the page reads, and in Studio's log (one line, the words
 * themselves never). Only Studio's log: a command's own words stay its own.
 * @param {boolean} used @param {string} reason @param {string} cat
 */
function note(used, reason, cat) {
  last = { used, reason, cat, at: new Date().toISOString() };
  const line = used
    ? `语义排序：搜索词已发给服务方（类别 ${cat}）${reason ? `——${reason}` : ''}`
    : `语义排序：搜索词没有发出（类别 ${cat}）——${reason}`;
  /* the same thing said again is not said again: only a search that really sends something is worth a line each */
  if (!used && line === said) return;
  said = line;
  if (process.env.OPENFILM_STUDIO_WORKER === '1') console.log(`[library] ${line}`);
}

/**
 * The things of the category `cat` nearest in meaning to what was asked, the nearest first, at most `limit`: [id,
 * cosine], as OpenFilm's service ranks them. Null when it does not answer in time, answers something else, or the
 * words are not allowed to go out (the default: the keyword search alone).
 * @param {string} query @param {string} cat @param {number} [limit]
 * @returns {Promise<[string, number][] | null>}
 */
export async function nearest(query, cat, limit = 50) {
  const settings = await readSettings();
  /* turned off in Settings → Services: words alone */
  if (settings.libraryOff) { note(false, REMOTE_OFF_BY_CHOICE_REASON, cat); return null; }
  /* the person did not agree to their words going out: they stay here (the default) */
  if (!remoteAllowed(settings)) { note(false, REMOTE_OFF_REASON, cat); return null; }
  const key = `${cat}\n${limit}\n${query}`;
  if (asked.has(key)) return asked.get(key);
  try {
    const res = await fetch(`${serviceUrl('API', DEFAULT_API)}/v1/library/search`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: query, cat, limit }),
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!res.ok) { note(true, REMOTE_NO_ANSWER_REASON, cat); return null; }
    const { found } = /** @type {{ found?: unknown }} */ (await res.json());
    if (!Array.isArray(found) || !found.every((f) => Array.isArray(f) && typeof f[0] === 'string' && typeof f[1] === 'number')) { note(true, REMOTE_NO_ANSWER_REASON, cat); return null; }
    if (asked.size >= 200) asked.delete(asked.keys().next().value);
    asked.set(key, found);
    note(true, '', cat);
    return /** @type {[string, number][]} */ (found);
  } catch {
    note(true, REMOTE_NO_ANSWER_REASON, cat);
    return null;
  }
}
