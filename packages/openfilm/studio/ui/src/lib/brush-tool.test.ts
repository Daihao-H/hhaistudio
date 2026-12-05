import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brushResourceOf, brushStroke } from './brush-tool.ts';
import type { TimelineBlock } from './timeline-layout.ts';

const block = (more: Partial<TimelineBlock>): TimelineBlock => ({
  id: 'b', title: 'clip', startMs: 1000, endMs: 3000, kind: 'video', src: 'assets/video.mp4', ...more,
});

test('a brush source keeps the full effective file range, not the clip trim or its effects', () => {
  const resource = brushResourceOf(block({ sourceDurMs: 9000, inMs: 2000, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 1, gainDb: 3 }] }));
  assert.deepEqual(resource, { path: 'assets/video.mp4', name: 'clip', kind: 'video', durationMs: 9000 });
  assert.equal(resource?.inMs, undefined);
  assert.equal(resource?.outMs, undefined);
});

test('sound and page clips become brush sources; captions and library-only clips do not', () => {
  assert.equal(brushResourceOf(block({ kind: 'music', src: 'assets/music.wav', sourceDurMs: 1200 }))?.kind, 'audio');
  assert.equal(brushResourceOf(block({ kind: 'mg', src: 'scenes/intro.html', sourceDurMs: 4000 }))?.kind, 'mg');
  assert.equal(brushResourceOf(block({ kind: 'caption', src: 'assets/cap.vtt' })), null);
  assert.equal(brushResourceOf(block({ src: 'saved/openfilm/text/title' })), null);
  assert.equal(brushResourceOf(block({ src: undefined })), null);
});

test('a clip with no known source length falls back to its visible duration', () => {
  assert.equal(brushResourceOf(block({ sourceDurMs: undefined }))?.durationMs, 2000);
});

test('a brush stroke places one clip on click and grows in the dragged direction', () => {
  assert.deepEqual(brushStroke(5000, 5000, 2000), { atMs: 5000, count: 1 });
  assert.deepEqual(brushStroke(5000, 5600, 2000), { atMs: 5000, count: 1 });
  assert.deepEqual(brushStroke(5000, 9000, 2000), { atMs: 5000, count: 3 });
  assert.deepEqual(brushStroke(5000, 1000, 2000), { atMs: 1000, count: 3 });
  assert.deepEqual(brushStroke(5000, 1000, 2000), { atMs: 1000, count: 3 });
});

test('a very long stroke is capped so one pointer gesture cannot create an unbounded edit', () => {
  assert.equal(brushStroke(0, 1_000_000, 100).count, 256);
});
