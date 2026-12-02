import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waveWindowMs } from './wave-window.ts';

const base = {
  trimFromMs: 0,
  committedStartMs: 0,
  committedEndMs: 4000,
  startMs: 0,
  endMs: 4000,
  speed: 1,
  speedLive: false,
};

test('a left trim moves the waveform in point by the film time taken off, at the clip\'s speed', () => {
  assert.deepEqual(waveWindowMs(base), { inMs: 0, durMs: 4000, thumbSpeed: 1 });
  const trimmed = waveWindowMs({ ...base, trimFromMs: 500, startMs: 1000, speed: 2 });
  assert.equal(trimmed.inMs, 2500, 'the source second under the new start');
  assert.equal(trimmed.durMs, 6000, 'the rest of the source still played');
  /* a right trim leaves the in point alone and only shortens the window */
  assert.deepEqual(waveWindowMs({ ...base, trimFromMs: 500, endMs: 3000 }), { inMs: 500, durMs: 3000, thumbSpeed: 1 });
});

test('a speed in hand keeps the clip\'s source under it: squeezed, not cut', () => {
  const live = waveWindowMs({ ...base, trimFromMs: 100, committedStartMs: 1000, committedEndMs: 3000, startMs: 1000, endMs: 2000, speed: 1, speedLive: true });
  assert.equal(live.thumbSpeed, 2, 'the same source in half the film time');
  assert.equal(live.inMs, 100, 'no trim happened, so the in point stands');
  assert.equal(live.durMs, 2000, 'the same 2 s of source');
});

test('the window matches the material it will play, frame by frame, at 30, 25 and 29.97 fps', () => {
  for (const fps of [30, 25, 30000 / 1001]) {
    const frame = 1000 / fps;
    for (const frames of [1, 3, 7, 15]) {
      const cut = frames * frame;
      const window = waveWindowMs({ ...base, trimFromMs: 120, startMs: cut, speed: 1 });
      /* the waveform starts where the trimmed clip starts in its file, and covers what is left */
      const wantIn = 120 + cut;
      assert.ok(Math.abs(window.inMs - wantIn) < 10, `${fps.toFixed(3)} fps × ${frames}: in point off by ${window.inMs - wantIn} ms`);
      assert.ok(Math.abs(window.durMs - (4000 - cut)) < 10, `${fps.toFixed(3)} fps × ${frames}: length off`);
      /* the right edge of the window is the clip's end in its file, whatever the frame grid */
      assert.ok(Math.abs(window.inMs + window.durMs - 4120) < 10, 'the window ends where the source does');
    }
  }
});
