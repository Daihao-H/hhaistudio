import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waveBarPx, waveformColumns, waveformColumnsSegments, type WaveSegment } from './waveform-columns.ts';
import { curveSourceMs } from './curve-timing.ts';

test('curved waveform columns sample source peaks through the shared film-to-source mapping', () => {
  const block = {
    startMs: 10_000, endMs: 11_954.771, inMs: 2000, trimTo: 6000, speed: 9,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }, { at: 2, speed: 2 }],
  };
  const wave = { peaks: [0, 0, 0, 1], durationMs: 4000 };
  /* The source burst at 3 s is heard late in the first film second. Flattening to the first rate misses it. */
  assert.deepEqual(waveformColumns(wave, 2000, 1000, 2), [0, 0.5]);
  const sourceAt = (filmMs: number) => curveSourceMs(block, block.startMs + filmMs)!;
  assert.deepEqual(waveformColumns(wave, 0, 1000, 2, sourceAt), [0, 1]);
});

test('a peak is drawn as loud as the clip plays it: the file\'s level times its volume, the band\'s top full scale', () => {
  assert.deepEqual(waveBarPx(0.5, 1, 40), { barPx: 20, clipPx: 0 });
  /* +6 dB doubles it, −6 dB halves it */
  assert.equal(waveBarPx(0.25, 2, 40).barPx, 20);
  assert.equal(waveBarPx(0.5, 0.5, 40).barPx, 10);
  /* the same peak, louder, is taller: linear, as the peaks are */
  const heights = [0.25, 0.5, 1, 1.5, 2].map((v) => waveBarPx(0.4, v, 40).barPx);
  assert.deepEqual(heights, [...heights].sort((a, b) => a - b));
  /* just at full scale: the top, not clipped */
  assert.deepEqual(waveBarPx(0.5, 2, 40), { barPx: 40, clipPx: 0 });
});

test('a peak pushed past full scale is capped at the top, and its clipped part tinted: more the further over, within a third', () => {
  /* twice full scale: half of it is cut off, drawn as a third of the band at most */
  assert.deepEqual(waveBarPx(1, 2, 30), { barPx: 30, clipPx: 10 });
  /* a little over: at least 2 px, so it shows */
  const just = waveBarPx(0.9, 1.12, 30);
  assert.equal(just.barPx, 30);
  assert.equal(just.clipPx, 2);
  /* further over, more of it */
  const a = waveBarPx(1, 1.1, 60).clipPx;
  const b = waveBarPx(1, 1.3, 60).clipPx;
  assert.ok(a > 0 && b > a, `${a} < ${b}`);
  assert.ok(b <= 20);
  /* a band lower than the least tint: all of it */
  assert.deepEqual(waveBarPx(1, 4, 1.5), { barPx: 1.5, clipPx: 1.5 });
});

test('a silent clip, or a silent part, is a line along the bottom', () => {
  assert.deepEqual(waveBarPx(0.8, 0, 40), { barPx: 1, clipPx: 0 });
  assert.deepEqual(waveBarPx(0, 3, 40), { barPx: 1, clipPx: 0 });
  /* nothing below it: a negative volume or peak is silence */
  assert.deepEqual(waveBarPx(0.8, -1, 40), { barPx: 1, clipPx: 0 });
  assert.deepEqual(waveBarPx(-0.5, 1, 40), { barPx: 1, clipPx: 0 });
});

test('a music edit draws each version source part where its segment lands; a gap stays silent', () => {
  /* peaks: a burst at 1 s (index 1) and one at 5 s (index 5), over 8 s */
  const wave = { peaks: [1, 0, 0, 0, 0, 1, 0, 0], durationMs: 8000 };
  const versionA: WaveSegment[] = [
    { atMs: 0, fromMs: 0, toMs: 4000 },
    { atMs: 4000, fromMs: 4000, toMs: 8000 },
  ];
  /* the two source halves swapped onto the film */
  const versionB: WaveSegment[] = [
    { atMs: 0, fromMs: 4000, toMs: 8000 },
    { atMs: 4000, fromMs: 0, toMs: 4000 },
  ];
  /* one column per second, 8 columns */
  assert.deepEqual(waveformColumnsSegments(wave, versionA, 0, 8000, 8), [1, 0, 0, 0, 0, 1, 0, 0]);
  assert.deepEqual(waveformColumnsSegments(wave, versionB, 0, 8000, 8), [0, 1, 0, 0, 1, 0, 0, 0]);
  /* only the first half is placed: the second half is silence, not a stretched source */
  assert.deepEqual(waveformColumnsSegments(wave, versionA.slice(0, 1), 0, 8000, 8), [1, 0, 0, 0, 0, 0, 0, 0]);
});
