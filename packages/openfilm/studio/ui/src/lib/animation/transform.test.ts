/*
 * M1-3: the transform's numbers, its geometry about the anchor, and the two readings an editor and an exporter take of
 * them. The CSS strings are checked literally, so a change to the composition order or the origin shows up here rather
 * than only on a canvas.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TRANSFORM, anchorOnStage, cornersOnStage, cssTransform, fromStageTransform, interpolateTransforms,
  resolveTransform, scaledSize, stagePointOf, toStageTransform, transformCss, transformExport,
  withAnchor, withScale, withUniformScale, type TransformBox,
} from './transform.ts';

const box: TransformBox = { x: 100, y: 50, w: 200, h: 100 };
const near = (actual: number, expected: number, message?: string): void =>
  assert.ok(Math.abs(actual - expected) < 1e-9, message ?? `${actual} is not ${expected}`);

test('the default transform is the old center anchor, and overrides never touch it', () => {
  assert.equal(DEFAULT_TRANSFORM.anchorX, 0.5);
  assert.equal(DEFAULT_TRANSFORM.anchorY, 0.5);
  const moved = resolveTransform({ x: 10, scaleX: 2 });
  assert.equal(moved.x, 10);
  assert.equal(moved.anchorX, 0.5);
  assert.equal(DEFAULT_TRANSFORM.x, 0);
});

test('the preview CSS puts the turn and scale about the anchor, after the offset', () => {
  const css = transformCss(resolveTransform({
    x: 10, y: -20, rotation: 45, scaleX: 2, scaleY: 0.5, anchorX: 0.25, anchorY: 0.75, opacity: 0.4,
  }));
  assert.deepEqual(css, {
    transform: 'translate(10px, -20px) rotate(45deg) scale(2, 0.5)',
    transformOrigin: '25% 75%',
    opacity: '0.4',
  });
  /* the identity draws nothing and keeps the old center origin */
  assert.deepEqual(transformCss(DEFAULT_TRANSFORM), { transform: 'none', transformOrigin: '50% 50%', opacity: '1' });
  assert.equal(cssTransform(resolveTransform({ scaleX: 1.5 })), 'scale(1.5, 1)');
});

test('the export reads the same model, field for field', () => {
  const t = resolveTransform({ x: 3, y: 4, scaleX: 2, scaleY: 0.5, rotation: 30, anchorX: 0, anchorY: 1, opacity: 0.8 });
  assert.deepEqual(transformExport(t), {
    x: 3, y: 4, scaleX: 2, scaleY: 0.5, uniformScale: true, rotation: 30, anchorX: 0, anchorY: 1, opacity: 0.8,
  });
  assert.deepEqual(toStageTransform(t), { x: 3, y: 4, scaleX: 2, scaleY: 0.5, rotate: 30 });
  assert.deepEqual(fromStageTransform(toStageTransform(t)), resolveTransform({ x: 3, y: 4, scaleX: 2, scaleY: 0.5, rotation: 30 }));
});

test('the anchor is the one point scaling and turning leave where it is', () => {
  for (const anchorX of [0, 0.5, 1]) {
    for (const anchorY of [0, 0.5, 1]) {
      for (const rotation of [0, 37, 90, -120]) {
        for (const [scaleX, scaleY] of [[1, 1], [2, 0.5], [0.25, 3]]) {
          const t = resolveTransform({ x: 7, y: -3, anchorX, anchorY, rotation, scaleX, scaleY });
          const anchor = anchorOnStage(t, box);
          near(anchor.x, box.x! + anchorX * box.w + 7);
          near(anchor.y, box.y! + anchorY * box.h - 3);
          const back = stagePointOf(t, box, { x: anchorX * box.w, y: anchorY * box.h });
          near(back.x, anchor.x);
          near(back.y, anchor.y);
        }
      }
    }
  }
});

test('a center scale doubles the box about its center', () => {
  const t = resolveTransform({ scaleX: 2, scaleY: 2 });
  const corners = cornersOnStage(t, box);
  assert.deepEqual(corners.map((point) => [Math.round(point.x), Math.round(point.y)]), [[0, 0], [400, 0], [400, 200], [0, 200]]);
  assert.deepEqual(scaledSize(t, box), { w: 400, h: 200 });
});

test('a non-uniform scale stretches each axis on its own', () => {
  const t = resolveTransform({ scaleX: 2, scaleY: 0.5 });
  const corners = cornersOnStage(t, box);
  /* the center stays; x reaches 100 ± 200, y reaches the center 100 ± 25 */
  assert.deepEqual(corners.map((point) => [Math.round(point.x), Math.round(point.y)]), [[0, 75], [400, 75], [400, 125], [0, 125]]);
  assert.deepEqual(scaledSize(t, box), { w: 400, h: 50 });
});

test('a top-left anchor keeps that corner fixed through a quarter turn', () => {
  const t = resolveTransform({ anchorX: 0, anchorY: 0, rotation: 90 });
  const [topLeft, topRight] = cornersOnStage(t, box);
  near(topLeft.x, 100);
  near(topLeft.y, 50);
  /* clockwise: the top edge now runs down the left side */
  near(topRight.x, 100);
  near(topRight.y, 250);
});

test('the uniform lock makes one scale edit move both axes', () => {
  const locked = withScale(DEFAULT_TRANSFORM, 'x', 2);
  assert.deepEqual([locked.scaleX, locked.scaleY], [2, 2]);
  const free = withScale(resolveTransform({ uniformScale: false, scaleY: 0.5 }), 'x', 3);
  assert.deepEqual([free.scaleX, free.scaleY], [3, 0.5]);
  /* locking with axes apart adopts x, rather than leaving a skew behind the lock */
  assert.deepEqual([withUniformScale(resolveTransform({ uniformScale: false, scaleX: 2, scaleY: 0.5 }), true).scaleY], [2]);
});

test('anchors stay inside the box, and a non-finite one keeps the old value', () => {
  assert.deepEqual([withAnchor(DEFAULT_TRANSFORM, -1, 2).anchorX, withAnchor(DEFAULT_TRANSFORM, -1, 2).anchorY], [0, 1]);
  assert.equal(withAnchor(DEFAULT_TRANSFORM, Number.NaN, 0.5).anchorX, 0.5);
});

test('transforms interpolate field by field, anchors included', () => {
  const from = resolveTransform({ x: 0, scaleX: 1, rotation: 0, anchorX: 0, opacity: 1 });
  const to = resolveTransform({ x: 100, scaleX: 3, rotation: 90, anchorX: 1, opacity: 0 });
  const mid = interpolateTransforms(from, to, 0.5);
  assert.deepEqual([mid.x, mid.scaleX, mid.rotation, mid.anchorX, mid.opacity], [50, 2, 45, 0.5, 0.5]);
  assert.equal(mid.uniformScale, from.uniformScale);
});
