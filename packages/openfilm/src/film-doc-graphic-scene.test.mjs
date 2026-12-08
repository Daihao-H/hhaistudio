// The gate and the graphic scene channel (M5): a clip may carry its layers' model and picture, and the order they are
// painted in among the clip's own entries. What does not fit the channel is said here, as everything else that does
// not fit is — so a scene is never painted half-way, and never in an order nobody chose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmHtml, parseFilm, readFilm, readFilmFile } from './film-doc.mjs';
import { GRAPHIC_SCENE_ATTR, GRAPHIC_SCENE_LIMITS, GRAPHIC_SCENE_VERSION } from './graphic-scene.mjs';

const film = (clip) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [clip] }] });
const problems = (clip) => readFilm(film(clip)).problems.join('\n');
/** A page clip, which may always carry element overrides and a scene. */
const page = (overrides, attrs) => ({
  id: 'edit', src: 'scenes/a.html', at: 1, time: [0, 4],
  ...(overrides ? { overrides } : {}),
  ...(attrs ? { attrs } : {}),
});

/** A scene's text: one layer per picture, and the order they are painted in when one is given. */
const scene = (pictures, paint) => JSON.stringify({
  version: GRAPHIC_SCENE_VERSION,
  modelVersion: 1,
  layers: pictures.map((picture) => ({ id: picture.at, picture })),
  ...(paint ? { paint } : {}),
});

test('a clip carries its graphic scene: read from film.html, kept as written, and written back unchanged', () => {
  /* a scene with an apostrophe and an ampersand in it, as a person's words have */
  const text = scene([{ at: '#title', text: "Tom & Jerry's", style: { color: '#fff' } }], [{ layer: 0 }, { keep: 0 }, { keep: 1 }]);
  const clip = page([{ at: '#kept', text: 'K' }, { fade: [0.2, 0.2] }], { [GRAPHIC_SCENE_ATTR]: text });
  assert.equal(problems(clip), '');
  const file = filmHtml(film(clip));
  const { doc, value, problems: found } = readFilmFile(file);
  assert.deepEqual(found, []);
  assert.equal(doc.tracks[0].clips[0].attrs[GRAPHIC_SCENE_ATTR], text);
  assert.equal(value.tracks[0].clips[0].attrs[GRAPHIC_SCENE_ATTR], text);
  assert.equal(filmHtml(value, file), file, 'a second write sees no difference');
  assert.deepEqual(parseFilm(film(clip)).tracks[0].clips[0], value.tracks[0].clips[0]);
});

test('a scene that does not fit the channel is said by the gate: which property, how big, the limit, and what to do', () => {
  const long = 'x'.repeat(GRAPHIC_SCENE_LIMITS.styleValue + 1);
  const clip = page([], { [GRAPHIC_SCENE_ATTR]: scene([{ at: '#a', style: { maskImage: long } }], [{ layer: 0 }]) });
  const said = problems(clip);
  assert.match(said, /data-graphic-scene/);
  assert.match(said, /maskImage/);
  assert.match(said, new RegExp(`${GRAPHIC_SCENE_LIMITS.styleValue + 1} characters`));
  assert.match(said, new RegExp(`${GRAPHIC_SCENE_LIMITS.styleValue} characters`));
  assert.match(said, /shorten/);
});

test('a scene that does not say in which order it is painted is refused by the gate', () => {
  const clip = page([], { [GRAPHIC_SCENE_ATTR]: scene([{ at: '#a' }]) });
  assert.match(problems(clip), /paint/);
});

test('an entry of the clip\'s list that the scene leaves unpainted is refused by the gate', () => {
  const clip = page([{ at: '#kept', text: 'K' }], { [GRAPHIC_SCENE_ATTR]: scene([{ at: '#a' }], [{ layer: 0 }]) });
  assert.match(problems(clip), /overrides\[0\]/);
});

test('a scene of another version, or one that is not JSON, is refused by the gate', () => {
  const old = JSON.stringify({ version: 1, layers: [], paint: [] });
  assert.match(problems(page([], { [GRAPHIC_SCENE_ATTR]: old })), /version/);
  assert.match(problems(page([], { [GRAPHIC_SCENE_ATTR]: 'not json at all' })), /JSON/);
});

test('a clip that is not a web page carries no scene', () => {
  const clip = { id: 'v', src: 'a.mp4', time: [0, 2], attrs: { [GRAPHIC_SCENE_ATTR]: scene([{ at: '#a' }], [{ layer: 0 }]) } };
  assert.match(problems(clip), /holds the layers of a web page's elements/);
});

test('an old document carries no scene: nothing is said about one', () => {
  assert.equal(problems(page([{ at: '#a', text: 'A' }])), '');
  assert.equal(problems({ id: 'v', src: 'a.mp4', time: [0, 2], attrs: { 'data-note': 'a person\'s own' } }), '');
});

test('a scene far bigger than the old channel took is read and written back as it was', () => {
  /* what the channel is for: long words and long values, in a document the old channel could not have held */
  const words = 'w'.repeat(GRAPHIC_SCENE_LIMITS.text);
  const value = 'v'.repeat(GRAPHIC_SCENE_LIMITS.styleValue);
  const pictures = Array.from({ length: 24 }, (_, i) => ({ at: `#l${i}`, text: words, style: { maskImage: value } }));
  const text = scene(pictures, pictures.map((_, i) => ({ layer: i })));
  assert.ok(text.length > 400_000, `the scene is ${text.length} characters`);
  const clip = page([], { [GRAPHIC_SCENE_ATTR]: text });
  assert.equal(problems(clip), '');
  const file = filmHtml(film(clip));
  const { value: read, problems: found } = readFilmFile(file);
  assert.deepEqual(found, []);
  assert.equal(read.tracks[0].clips[0].attrs[GRAPHIC_SCENE_ATTR], text);
  assert.equal(filmHtml(read, file), file, 'a second write sees no difference');
});
