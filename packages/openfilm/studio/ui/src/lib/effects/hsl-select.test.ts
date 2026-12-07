/**
 * M3-4: the HSL target's weight maths. The decisive assertions are exact, not tolerant: a pixel outside the band must
 * weigh *exactly* 0 (a floating-point crumb would be rounded into a selection by a later alpha step), and grey must
 * never be claimed by any hue (HSL hue is undefined there; a Cb/Cr atan2(0,0) would call it red).
 *
 * Values that genuinely sit on a soft edge are checked with a tolerance, the same way `color-key.test.ts` does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CURVE_SAMPLES, round } from './color-tables.ts';
import {
  hslWeightOf, hueBucketOf, HSL_BUCKETS, snapWeight, weightTable,
  hslSecondaryFrom, lumaWeightOf, secondaryWeightOf, mergedWeight, mergeSelection, selectionMaskOf,
  rampColorOf, selectionProfileOf, hueProjectionOf, projectionGainOf,
  type HslTarget, type HslSecondary,
} from './hsl-select.ts';

const target = (over: Partial<HslTarget> = {}): HslTarget => ({
  hueCenter: 0, hueWidth: 30, hueSoft: 8,
  satMin: 0, satMax: 1, satSoft: 0.1,
  strength: 1, shiftHue: 0, shiftSat: 0,
  ...over,
});

/* ── grey is never a colour ── */

test('grey — black, mid grey and white — weighs exactly zero for every hue', () => {
  for (const hue of [0, 60, 120, 240, 350]) {
    const t = target({ hueCenter: hue });
    assert.equal(hslWeightOf([0.5, 0.5, 0.5], t).weight, 0, `mid grey is not hue ${hue}`);
    assert.equal(hslWeightOf([0, 0, 0], t).weight, 0, `black is not hue ${hue}`);
    assert.equal(hslWeightOf([1, 1, 1], t).weight, 0, `white is not hue ${hue}`);
  }
  const grey = hslWeightOf([0.5, 0.5, 0.5], target());
  assert.equal(grey.hue, 0);
  assert.equal(grey.chroma, 0);
  assert.equal(grey.l, 0.5);
});

test('a near-white tint with an inflated HSL s still weighs zero — the test is chroma, not s', () => {
  /* HSL s here is 0.2 (0.01 / (1 - |2*0.975 - 1|)); chroma is only 0.01. A hard floor of 0.1 must exclude it — if
     the selector used HSL s instead of chroma it would read 0.2 and wrongly pass. */
  const nearWhite = [0.98, 0.975, 0.97] as const;
  assert.equal(hslWeightOf(nearWhite, target({ satMin: 0.1, satSoft: 0 })).weight, 0);
  /* the same pixels pass when the band really does start at zero */
  assert.ok(hslWeightOf(nearWhite, target({ satMin: 0 })).weight > 0);
  const w = hslWeightOf(nearWhite, target());
  assert.equal(w.chroma, 0.01, 'chroma is max minus min, not HSL s');
});

/* ── the outer edge is a closed-form zero ── */

test('a red target weighs exactly zero on green and one just outside the soft edge', () => {
  const red = target({ hueCenter: 0, hueWidth: 30, hueSoft: 8 });
  /* green is 120° away; outer edge is 38° — far outside */
  assert.equal(hslWeightOf([0, 1, 0], red).weight, 0, 'green is not red');
  assert.equal(hslWeightOf([0, 0, 1], red).weight, 0, 'blue is not red');
  /* a red pixel is fully inside */
  assert.equal(hslWeightOf([1, 0, 0], red).weight, 1);
  /* one hair past the outer edge is exactly 0, not a crumb */
  assert.equal(hslWeightOf(hsv(38.0001, 1), red).weight, 0, 'past outer edge is a closed-form zero');
  assert.equal(hslWeightOf(hsv(180, 1), red).weight, 0);
});

