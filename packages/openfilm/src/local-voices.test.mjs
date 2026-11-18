// @ts-check
/**
 * The person's own voices, made on this computer (src/local-voices.mjs): kept in their own folder, listed newest first,
 * thrown away with the folder, and drawn as a small waveform so a page need not open the audio.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, after, test } from 'node:test';
import { checkSample, listVoices, newVoiceId, readVoice, removeVoice, saveVoice, voiceSample, voiceSamplePath, wavSeconds, waveform } from './local-voices.mjs';

/** The voices are kept in the person's own folder, not in the installation's. */
const home = mkdtempSync(join(tmpdir(), 'local-voices-home-'));
process.env.OPENFILM_HOME = home;

/** A plain 16 kHz mono WAV of `seconds`, with a sound in it. @param {number} seconds */
function wav(seconds) {
  const rate = 16000;
  const samples = Math.round(rate * seconds);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + samples * 2, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(samples * 2, 40);
  const body = Buffer.alloc(samples * 2);
  for (let at = 0; at < samples; at++) body.writeInt16LE(Math.round(Math.sin(at / 20) * 12000), at * 2);
  return Buffer.concat([head, body]);
}

after(() => { rmSync(home, { recursive: true, force: true }); });

test('a voice kept is listed, read, and found by its id', async () => {
  const sample = wav(5);
  const voice = await saveVoice({ name: '我的声音', sample, seconds: 5, engine: 'indextts2', model: 'indextts2', language: 'zh' });
  assert.match(voice.id, /^v-[0-9]{8}-[0-9]{6}-[0-9a-f]{4}$/);
  assert.equal(voice.name, '我的声音');
  assert.equal(voice.language, 'zh');
  assert.equal(voice.profile, null, 'a service that keeps none has none');

  const listed = listVoices();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, voice.id);
  assert.equal(readVoice(voice.id)?.name, '我的声音');
  assert.equal(readVoice('nothing-like-this'), null);
  assert.ok(existsSync(voiceSamplePath(voice.id) ?? ''), 'its sample is there');
  assert.equal(voiceSample(voice.id)?.length, sample.length);
});

test('the small waveform says how loud each bar is', () => {
  const peaks = waveform(wav(2), 8);
  assert.equal(peaks.length, 8);
  assert.ok(peaks.every((p) => p > 0 && p <= 1), 'there is a sound in it');
});

test('a sample too short or too long is refused, with what to do about it', () => {
  assert.throws(() => checkSample(1), (/** @type {any} */ e) => e.code === 'sample-bad' && /太短/.test(e.message));
  assert.throws(() => checkSample(90), (/** @type {any} */ e) => e.code === 'sample-bad' && /太长/.test(e.message));
  assert.throws(() => checkSample(0), (/** @type {any} */ e) => e.code === 'sample-bad');
  checkSample(8);
});

test('a voice thrown away takes its files with it', async () => {
  const voice = await saveVoice({ name: '要删的', sample: wav(4), seconds: 4, engine: 'audiocpp', model: 'index_tts2' });
  const folder = join(home, 'voices', voice.id);
  assert.ok(existsSync(folder));
  assert.equal(removeVoice(voice.id), true);
  assert.equal(existsSync(folder), false);
  assert.equal(removeVoice(voice.id), false, 'it is gone already');
});

test('what a WAV plays is told from the file itself', () => {
  assert.equal(wavSeconds(wav(3)), 3);
  assert.equal(wavSeconds(Buffer.from('not a wav')), null);
});

test('a name of its own for a new voice', () => {
  const id = newVoiceId();
  assert.match(id, /^v-[0-9]{8}-[0-9]{6}-[0-9a-f]{4}$/);
  assert.notEqual(newVoiceId(), id);
});

test('the waveform of a file that is not a WAV is empty, not an error', () => {
  assert.deepEqual(waveform(Buffer.from('nope')), new Array(64).fill(0));
});
