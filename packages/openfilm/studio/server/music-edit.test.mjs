// @ts-check
/**
 * The music editor route's refusals (studio/server/music-edit.mjs): a project
 * that is not a folder, a source that is not inside it, a file that is not
 * audio, a target outside the allowed range, and a task id that does not exist.
 * None of these starts a task.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cancelMusicEdit, musicEditRoute, musicEditTask, startMusicAnalysis, startMusicPlan } from './music-edit.mjs';
import { ffmpeg } from '../../src/shared.mjs';

/** @param {Record<string, unknown>} body @param {string} [method] */
const ask = (body, method = 'POST') => ({
  method,
  headers: {},
  async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); },
});

const reply = () => {
  /** @type {{ status: number, body: any }} */
  const res = { status: 0, body: null };
  res.writeHead = (/** @type {number} */ status) => { res.status = status; };
  res.end = (/** @type {string} */ text) => { res.body = JSON.parse(text); };
  return res;
};

/** @param {string} root */
const project = (root) => {
  mkdirSync(join(root, 'assets', 'audio'), { recursive: true });
  writeFileSync(join(root, 'assets', 'audio', 'song.txt'), 'not audio');
  writeFileSync(join(root, 'assets', 'audio', 'song.wav'), 'not really a wav');
  return root;
};

/** @param {Promise<unknown>} call @param {number} status */
const refuses = async (call, status) => {
  await assert.rejects(call, (/** @type {any} */ e) => e?.status === status);
};

test('a missing project and a non-audio source are refused before a task', async () => {
  const root = project(mkdtempSync(join(tmpdir(), 'music-edit-api-')));
  try {
    await refuses(musicEditRoute(/** @type {any} */ (ask({ project: 'relative', rel: 'assets/audio/song.wav' })), /** @type {any} */ (reply()), ['analyze']), 400);
    await refuses(musicEditRoute(/** @type {any} */ (ask({ project: root, rel: 'assets/audio/song.txt' })), /** @type {any} */ (reply()), ['analyze']), 400);
    await refuses(musicEditRoute(/** @type {any} */ (ask({ project: root, rel: '../song.wav' })), /** @type {any} */ (reply()), ['analyze']), 400);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a target outside 0.2 s – 1 h is refused', async () => {
  const root = project(mkdtempSync(join(tmpdir(), 'music-edit-api-')));
  try {
    for (const targetMs of [0, 100, 3_600_001, Number.NaN]) {
      await refuses(musicEditRoute(/** @type {any} */ (ask({ project: root, rel: 'assets/audio/song.wav', targetMs })), /** @type {any} */ (reply()), ['plan']), 400);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an unknown task is a 404', async () => {
  await refuses(musicEditRoute(/** @type {any} */ (ask({}, 'GET')), /** @type {any} */ (reply()), ['tasks', 'nope']), 404);
});

/** An 8 s click track at 44.1 kHz, enough for the analyzer to find 120 BPM. */
const clickWav = () => {
  const rate = 44100;
  const seconds = 8;
  const pcm = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < rate * seconds; i++) {
    const t = i / rate;
    const beat = t % 0.5;
    const kick = Math.sin(2 * Math.PI * 58 * beat) * Math.exp(-beat * 18) * 0.6;
    const tone = Math.sin(2 * Math.PI * 220 * t) * 0.12;
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, kick + tone)) * 32767), i * 2);
  }
  const b = Buffer.alloc(44 + pcm.length);
  b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(pcm.length, 40);
  pcm.copy(b, 44);
  return b;
};

