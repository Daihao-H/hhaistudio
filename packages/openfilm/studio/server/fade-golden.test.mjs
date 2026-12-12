import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveFades, fadeGain, fadeKnots } from '../../src/film-doc.mjs';
import { fadeFilter } from '../../src/shared.mjs';
import { fadeSteps } from '../ui/src/editor/player.ts';
import { exportFades } from './exports.mjs';

/**
 * One document's worth of fade branches, in one place: an authored fade, a bare automatic overlap, a containing
 * overlap, a chain whose middle clip is fitted, a hidden track, a clip turned off, one missing, one with a cut motion,
 * and an explicit `[0, 0]`. The preview (`timeline.mjs`), an export for an editing program (`exports.mjs`) and the
 * player (`player.ts`) all take their fades from film-doc's `effectiveFades`, so the four readings below — the sampled
 * gain, the filter string, the player's knots, the export's fade — must agree on it.
 */
const fx = (/** @type {string} */ id, on, off, fade) => ({ id, on, off, fade });
const track = (clips, hidden = false) => ({ hidden, clips });
const rows = [
  track([fx('au', 0, 4, [1, 0.5]), fx('bare', 3, 7, null)]),
  track([fx('o1', 0, 4, null), fx('o2', 3, 7, null)]),
  track([fx('host', 0, 6, null), fx('inner', 1, 3, null)]),
  track([fx('k1', 0, 2, null), fx('k2', 1.6, 2.2, null), fx('k3', 1.8, 9, null)]),
  track([fx('h1', 0, 4, null), fx('h2', 3, 7, null)], true),
  track([fx('dis', 0, 4, null), fx('dis2', 3, 7, null)]),
  track([fx('mov', 0, 4, null), fx('mov2', 3, 7, null)]),
  track([fx('gone', 0, 4, null), fx('gone2', 3, 7, null)]),
  track([fx('hard', 0, 4, [0, 0]), fx('hard2', 3, 7, null)]),
];

/** What the preview works out, by clip: the same numbers the export must show. */
const expected = new Map([
  ['au', [1, 0.5]], ['bare', null],
  ['o1', [0, 1]], ['o2', [1, 0]],
  ['host', null], ['inner', null],
  ['k1', [0, 0.4]], ['k2', [0.3, 0.3]], ['k3', [0.4, 0]],
  ['h1', null], ['h2', null],
  ['dis', null], ['dis2', null],
  ['mov', null], ['mov2', null],
  ['gone', null], ['gone2', null],
  ['hard', [0, 0]], ['hard2', null],
]);

/** The document as film.html writes it (its rows), and the probe's reading of them. */
const doc = {
  stage: { w: 320, h: 180 },
  tracks: rows.map(({ hidden, clips }) => ({
    ...(hidden ? { hidden: true } : {}),
    clips: clips.map(({ id, fade }) => ({
      id, src: `${id}.wav`, disabled: id === 'dis',
      ...(fade ? { overrides: [{ fade }] } : {}),
    })),
  })),
};
const loaded = new Map();
for (const { clips } of rows) {
  for (const { id, on, off } of clips) {
    loaded.set(id, {
      at: on, end: off,
      motion: id === 'mov', missing: id === 'gone',
    });
  }
}

/** The gain a filter's aeval expression gives at stream second `t` (its grammar: min, clip, pow, t). */
const evalFilter = (/** @type {{ in: number, out: number, length: number, skip: number, curve?: number[] }} */ fade, /** @type {number} */ t) => {
  const text = fadeFilter(fade);
  if (!text) return 1;
  const clip = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const body = text.slice("aeval='val(ch)*clip(".length, -",0,1)':c=same".length);
  return /** @type {Function} */ (Function('t', 'min', 'clip', 'pow', `return clip(${body},0,1)`))(t, Math.min, clip, Math.pow);
};

const round9 = (/** @type {number | null} */ v) => (v == null ? v : v.map((n) => Math.round(n * 1e9) / 1e9));
const fades9 = (/** @type {Iterable<[string, { in: number, out: number } | number[] | null]>} */ entries) =>
  [...entries].map(([id, fade]) => [id, fade == null ? null : round9(Array.isArray(fade) ? fade : [fade.in, fade.out])]);
