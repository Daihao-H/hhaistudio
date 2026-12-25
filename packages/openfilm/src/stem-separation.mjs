// @ts-check
/**
 * AI four-stem separation on this computer: a song's vocals, drums, bass and other, by SCNet over ONNX
 * (`@audio/neural-separate`). One task at a time, its phases said as they happen (decode → infer → mux), and every
 * stem written beside the project's other sound as a 44.1 kHz · 16 bit · stereo WAV.
 *
 *   <models root>/audio-sep/<model>/<model>.int8.onnx   the weights, fetched from hf-mirror.com first
 *
 * The models root is the one every local model of this app shares (`~/.hhai-studio/models`, src/local-weights.mjs
 * homeModelsRoot), so nothing is ever written into the install: the weights are 13–45 MB and may be on another disk.
 *
 * The weights are the compact int8 builds the library's author hosts on Hugging Face (audiojs/scnet-large,
 * audiojs/scnet): `scnet-large.int8.onnx` (45,082,486 bytes; the float32 export is 169 MB) and `scnet.int8.onnx`
 * (12,900,277 bytes). Their SHA-256 is the one `separate.js` publishes, checked once after the download, so a torn or
 * altered file never looks installed.
 *
 * The download goes to hf-mirror.com first (huggingface.co times out on some networks), continues a half-written file
 * with `Range`, reports percent, and can be cancelled; the `.part` is kept for next time. One download and one
 * separation at a time: they share the disk and the model's memory.
 *
 * Inference reads a WAV's PCM directly when it is already 44.1 kHz; anything else (mp3, m4a, flac, another rate) goes
 * through the sample pipeline the engines already use (src/audio-sample.mjs normalizeSample). CUDA is tried when the
 * card allows it and CPU is used when onnxruntime says no (or fails mid-run), the provider said in the task's message.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { createHash } from 'node:crypto';
import {
  closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { availableParallelism } from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { LocalError, explain } from './local-errors.mjs';
import { logRun } from './local-log.mjs';
import { cleanWorkDir, makeWorkDir, workRoot } from './audio-work.mjs';
import { normalizeSample } from './audio-sample.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { homeModelsRoot } from './local-weights.mjs';

/** The sample rate everything is separated and written at (SCNet's own). */
export const SEPARATION_RATE = 44100;
/** The four stems, in the order a song is usually shown in. */
export const STEM_KEYS = Object.freeze(['vocals', 'drums', 'bass', 'other']);

/**
 * One model, as the page and the downloader need it. `bytes` is the hosted file's exact size (the compact int8 build);
 * `repo` is the Hugging Face repository (`audiojs/...`), `file` the name inside it, `sha256` the digest publish there.
 * @typedef {{
 *   id: string, name: string, license: string, bytes: number, stems: readonly string[],
 *   repo: string, file: string, sha256: string,
 * }} SeparationModel
 */

/** The models Studio offers: the big one by default, the small one for a CPU-only machine. @type {ReadonlyArray<SeparationModel>} */
export const SEPARATION_MODELS = Object.freeze([
  {
    id: 'scnet-large',
    name: 'SCNet-large',
    license: 'MIT',
    bytes: 45_082_486,
    stems: STEM_KEYS,
    repo: 'audiojs/scnet-large',
    file: 'scnet-large.int8.onnx',
    sha256: 'b2dc586a1e0e6c0afe4915e9057ea29111397b7bbf589edc3d85de91de79cd72',
  },
  {
    id: 'scnet',
    name: 'SCNet',
    license: 'MIT',
    bytes: 12_900_277,
    stems: STEM_KEYS,
    repo: 'audiojs/scnet',
    file: 'scnet.int8.onnx',
    sha256: '98228931494151762a1c4ab1ec7899a894b1f81fd4a509921a9d2f9bacc50845',
  },
]);

/**
 * The default model: the small SCNet, ~4x the speed of scnet-large here (60 s of song: 21 s against 76 s). The large
 * one stays one click away for a song that deserves it.
 */
export const DEFAULT_SEPARATION_MODEL = 'scnet';

/**
 * How far each inference window moves through the song, as a share of its length: 0.5 = two windows overlap, half the
 * work of the library's 0.25 default and the overlap the RoFormer presets use (measured 205 s → 76 s on 60 s of song).
 */
