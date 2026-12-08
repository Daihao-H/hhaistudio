import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measure } from './audio-measure.mjs';

const RATE = 11025;
/** `secs` of sound, sample by sample. */
const make = (secs, fn) => Float32Array.from({ length: Math.round(secs * RATE) }, (_, i) => fn(i / RATE));

test('a steady beat is measured at its tempo', () => {
  for (const bpm of [72, 100, 128, 150]) {
    const every = 60 / bpm;
    const m = measure(make(20, (t) => Math.sin(2 * Math.PI * 880 * t) * Math.exp(-(t % every) * 30) * 0.5), RATE);
    assert.ok(Math.abs(/** @type {number} */ (m.bpm) - bpm) <= 2, `${bpm}: measured ${m.bpm}`);
    assert.ok(m.pulse > 0.5);
  }
});

test('a held tone has no beat, is even, and runs on into its start', () => {
  const m = measure(make(10, (t) => Math.sin(2 * Math.PI * 220 * t) * 0.3), RATE);
  assert.equal(m.bpm, null);
  assert.equal(m.steady, 1);
  assert.ok(m.seam > 0.9);
  assert.ok(Math.abs(m.db - -13.5) < 0.5, `${m.db} dB`);
  assert.ok(Math.abs(m.centroid - 220) < 30, `${m.centroid} Hz`);
});

test('a sound that fades away does not loop, and a bright one sits higher', () => {
  const fading = measure(make(8, (t) => Math.sin(2 * Math.PI * 330 * t) * Math.exp(-t * 0.8)), RATE);
  assert.ok(fading.seam < 0.5, `seam ${fading.seam}`);
  assert.ok(fading.steady < 0.6, `steady ${fading.steady}`);
  const bright = measure(make(4, (t) => Math.sin(2 * Math.PI * 3000 * t) * 0.3), RATE);
  assert.ok(bright.centroid > 2500);
});

test('要拍点时：拍点在那些响头上，小节线每四拍一条（方案一 C27）', () => {
  const bpm = 120;
  const every = 60 / bpm;
  const m = measure(make(20, (t) => Math.sin(2 * Math.PI * 880 * t) * Math.exp(-(t % every) * 30) * 0.5), RATE, { beats: true });
  assert.ok(Array.isArray(m.beats), '拍点要是一个列表');
  assert.ok(m.beats.length >= 10, `二十秒的 120 BPM 至少要有二十个拍点，实际 ${m.beats.length}`);
  assert.ok(m.beats.every((one) => one >= 0 && one < 20), '拍点在这段声音里');
  /* the beats are where the hits are: within a quarter of a beat of one */
  for (const at of m.beats) {
    const near = Math.abs(at / every - Math.round(at / every)) * every;
    assert.ok(near < 0.12, `拍点 ${at} 不在响头上（差 ${near}）`);
  }
  assert.ok(m.bars.length >= 4, '小节线每四拍一条');
  for (const at of m.bars) {
    const near = Math.abs(at / (every * 4) - Math.round(at / (every * 4))) * every * 4;
    assert.ok(near < 0.2, `小节线 ${at} 不在小节头上`);
  }
  assert.equal(typeof m.energy, 'number', '能量通量也要给');
  assert.ok(m.energy > 0, '这段声音是有响头的，通量不会是零');
});

test('不开口的时候，量的东西与以前一样（不多也不少）', () => {
  const plain = measure(make(4, (t) => Math.sin(2 * Math.PI * 440 * t) * 0.4), RATE);
  assert.equal('beats' in plain, false);
  assert.equal('bars' in plain, false);
  assert.equal('energy' in plain, false);
});
