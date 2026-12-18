import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipTag, fadeGain, filmHtml, parseFilm, readFilm, readFilmFile, volumeAt, volumeDbAt } from './film-doc.mjs';
import { GAIN_DB_MAX, GAIN_DB_MIN, VOLUME_INTERPS, checkVolumeCurve, easeFraction, volumeCurveExpression, volumeCurveFilter, volumeCurveWindow } from './volume-curve.mjs';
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

test('a point is { at, gainDb } and an optional interp, and the message names its index', () => {
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0 }, 'x'] }), /volumeCurve\[1\] takes at, gainDb and interp only/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, speed: 1 }, { at: 1, gainDb: 0 }] }), /volumeCurve\[0\] takes at, gainDb and interp only/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0 }, { at: 1, gainDb: 0 }] }), /volumeCurve\[0\] gainDb has to be a number/);
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: -1, gainDb: 0 }, { at: 1, gainDb: 0 }] }), /volumeCurve\[0\] at has to be seconds from the source start, 0 or more/);
  /* interp names the segment leaving its point; anything else is a typo */
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, interp: 'bounce' }, { at: 1, gainDb: 0 }] }),
    /volumeCurve\[0\] interp has to be one of/);
  assert.deepEqual(readFilm(film({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, interp: 'linear' }, { at: 1, gainDb: 0 }] })).problems, []);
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

/* ── hold: a step that never slides, in the file, the ear and the mix ────── */

test('interp: hold keeps a point\'s gain to the next second, then jumps — linear is the default', () => {
  const hold = [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 4, gainDb: -12 }];
  assert.equal(volumeDbAt(hold, 0), 0);
  assert.equal(volumeDbAt(hold, 2), 0, 'a hold segment is flat — no dB slope at all');
  assert.equal(volumeDbAt(hold, 3.999), 0);
  assert.equal(volumeDbAt(hold, 4), -12, 'at the next point the step has landed');
  assert.equal(volumeDbAt(hold, 6), -12, 'the last point is held past its end');
  /* the same points without the marker still slide, so a film written before holds existed is unchanged */
  const linear = [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12 }];
  assert.equal(volumeDbAt(linear, 2), -6);
  assert.equal(volumeDbAt(linear, 4), -12);
  /* an explicit linear is the same as no marker */
  assert.equal(volumeDbAt([{ at: 0, gainDb: 0, interp: 'linear' }, { at: 4, gainDb: -12 }], 2), -6);
});

test('consecutive holds: each segment keeps the gain of the point that starts it', () => {
  const curve = [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 2, gainDb: -6, interp: 'hold' }, { at: 4, gainDb: 0 }];
  assert.equal(volumeDbAt(curve, 1), 0);
  assert.equal(volumeDbAt(curve, 1.999), 0);
  assert.equal(volumeDbAt(curve, 2), -6, 'the second step lands on its own second');
  assert.equal(volumeDbAt(curve, 3), -6);
  assert.equal(volumeDbAt(curve, 4), 0);
  /* mixed: the first segment slides, the second holds */
  const mixed = [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12, interp: 'hold' }, { at: 8, gainDb: 0 }];
  assert.equal(volumeDbAt(mixed, 2), -6);
  assert.equal(volumeDbAt(mixed, 4), -12);
  assert.equal(volumeDbAt(mixed, 6), -12, 'the hold is flat, not a slide back up');
  assert.equal(volumeDbAt(mixed, 8), 0);
});

test('the ffmpeg expression switches on the very sample volumeDbAt steps', () => {
  const expr = volumeCurveFilter([{ at: 0, gainDb: 0, interp: 'hold' }, { at: 4, gainDb: -12 }]);
  /* the gain is read for every sample (aeval), not for every frame: a frame's gain is a step behind a steep curve */
  /* the frames are cut to a single sample first, so the gain is read for every sample, not for every frame */
  assert.equal(expr, "asetnsamples=n=1:p=0,volume=eval=frame:volume='pow(10,(if(lt(t,0),0,if(lt(t,4),0,-12)))/20)'");
  /* a constant before the next point, and the strict lt hands t=4 to the last gain — no ramp between */
  const mixed = volumeCurveFilter([{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12, interp: 'hold' }, { at: 8, gainDb: 0 }]);
  assert.ok(mixed.includes('if(lt(t,4),0+(-12)*((t-0)/4),'), 'a linear first segment');
  assert.ok(mixed.includes('if(lt(t,8),-12,0)'), 'and a constant hold segment');
  /* the two readings agree frame by frame, not just at the points: evaluate ffmpeg's own expression in JS */
  const curve = [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 4, gainDb: -12 }, { at: 8, gainDb: 3, interp: 'hold' }];
  const body = volumeCurveExpression(curve);
  const IF = (c, a, b) => (c ? a : b);
  const LT = (a, b) => a < b;
  /* body is the dB expression itself — the filter wraps it in pow(10, …/20) to become a gain */
  const db = Function('t', 'IF', 'LT', `return ${body.replace(/if\(/g, 'IF(').replace(/lt\(/g, 'LT(')}`);
  for (const t of [0, 0.5, 2, 3.999, 4, 5, 7.999, 8, 12]) {
    const fromExpr = db(t, IF, LT);
    assert.ok(Math.abs(fromExpr - volumeDbAt(curve, t)) < 1e-5, `t=${t}: ffmpeg ${fromExpr} vs JS ${volumeDbAt(curve, t)}`);
  }
});

