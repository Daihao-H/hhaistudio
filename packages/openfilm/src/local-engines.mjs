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
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { LocalError, lastLines } from './local-errors.mjs';
import { engine as audiocppEngine, familyWeights, weightFor } from './local-weights.mjs';

/** Exit status of an access violation (0xC0000005): the model does not run on this build. */
const ACCESS_VIOLATION = 3221225477;
/** How much of the engine's own words is kept, its last part. */
const MAX_SAID = 256 * 1024;
/** How long the service is given to answer before it is taken for not running. */
const PROBE_MS = 2500;
/** How long a probe is believed, so that a page does not ask again and again. */
const PROBE_TTL_MS = 15_000;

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
 * @typedef {{ id: string, name: string, engine: 'indextts2' | 'audiocpp', kinds: ('tts' | 'clon')[], weights: boolean, referenceText?: 'required' | 'optional' | 'none' }} VoiceModel
 */
export const MODELS = /** @type {VoiceModel[]} */ ([
  { id: 'indextts2', name: 'IndexTTS 2', engine: 'indextts2', kinds: ['tts', 'clon'], weights: false },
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
  const value = await indexttsHealth();
  probe = { at: Date.now(), value };
  return value;
}

/**
 * The service's last answer forgotten: what a test needs when it starts or stops the service.
 */
export function forgetHealth() {
  probe = { at: 0, value: { up: false, loaded: false } };
}

/**
 * Whether a model can run here now, and the sentence that says why it cannot, with what to do about it.
 * @param {VoiceModel} model @param {'tts' | 'clon'} kind
 * @returns {Promise<{ available: boolean, code?: string, reason?: string, action?: string }>}
 */
async function availability(model, kind) {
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
  /* 引擎自己的清单说了算：这个加载器在不在、能不能做这件事 */
  const able = await loaderCan(model.id, kind);
  if (able === false) return {
    available: false, code: 'model-missing',
    reason: `引擎里没有 ${model.id} 这个模型（或者它做不了${kind === 'tts' ? '朗读' : '音色复刻'}）。`,
    action: '换一个模型家族，或更新引擎。',
  };
  if (model.weights && !weightFor(model.id) && !familyWeights(model.id)) return {
    available: false, code: 'weights-missing',
    reason: `本机没有找到 ${model.id} 的权重文件。`,
    action: '到 设置 → 服务 → 本机服务 里填写权重目录，或把权重放进权重目录。',
  };
  return { available: true };
}

/**
 * Every model of `kind` (or of every kind), with whether it can run here now: what a person sees in Settings.
 * @param {'tts' | 'clon'} [kind]
 * @returns {Promise<{ id: string, name: string, engine: string, kinds: string[], available: boolean, code?: string, reason?: string }[]>}
 */
export async function voiceModels(kind) {
  const models = MODELS.filter((m) => (kind ? m.kinds.includes(kind) : true));
  return Promise.all(models.map(async (m) => {
    const now = await availability(m, kind ?? m.kinds[0]);
    return { id: m.id, name: m.name, engine: m.engine, kinds: m.kinds, available: now.available, ...(now.code ? { code: now.code } : {}), ...(now.reason ? { reason: now.reason } : {}) };
  }));
}

/**
 * The model that does `kind` here now: the one asked for when it can, else the first that can.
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
  for (const model of models) {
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
 * @param {VoiceModel} model @param {{ text: string, out: string, voice?: string, voiceId?: string, referenceText?: string, language?: string, emotion?: string, speed?: number, seed?: number }} o
 * @param {AbortSignal | undefined} signal @param {((line: string) => void) | undefined} say
 * @returns {Promise<{ path: string, bytes: number, seconds: number | null }>}
 */
async function runAudiocpp(model, o, signal, say) {
  const found = audiocppEngine();
  if (!found) throw new LocalError('engine-missing', '本机没有装音频引擎（audio.cpp）。', '安装它，或用环境变量 HHAI_AUDIOCPP_DIR 指向它所在的目录。');
  const weight = weightFor(model.id) ?? familyWeights(model.id);
  if (!weight) throw new LocalError('weights-missing', `本机没有找到 ${model.id} 的权重文件。`, '到 设置 → 服务 → 本机服务 里填写权重目录，或把权重放进权重目录。');
  /** @type {string[]} */
  const args = ['--task', 'tts', '--family', model.id, '--model', weight.abs, '--backend', found.backend,
    '--text', o.text, '--out', o.out, '--out-format', 'pcm16'];
  if (o.voice) args.push('--voice-ref', o.voice);
  if (o.voiceId) args.push('--voice-id', o.voiceId);
  if (o.referenceText) args.push('--reference-text', o.referenceText);
  if (o.language) args.push('--language', o.language);
  if (o.emotion) args.push('--emotion', o.emotion);
  if (typeof o.speed === 'number' && o.speed > 0) args.push('--speaking-rate', String(o.speed));
  if (typeof o.seed === 'number') args.push('--seed', String(Math.trunc(o.seed)));
  say?.(`audiocpp: ${model.id} on ${found.backend} (${weight.abs})`);
  const { code, said } = await runCli(found.exe, args, signal);
  if (code === ACCESS_VIOLATION) throw new LocalError('engine-crashed', '这个模型在当前引擎上跑不起来（引擎崩溃）。', '换用 CUDA 版引擎，或改用别的模型家族。', { detail: lastLines(said) });
  if (code !== 0) throw new LocalError('engine-failed', `引擎没有做出声音：${lastLines(said, 3) || '它没有说话'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: lastLines(said, 8) });
  const bytes = sizeOf(o.out);
  if (!bytes) throw new LocalError('engine-failed', `引擎没有写出 ${o.out}：${lastLines(said, 3) || '它没有说话'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: lastLines(said, 8) });
  return { path: o.out, bytes, seconds: wavSeconds(require$readFile(o.out)) };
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
 * @param {{ text: string, out: string, voice: string, language?: string, emotion?: string }} o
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
 *   language?: string, emotion?: string, speed?: number, seed?: number, signal?: AbortSignal, say?: (line: string) => void,
 * }} o
 * @returns {Promise<{ path: string, bytes: number, seconds: number | null, engine: string, model: string }>}
 */
