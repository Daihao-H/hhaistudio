// @ts-check
/**
 * `openfilm get`: media for a project (voice-over, music, sound effects, transcripts, pictures, video) from a provider
 * the person connected with their own key (providers/). The CLI sends the verb and its options to Studio (`/api/get`);
 * here they are checked, a provider is picked (`--via`, else the person's choice in Studio's Settings; none chosen,
 * nothing runs), it runs, and what comes back lands in the project: files under assets/ only, and timed speech's
 * transcript beside it (transcripts.mjs). The answer is the receipt the agent reads, without what it cost.
 *
 * Who makes the media, with which model and for what price is the person's business, chosen in Studio: the agent is
 * told what it can get here now, and for what is not connected, which services make it.
 *
 * A video clip spends a lot, so the person confirms it first, in the Studio page showing the project (an `ask` event on
 * its stream, answered with POST /api/get/asks/:id) while the CLI waits. With no page open, the agent is told to ask
 * the person and run it again with `--yes`.
 *
 * A provider whose account has no balance left for a run (code 'balance', the same for every provider) is said once to
 * the person, in the Studio pages showing the project (a `notice` event, with where to top it up), and to the agent,
 * which stops. Nothing anyone reads here carries an amount: that is on each provider's own page.
 *
 * Subtitle translation (`subtitleTranslator`, for captions.mjs) is the person's agent's own model's work in an app with
 * a chat (`askAgent`), else it goes through the provider chosen for `translate`.
 */
import { ffmpegPrograms } from '../../src/ffmpeg-bin.mjs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILM_FILE, clipKind } from '../../src/film-doc.mjs';
import { spokenLines } from './captions.mjs';
import { dropTranscripts, readTranscript, transcriptIsCurrent, transcriptPath, writeTranscript } from './transcripts.mjs';
import { inside } from './files.mjs';
import { projectPath, writeExclusive } from './land-exclusive.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { kindOf, modelFor, providerKey } from './keys.mjs';
import { chooseProvider, freshProviders, listProviders, providerSettings } from './providers/index.mjs';
import { addedDir } from './providers/added.mjs';
import { mediaSeconds, translatedLines, translationAsk } from './providers/common.mjs';
import { CALL_TIMEOUT_SEC, callService, servicesHelp } from './custom-services.mjs';
import { SAMPLE_RULES } from '../../src/audio-sample.mjs';

/**
 * @typedef {import('./http.mjs').Req} Req @typedef {import('./http.mjs').Res} Res
 * @typedef {import('./providers/contract.mjs').Provider} Provider
 * @typedef {import('./providers/contract.mjs').RunResult} RunResult
 * @typedef {import('./providers/contract.mjs').Spend} Spend
 * @typedef {import('./providers/contract.mjs').Verb} Verb
 * @typedef {import('./captions.mjs').TranslateLines} TranslateLines
 */

/**
 * An option: `value` names what it takes in the help (none: a switch). `path`: a project file it names, which must be
 * a recording (`speech`) or a picture.
 * @typedef {{ value?: string, required?: boolean, repeat?: boolean, choices?: string[], min?: number, max?: number,
 *   integer?: boolean, default?: string | number, alias?: string, path?: 'speech' | 'picture' | 'clip' }} Option
 * @typedef {{ help: string, dir?: string, timeoutSec: number, options: Record<string, Option> }} VerbSpec
 */

const out = /** @type {Option} */ ({ value: 'name', required: true });
const prompt = /** @type {Option} */ ({ value: 'text', required: true });

