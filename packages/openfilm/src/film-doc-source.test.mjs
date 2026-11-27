import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipSpan, filmHtml, kindOf, originOf, parseFilm, readFilm, readFilmFile, sourceAt, sourceOf } from './film-doc.mjs';

const film = (clip) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [clip] }] });
/** A film.html whose one track holds these clip elements, at the default stage. */
const page = (clips) => '<!doctype html>\n<html>\n<head>\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n'
  + clips.map((c) => `  ${c}\n`).join('') + '</section>\n</body>\n</html>\n';

/* A clip whose picture is a page rendered into an mp4: the page is named by data-source, its seconds by data-origin,
   and the clip keeps element overrides that name elements of that page. */
const SOURCE_CLIP = {
  src: 'renders/a.mp4', id: 'frag', at: 1, time: [0, 5],
  attrs: { 'data-source': 'scenes/a.html', 'data-origin': '0,3' },
  overrides: [{ at: '#title', text: 'Hi' }, { fade: [0.2, 0.2] }],
};
const SOURCE_TAG = '<video id="frag" src="renders/a.mp4#t=0,5" at="1" data-source="scenes/a.html" data-origin="0,3"'
  + ' overrides=\'[{"at":"#title","text":"Hi"},{"fade":[0.2,0.2]}]\'></video>';

test('a source clip with element overrides reads to a doc, keeps every field, and writes back unchanged', () => {
  const text = page([SOURCE_TAG]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, [], 'the gate is open for a clip that names its source page');
  assert.ok(doc, 'doc is not null, so Studio can read and write the film back');

  const clip = doc.tracks[0].clips[0];
  assert.equal(kindOf(clip), 'video', 'the picture is still a video clip — the kind does not change');
  assert.equal(clip.src, 'renders/a.mp4');
  assert.equal(clip.at, 1);
  assert.deepEqual(clip.time, [0, 5]);
  assert.deepEqual(clip.attrs, { 'data-source': 'scenes/a.html', 'data-origin': '0,3' });
  assert.deepEqual(clip.overrides, [{ at: '#title', text: 'Hi' }, { fade: [0.2, 0.2] }]);
  assert.equal(filmHtml(value, text), text, 'a round-trip changes no byte');

  /* the value path (Studio's edit) agrees with the file path */
  assert.deepEqual(readFilm(film(SOURCE_CLIP)).problems, []);
  assert.deepEqual(parseFilm(film(SOURCE_CLIP)).tracks[0].clips[0], clip);
});

test('a source clip written from a value keeps its attributes and overrides through a save', () => {
  const text = filmHtml(film(SOURCE_CLIP));
  assert.match(text, /<video id="frag" src="renders\/a\.mp4#t=0,5" at="1" overrides='\[\{"at":"#title","text":"Hi"\},\{"fade":\[0\.2,0\.2\]\}\]'/);
  assert.match(text, / data-source="scenes\/a\.html" data-origin="0,3"/);
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips[0], SOURCE_CLIP);
  assert.equal(filmHtml(back.value, text), text, 'a second write sees no difference');
});

test('without a source, a video, still or sound with element overrides is still rejected', () => {
  const v = (clip) => readFilm(film(clip)).problems.join('\n');
  assert.match(v({ src: 'a.mp4', time: [0, 2], overrides: [{ at: '#t', text: 'x' }] }),
    /at names an element inside a web page; this clip is not one/);
  assert.match(v({ src: 'a.png', time: [0, 2], overrides: [{ at: '#t', text: 'x' }] }),
    /at names an element inside a web page; this clip is not one/);
  assert.match(v({ src: 'a.mp3', overrides: [{ at: '#t', text: 'x' }] }),
    /at names an element inside a web page; this clip is not one/);
  assert.throws(() => parseFilm(film({ src: 'a.mp4', overrides: [{ at: '#t' }] })),
    /at names an element inside a web page; this clip is not one/);
  assert.match(readFilmFile(page(['<video id="v" src="a.mp4#t=0,2" overrides=\'[{"at":"#t","text":"x"}]\'></video>'])).problems.join('\n'),
    /at names an element inside a web page; this clip is not one/);
  /* an unrelated data-* is not a source: the gate stays shut */
  assert.match(v({ src: 'a.mp4', time: [0, 2], attrs: { 'data-note': 'scenes/a.html' }, overrides: [{ at: '#t' }] }),
    /at names an element inside a web page; this clip is not one/);
  /* a page, with or without a source, has always been allowed */
  assert.equal(v({ src: 't.html', time: [0, 2], overrides: [{ at: '#t', text: 'x' }] }), '');
});

