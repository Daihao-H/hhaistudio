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
import { basename, extname, isAbsolute, join } from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { ffmpeg } from '../../../src/shared.mjs';
import { readable } from '../files.mjs';
import { billedBy, call, dataUri, download, landing, list, mediaSeconds, mimeOf, mp3Seconds, mp4Facts, needed, notes, number, serviceUrl, text, wavSeconds } from './common.mjs';

/** @typedef {import('./contract.mjs').RunContext} RunContext */
/** @typedef {import('./contract.mjs').RunResult} RunResult */

const NAME = 'Doubao Ark';
const ID = 'doubao-ark';
export const MODEL = 'doubao-seed-audio-1-5-261128';
const ORIGIN = 'https://ark.cn-beijing.volces.com';
const ENDPOINT = '/api/v3/contents/generations';
const DIR = 'audio/seed-audio';
const MODES = /** @type {const} */ (['text', 'dub', 'translate', 'video-sfx']);
const INCLUDES = /** @type {const} */ (['video_url', 'subtitles.srt', 'subtitles.jsonl', 'subtitles_source.srt', 'subtitles_source.jsonl']);
const FORMATS = /** @type {Record<string, string>} */ ({ wav: 'wav', mp3: 'mp3', pcm: 'pcm', ogg_opus: 'ogg' });
const MAX_VIDEO_SEC = 6 * 60;
const MIN_VIDEO_SEC = 4;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024; /* a video fetched from an HTTP(S) address: 200 MB */
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_CHARS = 10_000;
const TIMEOUT_MS = 1_200_000; /* video dubbing takes minutes */

/** The one bounded detail lookup if an agent upload did not carry `download_url`; shortened only in tests. */
export const fileFallback = { timeoutMs: 10_000 };

/** A flag as an optional number. */
const amount = (/** @type {unknown} */ v) => { const n = number(v); return n === null ? undefined : n; };
/** The rates the service refuses in video dubbing (and in stem separation). */
const ratesOf = (/** @type {Record<string, unknown>} */ args) => ({ speech_rate: amount(args['speech-rate']), loudness_rate: amount(args['loudness-rate']), pitch_rate: amount(args['pitch-rate']) });
/** Whether this run has any of the three rate dials set. */
const hasRates = (/** @type {Record<string, unknown>} */ args) => Object.values(ratesOf(args)).some((v) => v !== undefined);
/** A future stem-separation run refuses the same dials as video dubbing. */
const separating = (/** @type {Record<string, unknown>} */ args) => args.stem === true || ['stem', 'separate', 'stem-separate'].includes(text(args.mode));

/** Ark takes videos from 4 to 360 seconds. Refuse anything outside before anything is submitted. @param {number | null} seconds */
export function checkVideoLength(seconds) {
  if (seconds === null || !Number.isFinite(seconds)) return;
  if (seconds < MIN_VIDEO_SEC) throw new Error(`--video: Seed Audio takes videos from ${MIN_VIDEO_SEC} to ${MAX_VIDEO_SEC} seconds; this one is ${Math.round(seconds)} s. Use a longer clip. Nothing was submitted.`);
  if (seconds > MAX_VIDEO_SEC) throw new Error(`--video: Seed Audio takes videos from ${MIN_VIDEO_SEC} to ${MAX_VIDEO_SEC} seconds; this one is ${Math.round(seconds)} s. Cut a shorter clip first. Nothing was submitted.`);
}

/** A public address Ark will accept for a video: HTTP(S) or TOS, never a local path or base64. */
const publicVideoUrl = (/** @type {string} */ url) => /^https?:\/\//i.test(url) || /^tos:\/\//i.test(url);

/** A temporary download address, as Ark's Files API answers it: https, or the configured origin (a local test proxy). */
function usableDownloadUrl(/** @type {string} */ url, /** @type {string} */ origin) {
  try {
    const at = new URL(url);
    return at.protocol === 'https:' || (at.protocol === 'http:' && at.origin === new URL(origin).origin);
  } catch { return false; }
}

