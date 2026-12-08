import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUDIO_META_ATTR, audioMetaAttrs, hasAnalysis, isReshaped, newAudioMeta, parseAudioMeta, withAudioMeta,
  type AudioNodeMeta,
} from './audio-node-meta.ts';

const full = (): AudioNodeMeta => ({
  id: 'clip-1',
  source: 'seedaudio',
  origin: { mode: 'music', model: 'seedaudio-1.5', prompt: 'a slow waltz', voiceId: 'v-1', params: { genre: 'waltz', bpm: 84 } },
  analysis: {
    transcript: [{ text: '你好', start: 0.1, end: 0.4 }],
    bpm: 84, beats: [0.5, 1.0], lufs: -14.2, silence: [[2, 3.5]], tags: ['music', 'calm'],
  },
  transform: { speed: 1.25, pitchLock: true, trim: [0.5, 4] },
  parentId: 'clip-0',
});

test('audio meta: a record survives being written as a clip attribute and read back', () => {
  assert.deepEqual(parseAudioMeta(audioMetaAttrs(full())), full());
});

test('audio meta: the attribute name is one the film keeps and none of the reserved ones', () => {
  assert.match(AUDIO_META_ATTR, /^data-[a-z0-9-]+$/);
  assert.ok(!['data-source', 'data-origin', 'data-eid'].includes(AUDIO_META_ATTR));
  assert.ok(!AUDIO_META_ATTR.startsWith('data-openfilm-'));
});

test('audio meta: a clip with no attribute, an empty one or broken JSON has no record', () => {
  assert.equal(parseAudioMeta(null), null);
  assert.equal(parseAudioMeta({}), null);
  assert.equal(parseAudioMeta({ [AUDIO_META_ATTR]: '' }), null);
  assert.equal(parseAudioMeta({ [AUDIO_META_ATTR]: '{not json' }), null);
  assert.equal(parseAudioMeta({ [AUDIO_META_ATTR]: 'null' }), null);
});

test('audio meta: a record without an id or with an unknown source is refused', () => {
  assert.equal(parseAudioMeta({ [AUDIO_META_ATTR]: JSON.stringify({ source: 'import' }) }), null);
  assert.equal(parseAudioMeta({ [AUDIO_META_ATTR]: JSON.stringify({ id: '', source: 'import' }) }), null);
  assert.equal(parseAudioMeta({ [AUDIO_META_ATTR]: JSON.stringify({ id: 'a', source: 'nonsense' }) }), null);
  assert.equal(parseAudioMeta({ [AUDIO_META_ATTR]: JSON.stringify({ id: 'a', source: 'import' }) })?.id, 'a');
});

test('audio meta: one malformed part is dropped and the rest of the record is kept', () => {
  const meta = parseAudioMeta({
    [AUDIO_META_ATTR]: JSON.stringify({
      id: 'a', source: 'stem',
      origin: { mode: 'nope', model: 'x' },
      analysis: { bpm: 90, beats: [1, 'x'], silence: [[1, 2]], transcript: [{ text: 'hi', start: 0, end: 1 }, { text: 'bad' }] },
      transform: { speed: 0 },
    }),
  });
  assert.equal(meta?.id, 'a');
  assert.equal(meta?.origin, undefined, 'an origin of an unknown mode is not a record of how it was made');
  assert.equal(meta?.analysis?.bpm, 90);
  assert.equal(meta?.analysis?.beats, undefined, 'a beat list with a non-number in it is not kept');
  assert.deepEqual(meta?.analysis?.silence, [[1, 2]]);
  assert.equal(meta?.analysis?.transcript, undefined, 'a transcript missing a time is not kept');
  assert.equal(meta?.transform, undefined, 'a speed of zero is not a speed');
});

test('audio meta: an origin needs its mode and model, and keeps only the strings it was given', () => {
  const meta = parseAudioMeta({
    [AUDIO_META_ATTR]: JSON.stringify({ id: 'a', source: 'seedaudio', origin: { mode: 'tts', model: 'm', params: { x: 1 } } }),
  });
  assert.deepEqual(meta?.origin, { mode: 'tts', model: 'm', params: { x: 1 } });
  const bare = parseAudioMeta({
    [AUDIO_META_ATTR]: JSON.stringify({ id: 'a', source: 'seedaudio', origin: { mode: 'tts', model: 'm' } }),
  });
  assert.deepEqual(bare?.origin?.params, null, 'no params is said as null, not left out');
  assert.equal(bare?.origin?.prompt, undefined);
});

test('audio meta: a record with no analysis is not one with an empty analysis', () => {
  const meta = parseAudioMeta({ [AUDIO_META_ATTR]: JSON.stringify({ id: 'a', source: 'import', analysis: {} }) });
  assert.equal(meta?.analysis, undefined);
});

test('audio meta: changing one part leaves the rest as it was', () => {
  const base = full();
  const next = withAudioMeta(base, 'clip-1', 'seedaudio', (meta) => ({ ...meta, transform: { speed: 2, pitchLock: false } }));
  assert.equal(next.transform?.speed, 2);
  assert.deepEqual(next.analysis, base.analysis);
  assert.deepEqual(next.origin, base.origin);
});

test('audio meta: a clip with no record gets one when it is first changed', () => {
  const next = withAudioMeta(null, 'clip-9', 'stem', (meta) => ({ ...meta, parentId: 'clip-8' }));
  assert.deepEqual(next, { id: 'clip-9', source: 'stem', parentId: 'clip-8' });
});

test('audio meta: a new record has only what a new clip knows', () => {
  assert.deepEqual(newAudioMeta('clip-2', 'import'), { id: 'clip-2', source: 'import' });
});

test('audio meta: reshaping and having been analysed are told apart', () => {
  assert.equal(isReshaped(null), false);
  assert.equal(isReshaped(newAudioMeta('a', 'import')), false);
  assert.equal(isReshaped({ ...newAudioMeta('a', 'import'), transform: { speed: 1, pitchLock: false } }), false);
  assert.equal(isReshaped({ ...newAudioMeta('a', 'import'), transform: { speed: 1.5, pitchLock: false } }), true);
  assert.equal(isReshaped({ ...newAudioMeta('a', 'import'), transform: { speed: 1, pitchLock: true } }), true);
  assert.equal(isReshaped({ ...newAudioMeta('a', 'import'), transform: { speed: 1, pitchLock: false, trim: [0, 1] } }), true);

  assert.equal(hasAnalysis(null), false);
  assert.equal(hasAnalysis({ ...newAudioMeta('a', 'import'), analysis: {} }), false);
  assert.equal(hasAnalysis({ ...newAudioMeta('a', 'import'), analysis: { lufs: -14 } }), true);
  /* an empty list is an answer: the pass ran and found none, so the sound is not analysed again for it */
  assert.equal(hasAnalysis({ ...newAudioMeta('a', 'import'), analysis: { silence: [] } }), true);
  assert.equal(hasAnalysis({ ...newAudioMeta('a', 'import'), analysis: { tags: [] } }), true);
});

test('audio meta: what is written is JSON with double quotes, which the film writes in single quotes', () => {
  const raw = audioMetaAttrs(full())[AUDIO_META_ATTR];
  assert.ok(raw.includes('"id"'), 'the attribute carries JSON');
  assert.ok(!raw.includes("'"), 'nothing in the JSON needs escaping for a single-quoted attribute');
});
