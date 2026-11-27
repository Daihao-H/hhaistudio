import assert from 'node:assert/strict';
import test from 'node:test';
import type { ClipTimeRemap } from '@/api';
import { applyTimeRemapPreview } from './time-remap-preview.ts';

const remap: ClipTimeRemap = {
  clipId: 'clip-a', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
  keyframes: [
    { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'end', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
  ],
};

const film = {
  tracks: [
    { clips: [{ id: 'clip-a', at: 1, dur: 4, src: 'assets/a.mp4' }, { id: 'clip-b', at: 5 }] },
    { clips: [{ id: 'clip-c', at: 0 }] },
  ],
} as Parameters<typeof applyTimeRemapPreview>[0];

test('time remap preview patches only the addressed clip without mutating the film', () => {
  const next = applyTimeRemapPreview(film, 'film.html#0.0', remap);
  assert.equal(next.tracks[0].clips[0].timeRemap, remap);
  assert.equal(next.tracks[0].clips[1].timeRemap, undefined);
  assert.equal(next.tracks[1].clips[0].timeRemap, undefined);
  assert.notEqual(next.tracks, film.tracks);
  assert.notEqual(next.tracks[0], film.tracks[0]);
  assert.equal(film.tracks[0].clips[0].timeRemap, undefined);
});

test('time remap preview clearing removes only the addressed remap', () => {
  const withRemap = applyTimeRemapPreview(film, 'film.html#0.0', remap);
  const next = applyTimeRemapPreview(withRemap, 'film.html#0.0', null);
  assert.equal(next.tracks[0].clips[0].timeRemap, undefined);
  assert.equal(next.tracks[0].clips[1], withRemap.tracks[0].clips[1]);
});

test('time remap preview ignores an invalid location', () => {
  assert.equal(applyTimeRemapPreview(film, 'film.html#9.9', remap), film);
  assert.equal(applyTimeRemapPreview(film, 'not-a-location', remap), film);
});