test('soft edge ramps linearly and its ends are exact', () => {
  const t = target({ hueCenter: 0, hueWidth: 30, hueSoft: 10 });
  assert.equal(hslWeightOf(hsv(30, 1), t).weight, 1, 'at inner edge is full');
  assert.equal(hslWeightOf(hsv(40, 1), t).weight, 0, 'at outer edge is zero');
  const mid = hslWeightOf(hsv(35, 1), t).weight;
  assert.ok(Math.abs(mid - 0.5) < 1e-4, `midpoint of the ramp is a half, got ${mid}`);
});

/* ── wrapping across zero ── */

test('a centre of 350 wraps: 5° and 355° are both full weight with inner 15', () => {
  const t = target({ hueCenter: 350, hueWidth: 15, hueSoft: 5 });
  assert.equal(hslWeightOf(hsv(5, 1), t).weight, 1, '5° wraps to 365 = centre + 15');
  assert.equal(hslWeightOf(hsv(355, 1), t).weight, 1, '355° is centre + 5');
  assert.equal(hslWeightOf(hsv(350, 1), t).weight, 1, 'the centre itself');
  assert.equal(hslWeightOf(hsv(180, 1), t).weight, 0, 'the opposite side is out');
  /* 5° past the outer edge, on the wrapped side, is exactly zero too */
  assert.equal(hslWeightOf(hsv(20, 1), t).weight, 0);
});

/* ── soft = 0, strength = 0 ── */

test('soft = 0 is a hard step and strength = 0 selects nothing', () => {
  const hard = target({ hueCenter: 120, hueWidth: 20, hueSoft: 0, satSoft: 0 });
  assert.equal(hslWeightOf(hsv(140, 1), hard).weight, 1, 'at the inner edge, full');
  assert.equal(hslWeightOf(hsv(140.1, 1), hard).weight, 0, 'past the inner edge, nothing');
  const off = target({ strength: 0 });
  assert.equal(hslWeightOf([1, 0, 0], off).weight, 0, 'zero strength selects nothing');
  const half = target({ strength: 0.5 });
  assert.equal(hslWeightOf([1, 0, 0], half).weight, 0.5);
});

/* ── saturation band ── */

test('the chroma band closes below its floor and above its soft ceiling', () => {
  const band = target({ hueCenter: 0, satMin: 0.3, satMax: 0.6, satSoft: 0.05 });
  assert.equal(hslWeightOf(hsv(0, 0.1), band).weight, 0, 'below the band');
  assert.equal(hslWeightOf(hsv(0, 0.7), band).weight, 0, 'above the band');
  assert.equal(hslWeightOf(hsv(0, 0.45), band).weight, 1, 'inside the band');
  const low = hslWeightOf(hsv(0, 0.275), band).weight;
  assert.ok(Math.abs(low - 0.5) < 1e-4, `lower soft edge halfway, got ${low}`);
  /* an empty band selects nothing at all */
  assert.equal(hslWeightOf([1, 0, 0], target({ satMin: 0.8, satMax: 0.2 })).weight, 0);
});

/* ── snap and bucket ── */

test('snapWeight crumbs to exact ends and keeps the middle', () => {
  assert.equal(snapWeight(1e-13), 0);
  assert.equal(snapWeight(1 - 1e-13), 1);
  assert.equal(snapWeight(-3), 0, 'below range clamps to zero');
  assert.equal(snapWeight(9), 1, 'above range clamps to one');
  assert.equal(snapWeight(0.5), 0.5);
});

