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

test('a video export is render: an MP4 named after the project, with progress, never over an earlier one', ffmpeg, async () => {
  const seen = [];
  const exports = createExports({ onChange: (job) => seen.push(job) });
  const job = exports.start(project(), { kind: 'video', fps: 24 });
  const done = await ended(exports, job);
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.out, join(exportFolder(), 'Tiny.mp4'));
  assert.deepEqual(done.outputs, [done.out]);
  assert.ok(done.bytes > 0 && done.finishedAt >= done.startedAt);
  /* Use the same platform-aware hardware selection as video exports. */
  const available = new Set(
    execFileSync('ffmpeg', ['-hide_banner', '-encoders'])
      .toString()
      .match(/^ V\S{5} (\S+)/gm)
      ?.map((line) => line.trim().split(/\s+/)[1]) ?? []
  );
  const hardware = await hardwareEncoder('h264', available);
  assert.equal(done.encoder, hardware ?? 'libx264');
  const soft = await ended(exports, exports.start(project('Soft'), { kind: 'video', fps: 24, range: [0, 0.25], hardware: false }));
  assert.equal(soft.status, 'done', soft.error);
  assert.equal(soft.encoder, 'libx264');
  const frames = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', done.out]).toString().trim();
  assert.equal(parseInt(frames, 10), 24);
  assert.ok(seen.some((j) => j.progress > 0 && j.progress < 1), 'progress between start and end');
  assert.ok(seen.some((j) => j.phase === 'rendering' && j.framesTotal === 24 && j.framesDone > 0), 'frames as they are drawn');

  const again = exports.start(project(), { kind: 'audio', format: 'm4a', range: [0, 0.5] });
  const sound = await ended(exports, again);
  assert.equal(sound.status, 'done', sound.error);
  assert.ok(existsSync(join(exportFolder(), 'Tiny 0-0.5s - mix.m4a')), 'the mix, named so');
});

test('a name of nothing but spaces: the project names the file, as before', ffmpeg, async () => {
  const done = await exported({ kind: 'video', fps: 24, name: '   ' }, 'Blank');
  assert.equal(done.out, join(exportFolder(), 'Blank.mp4'));
});

test('what an export Studio could not finish left behind goes before the next one; what a running Studio is making stays', ffmpeg, async () => {
  /* a process that has ended, one still running, and this one */
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => gone.on('exit', r));
  const live = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
  try {
    const out = exportFolder();
    const cache = (sub) => join(root, '.film', 'cache', sub);
    const left = (pid) => [join(out, `.Old.partial-${pid}-0123456789ab.mp4`), join(out, `.Old draft.partial-${pid}-0123456789ab`, 'media', 'p.mov'),
      join(cache('export'), `nle-${pid}-0123abcd`, 'film.html'), join(cache('render'), `.parts-${pid}`, 'part-0.mov'),
      join(cache('seek'), `0123abcd.mp4.part-${pid}-0123abcd.mp4`)];
    for (const pid of [gone.pid, live.pid, process.pid]) for (const f of left(pid)) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, 'x'); }
    const theirs = [join(out, '.Notes.partial'), join(out, 'Old.partial-1-0123456789ab.mp4'), join(cache('export'), 'nle-mine')];
    for (const f of theirs) writeFileSync(f, 'x');
    const exports = createExports({ captions: subtitles });
    assert.equal((await ended(exports, exports.start(project(), { kind: 'subtitles' }))).status, 'done');
    for (const f of left(gone.pid)) assert.ok(!existsSync(dirname(f).endsWith('media') ? dirname(dirname(f)) : f), `swept: ${f}`);
    for (const f of [...left(live.pid), ...left(process.pid), ...theirs]) assert.ok(existsSync(f), `kept: ${f}`);
    for (const f of [...left(live.pid), ...left(process.pid), ...theirs]) rmSync(dirname(f).endsWith('media') ? dirname(dirname(f)) : /(nle|\.parts)-\d+/.test(dirname(f)) ? dirname(f) : f, { recursive: true, force: true });
  } finally {
    live.kill();
  }
});

