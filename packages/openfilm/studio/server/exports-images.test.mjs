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

test('a PNG sequence comes zipped, one PNG with alpha per frame', ffmpeg, async () => {
  const done = await exported({ kind: 'video', codec: 'png', fps: 5, range: [0, 0.4] });
  assert.equal(done.out, join(exportFolder(), 'Tiny (alpha) 0-0.4s.zip'));
  const { names, buf } = zipNames(done.out);
  assert.deepEqual(names, ['Tiny (alpha) 0-0.4s_000000.png', 'Tiny (alpha) 0-0.4s_000001.png']);
  const png = buf.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  assert.equal(buf[png + 25], 6, 'RGBA');
});

test('a GIF at the width asked, looping', ffmpeg, async () => {
  const done = await exported({ kind: 'gif', width: 160, fps: 5, range: [0, 0.4] });
  assert.ok(done.out.endsWith('.gif'));
  const head = readFileSync(done.out);
  assert.equal(head.subarray(0, 6).toString(), 'GIF89a');
  assert.deepEqual([head.readUInt16LE(6), head.readUInt16LE(8)], [160, 90]);
});

test('scene stills: the middle of each picture clip, zipped; a poster: one frame', ffmpeg, async () => {
  const stills = await exported({ kind: 'stills', format: 'png', shortEdge: 90 });
  assert.equal(stills.out, join(exportFolder(), 'Tiny stills.zip'));
  assert.deepEqual(zipNames(stills.out).names, ['01 title.png', '02 badge.png']);
  /* the moments picked, each named by the scene it is in: of two showing, the one that started last */
  const picked = await exported({ kind: 'stills', format: 'png', shortEdge: 90, at: [0.2, 0.7, 0.9] }, 'Picked');
  assert.deepEqual(zipNames(picked.out).names, ['01 title.png', '02 badge.png', '03 badge.png']);
  const poster = await exported({ kind: 'poster', format: 'jpg', at: 0.25, frame: '1:1', shortEdge: 100 });
  assert.equal(poster.out, join(exportFolder(), 'Tiny poster.jpg'));
  const jpg = readFileSync(poster.out);
  assert.equal(jpg[0], 0xff);
  assert.equal(probe(poster.out, 'stream=width,height'), '100,100');
});

test('picked frames export as separate images or an explicit zip, including a one-frame zip', ffmpeg, async () => {
  const files = await exported({ kind: 'stills', as: 'files', format: 'png', shortEdge: 90, at: [0.2, 0.7] }, 'Separate');
  assert.deepEqual(files.outputs.map((f) => basename(f)), ['Separate stills 01 title.png', 'Separate stills 02 badge.png']);
  assert.equal(files.out, files.outputs[0]);
  for (const file of files.outputs) assert.equal(probe(file, 'stream=width,height'), '160,90');
  const original = readFileSync(files.outputs[0]);
  const again = await exported({ kind: 'stills', as: 'files', format: 'png', shortEdge: 90, at: [0.2] }, 'Separate');
  assert.notEqual(again.out, files.outputs[0], 'an existing image is never overwritten');
  assert.deepEqual(readFileSync(files.outputs[0]), original);
  const zip = await exported({ kind: 'stills', as: 'zip', format: 'jpg', shortEdge: 90, at: [0.2] }, 'One zipped');
  assert.ok(zip.out.endsWith('.zip'));
  assert.deepEqual(zipNames(zip.out).names, ['01 title.jpg']);
});

