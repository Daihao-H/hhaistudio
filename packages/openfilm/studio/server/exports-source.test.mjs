import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../../src/film-doc.mjs';
import { createExports } from './exports.mjs';

/**
 * The single-clip export (SPEC: "only this clip of film.html") of a source-bearing clip. clipFilm writes the clip
 * into a folder under .film/cache/export; its data-source has to point back at the project's page, or the clip
 * silently plays its old file. Changing the page and exporting the same clip again must show the new picture.
 */

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const ffmpeg = { skip: !hasFfmpeg, timeout: 180_000 };
let scratch;
before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-export-source-'));
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
  process.env.OPENFILM_HOME = join(scratch, 'home');
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const sourcePage = (color) => `<!doctype html><body style="margin:0;background:${color}">
<div id="tag" style="position:absolute;left:0;top:0;width:48px;height:24px"></div>
<script>window.film={duration:1,width:320,height:180,frame(t){document.documentElement.dataset.at=String(t)}}</script></body>`;

/** The average colour of a small square of a frame, as RGB. */
function pixel(file, x, y, size = 8) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1',
    '-vf', `crop=${size}:${size}:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-']);
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < raw.length; i += 3) { r += raw[i]; g += raw[i + 1]; b += raw[i + 2]; }
  const n = raw.length / 3;
  return [r, g, b].map((v) => Math.round(v / n));
}
const near = (got, want, by = 24) => got.every((v, i) => Math.abs(v - want[i]) <= by);

/** Run one export to its end; it has to succeed. */
async function exported(root, name) {
  const exports = createExports();
  const job = exports.start({ id: 'p', name, path: root }, { kind: 'video', clip: 'src1', fps: 10, hardware: false, quality: 'standard', audio: false });
  for (;;) {
    const state = exports.list('p').find((j) => j.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(state.status)) {
      assert.equal(state.status, 'done', state.error);
      return state.out;
    }
    await new Promise((done) => setTimeout(done, 50));
  }
}

test('a single-clip export follows a change to the source page, keeps the clip\'s overrides, and leaves no temp edit', ffmpeg, async () => {
  const root = join(scratch, 'sourced');
  mkdirSync(root);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x0000c0:size=320x180:rate=30:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', join(root, 'clip.mp4')]);
  const source = join(root, 'source.html');
  writeFileSync(source, sourcePage('#c00000'));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{
    id: 'src1', src: 'clip.mp4', time: [0, 1],
    attrs: { 'data-source': 'source.html', 'data-origin': '0,1' },
    overrides: [{ at: '#tag', style: { background: 'rgb(255, 0, 255)' } }],
  }] }] }));

  const first = await exported(root, 'Clip one');
  assert.ok(near(pixel(first, 156, 86), [0xc0, 0, 0]), `the source page's red, not the file's blue: ${pixel(first, 156, 86)}`);
  assert.ok(near(pixel(first, 12, 12), [255, 0, 255]), `the clip's override still lands in the page: ${pixel(first, 12, 12)}`);

  /* the person edits the source page; the mp4 is deliberately left as it was */
  writeFileSync(source, sourcePage('#00c000'));
  const second = await exported(root, 'Clip two');
  assert.ok(near(pixel(second, 156, 86), [0, 0xc0, 0]), `the changed source page: ${pixel(second, 156, 86)}`);
  assert.ok(near(pixel(second, 12, 12), [255, 0, 255]), 'its override still lands');

  const cache = join(root, '.film', 'cache', 'export');
  assert.deepEqual(readdirSync(cache).filter((name) => name.startsWith('clip-')), [], 'no temporary one-clip film is left behind');
});
