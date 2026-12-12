/** M2-2's wiring: the placement plan drives the timeline's band, the drop and media-place's write. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const mediaPlace = readFileSync(new URL('../lib/media-place.ts', import.meta.url), 'utf8');

test('the timeline draws a band from the placement plan: where, how, and how much it pushes or replaces', () => {
  assert.match(timeline, /placementPreviewFor\?: \(file: ResourceDragItem, atMs: number, docIndex: number \| null, mode: EditMode \| undefined, newTrackAt: number \| null\) => PlacementPreview \| null/);
  assert.match(timeline, /data-placement-preview=""/);
  assert.match(timeline, /data-placement-mode=\{assetHint\.placement\.mode\}/);
  assert.match(timeline, /data-placement-track=\{assetHint\.placement\.newTrackAt == null/);
  assert.match(timeline, /data-placement-new-track=\{assetHint\.placement\.newTrackAt \?\? ''\}/);
  assert.match(timeline, /data-placement-pushes=\{assetHint\.placement\.pushes\}/);
  assert.match(timeline, /data-placement-replaces=\{assetHint\.placement\.replaces\}/);
  assert.match(timeline, /data-placement-locked=\{assetHint\.placement\.locked \? 'true' : 'false'\}/);
  /* a refused spot says why on the band */
  assert.match(timeline, /assetHint\.error \|\| assetHint\.placement\.locked \? <span data-placement-locked-label="">/);
  /* the band and the landing are computed from one answer: the same plan the writer asks for */
  assert.match(timeline, /const placement = placementPreviewFor/);
  assert.match(timeline, /preview\.newTrack \? null : docIndex \?\? null/);
});

test('a release is written from media-place’s plan, not from a second room calculation', () => {
  assert.match(project, /placementPreviewFor=\{placementPreviewFor\}/);
  assert.match(project, /const lane = target\.lane \? timelineTracks\.find\(\(track\) => track\.lane === target\.lane\) : undefined;/);
  assert.match(project, /const placed = placeMedia\(editModel\(\), \{/);
  assert.match(project, /\.\.\.\(target\.insertTrackAt != null \? \{ openAt: target\.insertTrackAt \} : \{\}\),/);
  assert.match(project, /mode: target\.edit \?\? 'place',/);
  assert.match(project, /const failed = await edit\(\[\.\.\.fitStage, \.\.\.placed\.ops\], 'history\.stepDrop'\);/);
});

test('media-place plans with placement.ts and hands the plan to placement-ops', () => {
  assert.match(mediaPlace, /planPlacement\(\{ tracks, clips, role, mode, atMs, durationMs, targetTrack \}\)/);
  assert.match(mediaPlace, /planDrop\(\{ tracks, clips, role, atMs, durationMs, targetTrack, allowAutoCrossfade: spec\.autoCrossfade !== false \}\)/);
  assert.match(mediaPlace, /placementOps\(plan, element, createdIndex\)/);
  assert.match(mediaPlace, /const preview = placementPreview\(plan, createdIndex\);/);
  /* the crossfade the preview names is the plan's own (the overlap), not a switch read a second time */
  assert.doesNotMatch(mediaPlace, /crossfade: stay/);
  assert.match(mediaPlace, /overrides: hardStacked\(made\.element\)/);
  /* a new track opens where the document opens one beside the role's own, not at the plan's placeholder */
  assert.match(mediaPlace, /newTrackSide\(roleAnchor\(model, role\), role\)/);
});
