import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmHtml, parseFilm, readFilm, readFilmFile } from './film-doc.mjs';

const film = (clip) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [clip] }] });
const problems = (clip) => readFilm(film(clip)).problems.join('\n');
/** A page clip, which may always carry element overrides. */
const edit = (overrides) => ({ id: 'edit', src: 'scenes/a.html', at: 1, time: [0, 4], overrides });

/* ── both new fields together: read from film.html, keep their values, write back byte for byte ── */

const bothOverrides = [
  { at: '#poster', src: 'assets/img/new.png' },
  { at: '#player', src: 'https://cdn.example.com/v/movie.mp4', anim: { opacity: { keys: [[0, 0], [1, 1]], easing: 'easeInOut' } } },
  { at: '#title', text: 'Hi', style: { opacity: 0.5 } },
  { fade: [0.2, 0.2] },
];

test('src and anim element overrides read from film.html, keep every field, and round-trip unchanged', () => {
  const clip = edit(bothOverrides);
  const text = filmHtml(film(clip));
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.deepEqual(doc.tracks[0].clips[0], clip);
  assert.equal(value.tracks[0].clips[0].overrides[0].src, 'assets/img/new.png');
  assert.deepEqual(value.tracks[0].clips[0].overrides[1].anim, bothOverrides[1].anim);
  assert.equal(filmHtml(value, text), text, 'a second write sees no difference');
  /* the value path (Studio's edit) agrees with the file path */
  assert.deepEqual(parseFilm(film(clip)).tracks[0].clips[0], value.tracks[0].clips[0]);
});

/* ── src ── */

test('an override src takes a project path or an https URL, up to 512 characters', () => {
  for (const src of ['assets/img/a.png', 'videos/clip.mp4', '../shared/p.png', '../assets/logo-b.png', 'assets/my image.png', 'https://example.com/a.png', 'https://x.test/a.png', 'HTTPS://example.com/a.mp4', 'x'.repeat(512)]) {
    assert.equal(problems(edit([{ at: '#x', src }])), '', src);
  }
});

test('an override src rejects other addresses, empty and over-long strings, and non-text', () => {
  for (const src of ['', 'x'.repeat(513), 'http://example.com/a.png', 'data:image/png;base64,AAAA', 'file:///a.png', '/abs/a.png', '//host/a.png', 42, null, {}]) {
    assert.match(problems(edit([{ at: '#x', src }])), /src has to be a path inside the project or an https:\/\/ URL/, JSON.stringify(src));
  }
});

/* a browser trims a src attribute before resolving it: leading whitespace must not hide a foreign scheme from the
   checks above, and a control character is never a path the export can read */
test('an override src rejects whitespace and control characters that smuggle a foreign address', () => {
  const smuggled = [
    ' http://evil.test/track.png',
    '\thttp://evil.test/track.png',
    '\nhttp://evil.test/track.png',
    ' data:text/html,<script>alert(1)</script>',
    ' file:///secret',
    ' ftp://evil.test/x',
    ' javascript:alert(1)',
    ' \tdata:image/png;base64,AAAA',
    ' \tfile:///secret',
    'http://evil.test/track.png ',
    'assets/a.png\u0000',
    'assets/a.png\u0001',
    '\u0000http://evil.test/track.png',
  ];
  for (const src of smuggled) {
    assert.match(problems(edit([{ at: '#x', src }])), /src has to be a path inside the project or an https:\/\/ URL/, JSON.stringify(src));
  }
});

/* ── anim ── */

const fullAnim = {
  opacity: { keys: [[0, 0], [1, 0.5], [2, 1]], easing: 'easeInOut' },
  translate: { keys: [[0, [0, 0]], [1.5, [120, -30]]], easing: 'linear' },
  scale: { keys: [[0, 1], [2, [1.2, 1.5, 1]]] },
  rotate: { keys: [[0, 0], [1, 45], [3, -30]], easing: 'easeOut' },
};

