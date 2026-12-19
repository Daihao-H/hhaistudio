import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { cursorPointAt, screenOverlayHtml } from './screencast-overlay.mjs';

const json = {
  timeline: {
    sourceWidth: 1280, sourceHeight: 720, durationMs: 6000, fps: 30,
    cursorSamples: [[0, 300, 300, 0, 0, 0], [1000, 500, 400, 0, 0, 0]],
    zoomSegments: [{ enabled: true, startMs: 1000, endMs: 3000, focusX: 640, focusY: 360, targetZoom: 1.5 }],
    clickEvents: [[2000, 400, 300, 0]],
    focusEvents: [{ startMs: 3000, endMs: 5000 }],
  },
};

test('覆盖页里的脚本本身能编译（模板串里手写的 JS 最容易在这里出岔）', () => {
  const html = screenOverlayHtml(json);
  assert.ok(html);
  const open = html.indexOf('<script>');
  const close = html.lastIndexOf('</script>');
  assert.ok(open > 0 && close > open);
  const code = html.slice(open + '<script>'.length, close);
  assert.doesNotThrow(() => new vm.Script(code));
});

test('镜头每帧从录屏片段上读：认 data-shot、读 scale/translate 属性、按布局宽高换单位', () => {
  const html = screenOverlayHtml(json);
  assert.ok(html);
  /* 片段自报家门 */
  assert.match(html, /data-shot/);
  assert.match(html, /getElementById\(id\)/);
  /* clip-motion 写的是独立的 scale / translate，不并进 transform */
  assert.match(html, /style\.scale/);
  assert.match(html, /style\.translate/);
  assert.match(html, /style\.transform/);
  /* 预缩放不影响换算：用布局尺寸而不是 getBoundingClientRect */
  assert.match(html, /shot\.clientWidth/);
  assert.doesNotMatch(html, /getBoundingClientRect/);
});

test('没有画框、光标、点击与聚光灯时不生成这一页', () => {
  assert.equal(screenOverlayHtml({ timeline: { sourceWidth: 1280, sourceHeight: 720, durationMs: 1000 } }, { drawFrame: false }), null);
  /* 只开画框就够生成一页 */
  assert.ok(screenOverlayHtml({ timeline: { sourceWidth: 1280, sourceHeight: 720, durationMs: 1000 } }));
});

test('光标点按时间插值', () => {
  const samples = [{ ms: 0, x: 0, y: 0 }, { ms: 1000, x: 100, y: 200 }];
  const at = cursorPointAt(samples, 500);
  assert.deepEqual([at.x, at.y, at.found], [50, 100, true]);
  /* 两头之外取端点，空轨迹算没有 */
  assert.deepEqual(cursorPointAt(samples, 9000).x, 100);
  assert.deepEqual(cursorPointAt([], 10), { x: 0, y: 0, found: false });
});
