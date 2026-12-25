// @ts-check
/**
 * 声音转化（voice transform）：把一段声音处理成另一种声音。
 *
 * Six abilities, each one a different kind of work:
 *
 *   isolate   把人声从伴奏里分出来（复用 AI 四轨分离，取 vocals 一轨；src/stem-separation.mjs）
 *   pitch     移音高，不改语速（ffmpeg rubberband：保时长、带共振峰修正）
 *   loudness  统一响度（**不生成文件**：算出发益写回片段的音量参数）
 *   denoise   稳态噪声底（ffmpeg afftdn）
 *   voice     换音色（文字 → IndexTTS 2 念出来 → 变速校时）
 *   convert   变声（这一段话保留原来的表演，声音换成另一个人的：Seed-VC v2）
 *
 * **voice 与 convert 的分别**：voice 是「用新音色把这句话**再念一遍**」——所以要文字，念出来的
 * 表演是引擎的；convert 是「**这段录音**变成另一个人的声音」——所以不要文字，原来的语气、节奏、
 * 停顿都留着，只换音色。convert 只能对着一段真实人声样本做（一句描述做不到：变声要的是音色本身，
 * 不是「像谁」的说法）。
 *
 * **Why loudness is different**: the other four make a new file; this one changes a number on the clip. The clip keeps
 * its own audio, only its volume is written. That is why the answer says `gainDb` and not a file.
 *
 * The work itself is not here: the speaking engine is asked for its words (src/local-engines.mjs `speak`), and the
 * person who asks for it says which words (the text). This module turns a request into a result.
 *
 * **Several clips at once** (`targets`): the five ways all take several — they are done one after another, and each
 * clip is measured and made on its own (so unifying their loudness gives each its own gain). 换音色 in a batch says
 * each clip's own words: the transcript beside it, which the caller reads (`deps.text`).
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { LocalError, explain } from './local-errors.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { makeWorkDir, cleanWorkDir, workRoot } from './audio-work.mjs';

const run = promisify(execFile);

/** The abilities, in the order the panel shows them. */
export const ABILITIES = Object.freeze(['isolate', 'pitch', 'loudness', 'denoise', 'voice', 'convert']);

/** The abilities that make a new file (loudness does not — it writes a number on the clip). */
export const FILE_ABILITIES = Object.freeze(['isolate', 'pitch', 'denoise', 'voice', 'convert']);

/**
 * 变声有多像目标音色：0 是「还是原来的人」，1 是「完全是那个人」。
 *
 * 这是 Seed-VC 的 similarity_cfg_rate（越高越像目标，越低越保留原声）。实测 0.7 是它自己的默认：
 * 0.9 以上会有一点「塑料味」，0.5 以下目标音色几乎听不出来。
 */
export const STRENGTH_MIN = 0;
export const STRENGTH_MAX = 1;
export const STRENGTH_DEFAULT = 0.7;

/**
 * How far a pitch shift may go, in semitones: one octave either way. Inside ±2 the measured accuracy is under 0.3%;
 * further out rubberband drifts (measured: −6 semitones came out 5.6 % low), so the panel says so rather than pretending.
 */
export const SEMITONE_MIN = -12;
export const SEMITONE_MAX = 12;
/** The range that is measured to be accurate; the panel recommends it. */
export const SEMITONE_PRECISE = 2;

/**
 * The loudness a piece of dialogue is measured against. −16 dBFS RMS is about a spoken line's own level; the number
 * is a default, not a rule: the person can set their own target.
 */
export const DEFAULT_TARGET_DB = -16;

/**
 * How much of a clip's own sound the denoiser takes away, in dB of noise reduction. The three steps are the ones
 * Fairlight's own noise reduction is used in; the range is kept small because a large one sounds metallic.
 */
export const DENOISE_LEVELS = Object.freeze([6, 12, 20]);

/**
 * 台词最长多少字。台词是「要念的那几句话」，它有自己的上限（读回来的是字幕，不是配方）。
 */
export const TEXT_MAX = 5000;

/**
 * 音色描述最长多少字。描述是「这个声音像谁」的一句人话 —— VoiceLab 最多收 500 个字（它的指令上限），
 * 这里给它自己留一点余量（语气指令还要往里加）。
 */
export const DESIGN_MAX = 400;

/** VoiceLab 预设编号的样子：字母数字、点、横线、下划线，最多 80 个字。 */
const PRESET_ID = /^[A-Za-z0-9_.-]{1,80}$/;

