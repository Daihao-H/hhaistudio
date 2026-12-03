// @ts-check
/**
 * Mozart AI, as the person's Mozart account is signed into it: songs (music) over its music MCP server
 * (https://api.mozartai.com/mcp).
 *
 * The REST API would need a paid plan of its own (a key alone cannot make a song), so the music comes from the MCP
 * server instead: the person signs in once, in their browser (sign-in.mjs), and every song spends the plan's credits.
 *
 * A song is a job: `create_song` answers at once with a job id, the job is waited for until it settles (`get_job`, at
 * most 25 s per call, a song takes two to three minutes), and each finished song is fetched by a signed address
 * (`get_download_link`). One request makes two takes, as Mozart's own site does, and both land in the project
 * (`<out>.mp3` and `<out>_2.mp3`). The model makes songs of its own length, so `--sec` is not asked of it.
 */
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { billedBy, download, landing, mp3Seconds, needed, notes, number, sleep, text } from './common.mjs';
import { MARKER, authorizeUrl, callTool, clearSession, exchangeCode, newIdempotencyKey, readSession, registerClient, revokeToken, sessionFile, writeSession } from './mozart-mcp.mjs';

/** @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').RunContext} RunContext */

const NAME = 'Mozart AI';
/** the models it makes songs with, the default first (the service says which, in `list_models`) */
const MODELS = { music: /** @type {{ id: string, name: string }[]} */ ([]) };
/** the model it makes songs with when the service says nothing */
const FALLBACK_MODEL = 'hans-2';
/** the model that remakes a piece of audio in another style (a cover); it is not a song model, so it is not in MODELS */
const COVER_MODEL = 'hans-2-cover';
/** what a file is, as the upload is told, by its extension */
const TYPES = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.aac': 'audio/aac' };
/** what each model is, as the service says: can it take a length, does it sing */
const FACTS = new Map();
/** How long one wait call may hold, at most (the service's own limit is 8 s). */
const WAIT_SECONDS = 8;
/** How long what the service offers is taken as it was, and how soon to ask again when it could not be reached. */
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 30_000;

/** The client registered for the sign-in now going on, so the code is traded with the same client. */
let signing = /** @type {{ client_id: string, redirect_uri: string } | null} */ (null);
/** When the models were last asked for, and when to ask again. */
let askedAt = 0;

/** Whether the person is signed in: 会话文件在，且是一份读得出来的会话（截断/损坏的文件不算登录，
 *  否则设置页显示已连接、每次调用却都失败）。 */
const signedIn = () => {
  try {
    const raw = JSON.parse(readFileSync(sessionFile(), 'utf8'));
    return typeof raw?.access_token === 'string' && raw.access_token.length > 0;
  } catch { return false; }
};

/** Who the person is signed in as (the account's email), as the last `whoami` said it. */
async function accountOf() {
  const session = await readSession();
  if (!session) return null;
  if (session.email) return session.email;
  try {
    const answer = await callTool('whoami', {});
    const email = text(answer?.email) || text(answer?.account?.email) || text(answer?.user?.email);
    if (!email) return null;
    await writeSession({ ...session, email });
    return email;
  } catch { return null; }
}

/**
 * The models the service offers now, as it says (`list_models`): the ones that make a song (or a cover of one), the
 * default first. The service cannot be reached: what it said last stays.
 */
async function takeModels() {
  const answer = await callTool('list_models', {});
  const list = Array.isArray(answer?.data) ? answer.data : [];
  const models = /** @type {{ id: string, name: string, isDefault: boolean, sings: boolean, maxDuration: number | null }[]} */ (list
    /* only the models `create_song` takes: Hans 2.0 makes a new song. Cover, Inpaint and Stem are other tools, on an
       existing song, and their models are refused here (the service's own list names them for those tools) */
    .filter((/** @type {any} */ m) => Array.isArray(m?.capabilities) && m.capabilities.includes('song'))
    .map((/** @type {any} */ m) => ({
      id: String(m.id),
      name: String(m.name ?? m.id),
      isDefault: m?.is_default === true,
      sings: true,
      maxDuration: number(m?.max_duration_seconds),
    })));
  if (!models.length) return;
  /* the service's default first (a cover model is default for covers, not for a song) */
  MODELS.music = models
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
    .map(({ id, name }) => ({ id, name }));
  FACTS.clear();
  for (const one of models) FACTS.set(one.id, one);
}

