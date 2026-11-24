import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { fixedEditsOf, fixedParamsOf, gainOfDb, dbOfGain, isFixedId, nonDefaultFixedOf } from './fixed-mapping.ts';
import { filmGainDbToVolume, filmVolumeToGainDb } from '../film.ts';
import { FIXED_IDS } from './model.ts';

const clip = {
  id: 'c1',
  src: 'a.mp4',
  box: { x: 4, y: 8, w: 100, h: 50, r: 3 },
  style: 'opacity: 0.5; mix-blend-mode: screen; mask-image: linear-gradient(#000, transparent)',
  speed: 1.5,
  volume: 2,
  overrides: [{ fade: [0.5, 0.25] }],
};

test('fixed params read box, style, speed, volume and fade from existing fields', () => {
  assert.deepEqual(fixedParamsOf(clip, FIXED_IDS.motion), { x: 4, y: 8, w: 100, h: 50, r: 3 });
  assert.deepEqual(fixedParamsOf(clip, FIXED_IDS.opacity), { opacity: 50, blend: 'screen', mask: true });
  assert.deepEqual(fixedParamsOf(clip, FIXED_IDS.speed), { speed: 1.5 });
  const volume = fixedParamsOf(clip, FIXED_IDS.volume);
  assert.equal(volume.gainDb, filmVolumeToGainDb(2));
  assert.equal(volume.muted, false);
  assert.equal(volume.fadeIn, 0.5);
  assert.equal(volume.fadeOut, 0.25);
});

test('defaults are read as defaults on a clip with no fixed fields', () => {
  assert.deepEqual(fixedParamsOf({ src: 'a.mp4', id: 'c' }, FIXED_IDS.motion), { x: 0, y: 0, w: 0, h: 0, r: 0 });
  assert.deepEqual(fixedParamsOf({ src: 'a.mp4', id: 'c' }, FIXED_IDS.opacity), { opacity: 100, blend: 'normal', mask: false });
  assert.deepEqual(fixedParamsOf({ src: 'a.mp4', id: 'c' }, FIXED_IDS.volume), { gainDb: 0, muted: false, fadeIn: 0, fadeOut: 0 });
});

test('edits go back to props of existing fields, never to fx', () => {
  assert.deepEqual(fixedEditsOf('film.html#0.0', clip, FIXED_IDS.motion, { x: 12 }), [{
    op: 'props',
    edits: [{ clip: 'c1', prop: 'box', value: { x: 12, y: 8, w: 100, h: 50, r: 3 } }],
  }]);
  assert.deepEqual(fixedEditsOf('c1', clip, FIXED_IDS.opacity, { opacity: 75 }), [{
    op: 'props',
    edits: [{ clip: 'c1', prop: 'style', value: 'opacity: 75%; mix-blend-mode: screen; mask-image: linear-gradient(#000, transparent)' }],
  }]);
  assert.deepEqual(fixedEditsOf('c1', clip, FIXED_IDS.speed, { speed: 1 }), [{
    op: 'props',
    edits: [{ clip: 'c1', prop: 'speed', value: null }],
  }]);
  assert.deepEqual(fixedEditsOf('c1', clip, FIXED_IDS.volume, { gainDb: 0 }), [{
    op: 'props',
    edits: [{ clip: 'c1', prop: 'volume', value: filmGainDbToVolume(0) === 1 ? null : 1 }],
  }]);
});

test('fade edits use the clip-own override as seconds, through the fade prop', () => {
  assert.deepEqual(fixedEditsOf('c1', clip, FIXED_IDS.volume, { fadeIn: 1 }), [{
    op: 'props',
    edits: [{ clip: 'c1', prop: 'fade', value: [1, 0.25] }],
  }]);
  assert.deepEqual(fixedEditsOf('c1', clip, FIXED_IDS.volume, { muted: true }), [{
    op: 'props',
    edits: [{ clip: 'c1', prop: 'volume', value: 0 }],
  }]);
  assert.deepEqual(fixedEditsOf('c1', clip, FIXED_IDS.volume, {}), []);
});

