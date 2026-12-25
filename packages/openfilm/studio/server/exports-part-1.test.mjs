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

test('a long mixer command moves its filter graph to a script without changing inputs or outputs', () => {
  const short = ['-vn', '-i', 'tone.wav', '-filter_complex', 'anullsrc[out]', '-map', '[out]', 'out.wav'];
  assert.deepEqual(filterGraphCommand(short, '-/filter_complex', 'mix.filter'), { args: short, script: null });
  const args = ['-vn', '-i', 'tone.wav', '-filter_complex', `anullsrc${'x'.repeat(25_000)}[out]`, '-map', '[out]', 'out.wav'];
  const long = filterGraphCommand(args, '-filter_complex_script', 'mix.filter');
  assert.equal(long.script, 'mix.filter');
  assert.deepEqual(long.args, ['-vn', '-i', 'tone.wav', '-filter_complex_script', 'mix.filter', '-map', '[out]', 'out.wav']);
});

test('the ends of the range: a 100× clip and a 0.1× one export at their length, every frame there, the pitch kept', ffmpeg, async () => {
  /* 100 source seconds at 100× are 1 s; 1 source second at 0.1× is 10 s */
  for (const [name, seconds, speed, frames] of [['Fastest', 100, 100, 10], ['Slowest', 1, 0.1, 100]]) {
    const folder = join(scratch, name);
    mkdirSync(folder);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=red:size=160x90:rate=10:duration=${seconds}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(folder, 'source.mp4')]);
    writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
      { clips: [{ src: 'source.mp4', id: 'clip', time: [0, seconds], speed }] },
    ] }));
    const done = await exported({ kind: 'video', fps: 10, hardware: false }, name, folder);
    assert.equal(frameCount(done.out), frames, `${name}: ${seconds} source seconds at ${speed}× are ${frames / 10} s at 10 fps`);
    const length = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', done.out], { encoding: 'utf8' }));
    assert.ok(Math.abs(length - frames / 10) < 0.1, `${name}: ${length} s`);
    const [red] = firstFrame(done.out).at(80, 45);
    assert.ok(red > 200, `${name}: the picture is there`);
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.05', '-i', done.out, '-t', '0.9', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
    const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
    assert.ok(samples.length >= 0.85 * 48000, `${name}: the sound lasts through the clip`);
    let crossings = 0;
    for (let i = 1; i < samples.length; i++) if (samples[i - 1] <= 0 && samples[i] > 0) crossings++;
    assert.ok(Math.abs(crossings - 396) < 8, `${name}: the pitch stays 440 Hz: ${crossings} in 0.9 s`);
  }
});