test('hueBucketOf maps the wheel to six buckets, with 0 and 360 both red', () => {
  assert.deepEqual([...HSL_BUCKETS], ['r', 'y', 'g', 'c', 'b', 'm']);
  assert.equal(hueBucketOf(0), 'r');
  assert.equal(hueBucketOf(360), 'r', '360 wraps to red');
  assert.equal(hueBucketOf(-10), 'r', 'negative wraps to red');
  assert.equal(hueBucketOf(30), 'y', 'yellow begins at 30');
  assert.equal(hueBucketOf(90), 'g');
  assert.equal(hueBucketOf(150), 'c');
  assert.equal(hueBucketOf(210), 'b');
  assert.equal(hueBucketOf(270), 'm');
  assert.equal(hueBucketOf(329.9), 'm', 'red starts at 330, so 329.9 is still magenta');
  assert.equal(hueBucketOf(330), 'r', 'red bucket wraps at 330');
  assert.equal(hueBucketOf(Number.NaN), 'r', 'a bad hue is not a crash');
});

/* ── the preview table ── */

test('weightTable is a 17-point band that pins grey at zero', () => {
  const table = weightTable(target({ satMin: 0, satMax: 1, satSoft: 0.1 }));
  assert.equal(table.length, CURVE_SAMPLES);
  assert.equal(table[0], 0, 'zero projection (grey) is never selected');
  assert.equal(table[table.length - 1], 1, 'full projection is fully selected');
  for (const value of table) assert.ok(value >= 0 && value <= 1, `sample ${value} stays in range`);
  const hard = weightTable(target({ satMin: 0.2, satMax: 0.8, satSoft: 0 }));
  assert.equal(hard[0], 0);
  assert.equal(hard[2], 0, 'sample 2 is below the floor');
  assert.equal(hard[6], 1, 'sample 6 is inside the hard band');
  assert.equal(hard[16], 0, 'above the ceiling');
});

/** A fully-valued pixel of the given HSL hue and saturation, as [r,g,b] in 0…1 (hue 0 is red). */
function hsv(hue: number, saturation: number): [number, number, number] {
  const h = ((hue % 360) + 360) % 360;
  const sector = Math.floor(h / 60) % 6;
  const v = 1;
  const s = saturation;
  const c = v * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  switch (sector) {
    case 0: return [c, x, 0];
    case 1: return [x, c, 0];
    case 2: return [0, c, x];
    case 3: return [0, x, c];
    case 4: return [x, 0, c];
    default: return [c, 0, x];
  }
}

/* ── M3-5: the lightness dimension ── */

const secondary = (over: Partial<HslSecondary> = {}): HslSecondary => ({
  ...target(),
  lMin: 0, lMax: 1, lSoft: 0,
  ...over,
});

/** A colour with a given HSL hue, chroma and lightness, as [r,g,b] in 0…1. */
function hcl(hue: number, chroma: number, l: number): [number, number, number] {
  if (chroma < 1e-12) return [l, l, l];
  const h = ((hue % 360) + 360) % 360;
  /* HSL cannot carry more chroma than 2·min(l, 1−l); clamp so every sample is a real RGB pixel. */
  const c = Math.min(chroma, 2 * Math.min(l, 1 - l));
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  const rgb: [number, number, number] = (() => {
    switch (Math.floor(h / 60) % 6) {
      case 0: return [c, x, 0];
      case 1: return [x, c, 0];
      case 2: return [0, c, x];
      case 3: return [0, x, c];
      case 4: return [x, 0, c];
      default: return [c, 0, x];
    }
  })();
  return [rgb[0] + m, rgb[1] + m, rgb[2] + m];
}

test('M3-5 lumaWeightOf is a trapezoid over HSL l, with a closed-form zero outside', () => {
  const band = secondary({ lMin: 0.2, lMax: 0.8, lSoft: 0.1 });
  assert.equal(lumaWeightOf(hcl(0, 1, 0.5), band), 1, 'inside is full');
  assert.equal(lumaWeightOf(hcl(0, 1, 0.09), band), 0, 'below the soft floor is exactly zero');
  assert.equal(lumaWeightOf(hcl(0, 1, 0.91), band), 0, 'above the soft ceiling is exactly zero');
  const mid = lumaWeightOf(hcl(0, 1, 0.15), band);
  assert.ok(Math.abs(mid - 0.5) < 1e-4, `lower ramp midpoint is a half, got ${mid}`);
  const hard = secondary({ lMin: 0.2, lMax: 0.8, lSoft: 0 });
  assert.equal(lumaWeightOf(hcl(0, 1, 0.2), hard), 1, 'hard inner edge is full');
  assert.equal(lumaWeightOf(hcl(0, 1, 0.199), hard), 0, 'one thousandth below is nothing');
});

