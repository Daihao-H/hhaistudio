import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

/** @type {import('node:http').Server} */
let api;
let base = '';
before(async () => {
  const { shotsRoute } = await import('./shots.mjs');
  const { json } = await import('./http.mjs');
  api = createServer((req, res) => {
    /* pathname only: the route reads the body itself */
    const parts = new URL(req.url ?? '', 'http://studio').pathname.split('/').filter(Boolean).slice(2);
    shotsRoute(req, res, parts).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) }));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (api.address()).port}/api/shots`;
});
after(() => { api.close(); });

/** The API's answer as it is, with what it says about a failure. */
const post = async (/** @type {Record<string, unknown>} */ body) => {
  const res = await fetch(base, { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, answer: /** @type {any} */ (await res.json().catch(() => ({}))) };
};

const project = mkdtempSync(join(tmpdir(), 'shots-project-'));
writeFileSync(join(project, 'film.html'), '<html></html>');

test('a folder that is not a project is refused', async () => {
  const { status, answer } = await post({ folder: mkdtempSync(join(tmpdir(), 'shots-none-')), src: 'clip.mp4' });
  assert.equal(status, 400);
  assert.match(answer.error, /不是一个项目/);
});

test('a src that leaves the project is refused', async () => {
  for (const src of ['../clip.mp4', 'a/../../clip.mp4', '/etc/x.mp4', 'C:/x.mp4', 'assets\\..\\clip.mp4', 'clip.mp4/../film.html']) {
    const { status, answer } = await post({ folder: project, src });
    assert.equal(status, 400, src);
    assert.ok(answer.error, src);
  }
  const missing = await post({ folder: project, src: 'gone.mp4' });
  assert.equal(missing.status, 400);
  assert.match(missing.answer.error, /不在项目里/);
  const picture = await post({ folder: project, src: 'poster.png' });
  assert.equal(picture.status, 400);
  assert.match(picture.answer.error, /不是视频/);
});

/** ffmpeg on this computer, or the readings are skipped. */
let ffmpeg = '';
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); ffmpeg = 'ffmpeg'; } catch { /* none here */ }

/** One second of black, then one of white: the cut is at 1 s. */
const clip = join(project, 'cut.mp4');
if (ffmpeg) {
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=96x96:r=12:d=1',
    '-f', 'lavfi', '-i', 'color=c=white:s=96x96:r=12:d=1',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]',
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', clip,
  ]);
}

test('the cut where black turns to white is found, and the shots around it', { skip: !ffmpeg && 'ffmpeg is not on this computer' }, async () => {
  const { status, answer } = await post({ folder: project, src: 'cut.mp4' });
  assert.equal(status, 200, JSON.stringify(answer));
  assert.equal(answer.fps, 12);
  assert.ok(answer.frames >= 22 && answer.frames <= 26, `frames ${answer.frames}`);
  assert.equal(answer.cuts.length, 1, JSON.stringify(answer.cuts));
  assert.equal(answer.cuts[0].kind, 'cut');
  assert.ok(Math.abs(answer.cuts[0].at - 1) <= 0.1, JSON.stringify(answer.cuts[0]));
  assert.equal(answer.shots.length, 2);
  assert.ok(Math.abs(answer.shots[1].start - 1) <= 0.1, JSON.stringify(answer.shots));
});

test('fewer frames a second can be asked for', { skip: !ffmpeg && 'ffmpeg is not on this computer' }, async () => {
  const { status, answer } = await post({ folder: project, src: 'cut.mp4', fps: 6 });
  assert.equal(status, 200, JSON.stringify(answer));
  assert.equal(answer.fps, 6);
  assert.equal(answer.cuts.length, 1, JSON.stringify(answer.cuts));
  assert.ok(Math.abs(answer.cuts[0].frame - 6) <= 1, JSON.stringify(answer.cuts[0]));
});

test('a part of the video with no change is one shot', { skip: !ffmpeg && 'ffmpeg is not on this computer' }, async () => {
  const { status, answer } = await post({ folder: project, src: 'cut.mp4', start: 1.3, duration: 0.5 });
  assert.equal(status, 200, JSON.stringify(answer));
  assert.equal(answer.start, 1.3);
  assert.equal(answer.cuts.length, 0);
  assert.equal(answer.shots.length, 1);
});

test('a start past the end, or a duration of none, is refused', { skip: !ffmpeg && 'ffmpeg is not on this computer' }, async () => {
  const past = await post({ folder: project, src: 'cut.mp4', start: 9 });
  assert.equal(past.status, 400);
  assert.match(past.answer.error, /start/);
  const none = await post({ folder: project, src: 'cut.mp4', duration: 0 });
  assert.equal(none.status, 400);
  assert.match(none.answer.error, /duration/);
  const many = await post({ folder: project, src: 'cut.mp4', fps: 30 });
  assert.equal(many.status, 400);
  assert.match(many.answer.error, /fps/);
});