const SEPARATION_STEP = 0.5;

/** The models the page shows, in the order it shows them. */
export const separationModelIds = SEPARATION_MODELS.map((one) => one.id);

/** One model by id, or null. @param {string} id @returns {SeparationModel | null} */
export const findModel = (id) => SEPARATION_MODELS.find((one) => one.id === id) ?? null;

/** The mirrors, the one that works here first (huggingface.co 直连超时). */
export const MIRRORS = Object.freeze(['https://hf-mirror.com', 'https://huggingface.co']);

/**
 * A model file's address on a mirror: https://hf-mirror.com/audiojs/<repo>/resolve/main/<file>.
 * @param {SeparationModel} model @param {string} mirror
 */
export const weightUrl = (model, mirror) => `${mirror.replace(/\/+$/, '')}/${model.repo}/resolve/main/${model.file}`;

/** Where separation weights go when nothing says otherwise: the models root every local model shares, under audio-sep/. */
export const separationRoot = () => (process.env.OPENFILM_SEP_MODELS ?? '').trim() || join(homeModelsRoot(), 'audio-sep');

/** One model's folder: <models root>/audio-sep/<id>/. @param {string} id @param {string} [root] */
export const modelDir = (id, root = separationRoot()) => join(root, id);

/** One model's weight file. @param {string} id @param {string} [root] */
export function modelWeightPath(id, root = separationRoot()) {
  const model = findModel(id);
  if (!model) throw new LocalError('bad-request', '没有这个分离模型。', `可选：${separationModelIds.join('、')}。`);
  return join(modelDir(id, root), model.file);
}

/**
 * Whether a model's weight file is here and of the size its publisher lists (a torn file is not installed).
 * @param {string} id @param {string} [root]
 */
export function modelInstalled(id, root = separationRoot()) {
  const model = findModel(id);
  if (!model) return false;
  try {
    const seen = statSync(modelWeightPath(id, root));
    return seen.isFile() && seen.size === model.bytes;
  } catch { return false; }
}

/** @typedef {{ pct: number, state: 'running' | 'verifying' | 'done' | 'failed', error?: string }} DownloadState */

/** Where this Studio's downloads are, by model id. @type {Map<string, DownloadState>} */
const downloads = new Map();
/** The one download this Studio is running. @type {{ id: string, controller: AbortController } | null} */
let downloading = null;

/** One model's download, as the page shows it; null when none was asked for in this run of Studio. @param {string} id */
export const downloadState = (id) => downloads.get(id) ?? null;

/** Stop the running download; its `.part` stays for next time. */
export function cancelModelDownload() {
  downloading?.controller.abort();
}

/**
 * The models as the page reads them: what each is, whether it is installed, and how its download stands.
 * @param {string} [root]
 */
export function separationModels(root = separationRoot()) {
  return SEPARATION_MODELS.map((model) => {
    const download = downloadState(model.id);
    return {
      id: model.id,
      name: model.name,
      license: model.license,
      bytes: model.bytes,
      installed: modelInstalled(model.id, root),
      default: model.id === DEFAULT_SEPARATION_MODEL,
      download: download ? { pct: download.pct, state: download.state, ...(download.error ? { error: download.error } : {}) } : null,
    };
  });
}

/** @param {string} id @param {Partial<DownloadState>} patch */
function markDownload(id, patch) {
  const held = downloads.get(id);
  if (held) downloads.set(id, { ...held, ...patch });
}

/**
 * Start fetching a model's weights, in the background (the page reads the percent from `separationModels`). One at a
 * time: asking for the second while the first runs is refused, asking for the one already running does nothing.
 * @param {string} id @param {string} [root]
 */
