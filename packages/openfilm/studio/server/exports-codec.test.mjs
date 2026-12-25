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

test('each codec this machine encodes, at the size asked, transparent where the codec can be', ffmpeg, async () => {
  const can = await exportCapabilities();
  const codecs = [['vp9', 'vp9', 'webm'], ['prores422hq', 'prores', 'mov'], ['prores4444', 'prores', 'mov'],
    ...(can.hevc ? [['hevc', 'hevc', 'mp4']] : []), ...(can.hevcAlpha ? [['hevc_alpha', 'hevc', 'mov']] : [])];
  for (const [codec, name, ext] of codecs) {
    const done = await exported({ kind: 'video', codec, shortEdge: 90, fps: 5, range: [0, 0.2], quality: 'standard' });
    assert.ok(done.out.endsWith(`.${ext}`), done.out);
    assert.equal(probe(done.out, 'stream=codec_name,width,height'), `${name},160,90`, codec);
    if (codec === 'prores422hq') assert.equal(done.alpha, null, 'no alpha to measure');
    if (codec === 'prores4444' || codec === 'vp9') assert.deepEqual(done.alpha, { any: false }, `${codec}: the title paints over all of it`);
    /* ProRes on the Mac's ProRes engine when it has one, ffmpeg's own encoder otherwise */
    if (name === 'prores') assert.equal(done.encoder, (await hardwareEncoder('prores', await encoders())) ?? 'prores_ks', codec);
  }
  const hevc = can.hevc ? (await exported({ kind: 'video', codec: 'hevc', fps: 5, range: [0, 0.2] })).out : null;
  if (hevc) assert.equal(probe(hevc, 'stream=codec_tag_string'), 'hvc1', 'HEVC that Apple players open');
  /* at master, 10 bits: a dark gradient keeps steps 8 bits would band */
  const master = can.hevc ? (await exported({ kind: 'video', codec: 'hevc', quality: 'master', fps: 5, range: [0, 0.2] })).out : null;
  if (master) assert.equal(probe(master, 'stream=pix_fmt'), 'yuv420p10le');
});

