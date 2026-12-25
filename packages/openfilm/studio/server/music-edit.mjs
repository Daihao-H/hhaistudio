// @ts-check
/**
 * AI music editor over HTTP (src/music-edit/index.mjs does the work):
 *
 *   POST /api/music-edit/analyze           { project, rel, vocal? }        → { taskId }
 *   POST /api/music-edit/plan              { project, rel, targetMs, vocal?, exact? } or { analysisId, targetMs, vocal?, exact? } → { taskId }
 *   GET  /api/music-edit/tasks/<taskId>    { taskId, state, phase, progress, message?, analysisId?, summary?, plan?, error? }
 *   POST /api/music-edit/cancel            { taskId } → { ok: true }
 *
 * The analysis is keyed by source path + size + mtime and kept in memory for
 * the next plan, so changing Target Length does not decode the song again.
 * One task at a time: analysis is CPU-bound, and a second request is a 409.
 */
import { mkdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { projectFolder, sourceFile } from './separation.mjs';
import { explain } from '../../src/local-errors.mjs';
import {
  analysisSrcHash, defaultCacheDir, hydrateAnalysis, packAnalysis, readCachedAnalysis, summaryOf, writeCachedAnalysis,
} from '../../src/music-edit/index.mjs';
import { runMusicWorker } from '../../src/music-edit/worker-client.mjs';
import { allocation, inferenceGate } from '../../src/inference-gate.mjs';
import { ffmpeg } from '../../src/shared.mjs';

const AUDIO = /\.(wav|mp3|m4a|flac|aiff?|ogg|opus)$/i;
const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|flv|mpe?g|ts)$/i;
/** @type {Record<string, number>} */
const STATUS = {
  'bad-request': 400, 'busy': 409, 'cancelled': 408, 'ffmpeg-missing': 424,
  'engine-failed': 500, 'timeout': 504, 'out-of-memory': 424,
};
const TASK_TTL = 30 * 60_000;
const KEEP_ANALYSES = 6;

/** @typedef {{ analysis: any, summary: any, packed?: any, at: number }} Held */

/** @type {Map<string, any>} */
const tasks = new Map();
/** @type {Map<string, Held>} */
const analyses = new Map();
/** @type {{ taskId: string, controller: AbortController } | null} */
let running = null;

/** @param {unknown} e */
function answer(e) {
  if (e instanceof HttpError) return e;
  const err = explain(e);
  return new HttpError(STATUS[err.code] ?? 500, err.message, {
    code: err.code,
    ...(err.action ? { action: err.action } : {}),
  });
}

/** @param {string} file */
function audioFile(file) {
  if (!AUDIO.test(file)) {
    throw new HttpError(400, '这个素材不是音频文件。', { code: 'bad-request', action: '选 WAV、MP3、M4A、FLAC、AIFF、OGG 或 OPUS。' });
  }
  let seen;
  try { seen = statSync(file); } catch { throw new HttpError(404, '这个素材不在了。', { code: 'bad-request' }); }
  if (!seen.isFile()) throw new HttpError(400, '这个素材不是一个文件。', { code: 'bad-request' });
  return file;
}

/** A sound clip may point at a video's file (its sound was detached): the editor takes it too.
 * @param {string} file @returns {string} */
function mediaFile(file) {
  if (AUDIO.test(file)) return audioFile(file);
  if (!VIDEO.test(file)) {
    throw new HttpError(400, '这个素材不是音频或视频文件。', { code: 'bad-request', action: '选音频，或带声音的视频。' });
  }
  let seen;
  try { seen = statSync(file); } catch { throw new HttpError(404, '这个素材不在了。', { code: 'bad-request' }); }
  if (!seen.isFile()) throw new HttpError(400, '这个素材不是一个文件。', { code: 'bad-request' });
  return file;
}

/**
 * What analyzeTrack reads: the audio file itself, or a video's first sound track
 * extracted once into the analysis cache. The video stays the clip's source;
 * only the analysis needs PCM.
 * @param {string} file @param {string} cacheDir @param {AbortSignal} [signal]
 */