export function installModel(id, root = separationRoot()) {
  const model = findModel(id);
  if (!model) throw new LocalError('bad-request', '没有这个分离模型。', `可选：${separationModelIds.join('、')}。`);
  if (modelInstalled(id, root)) {
    downloads.set(id, { pct: 100, state: 'done' });
    return;
  }
  if (downloading) {
    if (downloading.id === id) return;
    throw new LocalError('busy', '已经有一个分离模型在下载。', '等它下完，或先取消它。');
  }
  const controller = new AbortController();
  downloading = { id, controller };
  downloads.set(id, { pct: 0, state: 'running' });
  void downloadWeight(model, root, controller.signal)
    .then(() => markDownload(id, { pct: 100, state: 'done' }))
    .catch((e) => {
      const err = e instanceof LocalError ? e : new LocalError('download-failed', `下载失败：${e instanceof Error ? e.message : String(e)}`, '检查网络后重试；已下载的部分会保留。', { detail: e instanceof Error ? e.stack ?? e.message : String(e) });
      markDownload(id, { state: 'failed', error: err.message });
      logRun({ task: 'separation', verb: 'download', model: id, ok: false, code: err.code, error: err.message, detail: err.detail });
    })
    .finally(() => {
      if (downloading?.controller === controller) downloading = null;
    });
}

/**
 * One weight file into `<root>/<id>/`, from the first mirror that answers: resumed from `.part`, its whole size and
 * SHA-256 checked before it is renamed into place.
 * @param {SeparationModel} model @param {string} root @param {AbortSignal} signal
 */
async function downloadWeight(model, root, signal) {
  const at = modelWeightPath(model.id, root);
  const part = `${at}.part`;
  mkdirSync(dirname(at), { recursive: true });
  const progress = (/** @type {number} */ got) => markDownload(model.id, { pct: Math.min(100, Math.round((got / model.bytes) * 100)) });
  let got = existsSync(part) ? statSync(part).size : 0;
  /* a `.part` bigger than the file the publisher lists is not a resumable prefix: start it over */
  if (got > model.bytes) { rmSync(part, { force: true }); got = 0; }
  progress(Math.min(got, model.bytes));
  for (const mirror of MIRRORS) {
    if (got >= model.bytes) break;
    try {
      await fetchInto(weightUrl(model, mirror), part, got, model.bytes, signal, progress);
    } catch (e) {
      if (signal.aborted) throw cancelledDownload();
      got = existsSync(part) ? statSync(part).size : 0;
      if (mirror === MIRRORS[MIRRORS.length - 1]) throw e;
      continue;
    }
    got = existsSync(part) ? statSync(part).size : 0;
  }
  if (signal.aborted) throw cancelledDownload();
  if (got !== model.bytes) {
    throw new LocalError('download-short', `「${model.name}」下载不完整（${got} / ${model.bytes} 字节）。`, '再点一次安装，会接着下。');
  }
  markDownload(model.id, { state: 'verifying', pct: 100 });
  const seen = await digest(part);
  if (seen !== model.sha256) {
    rmSync(part, { force: true });
    throw new LocalError('checksum', `「${model.name}」下载后校验不符（文件可能被改动或没下完）。`, '重新下载；如果总是不符，换一个网络再试。');
  }
  renameSync(part, at);
  logRun({ task: 'separation', verb: 'download', model: model.id, ok: true, bytes: model.bytes, path: at });
}

/** @returns {LocalError} */
const cancelledDownload = () => new LocalError('cancelled', '下载被停掉了。', '已下载的部分保留着，再点安装会接着下。');

/** A file's SHA-256, read in chunks. @param {string} at */
async function digest(at) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(at, { highWaterMark: 8 << 20 })) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Fetch into `part`, appending when it already has bytes (a server that ignores `Range` starts the file over).
 * @param {string} url @param {string} part @param {number} from @param {number} total @param {AbortSignal} signal
 * @param {(got: number) => void} report
 */
async function fetchInto(url, part, from, total, signal, report) {
  const res = await fetch(url, { signal, headers: from > 0 ? { range: `bytes=${from}-` } : {}, redirect: 'follow' });
  if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);
  const startAt = from > 0 && res.status === 200 ? 0 : from;
  if (!res.body) throw new Error('没有响应内容');
  const stream = Readable.fromWeb(/** @type {any} */ (res.body));
  let got = startAt;
  let last = 0;
  stream.on('data', (/** @type {Buffer} */ chunk) => {
    got += chunk.length;
    const now = Date.now();
    if (now - last < 400) return;
    last = now;
    report(Math.min(total, got));
  });
  await pipeline(stream, createWriteStream(part, { flags: startAt > 0 ? 'a' : 'w' }), { signal });
  report(Math.min(total, existsSync(part) ? statSync(part).size : got));
}

