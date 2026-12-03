import assert from 'node:assert/strict';
import test from 'node:test';
import { emptySeedAudioForm, refAudioLabel, receiptPaths, seedAudioArgs, SEED_AUDIO_LANGUAGES } from './seed-audio.ts';

test('seed audio: the dubbing languages are exactly the 30 the service accepts', () => {
  const official = ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'pt-BR', 'th', 'id', 'vi', 'ms', 'fil', 'it', 'ru', 'nl', 'pl', 'tr', 'sv', 'es-ES', 'es-MX', 'ar', 'pt-PT', 'fi', 'da', 'no', 'cs', 'hu', 'el', 'ro', 'hi'];
  const codes = SEED_AUDIO_LANGUAGES.map((one) => one.code);
  assert.equal(codes.length, 30);
  assert.deepEqual([...codes].sort(), [...official].sort());
  assert.equal(new Set(codes).size, codes.length, 'no duplicate codes');
});

test('seed audio: each mode sends only the arguments it supports', () => {
  const form = { ...emptySeedAudioForm(), text: '[2.7s:5.7s]“台词”', video: 'assets/video/a.mp4', refAudio: ['assets/audio/one.wav', 'assets/audio/two.wav'],
    sampleRate: '48000', speechRate: '1.1', loudnessRate: '0.9', pitchRate: '1.05', targetLanguage: 'fr' };
  const out = 'seed-audio-test';

  const text = seedAudioArgs('text', form, out);
  assert.deepEqual(text, { out, mode: 'text', format: 'wav', 'sample-rate': 48000, text: form.text,
    'speech-rate': 1.1, 'loudness-rate': 0.9, 'pitch-rate': 1.05 });

  const dub = seedAudioArgs('dub', form, out);
  assert.deepEqual(dub['ref-audio'], form.refAudio);
  assert.equal(dub.video, form.video);
  assert.equal(refAudioLabel(0), '@音频1');
  assert.equal(refAudioLabel(1), '@音频2');

  const translate = seedAudioArgs('translate', form, out);
  assert.equal(translate.mode, 'translate');
  assert.equal(translate['target-language'], 'fr');
  assert.deepEqual(translate.include, ['video_url', 'subtitles.srt', 'subtitles_source.srt']);
  assert.equal('text' in translate, false);
  assert.equal('speech-rate' in translate, false);
  assert.equal('loudness-rate' in translate, false);
  assert.equal('pitch-rate' in translate, false);
  assert.equal(translate['sample-rate'], 48000);
  assert.equal(translate.video, form.video);

  /* a public address is the fallback a person can use when the project file's upload fails: it wins over --video */
  const publicUrl = 'https://example.com/clip.mp4';
  for (const mode of ['dub', 'translate'] as const) {
    const byUrl = seedAudioArgs(mode, { ...form, videoUrl: `  ${publicUrl}  ` }, out);
    assert.equal(byUrl['video-url'], publicUrl);
    assert.equal('video' in byUrl, false);
  }
  assert.equal('video-url' in seedAudioArgs('text', { ...form, videoUrl: publicUrl }, out), false);

  assert.deepEqual(seedAudioArgs('translate', { ...form, subtitles: false }, out).include, ['video_url']);
  assert.equal(seedAudioArgs('text', { ...form, speechRate: '', pitchRate: '', loudnessRate: '', sampleRate: '' }, out)['sample-rate'], undefined);
  assert.equal('watermark' in text, false);
  assert.equal(seedAudioArgs('text', { ...form, watermark: true }, out).watermark, true);
});

test('seed audio: a receipt says where the audio and subtitles landed', () => {
  assert.deepEqual(receiptPaths([{ src: 'assets/audio/seed-audio/a.wav', dur: 3.2 }, { nope: 1 }, null]),
    [{ path: 'assets/audio/seed-audio/a.wav', dur: 3.2 }]);
  assert.deepEqual(receiptPaths(undefined), []);
});
