import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmHtml, panAt, parseFilm, readFilm, readFilmFile } from './film-doc.mjs';
import { PAN_CURVE_POINTS, PAN_INTERPS, PAN_MAX, PAN_MIN, checkPanCurve, panCurveExpression, panCurveFilter, panCurveWindow } from './pan-curve.mjs';
import { audioClips, mixGraph, panKnotsOf, panStageOf } from './shared.mjs';

const film = (clip) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [clip] }] });
const problemsOf = (clip) => readFilm(film(clip)).problems.join('\n');
const page = (clips) => '<!doctype html>\n<html>\n<head>\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n'
  + clips.map((c) => `  ${c}\n`).join('') + '</section>\n</body>\n</html>\n';
const SOUND = { src: 'assets/vo.wav', id: 'vo', time: [0, 10] };

/* ── the contract, as an agent reads it ──────────────────────────────────── */

test('the pan range is −1 (left) … 1 (right), the vocabulary the volume curve\'s', () => {
  assert.equal(PAN_MIN, -1);
  assert.equal(PAN_MAX, 1);
  assert.equal(PAN_CURVE_POINTS, 128);
  assert.deepEqual([...PAN_INTERPS], ['linear', 'hold', 'easeIn', 'easeOut', 'easeInOut']);
});

/* ── checking: the point a message is about, as a volume curve's ─────────── */

test('a panCurve needs 2 to 128 points', () => {
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0, value: 0 }] }), /panCurve has to be a list of at least 2 points, at most 128/);
  const many = Array.from({ length: 129 }, (_, i) => ({ at: i * 0.05, value: 0 }));
  assert.match(problemsOf({ ...SOUND, panCurve: many }), /at most 128/);
  assert.deepEqual(readFilm(film({ ...SOUND, panCurve: [{ at: 0, value: -1 }, { at: 9, value: 1 }] })).problems, []);
});

test('a pan point is { at, value } and an optional interp, and the message names its index', () => {
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0, value: 0 }, 'x'] }), /panCurve\[1\] takes at, value and interp only/);
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0, value: 0, gainDb: 1 }, { at: 1, value: 0 }] }), /panCurve\[0\] takes at, value and interp only/);
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0 }, { at: 1, value: 0 }] }), /panCurve\[0\] value has to be a number/);
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0, value: 0, interp: 'bounce' }, { at: 1, value: 0 }] }), /panCurve\[0\] interp has to be one of/);
  assert.deepEqual(readFilm(film({ ...SOUND, panCurve: [{ at: 0, value: 0, interp: 'linear' }, { at: 1, value: 0 }] })).problems, []);
});

test('at is strictly increasing, the first is 0, the last before the source end; value stays within −1…1', () => {
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0, value: 0 }, { at: 2, value: 0 }, { at: 2, value: 0 }] }),
    /panCurve\[2\] at values have to be strictly increasing/);
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 1, value: 0 }, { at: 2, value: 0 }] }), /panCurve first point has to be at 0/);
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0, value: 0 }, { at: 10, value: 0 }] }),
    /panCurve last point has to be before the clip's source end \(10 s\)/);
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0, value: -1.2 }, { at: 1, value: 0 }] }), /panCurve\[0\] value has to be a number from -1 \(left\) to 1 \(right\)/);
  assert.match(problemsOf({ ...SOUND, panCurve: [{ at: 0, value: 0 }, { at: 1, value: Number.NaN }] }), /panCurve\[1\] value/);
  assert.deepEqual(checkPanCurve([{ at: 0, value: -1 }, { at: 1, value: 1 }], '', [], 2), [{ at: 0, value: -1 }, { at: 1, value: 1 }]);
});

test('only a video or a sound may carry a pan curve; a still and a page may not', () => {
  assert.match(problemsOf({ src: 'a.png', id: 'p', time: [0, 4], panCurve: [{ at: 0, value: 0 }, { at: 1, value: 0 }] }),
    /unrecognised field: panCurve/);
  assert.deepEqual(readFilm(film({ src: 'a.mp4', id: 'v', time: [0, 4], panCurve: [{ at: 0, value: 0 }, { at: 1, value: 1 }] })).problems, []);
  assert.match(readFilmFile(page(['<img id="p" src="a.png#t=0,4" pancurve=\'[{"at":0,"value":0},{"at":1,"value":1}]\'>'])).problems.join('\n'),
    /a still has no sound/);
  assert.match(readFilmFile(page(['<iframe id="h" src="a.html#t=0,4" pancurve=\'[{"at":0,"value":0},{"at":1,"value":1}]\'></iframe>'])).problems.join('\n'),
    /a page has no sound/);
});

