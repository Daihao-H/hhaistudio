import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { planNleTimeline, xmemlDocument } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { jianyingDraft } from './jianying.mjs';
import { createExports } from './exports.mjs';
import { filmHtml } from '../../src/film-doc.mjs';

const facts = { w: 160, h: 90, duration: 12, fps: 30, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
const picture = { id: 'shot', kind: 'video', src: 'camera.webm', path: '/p/camera.webm', at: 1, end: 4, from: 2, speed: 2, track: 0,
  hidden: false, facts };
const sound = { id: 'sound', src: picture.src, path: picture.path, at: 1, from: 2, to: 8, speed: 2, volume: 0.4, enabled: true,
  role: 'footage', picture: 'shot', facts, track: 0 };
const sourcePlan = (options = {}, p = picture) => planNleTimeline({ stage: { w: 160, h: 90 }, duration: 4, pictures: [p], sounds: [sound] },
  { title: 'Source', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'source', ...options });

test('original mode keeps plain retimed video as one complete source, without rendering or transcoding', () => {
  for (const media of ['link', 'copy']) {
    const plan = sourcePlan({ media });
    assert.equal(plan.files.length, 1);
    assert.equal(plan.files[0].job.kind, media);
    assert.equal(plan.files[0].durationFrames, 360);
    assert.deepEqual(plan.video[0].clips[0], {
      id: plan.video[0].clips[0].id, name: 'shot', fileId: plan.files[0].id,
      start: 30, end: 120, in: 60, out: 240, speed: 2, enabled: true, linkGroup: `link-${plan.video[0].clips[0].id}`,
    });
    assert.equal(plan.audio[0].clips[0].fileId, plan.files[0].id);
    if (media === 'link') assert.equal(plan.files[0].path, picture.path);
    const xml = xmemlDocument(plan);
    assert.match(xml, /<parameterid>speed<\/parameterid>\s*<name>speed<\/name>\s*<value>200<\/value>/);
    assert.match(xml, /<duration>360<\/duration>/);
    const { info } = jianyingDraft(plan, { name: 'Source', folder: '/out', root: '/' });
    assert.deepEqual(info.tracks[0].segments[0].source_timerange, { start: 2_000_000, duration: 6_000_000 });
    assert.equal(info.tracks[0].segments[0].speed, 2);
  }
});

const remap = (keyframes, audioFollow = true) => ({ clipId: 'sound', enable: true, interpMode: 'nearest', reverse: keyframes.some((point, i) => i > 0 && point.srcTime < keyframes[i - 1].srcTime), audioFollow,
  keyframes: keyframes.map(({ outTime, srcTime }, i) => ({ id: String(i), outTime, srcTime,
    inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' })) });

test('enabled picture time remap always bakes the output curve instead of degrading to linear speed', () => {
  const curved = { ...picture, end: 5, speed: 9,
    timeRemap: remap([{ outTime: 0, srcTime: 0 }, { outTime: 2, srcTime: 1 }, { outTime: 4, srcTime: 1 }], false) };
  for (const footage of ['source', 'render', 'auto']) {
    const plan = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 5, pictures: [curved], sounds: [] },
      { title: 'Remap', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage });
    const shot = plan.video[0].clips[0];
    const rendered = plan.files.find((file) => file.id === shot.fileId);
    assert.deepEqual(rendered.job, { kind: 'render', clip: 'shot', frames: 120 });
    assert.deepEqual([shot.start, shot.end, shot.in, shot.out, shot.speed], [30, 150, 0, 120, undefined]);
    if (footage === 'source') assert.ok(plan.files.some((file) => file.path === picture.path));
  }
  const disabled = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 5, pictures: [{ ...curved, timeRemap: { ...curved.timeRemap, enable: false } }], sounds: [] },
    { title: 'Remap', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'source' });
  assert.equal(disabled.files[0].job.kind, 'link');
});

test('time-remap NLE audio bakes adjacent output-time sections, even in source/editable mode', () => {
  const curved = { ...sound, picture: undefined, speed: 9, from: 2, to: 6,
    timeRemap: remap([{ outTime: 0, srcTime: 0 }, { outTime: 1, srcTime: 1 }, { outTime: 2, srcTime: 1 }, { outTime: 4, srcTime: 3 }]) };
  for (const footage of ['source', 'render']) {
    const timeline = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 5, pictures: [], sounds: [curved] },
      { title: 'Remap', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage });
    assert.deepEqual(timeline.audio[0].clips.map(({ start, end, speed }) => [start, end, speed]), [
      [30, 60, undefined], [60, 90, undefined], [90, 150, undefined],
    ]);
    assert.deepEqual(timeline.files.map((file) => file.job.segment), [
      { from: 2, to: 3, speed: 1, seconds: 1 },
      { from: 3, to: 3, speed: 0, seconds: 1 },
      { from: 3, to: 5, speed: 1, seconds: 2 },
    ]);
    assert.ok(timeline.files.every((file) => Number.isFinite(file.job.segment.speed)));
  }
});