/** @typedef {'decode' | 'infer' | 'mux' | 'done' | 'error'} SeparationPhase */
/** @typedef {{ key: string, rel: string, duration: number }} StemFile */
/**
 * A task as the page polls it.
 * @typedef {{
 *   taskId: string, state: 'running' | 'done' | 'error' | 'cancelled', phase: SeparationPhase,
 *   progress: number, message?: string, stems?: StemFile[], error?: string,
 *   at: number, provider?: string, elapsedMs?: number,
 * }} SeparationTask
 */

/** Tasks this Studio has run, by id (kept for half an hour after they end). @type {Map<string, SeparationTask>} */
const tasks = new Map();
/** The one separation running now. @type {{ taskId: string, controller: AbortController } | null} */
let running = null;

/** @param {string} taskId */
const keepTask = (taskId) => {
  const timer = setTimeout(() => tasks.delete(taskId), 30 * 60_000);
  timer.unref?.();
};

/**
 * One task, as the contract's fields (and nothing else). Null when there is no such task.
 * @param {string} taskId
 */
export function separationTask(taskId) {
  const task = tasks.get(taskId);
  if (!task) return null;
  return {
    taskId: task.taskId,
    state: task.state,
    phase: task.phase,
    progress: Math.min(1, Math.max(0, Math.round(task.progress * 1000) / 1000)),
    ...(task.message ? { message: task.message } : {}),
    ...(task.stems ? { stems: task.stems } : {}),
    ...(task.error ? { error: task.error } : {}),
  };
}

/** Stop the task; the pipeline notices between chunks and stems and removes what it has written. @param {string} taskId */
export function cancelSeparation(taskId) {
  if (!tasks.has(taskId)) return false;
  if (running?.taskId === taskId) running.controller.abort();
  return true;
}

/** @param {SeparationTask} task @param {Partial<SeparationTask>} patch */
function setTask(task, patch) {
  Object.assign(task, patch);
  tasks.set(task.taskId, task);
}

/** Throw the one error a cancellation is. @param {AbortSignal} signal */
function stopped(signal) {
  if (signal.aborted) throw new LocalError('cancelled', '这次分离被停掉了。', '（不用做什么；可以再来一次。）');
}

/**
 * Begin separating. Everything that can be refused is refused here, before a task exists: the model, the stems, and
 * whether the model is installed. The work itself runs in the background; the task is polled by `separationTask`.
 * @param {{
 *   project: string, rel: string, source: string, stems: string[], model?: string, root?: string,
 * }} asked
 * @returns {string} the task id
 */
