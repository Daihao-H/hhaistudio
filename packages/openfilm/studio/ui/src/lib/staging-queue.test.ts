import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkStaged, stagedOps, stageDrop, type StagedItem } from './staging-queue.ts';
import type { TimelineTrack } from './timeline-layout.ts';

const tracks = [
  { lane: 'doc-0', docIndex: 0, locked: false, blocks: [] },
  { lane: 'doc-1', docIndex: 1, locked: true, blocks: [] },
] as unknown as TimelineTrack[];

const file = { path: 'assets/a.mp4', name: 'a.mp4', kind: 'video' as const, durationMs: 2000 };
const known = (path: string) => ['assets/a.mp4', 'assets/b.mp4'].includes(path);

test('a drop on a track keeps the film.html track index; a new track keeps where it opens', () => {
  const onto = stageDrop(file, { lane: 'doc-0', insertTrackAt: null }, 1200, tracks, known, 10);
  assert.ok('item' in onto);
  assert.equal(onto.item.docTrack, 0);
  assert.equal(onto.item.insertTrackAt, null);
  assert.equal(onto.item.atMs, 1200);

  const opens = stageDrop(file, { lane: null, insertTrackAt: 1 }, 500, tracks, known, 10);
  assert.ok('item' in opens);
  assert.equal(opens.item.docTrack, null);
  assert.equal(opens.item.insertTrackAt, 1);
});

test('a thing outside the project cannot be queued', () => {
  assert.deepEqual(stageDrop({ ...file, bring: 'C:/sounds/a.wav' }, { lane: 'doc-0', insertTrackAt: null }, 0, tracks, known), { problem: 'external' });
  assert.deepEqual(stageDrop({ ...file, saved: 'openfilm/stickers/a' }, { lane: 'doc-0', insertTrackAt: null }, 0, tracks, known), { problem: 'external' });
  assert.deepEqual(stageDrop({ ...file, path: 'assets/gone.mp4' }, { lane: 'doc-0', insertTrackAt: null }, 0, tracks, known), { problem: 'missing-media' });
});

test('the dry run marks a media path that left the project, a track that is gone, a locked track and a bad time', () => {
  const base: StagedItem = {
    id: '1', path: 'assets/a.mp4', name: 'a.mp4', kind: 'video', durationMs: 2000,
    docTrack: 0, insertTrackAt: null, atMs: 0, addedAt: 0,
  };
  assert.equal(checkStaged([base], { known, tracks })[0]!.problem, null);
  assert.equal(checkStaged([{ ...base, path: 'assets/gone.mp4' }], { known, tracks })[0]!.problem, 'missing-media');
  assert.equal(checkStaged([{ ...base, docTrack: 9 }], { known, tracks })[0]!.problem, 'missing-track');
  assert.equal(checkStaged([{ ...base, docTrack: 1 }], { known, tracks })[0]!.problem, 'locked-track');
  assert.equal(checkStaged([{ ...base, atMs: Number.NaN }], { known, tracks })[0]!.problem, 'bad-time');
  assert.equal(checkStaged([{ ...base, docTrack: null, insertTrackAt: 9 }], { known, tracks })[0]!.problem, 'missing-track');
});

test('three staged drops become one op batch', () => {
  const item = (id: string, path: string, atMs: number): StagedItem => ({
    id, path, name: path, kind: 'video', durationMs: 2000,
    docTrack: 0, insertTrackAt: null, atMs, addedAt: 0,
  });
  const ops = stagedOps([item('1', 'assets/a.mp4', 0), item('2', 'assets/b.mp4', 2000), item('3', 'assets/a.mp4', 4000)], { w: 1920, h: 1080 });
  assert.equal(ops.length, 3);
  assert.ok(ops.every((op) => op.op === 'insert'));
  assert.deepEqual(ops.map((op) => op.op === 'insert' ? op.at : null), [0, 2, 4]);
  assert.ok(ops.every((op) => op.op === 'insert' && op.track === 0));
});
