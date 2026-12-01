// @ts-check
/**
 * Mozart AI with the person's own key: songs (music) with Hans 2.0. REST API (https://mozartai.com/developers),
 * the key as `Authorization: Bearer mzk_…`, every write with its own `idempotency-key` (the same key replays the
 * first answer instead of making a second song).
 *
 * A song is a job: `POST /v1/songs` answers at once with a job id, the job is waited for until it settles
 * (`POST /v1/jobs/wait`, at most 25 s per call, a song takes two to three minutes), and the finished song is
 * fetched by a signed address (`POST /v1/songs/{id}/download`). One request makes two takes; the first is the one
 * that lands in the project. The model makes songs of its own length, so `--sec` is not asked of it.
 */
import { randomUUID } from 'node:crypto';
import { billedBy, call, download, landing, modelOf, mp3Seconds, needed, notes, number, serviceUrl, text } from './common.mjs';

/** @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').RunContext} RunContext */

const NAME = 'Mozart AI';
/** the models it makes songs with, the default first (https://mozartai.com/developers/docs/reference/models-list) */
const MODELS = { music: [{ id: 'hans-2', name: 'Hans 2.0' }] };
/** How long one wait call may hold, at most (the service's own limit). */
const WAIT_SECONDS = 25;

/** @type {Provider} */
export default {
  id: 'mozartai',
  name: NAME,
  env: 'MOZART_API_KEY',
  keysUrl: 'https://mozartai.com/app/developer/keys',
  billingUrl: 'https://mozartai.com/app/developer',
  pricingUrl: 'https://mozartai.com/developers/pricing',
  verbs: ['music'],
  models: MODELS,
  checkKey(key) {
    if (!key.startsWith('mzk_')) throw new Error('A Mozart AI key starts with mzk_: take it from mozartai.com/app/developer/keys.');
  },
  async run(verb, args, ctx) {
    if (verb !== 'music') throw new Error(`${NAME} does not do ${verb}.`);
    const base = serviceUrl('MOZART', 'https://api.mozartai.com/v1');
    const auth = { authorization: `Bearer ${ctx.key}`, 'content-type': 'application/json' };
    const prompt = needed(args, 'prompt');
    const model = modelOf(MODELS, 'music', ctx);
    const said = [];
    const lyrics = text(args.lyrics);
    const instrumental = args.instrumental === true || text(args.instrumental) === 'true';
    if (instrumental && lyrics) throw new Error('--instrumental and --lyrics cannot both be given: Mozart AI makes songs with words or without them.');
    /* the style is part of what the song should be; there is no separate field for it */
    const style = text(args.style);
    const asked = number(args.sec);
    if (asked !== null) said.push(`--sec: Hans 2.0 makes songs of its own length: ${asked} s was not asked of it.`);

    const started = await (await call(NAME, `${base}/songs`, {
      method: 'POST',
      headers: { ...auth, 'idempotency-key': randomUUID() },
      body: JSON.stringify({
        prompt: style ? `${prompt} (${style})` : prompt,
        model,
        ...(instrumental ? { instrumental: true } : {}),
        ...(lyrics ? { lyrics } : {}),
      }),
    }, ctx)).json();
    const jobId = text(started?.job?.id);
    if (!jobId) throw new Error(`${NAME} did not start the song.`);

    /* the job until it settles: the files are ready, or it failed */
    let job = null;
    for (;;) {
      const waited = await (await call(NAME, `${base}/jobs/wait`, {
        method: 'POST', headers: auth,
        body: JSON.stringify({ job_ids: [jobId], until: 'complete', wait_seconds: WAIT_SECONDS }),
      }, ctx)).json();
      const one = Array.isArray(waited?.jobs) ? waited.jobs[0] : null;
      if (!one) throw new Error(`${NAME} lost the song job.`);
      if (one.status === 'failed') throw new Error(`${NAME} could not make the song: ${text(one.error?.message) || 'the job failed'}.`);
      if (waited.all_settled === true || one.status === 'succeeded') { job = one; break; }
    }

    const songs = (Array.isArray(job.song_ids) ? job.song_ids : []).map(text).filter(Boolean);
    const songId = songs[0];
    if (!songId) throw new Error(`${NAME} made no song.`);
    const signed = await (await call(NAME, `${base}/songs/${songId}/download`, {
      method: 'POST', headers: auth, body: JSON.stringify({ format: 'mp3' }),
    }, ctx)).json();
    const url = text(signed?.url);
    if (!url) throw new Error(`${NAME} did not give the song's address.`);
    const { bytes } = await download(NAME, url, ctx);

    /* the length the service says the song has; the MP3's size only when it says none */
    const output = (Array.isArray(job.outputs) ? job.outputs : []).find((/** @type {any} */ o) => o?.type === 'audio' && (!text(o.song_id) || text(o.song_id) === songId));
    const dur = number(output?.duration_seconds) ?? mp3Seconds(bytes);
    const path = landing('audio/music', args.out, 'mp3');
    if (songs.length > 1) said.push(`Mozart AI made ${songs.length} takes; the first is the one in the project.`);
    return {
      files: [{ path, bytes }],
      index: [{ src: path, kind: 'audio', ...(dur !== null ? { dur } : {}), from: { mode: 'generate', prompt, provider: 'mozartai', model } }],
      receipt: { provider: 'mozartai', model, src: path, dur, ...notes(said) },
      cost: billedBy(NAME),
    };
  },
};