/**
 * Which of `list` a run uses: the one asked for while the service has it, else the first, else `fallback`.
 * @param {{ id: string }[]} list @param {string | undefined} chosen @param {string} [fallback]
 */
export function pickModel(list, chosen, fallback = FALLBACK_MODEL) {
  if (chosen && list.some((m) => m.id === chosen)) return chosen;
  return list[0]?.id ?? fallback;
}

/** The model a run uses: the person's choice while the service has it, else its first, else Hans 2.0. */
function modelFor(/** @type {string | undefined} */ chosen) {
  return pickModel(MODELS.music, chosen);
}

/** What a song is asked for with: the style is part of what the song should be (there is no separate field).
 * @param {string} prompt @param {string} style */
export const songPrompt = (prompt, style) => (style ? `${prompt} (${style})` : prompt);

/** Whether a run asks for words, none, or neither (to have lyrics written from the prompt). Both at once is refused.
 * @param {string} lyrics @param {boolean} instrumental @returns {'sung' | 'instrumental' | 'written'} */
export function vocalKind(lyrics, instrumental) {
  if (lyrics && instrumental) throw new Error('--instrumental and --lyrics cannot both be given: Mozart AI makes songs with words or without them.');
  return instrumental ? 'instrumental' : lyrics ? 'sung' : 'written';
}

/** The file of the project sent to Mozart for a cover, and the upload id it is known by.
 * @param {string} root @param {string} rel */
async function uploadOf(root, rel) {
  const abs = join(root, rel);
  const bytes = await readFile(abs);
  const filename = basename(abs);
  const type = TYPES[/** @type {keyof TYPES} */ (extname(abs).toLowerCase())] ?? 'application/octet-stream';
  const made = await callTool('create_upload_link', {
    purpose: 'cover', filename, content_type: type, size_bytes: bytes.length,
  }, { idempotencyKey: newIdempotencyKey() });
  const uploadId = text(made?.upload_id);
  const url = text(made?.upload_url);
  if (!uploadId || !url) throw new Error(`${NAME} did not take the file: no upload link.`);
  let sent = await fetch(url, { method: 'PUT', headers: { 'content-type': type }, body: bytes });
  if (!sent.ok) sent = await fetch(url, { method: 'POST', headers: { 'content-type': type }, body: bytes });
  if (!sent.ok) throw new Error(`${NAME} did not take ${filename} (${sent.status}).`);
  return uploadId;
}

/**
 * The name of the `i`-th take a request made, from `--out`: `<out>`, then `<out>_2`, `<out>_3`, ... (the same numbering
 * an image search's pictures take).
 * @param {unknown} out @param {number} i
 */
export function takeName(out, i) {
  const named = text(out);
  return i === 0 ? named : `${named.replace(/\.[a-z0-9]{2,4}$/i, '')}_${i + 1}`;
}

/** The job until it settles, and each of the songs it made, fetched: what lands in the project.
 * @param {string} jobId @param {Record<string, any>} args @param {RunContext} ctx */
