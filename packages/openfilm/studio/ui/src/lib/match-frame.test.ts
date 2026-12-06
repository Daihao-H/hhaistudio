/**
 * The match frame: the footage's own time and frame at the film's own time.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipAtProgramTime, matchFrameAt, sourceMsOfBlock, type MatchBlock } from './match-frame.ts';
import { curveSourceMs } from './curve-timing.ts';
import { frameAt } from './timecode.ts';

/** A clip of footage: on the film from 1 s to 5 s, showing the file from 2 s, at its own rate. */
const clip = (extra: Partial<MatchBlock> = {}): MatchBlock => ({
  clipId: 'v1',
  src: 'assets/a.mp4',
  startMs: 1000,
  endMs: 5000,
  inMs: 2000,
  ...extra,
});

test('the clip under the playhead is the one on screen: its start counts, its end does not', () => {
  const blocks = [clip()];
  assert.equal(clipAtProgramTime(blocks, 1000)?.clipId, 'v1', 'the first millisecond of the clip');
  assert.equal(clipAtProgramTime(blocks, 4999)?.clipId, 'v1');
  assert.equal(clipAtProgramTime(blocks, 5000), null, 'the clip is over');
  assert.equal(clipAtProgramTime(blocks, 999), null, 'the clip has not begun');
  assert.equal(clipAtProgramTime([], 2000), null, 'no clips at all');
});

test('an ordinary clip plays its own file at its own rate', () => {
  /* the file's own second: the in point plus what has been played, at the clip's rate */
  assert.equal(sourceMsOfBlock(clip(), 1000), 2000, 'at the clip\'s start, its in point');
  assert.equal(sourceMsOfBlock(clip(), 2000), 3000);
  assert.equal(sourceMsOfBlock(clip(), 4000), 5000);
  /* a clip at half speed: half a source second a film second (the film runs twice as long) */
  assert.equal(sourceMsOfBlock(clip({ speed: 0.5 }), 2000), 2500);
  /* a clip at double speed: half a source second a film second */
  assert.equal(sourceMsOfBlock(clip({ speed: 2 }), 2000), 4000);
  /* a clip with no in point of its own starts at the file's beginning */
  assert.equal(sourceMsOfBlock(clip({ inMs: undefined }), 1500), 500);
});

test('a clip with a speed curve is read through the very mapping the preview and the export use', () => {
  const curved: MatchBlock = {
    clipId: 'v2',
    src: 'assets/b.mp4',
    startMs: 0,
    endMs: 4000,
    inMs: 0,
    speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 2 }],
    trimTo: 6000,
    sourceDurMs: 6000,
  };
  /* the same answer the curve's own reading gives */
  assert.equal(sourceMsOfBlock(curved, 1000), curveSourceMs(curved, 1000));
  assert.equal(sourceMsOfBlock(curved, 3000), curveSourceMs(curved, 3000));
  /* and it is not the plain rate: the curve slows the second half down */
  assert.notEqual(sourceMsOfBlock(curved, 3000), 3000);
});

test('the match frame says the programme\'s frame and the source\'s own frame', () => {
  const match = matchFrameAt([clip()], 2000, { fps: 30, sourceFps: 25 });
  assert.ok(match);
  assert.equal(match!.programMs, 2000);
  assert.equal(match!.sourceMs, 3000);
  assert.equal(match!.programFrame, frameAt(2000, 30));
  assert.equal(match!.sourceFrame, frameAt(3000, 25));
  assert.equal(match!.sourceFps, 25);
  assert.equal(match!.assumedSourceFps, false, 'the footage\'s own rate is known');
  assert.equal(match!.clipId, 'v1');
});

test('without the footage\'s own rate its frames are counted at the project\'s, and the answer says so', () => {
  const match = matchFrameAt([clip()], 2000, { fps: 30 });
  assert.ok(match);
  assert.equal(match!.sourceFps, 30, 'the project\'s rate');
  assert.equal(match!.sourceFrame, frameAt(3000, 30));
  assert.equal(match!.assumedSourceFps, true, 'the assumption is said, not hidden');
});

test('with no clip under the playhead there is no match frame at all', () => {
  assert.equal(matchFrameAt([clip()], 6000, { fps: 30 }), null);
  assert.equal(matchFrameAt([], 1000, { fps: 30 }), null);
});
