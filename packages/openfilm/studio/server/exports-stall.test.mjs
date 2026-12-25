import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderIdentity, createExports, diskFull, exportCapabilities, exportsRoot, projectExportsFolder, ExportError, filterGraphCommand, frameBox, dimsForShortEdge, keepChanges, projectFiles, projectSizes, shareOf, writableFolder } from './exports.mjs';
import { encoders, hardwareEncoder } from '../../src/encoders.mjs';
import { allocateLanes, containMotion, fadeKeyframes, frameSpan, nleRate, ownLook, planNleTimeline, probeSource, xmemlDocument } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { pptxParts } from './slides.mjs';
import { filmSubtitleSrt, parseFilmSubtitleStyle } from './film-subtitle.mjs';
import { zipFiles } from './zip.mjs';
import { launch } from '../../src/host.mjs';
import { layoutTracks } from '../ui/src/lib/timeline-layout.ts';
import { filmHtml } from '../../src/film-doc.mjs';
import { JIANYING_DRAFT_PATH } from './jianying.mjs';
import { setup, hasFfmpeg, ffmpeg, children, end, processes, root, scratch, project, exportFolder, CUES, subtitles, until, ended, exported, probe, firstFrame, near, zipNames, zipEntries, parseXml, frameCount, threePages, fullProject } from './exports-test-kit.mjs';

before(setup);

test('a full disk is said plainly, whichever words ffmpeg or the system use for it', async () => {
  for (const words of ['ffmpeg: [out#0/mov @ 0x1] Error writing trailer: No space left on device', 'ENOSPC: no space left on device, write', 'There is not enough space on the disk.']) {
    assert.ok(diskFull(new Error(words)), words);
  }
  assert.ok(diskFull(Object.assign(new Error('write'), { code: 'ENOSPC' })));
  for (const other of [new Error('ffmpeg: Invalid data found when processing input'), new Error('cancelled'), 'cancelled', null]) assert.ok(!diskFull(other), String(other));
  /* the export that meets it fails with that, and the tray says it in the person's language */
  const full = createExports({ captions: async () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); } });
  const done = await ended(full, full.start(project(), { kind: 'subtitles' }));
  assert.equal(done.status, 'failed');
  assert.equal(done.diskFull, true);
  assert.equal(done.error, 'the disk is full: free up some space, then export again');
});

test('a renderer that dies fails its export with the reason, and exports go on', { ...ffmpeg, skip: ffmpeg.skip || processes.skip }, async () => {
  const exports = createExports();
  const job = exports.start(project('Crash'), { kind: 'video' });
  await until(exports, job.id, (j) => j.status === 'running' && j.out);
  /* the film renders in a process of its own: ended from outside, as a crash would end it */
  let pid = 0;
  for (let i = 0; i < 200 && !pid; i++) {
    [pid] = children(process.pid, 'render-worker');
    if (!pid) await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(pid, 'a render process is running');
  process.kill(pid, 'SIGKILL');
  const failed = await ended(exports, job);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /renderer stopped/);
  const again = exports.start(project('After'), { kind: 'video' });
  assert.equal((await ended(exports, again)).status, 'done');
});

test('a video whose browser is ended partway, as a crash would end it, is drawn again and done', { ...ffmpeg, skip: ffmpeg.skip || processes.skip }, async () => {
  const exports = createExports();
  const job = exports.start(project('Browser crash'), { kind: 'video' });
  await until(exports, job.id, (j) => j.status === 'running' && j.out);
  /** @type {number[]} */
  let browsers = [];
  for (let i = 0; i < 400 && !browsers.length; i++) {
    const [worker] = children(process.pid, 'render-worker');
    if (worker) browsers = children(worker, 'chrom');
    if (!browsers.length) await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(browsers.length, 'the film draws in a browser of the render process');
  for (const pid of browsers) end(pid);
  const done = await ended(exports, job);
  assert.equal(done.status, 'done', done.error);
});

test('a page that throws while the video is made fails the export, and Studio carries on', ffmpeg, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-throws-'));
  writeFileSync(join(folder, 'a.html'), '<!doctype html><body><script>window.film = { duration: 2, width: 160, height: 90, frame(t) { if (t > 0.5) throw new Error("boom"); } };</script>');
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ src: 'a.html' }] }] }));
  const crashed = [];
  const onCrash = (e) => crashed.push(e);
  process.on('unhandledRejection', onCrash);
  try {
    const exports = createExports();
    const done = await ended(exports, exports.start(project('Throws', folder), { kind: 'video', fps: 10 }));
    assert.equal(done.status, 'failed');
    assert.match(done.error, /boom/);
    await new Promise((r) => setTimeout(r, 1000));
    assert.deepEqual(crashed, [], 'nothing is left failing with no one to hear it');
  } finally {
    process.off('unhandledRejection', onCrash);
  }
});

test('剪映: a page that fails stops the export, its error said, nothing left behind', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Broken');
  mkdirSync(dir, { recursive: true });
  /* `broken` throws partway, while the pages around it may be drawing */
  const page = (breaks) => `<!doctype html><body style="margin:0;width:160px;height:90px"><script>window.film={duration:2,width:160,height:90,frame(t){
${breaks ? "if(t>1)throw new Error('the page broke');" : ''}document.body.style.background='hsl('+Math.round(t*100)+',70%,40%)'}}</script></body>`;
  writeFileSync(join(dir, 'a.html'), page(false));
  writeFileSync(join(dir, 'broken.html'), page(true));
  writeFileSync(join(dir, 'c.html'), page(false));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ src: 'a.html', id: 'a' }, { src: 'broken.html', id: 'broken', at: 2 }, { src: 'c.html', id: 'c', at: 4 }] }] }));
  const drafts = join(scratch, 'Broken drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Broken', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false }));
  assert.equal(done.status, 'failed');
  assert.match(done.error, /the page broke/);
  assert.deepEqual(readdirSync(drafts), [], 'no draft, and no part of one');
});

test('剪映: the pages\' browsers, ended partway as a crash would end them, are started again and the draft is whole', { ...ffmpeg, timeout: 240_000, skip: ffmpeg.skip || processes.skip }, async () => {
  const { dir, exports } = threePages('Crashing browsers');
  const job = exports.start(project('Crashing browsers', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
  await until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status) || (j.framesDone ?? 0) > 20);
  /* every browser the pages are drawing in, ended at once */
  const [worker] = children(process.pid, 'render-worker');
  assert.ok(worker, 'the pages draw in a process of their own');
  const browsers = children(worker, 'chrom');
  assert.ok(browsers.length, 'with browsers of its own');
  for (const pid of browsers) end(pid);
  const done = await ended(exports, job);
  assert.equal(done.status, 'done', done.error);
  for (const id of ['a', 'b', 'c']) assert.equal(frameCount(join(dirname(done.out), 'media', `${id}.mov`)), 120, `${id}: every frame`);
});

test('剪映: the process drawing the pages, ended partway, fails the draft with the reason and leaves nothing', { ...ffmpeg, timeout: 240_000, skip: ffmpeg.skip || processes.skip }, async () => {
  const { dir, drafts, exports } = threePages('Crashing drawer');
  const job = exports.start(project('Crashing drawer', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
  await until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status) || (j.framesDone ?? 0) > 20);
  const [worker] = children(process.pid, 'render-worker');
  assert.ok(worker);
  process.kill(worker, 'SIGKILL');
  const failed = await ended(exports, job);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /renderer stopped/);
  assert.deepEqual(readdirSync(drafts), [], 'no draft, and no part of one');
});

