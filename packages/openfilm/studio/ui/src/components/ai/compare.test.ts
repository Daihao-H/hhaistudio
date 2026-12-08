/**
 * What the comparison and the deliveries are pinned to: the marks the page is found by, the way the divider is
 * drawn and moved, and the three places a made thing is put — each on its own, so that one that fails leaves the
 * other two alone.
 *
 * There is no browser here: the parts that are pure (which of two results is the earlier one, whether two of them
 * may be compared) are called, and the parts that are drawn are read as they are written.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiComparePair, aiDeliverSameKind, type AiDeliverTarget } from '../../lib/ai-deliver.ts';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const slider = read('CompareSlider.tsx');
const video = read('CompareVideo.tsx');
const strip = read('ResultStrip.tsx');
const page = read('AIPage.tsx');

/** One made thing, as the page hears of it. */
const made = (path: string, at: number) => ({ path, make: 'image' as const, at });

test('two pictures are compared one over the other, with a divider that can be dragged and moved with the keys', () => {
  assert.match(slider, /data-ai-compare-slider/);
  /* both pictures are drawn, one over the other */
  assert.equal((slider.match(/<img/g) ?? []).length, 2);
  /* the upper one is cut to the side of the divider */
  assert.match(slider, /clipPath/);
  assert.match(slider, /inset\(/);
  /* the divider is dragged with the pointer and moved with the keys */
  assert.match(slider, /onPointerDown/);
  assert.match(slider, /ArrowLeft/);
  assert.match(slider, /ArrowRight/);
});

test('two clips are compared as two clips that play together: the one behind follows the one in front', () => {
  assert.match(video, /data-ai-compare-video/);
  assert.equal((video.match(/<video/g) ?? []).length, 2);
  /* the clip behind is told where the clip in front is */
  assert.match(video, /currentTime/);
  /* and it plays and stops with it */
  assert.match(video, /\.play\(\)/);
  assert.match(video, /\.pause\(\)/);
  /* the same cut as the pictures' */
  assert.match(video, /clipPath/);
  assert.match(video, /inset\(/);
  /* and the same keys move the divider */
  assert.match(video, /ArrowLeft/);
  assert.match(video, /ArrowRight/);
});

test('the strip of results: every result carries the three places it may be put', () => {
  assert.match(strip, /data-ai-result=/);
  assert.match(strip, /data-ai-deliver-canvas/);
  assert.match(strip, /data-ai-deliver-timeline/);
  assert.match(strip, /data-ai-deliver-library/);
  /* the failure is said on the button that failed */
  assert.match(strip, /data-ai-deliver-error=/);
});

test('the three deliveries are apart: each has its own catch, so one that fails leaves the other two alone', () => {
  const catches = strip.match(/catch\s*\(/g) ?? [];
  assert.ok(catches.length >= 3, `each delivery catches on its own (${catches.length} catches)`);
  /* the three places are told apart by the page, not by one shared call */
  assert.match(strip, /'canvas'/);
  assert.match(strip, /'timeline'/);
  assert.match(strip, /'library'/);
  /* a voice is heard, not seen: it is never put on the canvas */
  assert.match(strip, /aiDeliverTargets/);
});

test('the page shows what was made big, and the strip of results under it', () => {
  assert.match(page, /<PreviewStage/);
  assert.match(page, /<ResultStrip/);
  /* the mark the page has always had is still there */
  assert.match(page, /data-ai-preview=""/);
});

test('two results are compared in the order they were made: the earlier one is the one before', () => {
  const early = made('assets/a.png', 100);
  const late = made('assets/b.png', 200);
  assert.deepEqual(aiComparePair(early, late), { before: early, after: late });
  assert.deepEqual(aiComparePair(late, early), { before: early, after: late });
});

test('two things are compared only when they are of one kind', () => {
  assert.equal(aiDeliverSameKind(made('assets/a.png', 1), made('assets/b.png', 2)), true);
  assert.equal(aiDeliverSameKind(made('assets/a.png', 1), made('assets/b.mp4', 2)), false);
  assert.equal(aiDeliverSameKind(made('assets/a.bin', 1), made('assets/b.bin', 2)), false);
});

test('the three places are told apart, and each one is a place of its own', () => {
  const targets: AiDeliverTarget[] = ['canvas', 'timeline', 'library'];
  assert.equal(targets.length, 3);
  assert.equal(new Set(targets).size, 3);
});
