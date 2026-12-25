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

test('a 16× clip exports its trimmed picture and pitch-preserved sound at the shortened duration', ffmpeg, async () => {
  const folder = join(scratch, 'Fast');
  mkdirSync(folder);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:size=160x90:rate=10:duration=8[a];color=c=red:size=160x90:rate=10:duration=32[b];[a][b]concat=n=2:v=1:a=0',
    '-f', 'lavfi', '-i', 'sine=frequency=880:duration=8[a];sine=frequency=440:duration=32[b];[a][b]concat=n=2:v=0:a=1', '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(folder, 'source.mp4')]);
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ src: 'source.mp4', id: 'fast', time: [8, 40], speed: 16 }] },
  ] }));
  const done = await exported({ kind: 'video', fps: 10, hardware: false }, 'Fast', folder);
  assert.equal(frameCount(done.out), 20, '32 source seconds become 2 seconds at 10 fps');
  const [red, green, blue] = firstFrame(done.out).at(80, 45);
  assert.ok(red > 200 && green < 80 && blue < 50, `the source's red picture is present: ${red},${green},${blue}`);
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.05', '-i', done.out, '-t', '1', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
  assert.ok(samples.length >= 47000, 'sound lasts through the clip');
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] <= 0 && samples[i] > 0) crossings++;
  assert.ok(Math.abs(crossings - 440) < 5, `pitch stays 440 Hz: ${crossings}`);
});

test('a project\'s exports go into `exports` inside its folder, and follow it when the folder moves or is renamed', async () => {
  const one = join(scratch, 'Moving one');
  const two = join(scratch, 'Moving two');
  mkdirSync(one, { recursive: true });
  writeFileSync(join(one, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [] }));
  const exports = createExports({ captions: subtitles });
  try {
    const first = await ended(exports, exports.start(project('Moving', one), { kind: 'subtitles', name: 'First' }));
    assert.equal(first.status, 'done', first.error);
    assert.equal(first.out, join(projectExportsFolder(one), 'First.srt'));
    renameSync(one, two);
    const second = await ended(exports, exports.start(project('Moving', two), { kind: 'subtitles', name: 'Second' }));
    assert.equal(second.status, 'done', second.error);
    assert.equal(second.out, join(projectExportsFolder(two), 'Second.srt'));
  } finally {
    rmSync(one, { recursive: true, force: true });
    rmSync(two, { recursive: true, force: true });
  }
});

test('a video exported at a loudness has its sound there, true peaks under -1 dBTP (render --loudness, #323)', ffmpeg, async () => {
  const { loudnessOf } = await import('../../src/loudness.mjs');
  const done = await exported({ kind: 'video', loudness: -23 }, 'Loud');
  const { lufs, peak } = await loudnessOf(/** @type {string} */ (done.out));
  assert.ok(Math.abs(lufs - -23) <= 0.5, `integrated loudness ${lufs}`);
  assert.ok(peak <= -1, `true peak ${peak}`);
});

test('a trim to the file\'s end, written to the millisecond, exports as a video and as a draft', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Trim to the end');
  mkdirSync(dir, { recursive: true });
  /* 65 frames at 30 fps: 2.166667 s, written 2.167 */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-frames:v', '65', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'rain.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'rain', src: 'rain.mp4', time: [0, 2.167] }] }] }));
  const video = await exported({ kind: 'video', fps: 30 }, 'Trim to the end', dir);
  assert.equal(video.status, 'done', video.error);
  const drafts = join(scratch, 'Trim to the end drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: () => drafts });
  const draft = await ended(exports, exports.start(project('Trim to the end', dir), { kind: 'nle', format: 'jianying', fps: 30 }));
  assert.equal(draft.status, 'done', draft.error);
});

test('transparent: one clip alone from its start, with alpha; the whole film without the stage behind it', ffmpeg, async () => {
  const clip = await exported({ kind: 'video', codec: 'prores4444', clip: 'badge', fps: 10, scale: 0.5 });
  assert.equal(clip.out, join(exportFolder(), 'Tiny · badge (alpha).mov'));
  assert.equal(probe(clip.out, 'stream=width,height'), '160,90');
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', clip.out]).toString().trim(), '5');
  assert.deepEqual(clip.alpha, { any: true }, 'around the badge is transparent');
  assert.deepEqual(existsSync(join(root, '.film', 'cache', 'export')) ? readdirSync(join(root, '.film', 'cache', 'export')) : [], [], 'the one-clip edit is gone');
  /* the title paints its own background: the export is right, and says it is not see-through */
  const whole = await exported({ kind: 'video', codec: 'vp9', fps: 5, range: [0, 0.2] });
  assert.deepEqual(whole.alpha, { any: false });
  const exports = createExports();
  const missing = await ended(exports, exports.start(project(), { kind: 'video', codec: 'prores4444', clip: 'nope' }));
  assert.equal(missing.status, 'failed');
  assert.match(missing.error, /no clip "nope"/);
});