test('M3-5 the lightness weight keeps the chroma guard: grey is never selected by L alone', () => {
  const full = secondary({ lMin: 0, lMax: 1, lSoft: 0 });
  assert.equal(lumaWeightOf([0.5, 0.5, 0.5], full), 0, 'mid grey');
  assert.equal(lumaWeightOf([0, 0, 0], full), 0, 'black');
  assert.equal(lumaWeightOf([1, 1, 1], full), 0, 'white');
  /* a near-white tint has real chroma, so a lightness-only band does select it — the chroma band is what rejects it */
  assert.equal(lumaWeightOf([0.98, 0.98, 0.975], full), 1, 'L alone is lightness-only');
  assert.equal(secondaryWeightOf([0.98, 0.98, 0.975], secondary({ satMin: 0.4 })), 0, 'the chroma band rejects the tint');
  assert.equal(lumaWeightOf(hcl(120, 0.5, 0.5), full), 1, 'a coloured pixel inside L is full');
});

test('M3-5 secondaryWeightOf is the conjunction of hue, chroma and lightness', () => {
  const red = secondary({ hueCenter: 0, hueWidth: 30, hueSoft: 8, satMin: 0.4, satMax: 1, satSoft: 0, lMin: 0.2, lMax: 0.8, lSoft: 0 });
  assert.equal(secondaryWeightOf(hcl(0, 1, 0.5), red), 1, 'red inside all three bands');
  assert.equal(secondaryWeightOf(hcl(120, 1, 0.5), red), 0, 'green is out of hue');
  assert.equal(secondaryWeightOf(hcl(0, 0.2, 0.5), red), 0, 'low chroma is out of the sat band');
  assert.equal(secondaryWeightOf(hcl(0, 1, 0.1), red), 0, 'low lightness is out of the L band');
  assert.equal(secondaryWeightOf(hcl(0, 1, 0.9), red), 0, 'high lightness is out of the L band');
  const half = secondary({ ...red, strength: 0.5 });
  assert.equal(secondaryWeightOf(hcl(0, 1, 0.5), half), 0.5, 'strength still scales the conjunction');
});

test('M3-5 five typical colour samples give the documented binary mask', () => {
  const red = secondary({ hueCenter: 0, hueWidth: 30, hueSoft: 8, satMin: 0.4, satMax: 1, satSoft: 0, lMin: 0.2, lMax: 0.8, lSoft: 0 });
  assert.equal(selectionMaskOf([1, 0, 0], red), 1, 'target red');
  assert.equal(selectionMaskOf([0, 1, 0], red), 0, 'green');
  assert.equal(selectionMaskOf([0, 0, 1], red), 0, 'blue');
  assert.equal(selectionMaskOf([128 / 255, 128 / 255, 128 / 255], red), 0, 'mid grey');
  assert.equal(selectionMaskOf([250 / 255, 250 / 255, 248 / 255], red), 0, 'near-white tint');
});

test('M3-5 mergedWeight is the soft union and soft difference of two weights', () => {
  assert.equal(mergedWeight(0.5, 0.5, 'add'), 0.75, '1 − (1−0.5)(1−0.5)');
  assert.equal(mergedWeight(0.5, 0.5, 'subtract'), 0.25, '0.5 · (1−0.5)');
  assert.equal(mergedWeight(0, 1, 'add'), 1, 'a full brush selects everything');
  assert.equal(mergedWeight(1, 1, 'subtract'), 0, 'a full brush removes everything');
  assert.equal(mergedWeight(0, 1, 'subtract'), 0, 'nothing selected stays nothing');
  assert.equal(mergedWeight(1, 0, 'add'), 1, 'an empty brush changes nothing');
  assert.equal(snapWeight(1e-13), 0, 'the snap threshold is shared with color-key');
});

