// @ts-check
/**
 * The models that run on this computer: Settings → Services → Local services. Each is fetched from OpenFilm's published
 * library, checked, and kept in the library's cache for every OpenFilm here (src/local-models.mjs); nothing it is given
 * leaves the computer, and it costs nothing. A model is installed or not, and an installed one on or off (off: kept,
 * not used).
 *
 *   GET    /api/local-models                every model, with where it stands (shown)
 *   GET    /api/local-models/voices        the voice engines on this computer, and whether they can run now
 *   GET    /api/local-models/selfcheck     the environment check: engine, backends, card, weights, Breeze, ports, ffmpeg
 *   POST   /api/local-models/generate       { folder, verb, prompt, seconds, out?, taskId? } → a sound effect or music, made here
 *   POST   /api/local-models/generate/cancel { taskId } → the run that is going on is stopped
 *   GET    /api/local-models/runs/<taskId>   the run going on: how long is left, and how many waits are left
 *   POST   /api/local-models/runs/<taskId>/extend   wait on: +600 s, at most twice (else it ends at its limit)
 *   POST   /api/local-models/<id>/install   fetched now, in a process of its own; GET says how far it is
 *   PUT    /api/local-models/<id>           { on }: used or not
 *   DELETE /api/local-models/<id>           its files thrown away, and off
 *   GET/PUT/POST/DELETE /api/local-models/folders[...]   the person's model folders: the root, folders added to it,
 *                            the model chosen out of what they hold (v04)
 *
 * They are what Local services runs (providers/local.mjs): transcripts, pictures' backgrounds, sound effects and music;
 * one coming, going or turned on or off moves what Settings → Services chose for its kind (providers/index.mjs
 * localModelsChanged).
 *
 * The kinds that speak and clone voices are not the library's models: they are the engines on this computer
 * (src/local-engines.mjs), asked about afresh. What they cannot do is said in one line, in Chinese, with what to do
 * about it; the engine's own words stay in the log (~/.hhai-studio/logs/local-models.log).
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { projectPath, writeExclusive } from './land-exclusive.mjs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILM_FILE } from '../../src/film-doc.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { GetError, VERBS, runGet } from './get.mjs';
import { modelBuiltIn, modelBytesHere, modelEntries, modelEntry, modelFailed, modelFetching, modelOn, modelReady, removeModel, setModelOn } from '../../src/local-models.mjs';
import { defaultModelRoot, externalModels, familyWeights } from '../../src/local-weights.mjs';
import { discoverLibrary, familyKind, modelPathOf, modelProblem, scanId, scanModels as scanRegistry, scanRef } from '../../src/model-registry.mjs';
import { findLibraryRoots, libraryFileIn, looksLikeLibrary, looksLikePromptAssets, pickLibraryRoot, rebaseToRoot, wireLibrary } from './library-wiring.mjs';
import { mirrorPromptAssets, setPromptHome } from '../../src/prompt-optimizer.mjs';
import { familyOf, forgetScans } from './sfx-weights.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { localModelsChanged, lastLocalReadyScanAt } from './providers/index.mjs';
import { releaseAllIdle } from './gpu-lease.mjs';
import { globalResourceBroker } from '../../src/resource-broker.mjs';
import { landing } from './providers/common.mjs';
import { inside } from './files.mjs';
import { saveFile } from './saved.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';
import { cutoutProgress } from '../../src/cutout-progress.mjs';
import { activeTasks, taskProgress, beginTask, reportTask, endTask } from '../../src/task-progress.mjs';
import { mossActive, refreshComfyDraft } from './moss.mjs';
import { logRun } from '../../src/local-log.mjs';
import { voiceModels } from '../../src/local-engines.mjs';
import { selfCheck } from './selfcheck.mjs';
import { BREEZE_ID, LICENSE as BREEZE_LICENSE, breezeEngine, breezeFound, breezeSpeech, breezeStatus, ensureBreeze } from './breeze.mjs';
import { INDEXXTS_ID, indexttsEngine, ensureIndextts } from './indextts.mjs';
import { ACE_MUSIC_ID, aceMusicEngine, aceMusicFound, songRecordPath } from './ace-music.mjs';
import { EXTEND_MAX, EXTEND_SECONDS, isLoaded, limitFor, limitForModel, loadedKey } from '../../src/local-limits.mjs';
import { checkSample, saveVoice, voiceSamplePath, wavSeconds } from '../../src/local-voices.mjs';
import { prepareSample, SAMPLE_RULES } from '../../src/audio-sample.mjs';
import { cleanWorkDir, makeWorkDir, workRoot } from '../../src/audio-work.mjs';
import { ffmpeg } from '../../src/shared.mjs';

/**
 * What a model is, for its page: what it is for (`kind`), who made it and where they publish it, its license, and
 * about how much memory it takes while it runs (measured).
 * @typedef {{ kind: 'asr' | 'cutout' | 'image' | 'music' | 'sfx' | 'tts' | 'clon', name: string, by: string, site: string, license: string, memoryMb: number }} About
 */

/**
 * A model file found in the person's model folders (v04): named by its root and the path inside it (`scan:<root>|<rel>`,
 * both URL-encoded), classified by family into a use (music/sfx/voice), and run from where it is — never moved, never
 * copied. `folder`/`rel` stay for the older views; `id` is the portable way to name it.
 * @typedef {{ id: string, kind: 'music' | 'sfx' | 'tts' | 'clon' | 'image' | 'video' | '3d' | 'cutout', family: string, name: string, folder: string, rel: string, bytes: number }} ScanModel
 */

/** @type {Record<string, About>} */
const ABOUT = {
  'whisper-small': { kind: 'asr', name: 'Whisper Small', by: 'OpenAI', site: 'github.com/openai/whisper', license: 'MIT', memoryMb: 1800 },
  'whisper-large-v3-turbo': { kind: 'asr', name: 'Whisper Large v3 Turbo', by: 'OpenAI', site: 'github.com/openai/whisper', license: 'MIT', memoryMb: 2400 },
  'birefnet-lite': { kind: 'cutout', name: 'BiRefNet Lite', by: 'Nankai University', site: 'github.com/ZhengPeng7/BiRefNet', license: 'MIT', memoryMb: 2600 },
  /* 图片生成：不是资料库里的模型，是这台机器上的 ComfyUI（studio/server/moss.mjs）；三个权重是用户自己的文件，
     不随安装包分发。DiT 是 Apache-2.0，编码器与 VAE 的许可还在核对（方案 §5 的硬前置）。 */
  'moss_image_int8': { kind: 'image', name: 'MOSS-Image INT8', by: 'OpenMOSS', site: 'hf-mirror.com/Comfy-Org/MOSS-Image', license: 'Apache-2.0（DiT）· 编码器/VAE 待核对', memoryMb: 12000 },
  'ace-step-1.5-turbo': { kind: 'music', name: 'ACE-Step 1.5 Turbo', by: 'ACE-Step', site: 'github.com/ace-step', license: 'Apache-2.0', memoryMb: 2600 },
  /* ACE Music V1 Flash：不是一个权重文件，是这台机器上的 ACE Music 服务（studio/server/ace-music.mjs）。代码
     Apache-2.0，权重是 ACE Music v1 Flash Community License（商用红线：年收入 > 50 万美元须书面告知；对外托管
     音乐生成网站须另行许可）。约 6 GB 常驻（12 GB 档按 int8 + low-VRAM 估算）。 */
  'ace-music-v1-flash': { kind: 'music', name: 'ACE Music V1 Flash', by: 'ACE Music (TimeDomain)', site: 'github.com/ACE-Music/ACE-Music-V1-Flash', license: 'ACE Music v1 Flash Community License', memoryMb: 6000 },
  'stable-audio-3-small-sfx': { kind: 'sfx', name: 'Stable Audio 3 Small', by: 'Stability AI', site: 'stability.ai', license: 'Stability AI Community License', memoryMb: 1600 },
  /* 语音与克隆的模型：不是资料库里的模型，是这台机器上的引擎（src/local-engines.mjs）。权重都在 audio.cpp 的
     GGUF 仓库里；许可还没有逐个查过（这是上线的硬前置），所以这里写「待确认」而不是一个结论。
     运行时内存：moss_tts_nano 是实测的（提交内存峰值 2900 MB），其余是按模型大小估的量级。 */
  'moss_tts_nano': { kind: 'tts', name: 'MOSS-TTS-Nano', by: 'MOSS', site: 'huggingface.co/audio-cpp/audio.cpp-gguf', license: '待确认', memoryMb: 2900 },
  'index_tts2': { kind: 'tts', name: 'IndexTTS2', by: 'bilibili', site: 'huggingface.co/audio-cpp/audio.cpp-gguf', license: '待确认', memoryMb: 6000 },
  'qwen3_tts': { kind: 'tts', name: 'Qwen3-TTS', by: 'Alibaba', site: 'huggingface.co/audio-cpp/audio.cpp-gguf', license: '待确认', memoryMb: 3000 },
  'voxtral_tts': { kind: 'tts', name: 'Voxtral 4B TTS', by: 'Mistral', site: 'huggingface.co/audio-cpp/audio.cpp-gguf', license: '待确认', memoryMb: 6000 },
  'kugelaudio': { kind: 'tts', name: 'KugelAudio-0-Open', by: 'KugelAudio', site: 'huggingface.co/audio-cpp/audio.cpp-gguf', license: '待确认', memoryMb: 3000 },
  'inflect_v2': { kind: 'tts', name: 'Inflect Micro v2', by: 'Inflect', site: 'huggingface.co/audio-cpp/audio.cpp-gguf', license: '待确认', memoryMb: 1000 },
  'cosyvoice3': { kind: 'clon', name: 'CosyVoice3', by: 'FunAudioLLM', site: 'huggingface.co/audio-cpp/audio.cpp-gguf', license: '待确认', memoryMb: 3000 },
  'fish_audio': { kind: 'clon', name: 'Fish Audio S2 Pro', by: 'Fish Audio', site: 'huggingface.co/audio-cpp/audio.cpp-gguf', license: '待确认', memoryMb: 4000 },
};

/**
 * The voice engines, as the settings list shows them: one entry per kind they can do, with why they cannot do it now.
 * @param {Awaited<ReturnType<typeof voiceModels>>} voices
 */
function voiceEntries(voices) {
  /** @type {Record<string, unknown>[]} */
  const out = [];
  for (const voice of voices) {
    const about = ABOUT[voice.id];
    if (!about) continue;
    for (const kind of voice.kinds) {
      out.push({
        id: voice.id,
        kind,
        name: about.name,
        by: about.by,
        site: about.site,
        license: about.license,
        memoryMb: about.memoryMb,
        bytes: 0,
        installed: voice.available,
        on: voice.available,
        builtIn: false,
        engine: voice.engine,
        ...(voice.available ? {} : { code: voice.code, reason: voice.reason }),
      });
    }
  }
  /* Breeze TTS 2 不在 GGUF 引擎里：它是本机的 VoiceLab 服务（breeze.mjs），模型加载要 10–17 GB 内存 */
  const breeze = breezeFound();
  out.push({
    id: BREEZE_ID,
    kind: 'tts',
    name: 'Breeze TTS 2',
    by: 'BreezeBlue',
    engine: 'breeze',
    installed: breeze,
    on: breeze,
    available: breeze,
    license: BREEZE_LICENSE,
    ...(breeze ? {} : { code: 'weights-missing', reason: '没有找到 Breeze TTS 2（VoiceLab）的目录；在 设置 → 服务 → 本机服务 里指定它的位置。' }),
  });
  return out;
}

