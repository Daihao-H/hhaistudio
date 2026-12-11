import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./CrossfadeOverlay.tsx', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

test('the overlay is display only: it takes no press and draws the two ramps and the band', () => {
  assert.match(source, /data-crossfade-overlay=""/);
  assert.match(source, /pointer-events-none absolute inset-0 z-\[14\]/);
  assert.match(source, /data-crossfade-ramp="out"/);
  assert.match(source, /data-crossfade-ramp="in"/);
  assert.match(source, /data-crossfade-band=""/);
  assert.doesNotMatch(source, /onPointerDown/);
  assert.match(source, /viewBox=\{`0 0 \$\{Math\.max\(1, width\)\} \$\{Math\.max\(1, height\)\}`\}/);
});

test('the timeline mounts it on each row, after the transition marks and before the track overlay', () => {
  assert.match(timeline, /import \{ CrossfadeOverlay \} from '\.\/CrossfadeOverlay';/);
  assert.match(timeline, /crossfades\?: readonly TrackCrossfade\[\];/);
  assert.match(timeline, /near && !track\.folded && !track\.locked && !liftingHere && pxPerMs > 0/);
  assert.match(timeline, /crossfades=\{\(crossfades \?\? \[\]\)\.filter\(\(crossfade\) => track\.blocks\.some\(\(b\) => b\.clipId === crossfade\.on\)\)\}/);
  assert.match(timeline, /fromPx=\{thumbWindow\.from\}/);
  const marks = timeline.indexOf('{near && (transitions ?? [])');
  const overlay = timeline.indexOf('<CrossfadeOverlay');
  const trackOverlay = timeline.indexOf('trackOverlay?.(track, pxPerMs)');
  assert.ok(marks >= 0 && overlay > marks, 'the overlay comes after the transition marks');
  assert.ok(trackOverlay > overlay, 'the overlay comes before the track overlay');
});
