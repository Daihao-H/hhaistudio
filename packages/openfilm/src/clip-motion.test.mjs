import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  animationsOf, motionName, motionPrefix, readMotion, readMotionOff, readMotionOffEntries, shiftMotion, valueAt, withAnimations, withMotionOff, withPreset, writeMotion,
} from './clip-motion.mjs';

const clip = { id: 'intro', style: 'object-fit: cover; animation: shake .3s linear both' };
const motion = {
  scale: [{ t: 0.5, v: 1, ease: 'ease-out' }, { t: 2, v: 1.2 }],
  translate: [{ t: 0, v: [0, 0] }, { t: 1, v: [120, -40], ease: 'hold' }, { t: 1.5, v: [0, 0] }],
};

test('a clip id a cut gives it (`clip~b`) still names valid keyframes, and reads back under the same name', () => {
  /* `~` cannot sit in a CSS ident, and the server's keyframes op takes CSS idents only: the split half's name is encoded */
  assert.equal(motionPrefix('open~b'), 'open_7e_b');
  assert.equal(motionName('open~b', 'translate'), 'open_7e_b--translate');
  assert.match(motionName('open~b', 'translate'), /^-?[A-Za-z_][\w-]*$/);
  /* a valid id is left exactly as it was: no document is migrated */
  assert.equal(motionName('intro_2', 'scale'), 'intro_2--scale');
  assert.equal(motionName('3d', 'scale'), '_3d--scale');
  const half = writeMotion({ id: 'open~b' }, { scale: [{ t: 0, v: 1 }, { t: 1, v: 2 }] });
  assert.ok(half.keyframes['open_7e_b--scale']);
  assert.deepEqual(readMotion({ id: 'open~b', style: half.style }, half.keyframes), { scale: [{ t: 0, v: 1 }, { t: 1, v: 2 }] });
});

test('keyframes are written one animation a property, at seconds of the clip, other animations kept', () => {
  const { style, keyframes } = writeMotion(clip, motion);
  assert.equal(style, 'object-fit: cover; animation: shake .3s linear both, intro--translate 1.5s linear both, intro--scale 2s linear both');
  assert.equal(keyframes['intro--scale'], '/* held */ 0% { scale: 1 } 25% { scale: 1; animation-timing-function: cubic-bezier(0, 0, 0.58, 1) } 100% { scale: 1.2 }');
  assert.equal(keyframes['intro--rotate'], null);
  /* and read back as they were */
  assert.deepEqual(readMotion({ id: 'intro', style }, keyframes), motion);
});

test('a switched-off animation keeps its keyframes and timing in the style, and switching it on writes it back', () => {
  const off = writeMotion(clip, motion, ['scale']);
  assert.match(off.style, /--kf-off-scale: intro--scale 2s linear both/);
  assert.doesNotMatch(off.style, /animation: [^;]*intro--scale/);
  /* the frames stay in the film's @keyframes: the switch takes nothing away */
  assert.equal(off.keyframes['intro--scale'], '/* held */ 0% { scale: 1 } 25% { scale: 1; animation-timing-function: cubic-bezier(0, 0, 0.58, 1) } 100% { scale: 1.2 }');
  assert.deepEqual(readMotion({ id: 'intro', style: off.style }, off.keyframes), { translate: motion.translate });
  assert.deepEqual(readMotionOff({ id: 'intro', style: off.style }, off.keyframes), { scale: motion.scale });
  assert.deepEqual(readMotionOffEntries({ id: 'intro', style: off.style }), { scale: 'intro--scale 2s linear both' });

  /* on again: the same animation, at the same seconds and with the same frames */
  const on = writeMotion({ id: 'intro', style: off.style }, motion, []);
  assert.match(on.style, /animation: [^;]*intro--scale 2s linear both/);
  assert.doesNotMatch(on.style, /--kf-off-scale/);
  assert.deepEqual(readMotion({ id: 'intro', style: on.style }, { ...off.keyframes, ...on.keyframes }), motion);

  /* a property whose frames are gone leaves no switched-off entry behind */
  const cleared = writeMotion({ id: 'intro', style: off.style }, { translate: motion.translate }, []);
  assert.doesNotMatch(cleared.style, /--kf-off-scale/);
  assert.equal(cleared.keyframes['intro--scale'], null);
  assert.equal(withMotionOff('object-fit: cover', {}), 'object-fit: cover');
});