test('every codec carries the colors the page draws, tagged BT.709, through the graphics chip and without it', { ...ffmpeg, timeout: 300_000 }, async () => {
  const dir = join(scratch, 'Colors');
  mkdirSync(dir, { recursive: true });
  /* saturated red and green, where BT.601 and BT.709 differ most */
  writeFileSync(join(dir, 'colors.html'), `<!doctype html><body style="margin:0;width:320px;height:180px;background:#00ff00"><div style="position:absolute;left:0;top:0;width:160px;height:180px;background:#ff0000"></div>
<script>window.film={duration:0.4,width:320,height:180,frame(t){}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'colors.html', id: 'colors' }] }] }));
  const can = await exportCapabilities();
  const codecs = ['h264', 'prores422hq', 'prores4444', 'vp9', ...(can.hevc ? ['hevc'] : []), ...(can.hevcAlpha ? ['hevc_alpha'] : [])];
  for (const codec of codecs) {
    for (const hardware of [true, false]) {
      const done = await exported({ kind: 'video', codec, fps: 5, hardware }, 'Colors', dir);
      const label = `${codec}${hardware ? '' : ' without the chip'}`;
      assert.equal(probe(done.out, 'stream=color_space,color_primaries,color_transfer'), 'bt709,bt709,bt709', label);
      const frame = firstFrame(done.out);
      assert.ok(near(frame.at(80, 90), [255, 0, 0], 10), `${label}: red ${frame.at(80, 90)}`);
      assert.ok(near(frame.at(240, 90), [0, 255, 0], 10), `${label}: green ${frame.at(240, 90)}`);
      /* its alpha layer whole: ffmpeg copying such a file drops the layer's parameter sets, and Apple's apps open it no more */
      if (codec === 'hevc_alpha') assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-i', done.out, '-f', 'null', '-'], { encoding: 'utf8' }).stderr, '', `${label}: decodes without an error`);
    }
  }
});

test('剪映: a page with no clear pixel in any frame comes as H.264, one clear for a single frame stays PNG', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Opaque');
  mkdirSync(dir, { recursive: true });
  /* both fill the frame; `blink` lets the stage through for one frame (0.4 s, the eleventh at 25 fps) */
  const page = (clearAt) => `<!doctype html><body style="margin:0;width:320px;height:180px"><script>window.film={duration:1,width:320,height:180,frame(t){
document.body.style.background=${clearAt === null ? 'false' : `Math.abs(t-${clearAt})<0.01`}?'transparent':'hsl('+Math.round(t*300)+',70%,40%)'}}</script></body>`;
  writeFileSync(join(dir, 'solid.html'), page(null));
  writeFileSync(join(dir, 'blink.html'), page(0.4));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'solid.html', id: 'solid' }, { src: 'blink.html', id: 'blink', at: 1 }] }] }));
  const drafts = join(scratch, 'Opaque drafts');
  mkdirSync(drafts, { recursive: true });
  const seen = [];
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null), onChange: (job) => seen.push(job) });
  const media = async (alpha) => {
    const done = await ended(exports, exports.start(project('Opaque', dir), { kind: 'nle', format: 'jianying', fps: 25, subtitles: false, ...(alpha ? { alpha } : {}) }));
    assert.equal(done.status, 'done', done.error);
    /* `blink` is drawn opaque up to its clear frame, then again with its alpha: what was drawn stays counted */
    const progress = seen.filter((j) => j.id === done.id && j.status === 'running').map((j) => j.progress);
    assert.deepEqual(progress.filter((v, i) => i && v < progress[i - 1]), [], 'progress never goes back');
    return (name) => join(dirname(done.out), 'media', name);
  };
  const auto = await media();
  assert.equal(probe(auto('solid.mov'), 'stream=codec_name,pix_fmt'), 'h264,yuv420p', 'opaque in every frame: H.264');
  /* the first frame is hsl(0, 70%, 40%): rgb(173, 31, 31), in the colors Studio shows, tagged so editors read them so */
  const red = (file) => firstFrame(file).at(160, 90);
  assert.equal(probe(auto('solid.mov'), 'stream=color_space,color_primaries,color_transfer,color_range'), 'tv,bt709,bt709,bt709', 'range, matrix, transfer, primaries');
  assert.ok(near(red(auto('solid.mov')), [173, 31, 31], 8), `H.264: ${red(auto('solid.mov'))}`);
  assert.equal(frameCount(auto('solid.mov')), 25);
  assert.equal(probe(auto('blink.mov'), 'stream=codec_name,pix_fmt'), 'png,rgba', 'one clear frame: lossless, with its alpha');
  const clear = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.4', '-i', auto('blink.mov'), '-frames:v', '1', '-vf', 'crop=1:1:10:10,format=rgba', '-f', 'rawvideo', '-']);
  assert.equal(clear[3], 0, 'that frame clear, as Studio shows it');
  const prores = await media('prores');
  assert.equal(probe(prores('solid.mov'), 'stream=codec_name,profile'), 'prores,HQ');
  /* ProRes carries no range flag (it is video range): ffprobe before FFmpeg 7 says unknown */
  assert.match(probe(prores('solid.mov'), 'stream=color_space,color_primaries,color_transfer,color_range'), /^(tv|unknown),bt709,bt709,bt709$/, 'range, matrix, transfer, primaries');
  assert.ok(near(red(prores('solid.mov')), [173, 31, 31], 6), `ProRes: ${red(prores('solid.mov'))}`);
  assert.match(probe(prores('blink.mov'), 'stream=codec_name,profile'), /^prores,4444/);
  const png = await media('png');
  assert.equal(probe(png('solid.mov'), 'stream=codec_name'), 'png', 'all PNG when asked');
});

