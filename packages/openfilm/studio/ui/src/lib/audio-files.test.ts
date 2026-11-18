import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_LIMITS, audioFormatOf, checkAudio, limitsOf, peaksOf, secondsText } from './audio-files.ts';

test('the kind of audio a name says, and none for a name that says nothing', () => {
  assert.equal(audioFormatOf('a.wav'), 'wav');
  assert.equal(audioFormatOf('take.MP3'), 'mp3');
  assert.equal(audioFormatOf('voice.m4a'), 'm4a');
  assert.equal(audioFormatOf('long.flac'), 'flac');
  assert.equal(audioFormatOf('clip.ogg'), 'ogg');
  assert.equal(audioFormatOf('notes.txt'), null);
  assert.equal(audioFormatOf('noending'), null);
});

test('a file of a kind we take, not too big and not too long, may be used', () => {
  assert.equal(checkAudio({ name: 'a.wav', size: 1024, duration: 12 }).ok, true);
  assert.equal(checkAudio({ name: 'a.flac', size: 1024, duration: null }).ok, true, 'a codec the browser does not know is let through');
});

test('a file of another kind, an empty one, a huge one and an endless one are refused, each for its own reason', () => {
  assert.equal(checkAudio({ name: 'a.txt', size: 1024, duration: 3 }).problem, 'format');
  assert.equal(checkAudio({ name: 'a.wav', size: 0, duration: 3 }).problem, 'empty');
  const big = checkAudio({ name: 'a.wav', size: AUDIO_LIMITS.reference.maxBytes + 1, duration: 12 });
  assert.equal(big.problem, 'size');
  assert.equal(big.limit, AUDIO_LIMITS.reference.maxBytes);
  assert.equal(big.actual, AUDIO_LIMITS.reference.maxBytes + 1);
  const long = checkAudio({ name: 'a.wav', size: 1024, duration: AUDIO_LIMITS.reference.maxSeconds + 1 });
  assert.equal(long.problem, 'duration');
  assert.equal(long.limit, AUDIO_LIMITS.reference.maxSeconds);
  assert.equal(checkAudio({ name: 'a.wav', size: 1024, duration: 1 }).problem, 'duration', 'too short to be of any use');
});

test('a voice to copy is held to its own numbers, and says so in its own words', () => {
  /* 5 s is the shortest sample a voice can be made from (src/audio-sample.mjs SAMPLE_RULES) */
  const short = checkAudio({ name: 'a.wav', size: 1024, duration: 1.2 }, 'clone');
  assert.equal(short.problem, 'cloneShort');
  assert.equal(short.limit, AUDIO_LIMITS.clone.minSeconds);
  assert.equal(short.actual, 1.2);
  assert.equal(checkAudio({ name: 'a.wav', size: 1024, duration: 90 }, 'clone').problem, 'cloneLong');
  assert.equal(checkAudio({ name: 'a.wav', size: AUDIO_LIMITS.clone.maxBytes + 1, duration: 12 }, 'clone').problem, 'cloneSize');
  assert.equal(checkAudio({ name: 'a.wav', size: 1024, duration: 12 }, 'clone').ok, true);
  /* the same file is fine as a reference: the purpose is what holds it to its numbers */
  assert.equal(checkAudio({ name: 'a.wav', size: 1024, duration: 12 }, 'reference').ok, true);
  assert.equal(limitsOf('clone').minSeconds, AUDIO_LIMITS.clone.minSeconds);
});

test('the wave of a channel, in bars: the loudest of each stretch', () => {
  assert.deepEqual(peaksOf(new Float32Array([0, 0]), 2), [0, 0]);
  assert.deepEqual(peaksOf(new Float32Array([1, -1]), 2), [1, 1]);
  const bars = peaksOf(new Float32Array([0, 0.5, 0, 0.25]), 2);
  assert.equal(bars.length, 2);
  assert.equal(bars[0], 0.5);
  assert.equal(bars[1], 0.25);
  assert.equal(peaksOf(new Float32Array()).length, 0, 'a file with nothing in it has no wave');
});

test('a length as it is said', () => {
  assert.equal(secondsText(4.2), '4.2 s');
  assert.equal(secondsText(12), '12 s');
  assert.equal(secondsText(75), '1:15');
  assert.equal(secondsText(null), '—');
});
