// @ts-check
/**
 * Four-stem separation's pure side (src/stem-separation.mjs): the model registry and its addresses, the file names a
 * stem gets (and how a second run beside it gets `-2`), and the 44.1 kHz stereo WAV header the stems are written with.
 * No download and no inference: `node --test` stays fast and offline.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  DEFAULT_SEPARATION_MODEL, SEPARATION_MODELS, STEM_KEYS, findModel, modelInstalled, modelWeightPath,
  readWavChannels, separationModelIds, separationModels, startSeparation, stemBase, uniqueStemName, wavSeconds,
  wavShape, weightUrl, writeWav16,
} from './stem-separation.mjs';

test('the registry: two MIT models, four stems, the small one by default', () => {
  assert.deepEqual(separationModelIds, ['scnet-large', 'scnet']);
  assert.equal(DEFAULT_SEPARATION_MODEL, 'scnet');
  for (const model of SEPARATION_MODELS) {
    assert.equal(model.license, 'MIT');
    assert.deepEqual([...model.stems], [...STEM_KEYS]);
    assert.ok(model.bytes > 10_000_000, `${model.id} has a real size`);
    assert.match(model.sha256, /^[0-9a-f]{64}$/);
    assert.match(model.file, /\.onnx$/);
  }
  assert.equal(findModel('scnet')?.name, 'SCNet');
  assert.equal(findModel('nope'), null);
});

test('a weight address is the mirror, the repository, then the file on main', () => {
  const large = /** @type {NonNullable<ReturnType<typeof findModel>>} */ (findModel('scnet-large'));
  assert.equal(weightUrl(large, 'https://hf-mirror.com'), 'https://hf-mirror.com/audiojs/scnet-large/resolve/main/scnet-large.int8.onnx');
  assert.equal(weightUrl(large, 'https://hf-mirror.com/'), 'https://hf-mirror.com/audiojs/scnet-large/resolve/main/scnet-large.int8.onnx');
});

test('a model lives under audio-sep/<id>/ in the models root, and is installed only at its exact size', () => {
  const root = join(tmpdir(), 'sep-models-for-the-test', 'audio-sep');
  assert.equal(modelWeightPath('scnet', root), join(root, 'scnet', 'scnet.int8.onnx'));
  assert.equal(modelInstalled('scnet', root), false);
  assert.throws(() => modelWeightPath('nope', root), (e) => e?.code === 'bad-request');
});

test('the page sees every model with its download standing (none asked for yet)', () => {
  const listed = separationModels(join(tmpdir(), 'sep-models-none'));
  assert.equal(listed.length, 2);
  for (const one of listed) {
    assert.deepEqual(Object.keys(one).sort(), ['bytes', 'default', 'download', 'id', 'installed', 'license', 'name']);
    assert.equal(one.default, one.id === 'scnet');
    assert.equal(one.installed, false);
    assert.equal(one.download, null);
  }
});

test('a stem is <source base>_<stem>.wav, and a name already taken gets -2, then -3', () => {
  assert.equal(stemBase('assets/audio/My Song.mp3'), 'My Song');
  assert.equal(stemBase('assets\\audio\\song.final.wav'), 'song.final');
  assert.equal(stemBase('assets/audio/.hidden'), '.hidden');
  assert.equal(stemBase(''), 'audio');
  const taken = new Set(['song_vocals.wav']);
  assert.equal(uniqueStemName('song', 'vocals', taken), 'song_vocals-2.wav');
  assert.equal(uniqueStemName('song', 'vocals', taken), 'song_vocals-3.wav');
  assert.equal(uniqueStemName('song', 'drums', taken), 'song_drums.wav');
  /* Windows ignores case, so a stem beside `SONG_DRUMS.WAV` is not written over it */
  taken.add('song_drums.WAV');
  assert.equal(uniqueStemName('song', 'drums', taken), 'song_drums-2.wav');
});

test('a written stem is 16-bit stereo at 44.1 kHz, and reads back as it went in', () => {
  const folder = mkdtempSync(join(tmpdir(), 'sep-wav-'));
  try {
    const count = 4410;
    const left = new Float32Array(count);
    const right = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      left[i] = Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.5;
      right[i] = -left[i];
    }
    const at = join(folder, 'a.wav');
    writeWav16(at, [left, right]);
    const shape = wavShape(at);
    assert.ok(shape);
    assert.equal(shape.format, 1);
    assert.equal(shape.channels, 2);
    assert.equal(shape.sampleRate, 44100);
    assert.equal(shape.bitsPerSample, 16);
    assert.equal(shape.dataOffset, 44);
    assert.equal(shape.frames, count);
    assert.equal(wavSeconds(at), 0.1);
    const back = readWavChannels(at, shape);
    assert.equal(back.length, 2);
    assert.ok(Math.abs(back[0][100] - left[100]) <= 1 / 32767);
    assert.ok(Math.abs(back[1][100] - right[100]) <= 1 / 32767);

    /* mono goes to both sides: every stem is stereo whatever the model returns */
    const mono = join(folder, 'mono.wav');
    writeWav16(mono, [left]);
    const one = wavShape(mono);
    assert.equal(one?.channels, 2);
    const both = readWavChannels(mono, /** @type {NonNullable<ReturnType<typeof wavShape>>} */ (one));
    assert.deepEqual(Array.from(both[0].slice(0, 5)), Array.from(both[1].slice(0, 5)));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a refusal comes before any task: an unknown stem is a bad request', () => {
  const root = join(tmpdir(), 'sep-models-refusal', 'audio-sep');
  assert.throws(
    () => startSeparation({ project: tmpdir(), rel: 'a.wav', source: join(tmpdir(), 'a.wav'), stems: ['piano'], model: 'scnet-large', root }),
    (e) => e?.code === 'bad-request',
  );
});