export async function speak(o) {
  const text = String(o.text ?? '').trim();
  if (!text) throw new LocalError('bad-request', '这次没有要读的文字。', '写下要读的那句话，再试一次。');
  const model = await pickModel('tts', o.model);
  /* 有的模型要参考音频的转写文本：给了音频却没给文本，要说清是哪一样缺了 */
  if (model.referenceText === 'required' && o.voice && !o.referenceText) {
    throw new LocalError('bad-request', `${model.name} 需要参考音频里说的内容。`, '把这段录音说的那句话写下来，一起传上来。');
  }
  mkdirSync(dirname(o.out), { recursive: true });
  try {
    const made = model.engine === 'indextts2'
      ? await runIndextts({ text, out: o.out, voice: o.voice ?? '', ...(o.language ? { language: o.language } : {}), ...(o.emotion ? { emotion: o.emotion } : {}) }, o.signal, o.say)
      : await runAudiocpp(model, {
        text, out: o.out,
        ...(o.voice ? { voice: o.voice } : {}),
        ...(o.voiceId ? { voiceId: o.voiceId } : {}),
        ...(o.referenceText ? { referenceText: o.referenceText } : {}),
        ...(o.language ? { language: o.language } : {}),
        ...(o.emotion ? { emotion: o.emotion } : {}),
        ...(typeof o.speed === 'number' ? { speed: o.speed } : {}),
        ...(typeof o.seed === 'number' ? { seed: o.seed } : {}),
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
 *   sample: string, out?: string, model?: string, referenceText?: string, signal?: AbortSignal, say?: (line: string) => void,
 * }} o
 * @returns {Promise<{ path: string, bytes: number, engine: string, model: string, profile: string | null }>}
 */
export async function cloneVoice(o) {
  const model = await pickModel('clon', o.model);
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
  const weight = weightFor(model.id) ?? familyWeights(model.id);
  if (!weight) throw new LocalError('weights-missing', `本机没有找到 ${model.id} 的权重文件。`, '到 设置 → 服务 → 本机服务 里填写权重目录，或把权重放进权重目录。');
  const out = o.out ?? `${o.sample}.profile`;
  mkdirSync(dirname(out), { recursive: true });
  /* 待实测: audio.cpp's own help says `--task clon` takes `--voice-ref` (a sample of the voice); `--source-audio` and
     `--target-voice` are spoken of for the conversion task. No cloning weights are on this computer to try it with, so
     this mapping follows the help, and the engine's own words are what is said when it takes it differently. */
  const args = ['--task', 'clon', '--family', model.id, '--model', weight.abs, '--backend', found.backend,
    '--voice-ref', o.sample, '--out', out];
  if (o.referenceText) args.push('--reference-text', o.referenceText);
  o.say?.(`audiocpp: ${model.id} on ${found.backend} (${weight.abs})`);
  const { code, said } = await runCli(found.exe, args, o.signal);
  if (code === ACCESS_VIOLATION) throw new LocalError('engine-crashed', '这个模型在当前引擎上跑不起来（引擎崩溃）。', '换用 CUDA 版引擎，或改用别的模型家族。', { detail: lastLines(said) });
  if (code !== 0) throw new LocalError('engine-failed', `音色复刻没有做成：${lastLines(said, 3) || '引擎没有说话'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: lastLines(said, 8) });
  const made = sizeOf(out);
  if (!made) throw new LocalError('engine-failed', `音色复刻没有做出东西：${lastLines(said, 3) || '引擎没有说话'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: lastLines(said, 8) });
  return { path: out, bytes: made, engine: model.engine, model: model.id, profile: out };
}
