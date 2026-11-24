import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxIsCanvas, fitBoxFor, fitModeOf, fitRectOf, writtenFitBox } from './clip-fit.ts';

const wide = { w: 1920, h: 1080 }, portrait = { w: 1080, h: 1920 }, square = { w: 1080, h: 1080 };
const widePicture = { w: 1920, h: 1080 }, tallPicture = { w: 1080, h: 1920 }, squarePicture = { w: 1080, h: 1080 };

/** Its center, as the checks speak of it. */
const centerOf = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

test('a fit mode reads from CSS; anything else is contain', () => {
  assert.equal(fitModeOf('cover'), 'cover');
  assert.equal(fitModeOf('fill'), 'fill');
  assert.equal(fitModeOf('contain'), 'contain');
  assert.equal(fitModeOf(undefined), 'contain');
  assert.equal(fitModeOf('none'), 'contain');
});

test('each mode\'s box at zoom 1: contain the picture whole, cover and fill the canvas', () => {
  assert.deepEqual(fitRectOf(tallPicture, wide, 'contain'), { w: 607.5, h: 1080 });
  assert.deepEqual(fitRectOf(tallPicture, wide, 'cover'), wide);
  assert.deepEqual(fitRectOf(tallPicture, wide, 'fill'), wide);
  assert.equal(fitRectOf(null, wide, 'contain'), null);
  assert.equal(fitRectOf({ w: 0, h: 0 }, wide, 'contain'), null);
});

test('the three canvases with the three pictures: contain stays whole, cover and fill are the canvas', () => {
  for (const stage of [wide, portrait, square]) {
    for (const own of [widePicture, tallPicture, squarePicture]) {
      for (const mode of /** @type {const} */ (['contain', 'cover', 'fill'])) {
        /* no box: the clip is drawn as the canvas, CSS fitting its picture */
        const box = fitBoxFor(own, stage, null, 'contain', mode);
        assert.ok(box, `${mode} ${own.w}×${own.h} on ${stage.w}×${stage.h}`);
        const ratio = own.w / own.h;
        if (mode === 'contain') {
          assert.ok(box.w <= stage.w + 1 && box.h <= stage.h + 1, 'contained');
          assert.ok(near(box.w / box.h, ratio, 0.01), 'own shape kept');
          /* one side meets the canvas */
          assert.ok(box.w === stage.w || box.h === stage.h, 'meets an edge');
        } else {
          assert.deepEqual([box.w, box.h], [stage.w, stage.h]);
        }
        /* centered where the clip was */
        const c = centerOf(box);
        assert.ok(near(c.x, stage.w / 2) && near(c.y, stage.h / 2), 'centered');
      }
    }
  }
});

test('picking 填充 makes the box the canvas; 适应 brings the fitted picture back', () => {
  /* an imported portrait video: its box is where contain puts it (as assetFitBox writes it) */
  const fitted = fitBoxFor(tallPicture, wide, null, 'contain', 'contain');
  assert.deepEqual(fitted, { x: 656, y: 0, w: 608, h: 1080 });
  const covered = fitBoxFor(tallPicture, wide, fitted, 'contain', 'cover');
  assert.deepEqual(covered, { x: 0, y: 0, w: 1920, h: 1080 });
  assert.equal(writtenFitBox(covered, wide), null, 'the canvas needs no box');
  /* and back: the same picture, whole again */
  const back = fitBoxFor(tallPicture, wide, covered, 'cover', 'contain');
  assert.ok(near(back.w, fitted.w) && near(back.h, fitted.h));
  assert.ok(near(back.x, fitted.x) && near(back.y, fitted.y));
});

test('a manually zoomed picture keeps its zoom and its center across modes', () => {
  /* a portrait picture at half its fitted size (608×1080 → 304×540), moved up-left */
  const half = { x: 700, y: 270, w: 304, h: 540 };
  const covered = fitBoxFor(tallPicture, wide, half, 'contain', 'cover');
  assert.ok(near(covered.w, 960, 2) && near(covered.h, 540, 2), 'half of the canvas');
  const c = centerOf(covered);
  assert.ok(near(c.x, 852) && near(c.y, 540), 'same center');
  /* stretched is the same frame: CSS fills it, still at half */
  const filled = fitBoxFor(tallPicture, wide, half, 'contain', 'fill');
  assert.deepEqual([filled.w, filled.h], [covered.w, covered.h]);
  const f = centerOf(filled);
  assert.ok(near(f.x, 852) && near(f.y, 540));
});

test('a canvas box left fitted (the section\'s reset) does not zoom when 填充 is picked', () => {
  const box = fitBoxFor(tallPicture, wide, { x: 0, y: 0, w: 1920, h: 1080 }, 'contain', 'cover');
  assert.deepEqual(box, { x: 0, y: 0, w: 1920, h: 1080 });
});

test('a cover picked before the box moved (a picture-shaped box) is still fitted', () => {
  /* older films: object-fit cover written while the box stayed the picture's, so it showed fitted */
  const legacy = { x: 656, y: 0, w: 608, h: 1080 };
  const contain = fitBoxFor(tallPicture, wide, legacy, 'cover', 'contain');
  assert.ok(near(contain.w, 608) && near(contain.h, 1080), 'no shrink');
  const fill = fitBoxFor(tallPicture, wide, legacy, 'cover', 'fill');
  assert.deepEqual([fill.w, fill.h], [1920, 1080]);
});

test('a turned clip keeps its angle; an unknown size writes no box', () => {
  /* a wide picture fitted whole on a 9:16 canvas, turned: centered, so 填充 leaves it on the canvas */
  const turned = fitBoxFor(widePicture, portrait, { x: 0, y: 656, w: 1080, h: 608, r: 12 }, 'contain', 'cover');
  assert.deepEqual(turned, { x: 0, y: 0, w: 1080, h: 1920, r: 12 });
  assert.equal(fitBoxFor(null, wide, { x: 0, y: 0 }, 'contain', 'cover'), null);
  assert.equal(fitBoxFor({ w: 0, h: 5 }, wide, { x: 0, y: 0 }, 'contain', 'cover'), null);
});

test('a box of the whole canvas is no box in film.html', () => {
  assert.equal(boxIsCanvas({ x: 0, y: 0, w: 1920, h: 1080 }, wide), true);
  assert.equal(boxIsCanvas({ x: 0, y: 0, w: 1920, h: 1080, r: 5 }, wide), false);
  assert.equal(boxIsCanvas({ x: 1, y: 0, w: 1920, h: 1080 }, wide), false);
  assert.equal(writtenFitBox({ x: 0, y: 0, w: 1920, h: 1080 }, wide), null);
  assert.deepEqual(writtenFitBox({ x: 656, y: 0, w: 608, h: 1080 }, wide), { x: 656, y: 0, w: 608, h: 1080 });
});
