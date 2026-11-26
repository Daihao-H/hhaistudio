import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_FX_KINDS, addAudioFx, addEqBand, audioFxEdit, audioFxParamsOf, moveAudioFx,
  removeAudioFx, removeEqBand, setAudioFxParam, setEqBandParam,
} from './audio-fx.ts';
import type { FilmAudioFx } from '../../../../../src/film-doc.d.mts';

const eq = (): FilmAudioFx => ({ type: 'eq', params: { bands: [{ type: 'peaking', freq: 1000, q: 1, gainDb: 0 }] } });

test('each audio processor starts with the shared export defaults', () => {
  assert.deepEqual(AUDIO_FX_KINDS, ['eq', 'compressor', 'gate', 'limiter']);
  assert.deepEqual(addAudioFx([], 'eq'), [eq()]);
  assert.deepEqual(addAudioFx([], 'compressor'), [{
    type: 'compressor', params: { thresholdDb: -18, ratio: 4, attackMs: 10, releaseMs: 250, kneeDb: 6, makeupDb: 0 },
  }]);
  assert.deepEqual(addAudioFx([], 'gate'), [{ type: 'gate', params: { thresholdDb: -50, attackMs: 10, releaseMs: 250 } }]);
  assert.deepEqual(addAudioFx([], 'limiter'), [{ type: 'limiter', params: { ceilingDb: -1, releaseMs: 60 } }]);
});

test('adding, removing and moving processors is immutable and preserves order', () => {
  const original: FilmAudioFx[] = [];
  const chain = [...addAudioFx(original, 'gate'), ...addAudioFx(original, 'limiter'), ...addAudioFx(original, 'compressor')];
  assert.deepEqual(original, []);
  assert.deepEqual(chain.map((item) => item.type), ['gate', 'limiter', 'compressor']);
  assert.deepEqual(moveAudioFx(chain, 2, 0).map((item) => item.type), ['compressor', 'gate', 'limiter']);
  assert.deepEqual(chain.map((item) => item.type), ['gate', 'limiter', 'compressor']);
  assert.deepEqual(removeAudioFx(chain, 1).map((item) => item.type), ['gate', 'compressor']);
  assert.deepEqual(moveAudioFx(chain, -1, 0), chain);
  assert.deepEqual(moveAudioFx(chain, 0, 99).map((item) => item.type), ['limiter', 'compressor', 'gate']);
  assert.deepEqual(removeAudioFx(chain, 99), chain);
});

test('processor parameters update without mutating the saved chain', () => {
  const chain = addAudioFx([], 'compressor');
  const changed = setAudioFxParam(chain, 0, 'thresholdDb', -30);
  assert.equal(audioFxParamsOf(changed[0]).thresholdDb, -30);
  assert.equal(audioFxParamsOf(chain[0]).thresholdDb, -18);
  assert.deepEqual(setAudioFxParam(chain, 4, 'thresholdDb', -30), chain);
  assert.deepEqual(setAudioFxParam(chain, 0, 'unknown', 1), chain);
});

test('legal omitted parameters expose defaults and remain editable', () => {
  const partial = [
    { type: 'compressor', params: { ratio: 3 } },
    { type: 'gate', params: { thresholdDb: -42 } },
    { type: 'limiter', params: { ceilingDb: -2 } },
  ] as unknown as FilmAudioFx[];
  assert.equal(audioFxParamsOf(partial[0]).thresholdDb, -18);
  assert.equal(audioFxParamsOf(partial[0]).releaseMs, 250);
  const changed = setAudioFxParam(partial, 0, 'thresholdDb', -30);
  assert.deepEqual(audioFxParamsOf(changed[0]), {
    thresholdDb: -30, ratio: 3, attackMs: 10, releaseMs: 250, kneeDb: 6, makeupDb: 0,
  });
  assert.equal(setAudioFxParam(partial, 1, 'attackMs', 20)[1] && audioFxParamsOf(setAudioFxParam(partial, 1, 'attackMs', 20)[1]).attackMs, 20);
  const eq = [{ type: 'eq', params: { bands: [{ type: 'peaking', freq: 800 }] } }] as unknown as FilmAudioFx[];
  assert.deepEqual(setEqBandParam(eq, 0, 0, 'gainDb', 4)[0],
    { type: 'eq', params: { bands: [{ type: 'peaking', freq: 800, gainDb: 4 }] } });
});

test('EQ bands can be added, edited and removed, including their filter type', () => {
  const chain = addAudioFx([], 'eq');
  const two = addEqBand(chain, 0);
  assert.equal((two[0] as Extract<FilmAudioFx, { type: 'eq' }>).params.bands.length, 2);
  const changed = setEqBandParam(two, 0, 1, 'type', 'highpass');
  assert.deepEqual((changed[0] as Extract<FilmAudioFx, { type: 'eq' }>).params.bands[1],
    { type: 'highpass', freq: 1000, q: 1, gainDb: 0 });
  const tuned = setEqBandParam(changed, 0, 1, 'freq', 250);
  assert.equal((tuned[0] as Extract<FilmAudioFx, { type: 'eq' }>).params.bands[1]?.freq, 250);
  assert.equal((two[0] as Extract<FilmAudioFx, { type: 'eq' }>).params.bands[1]?.freq, 1000);
  assert.equal((removeEqBand(tuned, 0, 0)[0] as Extract<FilmAudioFx, { type: 'eq' }>).params.bands.length, 1);
  let full = addAudioFx([], 'eq');
  for (let i = 1; i < 6; i++) full = addEqBand(full, 0);
  assert.equal((addEqBand(full, 0)[0] as Extract<FilmAudioFx, { type: 'eq' }>).params.bands.length, 6);
});

test('one clip edit writes the ordered chain and an empty or unchanged chain writes nothing', () => {
  const chain = addAudioFx([], 'limiter');
  assert.deepEqual(audioFxEdit('film.html#0.0', chain, null), [{ loc: 'film.html#0.0', prop: 'audioFx', value: chain, from: null }]);
  assert.deepEqual(audioFxEdit('film.html#0.0', [], chain), [{ loc: 'film.html#0.0', prop: 'audioFx', value: null, from: chain }]);
  assert.deepEqual(audioFxEdit('film.html#0.0', chain, chain), []);
});

test('a clip accepts at most the document limit of 200 processors', () => {
  let chain: FilmAudioFx[] = [];
  for (let i = 0; i < 200; i++) chain = addAudioFx(chain, 'limiter');
  assert.equal(chain.length, 200);
  assert.equal(addAudioFx(chain, 'gate').length, 200);
});