test('subframe remap audio sections retain contiguous nonempty sequence-frame spans', () => {
  const curved = { ...sound, picture: undefined, speed: 9, from: 0, to: 1,
    timeRemap: remap([
      { outTime: 0, srcTime: 0 }, { outTime: 0.01, srcTime: 0.2 },
      { outTime: 0.03, srcTime: 0.4 }, { outTime: 0.05, srcTime: 1 },
    ]) };
  const plan = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 0.05, pictures: [], sounds: [curved] },
    { title: 'Subframe', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'render' });
  const clips = plan.audio[0].clips;
  assert.equal(clips.length, 3);
  assert.equal(clips[0].start, 30);
  for (let index = 0; index < clips.length; index++) {
    assert.ok(clips[index].end > clips[index].start, `section ${index} has a frame`);
    if (index) assert.equal(clips[index].start, clips[index - 1].end);
  }
  assert.equal(plan.files.length, 3);
  assert.ok(plan.files.every((file) => file.durationFrames === 1));
});

test('reverse time-remap NLE audio carries a signed section rate and audioFollow false stays legacy', () => {
  const reversed = { ...sound, picture: undefined, speed: 9, from: 2, to: 6,
    timeRemap: remap([{ outTime: 0, srcTime: 4 }, { outTime: 2, srcTime: 0 }]) };
  const plan = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 4, pictures: [], sounds: [reversed] },
    { title: 'Reverse', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'render' });
  assert.deepEqual(plan.files[0].job.segment, { from: 6, to: 2, speed: -2, seconds: 2 });
  assert.deepEqual([plan.audio[0].clips[0].start, plan.audio[0].clips[0].end], [30, 90]);
  const ignored = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 4, pictures: [], sounds: [{ ...reversed, timeRemap: remap(reversed.timeRemap.keyframes, false) }] },
    { title: 'Legacy', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'render' });
  assert.deepEqual(ignored.files[0].job.segment, { from: 2, to: 6, speed: 9, seconds: 4 / 9 });
});

test('rendered NLE clips bake each speed-curve section at 1x with adjacent frame spans', () => {
  const curved = { ...sound, picture: undefined, speed: 9, from: 2, to: 8,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 2 }, { at: 2, speed: 1 }] };
  const timeline = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 5, pictures: [], sounds: [curved] },
    { title: 'Curve', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'render' });
  const clips = timeline.audio[0].clips;
  assert.deepEqual(clips.map(({ start, end, in: inside, out, speed }) => [start, end, inside, out, speed]), [
    [30, 51, 0, 21, undefined], [51, 72, 0, 21, undefined], [72, 192, 0, 120, undefined],
  ]);
  assert.equal(new Set(clips.map((clip) => clip.id)).size, 3);
  assert.equal(timeline.files.length, 3);
  const rate = 1 / Math.LN2;
  assert.deepEqual(timeline.files.map((file) => file.job), [
    { kind: 'transcode', from: picture.path, to: 'wav', segment: { from: 2, to: 3, speed: rate, seconds: 0.7 } },
    { kind: 'transcode', from: picture.path, to: 'wav', segment: { from: 3, to: 4, speed: rate, seconds: 0.7 } },
    { kind: 'transcode', from: picture.path, to: 'wav', segment: { from: 4, to: 8, speed: 1, seconds: 4 } },
  ]);
  assert.deepEqual(timeline.files.map((file) => file.durationFrames), [21, 21, 120]);
});

