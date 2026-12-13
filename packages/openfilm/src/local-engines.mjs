// @ts-check
/**
 * The engines that speak and clone voices on this computer, each behind one door. What the rest of the package asks
 * for is a kind and an engine that can do it now:
 *
 *   tts    text in, speech out
 *   clon   a sample of a voice in, a reusable voice out
 *
 * Two engines are here, and nothing else in the package knows their names:
 *
 *   indextts2   IndexTTS 2's own service (its own Python): asked over HTTP, its model inside it
 *   audiocpp     audio.cpp's engine (audiocpp_cli): the weights are files on this computer (src/local-weights.mjs)
 *
 * A third engine is one more entry in `MODELS` below and one more runner beside `runAudiocpp` / `runIndextts`: a
 * model, the families it answers to, and the sentence that says why it cannot run here. Nothing else changes.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CRASHED, isEngineCrash } from './local-audio.mjs';
import { LocalError, lastLines } from './local-errors.mjs';
import { VOICE_CODEC_FAMILIES, VOICE_CODEC_GB, backendsFor, worthFallback } from './local-backend.mjs';
import { engine as audiocppEngine, familyModel, familyWeights, weightFor } from './local-weights.mjs';
/** How much of the engine's own words is kept, its last part. */
const MAX_SAID = 256 * 1024;
/** The words a clone speaks when the caller names none: the engine must prepare the sample against some text. */
const CLONE_TEXT = '你好，这是一段音色样本。';
/** How long the service is given to answer before it is taken for not running. */
const PROBE_MS = 2500;
/** How long a probe is believed, so that a page does not ask again and again. */
const PROBE_TTL_MS = 15_000;
/**
 * 没有显式选择时先试的模型：随安装包内置的那一个（它的权重就在包里，装完即用）。
 * 扫描到的文件夹模型可能是别人的 Python 应用目录，由 availability 判定完整后才轮到它。
 */
const SAFE_FIRST = new Set(['moss_tts_nano']);
/**
 * The files that are missing, said in one line: the first two by name, the rest by count.
 * @param {string[]} files
 */
const sayFiles = (files) => `${files.slice(0, 2).join('、')}${files.length > 2 ? ` 等 ${files.length} 个文件` : ''}`;

/**
 * The models that speak and clone voices, and the engine behind each. `indextts2` is the service (no weights on this
 * computer: its model is inside it); the others are families audio.cpp runs from files here.
 *
 * `id` is the engine's own name for the loader (what `--family` is given). `referenceText` says whether the model needs
 * the transcript of the sample next to the sample: `moss_tts_nano` does not (zero-shot cloning needs no transcript),
 * `zipvoice` does, and `index_tts2` has no such input at all.
 *
 * **Only families that may be used commercially are listed here** — this is the list Studio offers to download. The
 * weights of `voxtral_tts`, `fish_audio`, `breeze_tts` and `higgs_audio_tts` are non-commercial and `zipvoice`'s and
 * `vevo2`'s are not cleared, so none of them is offered; the scanner still recognises their files (see NEEDLES in
 * studio/server/sfx-weights.mjs) so that a person who has them is told what they are rather than "unknown".
 *
 * @typedef {{ id: string, name: string, engine: 'indextts2' | 'audiocpp' | 'ace-music', kinds: ('tts' | 'clon' | 'music')[], weights: boolean, referenceText?: 'required' | 'optional' | 'none' }} VoiceModel
 */
export const MODELS = /** @type {VoiceModel[]} */ ([
  { id: 'indextts2', name: 'IndexTTS 2', engine: 'indextts2', kinds: ['tts', 'clon'], weights: false },
  /* ACE Music V1 Flash is a service of its own too (studio/server/ace-music.mjs): its "weights" are the models folder
     the service is given, not a file the scanner knows. Only music, and only when the server has wired its probe. */
  { id: 'ace-music-v1-flash', name: 'ACE Music V1 Flash', engine: 'ace-music', kinds: ['music'], weights: false },
  { id: 'index_tts2', name: 'IndexTTS 2 (audio.cpp)', engine: 'audiocpp', kinds: ['tts', 'clon'], weights: true, referenceText: 'none' },
  { id: 'moss_tts_nano', name: 'MOSS-TTS-Nano', engine: 'audiocpp', kinds: ['tts', 'clon'], weights: true, referenceText: 'optional' },
  { id: 'voxcpm2', name: 'VoxCPM2', engine: 'audiocpp', kinds: ['tts', 'clon'], weights: true, referenceText: 'optional' },
  { id: 'voxcpm1', name: 'VoxCPM', engine: 'audiocpp', kinds: ['tts', 'clon'], weights: true, referenceText: 'optional' },
  { id: 'cosyvoice3', name: 'CosyVoice 3', engine: 'audiocpp', kinds: ['tts', 'clon'], weights: true, referenceText: 'optional' },
  { id: 'qwen3_tts', name: 'Qwen3 TTS', engine: 'audiocpp', kinds: ['tts', 'clon'], weights: true, referenceText: 'optional' },
  { id: 'kugelaudio', name: 'KugelAudio', engine: 'audiocpp', kinds: ['tts'], weights: true, referenceText: 'optional' },
  { id: 'inflect_v2', name: 'Inflect v2', engine: 'audiocpp', kinds: ['tts'], weights: true, referenceText: 'optional' },
]);

