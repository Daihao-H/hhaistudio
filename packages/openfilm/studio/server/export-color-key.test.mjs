import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml, readFilmFile } from '../../src/film-doc.mjs';
import { openProject } from './projects.mjs';
import { startStudio } from './server.mjs';
import '../ui/src/lib/effects/index.ts';
import { fxCssForFilm } from '../ui/src/lib/effects/export-css.ts';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 };
const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
const near = (rgb, want, by = 18) => rgb.every((value, i) => Math.abs(value - want[i]) <= by);
const pixel = (rgb, x, y, width) => [...rgb.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
const sizeOf = (file) => ({ width: file.readUInt32BE(16), height: file.readUInt32BE(20) });

let scratch, studio, origin, key, projects;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'of-key-export-'));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  await mkdir(process.env.OPENFILM_LIBRARY, { recursive: true });
  studio = await startStudio({ port: 0, openBrowser: () => {} });
  origin = studio.origin;
  key = studio.key;
  projects = new Map();
});

after(async () => {
  await studio?.close();
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function fixture(name, src) {
  const root = join(process.env.OPENFILM_LIBRARY, name);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'blue.html'), '<!doctype html><body style="margin:0;width:200px;height:120px;background:#00f"><script>window.film={duration:1,frame(){}}</script></body>');
  const effect = { id: 'key', effectId: 'keying.color', enabled: true, params: { keyColor: '#00ff00', tolerance: 20, softness: 0, spill: 0 } };
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 200, h: 120 }, tracks: [
    { clips: [{ id: 'picture', src, time: [0, 1], fx: { effects: [effect] } }] },
    { clips: [{ id: 'blue', src: 'blue.html' }] },
  ] }));
  const project = await openProject(root);
  projects.set(name, project);
  const doc = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
  const patches = fxCssForFilm(doc);
  assert.equal(patches.length, 1);
  assert.match(patches[0].set.filter, /openfilm-fx-color-key/);
  return { project, patches };
}