/**
 * 描述式音色的引导强度（VoiceLab 的 cfg_scale）：它让声音有多听描述的话。
 *
 * ★★ 2026-12-25 实测：这一档是「电话音」的开关。
 *
 * 引导越强，描述被执行得越过头。实测同一句台词、同一句描述，只改这一档：
 *
 * | cfg | 基频中位 | 基频 p90 | 超过 400 Hz 的帧 | 300 Hz 以下的能量 |
 * |---|---|---|---|---|
 * | 1.0 | 240 Hz | 410 Hz | 10.2% | 6.5% |
 * | 2.0 | 240 Hz | 530 Hz | 17.7% | 1.9% |
 * | 3.0 | 300 Hz | 540 Hz | 25.0% | 0.8% |
 * | 4.0（旧默认） | 310 Hz | 660 Hz | **37.1%** | **0.05%** |
 * | 6.0 | 330 Hz | 580 Hz | 32.3% | 0.4% |
 *
 * 4.0 这一档上，基频有一半的帧冲到 400 Hz 以上（最高冲到 660 Hz），人耳听上去就是
 * 「隔着电话听」的那种尖细、发闷的调子（能量全挤在 300–3400 Hz 的电话频带里）。
 * 降到 1.0 之后：基频回到 240 Hz、超过 400 Hz 的帧只剩 10.2%，而描述里的
 * 性别/年龄/语速**照样分得开**（女声 240 Hz vs 男声 150 Hz vs 慢速 9.1 s vs 快速 6.1 s）。
 *
 * **1.0 也是 VoiceLab 自己的默认值**（`server/app.py` 的 `cfg_scale: float = Form(1.0)`）——
 * 之前的 4.0 是 Studio 这一侧自己写死的，比引擎默认激进四倍。
 *
 * 范围与 VoiceLab 一致（1–8）。低频（1–2）稳，高频（5 以上）听感发飘。
 */
export const CFG_MIN = 1;
export const CFG_MAX = 8;
/** 描述式音色的默认引导强度：跟引擎自己的默认值一样（= 1）。 */
export const CFG_DEFAULT = 1;

/**
 * One ability's parameters. Each is read and checked here so the server never runs ffmpeg with a value it did not
 * mean: a wrong number here is a wrong sound, not an error.
 * @typedef {{
 *   ability: 'isolate' | 'pitch' | 'loudness' | 'denoise' | 'voice' | 'convert',
 *   semitones?: number, targetDb?: number, denoiseDb?: number,
 *   voiceSample?: string, emotion?: string, seed?: number, text?: string,
 *   voiceSource?: 'sample' | 'design' | 'preset', instruction?: string, presetId?: string,
 *   cfgScale?: number, strength?: number,
 * }} VoiceTransformAsk
 */

/**
 * The parameters of one ability, checked and filled in: what the panel asked for, made safe.
 * @param {unknown} raw
 * @returns {VoiceTransformAsk}
 */
export function readAsk(raw) {
  const asked = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const ability = String(asked.ability ?? '');
  if (!ABILITIES.includes(/** @type {any} */ (ability))) {
    throw new LocalError('bad-request', '没有这个声音转化方式。', `可选：${ABILITIES.join('、')}。`);
  }
  /** @type {VoiceTransformAsk} */
  const out = { ability: /** @type {any} */ (ability) };
  if (out.ability === 'pitch') {
    const semis = Number(asked.semitones ?? 0);
    if (!Number.isFinite(semis) || semis < SEMITONE_MIN || semis > SEMITONE_MAX) {
      throw new LocalError('bad-request', `移调超出了范围。`, `允许 ${SEMITONE_MIN} 到 ${SEMITONE_MAX} 个半音。`);
    }
    out.semitones = Math.round(semis * 100) / 100;
  }
  if (out.ability === 'loudness') {
    const target = Number(asked.targetDb ?? DEFAULT_TARGET_DB);
    if (!Number.isFinite(target) || target < -60 || target > 0) {
      throw new LocalError('bad-request', '目标响度超出了范围。', '允许 −60 到 0 dB。');
    }
    out.targetDb = Math.round(target * 10) / 10;
  }
  if (out.ability === 'denoise') {
    const db = Number(asked.denoiseDb ?? DENOISE_LEVELS[1]);
    if (!DENOISE_LEVELS.includes(db)) {
      throw new LocalError('bad-request', '没有这一档降噪强度。', `可选：${DENOISE_LEVELS.join('、')} dB。`);
    }
    out.denoiseDb = db;
  }
  if (out.ability === 'voice') {
    const text = String(asked.text ?? '').trim();
    if (!text) {
      throw new LocalError('bad-request', '没有可念的文字。', '先转写这段话（让它有字幕），或者把台词写进文本框。');
    }
    out.text = text.slice(0, TEXT_MAX);
    /* 目标音色有三种：一个样本（克隆）、一句描述（设计）、一个 Breeze 预设。三选一，并且说清是哪一种。 */
    const sample = String(asked.voiceSample ?? '').trim();
    const instruction = String(asked.instruction ?? '').trim();
    const preset = String(asked.presetId ?? '').trim().replace(/^preset:/, '');
    if (sample) {
      out.voiceSource = 'sample';
      out.voiceSample = sample;
    } else if (instruction) {
      if (instruction.length > DESIGN_MAX) {
        throw new LocalError('bad-request', '这段音色描述太长了。', `最多 ${DESIGN_MAX} 个字（VoiceLab 最多收 500）。`);
      }
      out.voiceSource = 'design';
      out.instruction = instruction;
    } else if (preset) {
      if (!PRESET_ID.test(preset)) {
        throw new LocalError('bad-request', '这个 Breeze 预设的编号不对。', '重新选一个预设。');
      }
      out.voiceSource = 'preset';
      out.presetId = preset;
    } else {
      throw new LocalError('bad-request', '没有选目标音色。', '从「我的音色」里选一个，或写一句音色描述，或选一个 Breeze 预设。');
    }
    if (typeof asked.emotion === 'string' && asked.emotion.trim()) {
      const tone = asked.emotion.trim().slice(0, 200);
      /* 描述与语气最后合成 VoiceLab 的一条指令：它最多收 500 个字，超了它会自己拒（所以这里先说清） */
      if (out.instruction && `${out.instruction} ${tone}`.length > 500) {
        throw new LocalError('bad-request', '音色描述加语气指令太长了。', 'VoiceLab 最多收 500 个字；把描述或语气指令缩短一些。');
      }
      out.emotion = tone;
    }
    const seed = Number(asked.seed);
    if (Number.isFinite(seed)) out.seed = Math.trunc(seed);
    /* 描述式音色的引导强度：只在有描述/预设时才有意义（克隆与纯朗读由 VoiceLab 固定为 1）。
       强度越高描述被执行得越过头，实测 4.0 会让声音变成「电话音」（见 CFG_DEFAULT 的注释）。 */
    if (out.voiceSource === 'design' || out.voiceSource === 'preset') {
      const cfg = Number(asked.cfgScale ?? CFG_DEFAULT);
      if (!Number.isFinite(cfg) || cfg < CFG_MIN || cfg > CFG_MAX) {
        throw new LocalError('bad-request', '音色描述的引导强度超出了范围。', `允许 ${CFG_MIN} 到 ${CFG_MAX}。`);
      }
      out.cfgScale = Math.round(cfg * 10) / 10;
    }
  }
  if (out.ability === 'convert') {
    /* 变声要一段真实的人声当目标：一句描述做不到（变声要的是音色本身，不是「像谁」的说法），
       所以这一档只有样本这一种目标。 */
    const sample = String(asked.voiceSample ?? '').trim();
    if (!sample) {
      throw new LocalError('bad-request', '没有选目标音色。', '变声要用一段真实的人声样本：从「我的音色」里选一个，或放一段干净的人声进来。');
    }
    out.voiceSource = 'sample';
    out.voiceSample = sample;
    const strength = Number(asked.strength ?? STRENGTH_DEFAULT);
    if (!Number.isFinite(strength) || strength < STRENGTH_MIN || strength > STRENGTH_MAX) {
      throw new LocalError('bad-request', '变声强度超出了范围。', `允许 ${STRENGTH_MIN} 到 ${STRENGTH_MAX}。`);
    }
    out.strength = Math.round(strength * 100) / 100;
  }
  return out;
}