/** The key error, named for the person, wherever it happened (generation or upload). */
function keyError(/** @type {unknown} */ e, /** @type {string} */ what) {
  if (/did not accept your key/.test(/** @type {Error} */ (e).message)) {
    return new Error(`${NAME} did not accept ARK_API_KEY (401/403) while ${what}. Set a valid Ark API key in Studio (the HHAIStudio logo at the top left, Settings → Services) or in ARK_API_KEY, and check that this account has Seed Audio access.`);
  }
  return e;
}

/**
 * Upload a project video to Ark's own Files API with the person's ARK_API_KEY and use the service's temporary
 * `download_url` as the video input. No TOS account or public address is needed.
 *
 * Why `purpose=agent` and not `user_data`: the documented `user_data` upload response has no `download_url`; Ark says
 * "when purpose is agent, download_url is returned by default" (a presigned HTTPS address, 24 h / 100 downloads).
 * `agent` files are not preprocessed and are active as soon as the upload succeeds, with no format restriction.
 * `user_data` file ids are for Responses/Chat multimodal *understanding* (`input_file` + `file_id`), not for Seed
 * Audio's `contents/generations`; and Seed Audio accepts only HTTP(S)/TOS video inputs (`file://<FILE_ID>` is only a
 * `purpose=voice` timbre reference). So `agent` → `download_url` → `video_url.url` is the only path with a documented
 * basis. **Whether Seed Audio's server can actually fetch that presigned URL has NOT been verified against the live
 * API; this is an inference from the docs. `--video-url` is the manual fallback.**
 * @param {string} path @param {RunContext} ctx
 * @param {{ bytes: Uint8Array, path: string, seconds: number } | null} [prepared]
 * @returns {Promise<{ url: string, notes: string[] }>}
 */