async function collect(jobId, args, ctx) {
  let job = null;
  for (;;) {
    const waited = await callTool('get_job', { job_ids: [jobId], until: 'complete', wait_seconds: WAIT_SECONDS });
    const one = Array.isArray(waited?.jobs) ? waited.jobs[0] : null;
    if (!one) throw new Error(`${NAME} lost the job.`);
    if (one.status === 'failed') throw new Error(`${NAME} could not make it: ${text(one.error?.message) || 'the job failed'}.`);
    if (waited.all_settled === true || one.status === 'succeeded') { job = one; break; }
  }
  const songs = (Array.isArray(job.song_ids) ? job.song_ids : []).map(text).filter(Boolean);
  if (!songs.length) throw new Error(`${NAME} made no song.`);
  const outputs = Array.isArray(job.outputs) ? job.outputs : [];
  /** @type {{ songId: string, bytes: Uint8Array, dur: number | null, path: string }[]} */
  const takes = [];
  /** @type {string[]} */
  const missed = [];
  /* both takes of one request land: the first is `<out>`, the second (and any after it) `<out>_2`, ... */
  for (const [i, songId] of songs.entries()) {
    try {
      /* the song's address: its own output in the job, else asked for (the address that does not end) */
      const output = outputs.find((/** @type {any} */ o) => o?.type === 'audio' && text(o.song_id) === songId)
        ?? (songs.length === 1 ? outputs.find((/** @type {any} */ o) => o?.type === 'audio' && !text(o.song_id)) : undefined);
      let url = text(output?.url);
      if (!url) {
        const signed = await callTool('get_download_link', { song_id: songId, format: 'mp3' });
        url = text(signed?.url);
      }
      if (!url) throw new Error(`${NAME} did not give the song's address.`);
      const { bytes } = await download(NAME, url, ctx);
      /* the length the service says the song has; the MP3's size only when it says none */
      const dur = number(output?.duration_seconds) ?? mp3Seconds(bytes);
      takes.push({ songId, bytes, dur, path: landing('audio/music', takeName(args.out, i), 'mp3') });
    } catch (e) {
      if (ctx.signal?.aborted || !takes.length) throw e;
      missed.push(`Take ${i + 1} of ${songs.length} could not be fetched (${e instanceof Error ? e.message : String(e)}); ${takes.length} landed.`);
    }
  }
  return { job, songs, takes, missed };
}

