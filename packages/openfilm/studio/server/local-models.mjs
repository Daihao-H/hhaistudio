// @ts-check
/**
 * The models that run on this computer: Settings → Services → Local services. Each is fetched from OpenFilm's published
 * library, checked, and kept in the library's cache for every OpenFilm here (src/local-models.mjs); nothing it is given
 * leaves the computer, and it costs nothing. A model is installed or not, and an installed one on or off (off: kept,
 * not used).
 *
 *   GET    /api/local-models                every model, with where it stands (shown)
 *   GET    /api/local-models/voices        the voice engines on this computer, and whether they can run now
 *   POST   /api/local-models/generate       { folder, verb, prompt, seconds, out? } → a sound effect or music, made here
 *   POST   /api/local-models/generate/cancel { taskId } → the run that is going on is stopped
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
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILM_FILE } from '../../src/film-doc.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { GetError, VERBS, runGet } from './get.mjs';
import { modelBuiltIn, modelBytesHere, modelEntries, modelEntry, modelFailed, modelFetching, modelOn, modelReady, removeModel, setModelOn } from '../../src/local-models.mjs';
import { DEFAULT_MODEL_ROOT, externalModels } from '../../src/local-weights.mjs';
import { familyOf, scanLibrary } from './sfx-weights.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { localModelsChanged } from './providers/index.mjs';
import { landing } from './providers/common.mjs';
import { inside } from './files.mjs';
import { saveFile } from './saved.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';
import { logRun } from '../../src/local-log.mjs';
import { voiceModels } from '../../src/local-engines.mjs';
import { checkSample, saveVoice, voiceSamplePath, wavSeconds } from '../../src/local-voices.mjs';
import { prepareSample, SAMPLE_RULES } from '../../src/audio-sample.mjs';
import { cleanWorkDir, makeWorkDir, workRoot } from '../../src/audio-work.mjs';
import { ffmpeg } from '../../src/shared.mjs';

/**
 * What a model is, for its page: what it is for (`kind`), who made it and where they publish it, its license, and
 * about how much memory it takes while it runs (measured).
 * @typedef {{ kind: 'asr' | 'cutout' | 'music' | 'sfx' | 'tts' | 'clon', name: string, by: string, site: string, license: string, memoryMb: number }} About
 */

/**
 * A model file found in the person's model folders (v04): named by where it is (`scan:` + the URL-encoded absolute
 * path), classified by family into a use (music/sfx), and run from where it is — never moved, never copied.
 * @typedef {{ id: string, kind: 'music' | 'sfx', family: string, name: string, folder: string, rel: string, bytes: number }} ScanModel
 */

/** @type {Record<string, About>} */
const ABOUT = {
  'whisper-small': { kind: 'asr', name: 'Whisper Small', by: 'OpenAI', site: 'github.com/openai/whisper', license: 'MIT', memoryMb: 1800 },
  'whisper-large-v3-turbo': { kind: 'asr', name: 'Whisper Large v3 Turbo', by: 'OpenAI', site: 'github.com/openai/whisper', license: 'MIT', memoryMb: 2400 },
  'birefnet-lite': { kind: 'cutout', name: 'BiRefNet Lite', by: 'Nankai University', site: 'github.com/ZhengPeng7/BiRefNet', license: 'MIT', memoryMb: 2600 },
  'ace-step-1.5-turbo': { kind: 'music', name: 'ACE-Step 1.5 Turbo', by: 'ACE-Step', site: 'github.com/ace-step', license: 'Apache-2.0', memoryMb: 2600 },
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
  return out;
}