/**
 * The pitch ratio for a number of semitones: 2^(semitones/12). One semitone is 2^(1/12) ≈ 1.0595.
 * @param {number} semitones
 * @returns {number}
 */
export function pitchRatio(semitones) {
  return Math.pow(2, semitones / 12);
}

/**
 * The ffmpeg filter that moves the pitch and keeps the length: rubberband does both (it is a time-stretcher with a
 * pitch shifter in it), and it keeps the formants in place, so a voice sounds like the same person talking lower.
 * @param {number} semitones
 * @returns {string}
 */
export function pitchFilter(semitones) {
  return `rubberband=pitch=${pitchRatio(semitones).toFixed(6)}`;
}

/**
 * The ffmpeg filter that takes the noise floor down. `afftdn` is the FFT-domain one that needs no model file; the
 * amount is kept modest because a large one leaves a metallic edge on the voice.
 * @param {number} db
 * @returns {string}
 */
export function denoiseFilter(db) {
  return `afftdn=nr=${db}:nf=-25`;
}

/**
 * The gain a clip needs to reach the target level: the target minus what it is now. Clamped so a nearly silent clip
 * is not turned into a roar (the film has a limiter further down the chain, but there is no reason to ask for it).
 * @param {number} rmsDb what the clip measures now
 * @param {number} targetDb where it should be
 * @returns {number}
 */
export function gainFor(rmsDb, targetDb) {
  const gain = targetDb - rmsDb;
  return Math.round(Math.max(-24, Math.min(24, gain)) * 10) / 10;
}

/**
 * The loudness of a file, as RMS in dB and its peak, measured by ffmpeg's own `volumedetect` (the same measurement
 * the engines already use when they normalize a sample). A file that cannot be measured answers null, not a guess.
 * @param {string} file
 * @returns {Promise<{ rmsDb: number | null, peakDb: number | null }>}
 */
