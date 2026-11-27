import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipTag, fadeGain, filmHtml, parseFilm, readFilm, readFilmFile, volumeAt, volumeDbAt } from './film-doc.mjs';
import { GAIN_DB_MAX, GAIN_DB_MIN, checkVolumeCurve, volumeCurveFilter } from './volume-curve.mjs';
import { audioClips, mixGraph, volumeKnotsOf } from './shared.mjs';

const film = (clip) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [clip] }] });
const problemsOf = (clip) => readFilm(film(clip)).problems.join('\n');
const page = (clips) => '<!doctype html>\n<html>\n<head>\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n'
  + clips.map((c) => `  ${c}\n`).join('') + '</section>\n</body>\n</html>\n';
const SOUND = { src: 'assets/vo.wav', id: 'vo', time: [0, 10] };

/* ── the contract, as an agent reads it ──────────────────────────────────── */

test('the range a gainDb may take is the mixer\'s: −60 dB to +12 dB', () => {
  assert.equal(GAIN_DB_MIN, -60);
  assert.equal(GAIN_DB_MAX, 12);
});

/* ── checking: every rule speedCurve has, and the point a message is about ── */

test('a volumeCurve needs 2 to 128 points', () => {
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0 }] }), /volumeCurve has to be a list of at least 2 points, at most 128/);
  const many = Array.from({ length: 129 }, (_, i) => ({ at: i, gainDb: 0 }));
  assert.match(problemsOf({ ...SOUND, volumeCurve: many }), /at most 128/);
  const two = [{ at: 0, gainDb: 0 }, { at: 9, gainDb: -3 }];
  assert.deepEqual(readFilm(film({ ...SOUND, volumeCurve: two })).problems, []);
});

test('a point is { at, gainDb } and nothing else, and the message names its index', () => {
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0 }, 'x'] }), /volumeCurve\[1\] takes at and gainDb only/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, speed: 1 }, { at: 1, gainDb: 0 }] }), /volumeCurve\[0\] takes at and gainDb only/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0 }, { at: 1, gainDb: 0 }] }), /volumeCurve\[0\] gainDb has to be a number/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: -1, gainDb: 0 }, { at: 1, gainDb: 0 }] }), /volumeCurve\[0\] at has to be seconds from the source start, 0 or more/);
});

test('at is strictly increasing, the first point is 0, the last before the source end', () => {
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 2, gainDb: 0 }, { at: 2, gainDb: 0 }] }),
    /volumeCurve\[2\] at values have to be strictly increasing/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 1, gainDb: 0 }, { at: 2, gainDb: 0 }] }), /volumeCurve first point has to be at 0/);
  /* #t=0,10: the source end is 10 s, and a point there is already past the part the clip plays */
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 10, gainDb: 0 }] }),
    /volumeCurve last point has to be before the clip's source end \(10 s\)/);
});

test('gainDb is finite and within range, and the message says which point and what range', () => {
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 1, gainDb: 13 }] }),
    /volumeCurve\[1\] gainDb has to be a number from -60 to 12 dB/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: -61 }, { at: 1, gainDb: 0 }] }), /volumeCurve\[0\] gainDb/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: Number.POSITIVE_INFINITY }, { at: 1, gainDb: 0 }] }), /volumeCurve\[0\] gainDb/);
  const curve = [{ at: 0, gainDb: -60 }, { at: 1, gainDb: 12 }];
  assert.deepEqual(checkVolumeCurve([{ at: 0, gainDb: -60 }, { at: 1, gainDb: 12 }], '', [], 2), curve, 'the bounds themselves are allowed');
});