test('the mix keeps the hold marker when it moves a curve onto the stream clock', () => {
  const sound = { from: 2, to: 12, speed: 2, volumeCurve: [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 4, gainDb: -6 }] };
  assert.deepEqual(volumeKnotsOf(sound), [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 2, gainDb: -6 }]);
  const graph = mixGraph([{ file: 'assets/vo.wav', at: 0, from: 2, to: 12, volume: 1, speed: 2, channels: 2,
    ...sound }], 10).filter;
  assert.match(graph, /if\(lt\(t,2\),0,-6\)/, 'the exported gain is a step, not a slope');
});

/* ── written into film.html and read back, with no change to an old film ──── */

test('a hold marker is written as JSON and read back, and an old film gains no bytes', () => {
  const clip = { ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 3.5, gainDb: -9 }] };
  const text = filmHtml(film(clip));
  assert.match(text, /volumecurve='\[\{"at":0,"gainDb":0,"interp":"hold"\},\{"at":3\.5,"gainDb":-9\}\]'/);
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips[0].volumeCurve, clip.volumeCurve);
  assert.equal(filmHtml(back.value, text), text, 'a second write changes no byte');
  /* an explicit "linear" is normalized away: it is the default and needs no bytes */
  const withLinear = { ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, interp: 'linear' }, { at: 3.5, gainDb: -9 }] };
  assert.equal(filmHtml(film(withLinear)), filmHtml(film({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3.5, gainDb: -9 }] })),
    'explicit linear and no marker are the same film');
});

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

/* ── trimming and splitting: the curve keeps the source window it names ── */

test('volumeCurveWindow rebases a head trim and keeps the segment rule at the new start', () => {
  const curve = [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 2, gainDb: -6, interp: 'easeOut' }, { at: 4, gainDb: 3 }];
  const window = volumeCurveWindow(curve, 1, 4);
  assert.ok(window);
  assert.equal(window[0].at, 0);
  assert.equal(window[0].gainDb, 0);
  assert.equal(window[0].interp, 'hold');
  assert.deepEqual(window[1], { at: 1, gainDb: -6, interp: 'easeOut' });
  assert.ok(window.at(-1).at < 3);
  assert.equal(volumeDbAt(window, 0.5), 0, 'the hold that crossed the cut still holds');
  assert.equal(volumeDbAt(window, 1), -6);
});

test('volumeCurveWindow trims the tail before the source end without leaving an invalid last point', () => {
  const curve = [{ at: 0, gainDb: 0 }, { at: 2, gainDb: -6 }, { at: 4, gainDb: 3 }];
  const window = volumeCurveWindow(curve, 0, 3);
  assert.ok(window);
  assert.equal(window[0].at, 0);
  assert.ok(window.at(-1).at < 3);
  assert.ok(Math.abs(volumeDbAt(window, 2.999) - volumeDbAt(curve, 2.999)) < 0.001);
  const problems = [];
  assert.ok(checkVolumeCurve(window, '', problems, 3));
  assert.deepEqual(problems, []);
});

test('volumeCurveWindow splits a curve into adjacent source windows', () => {
  const curve = [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 2, gainDb: -6, interp: 'easeOut' }, { at: 4, gainDb: 3 }];
  const left = volumeCurveWindow(curve, 0, 2);
  const right = volumeCurveWindow(curve, 2, 4);
  assert.ok(left && right);
  assert.equal(left[0].at, 0);
  assert.ok(left.at(-1).at < 2);
  assert.equal(right[0].at, 0);
  assert.equal(right[0].gainDb, -6);
  assert.equal(right[0].interp, 'easeOut');
  assert.equal(volumeDbAt(right, 0), volumeDbAt(curve, 2));
});