/** @param {string} taskId */
async function waitFor(taskId) {
  for (let i = 0; i < 1500; i++) {
    const task = musicEditTask(taskId);
    assert.ok(task, `task ${taskId}`);
    if (task.state !== 'running') return task;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('task did not finish');
}

test('a video source is analyzed through its extracted sound', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'music-edit-video-'));
  const cache = join(root, 'cache');
  try {
    mkdirSync(join(root, 'assets', 'audio'), { recursive: true });
    const wav = join(root, 'click.wav');
    writeFileSync(wav, clickWav());
    const mp4 = join(root, 'assets', 'audio', 'clip.mp4');
    try {
      await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=4', '-i', wav, '-t', '4', '-shortest',
        '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', mp4], { what: 'test video', timeoutMs: 60_000 }).done;
    } catch {
      t.skip('ffmpeg cannot make the test video here');
      return;
    }
    const task = await waitFor(startMusicAnalysis({
      project: root, rel: 'assets/audio/clip.mp4', file: mp4, cacheDir: cache, vocal: false,
    }));
    assert.equal(task.state, 'done', task.error);
    assert.ok(task.summary.durationMs >= 3_500, `the video's sound was read: ${task.summary.durationMs}`);
    assert.equal(task.summary.vocal, undefined, 'vocal:false must not run SCNet');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the vocal switch reaches the analyzer and can skip SCNet', async () => {
  const root = mkdtempSync(join(tmpdir(), 'music-edit-vocal-off-'));
  const cache = join(root, 'cache');
  try {
    mkdirSync(join(root, 'assets', 'audio'), { recursive: true });
    const file = join(root, 'assets', 'audio', 'click.wav');
    writeFileSync(file, clickWav());

    const task = await waitFor(startMusicAnalysis({ project: root, rel: 'assets/audio/click.wav', file, cacheDir: cache, vocal: false }));
    assert.equal(task.state, 'done', task.error);
    assert.equal(task.summary.vocal, undefined, 'vocal:false must not run or report SCNet');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('analyze then plan runs as a background task', async () => {
  const root = mkdtempSync(join(tmpdir(), 'music-edit-task-'));
  const cache = join(root, 'cache');
  try {
    mkdirSync(join(root, 'assets', 'audio'), { recursive: true });
    const file = join(root, 'assets', 'audio', 'click.wav');
    writeFileSync(file, clickWav());

    const analysisTask = await waitFor(startMusicAnalysis({ project: root, rel: 'assets/audio/click.wav', file, cacheDir: cache, vocal: false }));
    assert.equal(analysisTask.state, 'done', analysisTask.error);
    assert.equal(analysisTask.summary.meter, 4);
    assert.ok(analysisTask.summary.bars >= 3);
    assert.ok(analysisTask.analysisId);

    const planTask = await waitFor(startMusicPlan({ analysisId: analysisTask.analysisId, targetMs: 5000 }));
    assert.equal(planTask.state, 'done', planTask.error);
    assert.equal(planTask.plan.versions.length, 4);
    assert.ok(Math.abs(planTask.plan.actualMs - 5000) <= planTask.plan.barMs * 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('analysis runs off the Studio thread and cancel immediately frees the task slot', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'music-edit-nonblock-'));
  const cache = join(root, 'cache-' + Date.now());
  try {
    mkdirSync(join(root, 'assets', 'audio'), { recursive: true });
    const fileA = join(root, 'assets', 'audio', 'a.wav');
    const fileB = join(root, 'assets', 'audio', 'b.wav');
    /* 64 s audio: long enough to still be analyzing after the 350 ms responsiveness window */
    const pcm = clickWav().subarray(44);
    const longPcm = Buffer.concat(Array.from({ length: 8 }, () => pcm));
    const header = Buffer.from(clickWav().subarray(0, 44));
    header.writeUInt32LE(36 + longPcm.length, 4);
    header.writeUInt32LE(longPcm.length, 40);
    const longWav = Buffer.concat([header, longPcm]);
    writeFileSync(fileA, longWav);
    writeFileSync(fileB, longWav);

    const taskId = startMusicAnalysis({ project: root, rel: 'assets/audio/a.wav', file: fileA, cacheDir: cache, vocal: false });
    let maxGap = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
    }, 10);
    await new Promise((r) => setTimeout(r, 350));
    clearInterval(timer);
    assert.ok(maxGap < 200, `main thread should stay free while analyzing (max timer gap ${maxGap.toFixed(1)} ms)`);

    cancelMusicEdit(taskId);
    const cancelled = await waitFor(taskId);
    assert.equal(cancelled.state, 'cancelled');
    /* slot is released once cancelled: a new analysis is accepted without a 409 */
    const nextId = startMusicAnalysis({ project: root, rel: 'assets/audio/b.wav', file: fileB, cacheDir: cache, vocal: false });
    cancelMusicEdit(nextId);
    const next = await waitFor(nextId);
    assert.equal(next.state, 'cancelled');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
