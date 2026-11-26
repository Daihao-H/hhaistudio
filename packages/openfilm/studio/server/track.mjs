// @ts-check
/** Translation-only motion tracking: a feature is followed through a video, then written as clip-local translate keys. */
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { clipKind, clipSpan, FILM_FILE } from '../../src/film-doc.mjs';
import { motionFromPoints } from '../../src/track.mjs';
import { beginTrack, endTrack, reportTrack, trackProgress } from '../../src/track-progress.mjs';
import { MediaError, probe } from './derived.mjs';
import { FileError, readable } from './files.mjs';
import { readProjectFilm } from './film.mjs';
import { HttpError, json, readJson } from './http.mjs';

const ANALYSIS_WIDTH = 160;
const MAX_FPS = 12;

/** @returns {Error} */
const trackingAbort = () => {
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
};
/** @param {AbortSignal | undefined} signal */
const throwIfTrackingAborted = (signal) => { if (signal?.aborted) throw trackingAbort(); };

/** @param {unknown} raw @returns {import('../../src/track.mjs').Roi} */
function trackingRoi(raw) {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'roi: choose a tracking feature.');
  const roi = /** @type {Record<string, unknown>} */ (raw);
  const numbers = ['x', 'y', 'w', 'h'].map((key) => Number(roi[key]));
  if (numbers.some((value) => !Number.isFinite(value))) throw new HttpError(400, 'roi: x, y, w and h must be numbers.');
  const [x, y, w, h] = /** @type {[number, number, number, number]} */ (numbers);
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) {
    throw new HttpError(400, 'roi: the tracking feature must be inside the frame.');
  }
  return { x, y, w, h };
}

/** @param {unknown} raw @returns {[number, number, number, number] | undefined} */
function trackingMatrix(raw) {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length !== 4 || raw.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new HttpError(400, 'matrix: four finite numbers are required.');
  }
  return /** @type {[number, number, number, number]} */ (raw);
}

/**
 * @param {string} root @param {string} clipId @param {import('../../src/track.mjs').Roi} roi
 * @param {{ signal?: AbortSignal, stabilize?: boolean, matrix?: [number, number, number, number], onProgress?: (pct: number) => void }} [options]
 */
