import assert from 'node:assert/strict';
import test from 'node:test';
import { audioMetaFor, dubSegmentsFor, newSoundTrackAt, withAudioMetaOps } from './audio-gen-place.ts';
import { audioMetaAttrs, parseAudioMeta, type AudioGenMode } from './audio-node-meta.ts';
import { applyOrigin, emptyForms } from './seed-audio-panel-store.ts';
import { originOf } from './seed-audio-request.ts';
import { filmShape } from '../film-shape.ts';
import { layoutTracks } from '../timeline-layout.ts';
import type { Op } from '../../api.ts';

/**
 * What the timeline does when a clip is double-clicked (components/Timeline.tsx): it reads the clip's
 * attributes, and the panel fills itself in from `origin`. This is that whole path, from the form that made
 * the sound to the form that comes back — the one that was impossible while nothing wrote the record.
 */
function doubleClickBackfill(mode: AudioGenMode, fill: (forms: ReturnType<typeof emptyForms>) => void) {
  const made = emptyForms();
  fill(made);
  const origin = originOf(mode, made, 'doubao-ark/doubao-seed-audio-1-5-261128');
  /* what the page writes on the clip it inserts */
  const attrs = audioMetaAttrs(audioMetaFor('audio-1', origin));
  /* what film.html keeps, and the timeline hands back on a double-click */
  const read = parseAudioMeta(attrs);
  assert.ok(read, 'the record survives being written as a clip attribute');
  assert.equal(read.id, 'audio-1');
  assert.equal(read.source, 'seedaudio');
  assert.ok(read.origin, 'the record says what made the clip');
  /* what the panel does with it */
  return applyOrigin(emptyForms(), read.origin);
}

test('backfill: a generated sound effect fills its own mode back in', () => {
  const forms = doubleClickBackfill('generate', (f) => {
    f.generate = { prompt: 'rain on a roof', negativePrompt: 'voices', duration: 12, clarity: 'clean', loop: true };
  });
  assert.equal(forms.generate.prompt, 'rain on a roof');
  assert.equal(forms.generate.negativePrompt, 'voices');
  assert.equal(forms.generate.duration, 12);
  assert.equal(forms.generate.loop, true);
  assert.equal(forms.generate.clarity, 'clean');
});

test('backfill: a read-aloud fills its text, voice and dials back in', () => {
  const forms = doubleClickBackfill('tts', (f) => {
    f.tts = { text: 'one\n\ntwo', voiceId: 'v-9', speed: 1.2, pitch: -2, pauseStrength: 0.8, autoCaptions: true };
  });
  assert.equal(forms.tts.text, 'one\n\ntwo');
  assert.equal(forms.tts.voiceId, 'v-9');
  assert.equal(forms.tts.speed, 1.2);
  assert.equal(forms.tts.pitch, -2);
  assert.equal(forms.tts.pauseStrength, 0.8);
  assert.equal(forms.tts.autoCaptions, true);
});

test('backfill: dubbing fills its pieces, its voice and its switches back in', () => {
  const forms = doubleClickBackfill('dub', (f) => {
    f.dub = { source: 'track', segmentation: 'punctuation', segments: [{ text: 'hi', start: 0, end: 1 }], voiceId: 'v-2', align: false, original: 'duck' };
  });
  assert.deepEqual(forms.dub.segments, [{ text: 'hi', start: 0, end: 1 }]);
  assert.equal(forms.dub.voiceId, 'v-2');
  assert.equal(forms.dub.align, false);
  assert.equal(forms.dub.source, 'track');
  assert.equal(forms.dub.segmentation, 'punctuation');
  assert.equal(forms.dub.original, 'duck');
});

test('backfill: music fills its genre, tempo and switches back in', () => {
  const forms = doubleClickBackfill('music', (f) => {
    f.music = { genre: 'lo-fi', mood: 'calm', bpm: 84, key: 'A minor', duration: 45, withDrums: false, withVocals: true, structure: ['intro', 'verse'], autoMix: false };
  });
  assert.equal(forms.music.genre, 'lo-fi');
  assert.equal(forms.music.mood, 'calm');
  assert.equal(forms.music.bpm, 84);
  assert.equal(forms.music.key, 'A minor');
  assert.equal(forms.music.duration, 45);
  assert.equal(forms.music.withDrums, false);
  assert.equal(forms.music.withVocals, true);
  assert.deepEqual(forms.music.structure, ['intro', 'verse']);
  assert.equal(forms.music.autoMix, false);
});

test('backfill: the mode the panel opens on is the mode the clip was made with', () => {
  const made = emptyForms();
  made.music = { ...made.music, genre: 'pop', duration: 20 };
  const read = parseAudioMeta(audioMetaAttrs(audioMetaFor('audio-2', originOf('music', made, 'm'))));
  assert.equal(read?.origin?.mode, 'music');
});

test('backfill: a clip with no record still opens the panel, just empty', () => {
  assert.equal(parseAudioMeta({}), null);
  assert.equal(parseAudioMeta({ 'data-audio': 'not json' }), null);
  assert.equal(parseAudioMeta({ 'data-audio': JSON.stringify({ id: 'x' }) }), null, 'a record without a source is not one');
});

