import test from 'node:test';
import assert from 'node:assert/strict';
import { clickRings, spotlightPageHtml, spotlightShade, SPOTLIGHT_DIM } from './spotlight-page.mjs';

const json = {
  timeline: {
    sourceWidth: 1920, sourceHeight: 1080, durationMs: 12000, fps: 30,
    cursorSamples: [[0, 100, 100, 0, 0, 0], [5000, 800, 400, 0, 0, 0]],
    zoomSegments: [],
    clickEvents: [[2000, 300, 200, 0], [9000, 1600, 900, 0]],
    focusEvents: [{ startMs: 3000, endMs: 6000 }],
  },
};

test('a spotlight darkens the picture except at its hole, and only while it is on', () => {
  const spots = [{ fromMs: 3000, toMs: 6000, x: 960, y: 540 }];
  const on = spotlightShade(spots, 4500, 1920, 1080);
  assert.equal(on.alpha, SPOTLIGHT_DIM);
  assert.equal(on.x, 0.5);
  assert.equal(on.y, 0.5);
  assert.equal(on.r, 0.22);
  /* 进出各淡 160 ms：刚开 80 ms 是一半，末尾 80 ms 也是一半 */
  assert.ok(Math.abs(spotlightShade(spots, 3080, 1920, 1080).alpha - SPOTLIGHT_DIM / 2) < 1e-9);
  assert.ok(Math.abs(spotlightShade(spots, 5920, 1920, 1080).alpha - SPOTLIGHT_DIM / 2) < 1e-9);
  assert.equal(spotlightShade(spots, 1000, 1920, 1080).alpha, 0);
  assert.equal(spotlightShade(spots, 6000, 1920, 1080).alpha, 0);
});

test('a click draws one ring that grows and fades, and is gone after its life', () => {
  const clicks = [{ atMs: 2000, x: 960, y: 540 }];
  const early = clickRings(clicks, 2000, 1920, 1080);
  assert.equal(early.length, 1);
  assert.equal(early[0].u, 0);
  const late = clickRings(clicks, 2500, 1920, 1080);
  assert.ok(late[0].u > 0.7 && late[0].u < 0.9);
  assert.deepEqual(clickRings(clicks, 2700, 1920, 1080), []);
  assert.deepEqual(clickRings(clicks, 1999, 1920, 1080), []);
});

test('the page carries the plan, needs no DOM at import time, and runs the same code the tests do', () => {
  const html = spotlightPageHtml(json);
  assert.ok(html);
  assert.match(html, /window\.film = \{/);
  assert.match(html, /frame\(t\)/);
  assert.match(html, /destination-out/);
  /* 聚光灯段只有时间时，位置由最近的光标采样补上（800,400） */
  assert.match(html, /"x":800/);
  /* 算法是以源码写进去的：默认值必须是字面量，页面里没有模块常量 */
  assert.ok(!html.includes('SPOTLIGHT_DIM'));
  assert.match(html, /function spotlightShade\(spots, ms, width, height, dim = 0\.55/);
  /* 什么都没有的一页不生成 */
  assert.equal(spotlightPageHtml({ timeline: { sourceWidth: 100, sourceHeight: 100, durationMs: 1000, zoomSegments: [], clickEvents: [], focusEvents: [] } }), null);
  assert.equal(spotlightPageHtml(null), null);
});