test('the exports folder: OPENFILM_EXPORTS, else `exports` in OPENFILM_HOME, else `exports` in HHAIStudio\'s own home', () => {
  const env = { exports: process.env.OPENFILM_EXPORTS, home: process.env.OPENFILM_HOME };
  try {
    delete process.env.OPENFILM_EXPORTS;
    process.env.OPENFILM_HOME = join(scratch, 'home');
    assert.equal(exportsRoot(), join(scratch, 'home', 'exports'));
    process.env.OPENFILM_EXPORTS = join(scratch, 'Mine');
    assert.equal(exportsRoot(), join(scratch, 'Mine'));
    delete process.env.OPENFILM_EXPORTS;
    delete process.env.OPENFILM_HOME;
    /* without either, the exports go to HHAIStudio's own home (src/locations.mjs `exportsDefault`), not the person's
       Desktop: the app keeps its own work in its own folder */
    assert.equal(exportsRoot(), join(homedir(), '.hhai-studio', 'exports'));
  } finally {
    for (const [key, value] of [['OPENFILM_EXPORTS', env.exports], ['OPENFILM_HOME', env.home]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('an export named where it is asked for: that is the file, and the project is not asked', ffmpeg, async () => {
  const done = await exported({ kind: 'video', fps: 24, name: '预告片' });
  assert.equal(done.out, join(exportFolder(), '预告片.mp4'));
});

test('a name is text, at most 120 characters', () => {
  for (const name of [42, 'x'.repeat(121)]) {
    assert.throws(() => createExports().start(project(), { kind: 'subtitles', name }), ExportError, JSON.stringify(name));
  }
});

test('names Windows can hold: no dot or space at the end, none of its device names', async () => {
  const exports = createExports({ captions: subtitles });
  for (const [name, file] of [['Intro.', 'Intro.srt'], ['Outro . . ', 'Outro.srt'], ['CON', 'CON film.srt'], ['aux.final', 'aux film.final.srt'], ['Console', 'Console.srt']]) {
    const done = await ended(exports, exports.start(project(), { kind: 'subtitles', name }));
    assert.equal(done.status, 'done', done.error);
    assert.equal(basename(done.out), file, JSON.stringify(name));
  }
});

test('a cancelled export stops and leaves no file, and a bad ask is refused before it is queued', ffmpeg, async () => {
  /** @type {any[]} */
  const seen = [];
  const exports = createExports({ onChange: (j) => seen.push(j) });
  const job = exports.start(project('Cancel'), { kind: 'video' });
  const running = await until(exports, job.id, (j) => j.status === 'running' && j.out);
  exports.cancel(job.id);
  /* said at once, before the render has stopped */
  assert.deepEqual([seen.at(-1).status, seen.at(-1).cancelling], ['running', true]);
  const stopped = await ended(exports, job);
  assert.equal(stopped.status, 'cancelled');
  assert.ok(!existsSync(running.out), 'the half-written file is gone');
  assert.deepEqual(readdirSync(exportFolder()).filter((n) => n.startsWith('Cancel') || n.includes('.partial-')), [], 'nothing under its name, nothing half made');
  for (const bad of [{ kind: 'pdf' }, { kind: 'video', range: [3, 1] }, { kind: 'video', codec: 'av1' }, { kind: 'video', frame: '9:1' }, { kind: 'video', frame: 'wide' },
    { kind: 'audio', mix: false }, { kind: 'stills', range: [0, 1] }, { kind: 'stills', as: 'pdf' }, { kind: 'gif', width: 5000 }, { kind: 'subtitles', format: 'ass' },
    { kind: 'slides', format: 'key' }, { kind: 'slides', range: [0, 1] }, { kind: 'nle', fps: 500 }, { kind: 'nle', audio: 'mix' }, { kind: 'nle', range: [0, 1] },
    { kind: 'video', loudness: -3 }, { kind: 'video', loudness: '-14' }, { kind: 'nle', format: 'fcpxml', alpha: 'png' }, { kind: 'nle', alpha: 'auto' }, { kind: 'nle', format: 'jianying', alpha: 'hevc_alpha' }, { kind: 'nle', format: 'jianying', alpha: 'prores4444' }]) {
    assert.throws(() => exports.start(project(), bad), ExportError, JSON.stringify(bad));
  }
});

test('Studio closing stops its exports and waits for their half-made files to go', ffmpeg, async () => {
  const exports = createExports();
  const first = exports.start(project('Closing'), { kind: 'video' });
  const second = exports.start(project('Closing next'), { kind: 'video' });
  await until(exports, first.id, (j) => j.status === 'running' && j.framesDone > 0);
  await exports.stopAll();
  const [a, b] = [first, second].map((j) => exports.list('p').find((x) => x.id === j.id));
  assert.deepEqual([a.status, b.status], ['cancelled', 'cancelled']);
  assert.deepEqual(readdirSync(exportFolder()).filter((n) => n.startsWith('Closing') || n.includes('.partial-')), [], 'nothing under their names, nothing half made');
  const parts = join(root, '.film', 'cache', 'render');
  assert.deepEqual(existsSync(parts) ? readdirSync(parts).filter((n) => n.startsWith('.parts-')) : [], [], 'no render parts');
});

test('the delivery frame: the same box as the editor, the short side asked, never past 4096', () => {
  assert.deepEqual(frameBox({ w: 1920, h: 1080 }, '9:16', 'contain'), { w: 1920, h: 3414, ratio: 9 / 16, scale: 1 });
  assert.deepEqual(dimsForShortEdge(frameBox({ w: 1920, h: 1080 }, '9:16', 'contain'), 1080), { w: 1080, h: 1920 });
  assert.deepEqual(dimsForShortEdge({ w: 1920, h: 1080 }, 2160), { w: 3840, h: 2160 });
  assert.deepEqual(dimsForShortEdge({ w: 2520, h: 1080 }, 2160), { w: 4096, h: 1756 });
  /* the frame's own shape, not its rounded pixels': 16:9 around a 2:1 film is 2160 × 1216, and comes out 1920 × 1080 */
  const wide = frameBox({ w: 2160, h: 1080 }, '16:9', 'contain');
  assert.deepEqual([wide.w, wide.h], [2160, 1216]);
  assert.deepEqual(dimsForShortEdge(wide, 1080), { w: 1920, h: 1080 });
  assert.deepEqual(dimsForShortEdge(wide, 2160), { w: 3840, h: 2160 });
  /* a frame drawn as a page (subtitles over it) keeps that shape */
  assert.deepEqual(dimsForShortEdge(frameBox(wide, 'native', 'contain'), 1080), { w: 1920, h: 1080 });
});

test('a film in another frame is fitted with bars, or fills it and is cropped', ffmpeg, async () => {
  const bars = firstFrame((await exported({ kind: 'video', frame: '9:16', shortEdge: 180, fps: 5, range: [0, 0.4] })).out);
  assert.deepEqual([bars.w, bars.h], [180, 320]);
  assert.ok(near(bars.at(90, 2), [0, 0, 0]), 'a bar above the film');
  assert.ok(near(bars.at(4, 200), [17, 34, 51]), 'the film in the middle');
  const crop = firstFrame((await exported({ kind: 'video', frame: '9:16', fill: 'cover', shortEdge: 180, fps: 5, range: [0, 0.4] })).out);
  assert.deepEqual([crop.w, crop.h], [180, 320]);
  assert.ok(near(crop.at(170, 2), [17, 34, 51]), 'the film to the edge: no bar');
});

test('HEVC with alpha declares the straight color it stores for a faint glow', ffmpeg, async (t) => {
  if (!(await exportCapabilities()).hevcAlpha) return t.skip('no VideoToolbox HEVC encoder');
  const dir = join(scratch, 'HEVC glow');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'glow.html'), `<!doctype html><style>html,body{margin:0}</style>
<div style="position:absolute;inset:0 50% 0 0;background:rgba(255,255,255,.08)"></div>
<div style="position:absolute;inset:0 0 0 50%;background:white"></div>
<script>window.film={duration:.4,width:320,height:180,frame(){}}</script>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'glow.html', id: 'glow' }] }] }));
  const done = await exported({ kind: 'video', codec: 'hevc_alpha', fps: 5, audio: false }, 'HEVC glow', dir);
  const movie = readFileSync(done.out);
  assert.ok(movie.includes(Buffer.from('4e01a50400007f9080', 'hex')), 'the alpha-channel SEI declares straight alpha');
  // The base layer keeps white at both opacities. A compositor reads the separate alpha layer to blend it.
  const frame = firstFrame(done.out);
  assert.ok(near(frame.at(80, 90), [255, 255, 255], 5), `faint glow: ${frame.at(80, 90)}`);
  assert.ok(near(frame.at(240, 90), [255, 255, 255], 5), `opaque white: ${frame.at(240, 90)}`);
});

test('a curved NLE stem follows the curve’s source timing and integrated film duration', { ...ffmpeg, timeout: 180_000 }, async () => {
  const folder = join(scratch, 'CurvedStem');
  mkdirSync(folder, { recursive: true });
  /* A burst in the middle distinguishes real curve playback from playing the whole source at its first rate. */
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
    '-af', 'atrim=start=0.9:end=1.1,adelay=900|900,apad=whole_dur=4', join(folder, 'voice.wav')]);
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [{ clips: [{
    id: 'voice', src: 'voice.wav', time: [0, 4], speed: 9,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 2 }, { at: 2, speed: 1 }],
  }] }] }));
  const done = await exported({ kind: 'nle', audio: 'stems', media: 'link', subtitles: false }, 'CurvedStem', folder);
  const stem = done.outputs.find((file) => file.endsWith('CurvedStem - voice.wav'));
  assert.ok(stem, done.outputs.join('\n'));
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', stem]).toString());
  /* Source 0→2 integrates to 2 ln(2) film seconds; source 2→4 holds 1× for another 2 s. */
  assert.ok(Math.abs(seconds - (2 * Math.log(2) + 2)) < 0.05, `${seconds}s`);
  /* Source 0.9→1.1 maps to ln(1.9)→ln(2.1), so the burst must be audible around 0.69 s.
     A scalar flattening leaves it at 0.9 s; output length alone cannot detect that. */
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.66', '-t', '0.06', '-i', stem,
    '-map', '0:a:0', '-ac', '1', '-ar', '44100', '-f', 's16le', '-']);
  let peak = 0;
  for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
  assert.ok(peak > 1000, `the curve maps the source burst into the stem; PCM peak ${peak}`);
});

test('the project\'s mix chain: gain heard in the mix, stems by track or by bus', ffmpeg, async () => {
  /* 平均电平由 volumedetect 量，链上的 -6 dB 应当听得出来 */
  const meanDb = (file) => {
    const said = spawnSync('ffmpeg', ['-v', 'info', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const found = /mean_volume:\s*(-?[\d.]+) dB/.exec(said);
    assert.ok(found, said);
    return Number(found[1]);
  };
  const plain = await exported({ kind: 'audio', format: 'wav' }, 'Plain');
  const before = meanDb(plain.out);

  const chainFile = join(root, '.film', 'mix.json');
  mkdirSync(dirname(chainFile), { recursive: true });
  writeFileSync(chainFile, JSON.stringify({
    tracks: [
      { id: 'assets/tone', gainDb: -6 },
      { id: 'assets/audio/sfx/click', gainDb: -6, sends: [{ busId: 'music', levelDb: 0 }] },
      { id: 'assets/audio/music/bed', gainDb: -6 },
    ],
    buses: [{ id: 'music' }],
  }));
  try {
    const chained = await exported({ kind: 'audio', format: 'wav' }, 'Chained');
    const after = meanDb(chained.out);
    assert.ok(after <= before - 4.5 && after >= before - 7.5, `the mix went ${before} → ${after} dB`);

    const byTrack = await exported({ kind: 'audio', format: 'wav', mix: false, stems: 'track' }, 'Tracks');
    assert.equal(byTrack.outputs.length, 3);
    for (const f of byTrack.outputs) {
      const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
      /* 每条轨道按自己的声音长度（click 只取 0.3 秒），都在这一秒之内 */
      assert.ok(seconds > 0.1 && seconds <= 1.2, `${f}: ${seconds}s`);
    }

    const byBus = await exported({ kind: 'audio', format: 'wav', mix: false, stems: 'bus' }, 'Buses');
    assert.equal(byBus.outputs.length, 1);
    assert.match(byBus.outputs[0], /Buses - music\.wav$/);
  } finally {
    rmSync(chainFile, { force: true });
  }
});

test('subtitles: SRT, WebVTT or a transcript of the film\'s cues; a film without cues is refused', async () => {
  const srt = await exported({ kind: 'subtitles' }, 'Subs');
  assert.equal(srt.out, join(exportFolder(), 'Subs.srt'));
  assert.equal(readFileSync(srt.out, 'utf8'), '1\n00:00:00,000 --> 00:00:00,800\nAnn:Hello there\n\n2\n00:00:00,800 --> 00:00:01,600\nAnd welcome\n');
  const vtt = await exported({ kind: 'subtitles', format: 'vtt', range: [1, 2] }, 'Subs');
  assert.equal(vtt.out, join(exportFolder(), 'Subs 1-2s.vtt'));
  assert.equal(readFileSync(vtt.out, 'utf8'), 'WEBVTT\n\n00:00:00.000 --> 00:00:00.600\nAnd welcome\n');
  const txt = await exported({ kind: 'subtitles', format: 'txt' }, 'Subs');
  assert.ok(txt.out.endsWith('Subs.txt'));
  const silent = createExports({ captions: async () => ({ cues: [], style: parseFilmSubtitleStyle(null) }) });
  const none = await ended(silent, silent.start(project('Silent'), { kind: 'subtitles' }));
  assert.equal(none.status, 'failed');
  assert.match(none.error, /no subtitles/);
  assert.equal(await silent.subtitles(root), 0);
  assert.equal(await createExports({ captions: subtitles }).subtitles(root), 2);
});

test('slides: a PowerPoint deck and a PDF, one page per scene, the scene named in the notes', ffmpeg, async () => {
  const deck = await exported({ kind: 'slides', format: 'pptx', shortEdge: 180 }, 'Deck');
  assert.equal(deck.out, join(exportFolder(), 'Deck.pptx'));
  const parts = zipEntries(deck.out);
  assert.equal([...parts.keys()][0], '[Content_Types].xml');
  for (const name of ['_rels/.rels', 'ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/notesSlides/notesSlide2.xml', 'ppt/theme/theme1.xml']) {
    assert.ok(parts.has(name), name);
  }
  assert.ok(!parts.has('ppt/slides/slide3.xml'), 'two scenes, two slides');
  for (const n of [1, 2]) assert.deepEqual([...parts.get(`ppt/media/image${n}.jpeg`).subarray(0, 2)], [0xff, 0xd8], 'a JPEG');
  const xml = [...parts].filter(([name]) => /\.(xml|rels)$/.test(name)).map(([, data]) => data.toString('utf8'));
  for (const { error } of await parseXml(xml)) assert.equal(error, null);
  const presentation = parts.get('ppt/presentation.xml').toString();
  assert.match(presentation, /<p:sldSz cx="12192000" cy="6858000"\/>/, 'a 16:9 slide, PowerPoint\'s widescreen');
  assert.match(parts.get('ppt/notesSlides/notesSlide1.xml').toString(), /<a:t>title<\/a:t>/, 'the first scene is the title');
  /* every relationship points at a part that is there */
  for (const [name, data] of parts) {
    if (!name.endsWith('.rels')) continue;
    const base = name.replace(/_rels\/[^/]*\.rels$/, '');
    for (const [, target] of data.toString().matchAll(/Target="([^"]+)"/g)) {
      const resolved = new URL(target, `http://x/${base}`).pathname.slice(1);
      assert.ok(parts.has(resolved), `${name} → ${resolved}`);
    }
  }
  /* the moments picked, a page each, each named by its scene */
  const picked = zipEntries((await exported({ kind: 'slides', format: 'pptx', shortEdge: 180, at: [0.2, 0.3, 0.7] }, 'Picked')).out);
  assert.ok(picked.has('ppt/slides/slide3.xml') && !picked.has('ppt/slides/slide4.xml'), 'three moments, three slides');
  assert.deepEqual([1, 2, 3].map((n) => picked.get(`ppt/notesSlides/notesSlide${n}.xml`).toString().match(/<a:t>([^<]*)<\/a:t>/)?.[1]), ['title', 'title', 'badge']);
  const pdf = await exported({ kind: 'slides', format: 'pdf', shortEdge: 180, frame: '1:1' }, 'Deck');
  assert.equal(pdf.out, join(exportFolder(), 'Deck.pdf'));
  const bytes = readFileSync(pdf.out).toString('latin1');
  assert.ok(bytes.startsWith('%PDF-'));
  assert.equal(bytes.match(/\/Type\s*\/Page(?![a-z])/g)?.length, 2, 'two pages');
  const sheets = [...bytes.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.equal(sheets.length, 2);
  for (const [w, h] of sheets) assert.ok(Math.abs(w - 135) < 0.5 && Math.abs(h - 135) < 0.5, `square sheets of 180 px (135 pt): ${w} × ${h}`);
});

test('a portrait deck has portrait slides', () => {
  const parts = pptxParts([{ jpeg: Buffer.from([0xff, 0xd8]), w: 1080, h: 1920, label: 'a & <b>' }], 'Tall & thin');
  const get = (name) => parts.find((p) => p.name === name).data.toString();
  assert.match(get('ppt/presentation.xml'), /<p:sldSz cx="6858000" cy="12192000"\/>/);
  assert.match(get('docProps/core.xml'), /<dc:title>Tall &amp; thin<\/dc:title>/);
  assert.match(get('ppt/notesSlides/notesSlide1.xml'), /<a:t>a &amp; &lt;b&gt;<\/a:t>/);
});

test('the editor\'s timeline: frames rounded edge by edge, tracks spread, placement as Basic Motion', () => {
  const rate = nleRate(29.97);
  assert.deepEqual(rate, { timebase: 30, ntsc: true, fps: 30000 / 1001 });
  assert.equal(nleRate(25).ntsc, false);
  assert.equal(frameSpan(0, 1.2345, rate).end, frameSpan(1.2345, 3, rate).start, 'back to back: no gap');
  assert.deepEqual(allocateLanes([{ start: 0, end: 10 }, { start: 5, end: 15 }, { start: 10, end: 20 }]), [0, 1, 0]);
  assert.deepEqual(containMotion({ w: 1920, h: 1080 }, { w: 1920, h: 1080 }), { kind: 'none' });
  assert.deepEqual(containMotion({ w: 960, h: 540 }, { w: 1920, h: 1080 }, { x: 480, y: 0, w: 960 }), { kind: 'motion', motion: { scale: 100, center: { h: 0, v: -0.25 } } });
  /* a box of another shape: the picture is fitted inside it, centered */
  assert.deepEqual(containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 760, y: 0, w: 400, h: 200 }), { kind: 'motion', motion: { scale: 200, center: { h: 0, v: -0.407407 } } });
  assert.equal(containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 0, y: 0, r: 10 }).kind, 'bake');
  assert.equal(containMotion({}, { w: 1920, h: 1080 }).kind, 'bake');
});

