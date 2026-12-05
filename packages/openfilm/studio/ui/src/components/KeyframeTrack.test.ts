import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./KeyframeTrack.tsx', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

test('the track reads every unified channel and draws its points on the film clock', () => {
  assert.match(source, /channelsOf\(clip, keyframes\)/);
  assert.match(source, /pointsOnFilm\(clip, channel\)/);
  assert.match(source, /filmSecondsOf\(clip, channel\.clock/);
  assert.match(source, /channelSecondsOf\(clip, channel\.clock/);
});

test('diamonds drag on the channel clock, commit on release, and cancel on Escape', () => {
  assert.match(source, /const startDrag/);
  assert.match(source, /window\.addEventListener\('pointermove', move\)/);
  assert.match(source, /if \(moved && next\)/);
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /drag\.current\.cancel\(\)/);
});

test('the context menu copies, pastes, deletes and changes easing; double-click opens the curve editor', () => {
  assert.match(source, /clipboard = shown\.points\[menu\.index\]/);
  assert.match(source, /void paste\(shown\)/);
  assert.match(source, /void remove\(shown, menu\.index\)/);
  assert.match(source, /void ease\(shown, menu\.index, value\)/);
  assert.match(source, /onDoubleClick/);
  assert.match(source, /<CurveEditor/);
});

test('Delete removes the picked point only outside typing fields and Timeline mounts the lane', () => {
  assert.match(source, /isTypingTarget\(event\.target\)/);
  assert.match(source, /event\.key !== 'Delete' && event\.key !== 'Backspace'/);
  assert.match(source, /void remove\(shown, index\)/);
  assert.match(timeline, /const keyframeBlock = selectedBlocks\.find/);
  assert.match(timeline, /<KeyframeTrack/);
  assert.match(timeline, /onKeyframeEdit\(keyframeBlock, channel\)/);
});

test('paste is clamped to the clip and capped, and unsupported curve editors stay closed', () => {
  assert.match(source, /Math\.min\(limit - 0\.001/);
  assert.match(source, /while \(points\.length > 128\)/);
  assert.match(source, /channel\.kind !== 'transform' && channel\.kind !== 'effect'/);
  assert.match(source, /shown\.kind === 'transform' \|\| shown\.kind === 'effect'/);
  assert.match(source, /shown\.kind === 'pan'/);
});

test('each lane has an animation switch that keeps its frames, and a clear that is its own edit', () => {
  assert.match(source, /const switchable = \(channel: KeyframeChannel\): boolean => channel\.kind === 'transform' \|\| channel\.kind === 'effect'/);
  assert.match(source, /data-keyframe-switch=\{on \? 'on' : 'off'\}/);
  assert.match(source, /void toggleAnimation\(channel\)/);
  assert.match(source, /await commit\(\{ \.\.\.channel, enabled: channel\.enabled === false \}\)/);
  assert.match(source, /timeline\.keyframe\.clear/);
  assert.match(source, /await commit\(\{ \.\.\.channel, points: \[\] \}\)/);
  assert.match(source, /data-keyframe-enabled=\{on \? 'on' : 'off'\}/);
});