test('a preset animation is not an off entry: before and after a switch it stays as it was', () => {
  const style = 'object-fit: cover; animation: motion-in-zoom 0.5s ease-out backwards, intro--scale 2s linear both';
  const off = writeMotion({ id: 'intro', style }, { scale: motion.scale }, ['scale']);
  assert.match(off.style, /^object-fit: cover; animation: motion-in-zoom 0\.5s ease-out backwards; --kf-off-scale: intro--scale 2s linear both$/);
  assert.deepEqual(animationsOf(off.style), ['motion-in-zoom 0.5s ease-out backwards']);
});

test('a property holds its last value after its final keyframe', () => {
  const written = writeMotion(clip, { rotate: [{ t: 0, v: 4 }] });
  assert.equal(written.keyframes['intro--rotate'], '0% { rotate: 4deg } 100% { rotate: 4deg } /* held-end */');
  assert.deepEqual(readMotion({ id: 'intro', style: written.style }, written.keyframes), { rotate: [{ t: 0, v: 4 }] });
});

test('a property between keyframes, eased', () => {
  assert.equal(valueAt('scale', motion.scale, 0), 1);
  assert.equal(valueAt('scale', motion.scale, 3), 1.2);
  const mid = /** @type {number} */ (valueAt('scale', motion.scale, 1.25));
  assert.ok(mid > 1.1 && mid < 1.2, `ease-out is past half way at half its time: ${mid}`);
  assert.deepEqual(valueAt('translate', motion.translate, 0.5), [60, -20]);
  /* held until the next */
  assert.deepEqual(valueAt('translate', motion.translate, 1.4), [120, -40]);
  assert.equal(valueAt('rotate', undefined, 1), 0);
});

test('the keyframes of a clip cut at a second, its second part from there', () => {
  const rest = shiftMotion(motion, -1);
  assert.deepEqual(rest.translate, [{ t: 0, v: [120, -40], ease: 'hold' }, { t: 0.5, v: [0, 0] }]);
  assert.equal(rest.scale?.[0].t, 0);
  assert.ok(Math.abs(/** @type {number} */ (rest.scale?.[0].v) - /** @type {number} */ (valueAt('scale', motion.scale, 1))) < 1e-9);
});

test('a style\'s animations, read and written whole', () => {
  assert.deepEqual(animationsOf('animation: a 1s cubic-bezier(0, 0, .5, 1) both, b 2s'), ['a 1s cubic-bezier(0, 0, .5, 1) both', 'b 2s']);
  assert.equal(withAnimations('opacity: .5; animation: a 1s', []), 'opacity: .5');
});

test('a preset goes in its slot, the last one there off, timed from the clip\'s start or end', () => {
  const zoom = { name: 'motion-in-zoom', body: 'from { scale: .6 }', secs: 0.5, ease: 'ease-out' };
  const keyed = 'object-fit: cover; animation: v--scale 2s linear both';
  const a = withPreset(keyed, 'in', zoom);
  assert.equal(a, 'object-fit: cover; animation: motion-in-zoom 0.5s ease-out backwards, v--scale 2s linear both');
  const b = withPreset(a, 'out', { name: 'motion-out-fade', body: 'to { opacity: 0 }', secs: 0.4, ease: 'ease-in' });
  assert.match(b, /motion-out-fade 0\.4s ease-in calc\(var\(--clip-length\) - 0\.4s\) forwards, v--scale/);
  const c = withPreset(b, 'in', { ...zoom, name: 'motion-in-pop' });
  assert.doesNotMatch(c, /motion-in-zoom/);
  assert.equal(withPreset(withPreset(c, 'in', null), 'out', null), keyed);
});