export function startSeparation({ project, rel, source, stems, model = DEFAULT_SEPARATION_MODEL, root = separationRoot() }) {
  if (typeof project !== 'string' || !project) throw new LocalError('bad-request', '没有给工程路径。', '先打开一个工程。');
  if (typeof source !== 'string' || !source) throw new LocalError('bad-request', '没有给要分离的音频。', '选工程里的一段音频再试。');
  const chosen = findModel(model);
  if (!chosen) throw new LocalError('bad-request', '没有这个分离模型。', `可选：${separationModelIds.join('、')}。`);
  if (!Array.isArray(stems) || !stems.length) throw new LocalError('bad-request', '先选要分离的音轨。', `四轨是 ${STEM_KEYS.join('、')}。`);
  const unknown = stems.find((key) => !STEM_KEYS.includes(key));
  if (unknown !== undefined) {
    throw new LocalError('bad-request', `没有「${String(unknown)}」这一轨。`, `四轨是 ${STEM_KEYS.join('、')}。`);
  }
  const wanted = STEM_KEYS.filter((key) => /** @type {string[]} */ (stems).includes(key));
  if (!modelInstalled(chosen.id, root)) {
    throw new LocalError('model-missing', `还没有下载「${chosen.name}」模型。`, '先在 设置 → 服务 → 本机服务 里点它的「安装」。');
  }
  if (running) throw new LocalError('busy', '已经有一个分离任务在跑。', '等它完成，或先取消它。');
  const taskId = `sep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  /** @type {SeparationTask} */
  const task = { taskId, state: 'running', phase: 'decode', progress: 0, message: '正在读取音频…', at: Date.now() };
  tasks.set(taskId, task);
  const controller = new AbortController();
  running = { taskId, controller };
  void runSeparation(task, { project, rel, source, stems: wanted, model: chosen, root, signal: controller.signal })
    .catch(() => { /* the task says why */ })
    .finally(() => {
      if (running?.taskId === taskId) running = null;
      keepTask(taskId);
    });
  return taskId;
}

/**
 * The pipeline: decode → infer → mux. What it wrote is removed when it fails or is cancelled, and its work folder
 * always goes; the ONNX sessions are freed before either happens.
 * @param {SeparationTask} task
 * @param {{ project: string, rel: string, source: string, stems: string[], model: SeparationModel, root: string, signal: AbortSignal }} asked
 */
async function runSeparation(task, { project, rel, source, stems, model, root, signal }) {
  const started = Date.now();
  const work = makeWorkDir('separation', { root: workRoot() });
  /** @type {string[]} */
  const written = [];
  /** The sessions of the run, put here by the pipeline's loader callback; freed in the finally. */
  /** @type {{ current: { freeAll: () => void } | null }} */
  const sessions = { current: null };
  try {
    setTask(task, { phase: 'decode', progress: 0.01, message: '正在读取音频…' });
    const channels = await decodeToStereo(source, work, signal);
    stopped(signal);
    const seconds = channels[0].length / SEPARATION_RATE;

    setTask(task, { phase: 'infer', progress: 0.1, message: '正在分离四轨…' });
    const made = await separateChannels(channels, {
      model,
      root,
      stems,
      signal,
      onProgress: ({ chunk, totalChunks }) => {
        stopped(signal);
        const share = totalChunks > 0 ? Math.min(1, chunk / totalChunks) : 0;
        setTask(task, { progress: 0.1 + 0.72 * share, message: totalChunks > 1 ? `正在分离四轨…（${chunk}/${totalChunks}）` : '正在分离四轨…' });
      },
      onLoader: (/** @type {{ freeAll: () => void }} */ one) => { sessions.current = one; },
    });
    stopped(signal);

    setTask(task, { phase: 'mux', progress: 0.85, message: '正在写入音轨…' });
    const folder = join(project, 'assets', 'audio');
    mkdirSync(folder, { recursive: true });
    const taken = new Set(readdirSync(folder).map((name) => name.toLowerCase()));
    const base = stemBase(rel);
    /** @type {StemFile[]} */
    const files = [];
    for (let i = 0; i < stems.length; i++) {
      stopped(signal);
      const key = stems[i];
      const data = made.stems[key];
      if (!Array.isArray(data) || !data.length || !data[0]?.length) {
        throw new LocalError('engine-failed', `模型没有给出「${key}」这一轨。`, '换一个模型再试，或看日志里的最后几行。');
      }
      const name = uniqueStemName(base, key, taken);
      const at = join(folder, name);
      written.push(at);
      writeWav16(at, data, SEPARATION_RATE);
      files.push({ key, rel: `assets/audio/${name}`, duration: Math.round((data[0].length / SEPARATION_RATE) * 1000) / 1000 });
      /* the stem is on disk now: its floats need not stay in memory while the next one is written */
      delete made.stems[key];
      setTask(task, { progress: 0.85 + 0.14 * ((i + 1) / stems.length), message: `正在写入 ${key}…` });
    }

    const elapsed = Date.now() - started;
    const provider = made.provider;
    setTask(task, {
      state: 'done', phase: 'done', progress: 1, stems: files,
      message: `四轨分离完成（${provider}，用时 ${(elapsed / 1000).toFixed(1)} 秒，实时因子 ${(elapsed / 1000 / Math.max(0.001, files[0]?.duration ?? 0)).toFixed(1)}）。`,
      provider, elapsedMs: elapsed,
    });
    logRun({
      task: 'separation', verb: 'stems', model: model.id, ok: true, ms: elapsed, path: project,
      params: { stems, seconds: Math.round(seconds * 1000) / 1000, provider, realTimeFactor: elapsed / 1000 / Math.max(0.001, seconds) },
    });
  } catch (e) {
    for (const at of written) rmSync(at, { force: true });
    const why = signal.aborted || (e instanceof LocalError && e.code === 'cancelled');
    if (why) {
      setTask(task, { state: 'cancelled', message: '已取消，写了一半的音轨已经删掉。' });
      logRun({ task: 'separation', verb: 'stems', model: model.id, ok: false, code: 'cancelled', ms: Date.now() - started });
    } else {
      const err = explain(e);
      setTask(task, { state: 'error', phase: 'error', error: err.message, message: err.message });
      logRun({ task: 'separation', verb: 'stems', model: model.id, ok: false, code: err.code, error: err.message, detail: err.detail, ms: Date.now() - started });
    }
  } finally {
    try { sessions.current?.freeAll(); } catch { /* the library frees its sessions too */ }
    try { cleanWorkDir(work, { root: workRoot() }); } catch { /* it goes with the next sweep */ }
  }
}

/**
 * One separation call, on the card first and on the CPU when the card (or its provider) says no.
 * @param {Float32Array[]} channels
 * @param {{ model: SeparationModel, root: string, stems: string[], signal: AbortSignal,
 *   onProgress: (p: { chunk: number, totalChunks: number }) => void, onLoader: (loader: { freeAll: () => void }) => void,
 *   step?: number }} asked
 * @returns {Promise<{ stems: Record<string, Float32Array[]>, provider: string }>}
 */
export async function separateChannels(channels, { model, root, stems, signal, onProgress, onLoader, step = SEPARATION_STEP }) {
  const separate = await loadSeparator();
  const attempt = async (/** @type {boolean} */ wantCard) => {
    const loader = await makeLoader(wantCard);
    onLoader(loader);
    try {
      const result = await separate(channels, {
        sampleRate: SEPARATION_RATE,
        model: model.id,
        weights: root,
        targets: stems,
        session: loader.session,
        progress: onProgress,
        step,
        wiener: 1,
      });
      return { stems: result.stems, provider: loader.provider() };
    } catch (e) {
      /* what it ran on, so the caller knows whether another attempt could go anywhere */
      if (e && typeof e === 'object') Object.assign(e, { separationProvider: loader.provider() });
      throw e;
    } finally {
      loader.freeAll();
    }
  };
  try {
    return await attempt(true);
  } catch (e) {
    if (signal.aborted) throw e;
    /* the card's provider answered but could not finish: the CPU finishes the same graph (slowly, correctly). A CPU
       failure is a plain failure (retrying it would only take twice as long). */
    if (/** @type {{ separationProvider?: string }} */ (e)?.separationProvider !== 'CUDA') throw e;
    return await attempt(false);
  }
}

/** The separation library, imported once. @type {Promise<any> | null} */
let separatorModule = null;

/** @returns {Promise<(audio: Float32Array[], opts: Record<string, unknown>) => Promise<{ stems: Record<string, Float32Array[]> }>>} */
function loadSeparator() {
  if (!separatorModule) {
    separatorModule = import('@audio/neural-separate').catch((e) => {
      separatorModule = null;
      throw new LocalError('runtime-missing', '本机缺少 AI 分离组件（@audio/neural-separate）。', '重新安装应用，或运行 pnpm install 后再试。', { detail: e instanceof Error ? e.message : String(e) });
    });
  }
  return separatorModule.then((/** @type {any} */ mod) => mod.default ?? mod);
}

/**
 * Keep activation arena defaults (cheaper chunks), but cap ONNX's CPU pool so its spin-wait threads never
 * starve the Studio UI / audio render threads on many-core new machines. ~70% of cores, 2..16, one inter-op thread.
 */
export const SESSION_OPTIONS = Object.freeze({
  intraOpNumThreads: Math.max(2, Math.min(16, Math.floor(availableParallelism() * 0.7))),
  interOpNumThreads: 1,
});

/**
 * A session factory for the library: the card when asked for, the CPU when the card's provider is not there (or not
 * usable). Every session it makes is kept so that it can be released explicitly when the run ends.
 * @param {boolean} wantCard
 */
async function makeLoader(wantCard) {
  /** @type {any} */
  let runtime;
  try {
    runtime = await import('@audio/neural-runtime');
  } catch (e) {
    throw new LocalError('runtime-missing', '本机缺少本地模型的运行组件（onnxruntime）。', '重新安装应用后再试。', { detail: e instanceof Error ? e.message : String(e) });
  }
  /** @type {any[]} */
  const made = [];
  let provider = 'CPU';
  let cardDead = !wantCard;
  /** @type {(spec: unknown, opts: Record<string, unknown>) => Promise<any>} */
  const session = async (spec) => {
    if (!cardDead) {
      try {
        const one = await runtime.load(spec, { backend: 'node', executionProviders: ['cuda'], sessionOptions: SESSION_OPTIONS });
        made.push(one);
        provider = 'CUDA';
        return one;
      } catch {
        /* no CUDA provider in this onnxruntime-node build, no driver, or no card: the CPU runs it */
        cardDead = true;
        provider = 'CPU';
      }
    }
    const one = await runtime.load(spec, { backend: 'node', sessionOptions: SESSION_OPTIONS });
    made.push(one);
    return one;
  };
  return {
    session,
    provider: () => provider,
    freeAll: () => {
      for (const one of made) { try { one.free?.(); } catch { /* already freed */ } }
      made.length = 0;
    },
  };
}

/**
 * The source as 44.1 kHz stereo float channels: a WAV's PCM read directly when it is already at that rate, anything
 * else through the sample pipeline (ffmpeg to the same WAV the engines get).
 * @param {string} source @param {string} work @param {AbortSignal} signal
 * @returns {Promise<Float32Array[]>}
 */
export async function decodeToStereo(source, work, signal) {
  const shape = wavShape(source);
  if (shape && shape.sampleRate === SEPARATION_RATE && (shape.channels === 1 || shape.channels === 2)
    && ((shape.format === 1 && (shape.bitsPerSample === 16 || shape.bitsPerSample === 24 || shape.bitsPerSample === 32))
      || (shape.format === 3 && shape.bitsPerSample === 32))) {
    return readWavChannels(source, shape);
  }
  const out = join(work, 'input.wav');
  await normalizeSample(source, { out, loudness: false, programs: ffmpegPrograms() });
  stopped(signal);
  const made = wavShape(out);
  if (!made) throw new LocalError('sample-bad', '这段音频转不出来（ffmpeg 没有给出可读的 wav）。', '换一段能正常播放的音频试试。');
  return readWavChannels(out, made);
}

/**
 * A WAV's format and where its samples are, read from the head of the file (the first 64 KB: a `data` chunk header
 * further in is rare, and sending that file through ffmpeg is always correct).
 * @param {string} file
 * @returns {{ format: number, channels: number, sampleRate: number, blockAlign: number, bitsPerSample: number,
 *   dataOffset: number, dataBytes: number, frames: number } | null}
 */
export function wavShape(file) {
  let fd = -1;
  try {
    fd = openSync(file, 'r');
    const head = Buffer.alloc(64 * 1024);
    const read = readSync(fd, head, 0, head.length, 0);
    const bytes = head.subarray(0, read);
    if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') return null;
    let at = 12;
    /** @type {{ format: number, channels: number, sampleRate: number, blockAlign: number, bitsPerSample: number } | null} */
    let fmt = null;
    /** @type {{ offset: number, bytes: number } | null} */
    let data = null;
    while (at + 8 <= bytes.length) {
      const id = bytes.toString('ascii', at, at + 4);
      const size = bytes.readUInt32LE(at + 4);
      const body = at + 8;
      if (id === 'fmt ' && size >= 16 && body + 16 <= bytes.length) {
        fmt = {
          format: bytes.readUInt16LE(body),
          channels: bytes.readUInt16LE(body + 2),
          sampleRate: bytes.readUInt32LE(body + 4),
          blockAlign: bytes.readUInt16LE(body + 12),
          bitsPerSample: bytes.readUInt16LE(body + 14),
        };
      } else if (id === 'data') {
        data = { offset: body, bytes: Math.max(0, Math.min(size, statSync(file).size - body)) };
        break;
      }
      at = body + size + (size & 1);
    }
    if (!fmt || !data || !fmt.channels || !fmt.sampleRate || !fmt.bitsPerSample) return null;
    return { ...fmt, dataOffset: data.offset, dataBytes: data.bytes, frames: Math.floor(data.bytes / Math.max(1, fmt.blockAlign)) };
  } catch {
    return null;
  } finally {
    if (fd >= 0) { try { closeSync(fd); } catch { /* already closed */ } }
  }
}

/**
 * A WAV's samples as float channels, PCM 8/16/24/32-bit or 32-bit float. Mono is returned once (the library duplicates
 * it itself); more than two channels are downmixed to the first two' average, so a surround file still separates.
 * @param {string} file @param {NonNullable<ReturnType<typeof wavShape>>} shape
 * @returns {Float32Array[]}
 */
export function readWavChannels(file, shape) {
  const whole = readFileSync(file);
  const bytesPer = shape.bitsPerSample / 8;
  const count = shape.frames;
  /** @type {Float32Array[]} */
  const channels = Array.from({ length: Math.max(1, shape.channels) }, () => new Float32Array(count));
  const data = shape.dataOffset;
  for (let i = 0, at = data; i < count; i++, at += shape.blockAlign) {
    for (let c = 0; c < shape.channels; c++) {
      const p = at + c * bytesPer;
      if (p + bytesPer > whole.length) break;
      let x = 0;
      if (shape.format === 3 && shape.bitsPerSample === 32) x = whole.readFloatLE(p);
      else if (shape.bitsPerSample === 16) x = whole.readInt16LE(p) / 32768;
      else if (shape.bitsPerSample === 24) x = whole.readIntLE(p, 3) / 8388608;
      else if (shape.bitsPerSample === 32) x = whole.readInt32LE(p) / 2147483648;
      else if (shape.bitsPerSample === 8) x = (whole.readUInt8(p) - 128) / 128;
      channels[c][i] = Number.isFinite(x) ? x : 0;
    }
  }
  if (channels.length <= 2) return channels;
  const mixed = new Float32Array(count);
  for (const one of channels) for (let i = 0; i < count; i++) mixed[i] += one[i] / channels.length;
  return [mixed, mixed];
}

/** The file name a source is known by, without its extension: `assets/audio/song.mp3` → `song`. @param {string} rel */
export function stemBase(rel) {
  const name = basename(String(rel ?? '').split('\\').join('/'));
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[. ]+$/g, '').trim();
  return base || 'audio';
}

/**
 * A stem's file name: `<base>_<stem>.wav`, and `-2`, `-3`… when that name is already taken (case ignored, as Windows
 * does). `taken` is updated with the name chosen.
 * @param {string} base @param {string} stem @param {Set<string>} taken
 */
export function uniqueStemName(base, stem, taken) {
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${base}_${stem}.wav` : `${base}_${stem}-${n}.wav`;
    if (!taken.has(name.toLowerCase())) {
      taken.add(name.toLowerCase());
      return name;
    }
  }
}

