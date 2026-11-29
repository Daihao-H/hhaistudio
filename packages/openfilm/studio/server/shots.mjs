// @ts-check
/**
 * Where a video's shots change, for a tracking run to reset its memory across (src/shot-detect.mjs,
 * src/tracking-session.mjs).
 *
 *   POST /api/shots { folder, src, start?, duration?, fps? } →
 *     { src, start, duration, fps, width, height, frames, cuts, shots }
 *
 * `folder` is the project's folder (as /api/cutout's), `src` a video in it. `start` and `duration` are seconds of
 * that video (default: all of it, at most 15 minutes at a time); `fps` is how many frames a second are read (default
 * the video's own, at most 12). `cuts[].at` and `shots[].start`/`.end` are seconds from `start`, so the page adds
 * `start` to put them on the clip's own timeline. The picture is read as a small grey stream: nothing is written to
 * the project.
 */
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { FILM_FILE, clipKind } from '../../src/film-doc.mjs';
import { ffmpegPrograms } from '../../src/ffmpeg-bin.mjs';
import { detectShots, frameSignature } from '../../src/shot-detect.mjs';
import { MediaError, probe } from './derived.mjs';
import { FileError, readable } from './files.mjs';
import { HttpError, json, readJson } from './http.mjs';

/** The analysed picture: wide enough for a histogram, small enough that a long clip costs nothing. */
const ANALYSIS_WIDTH = 96;
const MAX_FPS = 12;
const DEFAULT_FPS = 6;
/** At most this much of a video in one request (the page asks again for the next part). */
const MAX_SECONDS = 900;

/** @returns {Error} */
const aborted = () => {
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
};

/**
 * The signatures of the sampled frames of `abs`, read as a small grey raw stream.
 * @param {string} abs
 * @param {{ start: number, duration: number, fps: number, width: number, height: number }} how
 * @param {AbortSignal} signal
 * @returns {Promise<import('../../src/shot-detect.mjs').Signature[]>}
 */
function signaturesOf(abs, { start, duration, fps, width, height }, signal) {
  return new Promise((done, fail) => {
    if (signal.aborted) { fail(aborted()); return; }
    const args = [
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
      ...(start > 0 ? ['-ss', String(start)] : []),
      '-t', String(duration), '-i', abs,
      '-an', '-vf', `fps=${fps},scale=${width}:${height},format=gray`,
      '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1',
    ];
    /** @type {import('node:child_process').ChildProcessByStdio<null, import('node:stream').Readable, import('node:stream').Readable>} */
    const child = spawn(ffmpegPrograms().ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const size = width * height;
    /** @type {Buffer<ArrayBuffer>} */
    let carry = Buffer.alloc(0);
    let said = '';
    let settled = false;
    /** @type {import('../../src/shot-detect.mjs').Signature[]} */
    const signatures = [];

    /** @param {Error} error */
    const stopWith = (error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      try { child.kill(); } catch { /* it has already stopped */ }
      fail(error);
    };
    const onAbort = () => stopWith(aborted());
    signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (/** @type {Buffer<ArrayBuffer>} */ chunk) => {
      carry = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      while (carry.length >= size) {
        const data = new Uint8Array(size);
        data.set(carry.subarray(0, size));
        carry = carry.subarray(size);
        signatures.push(frameSignature({ width, height, data }, 16));
      }
    });
    child.stderr.on('data', (/** @type {Buffer} */ chunk) => { said = (said + chunk.toString()).slice(-4096); });
    child.once('error', (/** @type {NodeJS.ErrnoException} */ error) => stopWith(error.code === 'ENOENT'
      ? new MediaError('ffmpeg is not installed (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg)', 501)
      : new MediaError(error.message)));
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      if (code === 0) done(signatures);
      else fail(new MediaError(said.trim().split('\n').pop() || `ffmpeg exited with ${code}`));
    });
  });
}

/**
 * POST /api/shots: a video's shot changes.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function shotsRoute(req, res, parts) {
  if (parts.length !== 0 || req.method !== 'POST') return;
  const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
  const root = resolve(String(body?.folder ?? ''));
  if (!(await stat(join(root, FILM_FILE)).catch(() => null))?.isFile()) {
    throw new HttpError(400, 'folder: 不是一个项目（没有 film.html）。', { code: 'bad-request', action: '从项目里打开片段再分析镜头。' });
  }
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const src = typeof body?.src === 'string' ? body.src.trim() : '';
    if (!src) throw new HttpError(400, 'src: 选一个视频片段。', { code: 'bad-request', action: '从项目里打开一个视频片段。' });
    if (clipKind(src) !== 'video') throw new HttpError(400, 'src: 不是视频。', { code: 'bad-request', action: '选一个视频片段。' });
    const abs = readable(root, src);
    if (!(await stat(abs).catch(() => null))?.isFile()) {
      throw new HttpError(400, '这个视频不在项目里了。', { code: 'bad-request', action: '重新选一个片段。' });
    }
    const media = await probe(root, src);
    const total = Number(media.duration ?? 0);
    if (!(total > 0)) throw new HttpError(400, '这个视频没有可以分析的时长。', { code: 'bad-request', action: '换一个视频片段。' });

    const start = body?.start === undefined || body?.start === null || body?.start === '' ? 0 : Number(body.start);
    if (!Number.isFinite(start) || start < 0 || start >= total) {
      throw new HttpError(400, `start: 从视频开头算起的秒数（0 到 ${total.toFixed(2)} 之间）。`, { code: 'bad-request', action: '换一个开始时间再试。' });
    }
    const asked = body?.duration === undefined || body?.duration === null || body?.duration === '' ? total - start : Number(body.duration);
    if (!Number.isFinite(asked) || asked <= 0) {
      throw new HttpError(400, 'duration: 要分析的秒数，大于 0。', { code: 'bad-request', action: '换一个时长再试。' });
    }
    /* a long video is read a part at a time: the page asks for the next part */
    const duration = Math.min(asked, total - start, MAX_SECONDS);
    if (!(duration > 0.05)) throw new HttpError(400, '这一段没有画面可以分析。', { code: 'bad-request', action: '换一个开始时间再试。' });

    const ownFps = Number(media.fps) || DEFAULT_FPS;
    const askedFps = body?.fps === undefined || body?.fps === null || body?.fps === '' ? Math.min(MAX_FPS, ownFps) : Number(body.fps);
    if (!Number.isFinite(askedFps) || askedFps < 1 || askedFps > MAX_FPS) {
      throw new HttpError(400, `fps: 1 到 ${MAX_FPS} 之间的数。`, { code: 'bad-request', action: `每秒最多读 ${MAX_FPS} 帧。` });
    }
    const fps = Math.round(askedFps * 1000) / 1000;

    const width = ANALYSIS_WIDTH & ~1;
    const height = Math.max(2, Math.round(width * (media.height || 9) / (media.width || 16))) & ~1;
    const signatures = await signaturesOf(abs, { start, duration, fps, width, height }, controller.signal);
    const found = detectShots(signatures, { fps });
    return json(res, 200, {
      src, start, duration, fps, width, height,
      frames: found.frames, cuts: found.cuts, shots: found.shots,
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error instanceof FileError) throw new HttpError(400, error.message, { code: 'bad-request' });
    throw error;
  }
}