export async function trackClip(root, clipId, roi, options = {}) {
  throwIfTrackingAborted(options.signal);
  const film = await readProjectFilm(root);
  const clip = film.value?.tracks?.flatMap((track) => track.clips ?? []).find((one) => one.id === clipId);
  if (!clip) throw new HttpError(404, 'clip: this clip is no longer in the film.');
  if (clipKind(clip.src) !== 'video') throw new HttpError(400, 'clip: tracking needs a video clip.');
  const abs = readable(root, clip.src);
  if (!(await stat(abs).catch(() => null))?.isFile()) throw new HttpError(404, 'clip: the video is no longer there.');
  const media = await probe(root, clip.src);
  const span = clipSpan(clip, media.duration, clipId);
  if (!(span.to > span.from)) throw new HttpError(400, 'clip: this video clip has no duration to track.');

  const width = Math.max(32, Math.min(ANALYSIS_WIDTH, Math.round(media.width || ANALYSIS_WIDTH))) & ~1;
  const height = Math.max(2, Math.round(width * (media.height || 9) / (media.width || 16))) & ~1;
  const fps = Math.max(1, Math.min(MAX_FPS, media.fps || 10));
  const expected = Math.max(2, Math.ceil((span.to - span.from) * fps));
  /** @type {import('../../src/track.mjs').TrackPoint[]} */
  const points = await new Promise((resolve, reject) => {
    throwIfTrackingAborted(options.signal);
    /** @type {Worker} */
    let worker;
    try {
      worker = new Worker(new URL('./track-worker.mjs', import.meta.url), {
        workerData: { abs, span, width, height, fps, expected, roi },
      });
    } catch (error) {
      reject(new MediaError(error instanceof Error ? error.message : String(error)));
      return;
    }
    let settled = false;
    const stopWorker = () => { try { worker.postMessage({ type: 'abort' }); } catch { /* it has already stopped */ } };
    /** @param {Error} error */
    const failOnce = (error) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      stopWorker();
      reject(error);
    };
    const onAbort = () => failOnce(trackingAbort());
    /** @param {import('../../src/track.mjs').TrackPoint[]} value */
    const doneOnce = (value) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    worker.on('message', (message) => {
      if (settled) return;
      if (options.signal?.aborted) { onAbort(); return; }
      if (message?.type === 'progress') {
        try { options.onProgress?.(message.pct); }
        catch (error) { failOnce(error instanceof Error ? error : new Error(String(error))); }
      } else if (message?.type === 'done') {
        if (Array.isArray(message.points)) doneOnce(/** @type {import('../../src/track.mjs').TrackPoint[]} */ (message.points));
        else failOnce(new MediaError('tracking worker returned no points.'));
      } else if (message?.type === 'error') {
        const text = typeof message.message === 'string' ? message.message : 'tracking worker failed.';
        if (message.kind === 'feature') failOnce(new HttpError(400, text));
        else {
          const status = Number.isInteger(message.status) && message.status >= 400 && message.status <= 599
            ? message.status : undefined;
          failOnce(new MediaError(text, status));
        }
      }
    });
    worker.once('error', (error) => {
      if (options.signal?.aborted) onAbort();
      else failOnce(new MediaError(error.message));
    });
    worker.once('exit', (code) => {
      if (options.signal?.aborted) onAbort();
      else failOnce(new MediaError(`tracking worker exited with ${code}`));
    });
  });

  throwIfTrackingAborted(options.signal);
  if (points.length < 2) throw new MediaError('not enough video frames to track this clip.');
  const motionOptions = {
    width,
    height,
    matrix: options.matrix,
    stageWidth: film.value?.stage?.w ?? 1920,
    stabilize: options.stabilize === true,
  };
  const motion = motionFromPoints(points, motionOptions);
  const path = motionFromPoints(points, { ...motionOptions, matrix: [width, 0, 0, height] }).keys;
  options.onProgress?.(100);
  return { keys: motion.keys, path, lowConfidence: motion.lowConfidence, width, height };
}

/** GET /api/track-progress/:taskId → the analysis percentage, or idle before it starts.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function trackProgressRoute(req, res, parts) {
  if (parts.length !== 1 || req.method !== 'GET') return;
  return json(res, 200, trackProgress(parts[0]) ?? { phase: 'idle', pct: 0 });
}

/**
 * POST /api/track { folder, clip, roi: { x, y, w, h }, stabilize? } → { keys, lowConfidence, width, height }.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function trackRoute(req, res, parts) {
  if (parts.length || req.method !== 'POST') return;
  const body = /** @type {Record<string, unknown>} */ (await readJson(req));
  const root = resolve(String(body.folder ?? ''));
  if (!(await stat(resolve(root, FILM_FILE)).catch(() => null))?.isFile()) {
    throw new HttpError(400, 'folder: not an OpenFilm project.', { code: 'bad-request' });
  }
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const clip = typeof body.clip === 'string' ? body.clip : '';
    if (!clip) throw new HttpError(400, 'clip: choose a video clip.');
    const roi = trackingRoi(body.roi);
    const taskId = typeof body.taskId === 'string' ? body.taskId : '';
    beginTrack(taskId);
    try {
      const result = await trackClip(root, clip, roi, {
        signal: controller.signal,
        stabilize: body.stabilize === true,
        matrix: trackingMatrix(body.matrix),
        onProgress: (pct) => reportTrack(taskId, pct),
      });
      return json(res, 200, result);
    } finally {
      endTrack(taskId);
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error instanceof FileError) throw new HttpError(400, error.message, { code: 'bad-request' });
    throw error;
  }
}
