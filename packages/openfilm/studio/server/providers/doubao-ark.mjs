// @ts-check
/**
 * Doubao Seed Audio 1.5 on Volcano Ark: text-to-audio, reference dubbing and video dubbing.
 *
 * This is a different service, key and endpoint from providers/doubao.mjs (Volcengine Speech ASR). Ark's generation
 * call is synchronous: a success answers with artifact URLs, never a task id, so there is nothing to poll. Those URLs
 * live 24 h and allow 100 downloads: every one of them is fetched and landed before `run` returns.
 *
 * A video input is fetched by the service from an address: HTTP(S) or `tos://`, never inline base64. Where the run can
 * make a temporary public address for a project file (`ctx.link`) it is used; with a person's own key there is usually
 * nowhere to put one, and the run says so instead of inventing an address. Reference recordings may go inline.
 */
import { billedBy, call, dataUri, download, landing, list, mediaSeconds, mp3Seconds, mp4Facts, needed, number, serviceUrl, text, wavSeconds } from './common.mjs';

/** @typedef {import('./contract.mjs').RunContext} RunContext */
/** @typedef {import('./contract.mjs').RunResult} RunResult */

const NAME = 'Doubao Ark';
const ID = 'doubao-ark';
const MODEL = 'doubao-seed-audio-1-5-261128';
const ORIGIN = 'https://ark.cn-beijing.volces.com';
const ENDPOINT = '/api/v3/contents/generations';
const DIR = 'audio/seed-audio';
const MODES = /** @type {const} */ (['text', 'dub', 'translate']);
const INCLUDES = /** @type {const} */ (['video_url', 'subtitles.srt', 'subtitles.jsonl', 'subtitles_source.srt', 'subtitles_source.jsonl']);
const FORMATS = /** @type {Record<string, string>} */ ({ wav: 'wav', mp3: 'mp3', pcm: 'pcm', ogg_opus: 'ogg' });
const MAX_VIDEO_SEC = 6 * 60;
const TIMEOUT_MS = 900_000;

/** A flag as an optional number. */
const amount = (/** @type {unknown} */ v) => { const n = number(v); return n === null ? undefined : n; };
/** The rates the service refuses in video dubbing (and in stem separation). */
const ratesOf = (/** @type {Record<string, unknown>} */ args) => ({ speech_rate: amount(args['speech-rate']), loudness_rate: amount(args['loudness-rate']), pitch_rate: amount(args['pitch-rate']) });
/** Whether this run has any of the three rate dials set. */
const hasRates = (/** @type {Record<string, unknown>} */ args) => Object.values(ratesOf(args)).some((v) => v !== undefined);
/** A future stem-separation run refuses the same dials as video dubbing. */
const separating = (/** @type {Record<string, unknown>} */ args) => args.stem === true || ['stem', 'separate', 'stem-separate'].includes(text(args.mode));

/** A video longer than six minutes is refused before anything is submitted. @param {number | null} seconds */
export function checkVideoLength(seconds) {
  if (seconds !== null && Number.isFinite(seconds) && seconds > MAX_VIDEO_SEC) {
    throw new Error(`--video: Doubao Seed Audio takes videos up to 6 minutes; this one is ${Math.round(seconds)} s. Cut a shorter clip first. Nothing was submitted.`);
  }
}

/**
 * A project video as an address Ark can fetch: the run's temporary public HTTPS address when it can make one, else a
 * plain sentence saying what is needed. Never base64, never a guessed address.
 * @param {string} path @param {RunContext} ctx
 */