/**
 * Write float channels as 44.1 kHz (or `sampleRate`) · 16 bit · stereo WAV, through a `.part` file so a torn write
 * never looks finished. A mono input is written to both sides; the first two channels are used otherwise; values are
 * clamped to ±1.
 * @param {string} file @param {Float32Array[]} channels @param {number} [sampleRate]
 */
export function writeWav16(file, channels, sampleRate = SEPARATION_RATE) {
  if (!channels.length || !channels[0]?.length) throw new LocalError('engine-failed', '这一轨是空的。', '换一个模型再试。');
  const use = channels.length === 1 ? [channels[0], channels[0]] : channels.slice(0, 2);
  const count = use[0].length;
  const dataBytes = count * use.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(use.length, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * use.length * 2, 28);
  buf.writeUInt16LE(use.length * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  let at = 44;
  for (let i = 0; i < count; i++) {
    for (const channel of use) {
      const x = Math.max(-1, Math.min(1, channel[i] ?? 0));
      buf.writeInt16LE(Math.round(x * 32767), at);
      at += 2;
    }
  }
  const part = `${file}.part`;
  try {
    writeFileSync(part, buf);
    renameSync(part, file);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

/**
 * How long a 16-bit WAV plays, in seconds (a written stem's duration, as the page says it).
 * @param {string} file
 */
export function wavSeconds(file) {
  const shape = wavShape(file);
  if (!shape || !shape.sampleRate || !shape.blockAlign) return 0;
  return Math.round((shape.frames / shape.sampleRate) * 1000) / 1000;
}