export async function measureLoudness(file) {
  const bin = ffmpegPrograms();
  let said = '';
  try {
    const done = await run(bin.ffmpeg, [
      '-hide_banner', '-nostdin', '-loglevel', 'info',
      '-i', file,
      '-af', 'volumedetect',
      '-f', 'null', '-',
    ], { maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    said = done.stderr ?? '';
  } catch (e) {
    /* volumedetect writes its numbers to stderr and ffmpeg still exits 0; a failure here means it could not read the file */
    const err = explain(e);
    throw new LocalError('sample-bad', '这段音频量不出响度。', '确认文件还在、格式是音频，再试一次。', { detail: err.detail });
  }
  const rms = said.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  const peak = said.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  return {
    rmsDb: rms ? Number(rms[1]) : null,
    peakDb: peak ? Number(peak[1]) : null,
  };
}

/**
 * Run one ffmpeg line on a file, writing the result out.
 * @param {string[]} args the ffmpeg arguments (without the program)
 * @param {{ timeoutMs?: number }} [options]
 */
export async function runFfmpeg(args, { timeoutMs = 600_000 } = {}) {
  const bin = ffmpegPrograms();
  try {
    await run(bin.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], {
      maxBuffer: 16 * 1024 * 1024, windowsHide: true, timeout: timeoutMs,
    });
  } catch (e) {
    const err = explain(e);
    const why = String(err.detail ?? err.message ?? e);
    if (/No such file|Invalid data|does not contain any stream|Invalid argument/i.test(why)) {
      throw new LocalError('sample-bad', '这段音频处理不了（文件可能已经损坏，或不是音频）。', '换一段能正常播放的音频再试。', { detail: why });
    }
    throw new LocalError('engine-failed', '音频处理没有成功。', '看日志里的最后几行；换一段音频或降低处理强度再试。', { detail: why });
  }
}

/**
 * How long a file is, in seconds (ffprobe; 0 when it cannot be read).
 * @param {string} file
 * @returns {number}
 */
export function durationOf(file) {
  try {
    const bin = ffmpegPrograms();
    const said = execFileSync(bin.ffprobe, [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
    ], { encoding: 'utf8', windowsHide: true });
    const seconds = Number(said.trim());
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) / 1000 : 0;
  } catch { return 0; }
}

/**
 * A name for a made file that nothing else has: the same one, then " 2", " 3"…
 * @param {string} folder
 * @param {string} base
 * @param {string} ext
 * @returns {string}
 */
export function uniqueName(folder, base, ext) {
  const taken = new Set(readdirSync(folder).map((one) => one.toLowerCase()));
  let name = `${base}.${ext}`;
  let n = 2;
  while (taken.has(name.toLowerCase())) {
    name = `${base} ${n}.${ext}`;
    n += 1;
  }
  return name;
}

/**
 * The base name a made file gets: the source's own name, with its extension off.
 * @param {string} rel
 * @returns {string}
 */
export function baseNameOf(rel) {
  /* A project's stored path can be Windows-shaped (`assets\audio\x.wav`) even when this runs on POSIX,
     where `basename` only splits on `/`; normalise first so both separators name the same file. */
  return basename(String(rel).replace(/\\/g, '/')).replace(/\.[^.]+$/, '') || 'audio';
}

/**
 * 这一条在源文件里的那一段（秒）：从哪开始、有多长。
 *
 * 做出来的声音要正好是这一段：换音色是把「这一段里说的话」重新念一遍，念出来的长度要对上这一段，
 * 不然它落到时间轴上会与画面对不上（新建一条轨时也是：新轨放的是整段里的一小段，词会被切掉）。
 * @param {unknown} raw
 * @returns {{ in: number, len: number } | null}
 */
export function segmentOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const at = Number(/** @type {any} */ (raw).in);
  const len = Number(/** @type {any} */ (raw).len);
  if (!Number.isFinite(at) || !Number.isFinite(len) || len <= 0) return null;
  return { in: Math.max(0, Math.round(at * 1000) / 1000), len: Math.round(len * 1000) / 1000 };
}

/**
 * Write the result of a transform that made a file: beside the project's other sound, where the film can reach it.
 * @param {string} project
 * @param {string} rel the source's relative path (the made file is named after it)
 * @param {string} from the file the work wrote
 * @returns {{ at: string, rel: string, duration: number }}
 */
export function keepResult(project, rel, from) {
  const folder = join(project, 'assets', 'audio');
  mkdirSync(folder, { recursive: true });
  const name = uniqueName(folder, baseNameOf(rel), 'wav');
  const at = join(folder, name);
  writeFileSync(at, readFileSync(from));
  return { at, rel: `assets/audio/${name}`, duration: durationOf(at) };
}

/**
 * @typedef {{
 *   taskId: string, state: 'running' | 'done' | 'error' | 'cancelled', phase: string, progress: number,
 *   message?: string, result?: Record<string, unknown>, results?: Record<string, unknown>[], error?: string, errorCode?: string,
 * }} VoiceTransformTask
 */

/** Tasks this Studio has run, by id (kept for half an hour after they end). @type {Map<string, VoiceTransformTask>} */
const tasks = new Map();
/** The one transform running now. @type {{ taskId: string, controller: AbortController } | null} */
let running = null;

/** @param {string} taskId */
const keepTask = (taskId) => {
  const timer = setTimeout(() => tasks.delete(taskId), 30 * 60_000);
  timer.unref?.();
};

/**
 * One task, as the panel polls it.
 * @param {string} taskId
 */
export function voiceTransformTask(taskId) {
  const task = tasks.get(taskId);
  if (!task) return null;
  return {
    taskId: task.taskId,
    state: task.state,
    phase: task.phase,
    progress: Math.min(1, Math.max(0, Math.round(task.progress * 1000) / 1000)),
    ...(task.message ? { message: task.message } : {}),
    ...(task.result ? { result: task.result } : {}),
    ...(task.results ? { results: task.results } : {}),
    ...(task.error ? { error: task.error } : {}),
    ...(task.errorCode ? { errorCode: task.errorCode } : {}),
  };
}

/**
 * Stop the task; the work notices between its steps and what it wrote is removed.
 * @param {string} taskId
 */
