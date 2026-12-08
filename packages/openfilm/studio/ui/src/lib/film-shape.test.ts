import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmShape, spanShows, type ClipSpan } from './film-shape.ts';
import { layoutTracks } from './timeline-layout.ts';
import type { FilmDoc } from './film.ts';
import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';

const timeRemap: ClipTimeRemap = {
  clipId: '', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
  keyframes: [
    { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'middle', outTime: 2, srcTime: 1, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'end', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
  ],
};

/* a clip that plays to its file's end says no length in film.html: the timeline draws it from the file's probed length
   until the preview places it (a split's second half, a drop), so it shows at once */

const doc = (clips: Record<string, unknown>[]) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips }] }) as unknown as FilmDoc;
const blocks = (film: FilmDoc, spans: ClipSpan[], media = new Map<string, { audio?: boolean; duration?: number }>()) =>
  layoutTracks(filmShape(film, spans, media)).flatMap((row) => row.blocks.map((b) => [b.clipId, b.startMs, b.endMs, b.sourceDurMs ?? null]));

test('a clip to the end of its file, not placed by the preview yet, is drawn from the file\'s probed length', () => {
  /* ⌘B at 5 s in a clip of a 10 s file: its first half is placed, its second half not yet */
  const film = doc([
    { src: 'assets/a.mp4', id: 'a', time: [2, 5] },
    { src: 'assets/a.mp4', id: 'a-2', at: 3, time: [5] },
    { src: 'assets/a.mp4', id: 'slow', at: 8, speed: 0.5 },
  ]);
  const spans: ClipSpan[] = [{ id: 'a', src: 'assets/a.mp4', at: 0, end: 3, native: 10 }];
  assert.deepEqual(blocks(film, spans), [['a', 0, 3000, 10_000]], 'without a probe the second half waits for the preview');
  const media = new Map([['assets/a.mp4', { audio: false, duration: 10 }]]);
  assert.deepEqual(blocks(film, spans, media), [
    ['a', 0, 3000, 10_000],
    ['a-2', 3000, 8000, 10_000],
    ['slow', 8000, 28_000, 10_000],
  ]);
});

test('where the preview placed a clip, its span stands; a still keeps the length film.html gives it', () => {
  const film = doc([
    { src: 'assets/a.mp4', id: 'a' },
    { src: 'assets/logo.png', id: 'logo', at: 9, time: [0, 2] },
  ]);
  const media = new Map([['assets/a.mp4', { duration: 10 }], ['assets/logo.png', { duration: 40 }]]);
  const spans: ClipSpan[] = [{ id: 'a', src: 'assets/a.mp4', at: 0, end: 9, native: 9 }];
  assert.deepEqual(blocks(film, spans, media).map((b) => b.slice(0, 3)), [['a', 0, 9000], ['logo', 9000, 11_000]]);
});

test('a speed curve reaches timeline blocks with its source trim and first rate', () => {
  const speedCurve = [{ at: 0, speed: 1 }, { at: 1.5, speed: 3 }];
  const film = doc([
    { src: 'assets/a.mp4', id: 'a', time: [1, 2.5], speed: 9, speedCurve },
    { src: 'assets/voice.wav', id: 'voice', time: [0, 2.5], speedCurve },
  ]);
  const shaped = filmShape(film, [], new Map([['assets/a.mp4', { duration: 4 }], ['assets/voice.wav', { duration: 4 }]]));
  assert.deepEqual(shaped.videos[0].speedCurve, speedCurve);
  assert.equal(shaped.videos[0].speed, 1);
  assert.equal(shaped.videos[0].trimTo, 2500);
  assert.equal(shaped.videos[0].inMs, 1000);
  assert.deepEqual(shaped.sounds[0].speedCurve, speedCurve);
  assert.equal(shaped.sounds[0].trimTo, 2500);
  const blocks = layoutTracks(shaped).flatMap((row) => row.blocks);
  assert.deepEqual(blocks.find((block) => block.kind === 'video')?.speedCurve, speedCurve);
  assert.equal(blocks.find((block) => block.kind === 'video')?.trimTo, 2500);
  assert.equal(blocks.find((block) => block.kind === 'video')?.speed, 1);
});

test('ordered clip audio processors reach sound-bearing timeline blocks', () => {
  const audioFx = [
    { type: 'eq', params: { bands: [{ type: 'peaking', freq: 1000, q: 1, gainDb: 3 }] } },
    { type: 'limiter', params: { ceilingDb: -1, releaseMs: 60 } },
  ];
  const film = doc([
    { src: 'assets/voice.wav', id: 'voice', time: [0, 2], audioFx },
    { src: 'assets/a.mp4', id: 'video', at: 2, time: [0, 2], audioFx },
    { src: 'assets/logo.png', id: 'logo', at: 4, time: [0, 2] },
  ]);
  const shaped = filmShape(film, [], new Map([
    ['assets/voice.wav', { audio: true, duration: 4 }],
    ['assets/a.mp4', { audio: true, duration: 4 }],
    ['assets/logo.png', { audio: false, duration: 4 }],
  ]));
  assert.deepEqual(shaped.sounds.map((sound) => sound.audioFx), [audioFx, audioFx]);
  const blocks = layoutTracks(shaped).flatMap((row) => row.blocks);
  assert.deepEqual(blocks.find((block) => block.kind === 'voice')?.audioFx, audioFx);
  assert.deepEqual(blocks.find((block) => block.kind === 'video')?.audioFx, audioFx);
  assert.equal(blocks.find((block) => block.kind === 'mg')?.audioFx, undefined);
});