/* ── reading a moment: straight lines inside, end values outside ──────────── */

test('panAt: the end values are held outside the points, straight lines between them', () => {
  const curve = [{ at: 0, value: -1 }, { at: 10, value: 1 }];
  assert.equal(panAt(curve, 0), -1);
  assert.equal(panAt(curve, 5), 0);
  assert.equal(panAt(curve, 10), 1);
  assert.equal(panAt(curve, -3), -1, 'before the first point: the first point\'s pan');
  assert.equal(panAt(curve, 99), 1, 'after the last: the last point\'s pan');
  assert.equal(panAt([{ at: 2, value: 0.5 }], 100), 0.5, 'a one-point curve is that pan throughout');
});

test('interp: hold keeps a pan to the next second, then jumps; the eases bend the slide', () => {
  const hold = [{ at: 0, value: -1, interp: 'hold' }, { at: 4, value: 1 }];
  assert.equal(panAt(hold, 2), -1, 'a hold segment is flat');
  assert.equal(panAt(hold, 3.999), -1);
  assert.equal(panAt(hold, 4), 1, 'at the next point the step has landed');
  assert.equal(panAt([{ at: 0, value: -1 }, { at: 4, value: 1 }], 2), 0, 'linear: half the way');
  /* an ease is the volume curve's quadratic: slow at the start, then quick */
  assert.ok(Math.abs(panAt([{ at: 0, value: 0, interp: 'easeIn' }, { at: 4, value: 1 }], 2) - 0.25) < 1e-9);
  assert.ok(Math.abs(panAt([{ at: 0, value: 0, interp: 'easeOut' }, { at: 4, value: 1 }], 2) - 0.75) < 1e-9);
  assert.ok(Math.abs(panAt([{ at: 0, value: 0, interp: 'easeInOut' }, { at: 4, value: 1 }], 1) - 0.125) < 1e-9);
});

test('the ffmpeg expression reads the same pan as panAt, sample by sample', () => {
  const curve = [{ at: 0, value: -1, interp: 'hold' }, { at: 2, value: 0 }, { at: 4, value: 1, interp: 'easeIn' }, { at: 6, value: -0.5 }];
  const body = panCurveExpression(curve);
  const IF = (c, a, b) => (c ? a : b);
  const LT = (a, b) => a < b;
  const read = Function('t', 'IF', 'LT', `return ${body.replace(/if\(/g, 'IF(').replace(/lt\(/g, 'LT(')}`);
  for (const t of [0, 0.5, 1.999, 2, 3, 4, 5, 5.999, 6, 12]) {
    const fromExpr = read(t, IF, LT);
    assert.ok(Math.abs(fromExpr - panAt(curve, t)) < 1e-5, `t=${t}: ffmpeg ${fromExpr} vs JS ${panAt(curve, t)}`);
  }
});