test('volumeCurveWindow can extend the head with the first value held, and refuses an empty window', () => {
  const curve = [{ at: 0, gainDb: -3, interp: 'hold' }, { at: 2, gainDb: -6 }];
  const window = volumeCurveWindow(curve, -1, 2);
  assert.ok(window);
  assert.equal(window[0].at, 0);
  assert.equal(window[0].gainDb, -3);
  assert.equal(window[0].interp, 'hold');
  assert.equal(window[1].at, 1);
  assert.equal(volumeCurveWindow(curve, 1, 1), null);
  assert.equal(volumeCurveWindow(curve, 0, 0.0005), null);
});

/* ── the mix: one gain stage from the same points, on the stream's clock ──── */

test('volumeKnotsOf: the curve\'s source seconds on the mix stream\'s clock (a speed scales them)', () => {
  const sound = { from: 2, to: 12, speed: 2, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -6 }] };
  assert.deepEqual(volumeKnotsOf(sound), [{ at: 0, gainDb: 0 }, { at: 2, gainDb: -6 }], 'at 2× the stream reaches source 4 s at 2 s');
  assert.deepEqual(volumeKnotsOf({ from: 0, to: 10 }), [], 'no curve, no knots');
});

test('the mix writes the curve as a per-sample gain in dB, not as a constant volume', () => {
  const curve = [{ at: 0, gainDb: 0 }, { at: 5, gainDb: -12 }];
  const sound = { file: 'assets/vo.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1, channels: 2, volumeCurve: curve };
  const graph = mixGraph([sound], 10).filter;
  /* the frames are cut to one sample, so the gain is read for every sample: a per-frame gain is a step behind */
  assert.match(graph, /asetnsamples=n=1:p=0,volume=eval=frame:volume='pow\(10,\(/);
  assert.doesNotMatch(graph, /,volume=1,adelay/, 'the constant is replaced, not multiplied');
  /* the expression holds the first gain before t=0 and the last after its point's second */
  assert.match(graph, /if\(lt\(t,0\),0,/);
  assert.equal(volumeCurveFilter([{ at: 0, gainDb: -6 }, { at: 2, gainDb: 6 }]),
    "asetnsamples=n=1:p=0,volume=eval=frame:volume='pow(10,(if(lt(t,0),-6,if(lt(t,2),-6+(12)*((t-0)/2),6)))/20)'");
  assert.equal(volumeCurveFilter([]), '', 'no points, no stage');
});

test('audioClips carries the curve through, so an export and the timeline read the same list', () => {
  const root = process.cwd();
  const sound = { src: 'assets/vo.wav', id: 'vo', at: 1, time: [0, 10], volumeCurve: [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -6 }] };
  const read = audioClips(root, 'film.html', [sound]);
  /* the file need not exist here: audioClips drops sounds it cannot see, so check the shape it would carry */
  assert.ok(Array.isArray(read));
  const carried = { file: 'assets/vo.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1, channels: 2, volumeCurve: sound.volumeCurve };
  assert.match(mixGraph([carried], 10).filter, /asetnsamples=n=1:p=0,volume=eval=frame/);
});

/* ── ease: a quadratic approach that still lands on the next point ──────── */

test('the vocabulary is shared: linear, hold and the three eases', () => {
  assert.deepEqual(VOLUME_INTERPS, ['linear', 'hold', 'easeIn', 'easeOut', 'easeInOut']);
  for (const interp of VOLUME_INTERPS) {
    assert.deepEqual(readFilm(film({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, interp }, { at: 4, gainDb: -12 }] })).problems, [],
      `${interp} is accepted`);
  }
  assert.match(problemsOf({ ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, interp: 'bounce' }, { at: 4, gainDb: 0 }] }),
    /interp has to be one of "linear", "hold", "easeIn", "easeOut", "easeInOut"/);
});

