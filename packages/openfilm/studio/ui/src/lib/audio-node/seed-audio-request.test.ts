import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRequest, DUB_MAX_SPEEDUP, dubOverflows, dubSegmentsOf, dubSpeedup, dubStretch, originOf, ttsEstimateSeconds, ttsParagraphs,
} from './seed-audio-request.ts';
import { emptyForms } from './seed-audio-panel-store.ts';

const smart = (over = {}) => ({ polish: false, denoise: false, referenceAudio: null, saveToLibrary: false, ...over });

test('request: the read-aloud box is one entry per paragraph, blank lines between', () => {
  assert.deepEqual(ttsParagraphs('one\n\ntwo\n\n\nthree'), ['one', 'two', 'three']);
  assert.deepEqual(ttsParagraphs('  \n \n '), []);
  assert.deepEqual(ttsParagraphs('single line'), ['single line']);
  assert.deepEqual(ttsParagraphs('a\nb'), ['a\nb'], 'a single newline is not a paragraph break');
});

test('request: the read-aloud estimate follows the text and the speed', () => {
  assert.equal(ttsEstimateSeconds('', 1), 0);
  assert.ok(ttsEstimateSeconds('一二三四五六七八九', 1) > 0);
  const slow = ttsEstimateSeconds('一二三四五六七八九', 0.5);
  const fast = ttsEstimateSeconds('一二三四五六七八九', 2);
  assert.ok(slow > fast, 'a slower speed takes longer');
  assert.equal(ttsEstimateSeconds('一二三', 0), 0);
});

test('request: caption cues become dubbing pieces, and a cue without text or length is left out', () => {
  const segments = dubSegmentsOf([
    { text: ' 第一句 ', start: 0, end: 1.5 },
    { text: '', start: 2, end: 3 },
    { text: 'no end', start: 4, end: 4 },
    { text: 'backwards', start: 6, end: 5 },
    { text: '第二句', start: 3, end: 4.2 },
  ]);
  assert.deepEqual(segments, [
    { text: '第一句', start: 0, end: 1.5 },
    { text: '第二句', start: 3, end: 4.2 },
  ]);
});

test('request: a piece that runs longer than its slot is sped up, but only so far', () => {
  assert.equal(dubSpeedup(1, 1), 1, 'a piece that fits is left alone');
  assert.equal(dubSpeedup(0.5, 1), 1, 'a short piece is not slowed down');
  assert.equal(dubSpeedup(1.1, 1), 1.1);
  assert.equal(dubSpeedup(2, 1), DUB_MAX_SPEEDUP, 'never faster than 1.15×');
  assert.equal(dubSpeedup(0, 1), 1);
  assert.equal(dubSpeedup(1, 0), 1);
});

test('request: a piece too long to fit even at full speed is said to overflow', () => {
  assert.equal(dubOverflows(1.1, 1), false);
  assert.equal(dubOverflows(1.15, 1), false);
  assert.equal(dubOverflows(1.16, 1), true);
  assert.equal(dubOverflows(0.5, 1), false);
  assert.equal(dubStretch({ text: 'x', start: 0, end: 1 }, 2), 2);
});

test('request: a generation is built from its own form and the shared parts', () => {
  const forms = emptyForms();
  forms.generate = { prompt: '  rain on a tin roof ', negativePrompt: ' voices ', duration: 12, clarity: 'clean', loop: true };
  const built = buildRequest({ mode: 'generate', forms, smart: smart(), sampleRate: 48000 });
  assert.ok('request' in built);
  assert.equal(built.mode, 'generate');
  assert.deepEqual(built.request, {
    prompt: 'rain on a tin roof', duration: 12, sampleRate: 48000, negativePrompt: 'voices', loop: true,
  });
  assert.equal(built.label, 'rain on a tin roof');
});

test('request: a reference sound is offered only when one was picked', () => {
  const forms = emptyForms();
  forms.generate.prompt = 'wind';
  const withRef = buildRequest({ mode: 'generate', forms, smart: smart({ referenceAudio: 'assets/ref.wav' }), sampleRate: 44100, referenceSeconds: 12 });
  assert.ok('request' in withRef);
  assert.equal((withRef.request as { referenceAudio?: string }).referenceAudio, 'assets/ref.wav');
  const without = buildRequest({ mode: 'generate', forms, smart: smart(), sampleRate: 44100 });
  assert.equal((without as { request: { referenceAudio?: string } }).request.referenceAudio, undefined);
});

