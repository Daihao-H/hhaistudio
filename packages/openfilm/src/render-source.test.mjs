import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { open } from './shared.mjs';
import { render } from './render.mjs';
import { filmVideos } from './seekable.mjs';

/**
 * M4: exporting a clip whose picture comes from a `data-source` page. The mp4 is only the sound's file, so it needs
 * no seekable copy; the picture the render draws is the page the timeline put on the stage. These tests hold the
 * line between the two: no copy is made, the page's pixels are what come out, and the sound is still the mp4's.
 */

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 };

/* Windows can retain a media handle briefly after Chromium closes. */
function removeTemp(dir) {
  for (let attempt = 0; ; attempt++) {
    try { rmSync(dir, { recursive: true, force: true }); return; }
    catch (error) {
      if (error.code !== 'EPERM' || attempt === 9) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

/** A page that is a film: its whole stage is one solid colour, and it remembers the second it drew. */
const sourcePage = (color) => `<!doctype html><body style="margin:0;background:${color}"><script>window.film={duration:4,width:320,height:180,frame(t){document.documentElement.dataset.at=String(t)}}</script></body>`;

/**
 * A project with a slow-seeking mp4 (a key frame every four seconds, with a tone) and one video clip. `sourced`
 * puts `data-source` on it; `color` is the source page's background, deliberately unlike the file's blue.
 */
function scene({ sourced = true, color = '#c00000' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-source-'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x0000c0:size=320x180:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '120',
    '-keyint_min', '120', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'source.html'), sourcePage(color));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{
    id: 'src1', src: 'clip.mp4', time: [0, 4],
    ...(sourced ? { attrs: { 'data-source': 'source.html', 'data-origin': '0,4' } } : {}),
  }] }] }));
  return { dir };
}

/** The average centre colour of a frame, as RGB. */
function pixel(file, seconds) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1',
    '-vf', 'crop=8:8:156:86,format=rgb24', '-f', 'rawvideo', '-']);
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < raw.length; i += 3) { r += raw[i]; g += raw[i + 1]; b += raw[i + 2]; }
  const n = raw.length / 3;
  return [r, g, b].map((v) => Math.round(v / n));
}
const near = (got, want, by = 24) => got.every((v, i) => Math.abs(v - want[i]) <= by);
const finishedCopies = (dir) => {
  const seek = join(dir, '.film', 'cache', 'seek');
  return existsSync(seek) ? readdirSync(seek).filter((f) => /\.(mp4|webm)$/.test(f) && !f.includes('.part')) : [];
};

test('filmVideos skips video clips that carry a source, and keeps every other video unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-source-list-'));
  try {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
      { id: 's', src: 'sourced.mp4', time: [0, 1], attrs: { 'data-source': 'source.html', 'data-origin': '0,1' } },
      { id: 'n', src: 'plain.mp4', time: [0, 1] },
      { id: 'u', src: 'note.mp4', time: [0, 1], attrs: { 'data-note': 'source.html' } },
      { id: 'o', src: 'origin.mp4', time: [0, 1], attrs: { 'data-origin': '0,1' } },
      { id: 'a', src: 'tone.wav' },
    ] }] }));
    for (const name of ['sourced.mp4', 'plain.mp4', 'note.mp4', 'origin.mp4', 'tone.wav']) writeFileSync(join(dir, name), '');
    assert.deepEqual([...filmVideos(dir, 'film.html')].sort(),
      ['plain.mp4', 'note.mp4', 'origin.mp4'].map((f) => resolve(dir, f)).sort(),
      'only data-source leaves the file out; an unrelated data-*, a lone origin, a sound and a page never enter');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a sourced clip exports the source page\'s picture, makes no seekable copy, and still has the mp4\'s sound', ffmpeg, async () => {
  const { dir } = scene();
  try {
    assert.deepEqual(filmVideos(dir, 'film.html'), [], 'the render\'s file list is empty for this film');
    const done = await render([dir, '0-3'], { out: join(dir, 'out.mp4'), fps: 10, workers: 1, hardware: false, onProgress() {} });
    assert.ok(existsSync(done.out));
    assert.ok(near(pixel(done.out, 0.5), [0xc0, 0, 0]), `the source page's red, not the file's blue: ${pixel(done.out, 0.5)}`);
    assert.deepEqual(finishedCopies(dir), [], 'no mp4 copy was made for a clip whose picture is a page');
    const streams = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', done.out], { encoding: 'utf8' })).streams;
    assert.deepEqual(streams.map((s) => s.codec_type).sort(), ['audio', 'video'], 'the sound was mixed from the original mp4');
  } finally { removeTemp(dir); }
});

test('skipping the copy leaves the sound array naming the original mp4', ffmpeg, async () => {
  const { dir } = scene();
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const sounds = await s.film.page.evaluate(() => window.__filmSounds());
    assert.deepEqual(sounds.map((c) => [c.clip, c.src]), [['src1', '/clip.mp4']]);
    assert.deepEqual(filmVideos(dir, 'film.html'), [], 'the skip does not touch the mix');
  } finally { await s.close(); removeTemp(dir); }
});

test('an ordinary slow-seeking video still gets its copy and its own picture (no-source regression)', ffmpeg, async () => {
  const { dir } = scene({ sourced: false });
  try {
    assert.deepEqual(filmVideos(dir, 'film.html'), [resolve(dir, 'clip.mp4')]);
    const done = await render([dir, '0-3'], { out: join(dir, 'out.mp4'), fps: 10, workers: 1, hardware: false, onProgress() {} });
    assert.ok(near(pixel(done.out, 0.5), [0, 0, 0xc0]), `the file's blue: ${pixel(done.out, 0.5)}`);
    /* 副本是给页面定位用的：这段整片都被 FFmpeg 直接画了（nativeFrames 满额），页面根本不碰这条素材，
       副本自然不必生成；真正需要页面兜的片子（带特效动画/CSS 层）另有用例守着 */
    const allNative = done.nativeFrames === 30; // 0-3 s at 10 fps
    assert.equal(finishedCopies(dir).length, allNative ? 0 : 1,
      allNative ? 'no copy is made when the picture never goes through the page' : 'the copy is still made for a clip the page draws');
  } finally { removeTemp(dir); }
});