async function audioForAnalysis(file, cacheDir, signal) {
  if (AUDIO.test(file)) return audioFile(file);
  mediaFile(file);
  const seen = statSync(file);
  const hash = createHash('sha1').update(`${file}\0${seen.size}\0${seen.mtimeMs}\0hhai-video-audio-1`).digest('hex').slice(0, 20);
  const dir = join(cacheDir, 'video-audio');
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${hash}.wav`);
  try {
    const made = statSync(out);
    if (made.isFile() && made.size > 44) return out;
  } catch { /* not extracted yet */ }
  try {
    await ffmpeg(['-i', file, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', out], {
      timeoutMs: 10 * 60_000,
      what: 'extracting the video sound',
      ...(signal ? { signal } : {}),
    }).done;
  } catch (e) {
    throw new HttpError(422, `这个视频没有可用的音轨：${e instanceof Error ? e.message : String(e)}`, {
      code: 'bad-request', action: '换一个有声音的视频，或先用「分离音频」。',
    });
  }
  return out;
}

/** @param {string} taskId */
function taskView(taskId) {
  const task = tasks.get(taskId);
  if (!task) return null;
  return {
    taskId: task.taskId,
    state: task.state,
    phase: task.phase,
    progress: Math.min(1, Math.max(0, Math.round(task.progress * 1000) / 1000)),
    ...(task.message ? { message: task.message } : {}),
    ...(task.analysisId ? { analysisId: task.analysisId } : {}),
    ...(task.summary ? { summary: task.summary } : {}),
    ...(task.plan ? { plan: task.plan } : {}),
    ...(task.error ? { error: task.error } : {}),
  };
}

/** @param {string} taskId */
function keep(taskId) {
  const timer = setTimeout(() => tasks.delete(taskId), TASK_TTL);
  timer.unref?.();
}

/** @param {any} held @param {string} analysisId */
function remember(analysisId, held) {
  analyses.delete(analysisId);
  analyses.set(analysisId, held);
  while (analyses.size > KEEP_ANALYSES) analyses.delete(/** @type {string} */ (analyses.keys().next().value));
}

/**
 * One task at a time; the work runs in the background and the caller polls.
 * @param {string} kind @param {(signal: AbortSignal, task: any) => Promise<any>} work
 */
function startTask(kind, work) {
  if (running) throw new HttpError(409, '已经有一个音乐分析在跑。', { code: 'busy', action: '等它完成，或先取消它。' });
  const taskId = `mus-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const task = {
    taskId,
    kind,
    state: 'running',
    phase: kind === 'analyze' ? 'analyze' : 'plan',
    progress: 0,
    message: kind === 'analyze' ? '正在听这首歌…' : '正在规划四个版本…',
    at: Date.now(),
  };
  tasks.set(taskId, task);
  const controller = new AbortController();
  running = { taskId, controller };
  void work(controller.signal, task)
    .then((result) => {
      Object.assign(task, { state: 'done', phase: 'done', progress: 1, message: undefined, ...result });
    })
    .catch((e) => {
      const err = explain(e);
      Object.assign(task, {
        state: controller.signal.aborted ? 'cancelled' : 'error',
        progress: 1,
        message: controller.signal.aborted ? '已取消。' : undefined,
        error: controller.signal.aborted ? '已取消' : err.message,
      });
    })
    .finally(() => {
      if (running?.taskId === taskId) running = null;
      keep(taskId);
    });
  return taskId;
}

/** @param {string} taskId */
export function cancelMusicEdit(taskId) {
  const task = tasks.get(taskId);
  if (!task) return false;
  if (running?.taskId === taskId) running.controller.abort();
  return true;
}

/** @param {string} taskId */
export function musicEditTask(taskId) {
  return taskView(taskId);
}

/** Whether a music analysis or plan task is running (launch warm-up yields to it). */
export function musicEditBusy() {
  return Boolean(running);
}

/**
 * Analyze on the background Worker, then (if vocal enabled) run SCNet inside the GPU inference gate
 * on that same Worker. The Studio main thread only reads/writes the small JSON cache.
 * @param {string} source @param {{ cacheDir: string, vocal: boolean, signal: AbortSignal, task: any }} opts
 */
async function analyzeInBackground(source, { cacheDir, vocal, signal, task }) {
  const cached = readCachedAnalysis(source, { cacheDir, vocal });
  if (cached) {
    remember(cached.srcHash, { analysis: cached.analysis, summary: cached.summary, packed: cached.packed, at: Date.now() });
    task.progress = 0.98;
    task.message = '已使用缓存的分析结果';
    return { analysis: cached.analysis, summary: cached.summary, srcHash: cached.srcHash, packed: cached.packed, cacheHit: true };
  }

  const started = performance.now();
  let packed = await runMusicWorker('analyze', { file: source }, {
    signal,
    onProgress: (progress, message) => {
      task.progress = Math.min(0.09, Math.max(task.progress, progress));
      task.message = message;
    },
  });
  if (signal.aborted) throw signal.reason ?? new Error('已取消');

  if (vocal) {
    task.phase = 'vocal';
    task.progress = Math.max(task.progress, 0.1);
    task.message = '正在提取人声…';
    /* SCNet runs ONNX (CUDA when available): share the single inference permit with exports and heavy jobs. */
    const release = await inferenceGate.enter('separation', allocation('separation'), signal);
    try {
      if (signal.aborted) throw signal.reason ?? new Error('已取消');
      packed = await runMusicWorker('vocal', { file: source, packed }, {
        signal,
        onProgress: (progress, message) => {
          task.progress = Math.min(0.95, Math.max(task.progress, progress));
          task.message = message;
        },
      });
    } finally {
      release();
    }
  }

  if (signal.aborted) throw signal.reason ?? new Error('已取消');
  writeCachedAnalysis(source, packed, cacheDir);
  const analysis = hydrateAnalysis(packed);
  const srcHash = analysisSrcHash(source);
  const summary = summaryOf(packed, { cacheHit: false, srcHash, elapsedMs: Math.round(performance.now() - started) });
  remember(srcHash, { analysis, summary, packed, at: Date.now() });
  task.progress = Math.max(task.progress, 0.98);
  return { analysis, summary, srcHash, packed, cacheHit: false };
}