test('a picture filling the frame, or placed in its box, is Basic Motion; a fill its box cuts inside the frame is drawn', () => {
  const stage = { w: 180, h: 320 };
  /* a narrower 9:16 talking head filling a 9:16 frame: as wide as the frame, its top and bottom past it */
  assert.deepEqual(containMotion({ w: 144, h: 320 }, stage, undefined, { fit: 'cover', position: '50% 50%' }),
    { kind: 'motion', motion: { scale: 125, center: { h: 0, v: 0 } } });
  /* framed higher: 30% of the 80 px it spills goes above */
  assert.deepEqual(containMotion({ w: 144, h: 320 }, stage, undefined, { fit: 'cover', position: '50% 30%' }),
    { kind: 'motion', motion: { scale: 125, center: { h: 0, v: 0.05 } } });
  /* a box larger than the frame cuts only what the frame cuts */
  assert.equal(containMotion({ w: 144, h: 320 }, stage, { x: -10, y: -10, w: 200, h: 340 }, { fit: 'cover' }).kind, 'motion');
  /* a fill in a small box is cut by its box, inside the frame */
  assert.equal(containMotion({ w: 144, h: 320 }, stage, { x: 20, y: 20, w: 100, h: 100 }, { fit: 'cover' }).kind, 'bake');
  /* a fill that does not spill (the same shape) cuts nothing, wherever its box is */
  assert.deepEqual(containMotion({ w: 100, h: 100 }, stage, { x: 40, y: 0, w: 100, h: 100 }, { fit: 'cover' }),
    containMotion({ w: 100, h: 100 }, stage, { x: 40, y: 0, w: 100, h: 100 }));
  /* fitted, at the left of a wide box, in px or a share of the room */
  assert.deepEqual(containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 760, y: 0, w: 400, h: 200 }, { position: '0% 50%' }),
    { kind: 'motion', motion: { scale: 200, center: { h: -0.052083, v: -0.407407 } } });
  assert.deepEqual(containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 760, y: 0, w: 400, h: 200 }, { position: '0px 0px' }),
    containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 760, y: 0, w: 400, h: 200 }, { position: '0% 50%' }));
  for (const look of [{ fit: 'fill' }, { fit: 'none' }, { fit: 'scale-down' }, { position: 'calc(50% + 4px) 50%' }, { position: 'right 10px top 0%' }]) {
    assert.equal(containMotion({ w: 144, h: 320 }, stage, undefined, look).kind, 'bake', JSON.stringify(look));
  }
});