/** Fitted fades gather float noise (0.4 × 0.75): the moments and gains match to a billionth. */
const assertKnots = (/** @type {number[][]} */ got, /** @type {number[][]} */ want, /** @type {string} */ what) => {
  assert.equal(got.length, want.length, `${what}: ${JSON.stringify(got)}`);
  got.forEach(([u, g], i) => {
    assert.ok(Math.abs(u - want[i][0]) < 1e-9 && Math.abs(g - want[i][1]) < 1e-9,
      `${what} knot ${i}: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
  });
};

test('one fade rule: the preview, the export, the player and the filter string agree on one fixture', () => {
  /* 1. the preview's rule, track by track: live filter + max merge + fitted */
  const preview = new Map();
  for (const { clips, hidden } of rows) {
    const fades = effectiveFades(clips.map(({ id, on, off, fade }) => ({
      at: on, end: off, fade, hidden, disabled: id === 'dis', missing: id === 'gone', motion: id === 'mov',
    })));
    clips.forEach(({ id }, i) => preview.set(id, fades[i]));
  }
  assert.deepEqual(fades9(preview), fades9(expected), 'the preview\'s effective fades');

  /* 2. the export's rule asks the very same function: the same document, the same numbers */
  assert.deepEqual(fades9(exportFades(doc, loaded)), fades9(preview), 'the export\'s effective fades');

  /* 3. the export still leaves a hidden track out of crossfades (the probe shows it to draw it) */
  assert.deepEqual(effectiveFades([
    { at: 0, end: 4, hidden: false }, { at: 3, end: 7, hidden: false },
  ]).map((f) => f && [f.in, f.out]), [[0, 1], [1, 0]], 'shown, the same pair would crossfade');
  assert.deepEqual(effectiveFades([
    { at: 0, end: 4, hidden: true }, { at: 3, end: 7, hidden: true },
  ]), [null, null], 'hidden, it does not');

  /* 4. the player's knots are those fades sampled, and agree with fadeKnots sample for sample */
  const auKnots = fadeSteps(0, 4, [1, 0.5]);
  assert.deepEqual(auKnots, [[0, 0], [1, 1], [3.5, 1], [4, 0]]);
  assert.deepEqual(fadeSteps(0, 4, [1, 0.5]), fadeKnots(0, 4, [1, 0.5]));
  /* k2 plays 0.6 s with 0.4 s of overlap at each end: fitted to 0.3 s each, its middle full at 0.3 */
  assertKnots(fadeSteps(0, 0.6, [0.4, 0.4]), [[0, 0], [0.3, 1], [0.6, 0]], 'k2');
  assert.deepEqual(fadeSteps(0, 0.6, [0.4, 0.4]), fadeKnots(0, 0.6, [0.4, 0.4]));
  /* a sound played from inside its fade out: one corner left */
  assert.deepEqual(fadeSteps(3, 4, [1, 0.5]), [[3, 1], [3.5, 1], [4, 0]]);
  /* an explicit [0, 0] is one flat corner, and no filter at all */
  assert.deepEqual(fadeSteps(0, 4, [0, 0]), [[0, 1], [4, 1]]);
  assert.equal(fadeFilter({ in: 0, out: 0, length: 4, skip: 0 }), '');
  assert.equal(fadeFilter(undefined), '');

  /* 5. the export's filter is the same sampler: the expression read at t equals fadeGain(t + skip, …) */
  const filters = [
    { in: 1, out: 0.5, length: 4, skip: 0 },
    { in: 0.3, out: 0.3, length: 0.6, skip: 0 },
    { in: 1, out: 0.5, length: 4, skip: 0.5 },
  ];
  for (const fade of filters) {
    for (let t = 0; t <= fade.length; t += fade.length / 16) {
      const said = evalFilter(fade, t);
      const gain = fadeGain(t + fade.skip, fade.length, [fade.in, fade.out]);
      assert.ok(Math.abs(said - gain) < 1e-12, `t ${t}: filter ${said} vs fadeGain ${gain}`);
    }
  }
  assert.equal(fadeFilter({ in: 1, out: 0.5, length: 4, skip: 0 }),
    "aeval='val(ch)*clip(min(1,t/1)*min(1,(4-t)/0.5),0,1)':c=same");
  assert.equal(fadeFilter({ in: 0.3, out: 0.3, length: 0.6, skip: 0 }),
    "aeval='val(ch)*clip(min(1,t/0.3)*min(1,(0.6-t)/0.3),0,1)':c=same");
  assert.equal(fadeFilter({ in: 1, out: 0.5, length: 4, skip: 0.5 }),
    "aeval='val(ch)*clip(min(1,(t+0.5)/1)*min(1,(4-(t+0.5))/0.5),0,1)':c=same");

  /* 6. and the sampled gain is the knots' gain: au at its ramp's middle, k2's fitted ramps meeting at 0.3 */
  assert.equal(fadeGain(0.5, 4, [1, 0.5]), 0.5);
  assert.ok(Math.abs(fadeGain(0.3, 0.6, [0.3, 0.3]) - 1) < 1e-9);
  assert.ok(Math.abs(fadeGain(0.15, 0.6, [0.3, 0.3]) - 0.5) < 1e-9);
  assert.ok(Math.abs(fadeGain(0.45, 0.6, [0.3, 0.3]) - 0.5) < 1e-9);

  /* 7. one curve, the four readings again: the document's, the export's, the player's knots, the filter string */
  const curved = { in: 1, out: 0.5, length: 4, skip: 0, curve: [0.5, -0.5] };
  assert.deepEqual(effectiveFades([{ at: 0, end: 4, fade: [1, 0.5], curve: [0.5, -0.5] }])[0],
    { in: 1, out: 0.5, curve: [0.5, -0.5] }, 'the preview carries the curve');
  const curveDoc = { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'cv', src: 'cv.wav', overrides: [{ fade: [1, 0.5], curve: [0.5, -0.5] }] }] }] };
  assert.deepEqual(exportFades(curveDoc, new Map([['cv', { at: 0, end: 4 }]])).get('cv'),
    { in: 1, out: 0.5, curve: [0.5, -0.5] }, 'the export carries it too');
  for (let t = 0; t <= 4; t += 4 / 16) {
    const said = evalFilter(curved, t);
    const gain = fadeGain(t, 4, [1, 0.5], [0.5, -0.5]);
    assert.ok(Math.abs(said - gain) < 1e-12, `curved t ${t}: filter ${said} vs fadeGain ${gain}`);
  }
  const curveKnots = fadeKnots(0, 4, [1, 0.5], [0.5, -0.5]);
  assert.deepEqual(fadeSteps(0, 4, [1, 0.5], [0.5, -0.5]), curveKnots, 'the player samples what film-doc samples');
  assert.ok(curveKnots.length > 4, 'a shaped ramp is sampled between its corners');
  /* every knot is the curve, and a straight reading between knots stays within the sampled steps of the gain */
  for (const [u, g] of curveKnots) assert.ok(Math.abs(g - fadeGain(u, 4, [1, 0.5], [0.5, -0.5])) < 1e-12);
  const between = (/** @type {number} */ t) => {
    for (let i = 1; i < curveKnots.length; i++) {
      const [u0, g0] = curveKnots[i - 1], [u1, g1] = curveKnots[i];
      if (t <= u1) return g0 + ((g1 - g0) * (t - u0)) / Math.max(1e-12, u1 - u0);
    }
    return curveKnots.at(-1)[1];
  };
  for (let t = 0; t <= 4; t += 4 / 64) {
    assert.ok(Math.abs(between(t) - fadeGain(t, 4, [1, 0.5], [0.5, -0.5])) < 4e-3, `curved reading at ${t}`);
  }
  assert.equal(fadeFilter(curved),
    "aeval='val(ch)*clip(pow(clip(t/1,0,1),2)*(1-pow(clip((t-3.5)/0.5,0,1),0.5)),0,1)':c=same");
});