test('the sound: the mix and the stems, by where each sound is, each named for what it is', ffmpeg, async () => {
  const can = await exportCapabilities();
  const format = can.mp3 ? 'mp3' : 'wav';
  const done = await exported({ kind: 'audio', format, mix: true, stems: true }, 'Stems');
  assert.deepEqual(done.outputs.map((f) => f.slice(exportFolder().length + 1)), ['Stems - mix', 'Stems - voice', 'Stems - music', 'Stems - sfx'].map((n) => `${n}.${format}`));
  for (const f of done.outputs) assert.ok(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString()) - 1) < 0.1, f);
  const stemsOnly = await exported({ kind: 'audio', mix: false, stems: true }, 'Only');
  assert.equal(stemsOnly.outputs.length, 3);

  /* a video's own sound is the footage's stem, not a voice: what soundRole calls a voice is a voice-over */
  const shot = join(scratch, 'Shot');
  mkdirSync(shot, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x36:rate=25:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(shot, 'take.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(shot, 'narration.wav')]);
  writeFileSync(join(shot, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [
    { clips: [{ src: 'take.mp4', id: 'take' }] }, { clips: [{ src: 'narration.wav', id: 'narration' }] },
  ] }));
  const footage = await exported({ kind: 'audio', format: 'wav', stems: true }, 'Shot', shot);
  assert.deepEqual(footage.outputs.map((f) => f.slice(exportFolder(shot).length + 1)), ['Shot - mix.wav', 'Shot - voice.wav', 'Shot - footage.wav']);
});

test('the project\'s mix chain keeps a speed curve in the full mix and track stems', { ...ffmpeg, timeout: 180_000 }, async () => {
  const folder = join(scratch, 'CurvedMix');
  mkdirSync(join(folder, '.film'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
    '-af', 'atrim=start=0.9:end=1.1,adelay=900|900,apad=whole_dur=4', join(folder, 'voice.wav')]);
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [{ clips: [{
    id: 'voice', src: 'voice.wav', time: [0, 4], speed: 9,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 2 }, { at: 2, speed: 1 }],
  }] }] }));
  writeFileSync(join(folder, '.film', 'mix.json'), JSON.stringify({ tracks: [{ id: 'voice' }] }));

  const mixed = await exported({ kind: 'audio', format: 'wav' }, 'CurvedMix', folder);
  const stem = await exported({ kind: 'audio', format: 'wav', mix: false, stems: 'track' }, 'CurvedMix stem', folder);
  for (const file of [mixed.out, stem.outputs[0]]) {
    const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
    assert.ok(Math.abs(seconds - (2 * Math.log(2) + 2)) < 0.08, `${file}: ${seconds}s`);
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.66', '-t', '0.06', '-i', file,
      '-map', '0:a:0', '-ac', '1', '-ar', '44100', '-f', 's16le', '-']);
    let peak = 0;
    for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
    assert.ok(peak > 1000, `${file}: the mapped source burst is audible, PCM peak ${peak}`);
  }
});

test('batch reuse distinguishes nested clip effects and ranges',()=>{
  const a={kind:'video',label:'a',fxCss:[{id:'c',css:{filter:'blur(2px)'}}],range:[0,1]};
  assert.equal(renderIdentity(a),renderIdentity({...a,label:'b'}));
  assert.notEqual(renderIdentity(a),renderIdentity({...a,fxCss:[{id:'c',css:{filter:'blur(8px)'}}]}));
  assert.notEqual(renderIdentity(a),renderIdentity({...a,range:[1,2]}));
});