async function uploadVideo(path, ctx, prepared = null) {
  const bytes = prepared?.bytes ?? await ctx.read(path);
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!b.length) throw new Error(`--video ${path} is empty; nothing was uploaded.`);
  if (b.length > MAX_VIDEO_BYTES) throw new Error(`--video ${path} is ${Math.round(b.length / 1024 / 1024)} MB. Seed Audio takes videos under 200 MB from an HTTP(S) address. Nothing was uploaded.`);
  const uploadPath = prepared?.path ?? path;
  const ext = extname(uploadPath).slice(1).toLowerCase();
  if (ext !== 'mp4' && ext !== 'mov') throw new Error(`--video ${path}: Seed Audio takes mp4 or mov videos, not .${ext || '?'}. Nothing was uploaded.`);
  if (b.toString('ascii', 4, 8) !== 'ftyp' && b.toString('ascii', 4, 8) !== 'moov') throw new Error(`--video ${path} is not an mp4/mov file (its header says otherwise). Nothing was uploaded.`);
  /** @type {string[]} */
  const runNotes = ['video uploaded to Ark Files API (purpose=agent), referenced by temporary download_url'];
  const facts = mp4Facts(bytes);
  if (facts?.w && facts?.h) {
    const { w, h } = facts;
    const ratio = w / h;
    const pixels = w * h;
    if (w < 300 || w > 6000 || h < 300 || h > 6000 || ratio < 0.4 || ratio > 2.5 || pixels < 172_800 || pixels > 2_086_876 || ![360, 480, 720, 1080].includes(h)) {
      throw new Error(`--video ${path}: Seed Audio takes 360p/480p/720p/1080p videos, 300–6000 px a side, aspect 0.4–2.5 and 172,800–2,086,876 pixels; this one is ${w}×${h}. Nothing was uploaded.`);
    }
  } else runNotes.push('video resolution could not be read, so its size and aspect ratio were not checked');
  runNotes.push('frame rate could not be read, so the 12–60 FPS limit was not checked');

  const origin = serviceUrl('ARK', ORIGIN);
  const form = new FormData();
  form.append('purpose', 'agent');
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mimeOf(uploadPath) }), basename(uploadPath));
  /** @type {Response} */
  let made;
  try {
    made = await call(NAME, `${origin}/api/v3/files`, { method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${ctx.key}` }, body: form }, ctx);
  } catch (e) { throw keyError(e, 'uploading the video'); }
  /** @type {any} */
  let started;
  try { started = await made.json(); } catch { throw new Error(`${NAME} answered without JSON when uploading ${path}. Nothing was submitted.`); }
  const id = text(started?.id);
  if (!id) throw new Error(`${NAME} accepted ${path} for upload but gave no file id. Nothing was submitted.`);

  /** An agent upload is active at once; check the status anyway, and look the file up once only if the URL is missing. */
  const status = text(started?.status);
  if (status === 'failed') throw new Error(`${NAME} could not upload ${path}: ${text(started?.error?.message ?? started?.message) || 'the service said failed'}. Nothing was submitted.`);
  const direct = text(started?.download_url);
  if (usableDownloadUrl(direct, origin)) return { url: direct, notes: runNotes };

  /** @type {Response} */
  let detail;
  try {
    detail = await call(NAME, `${origin}/api/v3/files/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${ctx.key}` }, redirect: 'error' }, { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(fileFallback.timeoutMs)]) });
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    throw new Error(`${NAME} could not check the uploaded video ${path} within ${Math.round(fileFallback.timeoutMs / 1000)} s (${/** @type {Error} */ (e).message}). Nothing was submitted.`);
  }
  /** @type {any} */
  let info;
  try { info = await detail.json(); } catch { throw new Error(`${NAME} answered without JSON while checking the uploaded video. Nothing was submitted.`); }
  if (info?.status === 'failed') throw new Error(`${NAME} could not prepare the uploaded video ${path}: ${text(info?.error?.message ?? info?.message) || 'the service said failed'}. Nothing was submitted.`);
  const url = text(info?.download_url);
  if (!usableDownloadUrl(url, origin)) throw new Error(`--video ${path}: Ark made the uploaded file active but gave no usable download_url (a temporary HTTPS address, 24 h / 100 downloads). Pass a public address with --video-url or configure TOS; nothing was submitted.`);
  return { url, notes: runNotes };
}

/**
 * The timeline's source in/out and scalar speed, rendered to a short MP4 for Ark. Temporary and removed by `run`;
 * the original project video is never changed. No-op when no timeline window was given.
 * @param {string} path @param {Record<string, unknown>} args @param {RunContext} ctx
 * @returns {Promise<{ bytes: Uint8Array, path: string, seconds: number } | null>}
 */
export async function prepareVideo(path, args, ctx) {
  const start = args['video-start'] === undefined ? null : Number(args['video-start']);
  const end = args['video-end'] === undefined ? null : Number(args['video-end']);
  const speed = args['video-speed'] === undefined ? 1 : Number(args['video-speed']);
  if (start === null && end === null && speed === 1) return null;
  const source = readable(ctx.root, path);
  const sourceSeconds = await mediaSeconds(ctx.root, path);
  const from = start ?? 0;
  const to = end ?? sourceSeconds;
  if (to === null) throw new Error('--video-end is required when the source duration cannot be read. Nothing was submitted.');
  if (to <= from) throw new Error('--video-end must be after --video-start. Nothing was submitted.');
  if (sourceSeconds !== null && to > sourceSeconds + 0.05) throw new Error(`--video-end ${to} s is past the video's ${sourceSeconds} s. Nothing was submitted.`);
  const seconds = (to - from) / speed;
  checkVideoLength(seconds);
  const dir = await mkdtemp(join(tmpdir(), 'of-seed-video-'));
  const out = join(dir, 'clip.mp4');
  /** atempo accepts 0.5–100; slower timeline rates need a chain of half-speed stages. */
  const rates = [];
  let remaining = speed;
  while (remaining < 0.5) { rates.push(0.5); remaining /= 0.5; }
  rates.push(remaining);
  const command = ['-ss', String(from), '-t', String(to - from), '-i', source, '-map', '0:v:0', '-map', '0:a:0?', '-vf', `setpts=PTS/${speed}`, '-af', rates.map((rate) => `atempo=${rate}`).join(','), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out];
  try {
    const renderOptions = { timeoutMs: 120_000, what: `preparing timeline video ${path}`, signal: ctx.signal };
    await ffmpeg(command, renderOptions).done;
    return { bytes: await readFile(out), path: out, seconds };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/**
 * A project video as an address Ark can fetch: an explicit public URL first, then a temporary link when the run can
 * make one, then Ark's own Files API (upload with the same key as purpose=agent, use the temporary download_url).
 * Never base64, never a guessed address.
 * @param {string} path @param {Record<string, unknown>} args @param {RunContext} ctx
 * @returns {Promise<{ url: string, notes: string[] }>}
 */
export async function videoAddress(path, args, ctx) {
  const given = text(args['video-url']);
  if (given) {
    if (!publicVideoUrl(given)) throw new Error(`--video-url ${given}: Seed Audio takes a public HTTP(S) address or a tos:// URI, not a local path or base64. Nothing was submitted.`);
    return { url: given, notes: [] };
  }
  if (typeof ctx.link === 'function') {
    const made = text(await ctx.link(path));
    if (made) {
      if (!publicVideoUrl(made)) throw new Error(`--video ${path}: the address made for this project file is neither HTTP(S) nor tos://; Seed Audio would refuse it. Nothing was submitted.`);
      return { url: made, notes: [] };
    }
  }
  return uploadVideo(path, ctx);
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
 * A reference recording as an address Ark accepts, after the service's own limits: wav/mp3, 2–30 s, 15 MB, at most
 * six segments and 180 s in all (checked by the caller).
 * @param {string} path @param {RunContext} ctx
 * @returns {Promise<{ url: string, dur: number }>}
 */
async function referenceAudio(path, ctx) {
  const bytes = await ctx.read(path);
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > MAX_AUDIO_BYTES) throw new Error(`--ref-audio ${path} is ${Math.round(b.length / 1024 / 1024)} MB; Seed Audio takes at most 15 MB per recording. Nothing was submitted.`);
  const ext = extname(path).slice(1).toLowerCase();
  if (ext !== 'wav' && ext !== 'mp3') throw new Error(`--ref-audio ${path}: Seed Audio takes wav or mp3 reference recordings, not .${ext || '?'}. Nothing was submitted.`);
  const dur = ext === 'wav' ? wavSeconds(bytes) : mp3Seconds(bytes);
  if (dur === null || dur < 2 || dur > 30) throw new Error(`--ref-audio ${path}: Seed Audio takes 2–30 s recordings; this one is ${dur === null ? 'not a readable wav/mp3' : `${Math.round(dur)} s`}. Nothing was submitted.`);
  return { url: await audioAddress(path, ctx), dur };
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
  /* 视频→音效：视频是它的对象，文字是「要什么样的声音」，两个都得有 */
  if (mode === 'video-sfx' && !media.videoUrl) throw new Error('--video is required in video-sfx mode (the picture the sounds are made for).');
  if (mode === 'video-sfx' && !script) throw new Error('--text is required in video-sfx mode (what the sounds should be).');
  if (mode !== 'translate' && mode !== 'video-sfx' && !script) throw new Error('--text is required in text and dub mode.');
  if (Array.from(script).length > MAX_TEXT_CHARS) throw new Error(`--text is ${Array.from(script).length} characters; Seed Audio takes at most ${MAX_TEXT_CHARS} per request. Nothing was submitted.`);
  if ((mode === 'translate' || separating(args)) && hasRates(args)) throw new Error(`--speech-rate, --loudness-rate and --pitch-rate: Seed Audio does not take these in ${separating(args) ? 'stem separation' : `${mode} mode`} (video dubbing and stem separation). Leave them out; --sample-rate still applies.`);

  /** @type {Record<string, unknown>[]} */
  let content;
  if (mode === 'text') content = [{ type: 'text', text: script }];
  else if (mode === 'dub') {
    content = [{ type: 'text', text: script }];
    if (media.videoUrl) content.push({ type: 'video_url', video_url: { url: media.videoUrl }, role: 'reference_video' });
    for (const url of media.audioUrls ?? []) content.push({ type: 'audio_url', audio_url: { url }, role: 'reference_audio' });
  } else if (mode === 'video-sfx') {
    /* 这里视频是「参考画面」：Seed Audio 照着画里的动作出声，它不替换画里的声音（那是 dubbing_video 的事） */
    content = [{ type: 'text', text: script }, { type: 'video_url', video_url: { url: /** @type {string} */ (media.videoUrl) }, role: 'reference_video' }];
  } else content = [{ type: 'video_url', video_url: { url: /** @type {string} */ (media.videoUrl) }, role: 'dubbing_video' }];

  /** @type {Record<string, number>} */
  const audio_config = {};
  const sample = amount(args['sample-rate']);
  if (sample !== undefined) audio_config.sample_rate = sample;
  /* 那三个速率是人声的旋钮，音效没有话可说，不送过去 */
  if (mode !== 'translate' && mode !== 'video-sfx' && !separating(args)) {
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
    const givenUrl = text(args['video-url']);
    const timed = { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]) };

    const hasWindow = args['video-start'] !== undefined || args['video-end'] !== undefined || args['video-speed'] !== undefined;
    if (hasWindow && mode === 'text') throw new Error('--video-start, --video-end and --video-speed are only for dubbing or translation. Nothing was submitted.');
    if (hasWindow && !video) throw new Error('--video-start, --video-end and --video-speed need --video. Nothing was submitted.');
    if (hasWindow && givenUrl) throw new Error('--video-start, --video-end and --video-speed cannot be combined with --video-url. Nothing was submitted.');
    /* 视频→音效：视频和它有多长都在上传之前查好。太长的当场拒绝，不截断，也不拆成两次计费。 */
    if (mode === 'video-sfx') {
      if (!video && !givenUrl) throw new Error('--video is required in video-sfx mode (or give a public address with --video-url).');
      /* 要什么样的声音，也在上传之前问清楚：上传过了才发现白传，是白花钱 */
      const prompt = text(args.text);
      if (!prompt) throw new Error('--text is required in video-sfx mode (what the sounds should be).');
      if (Array.from(prompt).length > MAX_TEXT_CHARS) throw new Error(`--text is ${Array.from(prompt).length} characters; Seed Audio takes at most ${MAX_TEXT_CHARS} per request. Nothing was submitted.`);
      const seconds = amount(args['video-seconds']) ?? (video && !isAbsolute(video) ? await mediaSeconds(ctx.root, video) : null);
      if (seconds === undefined || seconds === null) throw new Error('--video-seconds is required in video-sfx mode: the length of the clip cannot be read. Nothing was submitted.');
      checkVideoLength(seconds);
    }
    /* the 4–360 s rule is checked on the rendered timeline window before any request is sent */
    const prepared = video && (mode === 'dub' || mode === 'translate') ? await prepareVideo(video, args, timed) : null;
    if (video && !prepared && (mode === 'dub' || mode === 'translate')) checkVideoLength(await mediaSeconds(ctx.root, video));
    /** @type {string[]} */
    const runNotes = [];
    let videoUrl = '';
    if (mode === 'dub' || mode === 'translate' || mode === 'video-sfx') {
      if (mode === 'translate' && !video && !givenUrl) throw new Error('--video is required in translate mode (or give a public address with --video-url).');
      if (video || givenUrl) {
        const made = prepared
          ? await uploadVideo(video, timed, prepared)
          : await videoAddress(video, args, timed);
        videoUrl = made.url;
        runNotes.push(...made.notes);
        if (prepared) runNotes.push(`timeline window rendered locally (${prepared.seconds.toFixed(2)} s after speed)`);
      }
    }
    /** @type {string[]} */
    const audioUrls = [];
    if (mode === 'dub') {
      const refs = list(args['ref-audio']);
      if (refs.length > 6) throw new Error(`--ref-audio: Seed Audio takes at most 6 reference recordings (voice ids included); ${refs.length} were given. Nothing was submitted.`);
      let total = 0;
      for (const path of refs) {
        const one = await referenceAudio(path, timed);
        total += one.dur;
        audioUrls.push(one.url);
      }
      if (total > 180) throw new Error(`--ref-audio: Seed Audio takes at most 180 s of reference recordings in all; these add up to ${Math.round(total)} s. Nothing was submitted.`);
    }
    const body = buildRequestBody(args, { videoUrl, audioUrls });

    /** @type {Response} */
    let res;
    try {
      res = await callGeneration(`${serviceUrl('ARK', ORIGIN)}${ENDPOINT}`, body, ctx.key, timed);
    } catch (e) {
      if (/** @type {{ code?: string }} */ (e)?.code === 'balance') throw e;
      throw keyError(e, 'generating the audio');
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
        ...notes(runNotes),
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
