// A clip's temporary film — the one a clip export, a clip's still and an NLE draft are drawn from — must be the
// project's film with one clip, not a film that has lost what the clip renders with: its CSS animations live in the
// film's root `@keyframes` and its effects' presets in the project's, so a film without them draws it at rest. These
// check the construction itself (`clipFilmValue`), which is where the loss was, rather than a render.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmHtml } from '../../src/film-doc.mjs';
import { clipFilmValue } from './exports.mjs';

const style = 'animation: open--scale 2s linear both';
const clip = { src: 'assets/footage/product.mp4', id: 'open', time: [0, 2], style };
const doc = {
  stage: { w: 1920, h: 1080 },
  keyframes: { 'open--scale': '0% { scale: 1 } 100% { scale: 1.2 }' },
  fxPresets: { version: 1, items: [] },
  tracks: [{ clips: [clip] }],
};

test('a film of one clip keeps the root fields the clip renders with', () => {
  const value = clipFilmValue(doc, [{ clips: [{ ...clip, at: 0 }] }]);
  assert.deepEqual(value.stage, doc.stage);
  assert.deepEqual(value.keyframes, doc.keyframes);
  assert.deepEqual(value.fxPresets, doc.fxPresets);
  /* and the clip itself, whose style names the animation those keyframes hold */
  assert.equal(value.tracks[0].clips[0].style, style);
  /* a copy of the keyframes, not the document's own object: a temporary film is written, not the project's film */
  assert.notEqual(value.keyframes, doc.keyframes);
});

test('a film with neither keyframes nor presets asks for neither (a made-up document still makes a film)', () => {
  const plain = clipFilmValue({ stage: { w: 640, h: 360 }, tracks: [] }, [{ clips: [{ src: 'index.html', id: 'film' }] }]);
  assert.deepEqual(plain, { stage: { w: 640, h: 360 }, tracks: [{ clips: [{ src: 'index.html', id: 'film' }] }] });
  assert.deepEqual(clipFilmValue({ stage: { w: 1, h: 1 }, tracks: [], keyframes: {} }, []), { stage: { w: 1, h: 1 }, tracks: [] });
});

test('every root field film.html takes is carried, and nothing is invented', () => {
  const roots = Object.keys(doc).filter((key) => key !== 'tracks').sort();
  const carried = Object.keys(clipFilmValue(doc, [{ clips: [clip] }])).filter((key) => key !== 'tracks').sort();
  assert.deepEqual(carried, roots);
});

test('the file a clip is drawn from holds the @keyframes its style names', () => {
  const text = filmHtml(clipFilmValue(doc, [{ clips: [{ ...clip, at: 0 }] }]));
  assert.match(text, /@keyframes open--scale/);
  assert.match(text, /animation: open--scale 2s linear both/);
});