/**
 * ACE Music V1 Flash, as this list shows it: a service beside Studio (ace-music.mjs), not a weights file of the
 * library, so `modelEntries()` never knows it — the same reason Breeze is appended by hand in `voiceEntries`.
 *
 * Found, it is a model the music workbench can pick (and providers/local.mjs `usable()` offers it for the run);
 * not found, it is still said, with what to do about it, so the panel can point at Settings instead of listing
 * nothing. `external`: there is nothing to download and nothing to remove — its folder is chosen in Settings.
 */
function aceMusicEntry() {
  const found = aceMusicFound();
  const about = ABOUT[ACE_MUSIC_ID];
  return {
    id: ACE_MUSIC_ID,
    ...about,
    bytes: 0,
    installed: found,
    on: found,
    builtIn: false,
    external: true,
    engine: 'ace-music',
    ...(found ? {} : {
      code: 'engine-missing',
      reason: '没有找到 ACE Music V1 Flash 的目录（里面有 acemusic-windows-amd64\\acemusic.exe 与 models）；在 设置 → 服务 → 本机服务 里指定它的位置。',
    }),
  };
}

/**
 * 音效与音乐里「引擎自己认文件」的两个家族（audio.cpp 跑的是盘上的 .gguf，不是资料库里的一份下载）：
 * stable-audio（音效）、ACE-Step（音乐）。
 *
 * 它们从不进 local-models.json，externalModels 也不认领库根（v04 起那份清单归各 kind 的扫描），所以清单里过去
 * 一行都没有；而 providers/local.mjs 的 usable() 早就按 familyWeights 判它们「能跑」。同一个事实两个答案：音效
 * 面板按清单判 absent，把「生成」按死，还写着「权重不在这台电脑上」。这里补上：判据与 usable() 完全相同
 * （familyWeights），盘上有就列，装没装只由这一处回答。
 *
 * `external`：没有可下载的，也没有可删的 —— 权重就是这个人的文件，增删在模型目录里做，不在设置里。
 */
const FAMILY_AUDIO_IDS = ['stable-audio-3-small-sfx', 'ace-step-1.5-turbo'];

/** @param {Set<string>} known 清单里已有的 id（下载来的那条优先，不重复列） */
function familyAudioEntries(known) {
  return FAMILY_AUDIO_IDS.flatMap((id) => {
    const about = ABOUT[id];
    if (!about || known.has(id)) return [];
    const weight = familyWeights(familyOf(id));
    if (!weight) return [];
    return [{
      id,
      ...about,
      bytes: weight.bytes,
      installed: true,
      on: true,
      builtIn: false,
      external: true,
      engine: 'audio.cpp',
    }];
  });
}

/** Every model, as Settings shows it: the library's, the weight families the audio engine runs, then the services of their own (ACE Music V1 Flash). */
export function localModels() {
  const library = modelEntries().filter((m) => ABOUT[m.id]).map((m) => {
    const ready = modelReady(m);
    const coming = !ready && modelFetching(m);
    return {
      id: m.id,
      ...ABOUT[m.id],
      bytes: m.files.reduce((n, f) => n + f.bytes, 0),
      installed: ready,
      on: ready && modelOn(m),
      builtIn: ready && modelBuiltIn(m),
      ...(coming ? { installing: { bytes: modelBytesHere(m) } } : {}),
      /* its last download failed (offline, or a file that did not check) */
      ...(!ready && !coming && modelFailed(m) ? { failed: true } : {}),
    };
  });
  return [...library, ...familyAudioEntries(new Set(library.map((m) => m.id))), aceMusicEntry()];
}

/** 每个本地模型的许可事实（D-16「模型与许可」页）：名称、作者、来源与协议，不取决于是否已安装。 */
export function localLicenses() {
  return Object.entries(ABOUT).map(([id, one]) => ({
    id, kind: one.kind, name: one.name, by: one.by, site: one.site, license: one.license,
  }));
}

/** A name of its own for what is made now: `sfx-20261116-153045-a3f1`. Seconds and a random tail: two runs in the
 *  same minute used to get the same name and the later one overwrote the earlier one without a word. */