test('sourceOf: the path in data-source, and null when it is absent, empty, wrongly cased or not text', () => {
  assert.equal(sourceOf({ attrs: { 'data-source': 'scenes/a.html' } }), 'scenes/a.html');
  assert.equal(sourceOf(parseFilm(film(SOURCE_CLIP)).tracks[0].clips[0]), 'scenes/a.html');
  assert.equal(sourceOf({ src: 'a.mp4' }), null);
  assert.equal(sourceOf({ attrs: {} }), null);
  assert.equal(sourceOf({ attrs: { 'data-source': '' } }), null);
  assert.equal(sourceOf({ attrs: { 'data-Source': 'scenes/a.html' } }), null, 'only the lower-case attribute is a source');
  assert.equal(sourceOf({ attrs: { 'data-source': 3 } }), null);
  assert.equal(sourceOf(null), null);
  assert.equal(sourceOf(undefined), null);
});

test('originOf: a forward interval from data-origin, or null when it says none', () => {
  assert.deepEqual(originOf({ attrs: { 'data-origin': '0,3' } }), { from: 0, to: 3 });
  assert.deepEqual(originOf({ attrs: { 'data-origin': '12.5,18.25' } }), { from: 12.5, to: 18.25 });
  assert.deepEqual(originOf({ attrs: { 'data-origin': ' 2 , 4 ' } }), { from: 2, to: 4 });
  for (const raw of ['3,0', '2', 'a,b', '', ',', '0,', '-1,2', '0,Infinity', '0,1,2']) {
    assert.equal(originOf({ attrs: { 'data-origin': raw } }), null, JSON.stringify(raw));
  }
  assert.equal(originOf({ attrs: { 'data-Origin': '0,3' } }), null);
  assert.equal(originOf({}), null);
});

test('sourceAt holds a source clip to its source seconds when the file outlasts the source', () => {
  const clip = { ...SOURCE_CLIP };
  const span = clipSpan(clip, 5); // the mp4's own length
  assert.equal(sourceAt(span, 0.5, clip, 5), 0.5, 'inside the source, the source second is unchanged');
  assert.equal(sourceAt(span, 4, clip, 5), 3 - 1e-3, 'past the source end, the last source frame holds');
  assert.equal(sourceAt(span, 10, clip, 5), 3 - 1e-3, 'the film clamp and the source clamp agree');

  /* a fragment of the middle of a source: frames hold at both ends of its source interval */
  const middle = { ...clip, attrs: { 'data-source': 'scenes/a.html', 'data-origin': '2,4' } };
  assert.equal(sourceAt(span, 0, middle, 5), 2, 'before the source interval, the first source frame holds');
  assert.equal(sourceAt(span, 3, middle, 5), 3, 'inside the interval, the source second is unchanged');
  assert.equal(sourceAt(span, 6, middle, 5), 4 - 1e-3);
});

test('sourceAt: no source means the old behavior, byte for byte, for pages, videos and sounds', () => {
  assert.equal(sourceAt({ from: 0, to: 9, speed: 1, length: 9 }, 8, { src: 'p.html' }, 6), 6 - 1e-3, 'a page holds its last frame');
  assert.equal(sourceAt({ from: 2, to: 8, speed: 2, length: 3 }, 1.5, { src: 'a.mp4' }), 5, 'a video advances by speed');
  assert.equal(sourceAt({ from: 0, to: 4, speed: 1, length: 4 }, 2, { src: 'a.mp3' }), 2, 'a sound is untouched');

  /* a source without an interval, or with one that is not an interval, reads just as it did before */
  const noOrigin = { src: 'a.mp4', attrs: { 'data-source': 'scenes/a.html' } };
  assert.equal(sourceAt({ from: 0, to: 5, speed: 1, length: 5 }, 4, noOrigin, 5), 4);
  const badOrigin = { src: 'a.mp4', attrs: { 'data-source': 'scenes/a.html', 'data-origin': '3,0' } };
  assert.equal(sourceAt({ from: 0, to: 5, speed: 1, length: 5 }, 4, badOrigin, 5), 4);
});
