/**
 * A video without sound is one clip, not two.
 *
 * The import split every video into a picture and an audio layer. A screen recording, a silent export or a file
 * whose sound track is empty then left an audio layer holding nothing on the timeline. The server now says whether
 * a file's first sound track is silent, and the split only happens when there is something to hear.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const derived = readFileSync(new URL('../../../server/derived.mjs', import.meta.url), 'utf8');

test('a video is split only when its sound is worth a layer', () => {
  assert.match(page, /return probe\?\.audio && !probe\.silent \? \{ detachAudio: true, hasAudio: true \} : \{\};/);
});

test('the probe measures the sound it found: a silent track is not the same as no track', () => {
  assert.match(derived, /audioPeak/, 'the probe measures the peak, not only the stream');
  assert.match(derived, /volumedetect/, 'ffmpeg says the peak the way it always has');
  assert.match(derived, /const SILENT_DB = -70;/, 'a floor far above the -91 dB of a digital silence');
  assert.match(derived, /silent: !\(peak > SILENT_DB\)/, 'silent means "measured and under the floor"');
});