test('speed-curve bakes share sequence fades and gain without colliding media names', () => {
  const curved = { ...sound, picture: undefined, speed: 9, from: 2, to: 8, fade: [0.5, 0.25],
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 2 }, { at: 2, speed: 1 }] };
  const timeline = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 12, pictures: [], sounds: [curved, { ...curved, id: 'again', at: 7 }] },
    { title: 'Curves', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'render' });
  const clips = timeline.audio[0].clips;
  assert.equal(clips.length, 6);
  assert.ok(clips.every((clip) => clip.gain === 0.4 && clip.speed === undefined));
  assert.deepEqual(clips.slice(0, 3).map((clip) => clip.levels), [
    [{ when: 0, value: 0 }, { when: 15, value: 0.4 }],
    [{ when: 0, value: 0.4 }],
    [{ when: 0, value: 0.4 }, { when: 112, value: 0.4 }, { when: 120, value: 0 }],
  ]);
  assert.equal(new Set(timeline.files.map((file) => file.name.toLowerCase())).size, timeline.files.length);
  assert.equal(new Set(timeline.files.map((file) => file.path.toLowerCase())).size, timeline.files.length);
});

test('a fade-in-only speed curve sustains gain after the ramp in every baked section', () => {
  const curved = { ...sound, picture: undefined, speed: 9, from: 2, to: 8, fade: [0.5, 0],
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 2 }, { at: 2, speed: 1 }] };
  const timeline = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 8, pictures: [], sounds: [curved] },
    { title: 'Curve fade in', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'render' });
  assert.deepEqual(timeline.audio[0].clips.map((clip) => clip.levels), [
    [{ when: 0, value: 0 }, { when: 15, value: 0.4 }],
    [{ when: 0, value: 0.4 }],
    [{ when: 0, value: 0.4 }],
  ]);
});

test('FCPXML retimes original video and its paired sound once, with unrelated connections on the sequence clock', () => {
  const plan = sourcePlan({ audioTracks: 'source' });
  const xml = fcpxmlDocument(plan, { cues: [{ startMs: 2000, durMs: 500, text: 'Still at two seconds' }] });
  assert.match(xml, /<video[^>]*offset="60\/30s" start="30\/30s" duration="90\/30s"/);
  assert.match(xml, /<timept time="180\/30s" value="360\/30s" interp="linear"/);
  assert.match(xml, /<audio[^>]*offset="60\/30s" start="60\/30s" duration="180\/30s"/);
  assert.equal((xml.match(/<timeMap /g) ?? []).length, 1, 'paired sound inherits the picture retime');
  assert.match(xml, /<title[^>]*offset="90\/30s"/);
});

test('pages still render in original mode; the existing render mode retains its behavior', () => {
  assert.ok(sourcePlan({}, { ...picture, kind: 'page', facts: null }).files.some((file) => file.job.kind === 'render'));
  assert.ok(sourcePlan({ footage: 'render' }, { ...picture, styled: true }).files.some((file) => file.job.kind === 'render'));
});

test('original mode keeps picture effects, retaining complete footage and its separate editable sound', () => {
  for (const change of [{ styled: true }, { faded: true }, { box: { r: 25 } }]) {
    const plan = sourcePlan({}, { ...picture, ...change });
    const shot = plan.video[0].clips[0];
    const rendered = plan.files.find((f) => f.id === shot.fileId);
    assert.deepEqual(rendered.job, { kind: 'render', clip: 'shot', frames: 90 });
    assert.deepEqual([shot.start, shot.end, shot.in, shot.out, shot.speed], [30, 120, 0, 90, undefined]);
    const original = plan.files.find((f) => f.path === picture.path);
    assert.equal(original.durationFrames, 360);
    const audio = plan.audio[0].clips[0];
    assert.equal(audio.fileId, original.id);
    assert.deepEqual([audio.start, audio.end, audio.in, audio.out, audio.speed], [30, 120, 60, 240, 2]);
  }
});