test('footage no browser reads, placed whole (no trim): its length is ffprobe\'s, in a video and in a draft', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Whole ProRes');
  mkdirSync(dir, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=1.2', '-c:v', 'prores_ks', '-profile:v', '3', join(dir, 'pro.mov')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'pro', src: 'pro.mov' }] }] }));
  const video = await exported({ kind: 'video', fps: 25 }, 'Whole ProRes', dir);
  const length = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video.out]).toString());
  assert.ok(Math.abs(length - 1.2) < 0.05, `${length} s`);
  const drafts = join(scratch, 'Whole ProRes drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: () => drafts });
  const draft = await ended(exports, exports.start(project('Whole ProRes', dir), { kind: 'nle', format: 'jianying', fps: 25 }));
  assert.equal(draft.status, 'done', draft.error);
  assert.equal(JSON.parse(readFileSync(draft.out, 'utf8')).duration, 1_200_000);
});

test('time-remapped audio maps source bursts in both the ordinary mix and mix-chain stems', { ...ffmpeg, timeout: 180_000 }, async () => {
  const folder = join(scratch, 'RemappedMix');
  mkdirSync(join(folder, '.film'), { recursive: true });
  // Source 2.0s maps to output 2.5s on the remap's final chord; silence elsewhere exposes a wrong clock.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.2',
    '-af', 'adelay=2000|2000,apad=whole_dur=4', join(folder, 'voice.wav')]);
  const timeRemap = { clipId: 'voice', enable: true, interpMode: 'nearest', reverse: false, audioFollow: true,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      { id: 'middle', outTime: 1, srcTime: 1, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      { id: 'end', outTime: 4, srcTime: 3, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    ] };
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [{ clips: [
    { id: 'voice', src: 'voice.wav', time: [0, 4], speed: 9, timeRemap },
  ] }] }));
  const frequencyAt = (file) => {
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '2.5', '-t', '0.2', '-i', file,
      '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
    let crossings = 0;
    for (let i = 2; i < pcm.length; i += 2) if (pcm.readInt16LE(i - 2) <= 0 && pcm.readInt16LE(i) > 0) crossings += 1;
    return crossings / 0.2;
  };
  const ordinary = await exported({ kind: 'audio', format: 'wav' }, 'RemappedMix', folder);
  assert.ok(Math.abs(frequencyAt(ordinary.out) - 880) < 25, `ordinary mix: ${frequencyAt(ordinary.out)} Hz`);
  writeFileSync(join(folder, '.film', 'mix.json'), JSON.stringify({ tracks: [{ id: 'voice' }] }));
  const stem = await exported({ kind: 'audio', format: 'wav', mix: false, stems: 'track' }, 'RemappedMix stem', folder);
  assert.equal(stem.outputs.length, 1);
  assert.ok(Math.abs(frequencyAt(stem.outputs[0]) - 880) < 25, `mix-chain stem: ${frequencyAt(stem.outputs[0])} Hz`);
});

test('the project\'s mix chain keeps each clip\'s speed and fades', ffmpeg, async () => {
  const folder = join(scratch, 'Ramps');
  mkdirSync(join(folder, 'assets'), { recursive: true });
  mkdirSync(join(folder, '.film'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(folder, 'assets', 'tone.wav')]);
  /* 1 秒的音在 2× 下是 0.5 秒的片段，首尾各 0.2 秒淡入淡出；`.film/mix.json` 里一条轨道就让链生效 */
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ src: 'assets/tone.wav', id: 'tone', time: [0, 1], speed: 2, overrides: [{ fade: [0.2, 0.2] }] }] },
  ] }));
  writeFileSync(join(folder, '.film', 'mix.json'), JSON.stringify({ tracks: [{ id: 'assets/tone' }] }));

  const done = await exported({ kind: 'audio', format: 'wav' }, 'Ramps', folder);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', done.out]).toString());
  assert.ok(Math.abs(seconds - 0.5) < 0.08, `1 s at 2× is a 0.5 s clip: ${seconds}`);

  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', done.out, '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
  const rms = (from, to) => {
    const a = Math.max(0, Math.floor(from * 48000));
    const b = Math.min(samples.length, Math.floor(to * 48000));
    let sum = 0;
    for (let i = a; i < b; i++) { const v = samples[i] / 32768; sum += v * v; }
    return b > a ? Math.sqrt(sum / (b - a)) : 0;
  };
  const full = rms(0.21, 0.29);
  assert.ok(full > 0.02, `the middle is heard: ${full}`);
  assert.ok(rms(0, 0.04) < full * 0.35, `the fade in is heard: ${rms(0, 0.04)} vs ${full}`);
  assert.ok(rms(0.46, 0.5) < full * 0.35, `the fade out is heard: ${rms(0.46, 0.5)} vs ${full}`);

  /* 分轨走同一份输入：轨道 stem 也是变速后的 0.5 秒 */
  const stem = await exported({ kind: 'audio', format: 'wav', mix: false, stems: 'track' }, 'Ramps stem', folder);
  assert.equal(stem.outputs.length, 1);
  const stemSeconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', stem.outputs[0]]).toString());
  assert.ok(Math.abs(stemSeconds - 0.5) < 0.1, `the track's stem is the sped-up clip: ${stemSeconds}`);
});