/** The kinds of media these engines make. */
export const KINDS = /** @type {('tts' | 'clon')[]} */ (['tts', 'clon']);

/** Where IndexTTS 2's own service listens. */
const indexttsUrl = () => String(process.env.HHAI_INDEXTTS_URL || 'http://127.0.0.1:7860').replace(/\/+$/, '');

/**
 * The service's own answer to "are you there, and is your model in?".
 * @returns {Promise<{ up: boolean, loaded: boolean }>}
 */
export async function indexttsHealth() {
  try {
    const res = await fetch(`${indexttsUrl()}/api/v1/health`, { signal: AbortSignal.timeout(PROBE_MS) });
    if (!res.ok) return { up: false, loaded: false };
    const body = /** @type {{ model_loaded?: unknown }} */ (await res.json().catch(() => ({})));
    return { up: true, loaded: body?.model_loaded !== false };
  } catch {
    return { up: false, loaded: false };
  }
}

/** The last answer of the service, and when it was given (so a page does not ask again and again). */
let probe = { at: 0, value: { up: false, loaded: false } };

/**
 * Whether the service is there, asked at most every few seconds.
 * @returns {Promise<{ up: boolean, loaded: boolean }>}
 */
async function health() {
  if (Date.now() - probe.at < PROBE_TTL_MS) return probe.value;
  /* 几个端点同时来时只问一次：以前每一路都各问一遍，服务被问得越多回答越慢 */
  if (!healthRun) healthRun = indexttsHealth().then((value) => {
    probe = { at: Date.now(), value };
    return value;
  }).finally(() => { healthRun = null; });
  return healthRun;
}

/** The question about the service that is in flight, shared by everyone asking at the same time. */
/** @type {Promise<{ up: boolean, loaded: boolean }> | null} */
let healthRun = null;

/**
 * The service's last answer forgotten: what a test needs when it starts or stops the service.
 */
export function forgetHealth() {
  probe = { at: 0, value: { up: false, loaded: false } };
  voiceScans.clear();
}

/**
 * How ACE Music V1 Flash's own service is asked whether it is ready. The server that owns that sidecar
 * (studio/server/ace-music.mjs) wires it in at start; this module stays free of the server's imports.
 * @type {null | (() => Promise<{ up: boolean, ready: boolean, readiness: string, port: number }>)}
 */
let aceMusicProbe = null;

/**
 * Wire (or clear) the ACE Music readiness probe.
 * @param {null | (() => Promise<{ up: boolean, ready: boolean, readiness: string, port: number }>)} fn
 */
export function setAceMusicProbe(fn) {
  aceMusicProbe = fn;
  forgetHealth();
}

/**
 * Whether a model can run here now, and the sentence that says why it cannot, with what to do about it.
 * @param {VoiceModel} model @param {'tts' | 'clon' | 'music'} kind
 * @returns {Promise<{ available: boolean, code?: string, reason?: string, action?: string }>}
 */