test('queue hold is project-local, survives shutdown as interrupted work and requeues in order',ffmpeg,async()=>{
  const journal=join(scratch,'held-journal'),folder=join(scratch,'held-output');
  const p=project('Held'),other={...project('Independent'),id:'independent'};
  const original=createExports({journal});
  const ask=label=>({kind:'audio',format:'wav',label});
  const [one,two,three]=original.startAll(p,{folder,jobs:['one','two','three'].map(ask)});
  original.holdQueue(p,true);
  const four=original.start(p,ask('four'),{folder});
  const own=original.start(other,ask('independent'),{folder});
  assert.equal((await ended(original,one)).status,'done');
  assert.equal((await ended(original,own)).status,'done');
  assert.deepEqual(original.list(p.id).filter(j=>j.paused).map(j=>j.id),[four.id,three.id,two.id]);
  original.cancel(four.id);
  await original.stopAll();
  const recovered=createExports({journal});
  assert.equal(recovered.busy(),false);
  assert.deepEqual(recovered.list(p.id).map(j=>j.id),[three.id,two.id]);
  assert.throws(()=>recovered.retryInterrupted(p,[two.id,two.id]),ExportError);
  assert.throws(()=>recovered.retryInterrupted(p,[two.id,own.id]),ExportError);
  assert.throws(()=>recovered.retryInterrupted(other,[two.id]),ExportError);
  assert.equal(recovered.busy(),false);
  const jobs=recovered.retryInterrupted(p,[three.id,two.id]).filter(j=>j.status!=='cancelled').reverse();
  assert.deepEqual(jobs.map(j=>j.label),['two','three']);
  assert.throws(()=>recovered.retryInterrupted(p,[two.id,three.id]),ExportError);
  recovered.holdQueue(p,true);
  assert.equal((await ended(recovered,jobs[0])).status,'done');
  assert.equal(recovered.list(p.id)[0].paused,true);
  recovered.holdQueue(p,false);
  assert.equal((await ended(recovered,jobs[1])).status,'done');
  assert.deepEqual(readdirSync(journal),[]);
});

test('interrupted exports survive restart, require explicit retry and preserve settings', ffmpeg, async () => {
  const journal=join(scratch,'pending');
  const snapshot=join(scratch,'restart');
  const folder=join(scratch,'retry-output');
  const p=project('Recovery');
  const original=createExports({journal});
  const job=original.start(p,{kind:'audio',format:'wav',label:'mix'},{folder});
  mkdirSync(snapshot);
  const file=job.id+'.json';
  writeFileSync(join(snapshot,file),readFileSync(join(journal,file)));
  await ended(original,job);
  assert.deepEqual(readdirSync(journal),[]);
  const recovered=createExports({journal:snapshot});
  assert.equal(recovered.busy(),false);
  assert.equal(recovered.list(p.id)[0].error,'EXPORT_INTERRUPTED');
  assert.throws(()=>recovered.retry({...p,id:'another'},job.id),ExportError);
  assert.throws(()=>recovered.retry({...p,path:scratch},job.id),ExportError);
  const retry=recovered.retry(p,job.id);
  assert.throws(()=>recovered.retry(p,job.id),ExportError);
  const done=await ended(recovered,retry);
  assert.equal(done.status,'done',done.error);
  assert.equal(done.label,'mix');
  assert.ok(done.outputs[0].startsWith(folder) && done.outputs[0].endsWith('.wav'));
  assert.deepEqual(readdirSync(snapshot),[]);
});

