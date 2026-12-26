import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { COMMAND_ROOM, audioChannels, audioClips, audioSectionGraph, checkSound, fadeFilter, ffmpeg, fileOf, mix, mixGraph } from './shared.mjs';
import { addLinkedPlaces } from './media-links.mjs';

test('an ffmpeg that does not end is stopped, and says what did not finish', { timeout: 20_000 }, async () => {
  /* an endless silent source, written nowhere: it never ends by itself */
  const { done } = ffmpeg(['-f', 'lavfi', '-i', 'anullsrc', '-f', 'null', '-'], { timeoutMs: 400, what: 'mixing the sound' });
  await assert.rejects(done, /mixing the sound did not finish within 0 s/);
});

test('an aborted ffmpeg is stopped at once and keeps the abort reason', { timeout: 20_000 }, async () => {
  const controller = new AbortController();
  const { done, proc } = ffmpeg(['-f', 'lavfi', '-i', 'anullsrc', '-f', 'null', '-'], { what: 'rendering a timeline clip', signal: controller.signal });
  controller.abort(new Error('stop the SeedAudio render'));
  await assert.rejects(done, /stop the SeedAudio render/);
  assert.ok(proc.killed || proc.exitCode != null || proc.signalCode != null, 'ffmpeg is no longer running');
});