test('a PNG video keeps each picture once, for as long as it shows: a pixel apart is not a repeat', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-keep-'));
  try {
    const file = join(dir, 'page.mov');
    /* 30 clear frames; in frames 10 to 19 one pixel is a step off clear (red and alpha 1 of 255) */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black@0:s=16x16:r=30:d=1,format=rgba,drawbox=x=3:y=3:w=1:h=1:color=0x01000001:t=fill:replace=1:enable=between(n\\,10\\,19)', '-c:v', 'png', file]);
    const decoded = (f) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'format=rgba', '-fps_mode', 'cfr', '-r', '30', '-f', 'framemd5', '-']).toString().split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop());
    const before = decoded(file);
    await keepChanges(file, new AbortController().signal);
    assert.equal(frameCount(file), 4, 'the first, the step, the step back, the last');
    assert.deepEqual(decoded(file), before, 'every frame the same pixels at the same time');
    /* a picture that changes every third frame: far more pictures kept than ffmpeg takes in one sum */
    const busy = join(dir, 'busy.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=32x32:r=10:d=40,fps=30,format=rgba', '-c:v', 'png', busy]);
    const busyBefore = decoded(busy);
    await keepChanges(busy, new AbortController().signal);
    const pictures = busyBefore.filter((sum, i) => i === 0 || i === busyBefore.length - 1 || sum !== busyBefore[i - 1]).length;
    assert.ok(pictures > 300, `${pictures} pictures`);
    assert.equal(frameCount(busy), pictures, 'each picture once, and the last frame');
    assert.deepEqual(decoded(busy), busyBefore);
    /* a long page that steps every few frames: more runs than a command line holds on Windows, the sum read from a file */
    const steps = join(dir, 'steps.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=32x32:r=10:d=240,fps=30,format=rgba', '-c:v', 'png', steps]);
    const stepsBefore = decoded(steps);
    const stepPictures = stepsBefore.filter((sum, i) => i === 0 || i === stepsBefore.length - 1 || sum !== stepsBefore[i - 1]).length;
    assert.ok(stepPictures > 2000, `${stepPictures} pictures`);
    await keepChanges(steps, new AbortController().signal);
    assert.equal(frameCount(steps), stepPictures);
    assert.deepEqual(decoded(steps), stepsBefore);
    assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.filter')), [], 'its sum file gone');
    /* drawn as a quick PNG and changing in every frame: every frame kept, written again at ffmpeg's own settings */
    const quick = join(dir, 'quick.mov');
    const own = join(dir, 'own.mov');
    const moving = ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x36:r=30:d=1,format=rgba'];
    execFileSync('ffmpeg', [...moving, '-c:v', 'png', '-compression_level', '1', '-pred', 'sub', quick]);
    execFileSync('ffmpeg', [...moving, '-c:v', 'png', own]);
    const quickBefore = decoded(quick);
    await keepChanges(quick, new AbortController().signal);
    assert.equal(frameCount(quick), 30);
    assert.deepEqual(decoded(quick), quickBefore, 'the same pixels at the same time');
    const packets = (f) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v:0', '-c', 'copy', '-f', 'framemd5', '-']).toString().split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop());
    assert.deepEqual(packets(quick), packets(own), 'written as ffmpeg writes a PNG');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a zip of many files, readable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-zip-'));
  const files = Array.from({ length: 3 }, (_, i) => { const file = join(dir, `${i}.txt`); writeFileSync(file, `file ${i} ünïcode`); return { name: `frames/${i}.txt`, file }; });
  files.push({ name: 'déjà vu.txt', file: files[0].file });
  await zipFiles(join(dir, 'out.zip'), files);
  assert.deepEqual(zipNames(join(dir, 'out.zip')).names, files.map((f) => f.name));
  try {
    const listed = execFileSync('unzip', ['-Z1', join(dir, 'out.zip')]).toString().trim().split('\n');
    assert.deepEqual(listed.slice(0, 3), files.slice(0, 3).map((f) => f.name));
    assert.equal(execFileSync('unzip', ['-p', join(dir, 'out.zip'), 'frames/2.txt']).toString(), 'file 2 ünïcode');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e; // no unzip here: the directory read above is the check
  }
});

test('a poster, and a video with its subtitles burned in, show footage no browser decodes (ProRes) through its copy', ffmpeg, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-exports-prores-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:size=320x180:rate=30', '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', join(folder, 'a.mov')]);
    writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mov', at: 0, time: [0, 1] }] }] }));
    const poster = await exported({ kind: 'poster', format: 'png', at: 0.5 }, 'ProRes', folder);
    assert.ok(near(firstFrame(poster.out).at(160, 90), [0x20, 0x60, 0xc0], 20), `the poster: ${firstFrame(poster.out).at(160, 90)}`);
    /* the film drawn inside a frame with its subtitles: the project's footage, copied for it too */
    const burned = await exported({ kind: 'video', fps: 10, range: [0, 0.5], burnSubtitles: true }, 'ProRes burned', folder);
    assert.ok(near(firstFrame(burned.out).at(160, 30), [0x20, 0x60, 0xc0], 24), `the burned video: ${firstFrame(burned.out).at(160, 30)}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

