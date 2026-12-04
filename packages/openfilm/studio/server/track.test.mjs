import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { filmHtml } from '../../src/film-doc.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'ffmpeg is not on this computer', timeout: 120_000 };

let root;
let api;
let base;
let progressBase;

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'track-project-'));
  const frames = join(root, 'frames');
  mkdirSync(frames);
  for (let i = 0; i < 12; i++) {
    const width = 160, height = 90;
    const pixels = Buffer.alloc(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let value = 24 + ((x * 13 + y * 7) % 31);
      const left = 20 + i * 3;
      if (x >= left && x < left + 24 && y >= 30 && y < 54) value = ((x - left) + (y - 30)) % 2 ? 225 : 35;
      pixels[y * width + x] = value;
    }
    writeFileSync(join(frames, `frame-${String(i).padStart(3, '0')}.pgm`), Buffer.concat([
      Buffer.from(`P5\n${width} ${height}\n255\n`), pixels,
    ]));
  }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '10', '-i', join(frames, 'frame-%03d.pgm'), '-c:v', 'ffv1', join(root, 'moving.mkv')], { stdio: 'pipe' });
  /* Six seconds of 640x360 was more than the cancellation test needs and cost minutes on a slow runner:
     it only wants ffmpeg to have buffered frames when abort arrives. Three seconds is enough for that. */
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=3', '-c:v', 'ffv1', join(root, 'long.mkv')], { stdio: 'pipe' });
  writeFileSync(join(root, 'film.html'), filmHtml({
    stage: { w: 800, h: 450 },
    tracks: [{ clips: [
      { id: 'shot', src: 'moving.mkv', time: [0, 1.2] },
      { id: 'curved', src: 'moving.mkv', time: [0, 1.2], speedCurve: [{ at: 0, speed: 1 }, { at: 0.6, speed: 3 }] },
    ] }],
  }));
  const { trackRoute, trackProgressRoute } = await import('./track.mjs');
  const { json } = await import('./http.mjs');
  api = createServer((req, res) => {
    const all = new URL(req.url ?? '', 'http://studio').pathname.split('/').filter(Boolean).slice(1);
    const progress = all[0] === 'track-progress';
    const route = progress ? trackProgressRoute : trackRoute;
    Promise.resolve().then(() => route(req, res, all.slice(1))).catch((e) => json(res, e.status ?? 500, { error: e.message }));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${api.address().port}/api/track`;
  progressBase = `http://127.0.0.1:${api.address().port}/api/track-progress`;
});

/* close() alone stops new connections but waits for the kept-alive ones `fetch` left open, and the file then
   never finishes (it reached its 600 s limit on a macOS runner with every test already passed). */
after(() => { api?.closeAllConnections?.(); api?.close(); });

const post = async (body) => {
  const res = await fetch(base, { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, answer: await res.json() };
};
const roi = { x: 20 / 160, y: 30 / 90, w: 24 / 160, h: 24 / 90 };

test('the tracking worker reports progress and clip-local points', ffmpeg, async () => {
  const worker = new Worker(new URL('./track-worker.mjs', import.meta.url), {
    workerData: {
      abs: join(root, 'moving.mkv'),
      span: { from: 0, to: 1.2, speed: 1, length: 1.2 },
      width: 160,
      height: 90,
      fps: 10,
      expected: 12,
      roi,
    },
  });
  const progress = [];
  try {
    const points = await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        settle(value);
      };
      worker.on('message', (message) => {
        if (settled) return;
        if (message?.type === 'progress') progress.push(message.pct);
        else if (message?.type === 'done') finish(resolve, message.points);
        else if (message?.type === 'error') finish(reject, new Error(message.message));
      });
      worker.once('error', (error) => finish(reject, error));
      worker.once('exit', (code) => finish(reject, new Error(`tracking worker exited with ${code}`)));
    });
    assert.ok(points.length >= 2);
    assert.deepEqual(points[0], { t: 0, x: 20, y: 30, confidence: 1 });
    assert.ok(points.at(-1).x > 45, JSON.stringify(points.at(-1)));
    assert.ok(progress.length > 0);
    assert.ok(progress.every((pct) => Number.isFinite(pct) && pct > 0 && pct <= 99));
    assert.ok(points.every((point, i) => point.t >= 0 && point.t <= 1.2
      && (i === 0 || point.t > points[i - 1].t)), JSON.stringify(points));
  } finally {
    await worker.terminate();
  }
});

test('a moving feature becomes positive stage-pixel translate keys', ffmpeg, async () => {
  const { status, answer } = await post({ folder: root, clip: 'shot', roi });
  assert.equal(status, 200, JSON.stringify(answer));
  assert.equal(answer.width, 160);
  assert.equal(answer.height, 90);
  assert.equal(answer.lowConfidence, 0);
  assert.ok(answer.keys.length >= 2);
  assert.deepEqual(answer.keys[0].v, [0, 0]);
  assert.equal(answer.keys[0].t, 0);
  assert.ok(answer.keys.at(-1).t > 0);
  assert.ok(answer.keys.at(-1).v[0] > 100, JSON.stringify(answer.keys));
  assert.ok(answer.keys.every((key) => Math.abs(key.v[1]) < 0.01), JSON.stringify(answer.keys));
  assert.equal(answer.path.length, answer.keys.length);
  assert.deepEqual(answer.path[0].v, [0, 0]);
  assert.ok(answer.path.at(-1).v[0] > 30 && answer.path.at(-1).v[0] < 36, JSON.stringify(answer.path));
  assert.ok(Math.abs(answer.path.at(-1).v[1]) < 0.01, JSON.stringify(answer.path));
});