test('manual pause stops the worker, keeps the request and resumes before later tasks',ffmpeg,async()=>{
  const p=project('Pause'),journal=join(scratch,'pause-journal');
  const folder=join(scratch,'pause-output');
  let requested=false;
  const q=createExports({journal,onChange:job=>{
    if (!requested && job.phase==='rendering' && job.canPause) {
      requested=true;
      queueMicrotask(()=>q.pauseRender(p,job.id));
    }
  }});
  const [video,audio]=q.startAll(p,{folder,jobs:[{kind:'video',fps:24,hardware:false},{kind:'audio',format:'wav'}]});
  try {
    assert.throws(()=>q.pauseRender(p,audio.id),ExportError);
    const paused=await until(q,video.id,j=>j.paused || j.finishedAt);
    assert.ok(paused.paused && !paused.pausing && !paused.finishedAt,JSON.stringify(paused));
    assert.deepEqual(paused.outputs,[]);
    assert.equal(q.list(p.id).find(j=>j.id===audio.id).paused,true);
    assert.equal(readdirSync(journal).length,2);
    assert.throws(()=>q.pauseRender(p,video.id),ExportError);
    q.holdQueue(p,false);
    const v=await ended(q,video),a=await ended(q,audio);
    assert.equal(v.status,'done',v.error);
    assert.equal(a.status,'done',a.error);
    assert.ok(a.startedAt>=v.finishedAt);
    assert.deepEqual(readdirSync(journal),[]);
  } finally { await q.stopAll(); }
});

test('several exports at once, into a folder of the person\'s; one wrong ask queues none', ffmpeg, async () => {
  const exports = createExports();
  const folder = join(scratch, 'Mine', 'Deliveries');
  const jobs = exports.startAll(project('Batch'), { folder, jobs: [{ kind: 'audio', format: 'wav', label: 'Full mix' }, { kind: 'poster', at: 0.1 }] });
  assert.deepEqual(jobs.map((j) => [j.label, j.status]), [['Full mix', 'waiting'], ['', 'waiting']]);
  const [mix, poster] = await Promise.all(jobs.map((job) => ended(exports, job)));
  assert.deepEqual([mix.status, poster.status], ['done', 'done']);
  assert.ok(mix.finishedAt <= poster.startedAt, 'one at a time, in the order asked');
  assert.ok(existsSync(join(folder, 'Batch - mix.wav')) && existsSync(join(folder, 'Batch poster.png')));
  const before = exports.list('p').length;
  assert.throws(() => exports.startAll(project(), { jobs: [{ kind: 'audio' }, { kind: 'nle', media: 'move' }] }), ExportError);
  assert.throws(() => exports.startAll(project(), { jobs: [{ kind: 'audio' }], folder: 'relative/path' }), ExportError);
  assert.equal(exports.list('p').length, before);
});