test('an override anim takes all four channels with their keys and easings', () => {
  assert.equal(problems(edit([{ at: '#x', anim: fullAnim }])), '');
  const text = filmHtml(film(edit([{ at: '#x', anim: fullAnim }, { fade: [0, 0] }])));
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips[0].overrides[0].anim, fullAnim);
  assert.equal(filmHtml(back.value, text), text);
  /* equal consecutive times are allowed: keys are non-decreasing */
  assert.equal(problems(edit([{ at: '#x', anim: { opacity: { keys: [[0, 0], [1, 1], [1, 0.5]] } } }])), '');
});

test('an override anim rejects bad channels, keys, times, easings and values', () => {
  const bad = [
    [3, /anim has to be an object/],
    [[], /anim has to be an object/],
    [{ color: { keys: [[0, 0], [1, 1]] } }, /anim\.color: unrecognised channel/],
    [{ opacity: 3 }, /anim\.opacity: has to be \{ keys/],
    [{ opacity: { keys: [[0, 0], [1, 1]], extra: 1 } }, /anim\.opacity: unrecognised fields: extra/],
    [{ opacity: { keys: [[0, 0], [1, 1]], easing: 'bounce' } }, /anim\.opacity: easing has to be linear/],
    [{ opacity: { keys: [[0, 0]] } }, /anim\.opacity: keys has to be a list of 2 to 64/],
    [{ opacity: { keys: Array.from({ length: 65 }, (_, i) => [i, 0.5]) } }, /anim\.opacity: keys has to be a list of 2 to 64/],
    [{ opacity: { keys: [[0, 0, 1], [1, 1]] } }, /keys\[0\]: has to be \[t, value\]/],
    [{ opacity: { keys: [[-1, 0], [1, 1]] } }, /keys\[0\]: t has to be seconds, 0 or more/],
    [{ opacity: { keys: [[0, 0], [1, 1], [0.5, 0]] } }, /keys\[2\]: t has to be in non-decreasing order/],
    [{ opacity: { keys: [[0, 0], [1, 2]] } }, /keys\[1\]: value has to be a number from 0 to 1/],
    [{ opacity: { keys: [[0, '0'], [1, 1]] } }, /keys\[0\]: value has to be a number from 0 to 1/],
    [{ translate: { keys: [[0, 'x'], [1, 1]] } }, /keys\[0\]: value has to be a number or a list of numbers/],
    [{ scale: { keys: [[0, [1, 'x']], [1, 1]] } }, /keys\[0\]: value has to be a number or a list of numbers/],
  ];
  for (const [anim, re] of bad) {
    assert.match(problems(edit([{ at: '#x', anim }])), re, JSON.stringify(anim));
  }
});

/* ── old fields: no regression ── */

test('old override fields still read, write and validate as before', () => {
  const overrides = [
    { at: '#t', n: 2, t: [10, 20], s: 1.5, r: 45, style: { color: '#fff' }, lock: true, text: 'Hi' },
    { fade: [0.1, 0.2] },
  ];
  assert.equal(problems(edit(overrides)), '');
  const text = filmHtml(film(edit(overrides)));
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips[0].overrides, overrides);
  assert.equal(filmHtml(back.value, text), text);
  /* the clip's own entry takes fade and its curve: an element's field there is named as misplaced */
  assert.match(problems(edit([{ fade: [0, 0], src: 'a.png' }])), /holds fade, curve and manual, not: src/);
  assert.match(problems(edit([{ fade: [0, 0], anim: {} }])), /holds fade, curve and manual, not: anim/);
});

test('the new fields are written after text and before fade in an element override', () => {
  const doc = parseFilm(film(edit([{ anim: {}, src: 'a.png', text: 'Hi', at: '#x' }])));
  assert.deepEqual(Object.keys(doc.tracks[0].clips[0].overrides[0]), ['at', 'text', 'src', 'anim']);
});