test('a style that says only what CSS does anyway, or where the picture sits in its box, is no look of its own', () => {
  assert.deepEqual(ownLook('object-fit: contain; object-position: 50% 50%; opacity: 1; filter: none; border-radius: 0px; mix-blend-mode: normal'), []);
  assert.deepEqual(ownLook('object-fit: cover; object-position: 50% 30%; opacity: 1.0 !important'), []);
  assert.deepEqual(ownLook('opacity: 0.5; object-fit: cover; border-radius: 8px; filter: blur(2px)'),
    [['opacity', '0.5'], ['border-radius', '8px'], ['filter', 'blur(2px)']]);
  assert.deepEqual(ownLook('image-rendering: pixelated'), [['image-rendering', 'pixelated']], 'a property it does not know stays a look');
});

test('an editing project\'s copied files get names of their own when two differ only in case or in how an accent is written', () => {
  const facts = { duration: 4, hasAudio: true, channels: 2, sampleRate: 48000 };
  const sound = (id, src, at) => ({ id, src, path: join(scratch, src), at, from: 0, to: 2, speed: 1, volume: 1, enabled: true, role: 'voice', facts });
  const nfc = 'caf\u00e9', nfd = 'cafe\u0301';
  const timeline = planNleTimeline({ stage: { w: 320, h: 180 }, duration: 6, pictures: [], sounds: [
    sound('a', `assets/a/${nfc}.wav`, 0), sound('b', `assets/b/${nfd}.wav`, 2), sound('c', `assets/c/CAF\u00c9.wav`, 4),
  ] }, { title: 'Names', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media' });
  const names = timeline.files.map((f) => f.name);
  assert.equal(names.length, 3);
  assert.equal(new Set(names.map((n) => n.toLowerCase().normalize('NFC'))).size, 3, names.join(', '));
  assert.deepEqual(timeline.files.map((f) => f.job.from), ['a', 'b', 'c'].map((d, i) => join(scratch, `assets/${d}/${[nfc, nfd, 'CAF\u00c9'][i]}.wav`)));
});

test('Premiere XML timecode matches a full video conversion without moving source-relative cuts', ffmpeg, async () => {
  const folder = join(scratch, 'Source timecode');
  mkdirSync(folder);
  const source = join(folder, 'Camera Original.mkv');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    'color=red:s=160x90:r=25:d=4[r];color=green:s=160x90:r=25:d=4[g];color=blue:s=160x90:r=25:d=4[b];[r][g][b]concat=n=3:v=1:a=0',
    '-c:v', 'libx264', '-metadata', 'timecode=01:00:00:00', source]);
  assert.equal((await probeSource(source)).timecode?.value, '01:00:00:00', 'Matroska uses uppercase TIMECODE metadata');
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'plain-cut', src: 'Camera Original.mkv', at: 0, time: [4, 6] }] },
  ] }));
  const done = await exported({ kind: 'nle', format: 'xml', fps: 25, audio: 'clips', subtitles: false }, 'Source timecode', folder);
  const converted = done.outputs.find((path) => path.endsWith('.mov'));
  assert.ok(converted);
  assert.equal((await probeSource(converted)).timecode?.value, '01:00:00:00');
  const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) => {
    const text = (selector) => doc.querySelector(selector)?.textContent;
    return { source: text('file > timecode > string'), rate: text('file > timecode > rate > timebase'),
      sequence: text('sequence > timecode > string'), start: text('clipitem > start'), end: text('clipitem > end'),
      from: text('clipitem > in'), to: text('clipitem > out') };
  });
  assert.equal(error, null);
  assert.deepEqual(found, { source: '01:00:00:00', rate: '25', sequence: '00:00:00:00', start: '0', end: '50', from: '100', to: '150' });
});

