import assert from 'node:assert/strict';
import test from 'node:test';
import { audioMetaFor, withAudioMetaOps } from './audio-gen-place.ts';
import { audioMetaAttrs, parseAudioMeta, type AudioOrigin } from './audio-node-meta.ts';
import { audioClipJumpIntent } from './audio-jump.ts';
import { filmShape } from '../film-shape.ts';
import { layoutTracks } from '../timeline-layout.ts';
import type { Op } from '../../api.ts';

test('place: every clip a plan inserts is born with the record, and keeps the attributes it already had', () => {
  const ops: Op[] = [
    { op: 'insert', clip: { src: 'assets/audio/sfx/a.wav', attrs: { 'data-link': 'L1' } }, at: 1.5, track: 2 },
    { op: 'insert', clip: { src: 'assets/audio/sfx/b.wav' }, at: 3 },
    { op: 'remove', clip: 'old' },
  ];
  const meta = audioMetaFor('audio-3', { mode: 'generate', model: 'm', params: null });
  const out = withAudioMetaOps(ops, meta);
  const first = out[0] as Extract<Op, { op: 'insert' }>;
  const second = out[1] as Extract<Op, { op: 'insert' }>;
  assert.equal(meta.source, 'seedaudio');
  assert.equal(first.clip?.attrs?.['data-link'], 'L1', 'what the clip already carried is kept');
  assert.ok(first.clip?.attrs?.['data-audio'], 'and the record is added');
  assert.ok(second.clip?.attrs?.['data-audio']);
  assert.equal(out[2].op, 'remove', 'an operation that inserts nothing is left alone');
  assert.deepEqual(ops[0].clip?.attrs, { 'data-link': 'L1' }, 'the plan itself is not changed');
});

test('place: a clip with no record or malformed record yields no origin', () => {
  assert.equal(parseAudioMeta({}), null);
  assert.equal(parseAudioMeta({ 'data-audio': 'not json' }), null);
  assert.equal(parseAudioMeta({ 'data-audio': JSON.stringify({ id: 'x' }) }), null, 'a record without a source is not one');
});

test('double-click live chain: clip attrs -> filmShape -> layoutTracks -> parseAudioMeta -> workbench jump intent', () => {
  const origin: AudioOrigin = { mode: 'generate', model: 'local/stable-audio-3-small-sfx', prompt: 'rain on a roof', params: { prompt: 'rain on a roof', duration: 3 } };
  const doc = {
    stage: { w: 1280, h: 720 },
    tracks: [{ clips: [{ id: 'made', src: 'assets/audio/sfx/audio-9.wav', at: 0, time: [0, 2], attrs: audioMetaAttrs(audioMetaFor('audio-9', origin)) }] }],
  } as unknown as Parameters<typeof filmShape>[0];
  const block = layoutTracks(filmShape(doc, [])).flatMap((row) => row.blocks).find((one) => one.clipId === 'made');
  assert.ok(block, 'the sound is a block on the timeline');
  const read = parseAudioMeta(block.attrs);
  assert.ok(read?.origin, 'the timeline block carries the record film.html kept');
  assert.equal(read.id, 'audio-9');
  assert.deepEqual(audioClipJumpIntent(read.origin), { target: 'sfx', prompt: 'rain on a roof' });
});

test('legacy literal schema round-trip: music/dub origins without top-level prompt still prefill the right workbench', () => {
  /* 老弹窗落盘的真实字段形状（不经过任何 builder 生成，直接钉死磁盘/属性里的 JSON 结构） */
  const legacyMusic: AudioOrigin = {
    mode: 'music', model: 'doubao-seed-audio-1-5',
    params: { genre: '轻快钢琴', mood: '温暖', bpm: 96, key: 'C major', duration: 30, structure: ['intro', 'chorus'], withDrums: true, withVocals: false, autoMix: true },
  };
  const legacyDub: AudioOrigin = {
    mode: 'dub', model: 'doubao-seed-audio-1-5', voiceId: 'voice-9',
    params: { segments: [{ text: '重来一次', start: 0, end: 2.5 }, { text: '第二句', start: 2.7, end: 5.65 }], voiceId: 'voice-9', align: true, source: 'selection', segmentation: 'subtitle', original: 'keep' },
  };
  const roundTrip = (origin: AudioOrigin) => {
    const ops = withAudioMetaOps([{ op: 'insert', clip: { src: 'a.wav' } }], audioMetaFor('audio-legacy', origin));
    const parsed = parseAudioMeta((ops[0] as Extract<Op, { op: 'insert' }>).clip!.attrs);
    assert.ok(parsed?.origin);
    return parsed.origin!;
  };

  const music = roundTrip(legacyMusic);
  assert.equal(music.prompt, undefined);
  assert.deepEqual(audioClipJumpIntent(music), { target: 'music', prompt: '轻快钢琴, 温暖, C major, 96 BPM, intro / chorus' });

  const dub = roundTrip(legacyDub);
  assert.equal(dub.prompt, undefined);
  assert.deepEqual(audioClipJumpIntent(dub, { videoPath: 'video/cut.mp4' }), {
    target: 'seed-audio', seedMode: 'dub', prompt: '[0s:2.5s]“重来一次” [2.7s:5.65s]“第二句”', video: 'video/cut.mp4',
  });
});