/* ── attrs: element metadata ──────────────────────────────────────────── */

const attrsOverride = { at: '#card', attrs: { 'data-role': 'card', 'aria-label': '卡片', class: 'box', alt: 'A', title: 'T', role: 'note', 'data-gone': null } };

test('an override attrs takes data-*, aria-*, class, alt, title and role, with null to remove', () => {
  assert.equal(problems(edit([attrsOverride])), '');
  const text = filmHtml(film(edit([attrsOverride, { fade: [0, 0] }])));
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips[0].overrides[0].attrs, attrsOverride.attrs);
  assert.equal(filmHtml(back.value, text), text, 'a second write sees no difference');
  assert.deepEqual(parseFilm(film(edit([attrsOverride]))).tracks[0].clips[0].overrides[0].attrs, attrsOverride.attrs);
});

test('an override attrs rejects naming keys, whitespace, control characters and quotes in a key', () => {
  for (const key of ['id', 'data-eid', 'data-source', 'data-origin', 'data-openfilm-copy', 'data-openfilm-', 'src', 'style', 'onclick', 'href', 'data bad', 'data\nbad', 'data\u0001bad', 'data"q', "data'q", '', 'data-UPPER', 'aria-', 'data-']) {
    assert.match(problems(edit([{ at: '#x', attrs: { [key]: 'v' } }])), /attrs\.[^:]*: not an editable attribute|attrs has to be at most/, JSON.stringify(key));
  }
});

test('an override attrs rejects scripts, foreign protocols, smuggled whitespace, over-long and non-text values', () => {
  const bad = [
    ' javascript:alert(1)', 'javascript:alert(1)', 'JAVASCRIPT:alert(1)',
    ' data:text/html,x', 'data:image/png;base64,AAAA',
    ' padded', 'padded ', '\tpadded', 'padded\n', 'a\u0000b', 'a\u007Fb',
    'x'.repeat(4097), 42, {}, [], true,
  ];
  for (const value of bad) {
    assert.match(problems(edit([{ at: '#x', attrs: { 'data-note': value } }])), /attrs\.data-note:/, JSON.stringify(value));
  }
  assert.equal(problems(edit([{ at: '#x', attrs: { 'data-note': 'x'.repeat(4096) } }])), '', 'the length limit is inclusive');
  assert.equal(problems(edit([{ at: '#x', attrs: { 'data-note': '' } }])), '', 'an empty value is allowed');
});

test('an override attrs rejects a non-object or more than 32 entries', () => {
  assert.match(problems(edit([{ at: '#x', attrs: [] }])), /attrs has to be at most 32/);
  assert.match(problems(edit([{ at: '#x', attrs: 'x' }])), /attrs has to be at most 32/);
  const many = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`data-k${i}`, 'v']));
  assert.match(problems(edit([{ at: '#x', attrs: many }])), /attrs has to be at most 32/);
});

test('attrs is written after anim and before fade, and the clip’s own entry still refuses it', () => {
  const doc = parseFilm(film(edit([{ attrs: {}, anim: {}, src: 'a.png', text: 'Hi', at: '#x' }, { fade: [0, 0] }])));
  assert.deepEqual(Object.keys(doc.tracks[0].clips[0].overrides[0]), ['at', 'text', 'src', 'anim', 'attrs']);
  assert.match(problems(edit([{ fade: [0, 0], attrs: {} }])), /holds fade, curve and manual, not: attrs/);
});

test('old override fields still validate when attrs is present', () => {
  const overrides = [
    { at: '#t', n: 2, t: [10, 20], s: 1.5, r: 45, style: { color: '#fff' }, lock: true, text: 'Hi', src: 'a.png', anim: {}, attrs: { 'data-x': 'y' } },
    { fade: [0.1, 0.2] },
  ];
  assert.equal(problems(edit(overrides)), '');
});