test('the client display matrix controls the written stage displacement', ffmpeg, async () => {
  const { status, answer } = await post({ folder: root, clip: 'shot', roi, matrix: [0, 400, -360, 0] });
  assert.equal(status, 200, JSON.stringify(answer));
  assert.deepEqual(answer.keys.at(-1).v, [0, 82.5]);
});

test('stabilizing writes the inverse path', ffmpeg, async () => {
  const { status, answer } = await post({ folder: root, clip: 'shot', roi, stabilize: true });
  assert.equal(status, 200, JSON.stringify(answer));
  assert.deepEqual(answer.keys[0].v, [0, 0]);
  assert.ok(answer.keys.at(-1).v[0] < -100, JSON.stringify(answer.keys));
  assert.ok(answer.keys.every((key) => key.v[0] <= 0 && key.v[1] >= 0));
});

test('speed curves map source samples back to clip-local key times', ffmpeg, async () => {
  const straight = await post({ folder: root, clip: 'shot', roi });
  const curved = await post({ folder: root, clip: 'curved', roi });
  assert.equal(straight.status, 200, JSON.stringify(straight.answer));
  assert.equal(curved.status, 200, JSON.stringify(curved.answer));
  assert.ok(curved.answer.keys.at(-1).t < straight.answer.keys.at(-1).t - 0.02,
    `${straight.answer.keys.at(-1).t} -> ${curved.answer.keys.at(-1).t}`);
  assert.deepEqual(curved.answer.keys[0].v, straight.answer.keys[0].v);
  assert.deepEqual(curved.answer.keys.at(-1).v, straight.answer.keys.at(-1).v);
});

test('a named analysis leaves its completed progress answerable', ffmpeg, async () => {
  const taskId = `route-progress-${Date.now()}`;
  const unknown = await fetch(`${progressBase}/${taskId}`).then((res) => res.json());
  assert.deepEqual(unknown, { phase: 'idle', pct: 0 });
  const made = await post({ folder: root, clip: 'shot', roi, taskId });
  assert.equal(made.status, 200, JSON.stringify(made.answer));
  const progress = await fetch(`${progressBase}/${taskId}`).then((res) => res.json());
  assert.equal(progress.phase, 'analyse');
  assert.equal(progress.pct, 100);
});

test('a missing clip and an invalid feature are refused', ffmpeg, async () => {
  const missing = await post({ folder: root, clip: 'gone', roi });
  assert.equal(missing.status, 404);
  assert.match(missing.answer.error, /clip/);

  for (const bad of [null, { ...roi, x: -0.1 }, { ...roi, w: 0 }, { ...roi, y: 0.9 }, { ...roi, w: 1 / 160 }]) {
    const { status, answer } = await post({ folder: root, clip: 'shot', roi: bad });
    assert.equal(status, 400, JSON.stringify(bad));
    assert.match(answer.error, /roi|feature|inside/i);
  }
});

test('an already cancelled analysis never reads the project or starts ffmpeg', ffmpeg, async () => {
  const { trackClip } = await import('./track.mjs');
  for (const signal of [AbortSignal.abort(), AbortSignal.abort('cancelled by the caller')]) {
    await assert.rejects(
      trackClip(join(root, 'missing-project'), 'shot', roi, {
        signal,
        onProgress: () => assert.fail('a cancelled analysis must not report progress'),
      }),
      (error) => error.name === 'AbortError',
    );
  }
});

test('cancelling during analysis stops the stream with an abort error', ffmpeg, async () => {
  const { trackClip } = await import('./track.mjs');
  const controller = new AbortController();
  await assert.rejects(
    trackClip(root, 'shot', roi, { signal: controller.signal, onProgress: () => controller.abort() }),
    (error) => error.name === 'AbortError',
  );
});

test('cancelling a buffered analysis exits the worker promptly', ffmpeg, async () => {
  const worker = new Worker(new URL('./track-worker.mjs', import.meta.url), {
    workerData: {
      abs: join(root, 'long.mkv'),
      span: { from: 0, to: 3, speed: 1, length: 3 },
      width: 160,
      height: 90,
      fps: 12,
      expected: 36,
      roi: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    },
  });
  let abortAt = 0;
  const exited = new Promise((resolve, reject) => {
    worker.once('error', reject);
    worker.once('exit', resolve);
    worker.on('message', (message) => {
      if (message?.type !== 'progress' || abortAt) return;
      abortAt = performance.now();
      worker.postMessage({ type: 'abort' });
    });
  });
  try {
    assert.equal(await exited, 0);
    assert.ok(abortAt > 0, 'the worker reports progress before cancellation');
    assert.ok(performance.now() - abortAt < 1000, 'cancellation waits for the buffered frames');
  } finally {
    await worker.terminate();
  }
});
