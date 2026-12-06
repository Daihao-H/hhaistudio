import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { fxPatchOf, fxCssForFilm, fxAnimationsForFilm, clipMediaKind } from './export-css.ts';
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

test('the alpha-compositing effects reach the baked CSS, so a still or a frame really draws them', () => {
  const one = (effectId: string, params: Record<string, unknown>) =>
    fxPatchOf({ id: 'x', src: 'a.png', style: '', fx: chain([{ id: 'i', effectId, params, enabled: true }]) }, 'video');
  /* a stroke is an outline, not a filter — it has to be carried as the declaration the preview composed */
  const stroke = one(EFFECT_IDS.stroke, { width: 3, color: '#ff0000', position: 'outside' });
  assert.ok(stroke);
  assert.match(stroke!.set.outline ?? '', /3px solid #ff0000/);
  /* an inner shadow is a box-shadow */
  const inner = one(EFFECT_IDS.innerShadow, { x: 1, y: 2, blur: 3 });
  assert.ok(inner);
  assert.match(inner!.set['box-shadow'] ?? '', /inset 1px 2px 3px/);
  /* a drop shadow is a drop-shadow() in the filter slot */
  const shadow = one(EFFECT_IDS.dropShadow, { x: 0, y: 4, blur: 8 });
  assert.ok(shadow);
  assert.match(shadow!.set.filter ?? '', /drop-shadow\(/);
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

test('M3-1: new primary parameters are baked into the same CSS the preview paints', () => {
  const withPrimary = (params: Record<string, number>) => ({
    id: 'p', src: 'a.mp4', style: '',
    fx: chain([{ id: 'i', effectId: EFFECT_IDS.colorPrimary, params, enabled: true }]),
  });
  /* a neutral primary changes nothing, so it is not baked at all */
  assert.equal(fxPatchOf(withPrimary({ blackPoint: 0, whitePoint: 1, highlight: 0, shadow: 0 }), 'video'), null);
  /* a lifted black point produces the feComponentTransfer part both preview and export share */
  const patch = fxPatchOf(withPrimary({ blackPoint: 0.4, whitePoint: 0.9 }), 'video');
  assert.ok(patch, 'a graded primary yields a patch');
  assert.match(patch!.set.filter ?? '', /data:image\/svg\+xml/);
  assert.match(patch!.set.filter ?? '', /feComponentTransfer/);
  /* the film-level bake carries the very same patch for that clip */
  const film = { tracks: [{ clips: [withPrimary({ blackPoint: 0.4, whitePoint: 0.9 })] }] };
  assert.deepEqual(fxCssForFilm(film), [patch]);
});

test('M3-2: a wheel luma is baked into the same CSS the preview paints', () => {
  const withWheels = (params: Record<string, number>) => ({
    id: 'w', src: 'a.mp4', style: '',
    fx: chain([{ id: 'i', effectId: EFFECT_IDS.colorWheels, params, enabled: true }]),
  });
  /* a neutral wheel changes nothing, so it is not baked at all */
  assert.equal(fxPatchOf(withWheels({ shadowLuma: 0, midLuma: 0, highLuma: 0 }), 'video'), null);
  /* a luma on its own is a real picture change, and it is the preview's own feComponentTransfer part */
  const patch = fxPatchOf(withWheels({ shadowLuma: 40 }), 'video');
  assert.ok(patch, 'a lifted shadow luma yields a patch');
  assert.match(patch!.set.filter ?? '', /data:image\/svg\+xml/);
  assert.match(patch!.set.filter ?? '', /feComponentTransfer/);
  const film = { tracks: [{ clips: [withWheels({ midLuma: -30 })] }] };
  assert.equal(fxCssForFilm(film).length, 1, 'the film-level bake carries the luma clip');
});

test('M3-4: an HSL target is baked into the same CSS the preview paints', () => {
  const withHsl = (params: Record<string, number>) => ({
    id: 'h', src: 'a.mp4', style: '',
    fx: chain([{ id: 'i', effectId: EFFECT_IDS.colorHsl, params, enabled: true }]),
  });
  /* a neutral target changes nothing, so it is not baked at all */
  assert.equal(fxPatchOf(withHsl({}), 'video'), null);
  assert.equal(fxPatchOf(withHsl({ strength: 0, shiftHue: 30 }), 'video'), null);
  /* a real shift produces the planar SVG part both preview and export share */
  const patch = fxPatchOf(withHsl({ hueCenter: 120, shiftHue: 20 }), 'video');
  assert.ok(patch, 'a shifted HSL target yields a patch');
  assert.match(patch!.set.filter ?? '', /data:image\/svg\+xml/);
  assert.match(patch!.set.filter ?? '', /feColorMatrix/);
  assert.match(patch!.set.filter ?? '', /feFuncA/);
  const film = { tracks: [{ clips: [withHsl({ hueCenter: 240, shiftSat: 15 })] }] };
  assert.equal(fxCssForFilm(film).length, 1, 'the film-level bake carries the HSL clip');
});

test('M3-5: the L band bakes into the same CSS; denoise is an export-plan promise only', () => {
  const withHsl = (params: Record<string, number>) => ({
    id: 'hl', src: 'a.mp4', style: '',
    fx: chain([{ id: 'i', effectId: EFFECT_IDS.colorHsl, params, enabled: true }]),
  });
  /* a picked L band is a real selection change even with no hue/saturation shift */
  const patch = fxPatchOf(withHsl({ lMin: 30, lMax: 70, shiftHue: 10 }), 'video');
  assert.ok(patch, 'the L band is baked, not only the hue bucket');
  assert.match(patch!.set.filter ?? '', /data:image\/svg\+xml/);
  /* denoise alone paints nothing in the CSS: it lives in the export plan, never a fake preview */
  assert.equal(fxPatchOf(withHsl({ denoiseLuma: 40, denoiseChroma: 20 }), 'video'), null,
    'denoise never invents a CSS filter');
  const film = { tracks: [{ clips: [withHsl({ lMin: 30, lMax: 70, shiftHue: 10 })] }] };
  assert.equal(fxCssForFilm(film).length, 1, 'the film-level bake carries the secondary HSL clip');
});

test('M3-6: the look is baked into the same CSS the preview paints', () => {
  const withLook = (params: Record<string, number | string>) => ({
    id: 'l', src: 'a.mp4', style: '',
    fx: chain([{ id: 'i', effectId: EFFECT_IDS.lookCreative, params, enabled: true }]),
  });
  /* an untouched look changes nothing, so it is not baked at all */
  assert.equal(fxPatchOf(withLook({}), 'video'), null);
  assert.equal(fxPatchOf(withLook({ strength: 0, vibrance: 50, fade: 40 }), 'video'), null,
    'a look at strength 0 is the picture as it was');
  /* a real look produces the SVG part both preview and export share */
  const patch = fxPatchOf(withLook({ vibrance: 40 }), 'video');
  assert.ok(patch, 'a graded look yields a patch');
  assert.match(patch!.set.filter ?? '', /data:image\/svg\+xml/);
  assert.match(patch!.set.filter ?? '', /feColorMatrix/);
  assert.match(patch!.set.filter ?? '', /feComponentTransfer/);
  const film = { tracks: [{ clips: [withLook({ fade: 30, shadowTint: '#ff0000' })] }] };
  assert.equal(fxCssForFilm(film).length, 1, 'the film-level bake carries the look clip');
});

test('M3-3: grading curves are baked into the same CSS the preview paints', () => {
  const withCurves = (params: Record<string, string>) => ({
    id: 'v', src: 'a.mp4', style: '',
    fx: chain([{ id: 'i', effectId: EFFECT_IDS.colorCurves, params, enabled: true }]),
  });
  /* neutral or absent curves change nothing, so they are not baked at all */
  assert.equal(fxPatchOf(withCurves({}), 'video'), null);
  assert.equal(fxPatchOf(withCurves({ master: '', red: '', green: '', blue: '' }), 'video'), null);
  assert.equal(fxPatchOf(withCurves({ master: '0/0 1/1' }), 'video'), null, 'a written diagonal is still the identity');
  /* a shaped curve produces the feComponentTransfer part the preview and export share */
  const patch = fxPatchOf(withCurves({ master: '0/0 0.5/0.8 1/1' }), 'video');
  assert.ok(patch, 'a graded curve yields a patch');
  assert.match(patch!.set.filter ?? '', /data:image\/svg\+xml/);
  assert.match(patch!.set.filter ?? '', /feComponentTransfer/);
  const film = { tracks: [{ clips: [withCurves({ red: '0/0 0.5/0.3 1/1' })] }] };
  assert.equal(fxCssForFilm(film).length, 1, 'the film-level bake carries the curve clip');
});

test('media kind follows the clip source, so preview adapters read the same context', () => {
  assert.equal(clipMediaKind({ src: 'a.mp4' }), 'video');
  assert.equal(clipMediaKind({ src: 'bed.mp3' }), 'audio');
  assert.equal(clipMediaKind({ src: 'card.html' }), 'mg');
  assert.equal(clipMediaKind({ src: 'photo.png' }), 'image');
  assert.equal(clipMediaKind({ kind: 'sound' }), 'audio');
  assert.equal(clipMediaKind({ kind: 'still' }), 'image');
});

/** A clip whose brightness is keyframed from 0 at source second 2 to 100 at source second 4, shown from film second 10. */
const animatedFilm = (ease?: string, keyframes = [{ t: 2, value: 0, ease }, { t: 4, value: 100 }]) => ({
  tracks: [{ clips: [{
    id: 'c1', src: 'a.mp4', style: '', at: 10, time: [2, 8], speed: 1,
    fx: chain([{ id: 'i', effectId: EFFECT_IDS.brightness, params: { amount: 0 }, enabled: true, keyframes: { amount: keyframes } }]),
  }, {
    id: 'c2', src: 'b.mp4', style: '',
    fx: chain([{ id: 's', effectId: EFFECT_IDS.contrast, params: { amount: 40 }, enabled: true }]),
  }] }],
});

test('E-13: a keyframed clip becomes an animation on the clip’s own clock', () => {
  const animations = fxAnimationsForFilm(animatedFilm());
  assert.equal(animations.length, 1, 'only the keyframed clip animates');
  const one = animations[0]!;
  assert.equal(one.clipId, 'c1');
  /* source 2 → 4 is two seconds of film at speed 1, so the animation runs 0 → 2s */
  assert.equal(one.duration, 2);
  assert.deepEqual(one.stops.map((stop) => stop.offset), [0, 1]);
  assert.equal(one.stops[0]!.set.filter, 'none', 'the first frame is brightness 0, which writes no filter');
  assert.match(one.stops[1]!.set.filter ?? '', /brightness\(2\)/);
});

test('E-13: exported keyframe offsets follow a clip’s speed curve', () => {
  const film = animatedFilm();
  Object.assign(film.tracks[0].clips[0], {
    speed: 9, speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }, { at: 2, speed: 2 }],
  });
  const one = fxAnimationsForFilm(film)[0]!;
  assert.ok(Math.abs(one.duration - (Math.log(3) / 2 + Math.log(3 / 2))) < 1e-12);
  assert.deepEqual(one.stops.map((stop) => stop.offset), [0, 1]);
});

test('E-13: an eased segment is sampled, so a linear animation follows the preview’s curve', () => {
  const eased = fxAnimationsForFilm(animatedFilm('ease-in'))[0]!;
  assert.ok(eased.stops.length > 2, 'interior stops carry the curve between the keyframes');
  const middle = eased.stops[Math.floor(eased.stops.length / 2)]!;
  assert.notEqual(middle.set.filter, eased.stops[0]!.set.filter);
  assert.notEqual(middle.set.filter, eased.stops[eased.stops.length - 1]!.set.filter);
});

test('E-13: a keyframed clip carries no static patch, a static one still does', () => {
  assert.deepEqual(fxCssForFilm(animatedFilm()).map((patch) => patch.clipId), ['c2'],
    'two writers for one property would pin the animation to one instant');
});

test('E-13: frames before the in-point clamp to the clip’s first second instead of a negative offset', () => {
  const early = fxAnimationsForFilm(animatedFilm(undefined, [{ t: 0, value: 0 }, { t: 3, value: 60 }]))[0]!;
  assert.deepEqual(early.stops.map((stop) => stop.offset), [0, 1]);
  assert.match(early.stops[0]!.set.filter ?? '', /^none$/, 'a frame before the in-point reads at the start, with no filter');
  assert.equal(early.duration, 1, 'the last frame is one film second past the in-point');
});

test('E-13: a patch at a film second reads the frames there, so a per-frame bake follows the animation', () => {
  const film = animatedFilm();
  /* film second 10.5 is source second 2.5: a quarter into 0 → 100 */
  const at = fxCssForFilm(film, 10.5).find((patch) => patch.clipId === 'c1');
  assert.ok(at, 'a timed bake carries the keyframed clip');
  assert.match(at!.set.filter ?? '', /brightness\(1\.25\)/);
  assert.equal(fxCssForFilm(film).some((patch) => patch.clipId === 'c1'), false,
    'without a second the animation alone writes it');
  assert.equal(fxCssForFilm(film, 9).some((patch) => patch.clipId === 'c1'), false,
    'a second where the animation is at its first value changes nothing');
  /* the direct form takes the source second a keyframe is written on */
  const direct = fxPatchOf(film.tracks[0]!.clips[0]!, 'video', undefined, 4);
  assert.match(direct!.set.filter ?? '', /brightness\(2\)/);
  assert.deepEqual(fxCssForFilm(film, 10.5).map((patch) => patch.clipId), ['c1', 'c2'],
    'the static clip beside it still bakes as before');
});
