import assert from 'node:assert/strict';
import test from 'node:test';
import {
  audioGenCall, audioGenMade, AUDIO_GEN_UNHONOURED, AUDIO_GEN_VERB, MUSIC_MAX_SEC, SFX_MAX_SEC,
} from './audio-gen-provider.ts';
import type { AudioGenMode } from './audio-node-meta.ts';

test('provider: every mode runs on a verb that exists, and the four are not all the same one', () => {
  const modes: AudioGenMode[] = ['generate', 'tts', 'dub', 'music'];
  assert.deepEqual(modes.map((mode) => AUDIO_GEN_VERB[mode]), ['sfx', 'tts', 'seed-audio', 'music']);
  /* the panel would be a shell if they all went to one verb that cannot do what the others ask for */
  assert.equal(new Set(modes.map((mode) => AUDIO_GEN_VERB[mode])).size, 4);
  for (const mode of modes) assert.ok(AUDIO_GEN_UNHONOURED[mode], `${mode} says what its verb cannot take`);
});

test('provider: the sound effect goes to sfx with the prompt and the seconds it will take', () => {
  const call = audioGenCall('generate', { prompt: 'rain on a roof', duration: 8, sampleRate: 48000 }, 'task-1');
  assert.equal(call.verb, 'sfx');
  assert.deepEqual(call.args, { out: 'task-1', prompt: 'rain on a roof', sec: '8' });
});

test('provider: a sound longer than sfx will ask for is cut to what it will take', () => {
  /* the panel's dial now stops at 22 s too; a request that still goes over is cut to what sfx will take */
  assert.equal(audioGenCall('generate', { prompt: 'x', duration: 60 }, 'o').args.sec, String(SFX_MAX_SEC));
  assert.equal(audioGenCall('generate', { prompt: 'x', duration: 0.1 }, 'o').args.sec, '0.5');
});

/**
 * `openfilm get` reads its options the way a command line gives them: a value that is not a string is refused
 * (`--sec needs a value`). The first real run sent `sec: 3` and every sound effect was refused by the server.
 */
test('provider: every value a verb is given is text, or the flag itself', () => {
  const calls = [
    audioGenCall('generate', { prompt: 'rain', duration: 2.5, referenceAudio: 'assets/audio/ref.wav' }, 'o'),
    audioGenCall('tts', { text: ['one', 'two'], voiceId: 'v-1' }, 'o'),
    audioGenCall('dub', { segments: [{ text: 'hi', start: 0, end: 1 }], sampleRate: 48000 }, 'o'),
    audioGenCall('music', { genre: 'pop', duration: 30, withVocals: false }, 'o'),
  ];
  for (const call of calls) {
    for (const [name, value] of Object.entries(call.args)) {
      assert.ok(typeof value === 'string' || value === true, `${call.verb} --${name} is ${typeof value}, not text`);
    }
  }
  assert.equal(audioGenCall('dub', { segments: [], sampleRate: 48000 }, 'o').args['sample-rate'], '48000');
});

test('provider: a reference sound makes the effect a clone of it', () => {
  const call = audioGenCall('generate', { prompt: 'x', duration: 3, referenceAudio: 'assets/audio/ref.wav' }, 'o');
  assert.equal(call.args.source, 'assets/audio/ref.wav');
  assert.equal(call.args.mode, 'clone');
});

test('provider: the read-aloud goes to tts with its paragraphs joined and the voice it picked', () => {
  const call = audioGenCall('tts', { text: ['one', 'two'], voiceId: 'v-1', speed: 1.2 }, 'task-2');
  assert.equal(call.verb, 'tts');
  assert.deepEqual(call.args, { out: 'task-2', text: 'one\ntwo', voice: 'v-1' });
});

test('provider: dubbing becomes a Seed Audio script whose lines carry their own times', () => {
  const call = audioGenCall('dub', {
    segments: [{ text: 'first', start: 0, end: 1.5 }, { text: 'say "hi"', start: 2, end: 3.25 }],
    voiceId: 'v-2', align: true, sampleRate: 44100,
  }, 'task-3');
  assert.equal(call.verb, 'seed-audio');
  assert.equal(call.args.mode, 'text');
  assert.equal(call.args.text, '[0.00s:1.50s]"first"\n[2.00s:3.25s]"say \'hi\'"');
  assert.equal(call.args['sample-rate'], '44100');
  /* Seed Audio's text mode has no voice argument: the form's voice is one of the dials it says it cannot take */
  assert.ok(AUDIO_GEN_UNHONOURED.dub.includes('voiceId'));
});

test('provider: music says its BPM and key in the words, and asks for no vocals when the form says so', () => {
  const call = audioGenCall('music', {
    genre: 'lo-fi', mood: 'calm', bpm: 84, key: 'A minor', duration: 30, withDrums: false, withVocals: false,
  }, 'task-4');
  assert.equal(call.verb, 'music');
  assert.equal(call.args.prompt, 'lo-fi, calm, 84 BPM, A minor, no drums');
  assert.equal(call.args.style, 'lo-fi');
  assert.equal(call.args.instrumental, true);
  assert.equal(call.args.sec, '30');
});

test('provider: music with vocals asks for none of the instrumental switch', () => {
  const call = audioGenCall('music', { genre: 'pop', duration: 180, withVocals: true }, 'o');
  assert.equal(call.args.instrumental, undefined);
  assert.equal(call.args.sec, '180');
  assert.ok(MUSIC_MAX_SEC >= 180, 'the panel\'s longest music is inside what the verb takes');
});

test('provider: SeedAudio music passes its seed through, as text like every other value', () => {
  const call = audioGenCall('music', { genre: 'pop', duration: 30, seed: 7 }, 'o');
  assert.equal(call.args.seed, '7');
  const none = audioGenCall('music', { genre: 'pop', duration: 30 }, 'o');
  assert.equal(none.args.seed, undefined);
});

test('provider: a receipt is read whichever way its provider says it', () => {
  assert.deepEqual(audioGenMade({ provider: 'openai', src: 'assets/audio/vo/a.wav', dur: 2.5 }), { path: 'assets/audio/vo/a.wav', dur: 2.5 });
  assert.deepEqual(audioGenMade({ audios: [{ src: 'assets/audio/seed-audio/b.wav', dur: 4 }] }), { path: 'assets/audio/seed-audio/b.wav', dur: 4 });
  assert.deepEqual(audioGenMade({ takes: [{ src: 'assets/audio/music/c.mp3', dur: 30 }] }), { path: 'assets/audio/music/c.mp3', dur: 30 });
  assert.deepEqual(audioGenMade({ clips: [{ src: 'assets/audio/sfx/d.wav' }] }), { path: 'assets/audio/sfx/d.wav' });
});

test('provider: a receipt that says nothing about a sound is not one', () => {
  assert.equal(audioGenMade(null), null);
  assert.equal(audioGenMade({}), null);
  assert.equal(audioGenMade({ src: '' }), null);
  assert.equal(audioGenMade({ audios: [] }), null);
  assert.equal(audioGenMade({ voices: [{ voiceId: 'v' }] }), null);
});