async function availability(model, kind) {
  if (model.engine === 'ace-music') {
    if (!aceMusicProbe) return {
      available: false, code: 'engine-missing',
      reason: 'ACE Music V1 Flash 的服务没有接入（Studio 的本机服务没有注册它）。',
      action: '重启 Studio 后再试。',
    };
    const now = await aceMusicProbe().catch(() => ({ up: false, ready: false, readiness: 'cold', port: 0 }));
    if (!now.up) return {
      available: false, code: 'runtime-missing',
      reason: 'ACE Music V1 Flash 的服务没有回答。',
      action: '在 设置 → 服务 → 本机服务 里启动它，或直接生成音乐（会自动启动）。',
    };
    if (!now.ready) return {
      available: false, code: 'model-missing',
      reason: `ACE Music V1 Flash 的模型还没就绪（${now.readiness}）。`,
      action: '等它就绪后再试；首次启动要联网自举约 2.2 GB。',
    };
    return { available: true };
  }
  if (model.engine === 'indextts2') {
    const now = await health();
    if (!now.up) return {
      available: false, code: 'runtime-missing',
      reason: `IndexTTS 2 的服务没有回答（${indexttsUrl()}）：本机可能没有它的 Python 运行环境，或服务没有启动。`,
      action: '把它的 Python 运行环境装好并启动服务；地址可以用环境变量 HHAI_INDEXTTS_URL 改。',
    };
    if (!now.loaded) return {
      available: false, code: 'model-missing', reason: 'IndexTTS 2 的模型还没有加载。',
      action: '等它加载完（或看它的日志），再试一次。',
    };
    return { available: true };
  }
  if (!audiocppEngine()) return {
    available: false, code: 'engine-missing',
    reason: '本机没有装音频引擎（audio.cpp）。',
    action: '安装它，或用环境变量 HHAI_AUDIOCPP_DIR 指向它所在的目录。',
  };
  /* 引擎自己的清单说了算：这个加载器在不在、能不能做这件事（只有 tts/clon 走到这里：ace-music 与 indextts 已在上面返回） */
  const able = await loaderCan(model.id, /** @type {'tts' | 'clon'} */ (kind));
  if (able === false) return {
    available: false, code: 'model-missing',
    reason: `引擎里没有 ${model.id} 这个模型（或者它做不了${kind === 'tts' ? '朗读' : '音色复刻'}）。`,
    action: '换一个模型家族，或更新引擎。',
  };
  if (model.weights) {
    const { weight, missing } = familyModel(model.id);
    if (!weight && missing.length) return {
      available: false, code: 'weights-missing',
      reason: `本机找到的 ${model.id} 权重不完整，缺少 ${sayFiles(missing)}，引擎跑到一半就会失败。`,
      action: '换一个完整的权重包（GGUF，或引擎要的那整套快照），或到 设置 → 服务 → 本机服务 里改权重目录。',
    };
    if (!weight) return {
      available: false, code: 'weights-missing',
      reason: `本机没有找到 ${model.id} 的权重文件。`,
      action: '到 设置 → 服务 → 本机服务 里填写权重目录，或把权重放进权重目录。',
    };
  }
  return { available: true };
}

/** The last scan of each kind, so that a burst of asks costs one scan. */
/** @type {Map<string, { at: number, models: any[], running: Promise<any[]> | null }>} */
const voiceScans = new Map();
/** How long a scan is believed: short, so that a model installed just now still shows as it is. */
const VOICES_TTL_MS = 3_000;

/**
 * Every model of `kind` (or of every kind), with whether it can run here now: what a person sees in Settings.
 * @param {'tts' | 'clon'} [kind]
 * @returns {Promise<{ id: string, name: string, engine: string, kinds: string[], available: boolean, code?: string, reason?: string }[]>}
 */
export async function voiceModels(kind) {
  /* 打开素材库的“音乐 / 音效 / 配音”时，几个端点会同时问这件事；以前每次都重新探测引擎（约 3 秒），
     把整个服务端和结果列表一起拖慢。现在同一时刻只扫一次，扫完的结果在很短时间里复用。 */
  const key = kind ?? '*';
  const had = voiceScans.get(key);
  if (had && Date.now() - had.at < VOICES_TTL_MS) return had.models;
  if (had?.running) return had.running;
  const models = MODELS.filter((m) => (kind ? m.kinds.includes(kind) : true));
  const scan = Promise.all(models.map(async (m) => {
    const now = await availability(m, kind ?? m.kinds[0]);
    return { id: m.id, name: m.name, engine: m.engine, kinds: m.kinds, available: now.available, ...(now.code ? { code: now.code } : {}), ...(now.reason ? { reason: now.reason } : {}) };
  })).then((list) => {
    voiceScans.set(key, { at: Date.now(), models: list, running: null });
    return list;
  }, (/** @type {any} */ err) => {
    voiceScans.delete(key);
    throw err;
  });
  voiceScans.set(key, { at: 0, models: [], running: scan });
  return scan;
}

/**
 * The model that does `kind` here now: the one asked for when it can, else the first that can — the one built into the
 * installation first (SAFE_FIRST), then the rest in `MODELS` order. A scanned folder model only answers when its
 * weights are whole (availability), so a half-installed one is never the default.
 * @param {'tts' | 'clon'} kind @param {string} [wanted]
 * @returns {Promise<VoiceModel>}
 */