async function queue(project, jobs) {
  const response = await fetch(`${origin}/api/projects/${encodeURIComponent(project.id)}/exports?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': key }, body: JSON.stringify({ jobs }),
  });
  const body = await response.json();
  assert.equal(response.ok, true, body.error);
  assert.equal(body.exports.length, jobs.length);
  const done = [];
  for (const started of body.exports) {
    for (let i = 0; i < 600; i += 1) {
      const listed = await fetch(`${origin}/api/projects/${encodeURIComponent(project.id)}/exports`, { cache: 'no-store', headers: { 'x-studio-key': key } });
      const current = (await listed.json()).exports.find((job) => job.id === started.id);
      if (['done', 'failed', 'cancelled'].includes(current.status)) { done.push(current); break; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  assert.ok(done.every((job) => job.status === 'done'), JSON.stringify(done.map(({ status, error, log }) => ({ status, error, log }))));
  return done;
}

const decode = (file) => {
  const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames', '-of', 'json', file], { encoding: 'utf8' })).streams[0];
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return { ...meta, rgb };
};

test('HTTP poster export keys an actual PNG without discarding its semi-transparent foreground', ffmpeg, async () => {
  const root = join(process.env.OPENFILM_LIBRARY, 'PNG key');
  await mkdir(root, { recursive: true });
  await execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=green:size=200x120:rate=1:duration=1,format=rgba',
    '-vf', "geq=r='if(gte(X,170),255,0)':g='if(gte(X,170),0,255)':b='0':a='if(gte(X,190),128,255)'", '-frames:v', '1', join(root, 'key.png')]);
  const { project, patches } = await fixture('PNG key', 'key.png');
  const [job] = await queue(project, [{ kind: 'poster', format: 'png', shortEdge: 120, at: 0.5, name: 'PNG key poster', fxCss: patches }]);
  const png = await readFile(job.outputs[0]);
  assert.deepEqual(sizeOf(png), { width: 200, height: 120 });
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: png });
  assert.ok(near(pixel(rgb, 10, 10, 200), [0, 0, 255]), 'the keyed green reveals the blue page');
  assert.ok(near(pixel(rgb, 180, 90, 200), [255, 0, 0]), 'the opaque foreground survives');
  assert.ok(near(pixel(rgb, 195, 90, 200), [128, 0, 127]), 'the PNG source alpha survives compositing');
});

test('HTTP poster export preserves source alpha over the opaque stage without a backing page', ffmpeg, async () => {
  const root = join(process.env.OPENFILM_LIBRARY, 'PNG alpha');
  await mkdir(root, { recursive: true });
  await execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=green:size=200x120:rate=1:duration=1,format=rgba',
    '-vf', "geq=r='if(gte(X,170),255,0)':g='if(gte(X,170),0,255)':b='0':a='if(gte(X,190),128,255)'", '-frames:v', '1', join(root, 'key.png')]);
  const effect = { id: 'key', effectId: 'keying.color', enabled: true, params: { keyColor: '#00ff00', tolerance: 20, softness: 0, spill: 0 } };
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 200, h: 120 }, tracks: [
    { clips: [{ id: 'picture', src: 'key.png', time: [0, 1], fx: { effects: [effect] } }] },
  ] }));
  const project = await openProject(root);
  projects.set('PNG alpha', project);
  const doc = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
  const [job] = await queue(project, [{ kind: 'poster', format: 'png', shortEdge: 120, at: 0.5, name: 'PNG alpha poster', fxCss: fxCssForFilm(doc) }]);
  const png = await readFile(job.outputs[0]);
  assert.deepEqual(sizeOf(png), { width: 200, height: 120 });
  const rgba = execFileSync('ffmpeg', ['-v', 'error', '-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { input: png });
  const at = (x) => [...rgba.subarray((60 * 200 + x) * 4, (60 * 200 + x) * 4 + 4)];
  assert.deepEqual(at(10), [0, 0, 0, 255], 'the exact key reveals the opaque black stage');
  assert.deepEqual(at(180), [255, 0, 0, 255], 'opaque foreground keeps its color and alpha');
  assert.deepEqual(at(195), [128, 0, 0, 255], 'semi-transparent foreground is composited with its source alpha');
});

test('HTTP video export keys every frame of actual MP4 footage at the requested size', ffmpeg, async () => {
  const root = join(process.env.OPENFILM_LIBRARY, 'MP4 key');
  await mkdir(root, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=green:size=200x120:rate=3:duration=1',
    '-f', 'lavfi', '-i', 'color=c=blue:size=100x100:rate=3:duration=1', '-filter_complex', "[0][1]overlay=x='50*t':y=10",
    '-c:v', 'libx264', '-pix_fmt', 'yuvj420p', '-color_range', 'pc', join(root, 'moving.mp4')]);
  await writeFile(join(root, 'white.html'), '<!doctype html><body style="margin:0;width:200px;height:120px;background:#fff"><script>window.film={duration:1,frame(){}}</script></body>');
  const effect = { id: 'key', effectId: 'keying.color', enabled: true, params: { keyColor: '#00ff00', tolerance: 100, softness: 0, spill: 0 } };
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 200, h: 120 }, tracks: [
    { clips: [{ id: 'picture', src: 'moving.mp4', time: [0, 1], fx: { effects: [effect] } }] },
    { clips: [{ id: 'white', src: 'white.html' }] },
  ] }));
  const project = await openProject(root);
  projects.set('MP4', project);
  const doc = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
  const [plain] = await queue(project, [{ kind: 'video', codec: 'h264', fps: 3, shortEdge: 120, quality: 'high', audio: false, hardware: false,
    name: 'MP4 plain video' }]);
  const source = decode(plain.outputs[0]);
  const foregroundXs = [];
  for (let frame = 0; frame < 3; frame += 1) {
    const sourcePixels = source.rgb.subarray(frame * 200 * 120 * 3);
    const score = (rgb) => rgb[2] - rgb[0] - rgb[1];
    const foreground = Array.from({ length: 200 }, (_, x) => x)
      .filter((x) => score(pixel(sourcePixels, x, 60, 200)) > 100);
    assert.ok(foreground.length > 50, `frame ${frame}: source foreground is present`);
    foregroundXs.push(foreground[Math.floor(foreground.length / 2)]);
  }
  assert.equal(new Set(foregroundXs).size, 3, `the source foreground moves: ${JSON.stringify(foregroundXs)}`);
  const [job] = await queue(project, [{ kind: 'video', codec: 'h264', fps: 3, shortEdge: 120, quality: 'high', audio: false, hardware: false,
    name: 'MP4 key video', fxCss: fxCssForFilm(doc) }]);
  const { width, height, nb_frames: count, rgb } = decode(job.outputs[0]);
  assert.equal(width, 200);
  assert.equal(height, 120);
  assert.equal(Number(count), 3);
  assert.equal(rgb.length, 3 * 200 * 120 * 3);
  for (let frame = 0; frame < 3; frame += 1) {
    const pixels = rgb.subarray(frame * 200 * 120 * 3);
    const sourcePixels = source.rgb.subarray(frame * 200 * 120 * 3);
    const foregroundX = foregroundXs[frame];
    assert.ok(near(pixel(pixels, 190, 10, 200), [255, 255, 255]), `frame ${frame}: green is keyed; got ${JSON.stringify(pixel(pixels, 190, 10, 200))}`);
    assert.ok(near(pixel(pixels, foregroundX, 60, 200), pixel(sourcePixels, foregroundX, 60, 200), 25),
      `frame ${frame}: the moving foreground remains at x=${foregroundX}; source=${JSON.stringify(pixel(sourcePixels, foregroundX, 60, 200))}, got=${JSON.stringify(pixel(pixels, foregroundX, 60, 200))}`);
  }
});