/** Every model, as Settings shows it. */
export function localModels() {
  return modelEntries().filter((m) => ABOUT[m.id]).map((m) => {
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
}

/** A name of its own for what is made now: `sfx-20261116-1530`. */
function stamp() {
  const now = new Date();
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
}

/** A name of its own for a run: `task-20261117-142530-a1b2`. */
function taskName() {
  return `task-${stamp()}-${Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0')}`;
}

/** The runs going on now, by their task id, so that one of them can be stopped. */
const running = new Map();

/** How long each kind may take, in seconds. */
const TIME_LIMIT = { tts: 300, clon: 180, sfx: 300, music: 300 };

/**
 * The status a failure is answered with: what could be done about it, not what went wrong inside.
 * @param {string} code
 */
const STATUS = /** @type {Record<string, number>} */ ({
  'model-missing': 424, 'weights-missing': 424, 'engine-missing': 424, 'runtime-missing': 424,
  'engine-crashed': 424, 'out-of-memory': 424, 'engine-failed': 500,
  'voice-missing': 400, 'sample-bad': 400, 'bad-request': 400,
  'timeout': 504, 'cancelled': 408,
});

/**
 * A failure as the API answers it: one line in Chinese, and what to do next. The engine's own words stay in the log.
 * @param {unknown} e
 */
export function answer(e) {
  if (e instanceof HttpError) return e;
  const err = explain(e);
  return new HttpError(STATUS[err.code] ?? 500, err.message, { code: err.code, action: err.action });
}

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
    execFile(process.execPath, [RUN, ...args], { signal, maxBuffer: 64 << 20, windowsHide: true }, (e, stdout, stderr) => {
      const line = String(stdout).trim().split('\n').at(-1) ?? '';
      let out = null;
      try { out = JSON.parse(line); } catch { /* it died before it said */ }
      if (out && !out.error) done(out);
      else {
        const said = String(stderr ?? '').trim().split('\n').filter(Boolean).slice(-2).join(' ');
        fail(new Error(out?.error ?? (signal.aborted ? 'stopped' : (said || `the model stopped: ${e?.message ?? 'no answer'}`))));
      }
    });
  });
}

/**
 * A sound effect or music made here, by Local services: the same run `get sfx` makes (get.mjs `runGet`), landed in the
 * project by it, and then kept in the person's Saved library.
 *
 * The contract (§4.3): { folder, verb: 'sfx' | 'music' | 'tts' | 'clon', mode?, prompt?, text?, referenceAudio?,
 * seconds?, out?, model?, seed?, lyrics?, style?, steps?, emotion?, voiceId?, repaint? }
 *
 * **The mode says what is needed, and the check follows the mode, not the verb** (§4.4): 生成要文字，复刻/续写/转风格要
 * 参考音频（不要参考文本 —— 零样本克隆不需要）。缺哪一样，说哪一样。
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res
 */