test('fades in the editor\'s timeline: a picture that fades is rendered; a sound that fades is its own part with level keyframes', () => {
  const rate = nleRate(25);
  assert.deepEqual(fadeKeyframes([0.5, 1], 100, 0.8, rate), [{ when: 0, value: 0 }, { when: 13, value: 0.8 }, { when: 75, value: 0.8 }, { when: 100, value: 0 }]);
  assert.deepEqual(fadeKeyframes([0, 1], 50, 1, rate), [{ when: 0, value: 1 }, { when: 25, value: 1 }, { when: 50, value: 0 }]);
  const facts = { w: 320, h: 180, duration: 10, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
  const timeline = planNleTimeline({
    stage: { w: 320, h: 180 }, duration: 4,
    pictures: [{ id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 4, from: 2, speed: 1, track: 0, hidden: false, faded: true, facts }],
    sounds: [{ id: 'shot', src: 'a.mp4', path: '/p/a.mp4', at: 0, from: 2, to: 6, speed: 1, volume: 1, enabled: true, role: 'footage', picture: 'shot', facts, fade: [0.5, 0] }],
  }, { title: 'T', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media' });
  assert.equal(timeline.files.find((f) => f.id === timeline.video[0].clips[0].fileId)?.job.kind, 'render', 'the picture rendered, its fade in its alpha');
  const sound = timeline.audio[0].clips[0];
  assert.deepEqual(timeline.files.find((f) => f.id === sound.fileId)?.job, { kind: 'transcode', from: '/p/a.mp4', to: 'wav', segment: { from: 2, to: 6, speed: 1, seconds: 4 } });
  assert.equal(sound.in, 0);
  assert.deepEqual(sound.levels, [{ when: 0, value: 0 }, { when: 13, value: 1 }]);
  assert.match(xmemlDocument(timeline), /<parameterid>level<\/parameterid>[\s\S]*<keyframe>\s*<when>0<\/when>\s*<value>0<\/value>\s*<\/keyframe>\s*<keyframe>\s*<when>13<\/when>/);
});

test('an editor export carries a same-track overlap\'s crossfade, and writes nothing back to the film', { ...ffmpeg, timeout: 120_000 }, async () => {
  const folder = join(scratch, 'Crossfade');
  mkdirSync(folder);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=4', join(folder, 'a.wav')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', join(folder, 'b.wav')]);
  /* b overlaps a's last second on the same track: the player crossfades them, a fade the export has to show too */
  const before = filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ src: 'a.wav', id: 'a' }, { src: 'b.wav', id: 'b', at: 3 }] },
  ] });
  writeFileSync(join(folder, 'film.html'), before);
  const done = await exported({ kind: 'nle', format: 'xml', fps: 25, audio: 'clips', subtitles: false }, 'Crossfade', folder);
  const xml = readFileSync(done.out, 'utf8');
  const clip = (name) => {
    const at = xml.indexOf(`<name>${name}</name>`);
    assert.ok(at >= 0, `${name} in the export`);
    return xml.slice(at, xml.indexOf('</clipitem>', at));
  };
  assert.match(clip('a'), /<keyframe>\s*<when>100<\/when>\s*<value>0<\/value>/, 'a fades out over its last second');
  assert.match(clip('b'), /<keyframe>\s*<when>0<\/when>\s*<value>0<\/value>/, 'b fades in from its start');
  assert.equal(readFileSync(join(folder, 'film.html'), 'utf8'), before, 'the crossfade is not written into the film');
});

