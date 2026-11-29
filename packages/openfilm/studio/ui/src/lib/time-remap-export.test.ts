import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTimeRemap } from '../../../../src/time-remap.mjs';
import { timeRemapThumbnailSvg } from './time-remap-export.ts';

test('curve thumbnail is standalone SVG with a sampled path and every keyframe', () => {
  const remap = makeTimeRemap(4, 1);
  const svg = timeRemapThumbnailSvg(remap, 4, undefined, 'A <curve> & "test"');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="0 0 480 180"/);
  assert.match(svg, /data-remap-thumbnail-path=""/);
  assert.match(svg, /A &lt;curve&gt; &amp; &quot;test&quot;/);
  assert.equal((svg.match(/data-remap-thumbnail-point=/g) ?? []).length, remap.keyframes.length);
  assert.doesNotMatch(svg, /var\(--|film-remap-source/);
});

test('thumbnail clamps invalid dimensions and uses the supplied graph duration', () => {
  const remap = makeTimeRemap(2, 1);
  const svg = timeRemapThumbnailSvg(remap, 0, Number.NaN);
  assert.match(svg, /viewBox="0 0 480 180"/);
  assert.match(svg, /0\.00 s/);
});
