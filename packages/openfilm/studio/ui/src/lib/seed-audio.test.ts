import assert from 'node:assert/strict';
import test from 'node:test';
import { emptySeedAudioForm, refAudioLabel, receiptPaths, seedAudioArgs } from './seed-audio.ts';

test('seed audio: each mode sends only the arguments it supports', () => {
  const form = { ...emptySeedAudioForm(), text: '[2.7s:5.7s]“台词”', video: 'assets/video/a.mp4', refAudio: ['assets/audio/one.wav', 'assets/audio/two.wav'],
    sampleRate: '48000', speechRate: '1.1', loudnessRate: '0.9', pitchRate: '1.05', targetLanguage: 'fr' };
  const out = 'seed-audio-test';

  const text = seedAudioArgs('text', form, out);
  assert.deepEqual(text, { out, mode: 'text', format: 'wav', watermark: false, 'sample-rate': 48000, text: form.text,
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

  assert.deepEqual(seedAudioArgs('translate', { ...form, subtitles: false }, out).include, ['video_url']);
  assert.equal(seedAudioArgs('text', { ...form, speechRate: '', pitchRate: '', loudnessRate: '', sampleRate: '' }, out)['sample-rate'], undefined);
});

test('seed audio: a receipt says where the audio and subtitles landed', () => {
  assert.deepEqual(receiptPaths([{ src: 'assets/audio/seed-audio/a.wav', dur: 3.2 }, { nope: 1 }, null]),
    [{ path: 'assets/audio/seed-audio/a.wav', dur: 3.2 }]);
  assert.deepEqual(receiptPaths(undefined), []);
});