export async function videoAddress(path, ctx) {
  const made = typeof ctx.link === 'function' ? text(await ctx.link(path)) : '';
  if (!made) throw new Error(`--video ${path}: Seed Audio fetches a video from a public HTTP(S) address or a tos:// URI, not from base64. With your own ARK_API_KEY this Studio has nowhere to put a project file online, so nothing was submitted. Make a temporary public link available to this run (ctx.link), or add your own TOS upload in providers/doubao-ark.mjs.`);
  if (!/^https?:\/\//i.test(made) && !/^tos:\/\//i.test(made)) throw new Error(`--video ${path}: the address made for this project file is neither HTTP(S) nor tos://; Seed Audio would refuse it. Nothing was submitted.`);
  return made;
}

/** A reference recording as an address: the temporary link when there is one, otherwise inline base64 (which Ark takes). */
async function audioAddress(/** @type {string} */ path, /** @type {RunContext} */ ctx) {
  if (typeof ctx.link === 'function') {
    try {
      const made = text(await ctx.link(path));
      if (/^https?:\/\//i.test(made) || /^tos:\/\//i.test(made)) return made;
    } catch { /* no link for this file: Ark also takes reference audio inline */ }
  }
  return dataUri(path, ctx);
}

/**
 * The request body for one of the three modes. Exported so the shape is testable without a service.
 * @param {Record<string, unknown>} args
 * @param {{ videoUrl?: string, audioUrls?: string[] }} media
 */
export function buildRequestBody(args, media = {}) {
  const mode = text(args.mode);
  if (!/** @type {readonly string[]} */ (MODES).includes(mode)) throw new Error(`--mode is one of ${MODES.join(', ')}.`);
  const format = text(args.format) || 'wav';
  if (!(format in FORMATS)) throw new Error(`--format is one of ${Object.keys(FORMATS).join(', ')}.`);

  const script = text(args.text);
  const target = text(args['target-language']);
  if (mode === 'translate' && !media.videoUrl) throw new Error('--video is required in translate mode.');
  if (mode === 'translate' && !target) throw new Error('--target-language is required in translate mode (a code such as fr).');
  if (mode !== 'translate' && !script) throw new Error('--text is required in text and dub mode.');
  if ((mode === 'translate' || separating(args)) && hasRates(args)) throw new Error(`--speech-rate, --loudness-rate and --pitch-rate: Seed Audio does not take these in ${separating(args) ? 'stem separation' : `${mode} mode`} (video dubbing and stem separation). Leave them out; --sample-rate still applies.`);

  /** @type {Record<string, unknown>[]} */
  let content;
  if (mode === 'text') content = [{ type: 'text', text: script }];
  else if (mode === 'dub') {
    content = [{ type: 'text', text: script }];
    if (media.videoUrl) content.push({ type: 'video_url', video_url: { url: media.videoUrl }, role: 'reference_video' });
    for (const url of media.audioUrls ?? []) content.push({ type: 'audio_url', audio_url: { url }, role: 'reference_audio' });
  } else content = [{ type: 'video_url', video_url: { url: /** @type {string} */ (media.videoUrl) }, role: 'dubbing_video' }];

  /** @type {Record<string, number>} */
  const audio_config = {};
  const sample = amount(args['sample-rate']);
  if (sample !== undefined) audio_config.sample_rate = sample;
  if (mode !== 'translate' && !separating(args)) {
    for (const [k, v] of Object.entries(ratesOf(args))) if (v !== undefined) audio_config[k] = /** @type {number} */ (v);
  }

  const asked = list(args.include);
  const unknown = asked.filter((v) => !/** @type {readonly string[]} */ (INCLUDES).includes(v));
  if (unknown.length) throw new Error(`--include is one of ${INCLUDES.join(', ')}; ${unknown.join(', ')} is not.`);
  /* a dubbed video and both subtitle languages unless the caller asked for particular artifacts */
  const include = asked.length ? asked : mode === 'translate' ? ['video_url', 'subtitles.srt', 'subtitles_source.srt'] : [];

  return {
    model: text(args.model) || MODEL,
    content,
    output_format: format,
    ...(Object.keys(audio_config).length ? { audio_config } : {}),
    ...(include.length ? { include } : {}),
    watermark: args.watermark === true,
    ...(mode === 'translate' ? { dubbing_config: { target_language: target } } : {}),
  };
}

/** An artifact list as URLs: Ark returns `{ url }` items, but plain strings and a single item are accepted too. */
function artifactUrls(/** @type {unknown} */ value) {
  const items = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return items.map((item) => typeof item === 'string' ? item : item && typeof item === 'object' ? text(/** @type {{ url?: unknown }} */ (item).url) : '').filter((url) => /^https?:\/\//i.test(url));
}

/** Subtitle entries: an array of `{ url }`/strings, or an object of `{ srt: url, jsonl: url }`. */
function subtitleItems(/** @type {unknown} */ value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') {
    const one = /** @type {{ url?: unknown }} */ (value);
    if (one.url) return [one];
    return Object.values(value).filter((v) => typeof v === 'string' || (v && typeof v === 'object' && typeof /** @type {{ url?: unknown }} */ (v).url === 'string'));
  }
  return [];
}

/** The extension of a subtitle artifact, from what Ark said or from its address. */
function subtitleExt(/** @type {unknown} */ item, /** @type {string[]} */ include, /** @type {string} */ kind) {
  const declared = item && typeof item === 'object' ? text(/** @type {{ type?: unknown, format?: unknown }} */ (item).type ?? /** @type {{ type?: unknown, format?: unknown }} */ (item).format) : '';
  if (declared === 'srt' || declared === 'jsonl') return declared;
  const url = typeof item === 'string' ? item : item && typeof item === 'object' ? text(/** @type {{ url?: unknown }} */ (item).url) : '';
  const fromUrl = /(?:^|[./])(srt|jsonl)(?:$|[?#])/i.exec(url)?.[1]?.toLowerCase();
  if (fromUrl) return fromUrl;
  return include.find((v) => v.startsWith(`${kind}.`) && (v.endsWith('srt') || v.endsWith('jsonl')))?.split('.').pop() ?? 'srt';
}

/** A name supplier that never overwrites one artifact with another. */
function namer() {
  const used = new Set();
  return (/** @type {string} */ base, /** @type {string} */ ext) => {
    let stem = base, n = 2;
    while (used.has(`${stem}.${ext}`)) stem = `${base}_${n++}`;
    used.add(`${stem}.${ext}`);
    return landing(DIR, stem, ext);
  };
}

/** Download one result URL at once: Ark's links expire in 24 h / 100 downloads. */
async function fetchResult(/** @type {string} */ url, /** @type {string} */ what, /** @type {RunContext} */ ctx) {
  try {
    return await download(NAME, url, ctx);
  } catch (e) {
    if (ctx.signal.aborted || /** @type {{ code?: string }} */ (e)?.code === 'balance') throw e;
    throw new Error(`${NAME} could not download ${what} (${/** @type {Error} */ (e).message}). Its result link may have expired (24 h / 100 downloads). Nothing was landed.`);
  }
}

/** @type {import('./contract.mjs').Provider} */
export default {
  id: ID, name: NAME, env: 'ARK_API_KEY',
  keysUrl: 'https://console.volcengine.com/ark',
  billingUrl: 'https://console.volcengine.com/ark',
  pricingUrl: 'https://www.volcengine.com/docs/82379/1398911',
  verbs: ['seed-audio'],
  models: { 'seed-audio': [{ id: MODEL, name: 'Doubao Seed Audio 1.5' }] },
  /** @param {import('./contract.mjs').Verb} verb @param {Record<string, unknown>} args @param {RunContext} ctx @returns {Promise<RunResult>} */
  async run(verb, args, ctx) {
    if (verb !== 'seed-audio') throw new Error(`${NAME} does not do ${verb}.`);
    const out = needed(args, 'out');
    landing(DIR, out, 'wav'); /* check the landing name before spending anything */
    const mode = text(args.mode);
    const video = text(args.video);
    const timed = { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]) };

    /* the six-minute rule is checked on the project file, before any address is made or any request is sent */
    if (video && (mode === 'dub' || mode === 'translate')) checkVideoLength(await mediaSeconds(ctx.root, video));
    const videoUrl = video && (mode === 'dub' || mode === 'translate') ? await videoAddress(video, timed) : '';
    /** @type {string[]} */
    const audioUrls = [];
    if (mode === 'dub') for (const path of list(args['ref-audio'])) audioUrls.push(await audioAddress(path, timed));
    const body = buildRequestBody(args, { videoUrl, audioUrls });

    /** @type {Response} */
    let res;
    try {
      res = await callGeneration(`${serviceUrl('ARK', ORIGIN)}${ENDPOINT}`, body, ctx.key, timed);
    } catch (e) {
      if (/** @type {{ code?: string }} */ (e)?.code === 'balance') throw e;
      if (/did not accept your key/.test(/** @type {Error} */ (e).message)) {
        throw new Error(`${NAME} did not accept ARK_API_KEY (401/403). Set a valid Ark API key in Studio (the HHAIStudio logo at the top left, Settings → Services) or in ARK_API_KEY, and check that this account has Seed Audio access.`);
      }
      throw e;
    }
    /** @type {any} */
    let answer;
    try { answer = await res.json(); } catch { throw new Error(`${NAME} answered without JSON, so no audio was landed.`); }
    const content = answer?.content ?? {};
    /** @type {import('./contract.mjs').RunResult['files']} */
    const files = [];
    /** @type {import('./contract.mjs').IndexRow[]} */
    const index = [];
    const name = namer();
    const ext = FORMATS[body.output_format] ?? 'bin';
    /** @type {Record<string, unknown>[]} */
    const audios = [];
    /** @type {Record<string, unknown>[]} */
    const subtitles = [];
    /** @type {Record<string, unknown>[]} */
    const subtitlesSource = [];

    for (const url of artifactUrls(content.audios)) {
      const got = await fetchResult(url, 'an audio result', timed);
      const path = name(out, ext);
      files.push({ path, bytes: got.bytes });
      const dur = ext === 'wav' ? wavSeconds(got.bytes) : ext === 'mp3' ? mp3Seconds(got.bytes) : null;
      index.push({ src: path, kind: 'sound', ...(dur !== null ? { dur } : {}), mode });
      audios.push({ src: path, ...(dur !== null ? { dur } : {}) });
    }
    if (!audios.length) throw new Error(`${NAME} answered without a downloadable audio result. Nothing was landed.`);

    /** @type {[string, string, Record<string, unknown>[]][]} */
    const tracks = [['subtitles', out, subtitles], ['subtitles_source', `${out}_source`, subtitlesSource]];
    for (const [key, listName, into] of tracks) {
      for (const item of subtitleItems(content[key])) {
        const url = typeof item === 'string' ? item : text(/** @type {{ url?: unknown }} */ (item).url);
        if (!/^https?:\/\//i.test(url)) continue;
        const subExt = subtitleExt(item, body.include ?? [], key);
        const got = await fetchResult(url, `${key} subtitles`, timed);
        const path = name(listName, subExt);
        files.push({ path, bytes: got.bytes });
        into.push({ src: path, kind: key, bytes: got.bytes.length });
      }
    }

    /** @type {string | undefined} */
    let dubbedVideo;
    for (const url of artifactUrls(content.video_url)) {
      const got = await fetchResult(url, 'the dubbed video', timed);
      const path = name(`${out}_dubbed`, 'mp4');
      files.push({ path, bytes: got.bytes });
      const facts = mp4Facts(got.bytes);
      index.push({ src: path, kind: 'video', ...(facts ? { dur: facts.seconds } : {}), mode });
      dubbedVideo = path;
    }

    return {
      files, index,
      receipt: {
        provider: ID, model: body.model, mode,
        audios, subtitles, subtitles_source: subtitlesSource,
        ...(dubbedVideo ? { video: dubbedVideo } : {}),
        ...(mode === 'translate' ? { target_language: text(args['target-language']) } : {}),
        ...(body.include ? { include: body.include } : {}),
        output_format: body.output_format, watermark: body.watermark,
      },
      cost: billedBy(NAME),
    };
  },
};

/** The one synchronous POST, through common.mjs's error sanitising `call`. */
function callGeneration(/** @type {string} */ url, /** @type {Record<string, unknown>} */ body, /** @type {string} */ key, /** @type {RunContext} */ ctx) {
  return call(NAME, url, {
    method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  }, ctx);
}