test('Final Cut Pro keeps source audio rows when an effect overlaps adjacent narration clips', () => {
  const facts = { duration: 120, hasAudio: true, channels: 2, sampleRate: 48000 };
  const sound = (id, track, at, to) => ({ id, track, at, from: 0, to, speed: 1, volume: 1, enabled: true,
    role: 'voice', src: `${id}.wav`, path: join(scratch, `${id}.wav`), facts });
  const film = { stage: { w: 320, h: 180 }, duration: 120, pictures: [], sounds: [
    sound('story-01-1', 1, 0.4, 4.98), sound('story-01-2', 1, 5.5683, 5.82),
    sound('game-sfx-1', 2, 5.4, 0.333), sound('adventure-music', 3, 0, 120),
  ] };
  const opts = { title: 'Source tracks', fps: 60, audio: 'clips', media: 'copy', mediaDir: scratch };
  const timeline = planNleTimeline(film, { ...opts, audioTracks: 'source' });
  assert.deepEqual(timeline.audio.map((t) => t.clips.map((c) => c.name)), [
    ['story-01-1', 'story-01-2'], ['game-sfx-1'], ['adventure-music'],
  ]);
  assert.deepEqual(timeline.audio.map((t) => t.sourceTrack), [1, 2, 3]);
  const xml = fcpxmlDocument(timeline);
  assert.match(xml, /name="story-01-1" lane="-1"[^>]*role="HHAIStudio A1"/);
  assert.match(xml, /name="story-01-2" lane="-1"[^>]*role="HHAIStudio A1"/);
  assert.match(xml, /name="game-sfx-1" lane="-2"[^>]*role="HHAIStudio A2"/);
  assert.match(xml, /name="adventure-music" lane="-3"[^>]*role="HHAIStudio A3"/);
  assert.notDeepEqual(planNleTimeline(film, opts).audio.map((t) => t.clips.map((c) => c.name)), timeline.audio.map((t) => t.clips.map((c) => c.name)), 'other editors keep their existing role grouping');
  const overlapping = planNleTimeline({ ...film, sounds: [...film.sounds, sound('overlapping-voice', 1, 1, 2)] }, { ...opts, audioTracks: 'source' });
  assert.equal(overlapping.audio.length, 4, 'only an overlap within a source row needs another lane');
  assert.deepEqual(overlapping.audio.map((t) => t.sourceTrack), [1, 1, 2, 3]);
  assert.match(fcpxmlDocument(overlapping), /name="overlapping-voice"[^>]*role="HHAIStudio A1"/);
  const reversed = planNleTimeline({ ...film, sounds: [...film.sounds].reverse() }, { ...opts, audioTracks: 'source' });
  assert.deepEqual(reversed.audio.map((t) => t.clips.map((c) => c.name)), timeline.audio.map((t) => t.clips.map((c) => c.name)));
  const { track, ...untracked } = film.sounds[0];
  assert.throws(() => planNleTimeline({ ...film, sounds: [untracked] }, { ...opts, audioTracks: 'source' }), /story-01-1 has no source track/);
});