/** @type {Provider} */
export default {
  id: 'mozartai',
  name: NAME,
  env: '',
  keysUrl: 'https://mozartai.com/app',
  billingUrl: 'https://mozartai.com/app/developer',
  verbs: ['music'],
  models: MODELS,
  /* connected only while the session is there: a kept key left behind (an older REST key, say) is not a sign-in */
  signedIn: () => signedIn(),
  signIn: {
    page: 'https://mozartai.com/app',
    token: '',
    /* the person signed out: the token taken back at Mozart, and the session forgotten here */
    revoke: async () => {
      const session = await readSession();
      await revokeToken(session?.refresh_token ?? session?.access_token);
      await clearSession();
    },
    /* the address the person signs in at: a client registered on the spot, with this run's callback */
    authorize: async ({ port, state, challenge }) => {
      const redirect_uri = `http://127.0.0.1:${port}/callback`;
      const client_id = await registerClient(redirect_uri);
      signing = { client_id, redirect_uri };
      return authorizeUrl({ client_id, redirect_uri, challenge, state });
    },
    /* the code traded for a token, and the session kept */
    exchange: async ({ code, verifier, port }) => {
      const redirect_uri = `http://127.0.0.1:${port}/callback`;
      const client_id = signing?.client_id ?? await registerClient(redirect_uri);
      const got = await exchangeCode({ code, verifier, client_id, redirect_uri: signing?.redirect_uri ?? redirect_uri });
      await writeSession({ ...got, client_id, email: null });
      signing = null;
      return { token: MARKER, email: await accountOf() };
    },
  },
  /**
   * What the service offers now, asked again when it was last asked a while ago (`force`: now). It cannot be reached:
   * what it said last stays.
   */
  async refresh({ force = false } = {}) {
    if (!signedIn()) return;
    if (!force && Date.now() < askedAt) return;
    try {
      await takeModels();
      askedAt = Date.now() + FRESH_MS;
    } catch {
      /* unreachable: what it offered last stays, and it is asked again soon */
      askedAt = Date.now() + RETRY_MS;
    }
  },
  async run(verb, args, ctx) {
    if (verb !== 'music') throw new Error(`${NAME} does not do ${verb}.`);
    const prompt = needed(args, 'prompt');
    const said = [];
    const lyrics = text(args.lyrics);
    const instrumental = args.instrumental === true || text(args.instrumental) === 'true';
    const vocal = vocalKind(lyrics, instrumental);
    /* the style is part of what the song should be; there is no separate field for it */
    const style = text(args.style);
    const title = text(args.title);
    const asked = number(args.sec);

    await this.refresh?.({ force: true }).catch(() => {});
    const saidPrompt = songPrompt(prompt, style);

    /* a cover: one piece of the project's audio is sent to Mozart and remade in another style, melody kept */
    const source = text(args.source);
    if (source) {
      if (asked !== null) said.push('--sec: a cover keeps the length of the audio it is made from, so the length asked for was not used.');
      const uploadId = await uploadOf(ctx.root, source);
      /* the price first, without spending: a cover request costs 27 credits and makes two covers */
      let credits = null;
      try {
        const estimate = await callTool('estimate_cost', { operation: 'covers.create', model: COVER_MODEL });
        credits = number(estimate?.credits_required) ?? number(estimate?.credits);
      } catch { /* the price is a nicety: the cover is made either way */ }
      /* an uploaded file must be given words or be instrumental; with neither it is remade without vocals */
      if (vocal === 'written') said.push('No lyrics were given, so the cover is made without vocals.');
      const key = newIdempotencyKey();
      let started = null;
      /* the upload can take a moment to be ready; the same key keeps a retry from being a second cover */
      for (let tries = 0; !started; tries += 1) {
        try {
          started = await callTool('create_cover', {
            prompt: saidPrompt,
            source_upload_id: uploadId,
            model: COVER_MODEL,
            ...(vocal === 'sung' ? { lyrics } : { instrumental: true }),
            ...(title ? { title } : {}),
          }, { idempotencyKey: key });
        } catch (e) {
          if (tries >= 9 || !/ready|pending|processing/i.test(String(/** @type {Error} */ (e)?.message))) throw e;
          await sleep(2000, ctx.signal);
        }
      }
      const jobId = text(started?.job?.id);
      if (!jobId) throw new Error(`${NAME} did not start the cover.`);
      const one = await collect(jobId, args, ctx);
      said.push(...one.missed);
      const charged = number(one.job.credits_charged) ?? credits;
      const takes = one.takes.map((take) => ({ src: take.path, ...(take.dur !== null ? { dur: take.dur } : {}) }));
      return {
        files: one.takes.map((take) => ({ path: take.path, bytes: take.bytes })),
        index: takes.map((take) => ({ ...take, kind: 'audio', from: { mode: 'cover', prompt, provider: 'mozartai', model: COVER_MODEL } })),
        receipt: { provider: 'mozartai', model: COVER_MODEL, src: takes[0]?.src, dur: takes[0]?.dur ?? null, takes, jobId, ...(charged !== null ? { credits: charged } : {}), ...notes(said) },
        cost: billedBy(NAME),
      };
    }

    const model = modelFor(ctx.model);
    /* only a model that takes a length is asked for one (Hans 2.0 makes songs of its own length) */
    const facts = FACTS.get(model);
    const takesLength = number(facts?.maxDuration) !== null;
    if (asked !== null && !takesLength) said.push(`--sec: ${facts?.name ?? model} makes songs of its own length: ${asked} s was not asked of it.`);

    /* the price first, without spending: a song request costs 25 credits and makes two songs */
    let credits = null;
    try {
      const estimate = await callTool('estimate_cost', { operation: 'songs.create', model });
      credits = number(estimate?.credits_required) ?? number(estimate?.credits);
    } catch { /* the price is a nicety: the song is made either way */ }

    /* the song itself: a job that answers at once, with the key that keeps a retry from making a second song */
    const started = await callTool('create_song', {
      prompt: saidPrompt,
      model,
      ...(vocal === 'sung' ? { lyrics } : vocal === 'instrumental' ? { instrumental: true } : {}),
      ...(title ? { title } : {}),
      ...(asked !== null && takesLength ? { duration_seconds: asked } : {}),
    }, { idempotencyKey: newIdempotencyKey() });
    const jobId = text(started?.job?.id);
    if (!jobId) throw new Error(`${NAME} did not start the song.`);

    const one = await collect(jobId, args, ctx);
    said.push(...one.missed);
    const charged = number(one.job.credits_charged) ?? credits;
    const takes = one.takes.map((take) => ({ src: take.path, ...(take.dur !== null ? { dur: take.dur } : {}) }));
    return {
      files: one.takes.map((take) => ({ path: take.path, bytes: take.bytes })),
      index: takes.map((take) => ({ ...take, kind: 'audio', from: { mode: 'generate', prompt, provider: 'mozartai', model } })),
      receipt: { provider: 'mozartai', model, src: takes[0]?.src, dur: takes[0]?.dur ?? null, takes, jobId, ...(charged !== null ? { credits: charged } : {}), ...notes(said) },
      cost: billedBy(NAME),
    };
  },
};