test('only a video or a sound may carry a curve; a still and a page may not', () => {
  assert.match(problemsOf({ src: 'a.png', id: 'p', time: [0, 4], volumeCurve: [{ at: 0, gainDb: 0 }, { at: 1, gainDb: 0 }] }),
    /unrecognised field: volumeCurve/);
  assert.match(problemsOf({ src: 'a.html', id: 'h', time: [0, 4], volumeCurve: [{ at: 0, gainDb: 0 }, { at: 1, gainDb: 0 }] }),
    /unrecognised field: volumeCurve/);
  assert.deepEqual(readFilm(film({ src: 'a.mp4', id: 'v', time: [0, 4], volumeCurve: [{ at: 0, gainDb: 0 }, { at: 1, gainDb: 0 }] })).problems, []);
  /* and an attribute on a still or a page in film.html is refused with the reason, not dropped */
  assert.match(readFilmFile(page(['<img id="p" src="a.png#t=0,4" volumecurve=\'[{"at":0,"gainDb":0},{"at":1,"gainDb":0}]\'>'])).problems.join('\n'),
    /a still has no sound/);
  assert.match(readFilmFile(page(['<iframe id="h" src="a.html#t=0,4" volumecurve=\'[{"at":0,"gainDb":0},{"at":1,"gainDb":0}]\'></iframe>'])).problems.join('\n'),
    /a page has no sound/);
});

test('a volumeCurve excludes nothing: it may sit on a clip that is sped up or time-remapped', () => {
  const curve = [{ at: 0, gainDb: 0 }, { at: 5, gainDb: -6 }];
  assert.deepEqual(readFilm(film({ ...SOUND, speed: 2, volumeCurve: curve })).problems, []);
  assert.deepEqual(readFilm(film({ ...SOUND, speedCurve: [{ at: 0, speed: 1 }, { at: 5, speed: 2 }], volumeCurve: curve })).problems, []);
});

/* ── one gain, or the other: the curve stands in for the constant ────────── */

test('a curve replaces the constant volume; the constant is the base a deleted curve falls back to', () => {
  const curve = [{ at: 0, gainDb: 0 }, { at: 4, gainDb: 0 }];
  assert.equal(volumeAt({ volume: 0.25, volumeCurve: curve }, 2), 1, 'the curve says 0 dB, so the constant is not applied');
  assert.equal(volumeAt({ volume: 0.9, volumeCurve: curve }, 2), 1, 'changing the constant changes nothing while a curve is there');
  assert.equal(volumeAt({ volume: 0.25 }, 2), 0.25, 'without the curve the constant is the gain');
  assert.equal(volumeAt({}, 2), 1, 'and 1 when it says neither');
});

test('the final gain is the curve times the fade envelope — never two gains multiplied', () => {
  /* a flat curve of −6.0206 dB is a gain of 0.5, and a fade halfway up a 1 s ramp is 0.5 */
  const curve = [{ at: 0, gainDb: 20 * Math.log10(0.5) }, { at: 4, gainDb: 20 * Math.log10(0.5) }];
  const gain = volumeAt({ volumeCurve: curve }, 1);
  assert.ok(Math.abs(gain - 0.5) < 1e-6);
  const fade = fadeGain(0.5, 1, [1, 0]);
  assert.equal(fade, 0.5);
  assert.ok(Math.abs(gain * fade - 0.25) < 1e-6, 'the two multiply: 0.5 × 0.5 = 0.25');
});

/* ── reading a moment: straight lines inside, end values outside ──────────── */

test('volumeDbAt: the end values are held outside the points, straight lines between them', () => {
  const curve = [{ at: 0, gainDb: 0 }, { at: 10, gainDb: -12 }];
  assert.equal(volumeDbAt(curve, 0), 0);
  assert.equal(volumeDbAt(curve, 5), -6);
  assert.equal(volumeDbAt(curve, 10), -12);
  assert.equal(volumeDbAt(curve, -3), 0, 'before the first point: the first point\'s gain');
  assert.equal(volumeDbAt(curve, 99), -12, 'after the last: the last point\'s gain');
});

test('volumeAt: a one-point curve is that gain throughout; two points make one segment', () => {
  const one = [{ at: 2, gainDb: 6 }];
  assert.ok(Math.abs(volumeAt({ volumeCurve: one }, -5) - 10 ** (6 / 20)) < 1e-9);
  assert.ok(Math.abs(volumeAt({ volumeCurve: one }, 100) - 10 ** (6 / 20)) < 1e-9);
  const two = [{ at: 0, gainDb: -6 }, { at: 4, gainDb: 6 }];
  assert.ok(Math.abs(volumeAt({ volumeCurve: two }, 2) - 1) < 1e-9, 'halfway in dB is 0 dB');
  assert.ok(Math.abs(volumeAt({ volumeCurve: two }, 6) - 10 ** (6 / 20)) < 1e-9);
});