export async function pickModel(kind, wanted) {
  const models = MODELS.filter((m) => m.kinds.includes(kind));
  const asked = wanted ? models.find((m) => m.id === wanted) : null;
  if (asked) {
    const now = await availability(asked, kind);
    if (now.available) return asked;
    throw new LocalError(now.code ?? 'model-missing', now.reason ?? `本机没有安装 ${asked.name}。`, now.action ?? '到 设置 → 服务 → 本机服务 里装好它需要的部分。');
  }
  /* 没有指名时：内置的先试（它的权重随包），其余保持 MODELS 的顺序（sort 是稳定的） */
  const order = [...models].sort((a, b) => Number(SAFE_FIRST.has(b.id)) - Number(SAFE_FIRST.has(a.id)));
  for (const model of order) {
    const now = await availability(model, kind);
    if (now.available) return model;
  }
  /* nothing can: the first reason said is the one that helps most, the engine first */
  for (const model of models) {
    const now = await availability(model, kind);
    if (now.code === 'engine-missing' || now.code === 'runtime-missing') {
      throw new LocalError(now.code, now.reason ?? '本机没有能运行的引擎。', now.action ?? '按提示装好它需要的部分，再试一次。');
    }
  }
  const first = await availability(models[0], kind);
  throw new LocalError(first.code ?? 'model-missing', first.reason ?? '本机还没有安装这类模型。', first.action ?? '到 设置 → 服务 → 本机服务 里安装。');
}

/**
 * 给定 kind 要用的模型（v04 B 批）：显式权重（用户在本地文件夹选中的 .gguf）到手时，用 familyOf 派生的家族
 * 映射到 MODELS 的 loader id 决定 --family，权重绝对路径决定 --model，跳过 pickModel 的权重启发式发现。
 * 家族不在 MODELS（如 moss_tts_v15/higgs_audio_tts/breeze_tts）时显式报错，绝不静默回落去用别的家族跑。
 * @param {'tts' | 'clon'} kind @param {{ model?: string, weights?: unknown, family?: unknown }} o
 * @returns {Promise<VoiceModel>}
 */
async function modelFor(kind, o) {
  if (typeof o.weights === 'string' && o.weights) {
    const family = typeof o.family === 'string' ? o.family.trim() : '';
    if (!family) throw new LocalError('model-missing', '这个文件夹模型没有家族信息。', '在模型下拉里重新选一次这个 .gguf。');
    const known = MODELS.find((m) => m.id === family && m.engine !== 'indextts2' && m.kinds.includes(kind));
    if (!known) throw new LocalError('model-missing', `本机引擎不支持这个家族（${family}），没法用它${kind === 'tts' ? '朗读' : '复刻'}。`, '换一个引擎支持的模型家族，或更新音频引擎。');
    return known;
  }
  return pickModel(kind, o.model);
}

/**
 * How long a PCM WAV plays, in seconds; null when it is not one.
 * @param {Buffer} b
 */
