// @ts-check
/** Raw-video NCC tracking in a worker, so Studio's main thread stays responsive. */
import { spawn } from 'node:child_process';
import { parentPort, workerData } from 'node:worker_threads';
import { filmAt } from '../../src/film-doc.mjs';
import { ffmpegPrograms } from '../../src/ffmpeg-bin.mjs';
import { frameTemplate, matchTemplate } from '../../src/track.mjs';

/**
 * @typedef {object} TrackWorkerData
 * @property {string} abs
 * @property {{ from: number, to: number, speed: number, length: number, speedCurve?: { at: number, speed: number }[] }} span
 * @property {number} width
 * @property {number} height
 * @property {number} fps
 * @property {number} expected
 * @property {import('../../src/track.mjs').Roi} roi
 */

const port = parentPort;
if (!port) throw new Error('track-worker.mjs must run in a worker thread.');
const { abs, span, width, height, fps, expected, roi } = /** @type {TrackWorkerData} */ (workerData);
/** @type {ReturnType<typeof spawn> | undefined} */
let child;
/** @type {import('../../src/track.mjs').Template | null} */
let template = null;
let previous = { x: 0, y: 0 };
/** @type {import('../../src/track.mjs').TrackPoint[]} */
const points = [];
/** @type {Buffer<ArrayBuffer>} */
let carry = Buffer.alloc(0);
let frameIndex = 0;
let said = '';
let stopped = false;
let aborted = false;
let portClosed = false;
let pumping = false;
let childClosed = false;
/** @type {number | null} */
let childExitCode = null;

/** @param {{ type: 'progress', pct: number } | { type: 'done', points: import('../../src/track.mjs').TrackPoint[] } | { type: 'error', kind: 'feature' | 'media', message: string, status?: number }} message */
const say = (message) => {
  if (portClosed) return;
  try { port.postMessage(message); } catch { /* Studio has already gone away. */ }
};
const closePort = () => {
  if (portClosed) return;
  portClosed = true;
  port.close();
};
/** @param {'feature' | 'media'} kind @param {string} message @param {number} [status] */
const fail = (kind, message, status) => {
  if (stopped || aborted) return;
  stopped = true;
  say({ type: 'error', kind, message, ...(status ? { status } : {}) });
  try { child?.kill(); } catch { /* it has already stopped */ }
  closePort();
};
port.on('message', (message) => {
  if (message?.type !== 'abort' || stopped) return;
  aborted = true;
  stopped = true;
  /* Destroy the pipes, not just kill ffmpeg: a paused stream keeps the worker's event loop alive, so
     on a slow machine the process outlives the cancellation by minutes. */
  try { child?.stdout?.destroy(); } catch { /* already closed */ }
  try { child?.stderr?.destroy(); } catch { /* already closed */ }
  try { child?.kill(); } catch { /* it has already stopped */ }
  closePort();
  /* A cancelled analysis is over: the thread ends once ffmpeg is gone, and at once if it will not go. Without
     this the worker waited on the killed child's teardown, which on a macOS runner could take the whole test
     file's 600 s limit (the subtests had all passed). */
  const end = () => process.exit(0);
  if (child) {
    child.once('exit', end);
    setTimeout(end, 250).unref?.();
  } else end();
});

try {
  child = spawn(ffmpegPrograms().ffmpeg, [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    '-ss', String(span.from), '-t', String(span.to - span.from), '-i', abs,
    '-an', '-vf', `fps=${fps},scale=${width}:${height},format=gray`,
    '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
} catch (error) {
  fail('media', error instanceof Error ? error.message : String(error));
}

if (child && !stopped) {
  const stdout = child.stdout;
  const stderr = child.stderr;
  if (!stdout || !stderr) fail('media', 'ffmpeg did not open its video stream.');
  else {
    const size = width * height;
    const finish = () => {
      if (stopped || aborted || !childClosed || childExitCode !== 0 || carry.length >= size) return;
      stopped = true;
      say({ type: 'done', points });
      closePort();
    };
    const processFrame = () => {
      const data = new Uint8Array(size);
      for (let j = 0; j < size; j++) data[j] = carry[j];
      carry = carry.subarray(size);
      const frame = { width, height, data };
      if (!template) {
        template = frameTemplate(frame, roi);
        previous = { x: template.x, y: template.y };
        points.push({ t: 0, ...previous, confidence: 1 });
      } else {
        const match = matchTemplate(frame, template, previous, Math.max(8, Math.round(template.width * 0.75)));
        if (match && match.score >= 0.6) previous = { x: match.x, y: match.y };
        points.push({
          t: filmAt(span, span.from + frameIndex / fps),
          ...previous,
          confidence: match?.score ?? 0,
        });
      }
      frameIndex++;
      say({ type: 'progress', pct: Math.min(99, Math.round(frameIndex / expected * 100)) });
    };
    const pump = () => {
      if (pumping || stopped) return;
      pumping = true;
      stdout.pause();
      void (async () => {
        try {
          while (!stopped && carry.length >= size) {
            try { processFrame(); }
            catch (error) {
              fail('feature', error instanceof Error ? error.message : String(error));
              return;
            }
            await new Promise((resolve) => setImmediate(resolve));
          }
        } finally {
          pumping = false;
          if (!stopped) stdout.resume();
          finish();
        }
      })();
    };
    stdout.on('data', (/** @type {Buffer<ArrayBuffer>} */ chunk) => {
      if (stopped) return;
      carry = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      pump();
    });
    stderr.on('data', (/** @type {Buffer} */ chunk) => { said = (said + chunk.toString()).slice(-4096); });
    stdout.once('error', (/** @type {Error} */ error) => fail('media', error.message));
    child.once('error', (/** @type {NodeJS.ErrnoException} */ error) => fail('media', error.code === 'ENOENT'
      ? 'ffmpeg is not installed (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg)'
      : error.message, error.code === 'ENOENT' ? 501 : undefined));
    child.once('close', (code) => {
      if (stopped || aborted) return;
      childClosed = true;
      childExitCode = code;
      if (code === 0) finish();
      else fail('media', said.trim().split('\n').pop() || `ffmpeg exited with ${code}`);
    });
  }
}