export function cancelVoiceTransform(taskId) {
  if (!tasks.has(taskId)) return false;
  if (running?.taskId === taskId) running.controller.abort();
  return true;
}

/**
 * @param {VoiceTransformTask} task
 * @param {Partial<VoiceTransformTask>} patch
 */
function setTask(task, patch) {
  Object.assign(task, patch);
  tasks.set(task.taskId, task);
}

/**
 * Throw the one error a cancellation is.
 * @param {AbortSignal} signal
 */
function stopped(signal) {
  if (signal.aborted) throw new LocalError('cancelled', '这次声音转化被停掉了。', '（不用做什么；改了参数可以再来一次。）');
}

/**
 * What a transform needs from the outside world, so that this module can be tested without any of it: the words to
 * say (the person or the transcript gave them), the voice to say them in, and how to fit the spoken words to the clip.
 *
 * `text` is how a batch of dialogues gets its words: the transcript beside each clip (the server knows how those are
 * named — studio/server/transcripts.mjs `transcriptPath`). It answers the empty string when a clip has no words yet;
 * that is not an error by itself. This module never goes looking for a transcript itself.
 * @typedef {{
 *   speak?: (asked: {
 *     text: string, sample: string, out: string, emotion?: string, seed?: number, signal: AbortSignal,
 *     instruction?: string, presetId?: string, cfgScale?: number,
 *   }) => Promise<string>,
 *   text?: (target: { rel: string, source: string }) => Promise<string>,
 *   fit?: (spoken: string, out: string, want: number, signal: AbortSignal) => Promise<void>,
 *   convert?: (asked: {
 *     source: string, segment: { in: number, len: number } | null, target: string, out: string,
 *     strength?: number, signal: AbortSignal,
 *   }) => Promise<string>,
 * }} VoiceTransformDeps
 */

/**
 * Begin a transform. Everything that can be refused is refused here, before a task exists: the ability, the file, and
 * whether another one is running. The work runs in the background; the task is polled by `voiceTransformTask`.
 *
 * **Several at once**: `targets` is a list of `{ rel, source }` — several dialogues to treat the same way (unifying
 * their loudness is the case this is for). They are done one after another, never in parallel: the engine and the
 * GPU take one at a time. Without `targets` this is the one clip it always was.
 *
 * **换音色 in a batch**: every clip is spoken again in its own words — the words the person wrote for that clip
 * (`targets[].text`), else its own transcript (`deps.text`), else the one `ask.text` given for the whole batch. One
 * line for all of them would be one line spoken many times.
 * @param {{
 *   project: string, rel: string, source: string, ask: VoiceTransformAsk, deps?: VoiceTransformDeps,
 *   targets?: { rel?: unknown, source?: unknown, text?: unknown, segment?: unknown }[],
 * }} asked
 * @returns {string} the task id
 */