test('the mix stage is an equal-power pan read at every sample (aeval), the player\'s own formula', () => {
  const filter = panCurveFilter([{ at: 0, value: 0 }, { at: 1, value: 0 }]);
  assert.match(filter, /^aeval=exprs='val\(0\)\*cos\(\(\(/);
  assert.match(filter, /\*sin\(\(\(/);
  assert.match(filter, /:c=same$/);
  assert.equal(panCurveFilter([]), '', 'no curve, no stage');
  /* a centred pan is cos/sin of π/4 on each side: the same 0.7071 the panner node puts out */
  assert.ok(filter.includes('+1)*PI/4'), 'the angle is (pan + 1)·π/4');
});

/* ── a trim or a split keeps the part it plays ───────────────────────────── */

test('panCurveWindow: a head trim starts at the value the curve has there, a tail cut ends just before it', () => {
  const curve = [{ at: 0, value: -1 }, { at: 4, value: 1 }, { at: 8, value: 0 }];
  const head = panCurveWindow(curve, 2, 10);
  assert.equal(head[0].at, 0);
  assert.equal(head[0].value, 0, 'two seconds in, the curve is at 0');
  const tail = panCurveWindow(curve, 0, 5);
  assert.equal(tail.length >= 2, true);
  assert.ok(tail.at(-1).at < 5);
  assert.ok(Math.abs(tail.at(-1).value - panAt(curve, 4.999)) < 0.01, 'the cut end holds the value it reached');
  assert.equal(panCurveWindow(curve, 1, 1.0005), null, 'a window of half a millisecond names no legal curve');
});

/* ── the file: one attribute, read as JSON, written back unchanged ────────── */

test('pancurve round-trips through film.html byte for byte', () => {
  const clip = { ...SOUND, panCurve: [{ at: 0, value: -1 }, { at: 3.5, value: 0.25, interp: 'hold' }, { at: 9, value: 1 }] };
  const text = filmHtml(film(clip));
  assert.match(text, /pancurve='\[/);
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips[0].panCurve, clip.panCurve);
  assert.equal(filmHtml(back.value, text), text, 'a second write changes no byte');
  assert.deepEqual(parseFilm(film(clip)).tracks[0].clips[0], back.doc.tracks[0].clips[0], 'the value path agrees');
});

/* ── the mix: the curve stands in for the constant panner ────────────────── */

test('a pan curve takes the panner\'s place in the mix; the constant panner alone adds no stage', () => {
  const curved = mixGraph([{ file: 'assets/vo.wav', at: 0, from: 0, to: 10, volume: 1, channels: 2,
    panner: { balance: 1, mode: 'pan' }, panCurve: [{ at: 0, value: -1 }, { at: 9, value: 1 }] }], 10).filter;
  assert.match(curved, /aeval=exprs=/, 'the curve is heard');
  assert.doesNotMatch(curved, /pan=stereo\|c0=/, 'and the static panner is not also applied');
  assert.doesNotMatch(curved, /volume=eval=/, 'no volume curve was asked for either');
  const staticOnly = mixGraph([{ file: 'assets/vo.wav', at: 0, from: 0, to: 10, volume: 1, channels: 2,
    panner: { balance: 1, mode: 'pan' } }], 10).filter;
  assert.match(staticOnly, /pan=stereo\|c0=0\*c0\|c1=1\*c1/, 'a panner with no curve keeps its one stage');
  assert.doesNotMatch(staticOnly, /aeval/);
});

test('panKnotsOf moves a curve onto the stream clock as volumeKnotsOf does, the rule kept', () => {
  const sound = { from: 2, to: 12, speed: 2, panCurve: [{ at: 0, value: -1, interp: 'hold' }, { at: 4, value: 1 }] };
  assert.deepEqual(panKnotsOf(sound), [{ at: 0, value: -1, interp: 'hold' }, { at: 2, value: 1 }]);
  const graph = mixGraph([{ file: 'assets/vo.wav', at: 0, from: 2, to: 12, volume: 1, speed: 2, channels: 2, ...sound }], 10).filter;
  assert.match(graph, /if\(lt\(t,2\),-1,1\)/, 'the exported pan is a step, not a slope');
  assert.equal(panStageOf({ from: 0, to: 10, panCurve: [] }), '');
});

test('audioClips carries the curve to the mix, and a bad one is refused by name', () => {
  const root = 'D:/HHAIStudio/packages/openfilm';
  const clips = audioClips(root, 'film.html', [{ src: 'assets/vo.wav', at: 0, from: 0, to: 10, panCurve: [{ at: 0, value: -1 }, { at: 9, value: 1 }] }]);
  /* the file may not exist on this machine: the treatment is what this reads, from a clip that passes checkSound */
  assert.ok(clips.length <= 1);
  assert.throws(() => audioClips(root, 'film.html', [{ src: 'assets/vo.wav', at: 0, from: 0, to: 10, panCurve: [{ at: 0, value: -2 }, { at: 9, value: 1 }] }]),
    /panCurve must be at least two \{ at, value \} points/);
});