test('Final Cut Pro connections retain their parent and sequence positions across cuts, trims and gaps', async () => {
  const clip = (name, start, end, from, fileId = 'picture') => ({ name, start, end, in: from, out: from + end - start, fileId, enabled: true });
  const primary = [clip('first', 10, 35, 50), clip('second', 40, 70, 5), clip('third', 70, 100, 30)];
  const overlays = [clip('overlay-a', 20, 60, 7), clip('overlay-b', 50, 90, 9)];
  const across = clip('across-gap', 5, 105, 0);
  const music = clip('music', 0, 110, 0, 'sound');
  const voice = clip('voice', 55, 75, 12, 'sound');
  const caption = clip('Caption & <text>\nNext line', 55, 85, 0);
  const gapCaption = clip('Caption in gap', 37, 50, 0);
  const expected = [...primary, ...overlays, across, music, voice, caption, gapCaption];
  const rates = [25, 29.97];
  const documents = rates.map((fps) => {
    const rate = nleRate(fps);
    const cues = [caption, gapCaption].map((c) => ({
      text: c.name, startMs: c.start / rate.fps * 1000, durMs: (c.end - c.start) / rate.fps * 1000,
    }));
    return fcpxmlDocument({
      name: 'Connected\tclips\nwith\rnames', rate, width: 1920, height: 1080, durationFrames: 110,
      files: [
        { id: 'picture', name: 'picture.mov', path: join(scratch, 'picture.mov'), durationFrames: 200, video: { w: 1920, h: 1080, still: false, alpha: true } },
        { id: 'sound', name: 'sound.wav', path: join(scratch, 'sound.wav'), durationFrames: 200, audio: { channels: 2, sampleRate: 48000 } },
      ],
      video: [{ enabled: true, clips: primary }, { enabled: true, clips: overlays }, { enabled: true, clips: [across] }],
      audio: [{ enabled: true, clips: [music] }, { enabled: true, clips: [voice] }],
    }, { cues });
  });
  const parsed = await parseXml(documents, (doc) => {
    const seconds = (value) => {
      const [n, d = '1'] = (value ?? '0s').replace(/s$/, '').split('/');
      return Number(n) / Number(d);
    };
    const attr = (el, name) => seconds(el.getAttribute(name));
    const clips = [];
    const visit = (el, parentAt, parentIn) => {
      const at = parentAt + attr(el, 'offset') - parentIn;
      if (['clip', 'audio', 'title'].includes(el.tagName)) clips.push({
        name: el.getAttribute('name'), parent: el.parentElement?.getAttribute('name'),
        at, end: at + attr(el, 'duration'), from: attr(el, 'start'),
      });
      for (const child of el.children) if (['clip', 'video', 'audio', 'gap', 'title'].includes(child.tagName)) visit(child, at, attr(el, 'start'));
    };
    const spine = doc.querySelector('sequence > spine');
    for (const child of spine.children) visit(child, 0, 0);
    return { name: doc.querySelector('project').getAttribute('name'), primary: [...spine.children].map((el) => el.tagName === 'gap' ? 'gap' : el.getAttribute('name')), clips };
  });
  for (const [i, { error, found }] of parsed.entries()) {
    assert.equal(error, null);
    assert.equal(found.name, 'Connected\tclips\nwith\rnames');
    assert.deepEqual(found.primary, ['gap', 'first', 'gap', 'second', 'third', 'gap']);
    assert.equal(found.clips.length, expected.length);
    const fps = nleRate(rates[i]).fps;
    for (const original of expected) {
      const actual = found.clips.find((c) => c.name === original.name);
      assert.ok(actual, original.name);
      assert.deepEqual([actual.at, actual.end, actual.from].map((t) => Math.round(t * fps)), [original.start, original.end, original.in], original.name);
    }
    const parents = Object.fromEntries(found.clips.map((c) => [c.name, c.parent]));
    assert.equal(parents['overlay-a'], 'first');
    assert.equal(parents['overlay-b'], 'second');
    assert.equal(parents.voice, 'second');
    assert.equal(parents['across-gap'], 'HHAIStudio');
    assert.equal(parents[caption.name], 'second');
    assert.equal(parents[gapCaption.name], 'HHAIStudio');
  }
});