test('M3-5 mergeSelection folds a picked pixel into the single trapezoid', () => {
  const base = secondary({ hueCenter: 0, hueWidth: 10, hueSoft: 5, satMin: 0.4, satMax: 1, satSoft: 0, lMin: 0.2, lMax: 0.8, lSoft: 0 });
  const green = hcl(120, 0.9, 0.5);
  const added = mergeSelection(base, green, 'add');
  assert.equal(secondaryWeightOf(green, added), 1, 'after add the sample is fully inside');
  assert.ok(added.hueWidth >= 110, `the hue half-width grew to contain green, got ${added.hueWidth}`);
  const removed = mergeSelection(base, hcl(10, 0.9, 0.5), 'subtract');
  assert.equal(secondaryWeightOf(hcl(10, 0.9, 0.5), removed), 0, 'after subtract the sample is outside');
  assert.ok(removed.hueWidth < base.hueWidth, 'subtract narrows the band');
  const centre = mergeSelection(base, hcl(0, 0.9, 0.5), 'subtract');
  assert.equal(centre.strength, 0, 'a single peak cannot carve a hole at its own centre');
});

test('M3-5 hslSecondaryFrom reads percent scalars with neutral fallbacks', () => {
  const sel = hslSecondaryFrom(() => Number.NaN);
  assert.equal(sel.hueCenter, 0);
  assert.equal(sel.satMax, 1, '100 percent becomes 1');
  assert.equal(sel.lMin, 0);
  assert.equal(sel.lMax, 1, 'a full L range by default');
  assert.equal(sel.lSoft, 0);
  const read = (key: string): number => (key === 'lMin' ? 30 : key === 'hueCenter' ? 120 : Number.NaN);
  const custom = hslSecondaryFrom(read);
  assert.equal(custom.lMin, 0.3);
  assert.equal(custom.hueCenter, 120);
});

/* ── M3-5 fix: the regression gates the QA report asked for ── */

/**
 * I-M3-5-01, **arithmetic gate**: a subtract may only ever narrow the selection. The old code took the new half-width
 * straight from `distance − soft`, so subtracting a colour that was never inside *widened* the band (the QA measured
 * 112 against a half-width of 30, and ten new hues entered the selection).
 */
test('M3-5 fix I-M3-5-01: subtracting a colour that was never selected leaves the selection exactly as it was', () => {
  const base = secondary({
    hueCenter: 0, hueWidth: 30, hueSoft: 8, satMin: 0, satMax: 1, satSoft: 0, lMin: 0, lMax: 1, lSoft: 0,
  });
  const green = hcl(120, 0.9, 0.5);
  const removed = mergeSelection(base, green, 'subtract');
  assert.equal(removed.hueWidth, base.hueWidth, 'the half-width is untouched — the old formula wrote 112');
  assert.equal(removed.strength, base.strength, 'and the strength is untouched too');

  /* not one hue may enter the selection that was not in it before */
  const selected = (sel: HslSecondary): number[] => {
    const hues: number[] = [];
    for (let hue = 0; hue < 360; hue += 5) {
      if (secondaryWeightOf(hcl(hue, 0.9, 0.5), sel) > 0) hues.push(hue);
    }
    return hues;
  };
  const before = selected(base);
  assert.ok(before.length > 0, 'the base selection really does select something');
  assert.deepEqual(selected(removed), before, 'the selection holds exactly the same hues');

  /* a colour that *is* inside is still removed */
  const inside = mergeSelection(base, hcl(20, 0.9, 0.5), 'subtract');
  assert.ok(inside.hueWidth < base.hueWidth, 'a sample inside the band narrows it');
  assert.equal(secondaryWeightOf(hcl(20, 0.9, 0.5), inside), 0, 'and the sample itself falls out');
});

