import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audioFxPreviewPlan } from './audio-fx-preview.ts';
import type { FilmAudioFx } from '../../../../src/film-doc.d.mts';

test('an empty chain inserts no real-time processors', () => {
  assert.deepEqual(audioFxPreviewPlan(undefined), []);
  assert.deepEqual(audioFxPreviewPlan([]), []);
});

test('EQ bands become bounded biquad settings in chain order', () => {
  const chain: FilmAudioFx[] = [{ type: 'eq', params: { bands: [
    { type: 'highpass', freq: 80, q: 0.7, gainDb: 12 },
    { type: 'peaking', freq: 1000, q: 2, gainDb: -4 },
  ] } }];
  assert.deepEqual(audioFxPreviewPlan(chain), [
    { kind: 'eq', type: 'highpass', frequency: 80, q: 0.7, gainDb: 0 },
    { kind: 'eq', type: 'peaking', frequency: 1000, q: 2, gainDb: -4 },
  ]);
});

test('both decoded and streaming playback route effects before fades and volume', () => {
  const source = readFileSync(new URL('./player.ts', import.meta.url), 'utf8');
  const wiring = source.match(/this\.audioStage\(s, source, made\)\.connect\(gain\);/g) ?? [];
  assert.equal(wiring.length, 2, 'decoded and media-element paths share the same stage order');
  assert.doesNotMatch(source, /source\.connect\(gain\)/);
});

test('compressor, gate and limiter map to Web Audio dynamics settings', () => {
  const chain: FilmAudioFx[] = [
    { type: 'compressor', params: { thresholdDb: -18, ratio: 4, attackMs: 10, releaseMs: 250, kneeDb: 6, makeupDb: 6 } },
    { type: 'gate', params: { thresholdDb: -50, attackMs: 5, releaseMs: 100 } },
    { type: 'limiter', params: { ceilingDb: -1, releaseMs: 60 } },
  ];
  const plan = audioFxPreviewPlan(chain);
  assert.equal(plan[0]?.kind, 'compressor');
  assert.deepEqual(plan[0], {
    kind: 'compressor', thresholdDb: -18, kneeDb: 6, ratio: 4,
    attack: 0.01, release: 0.25, makeupGain: 10 ** (6 / 20),
  });
  assert.deepEqual(plan[1], { kind: 'gate', thresholdDb: -50, ratio: 20, attack: 0.005, release: 0.1, approximate: true });
  assert.deepEqual(plan[2], { kind: 'limiter', thresholdDb: -1, ratio: 20, attack: 0.005, release: 0.06, approximate: true });
});
