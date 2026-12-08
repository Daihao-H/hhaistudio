import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { filmHtml } from '../../../src/film-doc.mjs';
import { applyCuts, clipAt, cutsRoute, splitOp } from './cuts.mjs';
import { readProjectFilm } from '../film.mjs';
import { HttpError } from '../http.mjs';

/**
 * 这个测试钉住智能切分的服务端（组 F）：
 *  - 切点落在哪一段上，就切哪一段；落在空隙里就不切；
 *  - 切成两半走的是既有的 split 操作（左半的 trim、右半的 trim 与位置）；
 *  - 切完时间线上真的多了一段（走的是既有的写入路径 film.mjs 的 editProjectFilm）；
 *  - 检测的回答是 CutPreview 那个样子。
 */

/** 一次调用（像 server.mjs 那样）。 */
const call = async (/** @type {any} */ deps, /** @type {string} */ method, /** @type {string} */ path, /** @type {unknown} */ body) => {
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { this.status = s; }, end(/** @type {string} */ b) { this.body = b; } };
  const parts = path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: `/api/ai/${path}` });
  try {
    await cutsRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts, deps);
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null, error: null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra ?? {}) }, error: e };
    throw e;
  }
};

/** 一个项目：film.html 与一个视频文件。 */
const makeProject = () => {
  const root = mkdtempSync(join(tmpdir(), 'of-cuts-'));
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'source.mp4'), 'not a real video');
  writeFileSync(join(root, 'film.html'), filmHtml({
    stage: { w: 160, h: 90 },
    tracks: [{ clips: [{ id: 'clip1', src: 'assets/source.mp4', time: [0, 10] }] }],
  }));
  return root;
};

test('切点落在哪一段上，就切哪一段', () => {
  const value = { tracks: [{ clips: [{ id: 'a', src: 'x.mp4', time: [0, 10] }] }, { clips: [{ id: 'b', src: 'y.mp4', time: [2, 4] }] }] };
  assert.equal(clipAt(value, 'x.mp4', 5)?.clip.id, 'a');
  assert.equal(clipAt(value, 'y.mp4', 3)?.t, 1);
  assert.equal(clipAt(value, 'x.mp4', 12), null, '落在这一段的外面就不算');
  assert.equal(clipAt(value, 'x.mp4', 0), null, '这一段的开头不是它的中间');
  assert.equal(clipAt(value, 'z.mp4', 5), null, '别的片段不管');
});

test('切成两半：左半的 trim、右半的 trim 与它在时间线上的位置', () => {
  const op = splitOp({ id: 'c', src: 'x.mp4', at: 0, time: [0, 10] }, 4);
  assert.equal(op.op, 'split');
  assert.equal(op.clip, 'c');
  assert.deepEqual(op.time, [0, 4]);
  assert.deepEqual(op.restTime, [4, 10]);
  assert.equal(op.at, 4, '一倍速：右半接在左半后面');
  const fast = splitOp({ id: 'c', src: 'x.mp4', at: 0, time: [0, 10], speed: 2 }, 4);
  assert.equal(fast.at, 2, '两倍速：右半在时间线上只往后走两秒');
  assert.equal(splitOp({ id: 'c', src: 'x.mp4', at: 0, time: [0, 10] }, 12), null, '切点在这一段外面就不切');
});

test('切完时间线上真的多了一段（走的是既有的写入路径）', async () => {
  const root = makeProject();
  try {
    const done = await applyCuts(root, { cuts: [4], src: 'assets/source.mp4' });
    assert.equal(done.applied, 1);
    assert.equal(done.track, 0);
    const film = await readProjectFilm(root);
    const clips = film.value?.tracks?.[0]?.clips ?? [];
    assert.equal(clips.length, 2, '一刀切成两段');
    assert.deepEqual(clips[0].time, [0, 4]);
    assert.deepEqual(clips[1].time, [4, 10]);
    /* a cut that lands nowhere is not a cut */
    const none = await applyCuts(root, { cuts: [30], src: 'assets/source.mp4' });
    assert.equal(none.applied, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('检测的回答是 CutPreview 那个样子', async () => {
  const root = makeProject();
  try {
    const deps = {
      run: async () => ({ code: 0, stdout: Buffer.alloc(0), stderr: '[silencedetect @ 0] silence_end: 2.5 | silence_duration: 1' }),
    };
    const got = await call(deps, 'POST', 'detect-cuts', { folder: root, src: 'assets/source.mp4', mode: 'breaths' });
    assert.equal(got.status, 200);
    assert.equal(got.body.mode, 'breaths');
    assert.equal(got.body.engine, 'ffmpeg-native');
    assert.equal(typeof got.body.taskId, 'string');
    assert.equal(typeof got.body.elapsedMs, 'number');
    assert.deepEqual(got.body.cuts, [{ at: 2.5, source: 'silence' }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('不是视频的不能切；没有的路径是它自己的 404', async () => {
  const root = makeProject();
  try {
    writeFileSync(join(root, 'notes.txt'), 'x');
    const deps = { run: async () => ({ code: 0, stdout: Buffer.alloc(0), stderr: '' }) };
    const refused = await call(deps, 'POST', 'detect-cuts', { folder: root, src: 'notes.txt', mode: 'shots' });
    assert.equal(refused.status, 400);
    const missing = await call(deps, 'GET', 'detect-cuts/nope');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, 'no-such-api');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