test('place: every clip a plan inserts is born with the record, and keeps the attributes it already had', () => {
  const ops: Op[] = [
    { op: 'insert', clip: { src: 'assets/audio/sfx/a.wav', attrs: { 'data-link': 'L1' } }, at: 1.5, track: 2 },
    { op: 'insert', clip: { src: 'assets/audio/sfx/b.wav' }, at: 3 },
    { op: 'remove', clip: 'old' },
  ];
  const out = withAudioMetaOps(ops, audioMetaFor('audio-3', { mode: 'generate', model: 'm', params: null }));
  const first = out[0] as Extract<Op, { op: 'insert' }>;
  const second = out[1] as Extract<Op, { op: 'insert' }>;
  assert.equal(first.clip?.attrs?.['data-link'], 'L1', 'what the clip already carried is kept');
  assert.ok(first.clip?.attrs?.['data-audio'], 'and the record is added');
  assert.ok(second.clip?.attrs?.['data-audio']);
  assert.equal(out[2].op, 'remove', 'an operation that inserts nothing is left alone');
  assert.deepEqual(ops[0].clip?.attrs, { 'data-link': 'L1' }, 'the plan itself is not changed');
});

test('place: the record written on the clip reads back as the same record', () => {
  const meta = audioMetaFor('audio-4', { mode: 'tts', model: 'm', prompt: 'hi', voiceId: 'v', params: { text: 'hi' } });
  const ops = withAudioMetaOps([{ op: 'insert', clip: { src: 'x.wav' } }], meta);
  const clip = (ops[0] as Extract<Op, { op: 'insert' }>).clip;
  assert.deepEqual(parseAudioMeta(clip?.attrs), meta);
});

test('place: a new sound track opens right below the last one there is', () => {
  assert.equal(newSoundTrackAt([{ index: 0, role: 'video' }, { index: 1, role: 'audio' }, { index: 2, role: 'audio' }]), 3);
  assert.equal(newSoundTrackAt([{ index: 0, role: 'video' }]), 1, 'no sound track yet: below the last track of any kind');
  assert.equal(newSoundTrackAt([]), 0, 'no track at all: at the top');
  assert.equal(newSoundTrackAt([{ index: 3, role: 'audio' }, { index: 1, role: 'video' }]), 4);
});

/**
 * The record has to reach the block the timeline hands to a double-click, not only film.html. The first version of
 * this passed while feeding the attributes straight to `parseAudioMeta`, and the real timeline gave an audio block
 * no attributes at all (`filmShape` kept them for pages and footage only) — so a made sound opened an empty panel.
 * This walks the whole way: film.html's clip → filmShape → layoutTracks → the block → the panel's form.
 */
test('backfill: the timeline hands an audio clip\'s own record back on a double-click', () => {
  const made = emptyForms();
  made.generate = { ...made.generate, prompt: 'rain on a roof', duration: 3 };
  const origin = originOf('generate', made, 'local/stable-audio-3-small-sfx');
  const doc = {
    stage: { w: 1280, h: 720 },
    tracks: [{ clips: [{ id: 'made', src: 'assets/audio/sfx/audio-9.wav', at: 0, time: [0, 2], attrs: audioMetaAttrs(audioMetaFor('audio-9', origin)) }] }],
  } as unknown as Parameters<typeof filmShape>[0];
  const block = layoutTracks(filmShape(doc, [])).flatMap((row) => row.blocks).find((one) => one.clipId === 'made');
  assert.ok(block, 'the sound is a block on the timeline');
  const read = parseAudioMeta(block.attrs);
  assert.ok(read, 'the block carries the record film.html kept');
  assert.equal(read.id, 'audio-9');
  assert.equal(read.origin?.mode, 'generate');
  assert.equal(applyOrigin(emptyForms(), read.origin!).generate.prompt, 'rain on a roof');
});

const cues = [
  { text: 'before', start: 0, end: 1 },
  { text: 'straddles the cut', start: 1.5, end: 2.5 },
  { text: 'inside', start: 3, end: 4 },
  { text: 'after', start: 6, end: 7 },
];

test('dubbing: the whole track is every cue that has text and a length', () => {
  assert.deepEqual(dubSegmentsFor(cues, 'track', null), [
    { text: 'before', start: 0, end: 1 },
    { text: 'straddles the cut', start: 1.5, end: 2.5 },
    { text: 'inside', start: 3, end: 4 },
    { text: 'after', start: 6, end: 7 },
  ]);
  assert.deepEqual(dubSegmentsFor(cues, 'track', { startMs: 2000, endMs: 4000 }), dubSegmentsFor(cues, 'track', null), 'the whole track ignores the clip');
});

test('dubbing: only the selected clip keeps the cues that overlap it, including one straddling the cut', () => {
  assert.deepEqual(dubSegmentsFor(cues, 'selection', { startMs: 2000, endMs: 4000 }), [
    { text: 'straddles the cut', start: 1.5, end: 2.5 },
    { text: 'inside', start: 3, end: 4 },
  ]);
});

test('dubbing: with no clip to read inside, only the selected clip is still every cue', () => {
  assert.deepEqual(dubSegmentsFor(cues, 'selection', null), dubSegmentsFor(cues, 'track', null));
});

test('dubbing: a cue with no text or no length is not a piece', () => {
  const bad = [...cues, { text: '', start: 8, end: 9 }, { text: 'no length', start: 10, end: 10 }];
  assert.equal(dubSegmentsFor(bad, 'track', null).length, cues.length);
});

test('dubbing: a clip that holds no caption gives no piece', () => {
  assert.deepEqual(dubSegmentsFor(cues, 'selection', { startMs: 4500, endMs: 5500 }), []);
});