/** A per-process salt and a counter that only goes up: two names made in the same second never match. */
let stampSalt = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
let stampCount = 0;
export function stamp() {
  const now = new Date();
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  /* the seconds alone are not enough: two names made in the same second used to match about one time in fourteen,
     and the later one wrote over the earlier one without a word (V3.6 勘误). The salt and the counter make every
     name of this process its own. */
  stampCount += 1;
  if (stampCount > 0xffff) { stampCount = 1; stampSalt = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0'); }
  const counter = stampCount.toString(16).padStart(4, '0');
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}-${stampSalt}${counter}`;
}

/**
 * The music length **ceiling** a request asked for, or null when it did not. `seconds` is a target and keeps its
 * own route; this is the one that becomes `asked['max-duration']` and then ACE's `max_duration`. Bad numbers are
 * said here, not left for the engine to refuse ten minutes later.
 * @param {Record<string, unknown>} body
 * @returns {number | null}
 */
export function askedMaxDuration(body) {
  const raw = body?.maxSeconds;
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 3 || n > 600) throw new HttpError(400, 'maxSeconds: a number of seconds from 3 to 600');
  return Math.round(n);
}

/**
 * The ACE Music extras a music request asked for（§3.2）：计划级参数（bpm / keyscale / timesignature）、「留乐谱」、
 * 续写或复刻要跟的源歌编号，和续写保留的秒数。数错了在这里就说清，不留给侧车十分钟之后才拒。
 * 没给的字段是 null / 空串 —— 不给就不透传，而不是替用户挑一个默认值。
 * @param {Record<string, unknown>} body
 * @returns {{ bpm: number | null, keyscale: string, timesignature: number | null, leaveScore: boolean, sourceSong: string, keepSeconds: number | null }}
 */
export function askedAceMusic(body) {
  const whole = (/** @type {unknown} */ raw, /** @type {string} */ name, /** @type {number} */ lo, /** @type {number} */ hi) => {
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new HttpError(400, `${name}: a whole number from ${lo} to ${hi}`);
    return Math.round(n);
  };
  const bpm = whole(body?.bpm, 'bpm', 20, 300);
  const timesignature = whole(body?.timesignature, 'timesignature', 1, 12);
  const keepSeconds = whole(body?.keepSeconds, 'keepSeconds', 1, 600);
  const keyscale = typeof body?.keyscale === 'string' ? body.keyscale.trim() : '';
  const sourceSong = typeof body?.sourceSong === 'string' ? body.sourceSong.trim() : '';
  /* 源歌是 ACE Music 给的会话编号（32 位小写 hex）：不是这样的串根本到不了侧车，在这里就说清缺的是什么 */
  if (sourceSong && !/^[A-Za-z0-9_-]{4,64}$/.test(sourceSong)) {
    throw new HttpError(400, 'sourceSong: the song id ACE Music gave (letters, digits, - or _).');
  }
  return { bpm, keyscale, timesignature, leaveScore: body?.leaveScore === true, sourceSong, keepSeconds };
}

/**
 * The receipt a provider run printed as the last JSON line of its own output (`get` says exactly one at the very
 * end): its top-level `{` is the only `{` that starts a line without indentation in `text`, so it is found from the
 * back. It carries `aceSongId` when ACE Music made the music. Nothing there, or JSON that does not parse, is null —
 * a receipt we cannot read never turns a song that already landed into a failure（X8）.
 * @param {string} text
 * @returns {Record<string, unknown> | null}
 */
export function tailReceiptOf(text) {
  const said = typeof text === 'string' ? text : '';
  const at = said.lastIndexOf('\n{');
  if (at < 0) return null;
  try {
    const out = /** @type {unknown} */ (JSON.parse(said.slice(at + 1)));
    return out && typeof out === 'object' && !Array.isArray(out) ? /** @type {Record<string, unknown>} */ (out) : null;
  } catch { return null; }
}

/**
 * Whether the sidecar's record for this ACE song says the song carries its own score (abc): `true` / `false` from
 * the record, or null when there is no record or it says nothing — a record we cannot read never turns a song that
 * already landed into a failure.
 * @param {string} songId
 * @returns {boolean | null}
 */
export function songHasScoreOf(songId) {
  try {
    const said = /** @type {{ hasScore?: unknown }} */ (JSON.parse(readFileSync(songRecordPath(songId), 'utf8')));
    return typeof said?.hasScore === 'boolean' ? said.hasScore : null;
  } catch { return null; }
}

/** A name of its own for a run: `task-20261117-142530-a1b2`. */
function taskName() {
  return `task-${stamp()}-${Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0')}`;
}

/** The runs going on now, by their task id, so that one of them can be stopped — or waited on a while longer. */
const running = new Map();

/**
 * 跑完的运行：结果或失败在这里留 10 分钟，界面切走再回来时按 taskId 取走。
 * 以前一次运行活在请求里，页面一走就被 abort；现在请求只负责开跑，跑的结果留在这里。
 * @type {Map<string, { state: 'done' | 'failed', result?: Record<string, unknown>, error?: { message: string, code?: string, action?: string }, at: number }>}
 */
const finished = new Map();
const FINISHED_TTL_MS = 10 * 60 * 1000;

/**
 * 记下一次运行的结果，顺手清掉超期的旧结果。
 * @param {string} task
 * @param {{ state: 'done' | 'failed', result?: Record<string, unknown>, error?: { message: string, code?: string, action?: string } }} one
 */
function finish(task, one) {
  finished.set(task, { ...one, at: Date.now() });
  for (const [id, held] of finished) if (Date.now() - held.at > FINISHED_TTL_MS) finished.delete(id);
}

/**
 * 失败统一成界面能说的话：一行中文 + 下一步。
 * @param {unknown} e
 */
function failure(e) {
  const http = e instanceof HttpError ? e : answer(e);
  const ex = errorExtra(http);
  const action = /** @type {any} */ (http.extra)?.action;
  return { message: http.message, ...(ex.code ? { code: ex.code } : {}), ...(typeof action === 'string' && action ? { action } : {}) };
}

/**
 * 一次运行的外层时钟：到点就 abort；「继续等待」每次再给 600s，最多两次（§3.2-D 的有界续等）。运行中可查剩余时间，
 * 所以前端能在到点前问人，而不是到点后静默切断。
 * @param {string} task
 * @param {AbortController} controller
 * @param {number} limit 秒
 * @param {() => void} onTimeout
 * @returns {{ task: string, controller: AbortController, limitSec: number, deadlineAt: number, extended: number, arm: (seconds: number) => void, extend: () => boolean, stop: () => void }}
 */
function armClock(task, controller, limit, onTimeout) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  const clock = {
    task, controller, limitSec: limit, deadlineAt: 0, extended: 0,
    /** @param {number} seconds */
    arm(seconds) {
      clock.limitSec = seconds;
      clock.deadlineAt = Date.now() + seconds * 1000;
      if (timer) clearTimeout(timer);
      timer = setTimeout(onTimeout, seconds * 1000);
    },
    extend() {
      if (clock.extended >= EXTEND_MAX) return false;
      clock.extended += 1;
      clock.arm(EXTEND_SECONDS);
      return true;
    },
    stop() { if (timer) clearTimeout(timer); },
  };
  clock.arm(limit);
  return clock;
}

/**
 * 这次运行的 id：前端可以先给一个（要在运行中查/续等就得先知道它），没给或不像 id 就自己起一个。
 * @param {unknown} given
 */
function taskOf(given) {
  return typeof given === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(given) ? given : taskName();
}

/**
 * 这一次跑成了：记下这个模型已经在本机加载过，下一次按热载时限算（src/local-limits.mjs）；引擎报的后端一并记下，
 * 设置页据此显示实际用的 cuda / vulkan / cpu。
 * @param {string} key @param {string | null} [backend]
 */
function markLoaded(key, backend = null) {
  const now = Date.now();
  writePrefs({
    loadedModels: { ...readPrefs().loadedModels, [key]: now },
    ...(backend ? { lastBackend: { backend, model: key, at: now } } : {}),
  });
}

/** 这些家族的音乐引擎没有默认风格（yue2）：style 为空时引擎会直接拒绝，开跑前就在这里说清。 */
const STYLE_FAMILIES = new Set(['yue2']);

/** 冷载排队的队尾：一个接一个，放行后即接上。 */
let loadingSlot = Promise.resolve();
/**
 * 同一时刻只让一个「冷载」的引擎读权重（§3.2-C：显存只够一份）。已经加载过的运行不排队，各跑各的；加载失败也会
 * 在 finally 里放行，不会把后面的运行永远堵住。
 * @template T
 * @param {boolean} cold
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
async function withLoadSlot(cold, run) {
  if (!cold) return run();
  const before = loadingSlot;
  /** @type {() => void} */
  let done = () => {};
  loadingSlot = new Promise((release) => { done = release; });
  await before;
  try { return await run(); } finally { done(); }
}

/**
 * The family of the model this run names: a `scan:` weight by its path, a published model by its id (the same family
 * names); 'unknown' when no model was named.
 * @param {string} model
 */
function modelFamily(model) {
  if (!model) return 'unknown';
  return familyOf(modelPathOf(model)?.abs ?? model);
}

/**
 * The status a failure is answered with: what could be done about it, not what went wrong inside.
 * @param {string} code
 */
const STATUS = /** @type {Record<string, number>} */ ({
  'model-missing': 424, 'model-incomplete': 424, 'weights-missing': 424, 'engine-missing': 424, 'runtime-missing': 424,
  'engine-crashed': 424, 'out-of-memory': 424, 'engine-failed': 500,
  'voice-missing': 400, 'sample-bad': 400, 'bad-request': 400,
  'timeout': 504, 'cancelled': 408,
  /* Breeze TTS 2（VoiceLab 侧车）：启动不了（目录/Python/端口）都是 424，去设置里检查目录与显卡驱动 */
  'breeze-missing': 424, 'python-missing': 424, 'port-busy': 424,
});

/**
 * A failure as the API answers it: one line in Chinese, and what to do next. The engine's own words stay in the log.
 * @param {unknown} e
 */
export function answer(e) {
  if (e instanceof HttpError) return e;
  const err = explain(e);
  return new HttpError(STATUS[err.code] ?? 500, err.message, { code: err.code, action: err.action, ...(err.detail ? { detail: err.detail } : {}) });
}

/**
 * HttpError.extra 里的分类信息（code/detail），安全地取出供日志使用，不进屏幕、也不用 as any 掩盖类型。
 * @param {unknown} e
 */
const errorExtra = (e) => {
  const x = e instanceof HttpError && e.extra && typeof e.extra === 'object' ? /** @type {Record<string, unknown>} */ (e.extra) : {};
  return {
    code: typeof x.code === 'string' ? x.code : undefined,
    detail: typeof x.detail === 'string' ? x.detail : undefined,
  };
};

/**
 * Why a run that did not happen is said as it is, in words that say what to do about it: the weights or the engine are
 * not on this computer, the model does not run on this build, or what was asked for is wrong.
 * @param {unknown} e
 */
function humanError(e) {
  if (e instanceof HttpError) return e;
  if (e instanceof GetError) return new HttpError(400, e.message);
  return answer(e);
}

/** The engine run in a process of its own (src/local-run.mjs), stopped with `signal`. */
const RUN = fileURLToPath(new URL('../../src/local-run.mjs', import.meta.url));

/**
 * A model run (local-run.mjs), stopped with `signal`; what it printed, or a sentence saying why it failed.
 * @param {string[]} args @param {AbortSignal} signal
 */
function runLocal(args, signal) {
  return new Promise((done, fail) => {
    /* 打包后 process.execPath 是 HHAIStudio.exe 本身：不给 ELECTRON_RUN_AS_NODE 时子进程按 GUI 启动，
       撞上单实例锁（apps/desktop/src/main.mjs）立刻退出，三路生成全灭。dev 与 CLI 下 execPath 是真 node，此变量无副作用 */
    execFile(process.execPath, [RUN, ...args], { signal, maxBuffer: 64 << 20, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (e, stdout, stderr) => {
      const line = String(stdout).trim().split('\n').at(-1) ?? '';
      let out = null;
      try { out = JSON.parse(line); } catch { /* it died before it said */ }
      if (out && !out.error) done(out);
      else if (out?.error) {
        /* local-run 回传的结构化 code/detail 原样带上；真实引擎错误不再被 explain 的文本正则一律贴成 cancelled */
        fail(new LocalError(out.code ?? 'engine-failed', out.error, typeof out.action === 'string' ? out.action : '', { detail: out.detail ?? '' }));
      } else {
        const said = String(stderr ?? '').trim().split('\n').filter(Boolean).slice(-2).join(' ');
        fail(signal.aborted
          ? new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）')
          : new LocalError('engine-failed', said || `引擎没有给出结果：${e?.message ?? '无响应'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: said }));
      }
    });
  });
}

/**
 * A sound effect or music made here, by Local services: the same run `get sfx` makes (get.mjs `runGet`), landed in the
 * project by it, and then kept in the person's Saved library.
 *
 * The contract (§4.3): { folder, verb: 'sfx' | 'music' | 'tts' | 'clon', mode?, prompt?, text?, referenceAudio?,
 * seconds?, out?, model?, seed?, lyrics?, style?, steps?, instrumental?, emotion?, voiceId?, repaint? }
 *
 * **The mode says what is needed, and the check follows the mode, not the verb** (§4.4): 生成要文字，复刻/续写/转风格要
 * 参考音频（不要参考文本 —— 零样本克隆不需要）。缺哪一样，说哪一样。
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res
 */
async function generateRoute(req, res) {
  const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
  const verb = body?.verb;
  if (verb !== 'sfx' && verb !== 'music' && verb !== 'tts' && verb !== 'clon') throw new HttpError(400, "verb: 'sfx', 'music', 'tts' or 'clon'");
  const root = resolve(String(body?.folder ?? ''));
  if (!(await stat(join(root, FILM_FILE)).catch(() => null))?.isFile()) throw new HttpError(400, `${root} is not a project: it needs ${FILM_FILE}.`);
  if (verb === 'tts' || verb === 'clon') return voiceRoute(req, res, body ?? {}, root, verb);
  const task = taskOf(body?.taskId);
  const mode = modeOf(body, verb);
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const style = typeof body?.style === 'string' ? body.style.trim() : '';
  /* 复刻/续写/转风格在界面上已没有「要做什么」文字框：它们要的是参考音频，不是文字，prompt 只在生成时必填 */
  if (!prompt && mode === 'generate') throw new HttpError(400, 'prompt: what to make.');
  const out = typeof body?.out === 'string' && body.out.trim() ? body.out.trim() : `${verb}-${stamp()}`;
  const path = landing(verb === 'sfx' ? 'audio/sfx' : 'audio/music', out, 'wav');
  const seconds = body?.seconds === undefined || body?.seconds === null || body.seconds === '' ? null : Number(body.seconds);
  if (seconds !== null && !Number.isFinite(seconds)) throw new HttpError(400, 'seconds: a number');
  /* what get.mjs has a flag for: what it does not know of would be refused before a provider runs */
  const takes = (/** @type {string} */ flag) => flag in VERBS[verb].options;
  /* 时长上限：只有声明了这个 flag 的 verb（现在只有 music）才透传；非音乐 verb 传了也当没看见 */
  const maxSeconds = verb === 'music' ? askedMaxDuration(body) : null;
  /* ACE Music 计划级参数与续写/复刻的源歌（§3.2）：校验在 askedAceMusic 里做完；只有 music 才读 */
  const ace = verb === 'music' ? askedAceMusic(body) : null;
  /* instrumental (music only): lyrics stay out of asked — yue2 needs an empty lyrics option for instrumental
     (see src/local-audio.mjs) */
  const instrumental = verb === 'music' && body?.instrumental === true && takes('instrumental');
  /* 数字一律 String() 后再进 checkArgs（它只收字符串）；空白串/NaN/非有限数不透传。上限 64 与 VERBS 声明一致 */
  const stepsNum = Number(body?.steps);
  const seedNum = Number(body?.seed);
  /** @type {Record<string, unknown>} */
  const asked = {
    /* 引擎与 checkArgs 都要一个非空 prompt：非生成模式没有文字，用风格或模式名兜底（不猜用户意图） */
    prompt: prompt || style || mode,
    out,
    ...(seconds === null ? {} : { sec: String(seconds) }),        // 现状：数字→字符串的先例就在上一行
    ...(maxSeconds !== null && takes('max-duration') ? { 'max-duration': String(maxSeconds) } : {}),
    ...(Number.isFinite(seedNum) && takes('seed') ? { seed: String(Math.trunc(seedNum)) } : {}),
    ...(!instrumental && body?.lyrics && takes('lyrics') ? { lyrics: body.lyrics } : {}),
    ...(body?.style && takes('style') ? { style: body.style } : {}),
    ...(Number.isFinite(stepsNum) && stepsNum >= 1 && takes('steps')
      ? { steps: String(Math.min(64, Math.round(stepsNum))) } : {}),
    ...(instrumental ? { instrumental: true } : {}),
    ...(mode !== 'generate' ? { mode } : {}),
    /* 这一跑的名字：进度条与「机器现在忙不忙」都靠它认（providers/local.mjs 用 args.taskId 登记） */
    ...(takes('taskId') ? { taskId: task } : {}),
    /* ACE Music 的计划级参数与源歌：校验过的值透传给 checkArgs（数字 → 字符串，先例同上）；
       声明了 flag 的 verb 才带 —— checkArgs 会把未声明的 flag 拒掉，这里守一遍免得白跑 */
    ...(ace && ace.bpm !== null && takes('bpm') ? { bpm: String(ace.bpm) } : {}),
    ...(ace?.keyscale && takes('keyscale') ? { keyscale: ace.keyscale } : {}),
    ...(ace && ace.timesignature !== null && takes('timesignature') ? { timesignature: String(ace.timesignature) } : {}),
    ...(ace?.leaveScore && takes('leave-score') ? { 'leave-score': 'true' } : {}),
    ...(ace?.sourceSong && takes('source-song') ? { 'source-song': ace.sourceSong } : {}),
    ...(ace && ace.keepSeconds !== null && takes('keep-seconds') ? { 'keep-seconds': String(ace.keepSeconds) } : {}),
  };
  /* 文件夹模型（scan: 前缀，v04 §4.4.3）：开跑前先验权重还在、家族在白名单 —— 不在了就在这里说清（424），
     而不是让引擎开跑之后才失败；family/weights 由 providers/local.mjs 注入 extra 透传给 local-run。 */
  const model = typeof body?.model === 'string' ? body.model.trim() : '';
  if (model.startsWith('scan:')) {
    /* the folder-relative id is resolved inside its root and checked before an engine starts (§3.3-5): a file that is
       gone, climbs out of its root, or is shorter than the index says is said here, not later inside CUDA */
    const path = modelPathOf(model);
    const problem = modelProblem(model);
    if (problem || !path) {
      throw answer(new LocalError(problem?.code ?? 'bad-request', problem?.message ?? '模型 id 无效，请重新选择本地模型。', problem?.action ?? '在模型下拉里另选一个。'));
    }
    if (!familyKind(familyOf(path.abs))) throw new HttpError(400, '这个 .gguf 不是可用的本地模型（家族不支持）。', { code: 'bad-request', action: '在模型下拉里另选一个。' });
  }
  /* yue2 没有默认风格：style 为空时引擎一开跑就被拒，用户只看到一个没有下一步的 engine-failed。
     在开跑前拦成 bad-request，说清缺什么、怎么写。 */
  if (verb === 'music' && STYLE_FAMILIES.has(modelFamily(model)) && !style) {
    throw new HttpError(400, '这个音乐模型要用一句风格来生成，现在风格是空的。', {
      code: 'bad-request',
      action: '在「风格」里写一句，比如「温暖钢琴」。',
    });
  }
  const controller = new AbortController();
  const started = Date.now();
  /* 两层时限的外层（§3.2-D）：没在本机加载过按冷载算（sfx/music 900s），加载过按热载算（300s）；
     内层 get.mjs 的上限由 timeoutSec 传下去，永远比外层晚 60s，所以先到的一定是这一层。 */
  const key = loadedKey(verb, model);
  const cold = !isLoaded(readPrefs().loadedModels, key);
  const limit = limitFor(verb, cold);
  let timedOut = false;
  const clock = armClock(task, controller, limit, () => { timedOut = true; controller.abort(); });
  running.set(task, clock);
  /* 请求到此为止：任务在后台跑（切界面/关抽屉/换项目都不带走它），结果按 taskId 从 runs/<id> 取走 */
  json(res, 202, { ok: true, taskId: task, state: 'running', limitSec: clock.limitSec, deadlineAt: clock.deadlineAt });
  void (async () => {
    let text = '';
    /** @type {string[]} */
    const warnings = [];
    /** @type {string | null} */
    let route = null;
    const work = makeWorkDir(verb, { root: workRoot() });
    try {
      /* 复刻/续写/转风格：参考音频要在项目里、读得出、是音频、不太长 —— 不合格要说清是哪一样不合格 */
      if (mode !== 'generate') {
        const reference = await referenceAudio(body, root, work);
        asked.source = reference.path;
        warnings.push(`参考音频用了前 ${reference.seconds.toFixed(1)} 秒。`);
      }
      text = await withLoadSlot(cold, () => runGet(root, verb, asked, { via: 'local', ...(typeof body?.model === 'string' && body.model ? { model: body.model } : {}), yes: true, signal: controller.signal, timeoutSec: limit }));
      route = String(asked.mode ?? 'generate');
      markLoaded(key);
      /* kept in the person's own library too; not kept, the film still has it */
      let saved = null;
      try { saved = await saveFile(root, path, { into: 'saved/generated' }); } catch { /* Saved is not the film: it stays in the project */ }
      logRun({ task, verb, ok: true, ms: Date.now() - started, path, params: { prompt: prompt.slice(0, 80), seconds, mode } });
      /* ACE Music 的歌编号在 provider 自己说的话（text）尾部的 receipt JSON 里（providers/local.mjs 印的最后一行）。
         读不出来 —— receipt 缺失或 JSON 坏了 —— 就不带编号，但歌已经落地，绝不让一次成功的生成变成失败（X8）。
         songHasScore 从侧车的歌记录里读，读不到同样不带。 */
      const receipt = tailReceiptOf(text);
      const aceSongId = typeof receipt?.aceSongId === 'string' ? receipt.aceSongId : '';
      /** @type {Record<string, unknown>} */
      const result = { ok: true, taskId: task, path, ...(saved ? { saved } : {}), text, durationMs: Date.now() - started, route, ...(warnings.length ? { warnings } : {}) };
      if (aceSongId) {
        result.aceSongId = aceSongId;
        const hasScore = songHasScoreOf(aceSongId);
        if (hasScore !== null) result.songHasScore = hasScore;
      }
      finish(task, { state: 'done', result });
    } catch (e) {
      if (timedOut) {
        const err = new LocalError('timeout', `这次超过 ${Math.round(limit / 60)} 分钟还没跑完，已经停下。`, '第一次加载模型最慢：还愿意等的话，运行中点「继续等待」（每次 +10 分钟，最多两次）。');
        logRun({ task, verb, ok: false, ms: Date.now() - started, code: err.code, params: { prompt: prompt.slice(0, 80), seconds, mode }, error: err.message });
        finish(task, { state: 'failed', error: failure(err) });
        return;
      }
      if (controller.signal.aborted) {
        const err = new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
        logRun({ task, verb, ok: false, ms: Date.now() - started, code: err.code, params: { prompt: prompt.slice(0, 80), seconds, mode }, error: err.message });
        finish(task, { state: 'failed', error: failure(err) });
        return;
      }
      const http = humanError(e);
      const ex = errorExtra(http);
      logRun({ task, verb, ok: false, ms: Date.now() - started, params: { prompt: prompt.slice(0, 80), seconds, mode }, ...(ex.code ? { code: ex.code } : {}), ...(ex.detail ? { detail: ex.detail } : {}), error: http.message });
      finish(task, { state: 'failed', error: failure(http) });
    } finally {
      clock.stop();
      running.delete(task);
      cleanWorkDir(work, { root: workRoot() });
    }
  })();
}

/**
 * The mode of this run: what the person asked for, or the one the verb means on its own.
 * @param {Record<string, unknown>} body @param {string} verb
 * @returns {'generate' | 'clone' | 'continue' | 'style'}
 */
function modeOf(body, verb) {
  const given = typeof body.mode === 'string' ? body.mode.trim() : '';
  if (given === 'clone' || given === 'continue' || given === 'style' || given === 'generate') return given;
  if (given) throw new HttpError(400, "mode: 'generate', 'clone', 'continue' or 'style'");
  return verb === 'clon' ? 'clone' : 'generate';
}

/**
 * The reference audio of this run, checked and made into the one file every engine reads. It has to be in the project,
 * it has to be readable, it has to be audio, and it has to be long enough — each with its own reason.
 * @param {Record<string, unknown>} body @param {string} root @param {string} work
 * @returns {Promise<{ path: string, seconds: number }>}
 */
async function referenceAudio(body, root, work) {
  const given = typeof body.referenceAudio === 'string' ? body.referenceAudio.trim() : '';
  if (!given) {
    throw new HttpError(400, 'referenceAudio: 复刻、续写、转风格都要一段参考音频。');
  }
  const at = projectFile(root, given);
  const made = await prepareSample(at, { out: join(work, 'reference.wav') });
  return { path: made.path, seconds: made.duration };
}

/**
 * The sample a voice is made from, or spoken with: one of the person's own voices (the voice library), or a recording
 * in the project.
 * @param {Record<string, unknown>} body @param {string} root
 * @returns {string}
 */
function sampleOf(body, root) {
  const voice = typeof body.voice === 'string' ? body.voice.trim() : '';
  if (voice) {
    const own = voiceSamplePath(voice);
    if (!own) throw new LocalError('voice-missing', '音色库里没有这个音色。', '先在音色库里复刻一个，或换一个音色。');
    return own;
  }
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  if (!reference) throw new LocalError('voice-missing', '这次没有指定用哪个音色。', '在音色库里选一个音色（voice），或给一段参考录音（reference）。');
  return projectFile(root, reference);
}

/**
 * A file of the project, by the path it is given: refused when it is not in the project.
 * @param {string} root @param {string} rel
 */
function projectFile(root, rel) {
  try { return inside(root, rel); }
  catch { throw new LocalError('bad-request', '这个文件不在这个项目里。', '给一个项目里的录音文件。'); }
}

/**
 * What a voice run made: the file that landed, what made it, and what else it has (the words spoken, the voice kept).
 * @typedef {{ path: string, bytes: number, engine: string, model: string, text?: string, seconds?: number | null, voice?: Record<string, unknown>, backend?: string }} Made
 */

/**
 * Speech or a voice, made here: the engines that speak and clone voices on this computer (src/local-engines.mjs),
 * in a process of their own, landed in the project and kept in the person's Saved library.
 * body: { folder, verb: 'tts' | 'clon', text?, voice?, reference?, out?, model?, language?, emotion?, speed?, seed?, name? }
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res
 * @param {Record<string, unknown>} body @param {string} root @param {'tts' | 'clon'} verb
 */
async function voiceRoute(req, res, body, root, verb) {
  const task = taskOf(body?.taskId);
  const controller = new AbortController();
  const started = Date.now();
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  /* 参数错误在请求里就说清（400），别等后台跑起来才让界面看到 */
  if (verb === 'tts') {
    const text = typeof body.text === 'string' ? body.text.trim() : (typeof body.prompt === 'string' ? body.prompt.trim() : '');
    if (!text) throw answer(new LocalError('bad-request', '这次没有要读的文字。', '写下要读的那句话，再试一次。'));
  }
  if (model === BREEZE_ID) {
    const preset = String(body.presetId ?? body.preset ?? '').trim();
    const voice = String(body.voice ?? '').trim();
    const reference = String(body.reference ?? '').trim();
    const sample = String(body.voiceSample ?? '').trim();
    if (!preset && voice && !voiceSamplePath(voice)) throw answer(new LocalError('voice-missing', '音色库里没有这个音色。', '先在音色库里复刻一个，或换一个音色。'));
    if (!preset && !voice && sample) { try { projectFile(root, sample); } catch (e) { throw answer(e); } }
    if (!preset && !voice && reference) { try { projectFile(root, reference); } catch (e) { throw answer(e); } }
  } else {
    /* 本机引擎：音色或参考录音缺一不可（复刻与朗读都一样），文件还得在项目里、读得到 */
    try {
      const sample = sampleOf(body, root);
      const there = await stat(sample).catch(() => null);
      if (!there?.isFile()) throw new LocalError('voice-missing', '这段录音不在项目里，或读不到。', '换一个项目里的录音文件，或先在音色库里复刻一个。');
    } catch (e) { throw answer(e); }
  }
  /* 冷/热两层时限（§3.2-D）：没在本机加载过按冷载 600s，加载过按热载 300s；Breeze 保留它自己的 900s 下限 */
  const key = loadedKey(verb, model);
  const cold = !isLoaded(readPrefs().loadedModels, key);
  const limit = limitForModel(verb, cold, model === BREEZE_ID);
  let timedOut = false;
  const clock = armClock(task, controller, limit, () => { timedOut = true; controller.abort(); });
  running.set(task, clock);
  /* 请求到此为止：任务在后台跑，界面切走不会把它带走；结果按 taskId 从 runs/<id> 取走 */
  json(res, 202, { ok: true, taskId: task, state: 'running', limitSec: clock.limitSec, deadlineAt: clock.deadlineAt });
  void (async () => {
    /** @type {string} */
    let tmp = '';
    /** @type {Record<string, unknown>} */
    const params = {};
    try {
      tmp = await mkdtemp(join(tmpdir(), 'openfilm-voice-'));
      /* the weight file travels as the model's own id (`{ root, relPath }`), resolved here so the interface never has to
         know a machine path; a legacy `body.weights` (an absolute path older builds sent) is still taken. */
      const given = typeof body.weights === 'string' && body.weights.trim() ? body.weights.trim() : '';
      const chosen = modelPathOf(model);
      const scanPath = chosen?.abs ?? (given && isAbsolute(given) ? resolve(given) : null);
      if (model.startsWith('scan:') && !scanPath) {
        const problem = modelProblem(model);
        throw answer(new LocalError(problem?.code ?? 'bad-request', problem?.message ?? '模型 id 无效，请重新选择本地模型。', problem?.action ?? '在模型下拉里另选一个。'));
      }
      if (model.startsWith('scan:')) {
        const problem = modelProblem(model);
        if (problem) throw answer(new LocalError(problem.code, problem.message, problem.action));
      }
      if (scanPath) {
        if (!(await stat(scanPath).catch(() => null))?.isFile()) {
          throw answer(new LocalError('model-missing', `模型文件已不在：${scanName(scanPath)}，请重新选择。`, '在模型下拉里另选一个，或把权重文件放回原处。'));
        }
        if (!familyKind(familyOf(scanPath))) throw new HttpError(400, '这个 .gguf 不是可用的配音模型。', { code: 'bad-request', action: '在模型下拉里另选一个。' });
      }
      const made = await withLoadSlot(cold, async () => {
        if (verb === 'tts') {
          if (model === BREEZE_ID) return breezeRun(body, root, tmp, controller.signal, params, limit * 1000, task);
          /* IndexTTS 2 是本机服务：第一次朗读前自动启动并加载模型，选到它就能用 */
          if (model === INDEXXTS_ID) await ensureIndextts({ signal: controller.signal, timeoutMs: limit * 1000 });
          return speakRun(body, root, model, tmp, controller.signal, params, scanPath, task);
        }
        /* 复刻只要服务在答（音色就是那段样本本身），不必等模型加载 */
        if (model === INDEXXTS_ID) await ensureIndextts({ signal: controller.signal, timeoutMs: limit * 1000, load: false });
        return cloneRun(body, root, model, tmp, controller.signal, params, scanPath);
      });
      markLoaded(key, typeof made.backend === 'string' ? made.backend : null);
      /* kept in the person's own library too; not kept, the film still has it */
      let saved = null;
      try { saved = await saveFile(root, made.path, { into: 'saved/generated' }); } catch { /* Saved is not the film: it stays in the project */ }
      logRun({ task, verb, ok: true, ms: Date.now() - started, engine: made.engine, model: made.model, path: made.path, bytes: made.bytes, params });
      finish(task, {
        state: 'done',
        result: {
          ok: true, taskId: task, engine: made.engine, model: made.model, path: made.path, ...(saved ? { saved } : {}),
          ...(made.text ? { text: made.text } : {}), ...(made.seconds === null || made.seconds === undefined ? {} : { seconds: made.seconds }),
          ...(made.voice ? { voice: made.voice } : {}), params,
          ...(typeof made.backend === 'string' ? { backend: made.backend } : {}),
        },
      });
    } catch (e) {
      if (timedOut) {
        const err = new LocalError('timeout', `这次超过 ${Math.round(limit / 60)} 分钟还没做完，已经停下。`, '第一次加载模型最慢（大模型 6–15 分钟）：还愿意等的话，运行中点「继续等待」（每次 +10 分钟，最多两次）。');
        logRun({ task, verb, ok: false, ms: Date.now() - started, code: err.code, ...(err.detail ? { detail: err.detail } : {}), error: err.message, params });
        finish(task, { state: 'failed', error: failure(err) });
        return;
      }
      if (controller.signal.aborted) {
        const err = new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
        logRun({ task, verb, ok: false, ms: Date.now() - started, code: err.code, ...(err.detail ? { detail: err.detail } : {}), params });
        finish(task, { state: 'failed', error: failure(err) });
        return;
      }
      const http = answer(e);
      const ex = errorExtra(http);
      logRun({ task, verb, ok: false, ms: Date.now() - started, ...(ex.code ? { code: ex.code } : {}), ...(ex.detail ? { detail: ex.detail } : {}), error: http.message, params });
      finish(task, { state: 'failed', error: failure(http) });
    } finally {
      clock.stop();
      running.delete(task);
      /* 进度条收尾：保留 60 s 给界面读到 100%，然后自己消失 */
      endTask(task);
      if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  })();
}

/**
 * 配音的进度：Breeze 侧车自己报比例（`/api/progress`）与文案，我们照着写；本机 audio.cpp 引擎没有分步，
 * 只写阶段（准备 → 合成 → 写入）。没有比例时 `pct` 留在 0，界面画流动条，绝不按秒编数字。
 * @param {string} task
 * @returns {() => void} 停表
 */
function followVoiceProgress(task) {
  if (!task) return () => {};
  let stopped = false;
  const tick = () => {
    void breezeStatus().then((one) => {
      if (stopped) return;
      const said = typeof one.message === 'string' && one.message.trim() ? one.message.trim() : '';
      const ratio = typeof one.progress === 'number' && Number.isFinite(one.progress) ? one.progress : null;
      if (one.loading) reportTask(task, 'load', ratio === null ? 0 : ratio * 100, said || '正在加载语音模型（首次较慢）');
      else if (ratio !== null) reportTask(task, 'run', ratio * 100, said || '正在合成语音');
      else if (said) reportTask(task, 'run', 0, said);
    }).catch(() => { /* 下一轮再问 */ });
  };
  tick();
  const timer = setInterval(tick, 1500);
  timer.unref?.();
  return () => { stopped = true; clearInterval(timer); };
}

/**
 * Speech made here: the words, read aloud in the voice that was asked for.
 * @param {Record<string, unknown>} body @param {string} root @param {string} model @param {string} tmp @param {AbortSignal} signal @param {Record<string, unknown>} params @param {string | null} [scanPath] 选中的文件夹权重绝对路径
 * @param {string} [task] 这次运行的任务号（进度条按它读）
 * @returns {Promise<Made>}
 */
async function speakRun(body, root, model, tmp, signal, params, scanPath, task = '') {
  const text = typeof body.text === 'string' ? body.text.trim() : (typeof body.prompt === 'string' ? body.prompt.trim() : '');
  if (!text) throw new LocalError('bad-request', '这次没有要读的文字。', '写下要读的那句话，再试一次。');
  const sample = sampleOf(body, root);
  const out = join(tmp, 'speech.wav');
  const language = typeof body.language === 'string' ? body.language.trim() : '';
  const emotion = typeof body.emotion === 'string' ? body.emotion.trim() : '';
  const speed = Number(body.speed);
  const seed = Number(body.seed);
  Object.assign(params, {
    text: text.slice(0, 80), chars: text.length,
    voice: typeof body.voice === 'string' ? body.voice : (typeof body.reference === 'string' ? body.reference : ''),
    ...(language ? { language } : {}), ...(emotion ? { emotion } : {}),
  });
  const options = {
    voice: sample,
    ...(scanPath ? { weights: scanPath, family: familyOf(scanPath) } : {}),
    ...(language ? { language } : {}), ...(emotion ? { emotion } : {}),
    ...(Number.isFinite(speed) && speed > 0 ? { speed } : {}),
    ...(Number.isFinite(seed) ? { seed } : {}),
  };
  /* 进度条（配音面板/画布节点共用 transcribe-progress）：audio.cpp 没有分步，只写阶段 */
  if (task) { beginTask(task, 'prepare'); reportTask(task, 'prepare', 0, `正在准备语音引擎（${model}）`); }
  const made = /** @type {{ path: string, bytes: number, engine: string, model: string, seconds: number | null, backend?: string }} */ (await runLocal(['tts', model, text, out, JSON.stringify(options)], signal));
  if (task) reportTask(task, 'write', 100, '正在写入文件');  const bytes = await readFile(out);
  const wanted = landing('audio/vo', typeof body.out === 'string' && body.out.trim() ? body.out.trim() : `vo-${stamp()}`, 'wav');
  await mkdir(dirname(join(root, wanted)), { recursive: true });
  /* the name is taken exclusively: a file that is already there is never written over (V3.6 勘误) */
  const written = await writeExclusive(join(root, wanted), bytes);
  const path = projectPath(root, written);
  return { path, bytes: bytes.length, engine: made.engine, model: made.model, text, seconds: made.seconds ?? wavSeconds(bytes), ...(made.backend ? { backend: made.backend } : {}) };
}

/**
 * Speech from Breeze TTS 2（VoiceLab 侧车，breeze.mjs）：先把服务与模型备好，再用内置音色设计、VoiceLab 预设、
 * 或一段克隆样本把文字读出来。侧车加载可能几分钟，进度由 `/api/breeze/status` 轮询得到（不阻塞这里之外的人）。
 * @param {Record<string, unknown>} body @param {string} root @param {string} tmp @param {AbortSignal} signal @param {Record<string, unknown>} params
 * @param {number} [budgetMs] 外层总时限（毫秒）：侧车启动与这次朗读都不超过它
 * @param {string} [task] 这次运行的任务号（进度条按它读）
 * @returns {Promise<Made>}
 */
async function breezeRun(body, root, tmp, signal, params, budgetMs, task = '') {
  const text = typeof body.text === 'string' ? body.text.trim() : (typeof body.prompt === 'string' ? body.prompt.trim() : '');
  if (!text) throw new LocalError('bad-request', '这次没有要读的文字。', '写下要读的那句话，再试一次。');
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : (typeof body.direction === 'string' ? body.direction.trim() : '');
  const presetRaw = typeof body.presetId === 'string' ? body.presetId.trim() : (typeof body.preset === 'string' ? body.preset.trim() : '');
  const presetId = presetRaw.replace(/^preset:/, '');
  const voice = typeof body.voice === 'string' ? body.voice.trim() : '';
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const samplePath = typeof body.voiceSample === 'string' ? body.voiceSample.trim() : '';
  const given = typeof body.sample === 'string' ? body.sample.trim() : '';
  /* 预设优先；否则音色库 / 项目里的录音 / 一段音频数据，作为克隆的参考（mode 由 breeze.mjs 按字段推导） */
  let refAudio = '';
  if (!presetId) {
    if (voice) {
      refAudio = voiceSamplePath(voice) ?? '';
      if (!refAudio) throw new LocalError('voice-missing', '音色库里没有这个音色。', '先在音色库里复刻一个，或换一个音色。');
    } else if (samplePath) {
      refAudio = projectFile(root, samplePath);
    } else if (reference) {
      refAudio = projectFile(root, reference);
    } else if (given) {
      const bytes = Buffer.from(given.replace(/^data:[^,]+,/, ''), 'base64');
      if (!bytes.length) throw new LocalError('sample-bad', '这段样本读不出来。', '换一段 5 到 60 秒、干净的人声样本。');
      refAudio = join(tmp, 'reference.wav');
      await writeFile(refAudio, bytes);
    }
  }
  const refText = typeof body.refText === 'string' ? body.refText.trim() : (typeof body.referenceText === 'string' ? body.referenceText.trim() : '');
  const seed = Number(body.seed);
  const cfg = Number(body.cfgScale);
  /* 默认 1（VoiceLab 自己的默认值）：引导越强，音高越容易失控 —— 4.0 实测会出「电话音」 */
  const cfgScale = Number.isFinite(cfg) ? Math.min(8, Math.max(1, cfg)) : 1;
  Object.assign(params, {
    text: text.slice(0, 80), chars: text.length,
    voice: presetId ? `preset:${presetId}` : (voice || samplePath || reference || (given ? 'sample' : '')),
    engine: 'breeze',
    ...(instruction ? { instruction: instruction.slice(0, 80) } : {}),
    cfgScale,
  });
  const { port } = await ensureBreeze({ signal, timeoutMs: budgetMs ?? 600_000 });
  /* Breeze 是侧车：加载模型与合成都由它自己报比例，这里照着写进进度条，界面就不必按秒猜 */
  const stopBeat = followVoiceProgress(task);
  const raw = join(tmp, 'breeze.wav');
  let saidResult;
  try {
    saidResult = await breezeSpeech({
      port, text, instruction, presetId, refAudio, refText, cfgScale,
      seed: Number.isFinite(seed) ? seed : undefined, signal, out: raw,
      ...(budgetMs ? { timeoutMs: budgetMs } : {}),
    });
  } finally {
    stopBeat();
  }
  if (task) reportTask(task, 'write', 100, '正在写入文件');
  /* 与其它本机 TTS 的产物统一：单声道 24 kHz（VoiceLab 自己就是 24 kHz，这里仍过一遍 ffmpeg 以防权重换了采样率） */
  const speech = join(tmp, 'speech.wav');
  await ffmpeg(['-i', raw, '-vn', '-ac', '1', '-ar', '24000', speech], { what: 'writing the speech', timeoutMs: 120_000 }).done;
  const bytes = await readFile(speech);
  const wanted = landing('audio/vo', typeof body.out === 'string' && body.out.trim() ? body.out.trim() : `vo-${stamp()}`, 'wav');
  await mkdir(dirname(join(root, wanted)), { recursive: true });
  /* the name is taken exclusively: a file that is already there is never written over (V3.6 勘误) */
  const written = await writeExclusive(join(root, wanted), bytes);
  const path = projectPath(root, written);
  return { path, bytes: bytes.length, engine: 'breeze', model: BREEZE_ID, text, seconds: saidResult.duration ?? wavSeconds(bytes) };
}

/**
 * A voice made here: a sample of one, kept in the person's voice library.
 * @param {Record<string, unknown>} body @param {string} root @param {string} model @param {string} tmp @param {AbortSignal} signal @param {Record<string, unknown>} params @param {string | null} [scanPath] 选中的文件夹权重绝对路径
 * @returns {Promise<Made>}
 */
async function cloneRun(body, root, model, tmp, signal, params, scanPath) {
  const source = typeof body.reference === 'string' && body.reference.trim() ? body.reference.trim() : '';
  const given = typeof body.sample === 'string' ? body.sample.trim() : '';
  if (!source && !given) throw new LocalError('bad-request', '这次没有要给复刻的样本。', '给一段录音（reference），或一段音频数据（sample）。');
  const sample = join(tmp, 'sample.wav');
  if (source) {
    const at = projectFile(root, source);
    await ffmpeg(['-i', at, '-vn', '-ac', '1', '-ar', '16000', sample], { what: 'reading the sample', timeoutMs: 60_000 }).done;
  } else {
    const bytes = Buffer.from(given.replace(/^data:[^,]+,/, ''), 'base64');
    if (!bytes.length) throw new LocalError('sample-bad', '这段样本读不出来。', `换一段 ${SAMPLE_RULES.minSeconds} 到 ${SAMPLE_RULES.maxSeconds} 秒、干净的人声样本。`);
    await writeFile(sample, bytes);
    await ffmpeg(['-i', sample, '-vn', '-ac', '1', '-ar', '16000', sample], { what: 'reading the sample', timeoutMs: 60_000 }).done;
  }
  const wav = await readFile(sample);
  const seconds = wavSeconds(wav) ?? 0;
  checkSample(seconds);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  /* 引擎的 clon 要一句话才能 prepare（MOSS）：可给 body.text，没给就让 local-engines 用中性句兜底 */
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  Object.assign(params, { name, seconds, ...(text ? { text: text.slice(0, 80) } : {}), ...(source ? { reference: source } : {}) });
  const made = /** @type {{ path: string, bytes: number, engine: string, model: string, backend?: string }} */ (await runLocal(['clon', model, sample, join(tmp, 'profile.bin'), JSON.stringify({ text, ...(scanPath ? { weights: scanPath, family: familyOf(scanPath) } : {}) })], signal));
  /* what the engine made of the sample, when it makes one (a service that keeps none has none) */
  const profile = made.path === sample ? null : { name: 'profile.bin', bytes: await readFile(made.path) };
  const voice = await saveVoice({ name: name || `voice-${stamp()}`, sample: wav, seconds, engine: made.engine, model: made.model, profile });
  const wanted = landing('audio/voices', typeof body.out === 'string' && body.out.trim() ? body.out.trim() : `voice-${stamp()}`, 'wav');
  await mkdir(dirname(join(root, wanted)), { recursive: true });
  /* the name is taken exclusively: a file that is already there is never written over (V3.6 勘误) */
  const written = await writeExclusive(join(root, wanted), wav);
  const path = projectPath(root, written);
  return { path, bytes: wav.length, engine: made.engine, model: made.model, seconds, voice, ...(made.backend ? { backend: made.backend } : {}) };
}

/**
 * A run that is going on, stopped: `{ taskId }`.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res
 */
async function cancelRoute(req, res) {
  const { taskId } = /** @type {{ taskId?: unknown }} */ (await readJson(req) ?? {});
  const clock = typeof taskId === 'string' ? running.get(taskId) : null;
  if (!clock) throw new HttpError(404, 'no such run');
  clock.stop();
  clock.controller.abort();
  json(res, 200, { ok: true, taskId });
}

/**
 * 正在跑的这一件：还剩多久、还能再等几次。前端据此在到点前问人（§3.2-D）。
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} taskId
 */
async function runStatusRoute(req, res, taskId) {
  /* 进度条要的那一条：引擎真报了比例才有 pct（0 表示「在跑但不知道分几步」，界面画流动条），
     note 是阶段文案（「正在加载模型」）。engine 侧没有报过时是 null，界面照旧只显示剩余时间。 */
  const seen = taskProgress(taskId);
  const progress = seen ? { pct: seen.pct, phase: seen.phase, note: seen.note ?? '', at: seen.at } : null;
  const clock = running.get(taskId);
  if (clock) {
    return json(res, 200, {
      taskId, state: 'running', limitSec: clock.limitSec, deadlineAt: clock.deadlineAt,
      extended: clock.extended, extendMax: EXTEND_MAX, extendSeconds: EXTEND_SECONDS, progress,
    });
  }
  /* 跑完了：结果或失败留在这里等界面回来取；超期就和从没跑过一样 */
  const held = finished.get(taskId);
  if (!held || Date.now() - held.at > FINISHED_TTL_MS) {
    if (held) finished.delete(taskId);
    return json(res, 200, { taskId, state: 'gone' });
  }
  json(res, 200, held.state === 'done'
    ? { taskId, state: 'done', result: held.result }
    : { taskId, state: 'failed', error: held.error });
}

/**
 * 继续等待：每次再给 600s，最多两次；到上限后照常到点结束（有界失败，不长期占着显存）。
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} taskId
 */
async function extendRoute(req, res, taskId) {
  const clock = running.get(taskId);
  if (!clock) throw new HttpError(404, 'no such run');
  const waited = clock.extend();
  json(res, 200, {
    ok: waited, taskId, limitSec: clock.limitSec, deadlineAt: clock.deadlineAt,
    extended: clock.extended, extendMax: EXTEND_MAX, extendSeconds: EXTEND_SECONDS,
    ...(waited ? {} : { reason: 'no more waits' }),
  });
}

/* ── 模型根目录（v04 F-201）：扫描、添加、选中 —— 全部幂等，同一请求重复执行结果一致 ── */

/** 一次回答最多收录多少条（大目录不把响应和工作台下拉拖垮）；单目录/全局都按它截断。 */
const SCAN_LIMIT = 500;
/** 支持的 kind（与 prefs.mjs 一致），用于 ?kind= 校验。image/video/3d 是 ComfyUI 那一套权重（扫描模型总目录时
 *  按用途分开记，见 src/model-registry.mjs 的 FAMILY_KIND）。 */
const MODEL_KIND = /^(tts|music|sfx|asr|cutout|clon|image|video|3d)$/;

/** A weight file's name, without its extension. @param {string} abs */
const scanName = (abs) => basename(abs, extname(abs));

/**
 * The models of one folder, as the shared index reads it (`src/model-registry.mjs`): 20k files / 5s at most, family
 * allowed only, cut at `SCAN_LIMIT`. A folder that is not there answers none, never throws.
 * @param {string} dir @param {string} [kind] @returns {import('../../src/model-registry.mjs').ModelEntry[]}
 */
function scanFolder(dir, kind) {
  return scanRegistry({ roots: [dir], fresh: true, ...(kind ? { kind } : {}) }).entries
    .filter((one) => familyKind(one.family) !== null)
    .slice(0, SCAN_LIMIT);
}

/**
 * 分组 B 的模型：根目录在前、添加的文件夹在后，由共享索引逐个扫（结果里只有 `{ root, relPath }`，id 也只带这两
 * 项）。与 externalModels 已认领的权重同 abs 的不进（不出现「已下载」和「本地文件夹」双条目）；跨目录同 abs 只出
 * 一条（先到先得，即根目录优先）。
 * @param {string} [kind] 只扫这一类；省略则扫全部（旧请求兼容）
 * @param {ReturnType<typeof readPrefs>} [prefs] 已读到的快照；给了就不再重复读盘（选中 PUT 用它把校验与写入合成一次读取）
 * @returns {ScanModel[]}
 */
/** @param {string | null | undefined} kind @param {ReturnType<typeof readPrefs>} [prefs] @param {{ fresh?: boolean }} [opts] */
function scanModels(kind, prefs = readPrefs(), opts = {}) {
  const byKind = prefs.modelFoldersByKind ?? {};
  /* 有 kind：只用该类自己的根目录/文件夹（三类互不串）；无 kind（旧请求）：全局 + 各类合并，向后兼容且一次看全 */
  const roots = kind
    ? [byKind[kind]?.root ?? defaultModelRoot(), ...(byKind[kind]?.folders ?? [])]
    : [...new Set([prefs.modelRoot ?? defaultModelRoot(), ...prefs.modelFolders,
        ...Object.values(byKind).flatMap((one) => [one.root ?? defaultModelRoot(), ...one.folders])])];
  const claimed = new Set(externalModels().flatMap((m) => m.files.map((f) => f.path)));
  /** @type {Map<string, ScanModel>} */
  const seen = new Map();
  for (const one of scanRegistry({ roots, ...(kind ? { kind } : {}), ...(opts.fresh ? { fresh: true } : {}) }).entries) {
    const abs = join(one.root, ...one.relPath.split('/'));
    const use = familyKind(one.family);
    if (!use || claimed.has(abs) || seen.has(abs)) continue;
    seen.set(abs, {
      id: scanId(one.root, one.relPath),
      kind: use,
      family: one.family,
      name: one.name,
      folder: one.root,
      rel: one.relPath,
      bytes: one.size,
    });
  }
  return [...seen.values()].slice(0, SCAN_LIMIT);
}

/**
 * The same weight file, named by a current id and something older (a legacy `scan:<absolute>` choice).
 * @param {unknown} a @param {unknown} b
 */
function sameScan(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a.startsWith('scan:') || !b.startsWith('scan:')) return false;
  const one = modelPathOf(a)?.abs.toLowerCase();
  const other = modelPathOf(b)?.abs.toLowerCase();
  return Boolean(one && other && one === other);
}

/**
 * API-040 的全量。选中的模型文件已不在 → 写回 null 并带 selectedLost（重启回落提示的触发源）。
 * @param {string} [kind] 按 kind 取该类自己的目录/模型；省略则取旧的全局那份
 * @param {{ fresh?: boolean }} [opts] fresh＝这一读要不要丢掉缓存重扫（设置页「重新扫描」）
 * @returns {Promise<Record<string, unknown>>}
 */
async function foldersState(kind, opts = {}) {
  const prefs = readPrefs();
  const byKind = prefs.modelFoldersByKind ?? {};
  const one = kind ? (byKind[kind] ?? { root: null, folders: [], selected: null, runtime: null }) : null;
  const root = kind ? (one?.root ?? defaultModelRoot()) : (prefs.modelRoot ?? defaultModelRoot());
  const folders = kind ? (one?.folders ?? []) : prefs.modelFolders;
  const selected = kind ? (one?.selected ?? null) : prefs.modelChoice;
  const models = scanModels(kind, prefs, opts);
  let lost = false;
  /* 选中的模型文件已不在、或 id 编码非法 → 只在返回值里标记 lost（selected:null + selectedLost），**不写盘**：
     GET 若写 prefs，前端 reload() 用 Promise.all 并发请求 tts/music/sfx 三路，各自基于自己的旧快照
     写回整个 modelFoldersByKind，互相覆盖而丢更新。清理留给用户后续显式操作或下次 PUT。 */
  let chosen = selected;
  if (selected) {
    const path = modelPathOf(selected);
    if (!path || !(await stat(path.abs).catch(() => null))?.isFile()) lost = true;
    else if (!models.some((m) => m.id === selected)) {
      /* 老数据（id 里是绝对路径）：这次回答改说相对写法，但不写盘；找不到同款时按原样保留，仍可生成 */
      chosen = models.find((m) => sameScan(m.id, selected))?.id ?? selected;
    }
  }
  const at = await stat(root).catch(() => null);
  /* a root or folder that is gone is skipped, not thrown; the answer says which (E3-c) */
  /** @type {{ path: string, code: 'root-missing' | 'folder-missing' }[]} */
  const warnings = [];
  if (at?.isDirectory() !== true) warnings.push({ path: root, code: 'root-missing' });
  for (const folder of folders) {
    if (!(await stat(folder).catch(() => null))?.isDirectory()) warnings.push({ path: folder, code: 'folder-missing' });
  }
  return {
    root,
    folders,
    models,
    selected: lost ? null : chosen,
    ...(lost ? { selectedLost: true } : {}),
    rootExists: at?.isDirectory() === true,
    ...(warnings.length ? { warnings } : {}),
  };
}

/** 「路径无效」的统一 400（改根目录 / 添加文件夹共用一句）。 */
const badPath = () => new HttpError(400, '路径无效，请重新选择', { code: 'bad-request', action: '选一个本机磁盘上的文件夹。' });

/**
 * 把一次目录改动写回 prefs：有 kind 写该类自己的那份字段，无 kind 写旧字段（兼容旧请求）。
 * @param {string | undefined} kind @param {Record<string, unknown>} patch @param {ReturnType<typeof readPrefs>} prefs
 */
function writeKindPrefs(kind, patch, prefs) {
  if (!kind) {
    /* 旧请求：per-kind 语义字段映射回旧 prefs 字段，否则会被 prefsOf 当成未知字段丢掉 */
    return writePrefs({
      ...('root' in patch ? { modelRoot: patch.root } : {}),
      ...('folders' in patch ? { modelFolders: patch.folders } : {}),
      ...('selected' in patch ? { modelChoice: patch.selected } : {}),
    });
  }
  const byKind = prefs.modelFoldersByKind ?? {};
  const one = byKind[kind] ?? { root: null, folders: [], selected: null, runtime: null };
  return writePrefs({ modelFoldersByKind: { ...byKind, [kind]: { ...one, ...patch } } });
}

/**
 * 选中的模型（scan: id）里带着盘符。旧根已经不在、而同一相对路径在新扫的根下存在时，返回改成新根 id 的那一条。
 * 旧根还在就不动它（两个盘上都有库时不抢）。
 * @param {import('./prefs.mjs').Prefs} prefs @param {string} root
 * @returns {Promise<{ kind: string, selected: string } | null>}
 */
async function rebaseSelected(prefs, root) {
  for (const [kind, one] of Object.entries(prefs.modelFoldersByKind ?? {})) {
    const id = one?.selected;
    if (typeof id !== 'string' || !id.startsWith('scan:')) continue;
    const ref = scanRef(id);
    if (!ref || ref.legacy) continue;
    if (modelPathOf(id)) continue;
    const next = resolve(root, ...ref.relPath.split('/'));
    const info = await stat(next).catch(() => null);
    if (!info?.isFile()) continue;
    return { kind, selected: scanId(root, ref.relPath) };
  }
  return null;
}

/**
 * 手动添加 / 自动发现到一个模型库根时：扫描、接线、写 prefs 并失效扫描缓存（幂等）。
 * @param {string} root
 * @param {{ auto?: boolean, searched?: string[], signal?: AbortSignal }} [opts]
 * @returns {Promise<Record<string, unknown>>}
 */
async function discoverAndWireLibrary(root, { auto = false, searched = [], signal } = {}) {
  const result = await discoverLibrary(root, { signal });
  /** @type {Record<string,number>} */
  const counts = {};
  for (const entry of result.entries) {
    const key = entry.kind ?? 'unknown';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  const byUse = /** @type {Record<string, { name: string, rel: string, family: string }[]>} */ ({});
  for (const entry of result.entries) {
    const key = entry.kind;
    if (!key) continue;
    const list = (byUse[key] ??= []);
    if (list.length < SCAN_LIMIT) list.push({ name: entry.name, rel: entry.relPath, family: entry.family });
  }
  const prefs = readPrefs();
  const byKind = { ...prefs.modelFoldersByKind };
  const added = [];
  for (const key of Object.keys(counts)) {
    /* 不再因 partial（部分深层目录未展开/超深度）丢掉已扫出的类别和接线：wireLibrary 对每条路径都单独做了存在性校验 */
    if (!MODEL_KIND.test(key)) continue;
    const one = byKind[key] ?? { root: null, folders: [], runtime: null, selected: null };
    if ([one.root ?? defaultModelRoot(), ...one.folders].some((p) => resolve(p).toLowerCase() === root.toLowerCase())) continue;
    if (one.folders.length >= 20) continue;
    byKind[key] = { ...one, folders: [...one.folders, root] };
    added.push(key);
  }
  const wire = wireLibrary(root, result, prefs);
  const rebased = rebaseToRoot(root, prefs);
  const chosen = await rebaseSelected(prefs, root);
  if (chosen) byKind[chosen.kind] = { ...(byKind[chosen.kind] ?? { root: null, folders: [], runtime: null, selected: null }), selected: chosen.selected };
  const patch = { ...rebased, ...wire.patch };
  if (added.length || chosen) patch.modelFoldersByKind = byKind;
  if (Object.keys(patch).length) writePrefs(patch);
  /* 库内 ComfyUI 自带的 extra_model_paths.yaml 底稿按当前库根重写（换盘/换机器后它不能还指着旧盘；
     写不进去只跳过，不影响生成——生成走的是 studioHome 下那份动态 yaml） */
  refreshComfyDraft(root);
  const promptAt = typeof wire.patch.promptFolder === 'string'
    ? wire.patch.promptFolder
    : (typeof prefs.promptFolder === 'string' && looksLikePromptAssets(prefs.promptFolder) ? prefs.promptFolder : '');
  if (promptAt) {
    setPromptHome(promptAt);
    /* mirrorPromptAssets 内部只对网络盘做镜像；本地盘库直接返回，不会把本地权重白抄到 C 盘 */
    void Promise.resolve(mirrorPromptAssets(promptAt)).catch(() => undefined);
  }
  forgetScans();
  const wired = [...wire.wired, ...Object.keys(rebased).map((key) => ({ key, label: `rebased:${key}`, path: String(rebased[key]) }))];
  return { root, auto, searched, counts, added, found: byUse, services: result.services, partial: result.partial,
    wired, library: wire.library, libraryFile: wire.library ? libraryFileIn(root) : null, skipped: wire.skipped,
    architectures: result.architectures, duplicates: result.duplicates, reused: result.reused, unreadable: result.unreadable,
    reusedFolders: result.reusedFolders, readFolders: result.readFolders };
}

/**
 * The model folders APIs (API-040~044, v04 §4.4.2): the root, the folders added to it, and the model chosen out of
 * what they hold（v04 B 批起按 ?kind= 分三类，无 kind 保持旧行为）。
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts @param {string} [kind]
 */
async function foldersRoute(req, res, parts, kind) {
  if (!parts.length && req.method === 'GET') {
    const fresh = new URL(req.url ?? '', 'http://studio').searchParams.get('fresh') === '1';
    if (fresh) forgetScans();
    /* ?fresh=1 就是设置页那个「重新扫描」：这是允许真扫库根的时机，扫完写新快照 */
    if (fresh) await localModelsChanged({ force: true });
    return json(res, 200, await foldersState(kind, { fresh }));
  }

  if (parts.length === 1 && parts[0] === 'discover' && req.method === 'POST') {
    const { path } = /** @type {{path?:unknown}} */ (await readJson(req) ?? {});
    /* 不给路径（或给 "auto"）＝「在所有盘里自己找 HMXK / MX」 */
    const wantsAuto = typeof path !== 'string' || !path.trim() || path.trim().toLowerCase() === 'auto';
    /** @type {string} */
    let root;
    /** @type {string[]} */
    let searched = [];
    if (wantsAuto) {
      const found = findLibraryRoots();
      searched = found.map((one) => one.root);
      root = pickLibraryRoot(found, readPrefs());
      if (!root) {
        throw new HttpError(400, '这台电脑上没找到 HMXK / MX 模型库', {
          code: 'auto-miss',
          action: '先把模型库所在的磁盘挂上（库文件夹名支持 HMXK、MX、HHMXK）；挂好了再点一次。也可以手动选一次 HMXK 文件夹，选过之后会记住。',
        });
      }
    } else {
      if (typeof path !== 'string' || path.length > 4096 || !isAbsolute(path) || /^[\\/]{2}/.test(path)
          || !(await stat(path).catch(() => null))?.isDirectory()) throw badPath();
      root = resolve(path);
    }
    const abort = new AbortController();
    const cancel = () => abort.abort();
    res.once('close', cancel);
    const body = await discoverAndWireLibrary(root, { auto: wantsAuto, searched, signal: abort.signal }).finally(() => res.off('close', cancel));
    /* 手动扫描/添加库根：这是允许重扫库根的时机，扫完立刻写新快照 */
    await localModelsChanged({ force: true });
    return json(res, 200, body);
  }

  /* API-041 改根目录：null 恢复出厂默认；不校验存在性 —— 不存在的根目录合法，只是扫出 0 条 */
  if (parts.length === 1 && parts[0] === 'root' && req.method === 'PUT') {
    const { path } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
    if (path !== null && (typeof path !== 'string' || !isAbsolute(path))) throw badPath();
    writeKindPrefs(kind, { root: path === null ? null : resolve(path) }, readPrefs());
    forgetScans();
    return json(res, 200, await foldersState(kind));
  }

  /* API-042 添加文件夹：手动添加一整个 HMXK / MX 模型库根时，走完整发现+接线（服务/权重根/Tela/提示词一次接好，幂等可重复加）；
     普通单类权重文件夹仍按原规则添加。 */
  if (!parts.length && req.method === 'POST') {
    const { path } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
    if (typeof path !== 'string' || !isAbsolute(path) || path.length > 4096 || path.startsWith('\\\\')
      || !(await stat(path).catch(() => null))?.isDirectory()) throw badPath();
    const one = resolve(path);
    if (looksLikeLibrary(one)) {
      const body = await discoverAndWireLibrary(one);
      /* 手动添加整个模型库：允许重扫一次，并写新快照 */
      await localModelsChanged({ force: true });
      return json(res, 200, { ...(await foldersState(kind)), libraryScan: body });
    }
    const prefs = readPrefs();
    const byKind = prefs.modelFoldersByKind ?? {};
    const mine = kind ? (byKind[kind] ?? { root: null, folders: [], selected: null, runtime: null }) : null;
    const root = kind ? (mine?.root ?? defaultModelRoot()) : (prefs.modelRoot ?? defaultModelRoot());
    const folders = kind ? (mine?.folders ?? []) : prefs.modelFolders;
    const taken = [root, ...folders].map((p) => resolve(p).toLowerCase());
    if (taken.includes(one.toLowerCase())) throw new HttpError(400, '该文件夹已在列表中', { code: 'duplicate', action: '不用再加，列表里已经有了。' });
    if (!scanFolder(one, kind).length) throw new HttpError(400, '该文件夹不含可用模型', { code: 'folder-empty', action: '把可用的本地模型（.gguf）放进这个文件夹，或换一个。' });
    if (folders.length >= 20) throw new HttpError(400, '文件夹最多 20 个，请先移除一些。', { code: 'bad-request', action: '移除不再用的文件夹后再添加。' });
    writeKindPrefs(kind, { folders: [...folders, one] }, prefs);
    forgetScans();
    return json(res, 200, await foldersState(kind));
  }

  /* API-043 移除文件夹：根目录不可删；选中的模型在其下时，选择一并清掉 */
  if (!parts.length && req.method === 'DELETE') {
    const raw = new URL(req.url ?? '', 'http://studio').searchParams.get('path');
    if (typeof raw !== 'string' || !raw.trim() || !isAbsolute(raw.trim())) throw badPath();
    const gone = resolve(raw.trim()).toLowerCase();
    const prefs = readPrefs();
    const byKind = prefs.modelFoldersByKind ?? {};
    const mine = kind ? (byKind[kind] ?? { root: null, folders: [], selected: null, runtime: null }) : null;
    const root = kind ? (mine?.root ?? defaultModelRoot()) : (prefs.modelRoot ?? defaultModelRoot());
    const folders = kind ? (mine?.folders ?? []) : prefs.modelFolders;
    if (gone === resolve(root).toLowerCase()) throw new HttpError(400, '根目录不能移除，只能修改', { code: 'bad-request', action: '用「修改」换一个根目录。' });
    const kept = folders.filter((one) => one.toLowerCase() !== gone);
    if (kept.length === folders.length) throw new HttpError(404, '列表里没有这个文件夹。', { code: 'bad-request', action: '刷新后再试。' });
    const chosen = kind ? (mine?.selected ?? null) : prefs.modelChoice;
    /* 畸形 id 解不出绝对路径时回落为「不在被删目录下」（不误清、也不抛异常）；交给 foldersState 标记 lost */
    const chosenAbs = modelPathOf(chosen)?.abs.toLowerCase() ?? '';
    const hit = chosenAbs.startsWith(`${gone}\\`) || chosenAbs.startsWith(`${gone}/`);
    writeKindPrefs(kind, { folders: kept, ...(hit ? { selected: null } : {}) }, prefs);
    forgetScans();
    return json(res, 200, await foldersState(kind));
  }

  /* API-044 选中：id 必须在当前 models 里，或 null 恢复默认。选中后立即刷新 provider 候选，工作台随设置同步 */
  if (parts.length === 1 && parts[0] === 'selected' && req.method === 'PUT') {
    const { id } = /** @type {{ id?: unknown }} */ (await readJson(req) ?? {});
    if (id !== null && typeof id !== 'string') throw badPath();
    /* 只读一次 prefs：校验用的快照同时给写入，避免先后两次 readPrefs 之间被别的写改动 */
    const prefs = readPrefs();
    const models = scanModels(kind, prefs);
    /* 老数据仍可再选一次：绝对路径的旧 id 认到同一个文件时，写回相对写法（新写入一律相对，§3.3-4） */
    const hit = id === null ? null : models.find((m) => m.id === id) ?? models.find((m) => sameScan(m.id, id));
    if (id !== null && !hit) throw new HttpError(404, 'no such model');
    writeKindPrefs(kind, { selected: hit ? hit.id : null }, prefs);
    /* 换了这个 kind 用哪个文件夹模型：重扫一次库根（手动口径下这是必要的一次） */
    await localModelsChanged({ force: true });
    return json(res, 200, await foldersState(kind));
  }

  throw new HttpError(404, 'no such thing');
}

/**
 * The API above.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function localModelsRoute(req, res, parts) {
  if (!parts.length && req.method === 'GET') {
    /* Capture readiness first: a download can finish while provider settings are read. Never report a model as
       installed before the provider refresh below has had a chance to select it for its kind. */
    const models = localModels();
    /* 手动口径（2026-12-30）：平时**不扫库根**，只有"上次扫描之后又有下载落盘"才补扫一次 */
    const scanAt = lastLocalReadyScanAt();
    const justCame = [...finished.values()].some((one) => /** @type {{ at?: number }} */ (one).at && /** @type {{ at: number }} */ (one).at > scanAt);
    await localModelsChanged({ force: justCame });
    return json(res, 200, { models });
  }
  /* the voice engines on this computer: they are not the library's models, and they come and go with it. `indextts2`
     is the service here (indextts.mjs), offered with the folder it was found in — the entry voiceModels() gives it is
     asked over HTTP, so it is dropped to keep one entry per engine. */
  if (parts.length === 1 && parts[0] === 'voices' && req.method === 'GET') {
    /* ace-music is the same kind of thing: a service with a folder of its own, appended below with where it was found */
    const engines = (await voiceModels()).filter((one) => one.id !== INDEXXTS_ID && one.id !== ACE_MUSIC_ID);
    return json(res, 200, { models: [...engines, breezeEngine(), indexttsEngine(), aceMusicEngine()] });
  }
  /* the licenses page (D-16): every local model's author, source and license, installed or not */
  if (parts.length === 1 && parts[0] === 'licenses' && req.method === 'GET') {
    return json(res, 200, { models: localLicenses() });
  }
  /* the environment check (整改方案 P1-E4): what this computer has, each item with where it stands. `refresh=1` forgets
     the engine's own answer and looks again — what "重新探测" sends; a plain GET reads the answer under a minute old,
     so opening the panel again is not another pass. Read only, and only the checks' own short probes. */
  if (parts.length === 1 && parts[0] === 'selfcheck' && req.method === 'GET') {
    const refresh = new URL(req.url ?? '', 'http://studio').searchParams.get('refresh') === '1';
    return json(res, 200, await selfCheck({ refresh }));
  }
  /* 此刻机器上有没有活：预览据此让出像素（出图/出歌/转写时少画一些，拖时间轴才不卡） */
  if (parts.length === 1 && parts[0] === 'busy' && req.method === 'GET') {
    return json(res, 200, { active: [...activeTasks(), ...mossActive()] });
  }
  /* 一键卸载全部空闲引擎、把显存还回去（在跑任务的引擎返回 busy，不强杀） */
  if (parts.length === 1 && parts[0] === 'release-all' && req.method === 'POST') {
    const lease = await releaseAllIdle();
    const snapshot = globalResourceBroker()?.snapshot() ?? null;
    return json(res, 200, { ...lease, snapshot });
  }
  /* before a model is looked for by its id: `generate` is not one */
  if (parts.length === 1 && parts[0] === 'generate' && req.method === 'POST') return generateRoute(req, res);
  /* where a picture's background being taken out has got to (providers/local.mjs, D-13) */
  if (parts.length === 2 && parts[0] === 'cutout-progress' && req.method === 'GET') {
    return json(res, 200, cutoutProgress(parts[1]) ?? { phase: 'idle', pct: 0 });
  }
  /* where a long transcription has got to (providers/local.mjs): the windows of a recording heard) */
  if (parts.length === 2 && parts[0] === 'transcribe-progress' && req.method === 'GET') {
    return json(res, 200, taskProgress(parts[1]) ?? { phase: 'idle', pct: 0 });
  }
  if (parts.length === 2 && parts[0] === 'generate' && parts[1] === 'cancel' && req.method === 'POST') return cancelRoute(req, res);
  /* 正在跑的这一件：查剩余时间、继续等待（§3.2-D） */
  if (parts.length === 2 && parts[0] === 'runs' && req.method === 'GET') return runStatusRoute(req, res, parts[1]);
  if (parts.length === 3 && parts[0] === 'runs' && parts[2] === 'extend' && req.method === 'POST') return extendRoute(req, res, parts[1]);
  /* the person's model folders and what they hold (v04 §4.4.2): the root, folders added to it, the model chosen */
  if (parts.length && parts[0] === 'folders') {
    const rawKind = new URL(req.url ?? '', 'http://studio').searchParams.get('kind');
    return foldersRoute(req, res, parts.slice(1), rawKind && MODEL_KIND.test(rawKind) ? rawKind : undefined);
  }
  const m = ABOUT[parts[0]] ? modelEntry(parts[0]) : null;
  if (!m) throw new HttpError(404, 'no such model');
  if (parts.length === 2 && parts[1] === 'install' && req.method === 'POST') setModelOn(true, m);
  else if (parts.length === 1 && req.method === 'PUT') {
    const { on } = /** @type {{ on?: unknown }} */ (await readJson(req) ?? {});
    if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
    if (on && !modelReady(m)) throw new HttpError(409, 'install it first');
    setModelOn(on, m);
  } else if (parts.length === 1 && req.method === 'DELETE') {
    if (modelBuiltIn(m)) throw new HttpError(409, 'it is part of this checkout');
    removeModel(m);
  } else throw new HttpError(404, 'no such thing');
  const models = localModels();
  /* 装好的模型开关、卸载、下载落盘：重扫一次库根，新清单立刻可见 */
  await localModelsChanged({ force: true });
  return json(res, 200, { models });
}