export function startVoiceTransform({ project, rel, source, ask, deps = {}, targets }) {
  if (typeof project !== 'string' || !project) throw new LocalError('bad-request', '没有给工程路径。', '先打开一个工程。');
  const list = Array.isArray(targets) && targets.length
    ? targets.map((one) => ({
      rel: String(one?.rel ?? ''),
      source: String(one?.source ?? ''),
      /* 这一条自己的台词（人改了的那份）：为空就往下找转写 */
      text: String(one?.text ?? '').trim(),
      /* 这一条在源文件里的那一段：换音色要正好念这一段 */
      segment: segmentOf(one?.segment),
    }))
    : [{ rel: String(rel ?? ''), source: String(source ?? ''), text: '', segment: null }];
  for (const one of list) {
    if (!one.source || !existsSync(one.source)) {
      throw new LocalError('bad-request', '没有找到要处理的音频。', '选工程里的一段音频再试。');
    }
  }
  if (running) throw new LocalError('busy', '已经有一个声音转化在跑。', '等它完成，或先取消它。');
  const taskId = `vt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  /** @type {VoiceTransformTask} */
  const task = { taskId, state: 'running', phase: 'prepare', progress: 0, message: '正在准备…' };
  tasks.set(taskId, task);
  const controller = new AbortController();
  running = { taskId, controller };
  void runVoiceTransform(task, { project, list, ask, deps, signal: controller.signal })
    .catch(() => { /* the task says why */ })
    .finally(() => {
      if (running?.taskId === taskId) running = null;
      keepTask(taskId);
    });
  return taskId;
}

/**
 * The work of one transform. What it wrote is removed when it fails or is cancelled; its work folder always goes.
 *
 * **One clip fails, the task fails**: a half-done batch would leave the person guessing which lines were treated.
 * The error says which one it was and why. One clip on its own keeps the error it always had.
 * @param {VoiceTransformTask} task
 * @param {{
 *   project: string, list: { rel: string, source: string }[], ask: VoiceTransformAsk, deps: VoiceTransformDeps, signal: AbortSignal,
 * }} asked
 */
async function runVoiceTransform(task, { project, list, ask, deps, signal }) {
  const work = makeWorkDir('voice-transform', { root: workRoot() });
  /** @type {string[]} */
  const written = [];
  /** @type {Record<string, unknown>[]} */
  const results = [];
  const many = list.length > 1;
  try {
    for (let i = 0; i < list.length; i += 1) {
      const one = list[i];
      /* 进度按条走：第 i 条占整体的一段，不是做完了第一条才发现后面还有 */
      const label = many ? `第 ${i + 1}/${list.length} 条：` : '';
      const report = /** @type {(phase: string, pct: number, message: string) => void} */ (
        (phase, pct, message) => setTask(task, {
          phase, progress: Math.min(1, (i + pct) / list.length), message: `${label}${message}`,
        }));
      try {
        results.push(await runOneClip({ project, one, ask, deps, signal, work, written, report, index: i, many }));
      } catch (e) {
        const err = explain(e);
        if (err.code === 'cancelled' || !many) throw err;
        throw new LocalError(err.code, `第 ${i + 1} 条（${one.rel}）没有做成：${err.message}`, err.action, { detail: err.detail });
      }
    }
    setTask(task, {
      state: 'done', phase: 'done', progress: 1,
      /* 单条时 `result` 就是那一条；一次多条时它给出第一条的答案，全部的答案在 `results` 里 */
      result: results[0],
      results,
    });
  } catch (e) {
    const err = explain(e);
    setTask(task, {
      state: err.code === 'cancelled' ? 'cancelled' : 'error',
      phase: err.code === 'cancelled' ? 'cancelled' : 'error',
      error: err.message,
      errorCode: err.code,
    });
  } finally {
    for (const at of written) {
      try { rmSync(at, { force: true }); } catch { /* the work folder goes anyway */ }
    }
    cleanWorkDir(work, { root: workRoot() });
  }
}

/**
 * One clip's work: what it measures or makes, and what it answers.
 * @param {{
 *   project: string, one: { rel: string, source: string, segment?: { in: number, len: number } | null }, ask: VoiceTransformAsk, deps: VoiceTransformDeps,
 *   signal: AbortSignal, work: string, written: string[],
 *   report: (phase: string, pct: number, message: string) => void, index: number, many: boolean,
 * }} asked
 * @returns {Promise<Record<string, unknown>>}
 */
async function runOneClip({ project, one, ask, deps, signal, work, written, report, index, many }) {
  const { rel, source } = one;
  report('prepare', 0.05, '正在读取音频…');
  stopped(signal);

  /* 统一响度是唯一不生成文件的一档：它量出响度，算出发益，回去就行 */
  if (ask.ability === 'loudness') {
    report('measure', 0.3, '正在量响度…');
    const measured = await measureLoudness(source);
    stopped(signal);
    if (measured.rmsDb === null) {
      throw new LocalError('sample-bad', '这段音频量不出响度。', '确认文件还在、格式是音频，再试一次。');
    }
    const targetDb = ask.targetDb ?? DEFAULT_TARGET_DB;
    /* 每条各量各的：批量统一响度时，每条得到的增益是不同的 */
    return { kind: 'gain', gainDb: gainFor(measured.rmsDb, targetDb), rmsDb: measured.rmsDb, peakDb: measured.peakDb, targetDb };
  }

  report('process', 0.25, '正在处理…');
  /* 每条一个自己的临时文件：一条一条处理，名字也不能一样 */
  const out = join(work, `out-${index + 1}.wav`);
  written.push(out);

  if (ask.ability === 'pitch') {
    await runFfmpeg(['-i', source, '-vn', '-af', pitchFilter(ask.semitones ?? 0), '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', out]);
  } else if (ask.ability === 'denoise') {
    await runFfmpeg(['-i', source, '-vn', '-af', denoiseFilter(ask.denoiseDb ?? DENOISE_LEVELS[1]), '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', out]);
  } else if (ask.ability === 'isolate') {
    /* 分离是它自己的引擎（src/stem-separation.mjs），它有自己的模型与任务；这里把它的结果接过来 */
    const made = await isolateVocals(source, out, signal);
    written.push(made);
  } else if (ask.ability === 'voice') {
    /* 每条念自己的台词：一次多条时是各自的转写，`ask.text` 只是没有转写时的兜底 */
    const text = await saidWords(one, ask, deps, many);
    const made = await voiceSwap(work, source, out, text, ask, deps, signal, (phase, pct, message) => {
      report(phase, 0.25 + 0.65 * pct, message);
    }, one.segment ?? null);
    written.push(made);
  } else if (ask.ability === 'convert') {
    /* 变声不念字：这一段录音原样送进去，只换音色 */
    const made = await voiceConvert(work, source, out, ask, deps, signal, (phase, pct, message) => {
      report(phase, 0.25 + 0.65 * pct, message);
    }, one.segment ?? null);
    written.push(made);
  } else {
    throw new LocalError('bad-request', '没有这个声音转化方式。', `可选：${ABILITIES.join('、')}。`);
  }
  stopped(signal);

  report('save', 0.92, '正在写入工程…');
  /* 落在 assets/audio/，跟自己的源文件同名；重名的那条会自己让开（a.wav、a 2.wav） */
  const kept = keepResult(project, rel, out);
  return { kind: 'file', rel: kept.rel, duration: kept.duration };
}

/**
 * The words this clip is to be spoken in.
 *
 * **In order**: what the person wrote for *this* clip (`one.text`, the box they may have corrected), then the clip's own
 * transcript (`deps.text`), then the one line given for the whole batch (`ask.text`). One clip on its own keeps the way
 * it has always been: the transcript is not even asked for.
 *
 * A clip with none of the three has nothing to say, and the task fails saying which one it was.
 * @param {{ rel: string, source: string, text?: string }} one
 * @param {VoiceTransformAsk} ask
 * @param {VoiceTransformDeps} deps
 * @param {boolean} many
 * @returns {Promise<string>}
 */
async function saidWords(one, ask, deps, many) {
  const own = String(one.text ?? '').trim();
  if (own) return own;
  const given = String(ask.text ?? '').trim();
  if (!many) {
    if (!given) {
      throw new LocalError('bad-request', '没有可念的文字。', '先转写这段话（让它有字幕），或者把台词写进文本框。');
    }
    return given;
  }
  const spoken = deps.text ? String((await deps.text(one)) ?? '').trim() : '';
  if (spoken) return spoken;
  if (given) return given;
  throw new LocalError('bad-request', '这段素材没有转写出来的文字。', '先转写这段话（让它有字幕），或把它从这次批量里去掉。');
}

/**
 * The vocals of a piece of sound, separated by the same engine that separates a song's four stems. The work is done
 * here (the engine has no "one stem" mode), and only the vocals file is kept.
 * @param {string} source
 * @param {string} out where the vocals are written
 * @param {AbortSignal} signal
 * @returns {Promise<string>} the file that was written
 */
async function isolateVocals(source, out, signal) {
  const { startSeparation, separationTask } = await import('./stem-separation.mjs');
  const work = makeWorkDir('voice-isolate', { root: workRoot() });
  try {
    const taskId = startSeparation({
      project: work,
      rel: basename(source),
      source,
      stems: ['vocals'],
    });
    const until = Date.now() + 30 * 60_000;
    while (Date.now() < until) {
      stopped(signal);
      const task = separationTask(taskId);
      if (task?.state === 'done') {
        const made = task.stems?.find((one) => one.key === 'vocals');
        if (!made?.rel) throw new LocalError('engine-failed', '分离没有给出人声轨。', '换一段声音再试，或看日志里的最后几行。');
        const from = join(work, made.rel);
        if (!existsSync(from)) throw new LocalError('engine-failed', '分离出来的人声轨不在了。', '再试一次。');
        await runFfmpeg(['-i', from, '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', out]);
        return out;
      }
      if (task?.state === 'error') throw new LocalError('engine-failed', '分离没有成功。', '看日志里的最后几行，或换一段声音再试。');
      if (task?.state === 'cancelled') throw new LocalError('cancelled', '这次分离被停掉了。', '（不用做什么；可以再来一次。）');
      await new Promise((done) => setTimeout(done, 800));
    }
    throw new LocalError('timeout', '分离没有在 30 分钟内完成。', '再试一次，或换一段短一点的音频。');
  } finally {
    cleanWorkDir(work, { root: workRoot() });
  }
}

/**
 * The same words in another voice: say them again with the wanted voice, and stretch what came back to the length it
 * had to be.
 *
 * The truth of this ability: the engine speaks text, so the words have to be written down first (the person typed
 * them, or the transcript gave them), and the answer is spoken afresh — which is why the words can differ from the
 * original and the delivery is not the original's.
 * @param {string} work the task's own scratch folder (the spoken file goes there, and goes with it)
 * @param {string} source
 * @param {string} out
 * @param {string} text the words to say (each clip has its own in a batch)
 * @param {VoiceTransformAsk} ask
 * @param {VoiceTransformDeps} deps
 * @param {AbortSignal} signal
 * @param {(phase: string, pct: number, message: string) => void} report
 * @param {{ in: number, len: number } | null} segment 这一条在源文件里的那一段（秒）
 * @returns {Promise<string>} the file that was written
 */
async function voiceSwap(work, source, out, text, ask, deps, signal, report, segment) {
  /* 目标是哪一种：样本（克隆）、一句描述（设计）、Breeze 预设。三种走不同的引擎入口。
     从字段本身看（readAsk 也会写上这个标记，但这里不依赖它：调用方可能没走过 readAsk）。 */
  const how = ask.voiceSample ? 'sample' : ask.instruction ? 'design' : ask.presetId ? 'preset' : 'sample';
  const sample = String(ask.voiceSample ?? '');
  if (how === 'sample' && !existsSync(sample)) {
    throw new LocalError('bad-request', '目标音色的样本不在了。', '重新选一个音色，或重新上传样本。');
  }
  if (!deps.speak) {
    if (how === 'sample') {
      throw new LocalError('runtime-missing', '这台电脑上还没有能说话的声音引擎。', '在 设置 → 服务 → 本机服务 里装好 IndexTTS 2，再试一次。');
    }
    /* 描述式音色只有 Breeze TTS 2 会做：说清是缺它，不要笼统地说「没有引擎」 */
    throw new LocalError('runtime-missing', '这台电脑上还没有 Breeze TTS 2，描述式音色做不了。', '在 设置 → 服务 → 本机服务 里装好并启动 Breeze TTS 2，再试一次。');
  }
  report('speak', 0.1, '正在用新音色念这段话…');
  const spoken = await deps.speak({
    text,
    /* 只有样本那一路要样本；描述与预设靠的是「一句话」或 VoiceLab 里存好的音色 */
    sample: how === 'sample' ? sample : '',
    ...(ask.instruction ? { instruction: ask.instruction } : {}),
    ...(ask.presetId ? { presetId: ask.presetId } : {}),
    /* 引擎把它写在这里：临时目录跟着这次任务走，任务结束就没有了（每条一个名字，批量时不打架） */
    out: join(work, `${basename(out, '.wav')}-spoken.wav`),
    ...(ask.emotion ? { emotion: ask.emotion } : {}),
    ...(ask.seed != null ? { seed: ask.seed } : {}),
    /* 描述式音色的引导强度（见 CFG_DEFAULT）：不传就用引擎自己的默认 1.0 */
    ...(ask.cfgScale != null ? { cfgScale: ask.cfgScale } : {}),
    signal,
  });
  stopped(signal);
  if (!spoken || !existsSync(spoken)) {
    throw new LocalError('engine-failed', '语音引擎没有做出声音。', '看它的日志（设置 → 服务 → 本机服务），再试一次。');
  }
  report('fit', 0.7, '正在把时长对齐…');
  /* 要多长：这一条在源文件里的那一段（没有它就给整段源文件） */
  const want = segment && segment.len > 0 ? segment.len : durationOf(source);
  /* 对齐这一步也是外面给来的（`deps.fit`）：这样一次测试不必真的调 ffmpeg */
  if (deps.fit) await deps.fit(spoken, out, want, signal);
  else await fitLength(spoken, out, want, signal);
  return out;
}

/**
 * 变声：这一段录音原样保留（语气、节奏、停顿），只把音色换成目标样本那个人。
 *
 * 与「换音色」的不同：换音色是把文字**再念一遍**，出来的是引擎的表演；变声是把**这段录音**
 * 送进 Seed-VC，出来的还是原来那个人在说话，只是换了嗓子。所以这一档不要文字：
 * 写了也没用（它不会重新念）。
 * @param {string} work the task's own scratch folder (the converted file goes there, and goes with it)
 * @param {string} source
 * @param {string} out
 * @param {VoiceTransformAsk} ask
 * @param {VoiceTransformDeps} deps
 * @param {AbortSignal} signal
 * @param {(phase: string, pct: number, message: string) => void} report
 * @param {{ in: number, len: number } | null} segment 这一条在源文件里的那一段（秒）
 * @returns {Promise<string>} the file that was written
 */
async function voiceConvert(work, source, out, ask, deps, signal, report, segment) {
  const target = String(ask.voiceSample ?? '');
  if (!target || !existsSync(target)) {
    throw new LocalError('bad-request', '目标音色的样本不在了。', '重新选一个音色，或重新上传样本。');
  }
  if (!deps.convert) {
    throw new LocalError('runtime-missing', '这台电脑上还没有 Seed-VC。', '在 设置 → 服务 → 本机服务 里装好 Seed-VC v2，再试一次。');
  }
  report('convert', 0.2, '正在把这个声音变成另一个人的声音…');
  /* 剪片段与统一格式都在引擎那边做（deps.convert）：这里不碰 ffmpeg，
     所以这一档的逻辑可以单独测。 */
  const made = await deps.convert({
    source,
    segment: segment && segment.len > 0 ? { in: segment.in ?? 0, len: segment.len } : null,
    target,
    out,
    ...(ask.strength != null ? { strength: ask.strength } : {}),
    signal,
  });
  stopped(signal);
  if (!made || !existsSync(out)) {
    throw new LocalError('engine-failed', '变声没有做出声音。', '看 Seed-VC 的日志（设置 → 服务 → 本机服务），再试一次。');
  }
  return out;
}

/**
 * The tempo factor that makes a recording of `have` seconds last `want` seconds: the two divided. ffmpeg's `atempo`
 * is how much *faster* the audio plays — above 1 is quicker, below 1 is slower — so a recording that is too long
 * needs a factor above 1.
 *
 * The factor is kept inside 0.5–2 (what the filter accepts): past that it is better to leave the audio alone than to
 * stretch a voice badly.
 * @param {number} want the length the clip has to be
 * @param {number} have the length of the recording
 * @returns {number} the factor, or 1 when the two are the same
 */
export function tempoFactor(want, have) {
  if (!(want > 0) || !(have > 0)) return 1;
  const factor = have / want;
  if (Math.abs(factor - 1) < 0.02) return 1;
  return Math.round(Math.max(0.5, Math.min(2, factor)) * 1e6) / 1e6;
}

/**
 * The spoken audio stretched back to the length the original had: the same words spoken again take their own time, so
 * the clip would drift out of sync with the picture without this.
 * @param {string} spoken
 * @param {string} out
 * @param {number} want the length it has to be (seconds)
 * @param {AbortSignal} signal
 */
async function fitLength(spoken, out, want, signal) {
  const have = durationOf(spoken);
  const factor = tempoFactor(want, have);
  if (factor === 1) {
    await runFfmpeg(['-i', spoken, '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', out]);
  } else {
    await runFfmpeg(['-i', spoken, '-vn', '-af', `atempo=${factor.toFixed(6)}`, '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', out]);
  }
  stopped(signal);
}