for (const crossfade of [false,true]) test('Final Cut Pro exports Studio row names for empty tracks, overlaps and footage sound' + (crossfade ? ' with automatic crossfade' : ''), ffmpeg, async () => {
  const name = crossfade ? 'Crossfade rows' : 'Source rows';
  const folder = join(scratch, name);
  mkdirSync(folder);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x90:rate=25:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', join(folder, 'picture.mp4')]);
  for (const name of ['voice.wav', 'music.wav']) writeFileSync(join(folder, name), readFileSync(join(root, 'assets/tone.wav')));
  const definitions = [
    { clips: [{ id: 'picture', src: 'picture.mp4', at: 0, time: [0, 1] }] },
    { clips: [] },
    { clips: [{ id: 'voice', src: 'voice.wav', at: 0, time: [0, 1] },
      /* A short hard overlap needs a separate row. A 500 ms automatic crossfade stays on one row. */
      { id: 'overlap', src: 'voice.wav', at: crossfade ? 0.5 : 0.9, time: [0, crossfade ? 0.5 : 0.1] }] },
    { clips: [{ id: 'music', src: 'music.wav', at: 0, time: [0, 1] }] },
  ];
  const doc = { stage: { w: 160, h: 90 }, tracks: definitions };
  writeFileSync(join(folder, 'film.html'), filmHtml(doc));
  const evaluated = definitions.flatMap((track, index) => track.clips.map((clip) => ({
    clipId: clip.id, key: clip.id, src: clip.src, loc: `film.html#${index}.${track.clips.indexOf(clip)}`,
    startMs: clip.at * 1000, durMs: (clip.time[1] - clip.time[0]) * 1000,
    track: { index, kind: index === 0 ? 'video' : 'audio', name: index === 0 ? 'video' : 'audio' },
  })));
  const studio = layoutTracks({ doc, scenes: [], captions: [],
    videos: evaluated.filter((clip) => clip.track.kind === 'video'),
    sounds: evaluated.filter((clip) => clip.track.kind === 'audio').map((clip) => ({ ...clip, kind: 'voice' })),
  });
  assert.deepEqual(studio.map((row) => row.badge), crossfade ? ['V2','V1','A1','A2'] : ['V2','V1','A1','A2','A3']);
  const expected = Object.fromEntries(studio.flatMap((row) => row.blocks.map((clip) => [clip.clipId, `HHAIStudio ${row.badge}`])));
  const done = await exported({ kind: 'nle', format: 'fcpxml', fps: 25, audio: 'clips', subtitles: false }, name, folder);
  const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) =>
    Object.fromEntries([...doc.querySelectorAll('audio')].map((audio) => [audio.getAttribute('name'), audio.getAttribute('role')])));
  assert.equal(error, null);
  assert.deepEqual(found, expected);
});

test('Final Cut Pro export packages FCPXML, rendered pages, audio and timeline subtitles', ffmpeg, async () => {
  for (const audio of ['clips', 'stems']) {
    const done = await exported({ kind: 'nle', format: 'fcpxml', fps: 25, audio, subtitles: false });
    assert.match(done.out, /Tiny\.fcpxml$/);
    for (const file of done.outputs) assert.ok(existsSync(file), file);
    assert.ok(done.outputs.some((f) => f.endsWith('.srt')), 'an old subtitles setting cannot suppress the timeline cues');
    const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) => ({
      version: doc.documentElement.getAttribute('version'),
      primary: [...doc.querySelectorAll('sequence > spine > clip')].map((c) => c.getAttribute('name')),
      clips: [...doc.querySelectorAll('clip, audio')].map((c) => ({ name: c.getAttribute('name'), role: c.getAttribute('role'), lane: Number(c.getAttribute('lane')), enabled: c.getAttribute('enabled'), kind: c.tagName === 'clip' ? 'video' : 'audio' })),
      media: [...doc.querySelectorAll('media-rep')].map((m) => m.getAttribute('src')),
      formats: [...doc.querySelectorAll('format')].map((f) => f.getAttribute('frameDuration')),
      subtitles: [...doc.querySelectorAll('title > text')].map((c) => c.textContent),
      captions: doc.querySelectorAll('caption').length,
    }));
    assert.equal(error, null);
    assert.equal(found.version, '1.10');
    assert.deepEqual(found.subtitles, ['Ann：Hello there', 'And welcome']);
    assert.equal(found.captions, 0, 'subtitles use ordinary title clips instead of the fixed caption area');
    assert.deepEqual(found.primary, ['title'], 'Studio’s main picture track becomes the primary storyline');
    assert.equal(found.clips.filter((c) => c.kind === 'video').length, 2);
    assert.ok(found.clips.some((c) => c.kind === 'audio' && c.lane < 0));
    if (audio === 'clips') {
      assert.equal(found.clips.find((c) => c.name === 'tone')?.role, 'HHAIStudio A1');
      assert.equal(found.clips.find((c) => c.name === 'click')?.role, 'HHAIStudio A2');
      assert.equal(found.clips.find((c) => c.name === 'bed')?.role, 'HHAIStudio A3');
    } else {
      assert.equal(found.clips.find((c) => c.name === 'Voice stem')?.role, 'dialogue.Voice');
      assert.equal(found.clips.find((c) => c.name === 'SFX stem')?.role, 'effects');
      assert.equal(found.clips.find((c) => c.name === 'Music stem')?.role, 'music');
    }
    assert.ok(found.formats.every((f) => f === '1/25s'));
    for (const url of found.media) assert.ok(existsSync(fileURLToPath(url)), url);
  }
});