async function generateRoute(req, res) {
  const body = /** @type {Record<string, unknown> | null} */ (await readJson(req));
  const verb = body?.verb;
  if (verb !== 'sfx' && verb !== 'music' && verb !== 'tts' && verb !== 'clon') throw new HttpError(400, "verb: 'sfx', 'music', 'tts' or 'clon'");
  const root = resolve(String(body?.folder ?? ''));
  if (!(await stat(join(root, FILM_FILE)).catch(() => null))?.isFile()) throw new HttpError(400, `${root} is not a project: it needs ${FILM_FILE}.`);
  if (verb === 'tts' || verb === 'clon') return voiceRoute(req, res, body ?? {}, root, verb);
  const task = taskName();
  const mode = modeOf(body, verb);
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) throw new HttpError(400, 'prompt: what to make.');
  const out = typeof body?.out === 'string' && body.out.trim() ? body.out.trim() : `${verb}-${stamp()}`;
  const path = landing(verb === 'sfx' ? 'audio/sfx' : 'audio/music', out, 'wav');
  const seconds = body?.seconds === undefined || body?.seconds === null || body.seconds === '' ? null : Number(body.seconds);
  if (seconds !== null && !Number.isFinite(seconds)) throw new HttpError(400, 'seconds: a number');
  /* what get.mjs has a flag for: what it does not know of would be refused before a provider runs */
  const takes = (/** @type {string} */ flag) => flag in VERBS[verb].options;
  /* 数字一律 String() 后再进 checkArgs（它只收字符串）；空白串/NaN/非有限数不透传。上限 64 与 VERBS 声明一致 */
  const stepsNum = Number(body?.steps);
  const seedNum = Number(body?.seed);
  /** @type {Record<string, unknown>} */
  const asked = {
    prompt,
    out,
    ...(seconds === null ? {} : { sec: String(seconds) }),        // 现状：数字→字符串的先例就在上一行
    ...(Number.isFinite(seedNum) && takes('seed') ? { seed: String(Math.trunc(seedNum)) } : {}),
    ...(body?.lyrics && takes('lyrics') ? { lyrics: body.lyrics } : {}),
    ...(body?.style && takes('style') ? { style: body.style } : {}),
    ...(Number.isFinite(stepsNum) && stepsNum >= 1 && takes('steps')
      ? { steps: String(Math.min(64, Math.round(stepsNum))) } : {}),
    ...(mode !== 'generate' ? { mode } : {}),
  };
  /* 文件夹模型（scan: 前缀，v04 §4.4.3）：开跑前先验权重还在、家族在白名单 —— 不在了就在这里说清（424），
     而不是让引擎开跑之后才失败；family/weights 由 providers/local.mjs 注入 extra 透传给 local-run。 */
  const model = typeof body?.model === 'string' ? body.model.trim() : '';
  if (model.startsWith('scan:')) {
    const abs = scanAbs(model);
    if (!(await stat(abs).catch(() => null))?.isFile()) {
      throw answer(new LocalError('model-missing', `模型文件已不在：${scanName(abs)}，请重新选择。`, '在模型下拉里另选一个，或把权重文件放回原处。'));
    }
    if (!(familyOf(abs) in SCAN_FAMILIES)) throw new HttpError(400, '这个文件不是可用的音乐/音效模型。', { code: 'bad-request', action: '在模型下拉里另选一个。' });
  }
  /* the page gone (the request closed): the run stops with it */
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  running.set(task, controller);
  const started = Date.now();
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
    text = await runGet(root, verb, asked, { via: 'local', ...(typeof body?.model === 'string' && body.model ? { model: body.model } : {}), yes: true, signal: controller.signal });
    route = String(asked.mode ?? 'generate');
  } catch (e) {
    if (controller.signal.aborted) return;
    const http = humanError(e);
    logRun({ task, verb, ok: false, ms: Date.now() - started, params: { prompt: prompt.slice(0, 80), seconds, mode }, code: /** @type {any} */ (http.extra)?.code, error: http.message });
    throw http;
  } finally {
    running.delete(task);
    cleanWorkDir(work, { root: workRoot() });
  }
  /* kept in the person's own library too; not kept, the film still has it */
  let saved = null;
  try { saved = await saveFile(root, path, { into: 'saved/generated' }); } catch { /* Saved is not the film: it stays in the project */ }
  logRun({ task, verb, ok: true, ms: Date.now() - started, path, params: { prompt: prompt.slice(0, 80), seconds, mode } });
  json(res, 200, { ok: true, taskId: task, path, ...(saved ? { saved } : {}), text, durationMs: Date.now() - started, route, ...(warnings.length ? { warnings } : {}) });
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
 * @typedef {{ path: string, bytes: number, engine: string, model: string, text?: string, seconds?: number | null, voice?: Record<string, unknown> }} Made
 */

/**
 * Speech or a voice, made here: the engines that speak and clone voices on this computer (src/local-engines.mjs),
 * in a process of their own, landed in the project and kept in the person's Saved library.
 * body: { folder, verb: 'tts' | 'clon', text?, voice?, reference?, out?, model?, language?, emotion?, speed?, seed?, name? }
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res
 * @param {Record<string, unknown>} body @param {string} root @param {'tts' | 'clon'} verb
 */
