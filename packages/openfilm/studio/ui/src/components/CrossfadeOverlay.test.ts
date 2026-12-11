import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./CrossfadeOverlay.tsx', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

test('the overlay takes no press but on its ramp handles and a narrow overlap’s band, and draws the two ramps and the band', () => {
  assert.match(source, /data-crossfade-overlay=""/);
  assert.match(source, /pointer-events-none absolute inset-0 z-\[14\]/);
  assert.match(source, /data-crossfade-ramp="out"/);
  assert.match(source, /data-crossfade-ramp="in"/);
  assert.match(source, /data-crossfade-band=""/);
  assert.match(source, /viewBox=\{`0 0 \$\{Math\.max\(1, width\)\} \$\{Math\.max\(1, height\)\}`\}/);
  /* the root itself still takes no press */
  const root = source.match(/<div data-crossfade-overlay=""[^>]*>/)?.[0] ?? '';
  assert.doesNotMatch(root, /onPointerDown/);
  /* only the hot square at a ramp's end does, and only it is pointer-events-auto */
  assert.match(source, /<span[^>]*data-crossfade-handle=\{edge\}[^>]*onPointerDown/);
  assert.match(source, /data-crossfade-handle=\{edge\}[^>]*pointer-events-auto/);
  /* an overlap too narrow for the two squares gets its band as the one hand, inset from the trim edges and off an
     authored transition mark; dragging it sets both sides at once */
  assert.match(source, /rampHandlesOf\(crossfade, pxPerMs, \{ marked \}\)/);
  assert.match(source, /rampBandOf\(crossfade, pxPerMs, \{ marked \}\)/);
  assert.match(source, /data-crossfade-band-handle=""/);
  assert.match(source, /data-crossfade-band-handle=""[^>]*pointer-events-auto/);
  assert.match(source, /left: band\.x/);
  assert.match(source, /width: band\.width/);
  assert.match(source, /down\(event, crossfade, 'both'\)/);
});

test('the timeline mounts it on each row, after the transition marks and before the track overlay', () => {
  assert.match(timeline, /import \{ CrossfadeOverlay \} from '\.\/CrossfadeOverlay';/);
  assert.match(timeline, /crossfades\?: readonly TrackCrossfade\[\];/);
  assert.match(timeline, /near && !track\.folded && !track\.locked && !liftingHere && pxPerMs > 0/);
  assert.match(timeline, /crossfades=\{\(crossfades \?\? \[\]\)\.filter\(\(crossfade\) => track\.blocks\.some\(\(b\) => b\.clipId === crossfade\.on\)\)/);
  assert.match(timeline, /onRampDown=\{mode === 'select' \? startCrossfadeRamp : undefined\}/);
  assert.match(timeline, /markedKeys=\{transitionKeys\}/);
  assert.match(timeline, /fromPx=\{thumbWindow\.from\}/);
  const marks = timeline.indexOf('{near && (transitions ?? [])');
  const overlay = timeline.indexOf('<CrossfadeOverlay');
  const trackOverlay = timeline.indexOf('trackOverlay?.(track, pxPerMs)');
  assert.ok(marks >= 0 && overlay > marks, 'the overlay comes after the transition marks');
  assert.ok(trackOverlay > overlay, 'the overlay comes before the track overlay');
});
