// @ts-check
/**
 * The prompts the person keeps (方案二 D-S3): one file for the whole computer, `prompts.json` in Studio's home beside
 * prefs.json — theirs, not a project's, so every project and each place that offers them (the input's star menu, an
 * agent's answer, the library) sees the same ones.
 *
 *   GET    /api/prompts?q=&tag=&favorite=1                → { prompts }   (newest first)
 *   POST   /api/prompts      { title?, content, tags? }  → PromptAsset
 *   PUT    /api/prompts/:id  { title?, content?, tags?, favorite? } → PromptAsset
 *   DELETE /api/prompts/:id                             → { ok: true }
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from './atomic.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { studioHome } from './projects.mjs';

/** @typedef {{ id: string, title?: string, content: string, tags: string[], favorite: boolean, created: number, updated: number }} PromptAsset */
/** @typedef {import('./http.mjs').Req} Req */
/** @typedef {import('./http.mjs').Res} Res */

/** A prompt's text: what is commonly saved, and no more. */
export const PROMPT_CONTENT_MAX = 8000;
const TITLE_MAX = 200;
const TAGS_MAX = 20;
const TAG_MAX = 40;
/** The library's ceiling: the oldest go when it is reached (it is a shelf of prompts, not an archive). */
const PROMPTS_MAX = 2000;

const file = () => join(studioHome(), 'prompts.json');
const bad = (/** @type {string} */ message) => new HttpError(400, message, { code: 'bad-request' });

/** One write at a time: two prompts saved together must not lose one. */
let writing = Promise.resolve();
/** @template T @param {() => Promise<T>} work @returns {Promise<T>} */
const oneAtATime = (work) => { const next = writing.then(work); writing = next.then(() => {}, () => {}); return next; };

/** @param {unknown} raw @returns {string[]} */
const tagsOf = (raw) => (Array.isArray(raw) ? [...new Set(raw.filter((one) => typeof one === 'string' && one.trim()).map((one) => String(one).trim().slice(0, TAG_MAX)))].slice(0, TAGS_MAX) : []);
/** @param {unknown} raw */
const titleOf = (raw) => (typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, TITLE_MAX) : undefined);
/** @param {unknown} raw */
const contentOf = (raw) => {
  if (typeof raw !== 'string' || !raw.trim()) throw bad('content: the prompt itself');
  if (raw.length > PROMPT_CONTENT_MAX) throw bad(`content: at most ${PROMPT_CONTENT_MAX} characters`);
  return raw;
};

/** What is kept, in shape; anything else in the file is not a prompt. @param {any} one @returns {PromptAsset | null} */
const promptOf = (one) => (one && typeof one === 'object' && typeof one.id === 'string' && one.id && typeof one.content === 'string' && typeof one.created === 'number'
  ? {
    id: one.id, content: one.content.slice(0, PROMPT_CONTENT_MAX), tags: tagsOf(one.tags), favorite: one.favorite === true,
    created: one.created, updated: typeof one.updated === 'number' ? one.updated : one.created,
    ...(titleOf(one.title) ? { title: titleOf(one.title) } : {}),
  }
  : null);

/** Every prompt kept, newest first. @returns {Promise<PromptAsset[]>} */
export async function readPrompts() {
  /* a file that is not there, or is not JSON any more (half-written by something else), is an empty shelf, not a crash */
  const raw = await readFile(file(), 'utf8').then((text) => JSON.parse(text), () => null).catch(() => null);
  const list = Array.isArray(raw?.prompts) ? raw.prompts : [];
  return list.map(promptOf).filter((/** @type {PromptAsset | null} */ one) => one !== null)
    .sort((/** @type {PromptAsset} */ a, /** @type {PromptAsset} */ b) => b.created - a.created);
}

/**
 * Read, change and write in one go: two prompts saved together must not lose one. Nothing is written when the change
 * is refused (it throws before the write).
 * @template T @param {(prompts: PromptAsset[]) => { prompts: PromptAsset[], out: T } | Promise<{ prompts: PromptAsset[], out: T }>} work @returns {Promise<T>}
 */
const change = (work) => oneAtATime(async () => {
  const { prompts, out } = await work(await readPrompts());
  await mkdir(studioHome(), { recursive: true });
  await writeAtomic(file(), `${JSON.stringify({ prompts: prompts.slice(0, PROMPTS_MAX) }, null, 1)}\n`);
  return out;
});

/**
 * `/api/prompts`. Always answers: what is not a route here is a 404 of its own.
 * @param {Req} req @param {Res} res @param {string[]} rest
 */
export async function promptsRoute(req, res, rest) {
  if (rest.length === 0 && req.method === 'GET') {
    const url = new URL(req.url ?? '/', 'http://studio');
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const tag = (url.searchParams.get('tag') ?? '').trim();
    const favorite = url.searchParams.get('favorite') === '1';
    const prompts = (await readPrompts()).filter((one) => (!favorite || one.favorite)
      && (!tag || one.tags.includes(tag))
      && (!q || one.content.toLowerCase().includes(q) || (one.title ?? '').toLowerCase().includes(q) || one.tags.some((one) => one.toLowerCase().includes(q))));
    return json(res, 200, { prompts });
  }
  if (rest.length === 0 && req.method === 'POST') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const now = Date.now();
    const title = titleOf(body.title);
    const content = contentOf(body.content);
    const tags = tagsOf(body.tags);
    const made = await change((prompts) => {
      /** @type {PromptAsset} */
      const one = { id: `p_${randomUUID().slice(0, 12)}`, content, tags, favorite: false, created: now, updated: now, ...(title ? { title } : {}) };
      return { prompts: [one, ...prompts], out: one };
    });
    return json(res, 200, made);
  }
  if (rest.length === 1 && req.method === 'PUT') {
    const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
    const content = body.content === undefined ? undefined : contentOf(body.content);
    const next = await change((prompts) => {
      const at = prompts.findIndex((one) => one.id === rest[0]);
      if (at < 0) throw new HttpError(404, 'no such prompt', { code: 'no-prompt' });
      const was = prompts[at];
      const title = body.title === undefined ? was.title : titleOf(body.title);
      /** @type {PromptAsset} */
      const one = {
        ...was,
        content: content ?? was.content,
        tags: body.tags === undefined ? was.tags : tagsOf(body.tags),
        favorite: typeof body.favorite === 'boolean' ? body.favorite : was.favorite,
        updated: Date.now(),
      };
      if (title) one.title = title; else delete one.title;
      prompts[at] = one;
      return { prompts, out: one };
    });
    return json(res, 200, next);
  }
  if (rest.length === 1 && req.method === 'DELETE') {
    await change((prompts) => {
      if (!prompts.some((one) => one.id === rest[0])) throw new HttpError(404, 'no such prompt', { code: 'no-prompt' });
      return { prompts: prompts.filter((one) => one.id !== rest[0]), out: true };
    });
    return json(res, 200, { ok: true });
  }
  throw new HttpError(404, 'no such prompts API', { code: 'no-such-api' });
}
