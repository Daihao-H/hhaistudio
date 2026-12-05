/** M2-1's wiring: the source monitor's V / A patches, the timeline's targeted track, and the placement request. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./SourcePreview.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

test('the source monitor shows a V and an A patch, cycling each side’s tracks', () => {
  assert.match(source, /data-source-patch-bar=""/);
  assert.match(source, /data-source-patch=\{role\}/);
  assert.match(source, /data-source-patch-track=\{current \?\? ''\}/);
  assert.match(source, /onClick=\{\(\) => onChange\?\.\(role, nextPatch\(list, current\)\)\}/);
  assert.match(source, /patchApplies\(file\.kind, role\)/);
  /* both panes draw it: a media file, and a page */
  assert.match(source, /<SourcePatchBar file=\{file\} patch=\{patch\} tracks=\{patchTracks\} onChange=\{onPatchChange\} \/>/);
});

test('`, ` and `.` carry the patch into the placement, and the timeline’s target keeps the patches in step', () => {
  assert.match(source, /onPlace\(action === 'insert-source' \? 'insert' : 'overwrite', rangeOfMarks\(m, dur \* 1000\), p\)/);
  assert.match(project, /patchTargetOf\(tracks, \(asked \?\? sourcePatch\)\[role\]\)/);
  assert.match(project, /patch=\{sourcePatch\} patchTracks=\{sourcePatchTracks\} onPatchChange=\{onSourcePatch\}/);
  assert.match(project, /onTargetChange=\{onTimelineTarget\}/);
  assert.match(project, /const side = role === 'audio' \? 'audio' : 'video'/);
  /* the patch is a placement target: `track` before the timeline's own target */
  assert.match(project, /const target = how\.track \?\? timelineCommands\.current\?\.target\(\) \?\? null/);
  assert.match(timeline, /onTargetChange\?: \(docIndex: number \| null\) => void/);
  assert.match(timeline, /setTarget: \(docIndex\) => \{/);
  assert.match(timeline, /targetChangeRef\.current\?\./);
});