test('only non-default fixed items appear in the badge group', () => {
  assert.deepEqual(nonDefaultFixedOf(clip).sort(), [FIXED_IDS.motion, FIXED_IDS.opacity, FIXED_IDS.speed, FIXED_IDS.volume].sort());
  assert.deepEqual(nonDefaultFixedOf({ src: 'a.mp4', id: 'c' }), []);
  assert.equal(isFixedId(FIXED_IDS.channelVolume), true);
  assert.deepEqual(nonDefaultFixedOf({
    src: 'a.mp3', id: 'c', channelVolume: { left: 0.5 }, panner: { balance: 0.4 },
  }).sort(), [FIXED_IDS.channelVolume, FIXED_IDS.panner].sort());
});

test('channel levels read as dB and are written back as the linear gain the document keeps', () => {
  const flat = { src: 'a.mp3', id: 'c' };
  assert.deepEqual(fixedParamsOf(flat, FIXED_IDS.channelVolume), { left: 0, right: 0 });
  /* 0.501 is what −6 dB is, to three decimals */
  assert.deepEqual(fixedParamsOf({ ...flat, channelVolume: { left: 0.501, right: 1 } }, FIXED_IDS.channelVolume),
    { left: -6, right: 0 });
  /* silence has no dB: it reads as the slider's floor, not as a made-up number */
  assert.equal(dbOfGain(0), -60);

  assert.deepEqual(fixedEditsOf('c', flat, FIXED_IDS.channelVolume, { left: -6 }), [{
    op: 'props',
    edits: [{ clip: 'c', prop: 'channelVolume', value: { left: 0.501 } }],
  }]);
  /* back to 0 dB on the only changed side: the field goes rather than staying at {left: 1} */
  assert.deepEqual(fixedEditsOf('c', { ...flat, channelVolume: { left: 0.501 } }, FIXED_IDS.channelVolume, { left: 0 }), [{
    op: 'props',
    edits: [{ clip: 'c', prop: 'channelVolume', value: null }],
  }]);
  /* the dB range is clamped to the sliders', both ways */
  assert.equal(gainOfDb(-600), 0.001);
  assert.ok(Math.abs(gainOfDb(60) - 3.981) < 1e-9);
  assert.equal(dbOfGain(gainOfDb(-6)), -6, 'a value set in dB reads back as it was set');
});

test('the panner writes balance and mode, and a centred balance is not written', () => {
  const flat = { src: 'a.mp3', id: 'c' };
  assert.deepEqual(fixedParamsOf({ ...flat, panner: { balance: -0.4, mode: 'pan' } }, FIXED_IDS.panner),
    { balance: -0.4, mode: 'pan' });
  assert.deepEqual(fixedParamsOf(flat, FIXED_IDS.panner), { balance: 0, mode: 'balance' });

  assert.deepEqual(fixedEditsOf('c', flat, FIXED_IDS.panner, { balance: 0.5 }), [{
    op: 'props',
    edits: [{ clip: 'c', prop: 'panner', value: { balance: 0.5, mode: 'balance' } }],
  }]);
  /* the mode alone is a real setting: pan and balance part ways once the balance leaves the centre */
  assert.deepEqual(fixedEditsOf('c', flat, FIXED_IDS.panner, { mode: 'pan' }), [{
    op: 'props',
    edits: [{ clip: 'c', prop: 'panner', value: { mode: 'pan' } }],
  }]);
  assert.deepEqual(fixedEditsOf('c', { ...flat, panner: { balance: 0.5 } }, FIXED_IDS.panner, { balance: 0 }), [{
    op: 'props',
    edits: [{ clip: 'c', prop: 'panner', value: null }],
  }]);
  /* film-doc only asks that the balance is finite; the card keeps it on −1…1 */
  assert.deepEqual(fixedEditsOf('c', flat, FIXED_IDS.panner, { balance: 3 }), [{
    op: 'props',
    edits: [{ clip: 'c', prop: 'panner', value: { balance: 1, mode: 'balance' } }],
  }]);
});