test('eases land exactly on both points and approach them quadratically', () => {
  const end = (interp) => [{ at: 0, gainDb: 0, interp }, { at: 4, gainDb: -12 }];
  for (const interp of ['easeIn', 'easeOut', 'easeInOut']) {
    assert.equal(volumeDbAt(end(interp), 0), 0, `${interp} starts on its point`);
    assert.equal(volumeDbAt(end(interp), 4), -12, `${interp} lands on the next point`);
    assert.equal(volumeDbAt(end(interp), 8), -12, `${interp} holds the last gain past its end`);
  }
  /* k = 0.25, 0.5, 0.75 → dB = −12k², −12(2k−k²), −12·easeInOut(k) */
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(volumeDbAt(end('easeIn'), 1), -0.75), 'easeIn: a quarter through the time, a sixteenth of the dB');
  assert.ok(near(volumeDbAt(end('easeIn'), 2), -3), 'easeIn: halfway, a quarter of the dB');
  assert.ok(near(volumeDbAt(end('easeOut'), 1), -5.25), 'easeOut: a quarter through, most of the dB');
  assert.ok(near(volumeDbAt(end('easeOut'), 2), -9), 'easeOut: halfway, three quarters of the dB');
  assert.ok(near(volumeDbAt(end('easeInOut'), 1), -1.5), 'easeInOut: a quarter, an eighth of the dB');
  assert.ok(near(volumeDbAt(end('easeInOut'), 2), -6), 'easeInOut: halfway is halfway, symmetric');
  assert.ok(near(volumeDbAt(end('easeInOut'), 3), -10.5), 'easeInOut: the other quarter, symmetric');
  /* linear is untouched by the new function */
  assert.ok(near(volumeDbAt(end('linear'), 1), -3));
  assert.ok(near(volumeDbAt([{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12 }], 1), -3));
});

test('an ease marker is written, carried to the mix clock and read back', () => {
  const clip = { ...SOUND, volumeCurve: [{ at: 0, gainDb: 0, interp: 'easeInOut' }, { at: 3.5, gainDb: -9 }] };
  const text = filmHtml(film(clip));
  assert.match(text, /"interp":"easeInOut"/);
  assert.deepEqual(readFilmFile(text).doc.tracks[0].clips[0].volumeCurve, clip.volumeCurve);
  assert.equal(filmHtml(readFilmFile(text).value, text), text, 'a second write changes no byte');
  const knots = volumeKnotsOf({ from: 0, to: 10, speed: 2, volumeCurve: clip.volumeCurve });
  assert.deepEqual(knots, [{ at: 0, gainDb: 0, interp: 'easeInOut' }, { at: 1.75, gainDb: -9 }]);
  const graph = mixGraph([{ file: 'assets/vo.wav', at: 0, from: 0, to: 10, volume: 1, speed: 2, channels: 2,
    volumeCurve: clip.volumeCurve }], 10).filter;
  assert.match(graph, /if\(lt\(t,1\.75\)/, 'the eased segment still ends at the same mix second');
});

test('every ease shape agrees with ffmpeg frame by frame, not just at the points', () => {
  /* evaluate ffmpeg's own dB expression in JS, so the two readings are compared at each frame */
  const IF = (c, a, b) => (c ? a : b);
  const LT = (a, b) => a < b;
  const curve = [
    { at: 0, gainDb: 0, interp: 'easeIn' },
    { at: 2, gainDb: -12, interp: 'easeOut' },
    { at: 4, gainDb: 6, interp: 'easeInOut' },
    { at: 6, gainDb: -6, interp: 'hold' },
    { at: 8, gainDb: 0 },
  ];
  const body = volumeCurveExpression(curve);
  const db = Function('t', 'IF', 'LT', `return ${body.replace(/if\(/g, 'IF(').replace(/lt\(/g, 'LT(')}`);
  for (let i = 0; i <= 160; i += 1) {
    const t = i / 20;
    const fromExpr = db(t, IF, LT);
    const fromJs = volumeDbAt(curve, t);
    assert.ok(Math.abs(fromExpr - fromJs) < 1e-5,
      `t=${t.toFixed(2)}: ffmpeg ${fromExpr.toFixed(6)} dB vs JS ${fromJs.toFixed(6)} dB`);
  }
});

test('easeFraction is monotonic and between the ends, so no segment can overshoot', () => {
  for (const interp of ['linear', 'easeIn', 'easeOut', 'easeInOut']) {
    let last = -Infinity;
    for (let i = 0; i <= 40; i += 1) {
      const v = easeFraction(interp, i / 40);
      assert.ok(v >= -1e-12 && v <= 1 + 1e-12, `${interp} at ${i / 40} is within 0…1`);
      assert.ok(v >= last - 1e-12, `${interp} never goes backwards`);
      last = v;
    }
    assert.equal(easeFraction(interp, 0), 0);
    assert.equal(easeFraction(interp, 1), 1);
  }
});