test('剪映: footage drawn with a look of its own and nothing under it is opaque on the film\'s background; over another, with its alpha', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Ground');
  mkdirSync(dir, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(dir, 'red.mp4')]);
  const corners = 'left: 0; top: 0; width: 320px; height: 180px; border-radius: 60px';
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'red.mp4', id: 'over', style: corners }] },
    { clips: [{ src: 'red.mp4', id: 'under', style: corners }, { src: 'red.mp4', id: 'alone', at: 0.9999999, style: corners }] },
  ] }).replace('</head>', '<style>html, body { background: rgb(32, 64, 160); }</style></head>'));
  const drafts = join(scratch, 'Ground drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Ground', dir), { kind: 'nle', footage: 'render', format: 'jianying', fps: 25, subtitles: false }));
  assert.equal(done.status, 'done', done.error);
  const media = (name) => join(dirname(done.out), 'media', name);
  /* `alone` has nothing under it (`under` ends where it starts, give or take a hair): what the film shows there, its round corners on the film's background, as H.264 */
  assert.equal(probe(media('alone.mov'), 'stream=codec_name,pix_fmt'), 'h264,yuv420p');
  assert.ok(near(firstFrame(media('alone.mov')).at(2, 2), [32, 64, 160]), `corner: ${firstFrame(media('alone.mov')).at(2, 2)}`);
  assert.ok(near(firstFrame(media('alone.mov')).at(160, 90), [255, 0, 0], 40), 'the footage itself');
  /* `under` has `over` on the track above at the same time, yet nothing under it: opaque too; `over` keeps its alpha */
  assert.equal(probe(media('under.mov'), 'stream=codec_name'), 'h264');
  assert.equal(probe(media('over.mov'), 'stream=codec_name,pix_fmt'), 'png,rgba');
});

test('burned-in bilingual subtitles: the original and its translation, each once', ffmpeg, async () => {
  /* how much of the bottom half of a picture (the title's own text is at the top) is near-white: the subtitles' text */
  const lit = (file) => {
    const [w, h] = probe(file, 'stream=width,height').split(',').map(Number);
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    let n = 0;
    for (let i = Math.floor(h / 2) * w; i < w * h; i++) if (Math.min(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) > 200) n++;
    return n;
  };
  const cues = [{ startMs: 0, durMs: 900, text: 'Hello there', alt: { fr: 'Bonjour' } }];
  /* the original alone, the translation alone, then both, each in the same type: the two lines together are as much
     text as the two alone, however a font draws them; the translation twice would be a whole translation more */
  const burned = async (style, name) => {
    const exports = createExports({ captions: async () => ({ cues, style: { ...parseFilmSubtitleStyle(null), ...style } }) });
    const done = await ended(exports, exports.start(project(name), { kind: 'poster', at: 0.25, shortEdge: 360, burnSubtitles: true }));
    assert.equal(done.status, 'done', done.error);
    return lit(done.out);
  };
  const original = await burned({}, 'Original');
  const translation = await burned({ language: 'fr', bilingual: false }, 'Translation');
  const both = await burned({ language: 'fr', bilingual: true }, 'Bilingual');
  assert.ok(original > 0 && translation > 0);
  assert.ok(Math.abs(both - (original + translation)) < translation / 2, `both ${both}, original ${original}, translation ${translation}`);
});

test('a project\'s export takes its work and the parts asked, never its id, cache or another tool\'s files', async () => {
  const dir = fullProject();
  const names = async (parts) => (await projectFiles(dir, parts)).map((f) => f.name).sort();
  const work = ['.film/subtitles.json', 'assets/audio/vo/line.mp3', 'assets/shoot.mov', 'film.html', 'scenes/one.html'];
  assert.deepEqual(await names([]), work);
  assert.deepEqual(await names(['history', 'chat', 'logs']), [...work, '.film/chat/agent/s.jsonl', '.film/chat/sessions.json', '.film/history/HEAD', '.film/logs/t1.jsonl'].sort());
  /* the folder being written to, inside the project, is left out */
  assert.deepEqual((await projectFiles(dir, [], join(dir, 'scenes'))).map((f) => f.name).sort(), work.filter((n) => !n.startsWith('scenes/')));
  const sizes = await projectSizes(dir);
  assert.equal(sizes.chat, '{}'.length + '.film/chat/agent/s.jsonl'.length);
  assert.equal(sizes.logs, '.film/logs/t1.jsonl'.length);
  assert.ok(sizes.work > 0 && sizes.history > 0);
  rmSync(join(dir, '.film', 'logs'), { recursive: true });
  assert.equal((await projectSizes(dir)).logs, null);
});