/**
 * I-M3-5-02, **consistency gate (arithmetic half)**: the profile the picture preview paints is the selector itself,
 * sampled along the ramp — and the lightness band rides that profile.
 */
test('M3-5 fix I-M3-5-02: the selection profile is the selector sampled on the ramp, and the L band moves it', () => {
  const wide = secondary({
    hueCenter: 0, hueWidth: 30, hueSoft: 8, satMin: 0.4, satMax: 1, satSoft: 0, lMin: 0, lMax: 1, lSoft: 0,
  });
  const narrow = secondary({ ...wide, lMin: 0.6, lMax: 0.8, lSoft: 0 });
  const profile = selectionProfileOf(wide);
  assert.equal(profile.length, 17, 'the profile has the table resolution');
  for (let i = 0; i < profile.length; i += 1) {
    /* the annotation is not decoration: `assert.equal` is an assertion function, so without it the inference of `t`
       circles back through the narrowed `profile.length` */
    const t: number = i / (profile.length - 1);
    assert.equal(profile[i], secondaryWeightOf(rampColorOf(t, wide), wide), `sample ${i} is the selector itself`);
  }
  assert.notDeepEqual(selectionProfileOf(narrow), profile, 'the lightness band moves the profile');
  /* the ramp itself carries the band: its grey level is the middle of the L band */
  assert.deepEqual(rampColorOf(0, wide), [0.5, 0.5, 0.5], 'a wide band starts at mid grey');
  assert.deepEqual(rampColorOf(0, narrow), [0.7, 0.7, 0.7], 'a narrow band starts higher');
});

/* ── Q-M3 I-1: the projection direction the two SVG writers share ── */

/**
 * The row both `hslPart` and `hslMaskPart` write is `alpha = cos(h)·R + cos(h−120°)·G + cos(h−240°)·B`. That raw
 * direction is **not** normalised: a fully saturated pixel of the target hue reads 1 only at the six primary hues and
 * down to 0.8660 everywhere else, so a ramp sample `t` used to project to `f(h)·t` and the 17-point table was read at
 * the wrong place — the `satMax` ceiling left the preview at 258 of the 360 hues and the mask image contradicted its
 * own table. `hueProjectionOf` divides the direction by that gain; these assertions pin both halves of the story.
 */
test('Q-M3 I-1: the raw cosine direction is not normalised, and the shared direction is', () => {
  for (const hue of [0, 60, 120, 180, 240, 300]) {
    assert.ok(Math.abs(projectionGainOf(hue) - 1) < 1e-12, `the primary hue ${hue} reads exactly 1`);
  }
  assert.ok(Math.abs(projectionGainOf(270) - 0.8660254) < 1e-6, `270° is the floor, got ${projectionGainOf(270)}`);
  assert.ok(Math.abs(projectionGainOf(200) - 0.8818099) < 1e-6, `200° is the case the QA measured, got ${projectionGainOf(200)}`);
  for (let hue = 0; hue < 360; hue += 1) {
    const gain = projectionGainOf(hue);
    assert.ok(gain <= 1 + 1e-12 && gain >= 0.8660254 - 1e-9, `hue ${hue} reads ${gain}, inside [0.866, 1]`);
  }

  /* the six primary hues keep the direction they always had, so an existing card at those hues renders as it did */
  for (const hue of [0, 60, 120, 180, 240, 300]) {
    const radians = hue * Math.PI / 180;
    assert.deepEqual(
      hueProjectionOf(hue),
      [0, 1, 2].map((i) => round(Math.cos(radians - i * 2 * Math.PI / 3), 6)),
      `hue ${hue} is byte-identical to the raw direction`,
    );
  }

  /* and at every hue the ramp sample `t` lands on table sample `t` — the invariant `rampColorOf` documents */
  for (let hue = 0; hue < 360; hue += 1) {
    const sel = secondary({ hueCenter: hue });
    const direction = hueProjectionOf(hue);
    for (const t of [0, 1 / 16, 0.5, 15 / 16, 1]) {
      const colour = rampColorOf(t, sel);
      const projected = direction[0] * colour[0] + direction[1] * colour[1] + direction[2] * colour[2];
      assert.ok(Math.abs(projected - t) < 1e-5, `hue ${hue} at t=${t} projects to ${projected}`);
    }
  }
});