/** The verbs, their options and where their files go. A provider takes the options it can honor and says so for the rest. */
export const VERBS = /** @type {Record<string, VerbSpec>} */ ({
  voice: {
    help: 'Find voices for tts: voiceId, name, language, gender and description.',
    timeoutSec: 60,
    options: { language: { value: 'code' }, gender: { value: 'gender', choices: ['m', 'f'] }, prompt: { value: 'text' },
      limit: { value: 'n', min: 1, max: 100, integer: true, default: 5, alias: 'n' } },
  },
  tts: {
    help: 'Voice-over: one line spoken. Returns src, dur and its transcript: a WebVTT of the text in pause-separated cues, in source seconds. Its word timing is kept, so never run asr on it.',
    dir: 'assets/audio/vo', timeoutSec: 300,
    options: { out, text: { value: 'text', required: true }, voice: { value: 'voiceId', required: true } },
  },
  sfx: {
    help: 'A sound effect. Returns src, its measured dur and, when measured, attack (seconds into the file where the hit is) and peakDb. --sec is a request: the dur returned is what it is.',
    /* 900 s，不是 300 s：本机 Stable Audio 3 Small（q8_0）一次「木门 3 秒」实测 505.8 s 才落地
       （~/.hhai-studio/logs/local-models.log，2026-12-15T09:37:45，ok:true ms:505769），300 s 会把成功当失败
       （2026-12-16T06:16:12 同一请求 ms:300001 timeout）。和音乐同一量级：它跑得比一段配乐还慢。 */
    dir: 'assets/audio/sfx', timeoutSec: 900,
    options: { out, prompt, sec: { value: 'seconds', min: 0.5, max: 22 },
      seed: { value: 'n', integer: true }, steps: { value: 'n', min: 1, max: 64, integer: true, default: 8 },
      mode: { value: 'mode', choices: ['generate', 'clone'] }, source: { value: 'path', path: 'speech' },
      /* 这一跑的名字：进度（transcribe-progress 同款）与「机器现在忙不忙」靠它认（/api/local-models/busy） */
      taskId: { value: 'text' } },
  },
  clon: {
    help: `A voice made from a sample of one (${SAMPLE_RULES.minSeconds} to ${SAMPLE_RULES.maxSeconds} seconds of a clean voice): the sample is kept in the person's own voice library, and a copy of it lands in the project. Returns the voice's id, so it can be spoken with (tts --voice). --text is what the engine says while preparing the voice (a neutral line when not given).`,
    dir: 'assets/audio/voices', timeoutSec: 300,
    options: { out, voice: { value: 'path', required: true, path: 'speech' }, name: { value: 'name' }, text: { value: 'text' } },
  },
  music: {
    help: 'Music. Returns src and its measured dur. --sec is a request and the track is often longer: play the part you need with a media fragment on the clip\'s src (#t=in,out). --instrumental asks for music without vocals.',
    dir: 'assets/audio/music', timeoutSec: 600,
    options: { out, prompt, sec: { value: 'seconds', min: 3, max: 300 },
      /* a hard upper bound, not a target: ACE's `max_duration` (the engine decides the length within it). The
         audio.cpp route does not take it and simply ignores the flag. */
      'max-duration': { value: 'seconds', min: 3, max: 600 },
      /* ACE Music 的计划级参数（docs/PROMPTING.md）：进 plan 后整条链（乐谱、旋律、和声）跟着走。
         只有 ACE 的分支读它们；audio.cpp 那条路（ace_step）不认识，也收不到 —— 未声明的 flag 在上面就被拒。 */
      bpm: { value: 'n', min: 20, max: 300 },
      keyscale: { value: 'text' },
      timesignature: { value: 'n', min: 1, max: 12 },
      'leave-score': {},
      /* 复刻/续写的源歌：ACE 的 session id，不是项目路径 —— `path` 类型会被 checkArgs 当项目内路径校验，
         session id（32 位小写 hex）不是路径，会被拒，所以 value 是 `id`。带 --keep-seconds 是续写，
         只带 --source-song 是复刻，都不带是普通生成。 */
      'source-song': { value: 'id' },
      'keep-seconds': { value: 'seconds', min: 1, max: 600 },
      lyrics: { value: 'text' }, style: { value: 'tag' },
      title: { value: 'text' }, instrumental: {}, seed: { value: 'n', integer: true }, steps: { value: 'n', min: 1, max: 64, integer: true, default: 8 },
      mode: { value: 'mode', choices: ['generate', 'clone', 'continue', 'style'] }, source: { value: 'path', path: 'speech' },
      /* 同上：音乐这一跑的名字，进度与 /api/local-models/busy 靠它 */
      taskId: { value: 'text' } },
  },
  asr: {
    help: 'Transcribe a recording in the project. Returns a preview of the text and its transcript: a WebVTT of the whole text in pause-separated cues, each labeled with the pause before it; cut only in pauses of 0.12 s or more. What is transcribed already is not done again (--force redoes a recording; synthesized speech never needs it).',
    timeoutSec: 900,
    options: { src: { value: 'path', required: true, path: 'speech' }, force: {}, taskId: { value: 'text' } },
  },
  cutout: {
    help: 'Take the background out of a picture in the project: the same picture as a PNG, what it is of kept and the rest transparent. Returns its path and size.',
    dir: 'assets/image', timeoutSec: 300,
    options: { src: { value: 'path', required: true, path: 'picture' }, out,
      feather: { value: 'number', min: 0, max: 0.1, default: 0.02 },
      taskId: { value: 'text' } },
  },
  'image-search': {
    help: 'Find pictures on the web and download them (1 to 8). Returns their paths and sizes.',
    dir: 'assets/image', timeoutSec: 300,
    options: { out, prompt, n: { value: 'n', min: 1, max: 8, integer: true, default: 1, alias: 'limit' } },
  },
  'video-search': {
    help: 'Find video clips on the web and download them (1 to 4), each with who made it and its page, the credit the film gives it; --orientation landscape, portrait or square. Returns their paths, lengths and sizes.',
    dir: 'assets/video', timeoutSec: 600,
    options: { out, prompt, n: { value: 'n', min: 1, max: 4, integer: true, default: 1, alias: 'limit' },
      orientation: { value: 'orientation', choices: ['landscape', 'portrait', 'square'] } },
  },
  image: {
    help: 'Make one picture, or a new one from pictures in the project (--ref, up to 16; with --mask, a PNG whose transparent part is what is redrawn of the first; or --markup, a transparent PNG the size of the first with what to change drawn or written on it). --quality low is quick and costs least, max is finest and slowest; --size 1k, 2k or 4k. --format gif makes a looping animation of --frames (2 to 16) frames of --frame-ms each: a GIF clip plays its frames by the film\'s time, looping, so one round lasts frames × frame-ms. --format svg makes a vector picture from the prompt alone, its shapes elements a page can change. Returns its path and size.',
    /* 900 s：装了 edit LoRA 时多图参考要 30 步，1024×1024 约 4–5 分钟，300 s 会把它掐掉（2026-12-01 实测 302 s 超时）。 */
    dir: 'assets/image', timeoutSec: 900,
    options: { out, prompt, ratio: { value: 'ratio', choices: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'], default: '3:2' },
      quality: { value: 'level', choices: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'low' },
      /* 本机 Ideogram 4.6 的步数（官方 12 步；面板想快就传更少，见 providers/local.mjs 的 ideogramStepsFor）。
         其它提供方忽略这个旗标。 */
      steps: { value: 'n', min: 1, max: 64, integer: true },
      size: { value: 'size', choices: ['1k', '2k', '4k'], default: '1k' }, transparent: {},
      ref: { value: 'path', path: 'picture', repeat: true }, mask: { value: 'path', path: 'picture' }, markup: { value: 'path', path: 'picture' },
      /* Ideogram 4.6 的两个开关（画布的 Ideogram 节点会传）：Magic Prompt 先改写提示词，Snapback 只贴回改动区域 */
      magic: {}, snapback: {},
      format: { value: 'format', choices: ['png', 'gif', 'svg'], default: 'png' },
      frames: { value: 'n', min: 2, max: 16, integer: true, default: 9 }, 'frame-ms': { value: 'ms', min: 20, max: 2000, integer: true, default: 200 },
      /* the local picture model names its run, so its progress and cancel can be found (`/api/local-image/runs/<taskId>`) */
      taskId: { value: 'text' },
      /* the panel's optional seed: the local engine takes it (providers/local.mjs); others ignore it */
      seed: { value: 'n', min: 0, max: 2147483647, integer: true },
      /* 图生图强度：越低越接近参考图（本地 MOSS-Image 用，其它提供方忽略） */
      strength: { value: 'number', min: 0.05, max: 0.95, default: 0.6 },
      /* 多图参考时「多听参考图」的强度：1 为训练值，>1 更贴近参考图（本地装了 edit LoRA 才生效，其它忽略） */
      'ref-strength': { value: 'number', min: 0.5, max: 2, default: 1 } },
  },
  video: {
    help: 'Make one video clip. --resolution 480p to 4K, as the model makes them (720p, or its nearest, when not asked): a bigger one costs more. Returns src, dur, its size and preview frames. It spends a lot: the person confirms it in Studio first (--yes when they already agreed). The same request again returns the same clip; --force makes a new one. --seed gives the run a seed of its own: with it the same prompt asks for the same clip again (a local repeat is answered from the engine\'s cache); other services ignore it. A person who speaks on screen speaks in the clip, the voice and the lips made together, never a voice laid over a clip made without it: write the words in the prompt, in quotes, and keep the clip\'s own sound (--voice gives a recording of whose voice it is, the same across clips); or give a recording with --audio and the lips follow it word for word. --video makes it from a clip in the project, trimmed to the part to make again (references/ is the place for another\'s footage); what it keeps is the model\'s way, chosen with --model.',
    /* a local long clip on a 12 GB card is sampled window by window: 10 s takes ~25 min, 15 s ~40 min */
    dir: 'assets/video', timeoutSec: 3600,
    options: { out, prompt, force: {}, duration: { value: 'seconds', min: 2, max: 30, integer: true, default: 5 },
      resolution: { value: 'size', choices: ['480p', '720p', '768p', '1080p', '2K', '4K'] },
      /* Local MiniMax-H3 trades sampling steps for speed/quality. Other video providers ignore this flag. */
      quality: { value: 'level', choices: ['speed', 'quality'] },
      /* the panel's optional seed: the local engine takes it (providers/local.mjs); others ignore it */
      seed: { value: 'n', min: 0, max: 2147483647, integer: true },
      /* Local MiniMax-H3's second dial: which LoRA recipe (base × accelerator), and how hard it acts. Other video
         providers ignore both — they are the local base's own knobs, not a service's. */
      accel: { value: 'name' }, 'lora-strength': { value: 'number', min: 0, max: 2 },
      'aspect-ratio': { value: 'ratio', choices: ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9', '9:21', '3:2', '2:3', 'adaptive'] },
      'first-frame': { value: 'path', path: 'picture' }, 'last-frame': { value: 'path', path: 'picture' },
      'input-reference': { value: 'path', path: 'picture', repeat: true }, video: { value: 'path', path: 'clip' },
      audio: { value: 'path', path: 'speech' }, voice: { value: 'path', path: 'speech' },
      /* local video engines' progress id (same as image / asr / cutout), forwarded to args.taskId */
      taskId: { value: 'text' } },
  },
  'seed-audio': {
    help: 'Doubao Seed Audio 1.5: --mode text makes audio from a script (which may carry [2.7s:5.7s]"line" timings), --mode dub speaks lines with a project video and recordings as voice references (@音频1 names the first), --mode translate dubs a project video into --target-language and lands the dubbed video with both subtitle tracks. A project video (4–360 s, mp4/mov) is uploaded with your ARK_API_KEY to the Ark Files API and fetched back from a temporary address; --video-url skips that upload with a public HTTP(S)/tos:// address. Returns src, dur and mode for each sound (and the dubbed video).',
    dir: 'assets/audio/seed-audio', timeoutSec: 1200,
    options: {
      out,
      mode: { value: 'mode', required: true, choices: ['text', 'dub', 'translate'] },
      text: { value: 'text' },
      video: { value: 'path', path: 'clip' },
      'video-start': { value: 'number', min: 0 },
      'video-end': { value: 'number', min: 0 },
      'video-speed': { value: 'number', min: 0.01, max: 100 },
      'video-url': { value: 'url' },
      'ref-audio': { value: 'path', path: 'speech', repeat: true },
      'target-language': { value: 'code' },
      format: { value: 'format', choices: ['wav', 'mp3', 'pcm', 'ogg_opus'], default: 'wav' },
      'sample-rate': { value: 'hz' },
      'speech-rate': { value: 'number' },
      'loudness-rate': { value: 'number' },
      'pitch-rate': { value: 'number' },
      include: { value: 'item', repeat: true, choices: ['video_url', 'subtitles.srt', 'subtitles.jsonl', 'subtitles_source.srt', 'subtitles_source.jsonl'] },
      watermark: {},
    },
  },
  call: {
    help: 'A request to one of the person\'s own services (below): how to call it is in the person\'s words or the service\'s docs. Studio adds its key as Authorization: Bearer, or where you write {key} (a --header, the --path\'s query), as the docs say; you never see the key. Its answer comes back as it is: text or JSON here, a file saved under assets/<service>/. What it means is yours to read.',
    timeoutSec: CALL_TIMEOUT_SEC,
    options: { service: { value: 'id', required: true }, path: { value: '/path', default: '/' },
      method: { value: 'method', choices: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, json: { value: 'json' },
      form: { value: 'name=value', repeat: true }, file: { value: 'name=path', repeat: true }, body: { value: 'path' },
      header: { value: 'Name: value', repeat: true }, out: { value: 'name' } },
  },
});

/** Where the person connects a service and picks its models, said the same way everywhere. */
export const WHERE_TO_CONNECT = 'In Studio, the HHAIStudio logo at the top left opens Settings: under Services the person chooses the model '
  + 'for each kind of media, and connects its service there (signing in, or with their own key).';
/** The services that make `verb`, by name: "Google or OpenAI". @param {string} verb */
const makers = (verb) => {
  const names = listProviders().filter((p) => /** @type {readonly string[]} */ (p.verbs).includes(verb)).map((p) => p.name).sort((a, b) => a.localeCompare(b));
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0] ?? 'no service here makes it yet';
};
/** What is not connected here, which services make each, and where the person connects one. @param {string[]} verbs */
const notConnected = (verbs) => `Not connected here: ${verbs.map((v) => `${v} (${makers(v)})`).join(', ')}. `
  + `Each works only once the person connects a service that makes it. ${WHERE_TO_CONNECT}`;
/** Whether any of the services, connected or not, can make `verb`. */
const offered = (/** @type {string} */ verb) => listProviders().some((p) => /** @type {readonly string[]} */ (p.verbs).includes(verb));
/** The whole of `openfilm get` when nothing is connected. */
const nothing = () => 'Nothing is connected for media here: each kind works only once the person connects a service that makes it (below). '
  + 'Until then, take what HHAIStudio\'s own library has (its verbs are free and need nothing connected), make sound and pictures in code, '
  + 'or use a service the person has a key for (with its API docs), and save them under assets/. '
  + `\`openfilm get <what> --help\` shows what one kind takes (${Object.keys(VERBS).filter((v) => offered(v)).join(', ')}).`;

/** What `call` says when the person has added no service of their own. */
const NO_OWN_SERVICES = 'The person has added no services of their own. In Studio, the HHAIStudio logo at the top left opens Settings: '
  + 'they add one under Services (its address, its key if it takes one, and what it does).';

/** Each kind of media, in words (finding voices is part of voice-over). */
const WORDS = /** @type {Record<string, string>} */ ({
  tts: 'voice-over', clon: 'voices made here', music: 'music', sfx: 'sound effects', asr: 'transcripts', cutout: 'backgrounds taken out', image: 'images', 'image-search': 'image search', 'video-search': 'video search',
  video: 'video', translate: 'subtitle translation', 'seed-audio': 'Seed Audio',
});
/** The media services `get` can use, by name (none comes first), what each makes, and where the person connects them. */
export const services = () => `Media services, each used with the person's own key: ${listProviders()
  .map((p) => ({ name: p.name, makes: p.verbs.filter((v) => WORDS[v]).map((v) => WORDS[v]).join(', ') }))
  /* Local services, with no model installed, make nothing yet */
  .filter((p) => p.makes)
  .sort((a, b) => a.name.localeCompare(b.name)).map((p) => `${p.name} (${p.makes})`).join(', ')}. ${WHERE_TO_CONNECT} ${ADD_ONE()}`;

/** How a service that is not built in is added: a provider module of its own, read like the built-in ones. */
const ADD_ONE = () => `A service not listed is added as a provider: ${join(addedDir(), '<id>', 'provider.mjs')}, whose default export follows `
  + `${fileURLToPath(new URL('./providers/contract.mjs', import.meta.url))} (as ${fileURLToPath(new URL('./providers/openrouter.mjs', import.meta.url))} does), `
  + 'written from the service\'s API docs; once the person adds its key in Settings → Services, it makes media like the others, on the canvas too. '
  + 'Try it with `openfilm get <verb> --via <id>`.';

/** How long the person has to answer a question about spending. */
const ASK_WAIT_MS = 15 * 60_000;
/** The most a file sent to a provider may be (a recording's speech, a frame). */
const MAX_INPUT_BYTES = 48 << 20;
/** Receipt fields about money: the person sees what was spent on the provider's own page, the agent sees what landed. */
const BILLING = new Set(['budget', 'balance', 'spent', 'plan', 'planName', 'price', 'prices', 'usd', 'cost', 'costUsd', 'charged']);

/** Why a get did not run; `code` is the CLI's exit status (2: not a project or a wrong command, 1: it did not run). */
export class GetError extends Error {
  /** @param {string} message @param {1 | 2} [code] @param {'balance'} [reason] why it did not run, for a page to say in its own words */
  constructor(message, code = 1, reason) {
    super(message);
    this.code = code;
    this.reason = reason;
  }
}
const usage = (/** @type {string} */ message) => new GetError(message, 2);

/* ── options ─────────────────────────────────────────────────────────────── */

/** An option as the help writes it: `--out <name>`, `[--n <n>]`. @param {string} name @param {Option} o */
export function flagHelp(name, o) {
  const flag = o.value ? `--${name} <${o.choices ? o.choices.join('|') : o.value}>` : `--${name}`;
  return o.required ? flag : `[${flag}]`;
}

/**
 * The verb's options from what the CLI sent (`{ name: string | true | (string | true)[] }`): known, typed, checked and
 * with their defaults. Paths must be files of the project of the right kind. Throws a GetError (exit 2) saying what is
 * wrong.
 * @param {string} root @param {string} verb @param {Record<string, unknown>} given
 */
export async function checkArgs(root, verb, given) {
  const spec = VERBS[verb];
  if (!spec) throw usage(`there is no ${verb || 'verb'}; there is ${Object.keys(VERBS).join(', ')}`);
  const all = Object.entries(spec.options).map(([n, o]) => flagHelp(n, o)).join(' ');
  /** @type {Record<string, unknown>} */
  const args = {};
  for (const [flag, raw] of Object.entries(given)) {
    const name = spec.options[flag] ? flag : Object.keys(spec.options).find((n) => spec.options[n].alias === flag);
    if (!name) throw usage(`${verb} has no --${flag}; it takes ${all}`);
    const option = spec.options[name];
    const values = Array.isArray(raw) ? raw : [raw];
    if (values.length > 1 && !option.repeat) throw usage(`--${name} is given once`);
    if (!option.value) {
      if (values.some((v) => v !== true && v !== 'true')) throw usage(`--${name} takes no value`);
      args[name] = true;
      continue;
    }
    const typed = values.map((v) => {
      if (typeof v !== 'string' || !v.trim()) throw usage(`--${name} needs a value: ${flagHelp(name, option)}`);
      if (option.choices && !option.choices.includes(v)) throw usage(`--${name} is one of ${option.choices.join(', ')}`);
      if (option.min === undefined) return v;
      const n = Number(v);
      if (!Number.isFinite(n) || (option.integer && !Number.isInteger(n)) || n < option.min || n > /** @type {number} */ (option.max)) {
        throw usage(`--${name} is ${option.integer ? 'a whole number' : 'a number'} from ${option.min} to ${option.max}`);
      }
      return n;
    });
    args[name] = option.repeat ? typed : typed[0];
  }
  for (const [name, option] of Object.entries(spec.options)) {
    if (args[name] === undefined && option.default !== undefined) args[name] = option.default;
    if (args[name] === undefined && option.required) throw usage(`${verb} needs ${flagHelp(name, option)}`);
  }
  if (typeof args.out === 'string' && (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,120}$/u.test(args.out) || /\.[a-z0-9]{2,4}$/i.test(args.out))) {
    throw usage('--out is a simple name, without a folder or an extension (e.g. --out intro)');
  }
  for (const [name, option] of Object.entries(spec.options)) {
    if (!option.path || args[name] === undefined) continue;
    for (const rel of /** @type {string[]} */ ([args[name]].flat())) await projectFile(root, rel, name, option.path);
  }
  if (args['last-frame'] && !args['first-frame']) throw usage('--last-frame needs --first-frame');
  if (args['first-frame'] && args['input-reference']) throw usage('--first-frame and --input-reference do not go together');
  return args;
}

/** A file of the project the option names, of the kind it wants. @param {string} root @param {string} rel @param {string} name @param {'speech' | 'picture' | 'clip'} want */
async function projectFile(root, rel, name, want) {
  let abs;
  try { abs = inside(root, rel); } catch { throw usage(`--${name} ${rel} is not a path inside the project`); }
  if (!(await stat(abs).catch(() => null))?.isFile()) throw usage(`--${name} ${rel} is not in the project`);
  const kind = clipKind(rel);
  if (want === 'speech' ? kind !== 'sound' && kind !== 'video' : want === 'clip' ? kind !== 'video' : kind !== 'still') {
    throw usage(`--${name} wants ${want === 'speech' ? 'a sound or video file' : want === 'clip' ? 'a video file' : 'a picture'}; ${basename(rel)} is not one`);
  }
  /* a recording's transcript is written beside it, and files and folders starting with a dot are the tools' (.git) */
  if (want === 'speech' && relative(root, abs).split(sep).some((part) => part.startsWith('.'))) {
    throw usage(`--${name} ${rel} belongs to the tools (a name starting with a dot), and its transcript would go beside it: copy it elsewhere in the project first`);
  }
}

/* ── running ─────────────────────────────────────────────────────────────── */

/**
 * The question asked in Studio: 'allow', 'deny', 'timeout', or null when no page shows the project.
 * @typedef {(spend: Spend) => Promise<'allow' | 'deny' | 'timeout' | null>} Ask
 */

/**
 * What the person is told in Studio, without a question: a provider whose account has no balance left for a run.
 * @typedef {{ kind: 'balance', provider: string, providerId: string }} Notice
 */

/**
 * Run `verb` for the project at `root` and land what it makes. Resolves with the receipt for the agent; throws a
 * GetError (or a provider's own Error) saying why it did not run.
 * `model`: the provider's model for this run, instead of the person's choice for this kind of media.
 * @param {string} root @param {string} verb @param {Record<string, unknown>} given
 * `tell`: says a Notice to the person in Studio.
 * `timeoutSec`: how long this run may take, in seconds, instead of the verb's own limit plus a minute (a local engine
 * that loads its weights first is allowed longer by studio/server/local-models.mjs; this keeps this clock from firing
 * before that one).
 * @param {{ via?: string, model?: string, yes?: boolean, ask?: Ask, tell?: (notice: Notice) => void, signal?: AbortSignal, timeoutSec?: number }} [options]
 */
export async function runGet(root, verb, given, { via, model, yes = false, ask, tell, signal = new AbortController().signal, timeoutSec } = {}) {
  const args = await checkArgs(root, verb, given);
  if (verb === 'call') {
    const { custom } = await providerSettings();
    const service = custom.find((s) => s.id === args.service);
    if (!service) throw usage(custom.length ? `There is no service ${args.service}: there is ${custom.map((s) => s.id).join(', ')}` : NO_OWN_SERVICES);
    const { service: _, ...rest } = args;
    try { return await callService(root, service, /** @type {Parameters<typeof callService>[2]} */ (rest), signal); }
    catch (e) { throw /** @type {{ status?: number }} */ (e)?.status === 400 ? usage(/** @type {Error} */ (e).message) : e; }
  }
  if (verb === 'asr' && args.force !== true && await transcriptIsCurrent(root, String(args.src))) {
    return show(await speechReceipt(root, 'asr', String(args.src), { skip: true, note: 'It has a transcript already, made since the file last changed (--force makes it again).' }));
  }
  const settings = await providerSettings();
  /* `--via` names one: when it cannot, it says why (no such provider, not this verb, no key) */
  const provider = await chooseProvider(/** @type {Verb} */ (verb), { via: via ?? null, settings }).catch((e) => { throw usage(e.message); });
  if (!provider) {
    throw new GetError(`${notConnected([verb])} Tell the person. Until then, make it in code, or use a service the person has a key for (with its API docs), and save it under assets/.`);
  }

  /* the model named for this run: one the provider has for this kind of media */
  const kind = /** @type {Verb} */ (kindOf(verb));
  const offered = provider.models?.[kind] ?? [];
  /* v04 B 放行（方案一）：本地文件夹模型 scan:<根|相对路径> 到得了 generateRoute（那里已验权重存在、完整与家族），
     却会在这里被 offered 静态清单挡在引擎之外。providers/local.mjs 的 usable() 已把选中的 scan: 纳入 offered，
     这里是数据/刷新时序未就绪时的兜底：本地 provider 的 scan: id 一律放行，由 generate 链路解析出权重给引擎。 */
  const folderModel = provider.id === 'local' && typeof model === 'string' && model.startsWith('scan:');
  if (model !== undefined && !folderModel && !offered.some((m) => m.id === model)) {
    throw usage(offered.length ? `--model is one of ${offered.map((m) => m.id).join(', ')} with ${provider.name}` : `${provider.name} names no models for ${verb}`);
  }
  const runModel = model ?? modelFor(settings, provider, verb);

  const spec = VERBS[verb];
  const said = /** @type {string[]} */ ([]);
  const stopAfter = timeoutSec ?? spec.timeoutSec + 60;
  const clock = deadline(stopAfter, signal);
  /** @param {Spend} spend */
  const approve = async (spend) => {
    if (yes) return;
    clock.pause();
    try { await approved(spend, ask ? await ask(spend) : null); } finally { clock.resume(); }
  };
  const ctx = {
    key: providerKey(provider, settings)?.key ?? '',
    model: runModel,
    root,
    signal: clock.signal,
    say: (/** @type {string} */ line) => { said.push(line); },
    read: (/** @type {string} */ path) => readInput(root, path, verb === 'asr' && path === args.src, clock.signal, provider.speechFormat),
  };
  try {
    if (verb === 'video' && !yes) {
      const words = typeof args.prompt === 'string' ? args.prompt : '';
      const named = offered.find((m) => m.id === runModel)?.name ?? runModel;
      /* a clip that speaks a recording is as long as it; one made from another, about as long as that one */
      const from = typeof args.audio === 'string' ? await mediaSeconds(root, args.audio) : typeof args.video === 'string' ? await mediaSeconds(root, args.video) : null;
      await approve({ kind: 'video', provider: provider.name, ...(named ? { model: named } : {}), seconds: from !== null ? Math.round(from) : Number(args.duration),
        ...(words ? { prompt: words.length > 200 ? `${words.slice(0, 199).trimEnd()}…` : words } : {}) });
    }
    const result = await provider.run(/** @type {Verb} */ (verb), args, ctx);
    await land(root, verb, args, result);
    return [...said, show(await receiptFor(root, verb, args, result.receipt))].join('\n');
  } catch (e) {
    if (clock.timedOut()) throw new GetError(`${provider.name} did not finish within ${stopAfter} s, so Studio stopped waiting. Nothing landed in the project; try again later.`);
    if (/** @type {{ code?: string, limit?: boolean }} */ (e)?.code === 'balance' && /** @type {{ limit?: boolean }} */ (e).limit) {
      throw new GetError(`This did not run: the ${provider.name} key reached the spending limit set on it. The person can raise or remove that limit where `
        + `the key was made (${provider.keysUrl}), or use another key. Nothing was made. Stop and tell them; do not run it again until they say so.`, 1, 'balance');
    }
    if (/** @type {{ code?: string }} */ (e)?.code === 'balance') {
      tell?.({ kind: 'balance', provider: provider.name, providerId: provider.id });
      throw new GetError(`This did not run: ${provider.name} doesn't have enough balance. The person can top it up at ${provider.billingUrl}, `
        + 'or switch to another service. Nothing was made. Stop and tell them; do not run it again until they say so.', 1, 'balance');
    }
    throw e;
  } finally {
    clock.clear();
  }
}

/** Go on when the person said yes; otherwise say what the agent does now. @param {Spend} spend @param {'allow' | 'deny' | 'timeout' | null} answer */
function approved(spend, answer) {
  if (answer === 'allow') return;
  if (answer === null) {
    throw new GetError('A video clip is expensive, so the person confirms it first, and no Studio page is showing this project to ask them in. Ask the person; once they agree, run the same command again with --yes.');
  }
  if (answer === 'timeout') {
    throw new GetError('The person did not confirm this video clip in time, so it was not made. Carry on without it (a still picture or motion graphics instead) and mention it in one line.');
  }
  throw new GetError('The person chose not to make this video clip. Carry on without it (a still picture or motion graphics instead); do not run it again unless they ask.');
}

/**
 * A time limit that stops while the person is being asked (they may take minutes; the provider does not).
 * @param {number} seconds @param {AbortSignal} outer
 */
function deadline(seconds, outer) {
  const controller = new AbortController();
  let left = seconds * 1000, since = Date.now(), fired = false;
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const start = () => { since = Date.now(); timer = setTimeout(() => { fired = true; controller.abort(); }, Math.max(0, left)); };
  start();
  return {
    signal: AbortSignal.any([outer, controller.signal]),
    pause() { clearTimeout(timer); left -= Date.now() - since; },
    resume: start,
    clear() { clearTimeout(timer); },
    timedOut: () => fired,
  };
}

/** A project file for a provider: as it is, or (`speech`) the sound alone, small. @param {string} root @param {string} rel @param {boolean} speech @param {AbortSignal} signal @param {'mp3'} [speechFormat] */
async function readInput(root, rel, speech, signal, speechFormat) {
  const abs = inside(root, rel);
  const bytes = speech ? await speechOf(abs, signal, speechFormat) : await readFile(abs);
  if (bytes.length > MAX_INPUT_BYTES) {
    throw new GetError(speech
      ? `${rel} is too long to transcribe in one go (${Math.round(bytes.length / 1e6)} MB of speech even compressed, about ${Math.round(bytes.length / 3000 / 3600)} hours). Split it into parts first.`
      : `${rel} is too large to send (${Math.round(bytes.length / 1e6)} MB); use a smaller picture.`);
  }
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * The speech of a recording, as transcription needs it: mono, 16 kHz, low bitrate, in the same format as the file (its
 * name and extension go with it). An hour of video is gigabytes; its speech this way is about 11 MB.
 * @param {string} abs @param {AbortSignal} signal @param {'mp3'} [speechFormat]
 */
async function speechOf(abs, signal, speechFormat) {
  // A provider may require MP3 regardless of the source container. Stream it without temporary files.
  if (speechFormat === 'mp3') {
    return new Promise((done, fail) => {
      execFile(ffmpegPrograms().ffmpeg, ['-nostdin', '-v', 'error', '-i', abs, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-af', 'aresample=async=1:first_pts=0', '-c:a', 'libmp3lame', '-b:a', '32k', '-f', 'mp3', 'pipe:1'],
        { signal, windowsHide: true, encoding: 'buffer', maxBuffer: MAX_INPUT_BYTES }, (error, out) => {
          if (error) return fail(new GetError('Could not prepare MP3 speech for transcription. Check the audio track, FFmpeg and recording length. No audio was uploaded.'));
          done(out);
        });
    });
  }
  const ext = extname(abs).toLowerCase();
  const format = ['.mp4', '.m4a', '.m4v', '.mov', '.3gp'].includes(ext) ? { codec: ['-c:a', 'aac', '-b:a', '32k'], f: 'mp4' }
    : ext === '.mp3' ? { codec: ['-c:a', 'libmp3lame', '-b:a', '32k'], f: 'mp3' }
    : ext === '.wav' ? { codec: ['-c:a', 'pcm_s16le'], f: 'wav' }
    : { codec: ['-c:a', 'libopus', '-b:a', '24k'], f: ext === '.webm' ? 'webm' : 'matroska' };
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-speech-'));
  const to = join(dir, `speech${ext || '.mka'}`);
  try {
    await new Promise((done, fail) => {
      execFile(ffmpegPrograms().ffmpeg, ['-y', '-v', 'error', '-i', abs, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000', ...format.codec, '-f', format.f, to], { signal, windowsHide: true }, (error, _out, stderr) => {
        if (!error) return done(undefined);
        if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return fail(new GetError('Transcribing needs ffmpeg (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg).'));
        if (signal.aborted) return fail(error);
        fail(new GetError(`Could not read a sound track from ${basename(abs)} to transcribe it (${String(stderr).trim().split('\n').pop()?.slice(0, 160)}). Check that the file has sound.`));
      });
    });
    return await readFile(to);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Whether `abs` is inside `root` once links are followed: the nearest folder of it that is there decides. */
async function landsInside(/** @type {string} */ root, /** @type {string} */ abs) {
  const top = await realpath(root);
  for (let dir = dirname(abs); ; dir = dirname(dir)) {
    const real = await realpath(dir).catch(() => null);
    if (real) return real === top || real.startsWith(`${top}${sep}`);
    if (dirname(dir) === dir) return false;
  }
}

/** A path a provider may write: under assets/, with nothing odd in it. @param {unknown} path @returns {path is string} */
function landable(path) {
  return typeof path === 'string' && path.startsWith('assets/') && !/[\\\u0000-\u001f:]/.test(path)
    && !path.split('/').some((part) => !part || part === '.' || part === '..');
}

/** A row's word times, as `{ token, startSec, endSec? }` (rows carry `start` / `end`). @param {unknown} raw */
function wordsOf(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((w) => {
    if (!w || typeof w !== 'object' || typeof w.token !== 'string' || !w.token) return [];
    const start = Number(w.startSec ?? w.start), end = Number(w.endSec ?? w.end);
    return Number.isFinite(start) && start >= 0 ? [{ token: w.token, startSec: start, ...(Number.isFinite(end) && end >= start ? { endSec: end } : {}) }] : [];
  });
}

/**
 * Land what a provider made: its files under assets/ (nothing else, no `..`), and for speech, its transcript beside it
 * (transcripts.mjs): a voice-over's or a transcript's timed words, or a transcript's own text (a service that times no
 * words), its lines spread over the speech. A voice-over without word times gets none: `get asr` makes it.
 * @param {string} root @param {string} verb @param {Record<string, unknown>} args @param {RunResult} result
 */
async function land(root, verb, args, result) {
  for (const file of result.files ?? []) {
    if (!landable(file?.path) || file.path.endsWith('.vtt')) continue;
    const abs = join(root, file.path);
    /* a link the project brings under assets/ is not written through to wherever it leads */
    if (!(await landsInside(root, abs))) continue;
    if ((await lstat(abs).catch(() => null))?.isSymbolicLink()) await rm(abs);
    await mkdir(dirname(abs), { recursive: true });
    /* the name is taken exclusively: two runs that make the same name both keep their own file (V3.6 勘误) */
    const wanted = file.path;
    const written = await writeExclusive(abs, file.bytes);
    if (written !== abs) {
      file.path = projectPath(root, written);
      for (const row of result.index ?? []) if (row && row.src === wanted) row.src = file.path;
    }
    /* a sound or video made again under its name: the old take's subtitles go (its own are written below) */
    const kind = clipKind(file.path);
    if (kind === 'sound' || kind === 'video') await dropTranscripts(root, file.path);
  }
  if (verb !== 'tts' && verb !== 'asr') return;
  for (const row of result.index ?? []) {
    /* asr: beside the recording --src names, checked already (in the project, not the tools'); tts: beside the
       provider's file, under assets/ */
    const src = verb === 'asr' ? String(args.src) : row?.src;
    const words = wordsOf(row?.words);
    const text = typeof row.text === 'string' && row.text.trim() ? row.text : words.map((w) => w.token).join(' ');
    /* a voice-over's transcript needs its timed words; a transcript's own text is enough on its own */
    if ((verb === 'tts' && (!landable(src) || !words.length)) || !text) continue;
    const dur = Number(row.dur);
    const lines = spokenLines(text, words, Number.isFinite(dur) && dur > 0 ? dur * 1000 : undefined);
    if (!lines.length) continue;
    const speaker = typeof row.cast === 'string' && row.cast.trim() ? row.cast.trim() : undefined;
    await writeTranscript(root, src, { lines, ...(speaker ? { speaker } : {}) });
    if (verb === 'asr') break;
  }
}

/**
 * The receipt as the agent reads it. Voice-over and transcripts say the same few things whoever made them: what was
 * said comes from the transcript, when there is one. What the provider sent beyond that stays out of the agent's way.
 * @param {string} root @param {string} verb @param {Record<string, unknown>} args @param {Record<string, unknown> | unknown[]} receipt
 */
async function receiptFor(root, verb, args, receipt) {
  const facts = Array.isArray(receipt) ? { results: receipt } : receipt ?? {};
  if (verb !== 'tts' && verb !== 'asr') return facts;
  return speechReceipt(root, verb, String(verb === 'asr' ? args.src : facts.src ?? ''), facts);
}

/**
 * tts and asr receipts: the same fields, in the same order, every time. `transcript`: its path, or why there is none.
 * @param {string} root @param {'tts' | 'asr'} verb @param {string} src @param {Record<string, unknown>} r
 */
async function speechReceipt(root, verb, src, r) {
  const read = await readTranscript(root, src);
  const transcript = read ? transcriptPath(src) : 'none: the service does not time words; `get asr --src` makes one';
  if (verb === 'tts') return { src, dur: r.dur, voiceId: r.voiceId ?? r.voice, skip: r.skip, note: r.note, transcript };
  const text = read ? read.lines.map((l) => l.text).join(' ') : typeof r.text === 'string' ? r.text : '';
  return { src, dur: r.dur, text: text.slice(0, 400), ...(text.length > 400 ? { textOmitted: text.length - 400 } : {}), skip: r.skip, note: r.note, transcript };
}

/** A receipt as text, without what it cost. @param {unknown} receipt */
function show(receipt) {
  /** @type {(v: unknown) => unknown} */
  const visible = (v) => Array.isArray(v) ? v.map(visible)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !BILLING.has(k)).map(([k, x]) => [k, visible(x)])) : v;
  return JSON.stringify(visible(receipt), null, 2);
}

/* ── what there is, and subtitle translation ─────────────────────────────── */

/**
 * What the agent can get here now: the verbs something connected makes, with their options, and `note`, what is not
 * connected (null: everything is). With nothing connected, no verbs and a note saying what to do instead. `only`: that
 * one verb, connected or not.
 * @param {string} [only]
 * `services`: the services there are and where the person connects them (services()).
 * @returns {Promise<{ verbs: { verb: string, help: string, dir?: string, options: Record<string, Option> }[], note: string | null, services: string }>}
 */
export async function catalog(only) {
  if (only !== undefined && !VERBS[only]) throw new HttpError(400, `there is no ${only}; there is ${Object.keys(VERBS).join(', ')}`);
  /* what each service offers now, to name the ones that would make what is not connected */
  await freshProviders();
  const settings = await providerSettings();
  /* the person's own services: `call`, listed with each of them, whenever there is one */
  const own = settings.custom;
  const listed = Object.entries(VERBS).filter(([verb]) => (only === undefined
    ? (verb === 'call' ? own.length > 0 : offered(verb))
    : verb === only));
  const all = await Promise.all(listed.map(async ([verb, spec]) => ({
    verb, help: verb === 'call' && own.length ? `${spec.help} The person's services: ${servicesHelp(own).join('; ')}` : spec.help,
    ...(spec.dir ? { dir: spec.dir } : {}), options: spec.options,
    usable: verb === 'call' ? own.length > 0 : Boolean(await chooseProvider(/** @type {Verb} */ (verb), { settings })),
  })));
  const missing = all.filter((v) => !v.usable && v.verb !== 'call').map((v) => v.verb);
  if (only === undefined && !all.some((v) => v.usable)) return { verbs: [], note: nothing(), services: services() };
  const notes = [...(missing.length ? [notConnected(missing)] : []), ...(only === 'call' && !own.length ? [NO_OWN_SERVICES] : [])];
  return {
    verbs: all.filter((v) => only !== undefined || v.usable).map(({ usable: _, ...v }) => v),
    note: notes.length ? notes.join(' ') : null,
    services: services(),
  };
}

/**
 * One question answered by the person's agent's own model, with no chat (an app with a chat, studio-process.mjs):
 * its words, whole. Throws `code: 'no-agent'` when no agent is ready.
 * @typedef {{ agent: string, options: Record<string, string | number | boolean> }} WritingModel
 * @typedef {{ mimeType: string, data: string }} WritingImage
 * @typedef {(text: string, signal?: AbortSignal, model?: WritingModel, images?: WritingImage[]) => Promise<string>} AskAgent
 */

/** The JSON in an agent's answer: all of it, or from its first `{` to its last `}` when the agent wrapped it in words. */
const jsonIn = (/** @type {string} */ answer) => {
  const from = answer.indexOf('{'), to = answer.lastIndexOf('}');
  return from >= 0 && to > from ? answer.slice(from, to + 1) : answer;
};

/**
 * Subtitle translation for captions.mjs: by the person's agent's own model when Studio is in an app with a chat
 * (`askAgent`), else through the provider chosen for `translate`; null when neither can. With no agent ready, the
 * provider does it when there is one, else it is `code: 'not-connected'`.
 * @param {string} root @param {{ askAgent?: AskAgent | null }} [options] @returns {Promise<TranslateLines | null>}
 */
export async function subtitleTranslator(root, { askAgent = null } = {}) {
  const byProvider = await providerTranslator(root);
  if (!askAgent) return byProvider;
  return async (job) => {
    const ask = translationAsk(job.lines, job.language);
    let answer;
    try {
      answer = await askAgent(`${ask.system}\n\n${ask.user}`, job.signal);
    } catch (e) {
      if (/** @type {{ code?: unknown }} */ (e)?.code !== 'no-agent') throw e;
      if (byProvider) return byProvider(job);
      throw Object.assign(new Error('No agent is connected to translate the subtitles.'), { code: 'not-connected' });
    }
    return translatedLines(jsonIn(answer), ask.count);
  };
}

/** Subtitle translation through the provider chosen for `translate`; null when none can. @param {string} root */
async function providerTranslator(root) {
  const settings = await providerSettings();
  const provider = await chooseProvider('translate', { settings });
  if (!provider) return null;
  const key = providerKey(provider, settings)?.key ?? '';
  return async ({ signal = new AbortController().signal, ...job }) => {
    const result = await provider.run('translate', job, {
      key, model: modelFor(settings, provider, 'translate'), root, signal, say: () => {}, read: (path) => readInput(root, path, false, signal),
    }).catch((e) => {
      /* the person asked for it in Studio: said to them, with where to top it up */
      if (e?.code === 'balance' && e.limit) throw new Error(`The ${provider.name} key reached the spending limit set on it. Raise or remove that limit at ${provider.keysUrl}, or use another key, then try again.`);
      if (e?.code === 'balance') throw new Error(`${provider.name} doesn't have enough balance for this. Top it up at ${provider.billingUrl}, or switch to another service, then try again.`);
      throw e;
    });
    const lines = result.receipt?.lines;
    if (!Array.isArray(lines)) throw new Error(`${provider.name} answered without the translated lines.`);
    return /** @type {string[]} */ (lines);
  };
}

/**
 * Transcription for Studio's "make subtitles" (captions.mjs): `get asr` for one source, through the provider chosen for
 * it. The person asked for it in Studio, so it asks nothing more. Throws `code: 'not-connected'` when nothing can.
 * @returns {Promise<import('./captions.mjs').Transcribe>}
 */
export async function subtitleTranscriber() {
  return async (root, src, signal, taskId, localOnly) => {
    const via = localOnly ? 'local' : undefined;
    if (!(await chooseProvider('asr', { via: via ?? null, settings: await providerSettings() }).catch(() => null))) {
      throw Object.assign(new Error(notConnected(['asr'])), { code: 'not-connected' });
    }
    await runGet(root, 'asr', { src, ...(taskId ? { taskId } : {}) }, { via, yes: true, signal });
  };
}

/* ── asking the person ───────────────────────────────────────────────────── */

/**
 * Questions for the person in the Studio pages showing a project: an `{ type: 'ask', ask }` event on its stream, until
 * one page answers (or 15 minutes pass, or the run is called off); then `{ type: 'asked', id }` so every page drops it.
 * A Notice is told the same way, as `{ type: 'notice', notice }`, and wants no answer.
 * `roots`: the projects pages are watching now.
 * @typedef {{ type: 'ask', ask: Spend & { id: string } } | { type: 'asked', id: string } | { type: 'notice', notice: Notice & { id: string } }} AskEvent
 * @param {{ emit: (root: string, event: AskEvent) => void, roots: () => string[] }} pages
 */
export function createAsks(pages) {
  /** @type {Map<string, { root: string, event: { type: 'ask', ask: Spend & { id: string } }, settle: (answer: 'allow' | 'deny' | 'timeout') => void }>} */
  const waiting = new Map();
  const real = (/** @type {string} */ path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  return {
    /** @param {string} root @param {Spend} spend @param {AbortSignal} [signal] @returns {Promise<'allow' | 'deny' | 'timeout' | null>} */
    ask(root, spend, signal) {
      const shown = pages.roots().find((r) => real(r) === real(root));
      if (!shown) return Promise.resolve(null);
      const id = randomUUID();
      const event = /** @type {const} */ ({ type: 'ask', ask: { id, ...spend } });
      return new Promise((done) => {
        const settle = (/** @type {'allow' | 'deny' | 'timeout'} */ answer) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
          waiting.delete(id);
          pages.emit(shown, { type: 'asked', id });
          done(answer);
        };
        const cancel = () => settle('timeout');
        const timer = setTimeout(cancel, ASK_WAIT_MS);
        timer.unref();
        signal?.addEventListener('abort', cancel, { once: true });
        waiting.set(id, { root: shown, event, settle });
        pages.emit(shown, event);
      });
    },
    /** The person's answer from a page; false when nothing waits for it (answered elsewhere, or too late). @param {string} id @param {boolean} allow */
    answer(id, allow) {
      const one = waiting.get(id);
      one?.settle(allow ? 'allow' : 'deny');
      return Boolean(one);
    },
    /** Tell the pages showing the project (none showing it: nobody is told). @param {string} root @param {Notice} notice */
    tell(root, notice) {
      const shown = pages.roots().find((r) => real(r) === real(root));
      if (shown) pages.emit(shown, { type: 'notice', notice: { id: randomUUID(), ...notice } });
    },
    /** The questions waiting in a project, for a page that opens meanwhile. @param {string} root */
    pending(root) {
      return [...waiting.values()].filter((w) => w.root === root).map((w) => w.event);
    },
  };
}

/* ── the route ───────────────────────────────────────────────────────────── */

/**
 * Studio's `/api/get` (the CLI, with the launch key; a page answers asks with its cookie):
 *   GET  /api/get[?verb=][&web=1] → { verbs: [{ verb, help, dir?, options }], note, services }: what can be got here now
 *                           (see catalog; `web=1` for an agent without web tools of its own)
 *   POST /api/get           { folder, verb, args, via?, model?, yes? } → { ok: true, text } once it is done, or
 *                           { ok: false, code, text, reason? }: code 2, not a project or a wrong command; 1, it did not run
 *                           (`reason` 'balance': the service's account had too little left)
 *   POST /api/get/asks/:id  { allow } → { answered }: the person's answer to a question about spending
 *   POST /api/get/library   { verb, args } → { code, lines }: a search of HHAIStudio's own library (src/library-search.mjs),
 *                           answered with the library and its model kept loaded here, so it takes milliseconds
 * @param {Req} req @param {Res} res @param {string[]} parts the path after /api/get @param {ReturnType<typeof createAsks>} asks
 */
export async function getRoute(req, res, parts, asks) {
  if (!parts.length && req.method === 'GET') {
    const query = new URL(req.url ?? '', 'http://studio').searchParams;
    return json(res, 200, await catalog(query.get('verb') ?? undefined));
  }
  if (parts[0] === 'asks' && parts[1] && req.method === 'POST') {
    const { allow } = /** @type {{ allow?: unknown }} */ (await readJson(req));
    return json(res, 200, { answered: asks.answer(parts[1], allow === true) });
  }
  if (parts[0] === 'library' && parts.length === 1 && req.method === 'POST') {
    const { verb, args } = /** @type {{ verb?: unknown, args?: unknown }} */ (await readJson(req));
    const { LIBRARY_VERBS, libraryGet } = await import('../../src/library-search.mjs');
    const given = args && typeof args === 'object' && !Array.isArray(args) ? /** @type {Record<string, string | true>} */ (args) : {};
    if (typeof verb !== 'string' || !(verb in LIBRARY_VERBS) || 'take' in given) throw new HttpError(400, 'a search of the library, please');
    return json(res, 200, await libraryGet(verb, given));
  }
  if (parts.length || req.method !== 'POST') throw new HttpError(404, 'no such API');
  const body = /** @type {{ folder?: unknown, verb?: unknown, args?: unknown, via?: unknown, model?: unknown, yes?: unknown }} */ (await readJson(req));
  /* the CLI gone (Ctrl-C): the run stops with it */
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const root = resolve(String(body.folder ?? ''));
    if (!(await stat(join(root, FILM_FILE)).catch(() => null))?.isFile()) throw usage(`${root} is not a project; \`openfilm open\` makes one`);
    const given = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? /** @type {Record<string, unknown>} */ (body.args) : {};
    const text = await runGet(root, String(body.verb ?? ''), given, {
      ...(typeof body.via === 'string' && body.via ? { via: body.via } : {}),
      ...(typeof body.model === 'string' && body.model ? { model: body.model } : {}),
      yes: body.yes === true,
      ask: (spend) => asks.ask(root, spend, controller.signal),
      tell: (notice) => asks.tell(root, notice),
      signal: controller.signal,
    });
    json(res, 200, { ok: true, text });
  } catch (e) {
    if (controller.signal.aborted) return;
    json(res, 200, { ok: false, code: e instanceof GetError ? e.code : 1, text: e instanceof Error ? e.message : String(e), ...(e instanceof GetError && e.reason ? { reason: e.reason } : {}) });
  }
}
