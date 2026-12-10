import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExports, projectExportsFolder } from './exports.mjs';
import { cssTextOfEffects } from '../../src/fx-css-server.mjs';
import { filmHtml } from '../../src/film-doc.mjs';

const source = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };

let root, scratch;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-fx-stills-'));
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
  process.env.OPENFILM_HOME = join(scratch, 'home');
  root = join(scratch, 'Fx');
  mkdirSync(root, { recursive: true });
  /* one white page across the whole stage: an effect that changes a colour is read straight off the poster */
  writeFileSync(join(root, 'white.html'), `<!doctype html><body style="margin:0;background:#fff">
<script>window.film={duration:1,width:200,height:120,frame(t){}}</script></body>`);
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 200, h: 120 }, tracks: [{ clips: [{ id: 'white', src: 'white.html' }] }] }));
});

const project = () => ({ id: 'p', name: 'Fx', path: root });
const until = (exports, id, done) => new Promise((resolve) => {
  const tick = () => { const job = exports.list('p').find((j) => j.id === id); if (done(job)) resolve(job); else setTimeout(tick, 50); };
  tick();
});
async function poster(ask) {
  const exports = createExports();
  const done = await until(exports, exports.start(project(), ask).id, (j) => ['done', 'failed', 'cancelled'].includes(j.status));
  assert.equal(done.status, 'done', done.error);
  return done;
}
/** The first frame's centre pixel, as RGB. */
const centre = (file) => {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const at = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 3;
  return [...rgb.subarray(at, at + 3)];
};

test('the CSS composer lives in one module, and the renderer and the stills export both inject it', () => {
  const css = source('../../src/fx-css-server.mjs');
  assert.match(css, /export function cssTextOfEffects\(patches\)/, 'the one composer');
  const render = source('../../src/render.mjs');
  assert.match(render, /from '\.\/fx-css-server\.mjs'/, 'the renderer imports it');
  assert.doesNotMatch(render, /function cssTextOfEffects\(patches\)/, 'no second copy is left in the renderer');
  const exports = source('./exports.mjs');
  assert.match(exports, /cssTextOfEffects\(\/\*\* @type \{ExportAsk\} \*\/ \(ask\)\.fxCss\)/, 'a still is drawn with the same CSS');
  assert.match(exports, /\.\.\.\(fxCssText \? \{ css: fxCssText \} : \{\}\)/, 'and only when there is something to apply');
  const host = source('../../src/host.mjs');
  assert.match(host, /if \(css\) await film\.page\.addStyleTag\(\{ content: css \}\)/, 'FilmPage applies it once, before the first frame');
});

test('a still, a slide and an editing project say the effects they left out; no CSS goes where nothing applies it', () => {
  const exports = source('./exports.mjs');
  assert.equal((exports.match(/noteFx\(job\)/g) ?? []).length, 3, 'stills, slides and nle all write the notes');
  assert.match(exports, /if \(fxNotes\.length\) update\(job, \{ fxNotes, log: fxLogLines\(fxNotes\) \}\)/, 'on the job and in its log');
  const center = source('../ui/src/components/export/ExportCenter.tsx');
  assert.match(center, /\.\.\.fx\(\)/, 'stills and slides carry the CSS they draw with');
  assert.match(center, /\.\.\.fx\(\{ css: false \}\)/, 'an editing project gets the notes only (D-5: capability, not baked pixels)');
});

test('a poster is drawn with the effect CSS the preview shows: a patch changes the pixels', ffmpeg, async () => {
  const plain = await poster({ kind: 'poster', format: 'png', at: 0.5, shortEdge: 120, name: 'Plain' });
  assert.equal(plain.out, join(projectExportsFolder(root), 'Plain poster.png'));
  assert.deepEqual(centre(plain.out), [255, 255, 255], 'without effects the page is as it always was');

  /* the same patch the editor's composer sends for an inverted clip */
  const fxCss = [{ clipId: 'white', set: { filter: 'invert(1)' } }];
  const patched = await poster({ kind: 'poster', format: 'png', at: 0.5, shortEdge: 120, name: 'Patched', fxCss });
  assert.deepEqual(centre(patched.out), [0, 0, 0], 'the effect is in the still, not only in the preview');
});

test('a poster’s job carries the effects it could not draw, and its log says so', ffmpeg, async () => {
  const noted = await poster({
    kind: 'poster', format: 'png', at: 0.5, shortEdge: 120, name: 'Noted',
    fxNotes: [{ effectId: 'vendor.shadow', note: 'effects.export.note.unknown' }],
  });
  assert.deepEqual(noted.fxNotes, [{ effectId: 'vendor.shadow', note: 'effects.export.note.unknown' }]);
  assert.deepEqual(noted.log, ['! fx: vendor.shadow — effects.export.note.unknown (not exported)']);
});

test('an editing project keeps the effects as notes, never as baked pixels, and says so', ffmpeg, async () => {
  const exports = createExports();
  const job = exports.start(project(), {
    kind: 'nle', format: 'xml', fps: 25,
    fxNotes: [{ effectId: 'vendor.shadow', note: 'effects.export.note.unknown' }],
  });
  const done = await until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status));
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(done.fxNotes, [{ effectId: 'vendor.shadow', note: 'effects.export.note.unknown' }]);
  assert.deepEqual(done.log, ['! fx: vendor.shadow — effects.export.note.unknown (not exported)']);
});

test('no effects means no stylesheet: the composer returns nothing to inject', () => {
  assert.equal(cssTextOfEffects(undefined), '');
  assert.equal(cssTextOfEffects([]), '');
  assert.equal(cssTextOfEffects([{ clipId: 'white', set: {} }]), '');
});
