import assert from 'node:assert/strict';
import test from 'node:test';
import { emptySeedAudioForm, insertSeedAudioOnce, refAudioLabel, receiptPaths, seedAudioArgs, seedAudioBackfillPaths, seedAudioPlacement, seedAudioReady, seedAudioRunSource, SEED_AUDIO_LANGUAGES, type SeedAudioTimelineSource } from './seed-audio.ts';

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

test('seed audio: a timeline source becomes the original-cut backfill placement', () => {
  const source: SeedAudioTimelineSource = {
    path: 'assets/video/a.mp4', name: 'a.mp4', durationMs: 5000,
    clipId: 'clip-a', startMs: 12000, endMs: 17000, track: 2,
  };
  assert.deepEqual(seedAudioPlacement(source), { atMs: 12000, track: 2, sourceClipId: 'clip-a' });
  assert.deepEqual(seedAudioPlacement(null), {});
});

test('seed audio: timeline sources send their source in/out and scalar speed, never a stale URL anchor', () => {
  const source: SeedAudioTimelineSource = {
    path: 'assets/video/a.mp4', name: 'a.mp4', durationMs: 5000,
    clipId: 'clip-a', startMs: 12000, endMs: 17000, track: 2,
    sourceInMs: 10_000, sourceOutMs: 15_000, speed: 1.25,
  };
  const form = { ...emptySeedAudioForm(), text: 'hello', video: source.path, targetLanguage: 'fr' };
  for (const mode of ['dub', 'translate'] as const) {
    const args = seedAudioArgs(mode, form, 'timeline', source);
    assert.equal(args['video-start'], 10);
    assert.equal(args['video-end'], 15);
    assert.equal(args['video-speed'], 1.25);
  }
  assert.equal(seedAudioRunSource('dub', form, source)?.clipId, 'clip-a');
  assert.equal(seedAudioRunSource('dub', { ...form, videoUrl: 'https://example.com/a.mp4' }, source), null);
  assert.equal(seedAudioRunSource('dub', { ...form, video: 'assets/video/b.mp4' }, source), null);
  assert.equal(seedAudioRunSource('text', form, source), null);
  const byUrl = seedAudioArgs('dub', { ...form, videoUrl: 'https://example.com/a.mp4' }, 'timeline', source);
  assert.equal('video-start' in byUrl, false);
  assert.equal('video-end' in byUrl, false);
  assert.equal('video-speed' in byUrl, false);
});

test('seed audio: dub and translate require a real video source', () => {
  const form = emptySeedAudioForm();
  assert.equal(seedAudioReady('dub', { ...form, text: 'hello' }, '/project', true), false);
  assert.equal(seedAudioReady('translate', form, '/project', true), false);
  assert.equal(seedAudioReady('dub', { ...form, text: 'hello', video: 'assets/video/a.mp4' }, '/project', true), true);
  assert.equal(seedAudioReady('translate', { ...form, videoUrl: 'https://example.com/a.mp4' }, '/project', true), true);
  assert.equal(seedAudioReady('text', { ...form, text: 'hello', video: 'assets/video/a.mp4' }, '/project', true), true);
});

test('seed audio: each output path tracks its own backfill state', () => {
  const first = seedAudioBackfillPaths([], 'a.wav');
  const both = seedAudioBackfillPaths(first, 'b.wav');
  assert.deepEqual(first, ['a.wav']);
  assert.deepEqual(both, ['a.wav', 'b.wav']);
  assert.deepEqual(seedAudioBackfillPaths(both, 'a.wav'), both);
});

test('seed audio: insertion is single-flight and only an explicit true counts as success', async () => {
  const inFlight = new Set<string>();
  const inserted = new Set<string>();
  let release!: (value: boolean) => void;
  let calls = 0;
  const pending = new Promise<boolean>((done) => { release = done; });
  const onAdd = () => { calls += 1; return pending; };
  const first = insertSeedAudioOnce(inFlight, inserted, 'a.wav', onAdd, 2000, { atMs: 1000 });
  const duplicate = insertSeedAudioOnce(inFlight, inserted, 'a.wav', onAdd, 2000, { atMs: 1000 });
  assert.equal(await duplicate, false);
  assert.equal(calls, 1);
  release(true);
  assert.equal(await first, true);
  assert.equal(await insertSeedAudioOnce(inFlight, inserted, 'a.wav', onAdd, 2000, {}), false);
  assert.equal(calls, 1);
  assert.equal(await insertSeedAudioOnce(inFlight, inserted, 'b.wav', () => undefined, undefined, {}), false);
  assert.equal(await insertSeedAudioOnce(inFlight, inserted, 'c.wav', () => { throw new Error('no'); }, undefined, {}), false);
  assert.equal(await insertSeedAudioOnce(inFlight, inserted, 'd.wav', undefined, undefined, {}), false);
});

test('seed audio: a receipt says where the audio and subtitles landed', () => {
  assert.deepEqual(receiptPaths([{ src: 'assets/audio/seed-audio/a.wav', dur: 3.2 }, { nope: 1 }, null]),
    [{ path: 'assets/audio/seed-audio/a.wav', dur: 3.2 }]);
  assert.deepEqual(receiptPaths(undefined), []);
});