test('an editing project\'s pages share the browsers by their frames', () => {
  /* ten pages of 150 frames, three browsers: one each, three pages at once */
  assert.equal(shareOf(3, 150, 1500, 2), 1);
  /* the last page alone: as many as it would get on its own */
  assert.equal(shareOf(3, 150, 150, 2), 2);
  /* a 900-frame page among four of 150: two of three, the short ones share the third */
  assert.equal(shareOf(3, 900, 1500, 3), 2);
  assert.equal(shareOf(1, 150, 600, 2), 1);
  /* never more than are free */
  assert.equal(shareOf(1, 900, 900, 3), 1);
});

test('an export is written under a name of its own until it is whole, then renamed: none is left behind', ffmpeg, async () => {
  const exports = createExports({ captions: subtitles });
  for (const ask of [{ kind: 'video', name: 'Whole' }, { kind: 'gif', name: 'Whole' }, { kind: 'audio', name: 'Whole', stems: true }, { kind: 'stills', name: 'Whole' },
    { kind: 'slides', name: 'Whole' }, { kind: 'project', name: 'Whole' }]) {
    const done = await ended(exports, exports.start(project(), ask));
    assert.equal(done.status, 'done', `${ask.kind}: ${done.error}`);
    assert.ok(done.outputs.length && done.outputs.every((f) => existsSync(f) && basename(f).startsWith('Whole')), `${ask.kind}: ${done.outputs.join(', ')}`);
  }
  assert.deepEqual(readdirSync(exportFolder()).filter((n) => n.includes('.partial-')), []);
});

