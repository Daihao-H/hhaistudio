import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

/* a library of no models: the cutout is asked for on a computer that has none, as on one that has it all */
const pkg = mkdtempSync(join(tmpdir(), 'cutout-package-'));
writeFileSync(join(pkg, 'local-models.json'), JSON.stringify({ version: 1, models: [] }));
process.env.OPENFILM_BUILT_IN_LIBRARY = pkg;
process.env.OPENFILM_LIBRARY_CACHE = mkdtempSync(join(tmpdir(), 'cutout-cache-'));
process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'cutout-home-'));
process.env.HHAI_SFX_WEIGHTS = mkdtempSync(join(tmpdir(), 'cutout-weights-'));
writeFileSync(join(process.env.OPENFILM_HOME, 'prefs.json'), JSON.stringify({ modelRoot: process.env.HHAI_SFX_WEIGHTS, modelFolders: [] }));

/** @type {import('node:http').Server} */
let api;
let base = '';
before(async () => {
  const { cutoutRoute } = await import('./cutout.mjs');
  const { json } = await import('./http.mjs');
  api = createServer((req, res) => {
    /* pathname only: the route reads the body itself */
    const parts = new URL(req.url ?? '', 'http://studio').pathname.split('/').filter(Boolean).slice(2);
    cutoutRoute(req, res, parts).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...(e.extra ?? {}) }));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (api.address()).port}/api/cutout`;
});
after(() => { api.close(); });

/** The API's answer as it is, with what it says about a failure. */
const post = async (/** @type {Record<string, unknown>} */ body) => {
  const res = await fetch(base, { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, answer: /** @type {any} */ (await res.json().catch(() => ({}))) };
};

/** A project of its own, with the film and a video's name it wants (the bytes never read: no model to read them with). */
const project = mkdtempSync(join(tmpdir(), 'cutout-project-'));
writeFileSync(join(project, 'film.html'), '<html></html>');
writeFileSync(join(project, 'clip.mp4'), 'not really a video');
mkdirSync(join(project, 'assets', 'image'), { recursive: true });

test('a folder that is not a project is refused', async () => {
  const { status, answer } = await post({ folder: mkdtempSync(join(tmpdir(), 'cutout-none-')), src: 'clip.mp4' });
  assert.equal(status, 400);
  assert.match(answer.error, /不是一个项目/);
});

test('a src that is not a video of the project is refused', async () => {
  for (const src of ['../clip.mp4', 'a/../../clip.mp4', '/etc/x.mp4', 'C:/x.mp4', 'assets\\..\\clip.mp4', 'clip.mp4/../film.html']) {
    const { status, answer } = await post({ folder: project, src });
    assert.equal(status, 400, src);
    assert.match(answer.error, /路径/, src);
  }
  const { status, answer } = await post({ folder: project, src: 'notes.txt' });
  assert.equal(status, 400);
  /* 0.6.6: pictures are cut out too (D-13), so what is refused is neither a picture nor a video */
  assert.match(answer.error, /不是图片或视频/);
  const gone = await post({ folder: project, src: 'gone.mp4' });
  assert.equal(gone.status, 400);
  assert.match(gone.answer.error, /不在项目里/);
});

test('the feather is a number from 0 to 20', async () => {
  for (const feather of [-1, 21, 'many']) {
    const { status, answer } = await post({ folder: project, src: 'clip.mp4', feather });
    assert.equal(status, 400, String(feather));
    assert.match(answer.error, /feather/, String(feather));
  }
});

test('a mask that is not one of the cutouts is refused', async () => {
  for (const mask of ['film.html', '../clip.mp4', 'assets/image/wrong.png', 'assets/image/x.png']) {
    const { status, answer } = await post({ folder: project, mask, feather: 2 });
    assert.equal(status, 400, mask);
    assert.ok(answer.error, mask);
  }
});

test('no cutout model tells the person where to get one', async () => {
  const { status, answer } = await post({ folder: project, src: 'clip.mp4', at: 0 });
  assert.equal(status, 400);
  assert.equal(answer.error, '这台电脑上还没有抠图模型。');
  assert.equal(answer.code, 'bad-request');
  assert.match(answer.action, /BiRefNet/);
});

/** ffmpeg on this computer, or the feather test is skipped. */
let ffmpeg = '';
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); ffmpeg = 'ffmpeg'; } catch { /* none here */ }

test('the feather blurs only the kept alpha, from the original kept in .film/cutout', { skip: !ffmpeg && 'ffmpeg is not on this computer' }, async () => {
  mkdirSync(join(project, '.film', 'cutout'), { recursive: true });
  /* a small semi-transparent picture as the model's own result */
  const raw = join(project, '.film', 'cutout', 'demo.png');
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red@0.5:s=8x8,format=rgba', '-frames:v', '1', raw]);
  writeFileSync(join(project, '.film', 'cutout', 'demo.json'), JSON.stringify({ kept: 0.5, width: 8, height: 8 }));

  const plain = await post({ folder: project, mask: 'assets/image/demo-cutout.png', feather: 0 });
  assert.equal(plain.status, 200, JSON.stringify(plain.answer));
  assert.deepEqual(plain.answer, { src: 'assets/image/demo-cutout.png', kept: 0.5, width: 8, height: 8 });
  assert.ok(readFileSync(join(project, 'assets', 'image', 'demo-cutout.png')).equals(readFileSync(raw)), 'feather 0 keeps the alpha as it is');

  const blurred = await post({ folder: project, mask: 'assets/image/demo-cutout.png', feather: 2 });
  assert.equal(blurred.status, 200, JSON.stringify(blurred.answer));
  assert.equal(blurred.answer.src, 'assets/image/demo-cutout.png');
  const out = join(project, 'assets', 'image', 'demo-cutout.png');
  assert.ok(existsSync(out));
  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,pix_fmt', '-of', 'csv=p=0', out], { encoding: 'utf8' }).trim();
  assert.equal(probe, '8,8,rgba', 'still 8×8 with an alpha channel');
});
