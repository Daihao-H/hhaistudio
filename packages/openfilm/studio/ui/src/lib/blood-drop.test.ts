import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clearOfClips, type Span } from './blood-drop.ts';

const clip = (startMs: number, endMs: number): Span => ({ startMs, endMs });

test('an empty stretch of track is where it was asked for', () => {
  assert.equal(clearOfClips([], 1500), 1500);
  assert.equal(clearOfClips([clip(3000, 5000)], 1000), 1000);
});

/* 真机踩到的（2026-12-29）：播放头压在旧片段上就重渲，新成片落在同一处，两条同轨重叠按重叠长度自动交叉淡化，
   片子中间多出一个 X、两版画面淡叠。所以落点要推到那一刻已经占着的片段之外。 */
test('a playhead inside a clip lands after it, not on top of it', () => {
  assert.equal(clearOfClips([clip(0, 2000)], 900), 2000);
  /* 正好在片段起点也算占着（落在这里就是整段重叠） */
  assert.equal(clearOfClips([clip(0, 2000)], 0), 2000);
  /* 终点相接不算重叠：结尾贴开头是允许的 */
  assert.equal(clearOfClips([clip(0, 2000)], 2000), 2000);
});

test('clips end to end push the landing point past the whole run of them', () => {
  assert.equal(clearOfClips([clip(0, 2000), clip(2000, 4000)], 500), 4000);
  assert.equal(clearOfClips([clip(0, 2000), clip(2000, 4000), clip(4000, 6000)], 1999), 6000);
});

test('overlapping neighbours are cleared together, and broken spans do not trap the point', () => {
  assert.equal(clearOfClips([clip(0, 3000), clip(1000, 5000)], 200), 5000);
  /* 零长、倒置的区间当没有：它们不会让落点一直往后跑 */
  assert.equal(clearOfClips([clip(1000, 1000), clip(4000, 2000)], 1000), 1000);
});

test('a negative playhead comes out as zero, and the answer is whole milliseconds', () => {
  assert.equal(clearOfClips([], -20), 0);
  assert.equal(clearOfClips([clip(0, 1999.6)], 100), 2000);
});