test('Final Cut Pro footage audio follows its own picture, including reused sources and processed audio', async () => {
  const facts = { w: 320, h: 180, duration: 20, fps: 25, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
  const picture = (id, track, at, end, from) => ({ id, track, at, end, from, kind: 'video',
    src: 'source.mov', path: join(scratch, 'source.mov'), speed: 1, hidden: false, facts });
  const pictures = [picture('main', 1, 0, 3, 0), picture('next', 1, 3, 8, 3),
    picture('overlay', 0, 1, 4, 2), picture('reused overlay', 0, 5, 7, 10)];
  const sounds = pictures.map((p) => ({ ...p, picture: p.id, role: 'footage', to: p.from + p.end - p.at,
    enabled: p.id !== 'main', volume: 0.5, ...(p.id === 'reused overlay' ? { fade: [0.2, 0.3] } : {}) }));
  sounds.push({ ...sounds[2], id: 'independent', picture: undefined, track: 2, enabled: true });
  const plans = [25, 29.97].map((fps) => planNleTimeline({
    stage: { w: 320, h: 180 }, duration: 8, pictures, sounds,
  }, { title: 'Linked footage', fps, audio: 'clips', media: 'copy', mediaDir: scratch, audioTracks: 'source' }));
  const parsed = await parseXml(plans.map((plan) => fcpxmlDocument(plan)), (doc) => {
    const seconds = (value) => {
      const [n, d = '1'] = (value ?? '0s').replace(/s$/, '').split('/');
      return Number(n) / Number(d);
    };
    const at = (el) => el.parentElement.tagName === 'spine' ? seconds(el.getAttribute('offset'))
      : at(el.parentElement) + seconds(el.getAttribute('offset')) - seconds(el.parentElement.getAttribute('start'));
    const clips = [...doc.querySelectorAll('audio, asset-clip[srcEnable="audio"]')].map((el) => ({
      name: el.getAttribute('name'), parent: el.parentElement.getAttribute('name'), parentTag: el.parentElement.tagName,
      owner: el.parentElement.parentElement.getAttribute('name'), at: at(el),
      from: seconds(el.getAttribute('start')), enabled: el.getAttribute('enabled'),
      volume: Boolean(el.querySelector('adjust-volume')), keyframes: el.querySelectorAll('keyframe').length,
    }));
    const overlay = doc.querySelector('clip[name="overlay"]');
    overlay.setAttribute('offset', `${seconds(overlay.getAttribute('offset')) + 1}s`);
    return { clips, moved: overlay.querySelector('audio') ? at(overlay.querySelector('audio')) : null, ambiguous: doc.querySelectorAll('asset-clip').length };
  });
  for (const [i, { error, found }] of parsed.entries()) {
    assert.equal(error, null);
    const plan = plans[i];
    assert.equal(found.clips.length, sounds.length, 'each sound appears exactly once as audio');
    const fps = plan.rate.fps;
    for (const original of sounds) {
      const clip = plan.audio.flatMap((track) => track.clips).find((clip) => clip.name === original.id);
      const actual = found.clips.find((clip) => clip.name === original.id);
      assert.ok(actual, original.id);
      assert.equal(actual.parent, original.picture ?? 'main', original.id);
      assert.equal(actual.parentTag, original.picture ? 'video' : 'clip', original.id);
      if (original.picture) assert.equal(actual.owner, original.picture, original.id);
      assert.equal(Math.round(actual.at * fps), clip.start, original.id);
      assert.equal(Math.round(actual.from * fps), clip.in, original.id);
      assert.equal(actual.enabled, original.enabled ? '1' : '0', original.id);
      assert.ok(actual.volume, original.id);
    }
    assert.equal(found.ambiguous, 0, 'audio nodes cannot enable video from an A/V asset');
    assert.ok(found.clips.find((clip) => clip.name === 'reused overlay').keyframes > 0);
    assert.ok(Math.abs(found.moved - 2) < 1 / fps, 'moving an overlay moves its sound by the same amount');
  }
});

test('Final Cut Pro keeps original audio paired when its picture is rendered', async () => {
  const facts = { w: 320, h: 180, duration: 8, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
  const documents = [1, 2].map((speed) => {
    const picture = { id: 'rendered', kind: 'video', src: 'source.mov', path: join(scratch, 'source.mov'),
      at: 1, end: 3, from: 2, speed, track: 0, hidden: false, styled: true, facts };
    const plan = planNleTimeline({ stage: { w: 320, h: 180 }, duration: 4, pictures: [picture],
      sounds: [{ ...picture, picture: picture.id, to: 2 + 2 * speed, volume: 0.5, enabled: true, role: 'footage' }],
    }, { title: 'Rendered footage', fps: 25, audio: 'clips', media: 'copy', mediaDir: scratch, audioTracks: 'source' });
    return fcpxmlDocument(plan);
  });
  for (const { error, found } of await parseXml(documents, (doc) => {
    const picture = doc.querySelector('clip[name="rendered"]');
    const audio = picture.querySelector('video > audio');
    return { linked: Boolean(audio), offset: audio?.getAttribute('offset'), count: doc.querySelectorAll('audio').length };
  })) {
    assert.equal(error, null);
    assert.ok(found.linked, 'rendering the picture must not detach its original sound');
    assert.equal(found.offset, '0/25s');
    assert.equal(found.count, 1);
  }
});

test('Final Cut Pro reports unreadable subtitles before writing an incomplete export', async () => {
  const exports = createExports({ captions: async () => { throw new Error('subtitle storage is unreadable'); } });
  const name = 'Unreadable captions';
  const done = await ended(exports, exports.start(project(name), { kind: 'nle', format: 'fcpxml', subtitles: true }));
  assert.equal(done.status, 'failed');
  assert.match(done.error, /subtitle storage is unreadable/);
  assert.deepEqual(done.outputs, []);
  const out = projectExportsFolder(root);
  assert.ok(!existsSync(out) || !readdirSync(out).some((entry) => entry.includes(name)), 'no incomplete folder is published');
});

test('剪映: a draft cancelled partway stops drawing at once, its browsers closed, nothing left', { ...ffmpeg, timeout: 240_000, skip: ffmpeg.skip || processes.skip }, async () => {
  const { dir, drafts, exports } = threePages('Cancelled draft');
  const job = exports.start(project('Cancelled draft', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
  await until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status) || (j.framesDone ?? 0) > 20);
  const [worker] = children(process.pid, 'render-worker');
  assert.ok(worker);
  const asked = Date.now();
  exports.cancel(job.id);
  const done = await ended(exports, job);
  assert.equal(done.status, 'cancelled');
  assert.ok(Date.now() - asked < 8000, `stopped in ${Date.now() - asked} ms`);
  assert.deepEqual(readdirSync(drafts), [], 'no draft, and no part of one');
  for (let i = 0; i < 100 && children(process.pid, 'render-worker').length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(children(process.pid, 'render-worker'), [], 'its process and browsers gone');
});

test('burned-in subtitles: drawn over the frame, bars included; a subtitle file beside the video', ffmpeg, async () => {
  /* the pixels of the bottom tenth of a picture that are near white (the title's own text is at the top) */
  const bright = (file) => {
    const [w, h] = probe(file, 'stream=width,height').split(',').map(Number);
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    let n = 0;
    for (let y = Math.floor(h * 0.85); y < h; y++) for (let x = 0; x < w; x++) if (Math.min(...rgb.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)) > 200) n++;
    return n;
  };
  const plain = await exported({ kind: 'poster', at: 0.25, shortEdge: 360 }, 'Burn');
  assert.equal(bright(plain.out), 0);
  const burned = await exported({ kind: 'poster', at: 0.25, shortEdge: 360, burnSubtitles: true }, 'Burn');
  assert.ok(bright(burned.out) > 20, 'the line is drawn');
  assert.equal(probe(burned.out, 'stream=width,height'), '640,360');
  /* a vertical frame: the line sits in the frame, below the film, where the bars are */
  const tall = await exported({ kind: 'poster', at: 0.25, frame: '9:16', shortEdge: 360, burnSubtitles: true }, 'Burn');
  assert.equal(probe(tall.out, 'stream=width,height'), '360,640');
  const video = await exported({ kind: 'video', fps: 5, range: [0, 1], shortEdge: 360, burnSubtitles: true, sidecar: 'vtt' }, 'Burn');
  assert.ok(bright(video.out) > 20, 'burned into the video');
  assert.deepEqual(video.outputs.map((f) => f.slice(exportFolder().length + 1)), ['Burn 360p 0-1s.mp4', 'Burn 360p 0-1s.vtt']);
  assert.match(readFileSync(video.outputs[1], 'utf8'), /^WEBVTT\n\n00:00:00\.000 --> 00:00:00\.800\n<v Ann>Hello there\n\n00:00:00\.800 --> 00:00:01\.000\nAnd welcome\n$/);
  assert.equal(frameCount(video.out), 5);
  assert.deepEqual(readdirSync(join(root, '.film', 'cache', 'export')), [], 'the page drawing them is gone');
});

test('a project exports as a zip holding its folder, or as the folder, each opened like any project', async () => {
  const dir = fullProject();
  const zipped = await exported({ kind: 'project', parts: ['history'] }, 'My Film', dir);
  assert.equal(zipped.out, join(exportFolder(dir), 'My Film.zip'));
  const entries = zipEntries(zipped.out);
  assert.deepEqual([...entries.keys()].sort(), ['My Film/.film/history/HEAD', 'My Film/.film/subtitles.json', 'My Film/assets/audio/vo/line.mp3', 'My Film/assets/shoot.mov', 'My Film/film.html', 'My Film/scenes/one.html']);
  assert.equal(entries.get('My Film/assets/shoot.mov').toString(), 'footage');
  const copied = await exported({ kind: 'project', as: 'folder', parts: ['chat', 'logs'] }, 'My Film', dir);
  assert.equal(copied.out, join(exportFolder(dir), 'My Film'));
  assert.ok(existsSync(join(copied.out, 'film.html')) && existsSync(join(copied.out, '.film', 'chat', 'sessions.json')) && existsSync(join(copied.out, '.film', 'logs', 't1.jsonl')));
  assert.ok(!existsSync(join(copied.out, '.film', 'id')) && !existsSync(join(copied.out, '.film', 'history')) && !existsSync(join(copied.out, '.film', 'cache')));
  assert.equal(readFileSync(join(copied.out, 'assets', 'shoot.mov'), 'utf8'), 'footage');
  /* never over an earlier one */
  assert.equal((await exported({ kind: 'project', as: 'folder' }, 'My Film', dir)).out, join(exportFolder(dir), 'My Film 2'));
  assert.throws(() => createExports().start(project('My Film', dir), { kind: 'project', parts: ['cache'] }), ExportError);
  assert.throws(() => createExports().start(project('My Film', dir), { kind: 'project', range: [0, 1] }), ExportError);
});

test('the API: where exports go and what can be made here; several at once; open and reveal only what is there', async () => {
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  const { startStudio } = await import('./server.mjs');
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  try {
    const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}/api${path}`, {
      method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
    const { project } = await (await api('/projects', { method: 'POST', body: { path: join(scratch, 'Api') } })).json();
    const listed = await (await api(`/projects/${project.id}/exports`)).json();
    assert.deepEqual(listed.exports, []);
    assert.equal(listed.folder, exportFolder(project.path));
    assert.deepEqual(Object.keys(listed.can).sort(), ['h264', 'hevc', 'hevcAlpha', 'mp3', 'prores', 'proresChip', 'vp9']);
    assert.deepEqual(Object.keys(listed.drafts).sort(), ['capcut', 'jianying'], 'whether 剪映 and CapCut are here, for an editing project');
    assert.equal(listed.subtitles, 0, 'no subtitle cues in a new project');
    const bad = await api(`/projects/${project.id}/exports`, { method: 'POST', body: { jobs: [{ kind: 'audio' }, { kind: 'slides', format: 'key' }] } });
    assert.equal(bad.status, 400);
    const queued = await (await api(`/projects/${project.id}/exports`, { method: 'POST', body: { jobs: [{ kind: 'audio', label: 'Sound' }] } })).json();
    assert.equal(queued.exports.length, 1);
    assert.equal(queued.exports[0].label, 'Sound');
    const one = await (await api(`/projects/${project.id}/exports`, { method: 'POST', body: { kind: 'audio' } })).json();
    assert.equal(one.export.kind, 'audio');
    for (const action of ['open', 'reveal']) assert.equal((await api(`/projects/${project.id}/exports/${one.export.id}/${action}`, { method: 'POST', body: {} })).status, 404);
  } finally {
    await studio.close();
  }
});

test('an editing-software export of a film whose clip leads out of the project (`../`) fails before anything is copied', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-outside-'));
  const film = join(folder, 'Film');
  mkdirSync(film);
  writeFileSync(join(folder, 'private.wav'), 'not the film\'s');
  writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ src: '../private.wav', id: 'theirs' }] }] }));
  const exports = createExports({ captions: subtitles });
  const done = await ended(exports, exports.start(project('Outside', film), { kind: 'nle', fps: 25 }));
  assert.equal(done.status, 'failed');
  assert.match(done.error, /\.\.\/private\.wav is not a file inside the project/);
  const made = readdirSync(exportFolder(film)).filter((n) => n.startsWith('Outside'));
  assert.deepEqual(made.flatMap((n) => readdirSync(join(exportFolder(film), n), { recursive: true })).filter((f) => /private/.test(String(f))), []);
});

test('platforms that take the same picture are drawn once, the others get its file under their own name', ffmpeg, async () => {
  const seen = [];
  const exports = createExports({ captions: subtitles, onChange: (job) => seen.push(job) });
  const same = { kind: 'video', frame: '9:16', shortEdge: 180, fps: 10, range: [0, 0.4] };
  const queued = exports.startAll(project('Feeds'), { jobs: [{ ...same, preset: '抖音' }, { ...same, preset: '快手' }, { ...same, preset: '视频号' }, { ...same, fps: 5, preset: 'Other' }] });
  const done = [];
  for (const job of queued) done.push(await ended(exports, job));
  assert.deepEqual(done.map((j) => j.status), ['done', 'done', 'done', 'done'], done.map((j) => j.error).join(' '));
  assert.deepEqual(done.map((j) => basename(j.out)), ['Feeds · 抖音 0-0.4s.mp4', 'Feeds · 快手 0-0.4s.mp4', 'Feeds · 视频号 0-0.4s.mp4', 'Feeds · Other 0-0.4s.mp4']);
  const drawn = new Set(seen.filter((j) => j.phase === 'rendering').map((j) => j.id));
  assert.deepEqual(done.map((j) => drawn.has(j.id)), [true, false, false, true], 'only the first of the same, and the one at another rate');
  assert.ok(readFileSync(done[1].out).equals(readFileSync(done[0].out)) && readFileSync(done[2].out).equals(readFileSync(done[0].out)), 'the same file');
});