function wavSeconds(b) {
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF') return null;
  let rate = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const id = b.toString('ascii', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(at + 16);
    if (id === 'data') {
      const there = b.length - at - 8;
      return rate ? Math.round(((size && size < there ? size : there) / rate) * 1000) / 1000 : null;
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

/**
 * The engine run to its end, out of the way of this process: its exit status and the last of what it said.
 * @param {string} exe @param {string[]} args @param {AbortSignal | undefined} signal
 * @returns {Promise<{ code: number | null, said: string, saidOut: string }>}
 */
function runCli(exe, args, signal) {
  return new Promise((done, fail) => {
    const child = spawn(exe, args, { signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    let saidOut = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (/** @type {string} */ chunk) => { saidOut = `${saidOut}${chunk}`.slice(-MAX_SAID); });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (/** @type {string} */ chunk) => { said = `${said}${chunk}`.slice(-MAX_SAID); });
    child.once('error', (e) => fail(signal?.aborted ? (signal.reason ?? new Error('stopped')) : e));
    child.once('close', (code) => done({ code, said, saidOut }));
  });
}

/**
 * The engine's own list of loaders and what each of them can do (`--list-loaders --json`). This is the engine's own
 * word about itself, so a family name that is wrong, or a task a loader cannot do, is caught here instead of at the
 * end of a long run. Asked once in a while: it needs the engine to be there.
 * @returns {Promise<Record<string, { tasks?: Record<string, string[]> }> | null>}
 */
let loaderProbe = { at: 0, value: /** @type {Record<string, { tasks?: Record<string, string[]> }> | null} */ (null) };

async function loaders() {
  if (Date.now() - loaderProbe.at < PROBE_TTL_MS) return loaderProbe.value;
  /* 起一次引擎进程就够：并发来时共用这一次，别让几个进程互相抢 CPU 把回答拖到几秒 */
  if (!loaderRun) loaderRun = scanLoaders().finally(() => { loaderRun = null; });
  return loaderRun;
}

/** The engine's list being asked for, shared by everyone asking at the same time. */
/** @type {Promise<Record<string, { tasks?: Record<string, string[]> }> | null> | null} */
let loaderRun = null;

/** Ask the engine for its list, and keep the answer for a while. */
async function scanLoaders() {
  const found = audiocppEngine();
  if (!found) { loaderProbe = { at: Date.now(), value: null }; return null; }
  let value = null;
  try {
    const { code, saidOut } = await runCli(found.exe, ['--list-loaders', '--json'], undefined);
    if (code === 0) {
      const parsed = JSON.parse(String(saidOut).trim());
      value = parsed?.loaders ?? null;
    }
  } catch { /* the engine did not say: what it can do stays unknown */ }
  loaderProbe = { at: Date.now(), value };
  return value;
}

/**
 * Whether the engine's own loader of this family can do this kind of work: true, false, or null when the engine did not
 * say (it is not there, or it did not answer).
 * @param {string} family @param {'tts' | 'clon'} kind
 * @returns {Promise<boolean | null>}
 */
export async function loaderCan(family, kind) {
  const list = await loaders();
  if (!list) return null;
  const loader = list[family];
  if (!loader) return false;
  return Boolean(loader.tasks?.[kind]);
}

/** The size of a file, or 0 when it is not there. @param {string} path */
const sizeOf = (path) => { try { return statSync(path).size; } catch { return 0; } };

/**
 * Speech made by audio.cpp's engine: the words, read aloud by the model of the family, in the voice of a sample when
 * one is given.
 * @param {VoiceModel} model @param {{ text: string, out: string, voice?: string, voiceId?: string, referenceText?: string, language?: string, emotion?: string, speed?: number, seed?: number, weights?: string }} o
 * @param {AbortSignal | undefined} signal @param {((line: string) => void) | undefined} say
 * @returns {Promise<{ path: string, bytes: number, seconds: number | null, backend: string }>}
 */
async function runAudiocpp(model, o, signal, say) {
  const found = audiocppEngine();
  if (!found) throw new LocalError('engine-missing', '本机没有装音频引擎（audio.cpp）。', '安装它，或用环境变量 HHAI_AUDIOCPP_DIR 指向它所在的目录。');
  /* 显式权重（文件夹模型，v04 §4.4.3）：存在就直接喂引擎，跳过权重链发现（同 local-audio.mjs 的写法） */
  const weight = typeof o.weights === 'string' && o.weights && existsSync(o.weights)
    ? { abs: o.weights, rel: '', family: model.id, bytes: sizeOf(o.weights) }
    : weightFor(model.id) ?? familyWeights(model.id);
  if (!weight) throw new LocalError('weights-missing', `本机没有找到 ${model.id} 的权重文件。`, '到 设置 → 服务 → 本机服务 里填写权重目录，或把权重放进权重目录。');
  /* 后端以引擎自己报的为准；voices 家族冷载峰值约 12GB，显存不够时不给 cuda（§3.2-A/C） */
  const order = await backendsFor(found, { needGb: VOICE_CODEC_FAMILIES.has(model.id) ? VOICE_CODEC_GB : 0 });
  if (!order.length) throw new LocalError('engine-failed', '音频引擎没有报告任何可用的后端（cpu / vulkan / cuda）。', '重装引擎，或确认它的运行库完整。');
  /** @type {string[]} */
  const args = ['--task', 'tts', '--family', model.id, '--model', weight.abs, '--backend', order[0],
    '--text', o.text, '--out', o.out, '--out-format', 'pcm16'];
  if (o.voice) args.push('--voice-ref', o.voice);
  if (o.voiceId) args.push('--voice-id', o.voiceId);
  if (o.referenceText) args.push('--reference-text', o.referenceText);
  if (o.language) args.push('--language', o.language);
  if (o.emotion) args.push('--emotion', o.emotion);
  if (typeof o.speed === 'number' && o.speed > 0) args.push('--speaking-rate', String(o.speed));
  if (typeof o.seed === 'number') args.push('--seed', String(Math.trunc(o.seed)));
  const at = args.indexOf('--backend') + 1;
  for (const [i, backend] of order.entries()) {
    args[at] = backend;
    say?.(`audiocpp: ${model.id} on ${backend} (${weight.abs})`);
    const { code, said } = await runCli(found.exe, args, signal);
    if (code === 0) {
      const bytes = sizeOf(o.out);
      if (!bytes) throw new LocalError('engine-failed', `引擎没有写出 ${o.out}：${lastLines(said, 3) || '它没有说话'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: lastLines(said, 8) });
      return { path: o.out, bytes, seconds: wavSeconds(require$readFile(o.out)), backend };
    }
    if (i < order.length - 1 && worthFallback(code, said)) {
      say?.(`audiocpp: ${backend} 没有跑成（exit ${code}），改用 ${order[i + 1]}`);
      continue;
    }
    if (isEngineCrash(code)) throw new LocalError('engine-crashed', CRASHED, '确认本机有支持 Vulkan 的显卡并更新显卡驱动，再试一次。', { detail: lastLines(said) });
    throw new LocalError('engine-failed', `引擎没有做出声音：${lastLines(said, 3) || '它没有说话'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: lastLines(said, 8) });
  }
  throw new LocalError('engine-failed', '音频引擎没有可用的后端。', '重装引擎，或确认它的运行库完整。');
}

/**
 * Read a file's bytes; empty when it cannot be read.
 * @param {string} path
 */
function require$readFile(path) {
  try { return readFileSync(path); } catch { return Buffer.alloc(0); }
}

/**
 * The file the service made, out of its stream of events: the last one that names a file.
 * @param {Response} res
 * @returns {Promise<string>}
 */
async function sseFile(res) {
  const text = await res.text();
  /** @type {string} */
  let found = '';
  for (const chunk of text.split(/\r?\n/)) {
    const line = chunk.trim();
    if (!line.startsWith('data:')) continue;
    const body = line.slice(5).trim();
    if (!body) continue;
    try {
      const payload = JSON.parse(body);
      const name = payload?.file ?? payload?.wav ?? payload?.audio ?? payload?.name;
      if (typeof name === 'string' && name) found = name;
    } catch { /* an event that is not JSON: skipped */ }
  }
  if (!found) {
    /* a service that answered with plain JSON instead of events */
    try {
      const payload = JSON.parse(text);
      const name = payload?.file ?? payload?.wav ?? payload?.audio;
      if (typeof name === 'string') found = name;
    } catch { /* nothing to read: the error below says it */ }
  }
  if (!found) throw new LocalError('engine-failed', 'IndexTTS 2 没有说它把声音放在了哪里。', '看它的日志（它自己的终端）。', { detail: lastLines(text, 4) });
  return found;
}

/**
 * Speech made by IndexTTS 2's own service: the words, spoken in the voice of the sample it is given.
 * @param {{ text: string, out: string, voice: string, language?: string, emotion?: string, seed?: number }} o
 * @param {AbortSignal | undefined} signal @param {((line: string) => void) | undefined} say
 * @returns {Promise<{ path: string, bytes: number, seconds: number | null }>}
 */
async function runIndextts(o, signal, say) {
  const now = await health();
  if (!now.up) {
    throw new LocalError('runtime-missing', `IndexTTS 2 的服务没有回答（${indexttsUrl()}）。`,
      '把它的 Python 运行环境装好并启动服务；地址可以用环境变量 HHAI_INDEXTTS_URL 改。');
  }
  if (!now.loaded) throw new LocalError('model-missing', 'IndexTTS 2 的模型还没有加载。', '等它加载完（或看它的日志），再试一次。');
  const sample = require$readFile(o.voice);
  if (!sample.length) throw new LocalError('sample-bad', '这个音色样本读不出来。', '换一个 5~60 秒、干净的人声样本。');
  const form = new FormData();
  form.set('text', o.text);
  form.set('spk_audio', new Blob([new Uint8Array(sample)], { type: 'audio/wav' }), 'sample.wav');
  if (o.emotion) form.set('emo_text', o.emotion);
  if (o.language) form.set('language', o.language);
  /* 种子：服务在推理前用它设 torch 与 random（IndexTTS 2 的 server.py），同样的种子出同样的声音 */
  if (typeof o.seed === 'number') form.set('seed', String(Math.trunc(o.seed)));
  say?.(`indextts2: ${indexttsUrl()}`);
  let res;
  try { res = await fetch(`${indexttsUrl()}/api/v1/tts`, { method: 'POST', body: form, signal }); }
  catch (e) {
    if (signal?.aborted) throw e;
    throw new LocalError('engine-failed', 'IndexTTS 2 没有接住这次请求。', '看它的日志（它自己的终端），再试一次。', { detail: String(e) });
  }
  if (!res.ok) {
    const said = await res.text().catch(() => '');
    throw new LocalError('engine-failed', `IndexTTS 2 答了 ${res.status}。`, '看它的日志（它自己的终端），再试一次。', { detail: lastLines(said, 4) });
  }
  const name = await sseFile(res);
  const file = name.includes('/') ? name.split('/').pop() ?? name : name;
  let audio;
  try { audio = await fetch(`${indexttsUrl()}/api/v1/audio/${encodeURIComponent(file)}`, { signal }); }
  catch (e) {
    if (signal?.aborted) throw e;
    throw new LocalError('engine-failed', 'IndexTTS 2 做出了声音，但取不回来。', '看它的日志（它自己的终端），再试一次。', { detail: String(e) });
  }
  if (!audio.ok) {
    const said = await audio.text().catch(() => '');
    throw new LocalError('engine-failed', `IndexTTS 2 做出了声音，但取不回来（${audio.status}）。`, '看它的日志（它自己的终端），再试一次。', { detail: lastLines(said, 4) });
  }
  const bytes = Buffer.from(await audio.arrayBuffer());
  mkdirSync(dirname(o.out), { recursive: true });
  writeFileSync(o.out, bytes);
  return { path: o.out, bytes: bytes.length, seconds: wavSeconds(bytes) };
}

/**
 * Speech made on this computer: the words read aloud. The engine that makes it is chosen here, and nothing else in
 * the package names one.
 * @param {{
 *   text: string, out: string, model?: string, voice?: string, voiceId?: string, referenceText?: string,
 *   language?: string, emotion?: string, speed?: number, seed?: number, weights?: string, family?: string,
 *   signal?: AbortSignal, say?: (line: string) => void,
 * }} o
 * @returns {Promise<{ path: string, bytes: number, seconds: number | null, engine: string, model: string, backend?: string }>}
 */
export async function speak(o) {
  const text = String(o.text ?? '').trim();
  if (!text) throw new LocalError('bad-request', '这次没有要读的文字。', '写下要读的那句话，再试一次。');
  const model = await modelFor('tts', o);
  /* 有的模型要参考音频的转写文本：给了音频却没给文本，要说清是哪一样缺了 */
  if (model.referenceText === 'required' && o.voice && !o.referenceText) {
    throw new LocalError('bad-request', `${model.name} 需要参考音频里说的内容。`, '把这段录音说的那句话写下来，一起传上来。');
  }
  mkdirSync(dirname(o.out), { recursive: true });
  try {
    const made = model.engine === 'indextts2'
      ? await runIndextts({ text, out: o.out, voice: o.voice ?? '', ...(o.language ? { language: o.language } : {}), ...(o.emotion ? { emotion: o.emotion } : {}), ...(typeof o.seed === 'number' ? { seed: o.seed } : {}) }, o.signal, o.say)
      : await runAudiocpp(model, {
        text, out: o.out,
        ...(o.voice ? { voice: o.voice } : {}),
        ...(o.voiceId ? { voiceId: o.voiceId } : {}),
        ...(o.referenceText ? { referenceText: o.referenceText } : {}),
        ...(o.language ? { language: o.language } : {}),
        ...(o.emotion ? { emotion: o.emotion } : {}),
        ...(typeof o.speed === 'number' ? { speed: o.speed } : {}),
        ...(typeof o.seed === 'number' ? { seed: o.seed } : {}),
        ...(typeof o.weights === 'string' && o.weights ? { weights: o.weights } : {}),
      }, o.signal, o.say);
    return { ...made, engine: model.engine, model: model.id };
  } catch (e) {
    /* a run that was stopped leaves nothing half-made behind */
    rmSync(o.out, { force: true });
    throw e;
  }
}

/**
 * A voice made from a sample of one: the sample kept, and what the engine made of it (a profile, when it makes one).
 * @param {{
 *   sample: string, out?: string, model?: string, text?: string, referenceText?: string, weights?: string, family?: string,
 *   signal?: AbortSignal, say?: (line: string) => void,
 * }} o
 * @returns {Promise<{ path: string, bytes: number, engine: string, model: string, profile: string | null, backend?: string }>}
 */
export async function cloneVoice(o) {
  const model = await modelFor('clon', o);
  const bytes = sizeOf(o.sample);
  if (!bytes) throw new LocalError('sample-bad', '这个音色样本读不出来。', '换一个 5~60 秒、干净的人声样本。');
  /* 有的模型要参考音频的转写文本（zipvoice 就是）：说清是缺文本，不是缺音频 */
  if (model.referenceText === 'required' && !o.referenceText) {
    throw new LocalError('bad-request', `${model.name} 需要参考音频里说的内容。`, '把这段录音说的那句话写下来，一起传上来。');
  }
  if (model.engine === 'indextts2') {
    /* this service keeps no profile of its own: a voice is the sample it speaks from */
    const now = await health();
    if (!now.up) {
      throw new LocalError('runtime-missing', `IndexTTS 2 的服务没有回答（${indexttsUrl()}）。`,
        '把它的 Python 运行环境装好并启动服务；地址可以用环境变量 HHAI_INDEXTTS_URL 改。');
    }
    o.say?.(`indextts2: the voice is its sample (${o.sample})`);
    return { path: o.sample, bytes, engine: model.engine, model: model.id, profile: null };
  }
  const found = audiocppEngine();
  if (!found) throw new LocalError('engine-missing', '本机没有装音频引擎（audio.cpp）。', '安装它，或用环境变量 HHAI_AUDIOCPP_DIR 指向它所在的目录。');
  /* 显式权重（文件夹模型，v04 §4.4.3）：存在就直接喂引擎，跳过权重链发现 */
  const weight = typeof o.weights === 'string' && o.weights && existsSync(o.weights)
    ? { abs: o.weights, rel: '', family: model.id, bytes: sizeOf(o.weights) }
    : weightFor(model.id) ?? familyWeights(model.id);
  if (!weight) throw new LocalError('weights-missing', `本机没有找到 ${model.id} 的权重文件。`, '到 设置 → 服务 → 本机服务 里填写权重目录，或把权重放进权重目录。');
  const out = o.out ?? `${o.sample}.profile`;
  mkdirSync(dirname(out), { recursive: true });
  /* 待实测: audio.cpp's own help says `--task clon` takes `--voice-ref` (a sample of the voice); `--source-audio` and
     `--target-voice` are spoken of for the conversion task. No cloning weights are on this computer to try it with, so
     this mapping follows the help, and the engine's own words are what is said when it takes it differently. */
  const order = await backendsFor(found, { needGb: VOICE_CODEC_FAMILIES.has(model.id) ? VOICE_CODEC_GB : 0 });
  if (!order.length) throw new LocalError('engine-failed', '音频引擎没有报告任何可用的后端（cpu / vulkan / cuda）。', '重装引擎，或确认它的运行库完整。');
  const args = ['--task', 'clon', '--family', model.id, '--model', weight.abs, '--backend', order[0],
    '--voice-ref', o.sample, '--out', out];
  /* 引擎的 clon 要先拿一段文本 prepare（MOSS 实测：缺 text 直接报 prepare() requires text，出不了档）。
     调用方没给就补中性句：建档只要求能执行，不要求这句话是用户写的。 */
  args.push('--text', String(o.text ?? '').trim() || CLONE_TEXT);
  if (o.referenceText) args.push('--reference-text', o.referenceText);
  const at = args.indexOf('--backend') + 1;
  for (const [i, backend] of order.entries()) {
    args[at] = backend;
    o.say?.(`audiocpp: ${model.id} on ${backend} (${weight.abs})`);
    const { code, said } = await runCli(found.exe, args, o.signal);
    if (code === 0) {
      const made = sizeOf(out);
      if (!made) throw new LocalError('engine-failed', `音色复刻没有做出东西：${lastLines(said, 3) || '引擎没有说话'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: lastLines(said, 8) });
      return { path: out, bytes: made, engine: model.engine, model: model.id, profile: out, backend };
    }
    if (i < order.length - 1 && worthFallback(code, said)) {
      o.say?.(`audiocpp: ${backend} 没有跑成（exit ${code}），改用 ${order[i + 1]}`);
      continue;
    }
    if (isEngineCrash(code)) throw new LocalError('engine-crashed', CRASHED, '确认本机有支持 Vulkan 的显卡并更新显卡驱动，再试一次。', { detail: lastLines(said) });
    throw new LocalError('engine-failed', `音色复刻没有做成：${lastLines(said, 3) || '引擎没有说话'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: lastLines(said, 8) });
  }
  throw new LocalError('engine-failed', '音频引擎没有可用的后端。', '重装引擎，或确认它的运行库完整。');
}