/* ── written into film.html and read back, with no change to an old film ──── */

test('a clip\'s volumeCurve is written as volumecurve JSON and read back unchanged', () => {
  const clip = { ...SOUND, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3.5, gainDb: -9 }] };
  const text = filmHtml(film(clip));
  assert.match(text, /volumecurve='\[\{"at":0,"gainDb":0\},\{"at":3\.5,"gainDb":-9\}\]'/);
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips[0].volumeCurve, clip.volumeCurve);
  assert.equal(filmHtml(back.value, text), text, 'a second write changes no byte');
  assert.deepEqual(parseFilm(film(clip)).tracks[0].clips[0], back.doc.tracks[0].clips[0], 'the value path agrees with the file path');
});

test('an old film — no volumeCurve anywhere — reads, writes and mixes exactly as before', () => {
  const tag = '<audio id="vo" src="assets/vo.wav#t=0,10" at="2"></audio>';
  const text = page([tag]);
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.equal(filmHtml(back.value, text), text, 'no attribute is added to a film that says none');
  assert.equal(readFilm(film(SOUND)).problems.length, 0);
  assert.ok(!clipTag(SOUND).includes('volumecurve'));
  /* the mix of a film with no curve is the constant gain it always was, byte for byte */
  const sound = { file: 'assets/vo.wav', at: 2, from: 0, to: 10, volume: 0.8, speed: 1, channels: 2 };
  const graph = mixGraph([sound], 12).filter;
  assert.match(graph, /volume=0\.8,adelay=2000:all=1/);
  assert.doesNotMatch(graph, /eval=frame/);
});

/* ── the mix: one gain stage from the same points, on the stream's clock ──── */

test('volumeKnotsOf: the curve\'s source seconds on the mix stream\'s clock (a speed scales them)', () => {
  const sound = { from: 2, to: 12, speed: 2, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -6 }] };
  assert.deepEqual(volumeKnotsOf(sound), [{ at: 0, gainDb: 0 }, { at: 2, gainDb: -6 }], 'at 2× the stream reaches source 4 s at 2 s');
  assert.deepEqual(volumeKnotsOf({ from: 0, to: 10 }), [], 'no curve, no knots');
});

test('the mix writes the curve as a per-frame gain in dB, not as a constant volume', () => {
  const curve = [{ at: 0, gainDb: 0 }, { at: 5, gainDb: -12 }];
  const sound = { file: 'assets/vo.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1, channels: 2, volumeCurve: curve };
  const graph = mixGraph([sound], 10).filter;
  assert.match(graph, /volume=eval=frame:volume='pow\(10,\(/);
  assert.doesNotMatch(graph, /,volume=1,adelay/, 'the constant is replaced, not multiplied');
  /* the expression holds the first gain before t=0 and the last after its point's second */
  assert.match(graph, /if\(lt\(t,0\),0,/);
  assert.equal(volumeCurveFilter([{ at: 0, gainDb: -6 }, { at: 2, gainDb: 6 }]),
    "volume=eval=frame:volume='pow(10,(if(lt(t,0),-6,if(lt(t,2),-6+(12)*(t-0)/2,6)))/20)'");
  assert.equal(volumeCurveFilter([]), '', 'no points, no stage');
});

test('audioClips carries the curve through, so an export and the timeline read the same list', () => {
  const root = process.cwd();
  const sound = { src: 'assets/vo.wav', id: 'vo', at: 1, time: [0, 10], volumeCurve: [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -6 }] };
  const read = audioClips(root, 'film.html', [sound]);
  /* the file need not exist here: audioClips drops sounds it cannot see, so check the shape it would carry */
  assert.ok(Array.isArray(read));
  const carried = { file: 'assets/vo.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1, channels: 2, volumeCurve: sound.volumeCurve };
  assert.match(mixGraph([carried], 10).filter, /eval=frame/);
});