/**
 * Analyze one project audio file; returns the task id.
 * @param {{ project: string, rel: string, file: string, cacheDir?: string, vocal?: boolean }} asked
 */
export function startMusicAnalysis({ project, rel, file, cacheDir = defaultCacheDir(), vocal = true }) {
  if (!project || !rel || !file) throw new HttpError(400, '没有给要分析的音频。', { code: 'bad-request' });
  return startTask('analyze', async (signal, task) => {
    if (!AUDIO.test(file)) task.message = '正在提取视频音轨…';
    const source = await audioForAnalysis(file, cacheDir, signal);
    const result = await analyzeInBackground(source, { cacheDir, vocal, signal, task });
    return {
      analysisId: result.srcHash,
      summary: { ...result.summary, rel, cacheHit: result.cacheHit },
    };
  });
}

/**
 * Plan four versions for one target; reuses an analysis when the caller has one.
 * @param {{ analysisId?: string, project?: string, rel?: string, file?: string, targetMs: number, cacheDir?: string, vocal?: boolean, exact?: boolean }} asked
 */
export function startMusicPlan({ analysisId, project, rel, file, targetMs, cacheDir = defaultCacheDir(), vocal = true, exact = false }) {
  if (!Number.isFinite(targetMs) || targetMs < 200 || targetMs > 3_600_000) {
    throw new HttpError(400, '目标长度要在 0.2 秒到 1 小时之间。', { code: 'bad-request' });
  }
  if (analysisId && !analyses.has(analysisId)) {
    throw new HttpError(404, '这份分析过期了，请重新分析。', { code: 'bad-request' });
  }
  if (!analysisId && (!project || !rel || !file)) throw new HttpError(400, '没有给要规划的音频。', { code: 'bad-request' });
  return startTask('plan', async (signal, task) => {
    let held = analysisId ? analyses.get(analysisId) : null;
    if (!held) {
      const source = await audioForAnalysis(/** @type {string} */ (file), cacheDir, signal);
      const result = await analyzeInBackground(source, { cacheDir, vocal, signal, task });
      held = { analysis: result.analysis, summary: result.summary, packed: result.packed, at: Date.now() };
      analysisId = result.srcHash;
    }
    if (signal.aborted) throw signal.reason ?? new Error('已取消');
    task.progress = Math.max(task.progress, 0.92);
    task.message = '正在规划四个版本…';
    const plan = await runMusicWorker('plan', {
      packed: held.packed ?? packAnalysis(held.analysis),
      targetMs,
      vocal,
      exact,
    }, { signal });
    return { analysisId, summary: { ...held.summary, rel }, plan };
  });
}

/**
 * The API above.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function musicEditRoute(req, res, parts) {
  try {
    if (parts.length === 1 && parts[0] === 'analyze' && req.method === 'POST') {
      const body = /** @type {{ project?: unknown, rel?: unknown, vocal?: unknown } | null} */ (await readJson(req));
      const project = projectFolder(body?.project);
      const rel = typeof body?.rel === 'string' ? body.rel : '';
      const file = mediaFile(sourceFile(project, rel));
      return json(res, 200, { taskId: startMusicAnalysis({ project, rel, file, vocal: body?.vocal !== false }) });
    }
    if (parts.length === 1 && parts[0] === 'plan' && req.method === 'POST') {
      const body = /** @type {{ analysisId?: unknown, project?: unknown, rel?: unknown, targetMs?: unknown, vocal?: unknown, exact?: unknown } | null} */ (await readJson(req));
      const targetMs = Number(body?.targetMs);
      const analysisId = typeof body?.analysisId === 'string' ? body.analysisId : undefined;
      const vocal = body?.vocal !== false;
      const exact = body?.exact === true;
      if (analysisId) return json(res, 200, { taskId: startMusicPlan({ analysisId, targetMs, vocal, exact }) });
      const project = projectFolder(body?.project);
      const rel = typeof body?.rel === 'string' ? body.rel : '';
      const file = mediaFile(sourceFile(project, rel));
      return json(res, 200, { taskId: startMusicPlan({ project, rel, file, targetMs, vocal, exact }) });
    }
    if (parts.length === 2 && parts[0] === 'tasks' && req.method === 'GET') {
      const task = musicEditTask(parts[1]);
      if (!task) throw new HttpError(404, '没有这个音乐编辑任务。', { code: 'bad-request' });
      return json(res, 200, task);
    }
    if (parts.length === 1 && parts[0] === 'cancel' && req.method === 'POST') {
      const body = /** @type {{ taskId?: unknown } | null} */ (await readJson(req));
      const taskId = typeof body?.taskId === 'string' ? body.taskId : '';
      if (!taskId) throw new HttpError(400, '没有给 taskId。', { code: 'bad-request' });
      if (!cancelMusicEdit(taskId)) throw new HttpError(404, '没有这个音乐编辑任务。', { code: 'bad-request' });
      return json(res, 200, { ok: true });
    }
    throw new HttpError(404, 'no such music-edit request', { code: 'bad-request' });
  } catch (e) {
    throw answer(e);
  }
}
