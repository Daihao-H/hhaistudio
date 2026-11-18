import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkSample, humanSeconds, NORMALIZED, SAMPLE_RULES } from './audio-sample.mjs';

/**
 * This file's own temp root. The audio test files each have one, so a folder another file is making is never in the
 * way of the folder this file is looking at.
 */
const FILE_ROOT = mkdtempSync(join(tmpdir(), 'hhai-audio-sample-'));
after(() => { rmSync(FILE_ROOT, { recursive: true, force: true }); });

/** A probe as ffprobe would report it, with the fields the rules look at. */
const probe = (over = {}) => ({
  duration: 12, sampleRate: 44100, channels: 2, codec: 'pcm_s16le',
  format: 'wav', bitRate: 1411200, bytes: 2 * 1024 * 1024, extension: '.wav', ...over,
});

test('a good sample passes', () => {
  assert.equal(checkSample(probe()).ok, true);
});

test('a sample that is too short says how short it is, and what is needed', () => {
  const result = checkSample(probe({ duration: 1.2 }));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'sample-bad');
  assert.match(result.message, /1\.2 秒/);
  assert.match(result.message, /5 秒/);
});

test('a sample that is too long says so, and asks for a shorter one', () => {
  const result = checkSample(probe({ duration: 200 }));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'too-long');
  assert.match(result.message, /3 分 20 秒/);
  assert.match(result.action, /截/);
});

test('a format that is not audio is named, with the ones that are', () => {
  const result = checkSample(probe({ extension: '.aiff', format: 'aiff' }));
  assert.equal(result.ok, false);
  assert.match(result.message, /\.aiff/);
  assert.match(result.message, /wav、mp3、m4a、flac 或 ogg/);
});

test('a file that is not audio at all is refused', () => {
  const result = checkSample(probe({ format: 'png', codec: 'png' }));
  assert.equal(result.ok, false);
  assert.match(result.message, /不是音频/);
});

test('surround sound is refused: a voice is recorded on one or two channels', () => {
  const result = checkSample(probe({ channels: 6 }));
  assert.equal(result.ok, false);
  assert.match(result.message, /6 个声道/);
});

test('telephone quality is refused, and the rate that is enough is named', () => {
  const result = checkSample(probe({ sampleRate: 8000 }));
  assert.equal(result.ok, false);
  assert.match(result.message, /8000 Hz/);
  assert.match(result.action, /16000 Hz/);
});

test('a file that cannot be read has no duration at all', () => {
  const result = checkSample(probe({ duration: 0 }));
  assert.equal(result.ok, false);
  assert.match(result.message, /读不出时长/);
});

test('the rules are constants, and the numbers have reasons', () => {
  assert.equal(SAMPLE_RULES.minSeconds, 5);
  assert.equal(SAMPLE_RULES.maxSeconds, 60);
  assert.equal(NORMALIZED.sampleRate, 44100);
  assert.equal(NORMALIZED.bitDepth, 16);
  assert.equal(NORMALIZED.channels, 2);
  assert.equal(NORMALIZED.container, 'wav');
});

test('a length is said the way a person says it', () => {
  assert.equal(humanSeconds(3.24), '3.2 秒');
  assert.equal(humanSeconds(60), '1 分');
  assert.equal(humanSeconds(200), '3 分 20 秒');
});

/* the parts that need ffmpeg */
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a real wav is probed and normalized to 44.1 kHz stereo 16-bit', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(FILE_ROOT, 'sample-'));
  try {
    const source = join(dir, 'sample.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8', '-ac', '1', '-ar', '22050', source]);
    const { probeSample, normalizeSample } = await import('./audio-sample.mjs');
    const seen = await probeSample(source);
    assert.equal(seen.channels, 1);
    assert.equal(seen.sampleRate, 22050);
    assert.ok(seen.duration > 7 && seen.duration < 9, `duration was ${seen.duration}`);
    const made = await normalizeSample(source, { out: join(dir, 'out.wav') });
    assert.equal(made.sampleRate, 44100);
    assert.equal(made.channels, 2);
    assert.ok(made.duration > 7 && made.duration < 9, `duration was ${made.duration}`);
    assert.ok(made.peakDb === null || made.peakDb > -60, `peak was ${made.peakDb}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file that is not audio is refused with a reason, not a stack', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(FILE_ROOT, 'sample-'));
  try {
    const notAudio = join(dir, 'sample.wav');
    writeFileSync(notAudio, 'this is not audio at all');
    const { probeSample } = await import('./audio-sample.mjs');
    await assert.rejects(probeSample(notAudio), (e) => {
      assert.equal(e.code, 'sample-bad');
      assert.match(e.message, /读不出声音/);
      assert.match(e.action, /换一段/);
      return true;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