async function voiceRoute(req, res, body, root, verb) {
  const task = taskName();
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  running.set(task, controller);
  const started = Date.now();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, TIME_LIMIT[verb] * 1000);
  const tmp = await mkdtemp(join(tmpdir(), 'openfilm-voice-'));
  /** @type {Record<string, unknown>} */
  const params = {};
  try {
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    const made = verb === 'tts'
      ? await speakRun(body, root, model, tmp, controller.signal, params)
      : await cloneRun(body, root, model, tmp, controller.signal, params);
    /* kept in the person's own library too; not kept, the film still has it */
    let saved = null;
    try { saved = await saveFile(root, made.path, { into: 'saved/generated' }); } catch { /* Saved is not the film: it stays in the project */ }
    logRun({ task, verb, ok: true, ms: Date.now() - started, engine: made.engine, model: made.model, path: made.path, bytes: made.bytes, params });
    json(res, 200, {
      ok: true, taskId: task, engine: made.engine, model: made.model, path: made.path, ...(saved ? { saved } : {}),
      ...(made.text ? { text: made.text } : {}), ...(made.seconds === null || made.seconds === undefined ? {} : { seconds: made.seconds }),
      ...(made.voice ? { voice: made.voice } : {}), params,
    });
  } catch (e) {
    if (timedOut) {
      const err = new LocalError('timeout', '这次做得太久了，已经停下。', '把要读的文字调短一些，或换一个更快的引擎。');
      logRun({ task, verb, ok: false, ms: Date.now() - started, code: err.code, error: err.message, params });
      throw answer(err);
    }
    if (controller.signal.aborted) {
      const err = new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
      logRun({ task, verb, ok: false, ms: Date.now() - started, code: err.code, params });
      throw answer(err);
    }
    const http = answer(e);
    logRun({ task, verb, ok: false, ms: Date.now() - started, code: /** @type {any} */ (http.extra)?.code, error: http.message, params });
    throw http;
  } finally {
    clearTimeout(timer);
    running.delete(task);
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Speech made here: the words, read aloud in the voice that was asked for.
 * @param {Record<string, unknown>} body @param {string} root @param {string} model @param {string} tmp @param {AbortSignal} signal @param {Record<string, unknown>} params
 * @returns {Promise<Made>}
 */
async function speakRun(body, root, model, tmp, signal, params) {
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
    ...(language ? { language } : {}), ...(emotion ? { emotion } : {}),
    ...(Number.isFinite(speed) && speed > 0 ? { speed } : {}),
    ...(Number.isFinite(seed) ? { seed } : {}),
  };
  const made = /** @type {{ path: string, bytes: number, engine: string, model: string, seconds: number | null }} */ (await runLocal(['tts', model, text, out, JSON.stringify(options)], signal));
  const bytes = await readFile(out);
  const path = landing('audio/vo', typeof body.out === 'string' && body.out.trim() ? body.out.trim() : `vo-${stamp()}`, 'wav');
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), bytes);
  return { path, bytes: bytes.length, engine: made.engine, model: made.model, text, seconds: made.seconds ?? wavSeconds(bytes) };
}

/**
 * A voice made here: a sample of one, kept in the person's voice library.
 * @param {Record<string, unknown>} body @param {string} root @param {string} model @param {string} tmp @param {AbortSignal} signal @param {Record<string, unknown>} params
 * @returns {Promise<Made>}
 */
async function cloneRun(body, root, model, tmp, signal, params) {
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
  Object.assign(params, { name, seconds, ...(source ? { reference: source } : {}) });
  const made = /** @type {{ path: string, bytes: number, engine: string, model: string }} */ (await runLocal(['clon', model, sample, join(tmp, 'profile.bin'), '{}'], signal));
  /* what the engine made of the sample, when it makes one (a service that keeps none has none) */
  const profile = made.path === sample ? null : { name: 'profile.bin', bytes: await readFile(made.path) };
  const voice = await saveVoice({ name: name || `voice-${stamp()}`, sample: wav, seconds, engine: made.engine, model: made.model, profile });
  const path = landing('audio/voices', typeof body.out === 'string' && body.out.trim() ? body.out.trim() : `voice-${stamp()}`, 'wav');
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), wav);
  return { path, bytes: wav.length, engine: made.engine, model: made.model, seconds, voice };
}

/**
 * A run that is going on, stopped: `{ taskId }`.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res
 */
async function cancelRoute(req, res) {
  const { taskId } = /** @type {{ taskId?: unknown }} */ (await readJson(req) ?? {});
  const controller = typeof taskId === 'string' ? running.get(taskId) : null;
  if (!controller) throw new HttpError(404, 'no such run');
  controller.abort();
  json(res, 200, { ok: true, taskId });
}

/* ── 模型根目录（v04 F-201）：扫描、添加、选中 —— 全部幂等，同一请求重复执行结果一致 ── */