/**
 * The `satMax` ceiling, checked at the level the preview reads it: the picture takes its weight from the 17-point
 * table, and a pixel reaches the table at its **projection** on the target hue direction. A fully saturated pixel of the
 * target hue is above `satMax + satSoft`, so the arithmetic selector says 0 — and the preview must say 0 too, at every
 * one of the 360 hues.
 *
 * This is not a restatement of the rule: with the raw (un-normalised) direction the saturated pixel projected to
 * `f(h)` and the ceiling fell off the end of the ramp at 258 of the 360 hues, where the preview still moved it. The
 * expectation here comes from the arithmetic selector, and the projection under test is what decides whether the
 * preview can honour it — so a direction that is off by 2 % fails this at those hues.
 */
test('Q-M3 I-1: the satMax ceiling reaches the preview at all 360 hues', () => {
  const tableAt = (table: readonly number[], x: number): number => {
    const scaled = Math.min(1, Math.max(0, x)) * (table.length - 1);
    const low = Math.floor(scaled);
    if (low >= table.length - 1) return table[table.length - 1]!;
    return table[low]! + (table[low + 1]! - table[low]!) * (scaled - low);
  };
  const violations: string[] = [];
  for (let hue = 0; hue < 360; hue += 1) {
    const sel = secondary({ hueCenter: hue, satMin: 0.32, satMax: 0.80, satSoft: 0.10 });
    const saturated = rampColorOf(1, sel);
    const arith = secondaryWeightOf(saturated, sel);
    assert.equal(arith, 0, `hue ${hue}: chroma 1.0 is above the satMax ceiling`);
    const direction = hueProjectionOf(hue);
    const projected = direction[0] * saturated[0] + direction[1] * saturated[1] + direction[2] * saturated[2];
    const preview = tableAt(selectionProfileOf(sel), projected);
    if (preview !== 0) violations.push(`hue ${hue}: the preview reads ${preview.toFixed(3)} for a colour the selector rejects`);
  }
  assert.deepEqual(violations, [], `${violations.length} hues where the ceiling did not reach the preview`);

  /* The same sweep with the **raw** direction, which is what the two SVG writers used before the fix: the ceiling fell
     off the end of the ramp at 258 of the 360 hues and the preview moved a colour the selector rejects. Pinning that
     number here is what makes the assertion above discriminating rather than a restatement of the rule — a direction
     that drifts by 2 % would put the ceiling back off the ramp at those hues. */
  let rawViolations = 0;
  for (let hue = 0; hue < 360; hue += 1) {
    const sel = secondary({ hueCenter: hue, satMin: 0.32, satMax: 0.80, satSoft: 0.10 });
    const saturated = rampColorOf(1, sel);
    const radians = hue * Math.PI / 180;
    const raw = [0, 1, 2].map((i) => Math.cos(radians - i * 2 * Math.PI / 3));
    const projected = raw[0]! * saturated[0] + raw[1]! * saturated[1] + raw[2]! * saturated[2];
    if (tableAt(selectionProfileOf(sel), projected) !== 0) rawViolations += 1;
  }
  assert.equal(rawViolations, 258, 'the raw direction left the satMax ceiling off the ramp at 258 hues');
});