test('an unplaced curved clip is drawn for the shared integrated duration', () => {
  const speedCurve = [{ at: 0, speed: 1 }, { at: 1.4, speed: 3 }];
  const film = doc([{ src: 'assets/a.mp4', id: 'a', at: 2, time: [1, 2.5], speedCurve }]);
  const [block] = layoutTracks(filmShape(film, [], new Map([['assets/a.mp4', { duration: 4 }]])))[0].blocks;
  assert.equal(block.startMs, 2000);
  assert.ok(Math.abs(block.endMs - block.startMs - (1.4 * Math.log(3) / 2 + 0.1 / 3) * 1000) < 1, String(block.endMs - block.startMs));
});

/* a layer selected on the picture lets go once the playhead leaves its clip (components/FilmStageSelect) */
test('a clip shows from its start up to, not including, its end', () => {
  const span = { at: 2, end: 6 };
  assert.equal(spanShows(span, 1990), false);
  assert.equal(spanShows(span, 2000), true);
  assert.equal(spanShows(span, 5999), true);
  assert.equal(spanShows(span, 6100), false);
  assert.equal(spanShows(span, 5160), true);
});

test('a video not probed yet may carry sound: the film is not known to be silent until every one has said', () => {
  const film = doc([{ src: 'assets/a.mp4', id: 'a', time: [0, 2] }, { src: 'assets/b.mp4', id: 'b', at: 2, time: [0, 2] }]);
  const spans: ClipSpan[] = [{ id: 'a', src: 'assets/a.mp4', at: 0, end: 2, native: 9 }, { id: 'b', src: 'assets/b.mp4', at: 2, end: 4, native: 9 }];
  assert.equal(filmShape(film, spans).unprobed, 2);
  assert.equal(filmShape(film, spans, new Map([['assets/a.mp4', { audio: false }]])).unprobed, 1);
  const both = filmShape(film, spans, new Map([['assets/a.mp4', { audio: false }], ['assets/b.mp4', { audio: true }]]));
  assert.equal(both.unprobed, undefined);
  assert.deepEqual(both.sounds.map((x) => x.src), ['assets/b.mp4']);
});

test('an unplaced time remap uses its output duration for guessed video and audio spans', () => {
  const film = doc([
    { src: 'assets/a.mp4', id: 'video', at: 2, time: [1, 5], timeRemap },
    { src: 'assets/voice.wav', id: 'voice', at: 6, time: [1, 5], timeRemap },
  ]);
  const shaped = filmShape(film, [], new Map([
    ['assets/a.mp4', { duration: 6 }],
    ['assets/voice.wav', { duration: 6 }],
  ]));
  assert.deepEqual([shaped.videos[0].startMs, shaped.videos[0].durMs], [2000, 4000]);
  assert.deepEqual([shaped.sounds[0].startMs, shaped.sounds[0].durMs], [6000, 4000]);
});

test('placed time remaps reach audio/video timeline blocks with their source trim intact', () => {
  const film = doc([
    { src: 'assets/a.mp4', id: 'video', at: 2, time: [1, 5], timeRemap },
    { src: 'assets/voice.wav', id: 'voice', at: 6, time: [1, 5], timeRemap },
  ]);
  const spans: ClipSpan[] = [
    { id: 'video', src: 'assets/a.mp4', at: 2, end: 6, native: 6 },
    { id: 'voice', src: 'assets/voice.wav', at: 6, end: 10, native: 6 },
  ];
  const shaped = filmShape(film, spans, new Map([
    ['assets/a.mp4', { duration: 6 }],
    ['assets/voice.wav', { duration: 6 }],
  ]));
  assert.deepEqual(shaped.videos[0].timeRemap, timeRemap);
  assert.deepEqual(shaped.sounds[0].timeRemap, timeRemap);
  assert.equal(shaped.videos[0].inMs, 1000);
  assert.equal(shaped.videos[0].trimTo, 5000);
  const blocks = layoutTracks(shaped).flatMap((row) => row.blocks);
  assert.deepEqual(blocks.find((block) => block.kind === 'video')?.timeRemap, timeRemap);
  assert.deepEqual(blocks.find((block) => block.kind === 'voice')?.timeRemap, timeRemap);
  assert.equal(blocks.find((block) => block.kind === 'voice')?.trimTo, 5000);
});

test('a video block carries the file’s own length, unrounded (Q-M3-⑪ L4-01)', () => {
  /* the player times a clip by the file’s real length; the block now hands that length over as it is, so the scopes
     time the clip by the very same number (the rounded one is a millisecond short and can refuse a speed curve the
     player plays) */
  const film = doc([{ src: 'assets/a.mp4', id: 'a' }]);
  const spans: ClipSpan[] = [{ id: 'a', src: 'assets/a.mp4', at: 0, end: 10.010667, native: 10.010667 }];
  const blocks = layoutTracks(filmShape(film, spans)).flatMap((row) => row.blocks);
  const video = blocks.find((block) => block.kind === 'video');
  assert.equal(video?.sourceDurMs, 10010, 'the rounded length, the way the repository rounds it');
  assert.equal(video?.nativeSec, 10.010667, 'the length as the player holds it');
});
