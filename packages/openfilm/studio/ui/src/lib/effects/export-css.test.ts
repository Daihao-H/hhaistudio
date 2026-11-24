import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { fxPatchOf, fxCssForFilm, clipMediaKind } from './export-css.ts';
import { EFFECT_IDS } from './defaults.ts';

const chain = (effects: unknown[]) => ({ effects });

test('a committed chain becomes only the properties it changes (E-10b)', () => {
  const clip = {
    id: 'c1',
    src: 'a.mp4',
    style: 'left: 0px; top: 0px; filter: brightness(0.9)',
    fx: chain([
      { id: 'b1', effectId: EFFECT_IDS.brightness, params: { amount: 20 }, enabled: true },
      { id: 's1', effectId: EFFECT_IDS.dropShadow, params: { x: 0, y: 4, blur: 8 }, enabled: true },
    ]),
  };
  const patch = fxPatchOf(clip, 'video');
  assert.ok(patch, 'a live chain yields a patch');
  assert.equal(patch.clipId, 'c1');
  /* the new brightness takes the brightness slot (the same way the editor's preview composes it), shadow follows */
  assert.match(patch.set.filter ?? '', /brightness\(1\.2\)/);
  assert.doesNotMatch(patch.set.filter ?? '', /brightness\(0\.9\)/);
  assert.match(patch.set.filter ?? '', /drop-shadow\(/);
  /* the clip's own box properties are never part of the effect patch */
  assert.equal(patch.set.left, undefined);
  assert.equal(patch.set.top, undefined);
});

test('no chain, all-disabled chain and no-op chain carry no patch', () => {
  assert.equal(fxPatchOf({ id: 'a', src: 'a.png', style: 'left: 0px' }, 'video'), null);
  assert.equal(fxPatchOf({ id: 'a', src: 'a.png', fx: chain([]) }, 'video'), null);
  assert.equal(fxPatchOf({
    id: 'a', src: 'a.png',
    fx: chain([{ id: 'x', effectId: EFFECT_IDS.brightness, params: { amount: 0 }, enabled: true }]),
  }, 'video'), null, 'a zero adjustment changes nothing');
  assert.equal(fxPatchOf({
    src: 'a.png',
    fx: chain([{ id: 'x', effectId: EFFECT_IDS.brightness, params: { amount: 30 }, enabled: true }]),
  }, 'video'), null, 'a clip with no id cannot be targeted');
});

test('a disabled effect is excluded but the rest of the chain stays', () => {
  const patch = fxPatchOf({
    id: 'c', src: 'a.png', style: '',
    fx: chain([
      { id: 'off', effectId: EFFECT_IDS.brightness, params: { amount: 90 }, enabled: false },
      { id: 'on', effectId: EFFECT_IDS.contrast, params: { amount: 25 }, enabled: true },
    ]),
  }, 'video');
  assert.ok(patch);
  assert.match(patch.set.filter ?? '', /contrast\(1\.25\)/);
  assert.doesNotMatch(patch.set.filter ?? '', /brightness\(1\.9\)/);
});

test('a film carries one patch per affected clip, in document order (E-10b)', () => {
  const made = (id: string, effectId: string, enabled = true) => ({
    id, src: 'a.mp4', style: '', fx: chain([{ id: `i-${id}`, effectId, params: { amount: 20 }, enabled }]),
  });
  const film = { tracks: [
    { clips: [made('c1', EFFECT_IDS.brightness), { id: 'c2', src: 'b.mp4' }] },
    { clips: [made('c3', EFFECT_IDS.saturate), made('c4', EFFECT_IDS.hue, false)] },
  ] };
  assert.deepEqual(fxCssForFilm(film).map((p) => p.clipId), ['c1', 'c3']);
});

test('media kind follows the clip source, so preview adapters read the same context', () => {
  assert.equal(clipMediaKind({ src: 'a.mp4' }), 'video');
  assert.equal(clipMediaKind({ src: 'bed.mp3' }), 'audio');
  assert.equal(clipMediaKind({ src: 'card.html' }), 'mg');
  assert.equal(clipMediaKind({ src: 'photo.png' }), 'image');
  assert.equal(clipMediaKind({ kind: 'sound' }), 'audio');
  assert.equal(clipMediaKind({ kind: 'still' }), 'image');
});