test('a mix is exactly the film\'s length: padded when its sounds end early, cut when one runs on', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-'));
  try {
    const tone = (name, seconds, rate) => {
      const file = join(dir, name);
      spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}:sample_rate=${rate}`, file]);
      return file;
    };
    const short = tone('short.wav', 1, 32000);
    const long = tone('long.wav', 5, 48000);
    const out = join(dir, 'mix.wav');
    await mix([{ file: short, at: 0.5, from: 0, volume: 1, speed: 1 }, { file: long, at: 0, from: 0, volume: 0.5, speed: 1 }], 3, out, ['-c:a', 'pcm_s16le']);
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 3) < 0.01, `${seconds} s`);
    await mix([{ file: short, at: 0, from: 0, volume: 1, speed: 1 }], 2.5, out, ['-c:a', 'pcm_s16le']);
    const padded = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(padded - 2.5) < 0.01, `${padded} s`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A 16-bit WAV's level (RMS, 0–1) over `ms` around film second `t`, its first channel. */
function levelAt(file, t, ms = 20) {
  const wav = readFileSync(file);
  const channels = wav.readUInt16LE(22), rate = wav.readUInt32LE(24);
  let at = 12;
  while (wav.toString('ascii', at, at + 4) !== 'data') at += 8 + wav.readUInt32LE(at + 4);
  const data = at + 8, frame = 2 * channels;
  const from = Math.round((t - ms / 2000) * rate), to = Math.round((t + ms / 2000) * rate);
  let sum = 0;
  for (let i = from; i < to; i++) { const v = wav.readInt16LE(data + i * frame) / 32768; sum += v * v; }
  return Math.sqrt(sum / (to - from));
}

test('a sound\'s fades ramp its level in the mix, straight, from where its clip starts (cut by a range too)', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-fade-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=6:sample_rate=48000', tone]);
    const out = join(dir, 'mix.wav');
    /* on the film at 1 s for 4 s: 1 s in, 2 s out */
    await mix([{ file: tone, at: 1, from: 0, to: 4, volume: 1, speed: 1, fade: { in: 1, out: 2, length: 4, skip: 0 } }], 6, out, ['-c:a', 'pcm_s16le']);
    const full = levelAt(out, 2.5);
    assert.ok(full > 0.05, `the tone is heard: ${full}`);
    const ratio = (t) => Math.round((levelAt(out, t) / full) * 100) / 100;
    assert.ok(ratio(1.01) < 0.03, `silent as it starts: ${ratio(1.01)}`);
    assert.equal(ratio(1.5), 0.5);
    assert.equal(ratio(3.5), 0.75);
    assert.equal(ratio(4), 0.5);
    assert.equal(ratio(4.5), 0.25);
    assert.ok(ratio(4.99) < 0.03, `silent as it ends: ${ratio(4.99)}`);
    /* a mix from the film's second 1.5: half the fade in is gone, the sound starts at half its level */
    await mix([{ file: tone, at: 0, from: 0.5, to: 4, volume: 1, speed: 1, fade: { in: 1, out: 2, length: 4, skip: 0.5 } }], 4, out, ['-c:a', 'pcm_s16le']);
    assert.equal(ratio(0.25), 0.75);
    assert.equal(ratio(3), 0.25);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a mono sound is mixed on both sides at its own level, as a browser plays it; a stereo one as it is', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mono-'));
  try {
    const mono = join(dir, 'mono.wav'), stereo = join(dir, 'stereo.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=2:sample_rate=48000', mono]);
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', mono, '-af', 'pan=stereo|c0=c0|c1=0*c0', stereo]);
    const out = join(dir, 'mix.wav');
    for (const file of [mono, stereo]) {
      await mix([{ file, at: 0, from: 0, volume: 1, speed: 1 }], 2, out, ['-c:a', 'pcm_s16le']);
      assert.equal(Math.round((levelAt(out, 1) / levelAt(file, 1)) * 100) / 100, 1, file);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fadeFilter: the ramps as a per-sample expression, nothing without fades', () => {
  assert.equal(fadeFilter(undefined), '');
  assert.equal(fadeFilter({ in: 0, out: 0, length: 3, skip: 0 }), '');
  assert.equal(fadeFilter({ in: 0.5, out: 0, length: 3, skip: 0 }), "aeval='val(ch)*clip(min(1,t/0.5),0,1)':c=same");
  assert.equal(fadeFilter({ in: 0, out: 1, length: 3, skip: 0.25 }), "aeval='val(ch)*clip(min(1,(3-(t+0.25))/1),0,1)':c=same");
});

test('fileOf: a sound stays inside the film\'s folder, however its path is written', () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-fileof-'));
  try {
    const ws = join(root, 'ws');
    mkdirSync(join(ws, 'assets'), { recursive: true });
    writeFileSync(join(ws, 'assets', 'a.mp3'), 'inside');
    writeFileSync(join(root, 'outside.mp3'), 'outside');
    assert.equal(fileOf(ws, 'film.html', 'assets/a.mp3'), join(ws, 'assets', 'a.mp3'));
    assert.equal(fileOf(ws, 'film.html', '100%.m4a'), join(ws, '100%.m4a'));
    assert.equal(fileOf(ws, 'film.html', 'take%2.mp3'), join(ws, 'take%2.mp3'));
    assert.equal(fileOf(ws, 'film.html', 'a%23b.mp3'), join(ws, 'a#b.mp3'));
    assert.equal(fileOf(ws, 'scenes/one.html', '../assets/a.mp3'), join(ws, 'assets', 'a.mp3'));
    /* the URL resolves `..` above the root to the root: still inside */
    assert.equal(fileOf(ws, 'film.html', '../../outside.mp3'), join(ws, 'outside.mp3'));
    /* a slash hidden as %2F is decoded after the URL resolved its `..`: the join must not walk out */
    assert.throws(() => fileOf(ws, 'film.html', 'x%2F..%2F..%2Foutside.mp3'), /outside the film's folder/);
    assert.throws(() => fileOf(ws, 'film.html', '%2E%2E%2Foutside.mp3'), /outside the film's folder/);
    /* a link inside the folder that leads out of it (links need Developer Mode on Windows: there the rest of the
       test stands) */
    if (process.platform !== 'win32') {
      symlinkSync(join(root, 'outside.mp3'), join(ws, 'assets', 'link.mp3'));
      assert.throws(() => fileOf(ws, 'film.html', 'assets/link.mp3'), /link out of the film's folder/);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('fileOf: a link to media the person linked is followed; a link a project brought from elsewhere is not', { skip: process.platform === 'win32' && 'links need Developer Mode on Windows' }, () => {
  /* the places the person linked are kept in Studio's home: this test's own */
  const home = process.env.OPENFILM_HOME;
  const root = mkdtempSync(join(tmpdir(), 'openfilm-fileof-links-'));
  process.env.OPENFILM_HOME = join(root, 'home');
  try {
    const ws = join(root, 'ws'), nas = join(root, 'nas'), away = join(root, 'away');
    mkdirSync(join(ws, 'assets'), { recursive: true });
    mkdirSync(nas); mkdirSync(away);
    writeFileSync(join(nas, 'bed.mp3'), 'on the nas');
    writeFileSync(join(away, 'secret.mp3'), 'theirs');
    symlinkSync(join(nas, 'bed.mp3'), join(ws, 'assets', 'bed.mp3'));
    symlinkSync(join(away, 'secret.mp3'), join(ws, 'assets', 'secret.mp3'));
    /* nothing linked yet: neither is followed */
    assert.throws(() => fileOf(ws, 'film.html', 'assets/bed.mp3'), /link out of the film's folder/);
    /* the person links the NAS file: its link in assets/ is read, as the file server reads it */
    addLinkedPlaces([join(nas, 'bed.mp3')]);
    assert.equal(fileOf(ws, 'film.html', 'assets/bed.mp3'), join(ws, 'assets', 'bed.mp3'));
    assert.equal(readFileSync(fileOf(ws, 'scenes/one.html', '../assets/bed.mp3'), 'utf8'), 'on the nas');
    /* a link a project brought from elsewhere, to a place never linked, still is not */
    assert.throws(() => fileOf(ws, 'film.html', 'assets/secret.mp3'), /link out of the film's folder/);
    /* outside assets/ no link is followed, linked or not */
    symlinkSync(join(nas, 'bed.mp3'), join(ws, 'bed.mp3'));
    assert.throws(() => fileOf(ws, 'film.html', 'bed.mp3'), /link out of the film's folder/);
  } finally {
    if (home === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = home;
    rmSync(root, { recursive: true, force: true });
  }
});

test('checkSound: a sound\'s numbers are numbers before they reach ffmpeg', () => {
  const sound = { clip: 'bed', src: 'assets/a.mp3', at: 0, from: 0, to: 6, volume: 1, speed: 1 };
  assert.equal(checkSound(sound), sound);
  assert.throws(() => checkSound({ ...sound, volume: '1,amovie=/etc/passwd' }), /volume must be a number/);
  assert.throws(() => checkSound({ ...sound, to: NaN }), /to must be a number/);
  assert.throws(() => checkSound({ ...sound, fade: [0.5] }), /fade must be two numbers/);
  assert.throws(() => checkSound({ ...sound, src: 7 }), /src must be a path/);
  assert.throws(() => audioClips('/nowhere', 'film.html', [{ ...sound, speed: 'fast' }]), /speed must be a number/);
});

test('curved sounds keep one stream across boundaries, including a range starting inside a segment', { timeout: 30_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-curve-clips-'));
  try {
    const file = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4:sample_rate=48000', file]);
    const curve = [{ at: 0, speed: 1 }, { at: 1.5, speed: 3 }];
    const sound = { src: 'tone.wav', at: 2, from: 1, to: 3, volume: 1, speed: 9, speedCurve: curve };
    const parts = audioClips(dir, 'film.html', [sound]);
    assert.equal(parts.length, 1);
    assert.ok(Math.abs(parts[0].at - 2) < 1e-12);
    assert.equal(parts[0].from, 1);
    assert.equal(parts[0].to, 3);
    assert.deepEqual(parts[0].speedCurve, curve);
    assert.equal(parts[0].speedCurveOffset, 0);
    const firstLength = 1.5 * Math.log(3) / 2;
    const cut = audioClips(dir, 'film.html', [sound], 2.9);
    assert.equal(cut.length, 1);
    assert.equal(cut[0].at, 0);
    assert.ok(Math.abs(cut[0].from - (2.5 + (0.9 - firstLength) * 3)) < 1e-12);
    assert.ok(Math.abs(cut[0].to - 3) < 1e-12);
    assert.deepEqual(cut[0].speedCurve, curve);
    assert.ok(Math.abs(cut[0].speedCurveOffset - (cut[0].from - 1)) < 1e-12);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a curved sound really mixes for its integrated length, with fades on the whole clip', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-curve-mix-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440.25:duration=4:sample_rate=48000', tone]);
    const sound = {
      src: 'tone.wav', at: 0.5, from: 1, to: 3, volume: 1, speed: 9, fade: [0.2, 0.2],
      speedCurve: [{ at: 0, speed: 1 }, { at: 1.5, speed: 3 }],
    };
    const clips = audioClips(dir, 'film.html', [sound]);
    const length = 1.5 * Math.log(3) / 2 + 0.5 / 3;
    const out = join(dir, 'mix.wav');
    await mix(clips, 1.7, out, ['-c:a', 'pcm_s16le']);
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 1.7) < 0.01, `${seconds} s`);
    const full = levelAt(out, 0.8);
    assert.ok(full > 0.05, `the tone is heard: ${full}`);
    assert.ok(levelAt(out, 0.51) < full * 0.2, 'fade in follows film time');
    assert.ok(levelAt(out, 0.5 + length - 0.15) > full * 0.55, 'fade out starts before the curve end');
    assert.ok(levelAt(out, 0.5 + length - 0.05) < full * 0.35, 'fade out reaches the curve end');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('remapped sounds carry the output-clock offset without rewriting source trim', { timeout: 30_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-remap-clips-'));
  try {
    const file = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4:sample_rate=48000', file]);
    const timeRemap = { clipId: 'voice', enable: true, interpMode: 'nearest', reverse: false, audioFollow: true,
      keyframes: [
        { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
        { id: 'middle', outTime: 2, srcTime: 2, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
        { id: 'end', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      ] };
    const sound = { src: 'tone.wav', at: 2, from: 0, to: 4, volume: 1, speed: 9, timeRemap };
    const parts = audioClips(dir, 'film.html', [sound]);
    assert.equal(parts.length, 1);
    assert.equal(parts[0].from, 0);
    assert.equal(parts[0].to, 4);
    assert.equal(parts[0].timeRemapOffset, 0);
    assert.deepEqual(parts[0].timeRemap, timeRemap);
    const cut = audioClips(dir, 'film.html', [sound], 2.75);
    assert.equal(cut.length, 1);
    assert.equal(cut[0].at, 0);
    assert.equal(cut[0].from, 0, 'a range cuts output time, not source time');
    assert.equal(cut[0].to, 4);
    assert.equal(cut[0].timeRemapOffset, 0.75);
    const ignored = audioClips(dir, 'film.html', [{ ...sound, timeRemap: { ...timeRemap, audioFollow: false } }]);
    assert.equal(ignored[0].timeRemap, undefined);
    assert.equal(ignored[0].speed, 9, 'audioFollow false retains legacy constant-speed audio');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('remapped mix graphs concatenate forward, frozen and reverse pieces with finite tempo stages', () => {
  const timeRemap = { clipId: 'voice', enable: true, interpMode: 'nearest', reverse: true, audioFollow: true,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 0 },
      { id: 'forward', outTime: 1, srcTime: 1 },
      { id: 'hold', outTime: 2, srcTime: 1 },
      { id: 'end', outTime: 4, srcTime: 0 },
    ] };
  const { filter } = mixGraph([{ file: 'tone.wav', at: 0, from: 0, to: 4, volume: 1, speed: 9, timeRemap }], 4);
  assert.match(filter, /asplit=3\[curve0s0\]\[curve0s1\]\[curve0s2\]/);
  assert.match(filter, /atrim=end=1,asetpts=PTS-STARTPTS,apad=whole_dur=1,atrim=0:1\[curve0v0\]/);
  assert.match(filter, /atrim=start=1,asetpts=PTS-STARTPTS,atrim=end_sample=1,aloop=loop=-1:size=1,apad=whole_dur=1,atrim=0:1\[curve0v1\]/);
  assert.match(filter, /atrim=start=0:end=1,areverse,asetpts=PTS-STARTPTS,atempo=0\.5,apad=whole_dur=2,atrim=0:2\[curve0v2\]/);
  assert.match(filter, /concat=n=3:v=0:a=1\[curve0out\]/);
  assert.doesNotMatch(filter, /atempo=(?:0(?:[,\]]|$)|-[0-9]|Infinity|NaN)/i);
  assert.ok(!filter.includes('asendcmd='), 'piecewise output-time sections, not animated speed percentages');
});

test('audio sections trim atempo output to their exact output-clock duration', { timeout: 30_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-audio-section-duration-'));
  try {
    const tone = join(dir, 'tone.wav'), out = join(dir, 'section.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000', tone]);
    const graph = audioSectionGraph('[0:a]', 'bake', [{ from: 0, to: 1, speed: 0.13, length: 7.6923076923 }]);
    const run = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', tone, '-filter_complex',
      `${graph.lines.join(';')}`, '-map', graph.out, '-c:a', 'pcm_s16le', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 7.6923076923) < 0.001, `${seconds} s`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a reversed section at its own rate builds no empty stage, and ffmpeg runs it', { timeout: 30_000 }, () => {
  /* 倒放一个声音片段走的就是这里：speed = -1 时没有变速级，早先的拼法会留下 ",," —— 一个没有名字的滤镜，
     ffmpeg 直接整张图报 "No such filter: ''"，导出的声音片段就此崩掉 */
  const graph = audioSectionGraph('[0:a]', 'bake', [{ from: 1, to: 0, speed: -1, length: 1 }]);
  assert.match(graph.lines.at(-1), /atrim=start=0:end=1,areverse,asetpts=PTS-STARTPTS,apad=whole_dur=1,atrim=0:1\[bakev0\]$/);
  assert.ok(!graph.lines.some((line) => line.includes(',,')), `no empty stage: ${graph.lines.join(' ; ')}`);
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-audio-section-reverse-'));
  try {
    const tone = join(dir, 'tone.wav'), out = join(dir, 'reverse.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=48000', tone]);
    const run = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', tone, '-filter_complex', graph.lines.join(';'),
      '-map', graph.out, '-c:a', 'pcm_s16le', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 1) < 0.01, `${seconds} s`);
    assert.ok(levelAt(out, 0.5) > 0.05, 'the reversed section is audible');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an NLE frozen audio bake uses its segment seconds as the hold duration', { timeout: 30_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-nle-freeze-'));
  try {
    const tone = join(dir, 'tone.wav'), out = join(dir, 'freeze.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000', tone]);
    const graph = audioSectionGraph('[0:a]', 'bake', [{ from: 1.0005, to: 1.0005, speed: 0, seconds: 0.5 }]);
    const run = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', tone, '-filter_complex',
      `${graph.lines.join(';')};${graph.out}apad=whole_dur=0.5,atrim=0:0.5[wav]`, '-map', '[wav]', '-c:a', 'pcm_s16le', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 0.5) < 0.01, `${seconds} s`);
    assert.ok(levelAt(out, 0.2) > 0.05, 'the held source sample is audible');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a remapped mix applies its source trim before output-clock mapping', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-remap-trim-'));
  try {
    const tone = join(dir, 'tone.wav'), out = join(dir, 'mix.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.2:sample_rate=48000',
      '-af', 'adelay=2500|2500,apad=whole_dur=6', tone]);
    const timeRemap = { clipId: 'voice', enable: true, interpMode: 'nearest', reverse: false, audioFollow: true,
      keyframes: [{ id: 'start', outTime: 0, srcTime: 0 }, { id: 'end', outTime: 2, srcTime: 4 }] };
    const clips = audioClips(dir, 'film.html', [{ src: 'tone.wav', at: 0, from: 1, to: 5, volume: 1, speed: 9, timeRemap }]);
    await mix(clips, 2, out, ['-c:a', 'pcm_s16le']);
    const pcm = spawnSync('ffmpeg', ['-v', 'error', '-ss', '0.73', '-t', '0.1', '-i', out,
      '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
    let crossings = 0;
    for (let i = 2; i < pcm.stdout.length; i += 2) if (pcm.stdout.readInt16LE(i - 2) <= 0 && pcm.stdout.readInt16LE(i) > 0) crossings += 1;
    assert.ok(Math.abs(crossings / 0.1 - 880) < 25, `the source burst stays at absolute 2.5 s: ${crossings / 0.1} Hz`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a remapped mix really follows reverse and frozen source spans', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-remap-mix-'));
  try {
    const tone = join(dir, 'tone.wav'), out = join(dir, 'mix.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440.25:duration=4:sample_rate=48000', tone]);
    const timeRemap = { clipId: 'voice', enable: true, interpMode: 'nearest', reverse: true, audioFollow: true,
      keyframes: [
        { id: 'start', outTime: 0, srcTime: 0 }, { id: 'forward', outTime: 1, srcTime: 1 },
        { id: 'hold', outTime: 2, srcTime: 1 }, { id: 'end', outTime: 4, srcTime: 0 },
      ] };
    await mix([{ file: tone, at: 0, from: 0, to: 4, volume: 1, speed: 1, timeRemap }], 4, out, ['-c:a', 'pcm_s16le']);
    assert.ok(levelAt(out, 0.5) > 0.05, 'forward sound');
    assert.ok(levelAt(out, 1.5) > 0.05 && levelAt(out, 1.9) > 0.05, 'frozen sound continues for its output duration');
    assert.ok(levelAt(out, 2.5) > 0.05 && levelAt(out, 3.5) > 0.05, 'reverse sound continues for its output duration');
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 4) < 0.01, `${seconds} s`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('普通混音图按片段数组顺序处理音频效果，旧片段不增加滤镜', () => {
  const base = { file: 'tone.wav', at: 0, from: 0, to: 1, volume: 0.5, speed: 2, panner: { mode: 'pan', balance: 0.5 }, fade: { in: 0.1, out: 0.1, length: 0.5, skip: 0 } };
  const oldGraph = mixGraph([base], 1).filter;
  assert.doesNotMatch(oldGraph, /equalizer=|compand=|agate=|alimiter=/);
  const limiter = { type: 'limiter', params: { ceilingDb: -2 } };
  const eq = { type: 'eq', params: { bands: [{ type: 'highshelf', freq: 3000, q: 1, gainDb: 6 }] } };
  for (const audioFx of [[limiter, eq], [eq, limiter]]) {
    const line = mixGraph([{ ...base, audioFx }], 1).filter.split(';').find((part) => part.startsWith('[0:a]'));
    const order = ['asetpts=PTS-STARTPTS', 'atempo=2', audioFx[0] === limiter ? 'alimiter=' : 'highshelf=', audioFx[1] === limiter ? 'alimiter=' : 'highshelf=', "aeval='val(ch)", 'volume=0.5', 'pan=stereo|c0=0.382683*c0|c1=0.92388*c1'];
    const positions = order.map((part) => line.indexOf(part));
    positions.forEach((position, i) => assert.ok(position >= 0, `${order[i]} 出现在 ${line}`));
    for (let i = 1; i < positions.length; i++) assert.ok(positions[i] > positions[i - 1], `${order[i]} 应在 ${order[i - 1]} 之后：${line}`);
  }
});

test('片段音频效果顺序改变真实混音的峰值，音效透传覆盖普通与曲线声音', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-audio-fx-'));
  try {
    const tone = join(dir, 'tone.wav'), out = join(dir, 'mix.wav');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=1:sample_rate=48000', '-af', 'volume=4', tone]);
    assert.equal(made.status, 0, made.stderr?.toString());
    const eq = { type: 'eq', params: { bands: [{ type: 'peaking', freq: 1000, q: 2, gainDb: 9 }] } };
    const limiter = { type: 'limiter', params: { ceilingDb: -12, releaseMs: 50 } };
    const peakAt = (file) => {
      const pcm = spawnSync('ffmpeg', ['-v', 'error', '-ss', '0.2', '-i', file, '-t', '0.4', '-map', '0:a:0', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 10_000_000 });
      assert.equal(pcm.status, 0, pcm.stderr?.toString());
      let peak = 0;
      for (let i = 0; i < pcm.stdout.length; i += 4) peak = Math.max(peak, Math.abs(pcm.stdout.readFloatLE(i)));
      return peak;
    };
    const levels = [];
    for (const audioFx of [[eq, limiter], [limiter, eq]]) {
      await mix([{ file: tone, at: 0, from: 0, to: 1, volume: 1, speed: 1, audioFx }], 1, out, ['-c:a', 'pcm_f32le']);
      levels.push(peakAt(out));
    }
    assert.ok(levels[0] < 0.27 && levels[1] > 0.32 && levels[1] > levels[0] * 1.2, `EQ 后限制 ${levels[0]}，限制后 EQ ${levels[1]}`);
    const audioFx = [eq];
    const ordinary = audioClips(dir, 'film.html', [{ src: 'tone.wav', at: 0, from: 0, to: 1, audioFx }]);
    const curved = audioClips(dir, 'film.html', [{ src: 'tone.wav', at: 0, from: 0, to: 1, audioFx, speedCurve: [{ at: 0, speed: 1 }, { at: 0.5, speed: 2 }] }]);
    assert.deepEqual(ordinary[0].audioFx, audioFx);
    assert.equal(curved.length, 1, 'one continuous stream keeps processor state across the curve');
    assert.equal(curved[0].audioFx, audioFx);
    assert.deepEqual(curved[0].speedCurve, [{ at: 0, speed: 1 }, { at: 0.5, speed: 2 }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a sound used by many clips is one input, split and cut in the graph: the same mix as one input each', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-shared-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2:sample_rate=48000', tone]);
    copyFileSync(tone, join(dir, 'copy.wav'));
    const parts = [{ at: 0, from: 0.25, to: 0.75 }, { at: 1, from: 1, to: 1.5 }, { at: 2, from: 0, to: 0.5, fade: { in: 0.1, out: 0.1, length: 0.5, skip: 0 } }];
    const clip = (file, p) => ({ file, volume: 1, speed: 1, ...p });
    const shared = parts.map((p) => clip(tone, p));
    const { inputs, filter } = mixGraph(shared, 3);
    assert.equal(inputs.filter((a) => a === '-i').length, 1, 'one input for one file');
    /* the mix gets its timestamps before it is padded to the film's length: amix's frames come without any at times
       (ffmpeg 8 on Linux, about one mix in 25 with files of their own), and apad pads by them, so the mix ended with
       its last sound, at 2.5 s here, not 3 */
    assert.match(filter, /amix=[^;]*,asetpts=N\/SR\/TB,apad=whole_dur=3,atrim=0:3\[out\]$/, 'timestamps set, then padded, then cut');
    const one = join(dir, 'one.wav'), each = join(dir, 'each.wav');
    await mix(shared, 3, one, ['-c:a', 'pcm_s16le']);
    /* the same parts, each from a file of its own: each its own input, seeking to its part */
    await mix([clip(tone, parts[0]), clip(join(dir, 'copy.wav'), parts[1]), clip(join(dir, 'tone-3.wav'), parts[2])].map((c, i) => (i === 2 ? { ...c, file: (copyFileSync(tone, join(dir, 'tone-3.wav')), join(dir, 'tone-3.wav')) } : c)), 3, each, ['-c:a', 'pcm_s16le']);
    for (const t of [0.2, 0.5, 1.25, 1.7, 2.05, 2.25, 2.6]) assert.ok(Math.abs(levelAt(one, t) - levelAt(each, t)) < 0.01, `the same sound at ${t} s`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a mix of hundreds of sounds keeps its command short: its graph goes in a file, gone once mixed', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-many-'));
  try {
    const tick = join(dir, 'tick.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.1:sample_rate=48000', tick]);
    const clips = Array.from({ length: 300 }, (_, i) => ({ file: tick, at: i * 0.05, from: 0, to: 0.05, volume: 0.5, speed: 1 }));
    const { inputs, filter } = mixGraph(clips, 15);
    assert.ok(filter.length > COMMAND_ROOM, 'too long for one command line');
    assert.ok(inputs.join(' ').length < 1000, 'one input, not three hundred');
    const out = join(dir, 'many.wav');
    await mix(clips, 15, out, ['-c:a', 'pcm_s16le']);
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 15) < 0.01, `${seconds} s`);
    assert.ok(levelAt(out, 7.525) > 0.01 && levelAt(out, 7.575) < levelAt(out, 7.525) * 2, 'a tick where one plays');
    assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.filter')), [], 'the graph file is gone');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file made again at the same path is asked again for its sound: one that was silent can have it now', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-channels-'));
  try {
    const file = join(dir, 'clip.mp4');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=1', '-pix_fmt', 'yuv420p', file]);
    assert.equal(audioChannels(file), 0);
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-pix_fmt', 'yuv420p', '-shortest', file]);
    assert.equal(audioChannels(file), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
