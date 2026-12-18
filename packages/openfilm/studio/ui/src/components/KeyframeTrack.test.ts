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
  assert.match(source, /clipboard = copySelection\(shown, group\)/);
  assert.match(source, /void paste\(shown\)/);
  assert.match(source, /void remove\(shown, group\)/);
  assert.match(source, /void ease\(shown, group, value\)/);
  assert.match(source, /onDoubleClick/);
  assert.match(source, /<CurveEditor/);
});

test('Delete removes the picked points only outside typing fields and Timeline edits directly on the clip', () => {
  assert.match(source, /isTypingTarget\(event\.target\)/);
  assert.match(source, /event\.key !== 'Delete' && event\.key !== 'Backspace'/);
  assert.match(source, /void remove\(shown, indexes\)/);
  assert.doesNotMatch(timeline, /<KeyframeTrack|data-volume-line/);
  assert.match(timeline, /<ClipCurveOverlay/);
  assert.match(timeline, /onKeyframeEdit\(block, channel/);
});

test('paste keeps the clipboard’s spacing, clamped to the channel and capped', () => {
  assert.match(source, /pastePoints\(channel, usable, at, boundsOf\(channel\)\)/);
  assert.match(source, /Math\.max\(boundsOf\(channel\)\.minAt, Math\.min\(boundsOf\(channel\)\.maxAt/);
  assert.match(source, /delete copy\.ease/);
});

test('Shift and a lane drag select several frames, and a picked drag moves them together', () => {
  assert.match(source, /if \(event\.shiftKey\) \{/);
  assert.match(source, /const group = picked\.includes\(index\) && picked\.length \? picked : \[index\]/);
  assert.match(source, /moveGroup\(before, group, at - before\.points\[index\]!\.at, boundsOf\(channel\)\)/);
  assert.match(source, /const startBox = \(event: React\.PointerEvent<HTMLDivElement>/);
  assert.match(source, /boxIndexes\(channel\.points, latest\.from, latest\.to\)/);
  assert.match(source, /data-keyframe-box/);
  assert.match(source, /data-keyframe-picked=/);
});

test('the playhead and other frames snap, and the header navigates between frames', () => {
  assert.match(source, /const targets = \[onPlayhead\]/);
  assert.match(source, /snapAt\(at, targets, 6 \/ pxPerMs \/ 1000\)/);
  assert.match(source, /neighborAt\(channel\.points/);
  assert.match(source, /data-keyframe-nav="prev"/);
  assert.match(source, /data-keyframe-nav="next"/);
  assert.match(source, /event\.key === 'ArrowRight' \? 1 : -1/);
  /* the lane draws above the clip blocks, so a real pointer reaches a frame and the graph */
  assert.match(source, /data-keyframe-track="" className="relative z-20/);
  const graph = readFileSync(new URL('./ValueGraphEditor.tsx', import.meta.url), 'utf8');
  assert.match(graph, /data-value-graph=\{mode\} className="relative z-30/);
});

test('the lane converts its seconds to the timeline’s milliseconds, so a frame lands where it plays', () => {
  assert.match(source, /const x = \(point\.at \* 1000 - leftMs\) \* pxPerMs/);
  assert.match(source, /filmSecondsOf\(clip, channel\.clock, box\.from\) \* 1000 - leftMs/);
  assert.match(source, /atOf = \(clientX: number\): number => channelSecondsOf\(clip, channel\.clock, \(leftMs \+ \(clientX - rect\.left\) \/ pxPerMs\) \/ 1000\)/);
  assert.match(source, /before\.points\[index\]!\.at \+ \(ev\.clientX - startX\) \/ pxPerMs \/ 1000/);
  /* the graph opens in a fixed portal above the lane, so no canvas pane over the timeline can cover it */
  assert.match(source, /data-keyframe-graph-panel=""/);
  assert.match(source, /createPortal\(/);
  assert.match(source, /position: 'fixed', left: panel\.left, bottom: panel\.bottom/);
});

test('double-click opens a value/rate graph for any channel, and its drag is one commit', () => {
  assert.match(source, /<ValueGraphEditor/);
  assert.match(source, /onCommit=\{\(next\) => \{ setDraft\(null\); void commit\(next\); \}\}/);
  assert.match(source, /boundsOf\(shown\)/);
  assert.match(source, /shown\.kind === 'transform' \|\| shown\.kind === 'effect'/);
  const graph = readFileSync(new URL('./ValueGraphEditor.tsx', import.meta.url), 'utf8');
  assert.match(graph, /data-value-graph=\{mode\}/);
  assert.match(graph, /data-graph-mode=\{each\}/);
  assert.match(graph, /dragGraphPoint\(drag\.current\.before/);
  assert.match(graph, /if \(next\) onCommit\(next\)/);
  assert.match(graph, /data-graph-point=\{point\.index\}/);
  assert.match(graph, /graphSamples\(shown, mode, range/);
  /* the panel is keyed by channel and point, never by the point's second: a drag must not remount it (and reset its mode) */
  assert.match(source, /<ValueGraphEditor key=\{`\$\{shown\.key\}:\$\{curve\}`\}/);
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