/** 分组 B 只收录的家族 → 用途（与生成面板的两个 verb 对齐）；其余家族不收录（TTS/克隆走 local-engines 通道）。 */
const SCAN_FAMILIES = /** @type {Record<string, 'music' | 'sfx'>} */ ({ ace_step: 'music', stable_audio: 'sfx', yue2: 'music' });
/** 单目录收录上限：scanLibrary 是同步整树遍历，截断防大目录拖住事件循环。 */
const SCAN_LIMIT = 500;

/** The absolute path a scan id names. @param {string} id */
const scanAbs = (id) => decodeURIComponent(String(id).slice('scan:'.length));

/** A weight file's name, without its extension. @param {string} abs */
const scanName = (abs) => basename(abs, extname(abs));

/**
 * 扫描一个目录（§4.4.1 唯一口径）：scanLibrary 取文件 → familyOf 认家族 → 白名单过滤 → 单目录 500 条截断。
 * 目录不存在/不可读由 scanLibrary 计 0 条，不报错。
 * @param {string} dir @returns {{ path: string, family: string, bytes: number }[]}
 */
function scanFolder(dir) {
  return scanLibrary(dir).filter((one) => one.family in SCAN_FAMILIES).slice(0, SCAN_LIMIT);
}

/**
 * 分组 B 的模型：根目录在前、添加的文件夹在后，逐个按 §4.4.1 扫描。与 externalModels 已认领的权重同 abs 的不进
 * （不出现「已下载」和「本地文件夹」双条目）；跨目录同 abs 只出一条（先到先得，即根目录优先）。
 * @returns {ScanModel[]}
 */
function scanModels() {
  const prefs = readPrefs();
  const roots = [prefs.modelRoot ?? DEFAULT_MODEL_ROOT, ...prefs.modelFolders];
  const claimed = new Set(externalModels().flatMap((m) => m.files.map((f) => f.path)));
  /** @type {Map<string, ScanModel>} */
  const seen = new Map();
  for (const dir of roots) {
    for (const one of scanFolder(dir)) {
      const abs = join(dir, ...one.path.split('/'));
      if (claimed.has(abs) || seen.has(abs)) continue;
      seen.set(abs, {
        id: `scan:${encodeURIComponent(abs)}`,
        kind: /** @type {'music' | 'sfx'} */ (SCAN_FAMILIES[one.family]),
        family: one.family,
        name: scanName(abs),
        folder: dir,
        rel: one.path,
        bytes: one.bytes,
      });
    }
  }
  return [...seen.values()];
}

/**
 * API-040 的全量。选中的模型文件已不在 → 写回 null 并带 selectedLost（重启回落提示的触发源）。
 * @returns {Promise<Record<string, unknown>>}
 */
async function foldersState() {
  const prefs = readPrefs();
  const root = prefs.modelRoot ?? DEFAULT_MODEL_ROOT;
  const selected = prefs.modelChoice;
  let lost = false;
  if (selected && !(await stat(scanAbs(selected)).catch(() => null))?.isFile()) {
    writePrefs({ modelChoice: null });
    lost = true;
  }
  const at = await stat(root).catch(() => null);
  return {
    root,
    folders: prefs.modelFolders,
    models: scanModels(),
    selected: lost ? null : selected,
    ...(lost ? { selectedLost: true } : {}),
    rootExists: at?.isDirectory() === true,
  };
}

/** 「路径无效」的统一 400（改根目录 / 添加文件夹共用一句）。 */
const badPath = () => new HttpError(400, '路径无效，请重新选择', { code: 'bad-request', action: '选一个本机磁盘上的文件夹。' });