test('reused originals stay one full file, and disabled clips and fractional speeds remain editable', () => {
  const plan = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 9, sounds: [], pictures: [
    picture, { ...picture, id: 'again', at: 5, end: 9, from: 1, speed: 0.5, hidden: true },
  ] }, { title: 'Reused', fps: 29.97, audio: 'clips', media: 'link', mediaDir: '/out', footage: 'source' });
  assert.equal(plan.files.length, 1);
  assert.equal(plan.files[0].durationFrames, Math.round(12 * plan.rate.fps));
  const clips = plan.video[0].clips;
  assert.equal(clips[1].enabled, false);
  assert.equal(clips[1].speed, 0.5);
  assert.equal(clips[1].in, Math.round(plan.rate.fps));
  assert.equal(clips[1].fileId, clips[0].fileId);
  assert.equal((xmemlDocument(plan).match(/<effectid>timeremap<\/effectid>/g) ?? []).length, 2);
  assert.equal((fcpxmlDocument(plan).match(/<timeMap /g) ?? []).length, 2);
});

test('original XML keeps sequence placement on the sequence clock and source cuts on the native frame clock', () => {
  const plan = sourcePlan({}, { ...picture, facts: { ...facts, fps: 60 } });
  const xml = xmemlDocument(plan);
  assert.match(xml, /<start>30<\/start>\s*<end>120<\/end>\s*<in>120<\/in>\s*<out>480<\/out>/);
  assert.match(xml, /<file[^>]*>[\s\S]*?<timebase>60<\/timebase>[\s\S]*?<duration>720<\/duration>/);
});

let ffmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ffmpeg = false; }
test('actual NLE audio bakes reverse and frozen remap sections without invalid atempo values', { skip: !ffmpeg, timeout: 180_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-nle-remap-'));
  const saved = { home: process.env.OPENFILM_HOME, exports: process.env.OPENFILM_EXPORTS };
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
  const root = join(scratch, 'project');
  try {
    await mkdir(root, { recursive: true });
    // Keep the frozen sample at source 1s off a zero crossing.
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440.25:duration=4:sample_rate=48000', join(root, 'voice.wav')]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [{ clips: [{
      id: 'voice', src: 'voice.wav', time: [0, 4], speed: 9,
      timeRemap: remap([{ outTime: 0, srcTime: 0 }, { outTime: 1, srcTime: 1 }, { outTime: 2, srcTime: 1 }, { outTime: 4, srcTime: 0 }]),
    }] }] }));
    const exports = createExports({ drafts: () => null });
    const job = exports.start({ id: 'p', name: 'Remap', path: root }, { kind: 'nle', footage: 'source', media: 'link', audio: 'clips', subtitles: false });
    let done;
    for (let tries = 0; tries < 1200; tries++) {
      done = exports.list('p').find((one) => one.id === job.id);
      if (['done', 'failed', 'cancelled'].includes(done.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(done.status, 'done', done.error);
    const wavs = done.outputs.filter((file) => file.endsWith('.wav')).sort();
    assert.equal(wavs.length, 3, wavs.join('\n'));
    const seconds = wavs.map((file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString()));
    seconds.forEach((duration, i) => assert.ok(Math.abs(duration - [1, 1, 2][i]) < 0.01, `${wavs[i]}: ${duration}`));
    for (const file of wavs) {
      const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.4', '-t', '0.1', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
      let peak = 0;
      for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
      assert.ok(peak > 1000, `${file} is audible: ${peak}`);
    }
  } finally {
    for (const [key, value] of [['OPENFILM_HOME', saved.home], ['OPENFILM_EXPORTS', saved.exports]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('an actual NLE picture bake renders the remapped source pixels, not the legacy speed', { skip: !ffmpeg, timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-nle-remap-pixels-'));
  const saved = { home: process.env.OPENFILM_HOME, exports: process.env.OPENFILM_EXPORTS };
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
  const root = join(scratch, 'project');
  try {
    await mkdir(root, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=red:s=64x36:r=10:d=1',
      '-f', 'lavfi', '-i', 'color=c=blue:s=64x36:r=10:d=1',
      '-filter_complex', 'concat=n=2:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'camera.mp4')]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [{ clips: [{
      id: 'shot', src: 'camera.mp4', time: [0, 2], speed: 9,
      timeRemap: { ...remap([{ outTime: 0, srcTime: 1 }, { outTime: 1, srcTime: 2 }], false), clipId: 'shot' },
    }] }] }));
    const exports = createExports({ drafts: () => null });
    const job = exports.start({ id: 'p', name: 'Remap pixels', path: root }, { kind: 'nle', footage: 'source', media: 'link', audio: 'clips', subtitles: false });
    let done;
    for (let tries = 0; tries < 1200; tries++) {
      done = exports.list('p').find((one) => one.id === job.id);
      if (['done', 'failed', 'cancelled'].includes(done.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(done.status, 'done', done.error);
    const rendered = done.outputs.filter((file) => /\.(mp4|mov|webm)$/i.test(file));
    assert.equal(rendered.length, 1, rendered.join('\n'));
    const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', rendered[0]]).toString());
    assert.ok(Math.abs(duration - 1) < 0.01, `${duration} s`);
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', rendered[0], '-vf', 'crop=1:1:32:18',
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.ok(rgb[2] > 200 && rgb[0] < 30, `expected remapped blue, got ${[...rgb]}`);
  } finally {
    for (const [key, value] of [['OPENFILM_HOME', saved.home], ['OPENFILM_EXPORTS', saved.exports]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('actual XML, FCPXML and drafts link originals or copy byte-identical complete media, retaining source handles', { skip: !ffmpeg, timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-nle-source-'));
  const saved = { home: process.env.OPENFILM_HOME, exports: process.env.OPENFILM_EXPORTS };
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
  const root = join(scratch, 'project');
  try {
    await mkdir(join(root, 'assets'), { recursive: true });
    const original = join(root, 'assets', 'Camera Original.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30:duration=12',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', original]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
      { id: 'shot', src: 'assets/Camera Original.mp4', at: 1, time: [2, 8], speed: 2,
        box: { x: 10, y: 10, w: 140, h: 70 } },
    ] }] }));
    const digest = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
    const hash = await digest(original);
    const exports = createExports({ drafts: () => null });
    assert.throws(() => exports.start({ id: 'p', name: 'Invalid', path: root }, { kind: 'nle', footage: 'invalid' }), /footage: source or render/);
    assert.equal(exports.list('p').length, 0);
    for (const format of ['xml', 'fcpxml', 'jianying', 'capcut']) for (const media of ['link', 'copy']) {
      const job = exports.start({ id: 'p', name: `Original ${format} ${media}`, path: root }, { kind: 'nle', format, media, audio: 'clips' });
      let done;
      for (let tries = 0; tries < 1000; tries++) {
        done = exports.list('p').find((one) => one.id === job.id);
        if (['done', 'failed', 'cancelled'].includes(done.status)) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(done.status, 'done', done.error);
      const text = await readFile(done.out, 'utf8');
      const sources = done.outputs.filter((file) => /\.mp4$/i.test(file));
      assert.ok(!done.outputs.some((file) => /\.(mov|wav)$/i.test(file)), 'no clip rendering or audio segmentation');
      if (media === 'copy') {
        assert.equal(sources.length, 1);
        assert.equal(await digest(sources[0]), hash, 'copies the entire untouched source');
      } else {
        assert.equal(sources.length, 0);
        const linked = format === 'xml' ? /<pathurl>([^<]+)<\/pathurl>/.exec(text)?.[1]
          : format === 'fcpxml' ? /<media-rep[^>]*src="([^"]+)"/.exec(text)?.[1] : JSON.parse(text).materials.videos[0].path;
        assert.ok(linked);
        assert.equal(await realpath(linked.startsWith('file:') ? fileURLToPath(linked) : linked), await realpath(original));
      }
      if (format === 'jianying' || format === 'capcut') {
        const draft = JSON.parse(text);
        const clip = draft.tracks.find((track) => track.type === 'video').segments[0];
        assert.deepEqual(clip.source_timerange, { start: 2_000_000, duration: 6_000_000 });
        assert.equal(clip.speed, 2);
        assert.equal(draft.materials.videos[0].duration, 12_000_000);
      } else {
        assert.match(text, format === 'xml' ? /<duration>360<\/duration>/ : /duration="360\/30s"/);
      }
    }
    assert.equal(await digest(original), hash, 'export never alters the original');
    assert.deepEqual(await readdir(join(root, 'assets')), ['Camera Original.mp4']);
  } finally {
    for (const [key, value] of [['OPENFILM_HOME', saved.home], ['OPENFILM_EXPORTS', saved.exports]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
