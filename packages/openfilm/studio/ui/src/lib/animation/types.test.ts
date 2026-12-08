import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_TRANSFORM,
  HOLD_EASING,
  LINEAR_EASING,
  bezierEasing,
  defaultTransform,
  presetEasing,
  type PropertyKeyframePoint,
  type Transform,
} from './types.ts';
import { clampTransitionMs } from '../timeline/transition.ts';
import { graphicLayer, graphicScene, transform } from '../testing/fixtures.ts';

test('the identity transform is the old center anchor', () => {
  assert.deepEqual(DEFAULT_TRANSFORM, {
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    uniformScale: true,
    rotation: 0,
    anchorX: 0.5,
    anchorY: 0.5,
    opacity: 1,
  });
});

test('a default transform is a fresh object, and overrides never touch the identity', () => {
  const first = defaultTransform();
  const second = defaultTransform({ scaleX: 2 });
  assert.notEqual(first, second);
  assert.equal(first.scaleX, 1);
  assert.equal(second.scaleX, 2);
  assert.equal(DEFAULT_TRANSFORM.scaleX, 1);
  assert.ok(Object.isFrozen(DEFAULT_TRANSFORM));
});

test('easing constructors keep the documented shape', () => {
  assert.deepEqual(LINEAR_EASING, { kind: 'linear' });
  assert.deepEqual(HOLD_EASING, { kind: 'hold' });
  assert.deepEqual(presetEasing('ease-in-out'), { kind: 'preset', preset: 'ease-in-out' });
  assert.deepEqual(bezierEasing({ dx: 0.2, dy: 0 }, { dx: 0.8, dy: 1 }), {
    kind: 'bezier',
    in: { dx: 0.2, dy: 0 },
    out: { dx: 0.8, dy: 1 },
    linked: true,
  });
  const handles = { dx: 0.1, dy: 0.1 };
  const easing = bezierEasing(handles, handles, false);
  handles.dx = 0.9;
  assert.deepEqual(easing.kind === 'bezier' ? easing.in : null, { dx: 0.1, dy: 0.1 });
});

test('a transition never takes more than half of the shorter neighbour', () => {
  assert.equal(clampTransitionMs(500, 4000, 4000), 500);
  assert.equal(clampTransitionMs(500, 400, 4000), 200);
  assert.equal(clampTransitionMs(500, 0, 4000), 0);
  assert.equal(clampTransitionMs(-1, 4000, 4000), 0);
  assert.equal(clampTransitionMs(Number.NaN, 4000, 4000), 0);
});

test('the contract modules carry no DOM or React reference', () => {
  const files = [
    './types.ts',
    '../timeline/transition.ts',
    '../graphics/scene.ts',
    /* M4: the graphics modules are pure too — they are read and written without a DOM */
    '../graphics/upgrade.ts',
    '../graphics/dom.ts',
    '../graphics/align.ts',
    '../graphics/responsive.ts',
    '../graphics/appearance.ts',
    '../graphics/typography.ts',
    '../graphics/templates.ts',
    '../graphics/layers.ts',
  ];
  for (const file of files) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /from '(react|react-dom|react\/)/, file);
    assert.doesNotMatch(source, /\b(HTMLElement|CSSStyleDeclaration|SVGElement)\b/, file);
  }
});

test('the fixtures build fresh, independent layers and a valid scene', () => {
  const first = graphicLayer('title');
  const second = graphicLayer('title');
  assert.notEqual(first, second);
  assert.notEqual(first.transform, second.transform);
  first.transform.x = 10;
  assert.equal(second.transform.x, 0);
  assert.deepEqual(transform({ rotation: 45 }).rotation, 45);
  const scene = graphicScene([first, second]);
  assert.equal(scene.layers.length, 2);
  assert.notEqual(scene.layers[0], first);
  assert.equal(scene.layers[0]!.appearance.strokes.length, 0);
});

test('keyframe points are typed over the fixture transform', () => {
  const base = transform();
  const points: PropertyKeyframePoint<Transform>[] = [
    { t: 0, value: base, easing: LINEAR_EASING },
    { t: 1, value: transform({ x: 100, anchorX: 0.25 }), easing: presetEasing('ease-out') },
    { t: 2, value: defaultTransform({ opacity: 0 }), easing: HOLD_EASING },
  ];
  assert.equal(points.length, 3);
  assert.equal(points[1]!.value.x, 100);
  assert.equal(points[1]!.value.anchorX, 0.25);
  assert.equal(points[2]!.value.opacity, 0);
  assert.deepEqual(points.map((point) => point.easing.kind), ['linear', 'preset', 'hold']);
  assert.equal(base.x, 0);
});
