import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');

test('brush is a real timeline mode with a picker entry and keyboard action', () => {
  assert.match(timeline, /export type TimelineMode = 'select' \| 'split' \| 'brush' \| 'pen'/);
  assert.match(timeline, /canBrush=\{Boolean\(onBrushPlace\)\}/);
  assert.match(timeline, /action !== 'brush-mode'/);
  assert.match(timeline, /action === 'brush-mode' \? 'brush'/);
});

test('left brush strokes use the remembered full-source asset and commit one run', () => {
  assert.match(timeline, /brushResourceOf\(block\)/);
  assert.match(timeline, /setBrushAsset\(source\)/);
  assert.match(timeline, /brushStroke\(startMs/);
  assert.match(timeline, /onBrushPlace\(brushAsset, hit, run\.atMs, run\.count\)/);
  assert.match(project, /const brushPlace = React\.useCallback/);
  assert.match(project, /assetRunInsert\(items, tracksRef\.current, hit, atMs/);
  assert.match(project, /onBrushPlace=\{brushPlace\}/);
});

test('right brush gestures are captured at the root, delete on release, and toggle only the target track', () => {
  assert.match(timeline, /data-lane-index=\{laneIndex\}/);
  assert.match(timeline, /const startBrushRight = React\.useCallback/);
  assert.match(timeline, /mode === 'brush' && e\.button === 2\) startBrushRight\(e\)/);
  assert.match(timeline, /if \(dragged\) \{[\s\S]*if \(block\) \{[\s\S]*onRemove\?\.\(block\)/);
  assert.match(timeline, /if \(!track\?\.locked && block\.clipId\)/);
  assert.match(timeline, /last\.lane === startLane/);
  assert.match(timeline, /toggleTrack\(track, 'muted'\)/);
  assert.match(timeline, /muted\.add\(track\.docIndex\)/);
});

test('locked tracks reject brush placement and Esc cancels a stroke before leaving the tool', () => {
  assert.match(timeline, /if \(target\?\.locked\) \{ setNotice\(t\('timeline\.trackLocked'\)\); return; \}/);
  assert.match(timeline, /e\.key === 'Escape' && \(mode === 'brush' \|\| mode === 'pen'\)/);
  assert.match(timeline, /if \(brushCancelRef\.current\) brushCancelRef\.current\(\)/);
  assert.match(timeline, /else setMode\('select'\)/);
});