/**
 * The model folders APIs (API-040~044, v04 §4.4.2): the root, the folders added to it, and the model chosen out of
 * what they hold. @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
async function foldersRoute(req, res, parts) {
  if (!parts.length && req.method === 'GET') return json(res, 200, await foldersState());

  /* API-041 改根目录：null 恢复出厂默认；不校验存在性 —— 不存在的根目录合法，只是扫出 0 条 */
  if (parts.length === 1 && parts[0] === 'root' && req.method === 'PUT') {
    const { path } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
    if (path !== null && (typeof path !== 'string' || !isAbsolute(path))) throw badPath();
    writePrefs({ modelRoot: path === null ? null : resolve(path) });
    return json(res, 200, await foldersState());
  }

  /* API-042 添加文件夹：绝对路径 + 存在 + 是目录（拒绝 UNC 网络盘），非重复，扫得出模型 —— 三者都过才入列 */
  if (!parts.length && req.method === 'POST') {
    const { path } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
    if (typeof path !== 'string' || !isAbsolute(path) || path.length > 4096 || path.startsWith('\\\\')
      || !(await stat(path).catch(() => null))?.isDirectory()) throw badPath();
    const one = resolve(path);
    const prefs = readPrefs();
    const root = prefs.modelRoot ?? DEFAULT_MODEL_ROOT;
    const taken = [root, ...prefs.modelFolders].map((p) => resolve(p).toLowerCase());
    if (taken.includes(one.toLowerCase())) throw new HttpError(400, '该文件夹已在列表中', { code: 'duplicate', action: '不用再加，列表里已经有了。' });
    if (!scanFolder(one).length) throw new HttpError(400, '该文件夹不含可用模型', { code: 'folder-empty', action: '把音乐/音效模型（GGUF 等）放进这个文件夹，或换一个。' });
    if (prefs.modelFolders.length >= 20) throw new HttpError(400, '文件夹最多 20 个，请先移除一些。', { code: 'bad-request', action: '移除不再用的文件夹后再添加。' });
    writePrefs({ modelFolders: [...prefs.modelFolders, one] });
    return json(res, 200, await foldersState());
  }

  /* API-043 移除文件夹：根目录不可删；选中的模型在其下时，选择一并清掉 */
  if (!parts.length && req.method === 'DELETE') {
    const raw = new URL(req.url ?? '', 'http://studio').searchParams.get('path');
    if (typeof raw !== 'string' || !raw.trim() || !isAbsolute(raw.trim())) throw badPath();
    const gone = resolve(raw.trim()).toLowerCase();
    const prefs = readPrefs();
    const root = prefs.modelRoot ?? DEFAULT_MODEL_ROOT;
    if (gone === resolve(root).toLowerCase()) throw new HttpError(400, '根目录不能移除，只能修改', { code: 'bad-request', action: '用「修改」换一个根目录。' });
    const kept = prefs.modelFolders.filter((one) => one.toLowerCase() !== gone);
    if (kept.length === prefs.modelFolders.length) throw new HttpError(404, '列表里没有这个文件夹。', { code: 'bad-request', action: '刷新后再试。' });
    const chosen = prefs.modelChoice ? scanAbs(prefs.modelChoice).toLowerCase() : '';
    const hit = chosen.startsWith(`${gone}\\`) || chosen.startsWith(`${gone}/`);
    writePrefs({ modelFolders: kept, ...(hit ? { modelChoice: null } : {}) });
    return json(res, 200, await foldersState());
  }

  /* API-044 选中：id 必须在当前 models 里，或 null 恢复默认 */
  if (parts.length === 1 && parts[0] === 'selected' && req.method === 'PUT') {
    const { id } = /** @type {{ id?: unknown }} */ (await readJson(req) ?? {});
    if (id !== null && typeof id !== 'string') throw badPath();
    if (id !== null && !scanModels().some((m) => m.id === id)) throw new HttpError(404, 'no such model');
    writePrefs({ modelChoice: id === null ? null : id });
    return json(res, 200, await foldersState());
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
    /* one that finished coming since: its kind may go to it now */
    await localModelsChanged();
    return json(res, 200, { models });
  }
  /* the voice engines on this computer: they are not the library's models, and they come and go with it */
  if (parts.length === 1 && parts[0] === 'voices' && req.method === 'GET') {
    return json(res, 200, { models: await voiceModels() });
  }
  /* before a model is looked for by its id: `generate` is not one */
  if (parts.length === 1 && parts[0] === 'generate' && req.method === 'POST') return generateRoute(req, res);
  if (parts.length === 2 && parts[0] === 'generate' && parts[1] === 'cancel' && req.method === 'POST') return cancelRoute(req, res);
  /* the person's model folders and what they hold (v04 §4.4.2): the root, folders added to it, the model chosen */
  if (parts.length && parts[0] === 'folders') return foldersRoute(req, res, parts.slice(1));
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
  await localModelsChanged();
  return json(res, 200, { models });
}