test('a zip copies a big file a piece at a time, its checksum right', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-zip-big-'));
  /* past one piece (4 MB), not a multiple of it, so the last piece is short */
  const big = Buffer.alloc(9 * 1024 * 1024 + 123);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
  writeFileSync(join(dir, 'footage.bin'), big);
  let told = 0;
  await zipFiles(join(dir, 'out.zip'), [{ name: 'a/footage.bin', file: join(dir, 'footage.bin') }, { name: 'a/note.txt', data: Buffer.from('hi') }], undefined, (n) => { told = n; });
  assert.equal(told, big.length + 2);
  const entries = zipEntries(join(dir, 'out.zip'));
  assert.ok(entries.get('a/footage.bin').equals(big));
  assert.equal(entries.get('a/note.txt').toString(), 'hi');
  try {
    assert.match(execFileSync('unzip', ['-t', join(dir, 'out.zip')]).toString(), /No errors detected/);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
});

test('a project\'s export takes the files of a linked folder the film uses, as files, and leaves the rest of it out', async () => {
  const dir = fullProject();
  const library = join(dir, '..', 'Library');
  const put = (rel, text = rel) => { mkdirSync(join(library, rel, '..'), { recursive: true }); writeFileSync(join(library, rel), text); };
  put('ext.mp4');
  put('ext.vtt');
  put('ext.zh.vtt');
  put('day2/b.wav');
  put('unused.mp4');
  put('day2/unused.wav');
  /* a junction on Windows, which needs no Developer Mode; a symlink elsewhere (as Studio's link makes it) */
  symlinkSync(library, join(dir, 'assets', 'linked'), 'junction');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'assets/linked/ext.mp4', id: 'ext' }] },
    { clips: [{ src: 'assets/linked/day2/b.wav', id: 'b', time: [0, 1] }] },
  ] }));
  const used = ['assets/linked/day2/b.wav', 'assets/linked/ext.mp4', 'assets/linked/ext.vtt', 'assets/linked/ext.zh.vtt'];
  const names = (await projectFiles(dir, [])).map((f) => f.name);
  assert.deepEqual(names.filter((n) => n.startsWith('assets/linked/')).sort(), used);
  assert.ok((await projectSizes(dir)).work >= used.reduce((n, f) => n + f.slice('assets/linked/'.length).length, 0));
  const entries = zipEntries((await exported({ kind: 'project' }, 'My Film', dir)).out);
  assert.deepEqual([...entries.keys()].filter((n) => n.startsWith('My Film/assets/linked/')).sort(), used.map((n) => `My Film/${n}`));
  assert.equal(entries.get('My Film/assets/linked/ext.mp4').toString(), 'ext.mp4');
  const copied = (await exported({ kind: 'project', as: 'folder' }, 'My Film', dir)).out;
  for (const n of used) assert.equal(readFileSync(join(copied, ...n.split('/')), 'utf8'), n.slice('assets/linked/'.length));
  assert.ok(!existsSync(join(copied, 'assets', 'linked', 'unused.mp4')) && !existsSync(join(copied, 'assets', 'linked', 'day2', 'unused.wav')));
});

test('a project export named where it is asked for: the zip and the folder in it take that name', async () => {
  const dir = fullProject();
  const zipped = await exported({ kind: 'project', name: 'Hand-off' }, 'My Film', dir);
  assert.equal(zipped.out, join(exportFolder(dir), 'Hand-off.zip'));
  assert.ok([...zipEntries(zipped.out).keys()].every((n) => n.startsWith('Hand-off/')));
  assert.equal((await exported({ kind: 'project', as: 'folder', name: 'Hand-off' }, 'My Film', dir)).out, join(exportFolder(dir), 'Hand-off'));
});

test("a drafts folder that refuses a new folder is told apart, and the probe leaves nothing behind", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-drafts-'));
  assert.equal(await writableFolder(dir), true);
  assert.deepEqual(readdirSync(dir), [], 'the probe is removed');
  assert.equal(await writableFolder(join(dir, 'missing')), false);
  /* a folder Windows (or its security software) refuses is a folder without write permission here */
  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  chmodSync(dir, 0o555);
  try {
    assert.equal(await writableFolder(dir), false);
  } finally {
    chmodSync(dir, 0o755);
  }
});