test('request: a reference sound that is too long or the wrong kind stops the request before it is sent', () => {
  const forms = emptyForms();
  forms.generate.prompt = 'wind';
  const long = buildRequest({ mode: 'generate', forms, smart: smart({ referenceAudio: 'ref.wav' }), sampleRate: 44100, referenceSeconds: 45 });
  assert.ok('problem' in long);
  assert.match(long.problem, /30 秒/);
  const wrong = buildRequest({ mode: 'generate', forms, smart: smart({ referenceAudio: 'ref.aac' }), sampleRate: 44100, referenceSeconds: 5 });
  assert.ok('problem' in wrong);
  assert.match(wrong.problem, /wav、mp3 或 flac/);
});

test('request: a form that cannot make a request says why instead of sending one', () => {
  const forms = emptyForms();
  const empty = buildRequest({ mode: 'generate', forms, smart: smart(), sampleRate: 44100 });
  assert.ok('problem' in empty);
  assert.match(empty.problem, /声音/);

  forms.music.duration = 400;
  const longMusic = buildRequest({ mode: 'music', forms: { ...forms, music: { ...forms.music, genre: 'x', duration: 400 } }, smart: smart(), sampleRate: 44100 });
  assert.ok('problem' in longMusic);
  assert.match(longMusic.problem, /时长/);
});

test('request: the read-aloud sends its paragraphs and dials', () => {
  const forms = emptyForms();
  forms.tts = { text: 'one\n\ntwo', voiceId: 'v-1', speed: 1.2, pitch: -2, pauseStrength: 0.8, autoCaptions: true };
  const built = buildRequest({ mode: 'tts', forms, smart: smart(), sampleRate: 44100 });
  assert.ok('request' in built);
  assert.deepEqual(built.request, {
    text: ['one', 'two'], voiceId: 'v-1', sampleRate: 44100, speed: 1.2, pitch: -2, pauseStrength: 0.8,
  });
  assert.equal(built.label, 'one');
});

test('request: dubbing sends the pieces it has', () => {
  const forms = emptyForms();
  forms.dub = { source: 'selection', segmentation: 'subtitle', voiceId: 'v-2', align: true, original: 'duck', segments: [{ text: 'hi', start: 0, end: 1 }] };
  const built = buildRequest({ mode: 'dub', forms, smart: smart(), sampleRate: 48000 });
  assert.ok('request' in built);
  assert.deepEqual(built.request, { segments: [{ text: 'hi', start: 0, end: 1 }], voiceId: 'v-2', align: true, sampleRate: 48000 });
  assert.equal(built.label, '配音 1 段');
});

test('request: music sends what was filled in and leaves the rest out', () => {
  const forms = emptyForms();
  forms.music = { genre: 'lo-fi', mood: '', bpm: 84, key: 'Am', duration: 45, withDrums: false, withVocals: true, structure: ['intro', 'chorus'], autoMix: true };
  const built = buildRequest({ mode: 'music', forms, smart: smart(), sampleRate: 44100 });
  assert.ok('request' in built);
  assert.deepEqual(built.request, {
    genre: 'lo-fi', duration: 45, sampleRate: 44100, key: 'Am', bpm: 84, withDrums: false, withVocals: true, structure: ['intro', 'chorus'],
  });
  assert.equal(built.label, 'lo-fi · 84 BPM');
});

test('request: what a clip keeps is enough to fill its own mode back in', () => {
  const forms = emptyForms();
  forms.generate = { prompt: 'rain', negativePrompt: 'voices', duration: 12, clarity: 'clean', loop: true };
  const origin = originOf('generate', forms, 'seedaudio-1.5');
  assert.equal(origin.mode, 'generate');
  assert.equal(origin.model, 'seedaudio-1.5');
  assert.equal(origin.prompt, 'rain');
  assert.deepEqual(origin.params, { prompt: 'rain', negativePrompt: 'voices', duration: 12, loop: true, clarity: 'clean' });

  forms.tts = { text: 'hi', voiceId: 'v', speed: 1, pitch: 0, pauseStrength: 1, autoCaptions: true };
  assert.equal(originOf('tts', forms, 'm').voiceId, 'v');
  assert.equal(originOf('tts', forms, 'm').prompt, 'hi');

  forms.dub.segments = [{ text: 'x', start: 0, end: 1 }];
  assert.equal(originOf('dub', forms, 'm').voiceId, '');
  assert.deepEqual((originOf('dub', forms, 'm').params as { segments: unknown[] }).segments, [{ text: 'x', start: 0, end: 1 }]);

  assert.equal((originOf('music', forms, 'm').params as { genre: string }).genre, '');
});
