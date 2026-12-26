import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOLD_MS, MIN_SEGMENT_MS, ZOOM_DEFAULT, suggestZoomSegments,
} from './record-zoom.mjs';

/** 造一段光标轨迹：ms 从 0 到 duration，坐标由 pick(ms) 给。 */
const track = (duration, step, pick) => {
  /** @type {unknown[][]} */
  const rows = [];
  for (let ms = 0; ms <= duration; ms += step) {
    const [x, y] = pick(ms);
    rows.push([ms, x, y, -1, 0, 0]);
  }
  return rows;
};

test('没有光标也没有点击：不推镜', () => {
  assert.deepEqual(suggestZoomSegments({ cursor: [], clicks: [], width: 1920, height: 1080, durationMs: 10_000 }), []);
});

test('光标从头到尾停在原地：不推镜（旧 Worker 也是这样，满片长推镜会裁掉一圈画面）', () => {
  const cursor = track(4000, 33, () => [900, 500]);
  assert.deepEqual(suggestZoomSegments({ cursor, clicks: [], width: 1920, height: 1080, durationMs: 4000 }), []);
});

test('停过又动过：往停的地方推一段，焦点是停的地方，倍率是默认档', () => {
  /* 先从左往右扫 1.2 s，再停在 (900,500) 4 s */
  const cursor = [
    ...track(1200, 33, (ms) => [100 + (ms / 1200) * 800, 200]),
    ...track(4000, 33, () => [900, 500]).map(([ms, x, y]) => [ms + 1200, x, y, -1, 0, 0]),
  ];
  const zoom = suggestZoomSegments({ cursor, clicks: [], width: 1920, height: 1080, durationMs: 5200 });
  assert.equal(zoom.length, 1);
  assert.equal(zoom[0].focusX, 900);
  assert.equal(zoom[0].focusY, 500);
  assert.equal(zoom[0].targetZoom, ZOOM_DEFAULT);
  /* 前后留了余量：起点早于第一次采样、终点晚于最后一次 */
  assert.ok(zoom[0].startMs >= 0);
  assert.ok(zoom[0].endMs <= 5200);
  assert.ok(zoom[0].endMs - zoom[0].startMs >= HOLD_MS);
  /* 停留是从 1200 ms 开始的，推镜不能从 0 就开始 */
  assert.ok(zoom[0].startMs >= 900);
});

test('光标一直在动：不停留就不推镜', () => {
  const cursor = track(6000, 33, (ms) => [100 + (ms / 6000) * 1700, 100 + (ms / 6000) * 900]);
  assert.deepEqual(suggestZoomSegments({ cursor, clicks: [], width: 1920, height: 1080, durationMs: 6000 }), []);
});

test('两处停留：两段，按时间先后排，不重叠', () => {
  const cursor = [
    ...track(1600, 33, () => [200, 200]),
    ...track(900, 33, (ms) => [1800 - ms, 900]).map(([ms, x, y]) => [ms + 2000, x, y, -1, 0, 0]),
    ...track(1500, 33, () => [400, 800]).map(([ms, x, y]) => [ms + 4000, x, y, -1, 0, 0]),
  ].sort((a, b) => Number(a[0]) - Number(b[0]));
  const zoom = suggestZoomSegments({ cursor, clicks: [], width: 1920, height: 1080, durationMs: 6000 });
  assert.equal(zoom.length, 2);
  assert.ok(zoom[0].endMs <= zoom[1].startMs);
  assert.ok(zoom[0].focusX < 500);
  assert.ok(zoom[1].focusX > 300);
});

test('点击落在停留之外：自己开一段；落在停留之内：不重复开', () => {
  const still = [
    ...track(600, 33, (ms) => [100 + (ms / 600) * 800, 540]),
    ...track(3000, 33, () => [960, 540]).map(([ms, x, y]) => [ms + 600, x, y, -1, 0, 0]),
  ];
  const inside = suggestZoomSegments({ cursor: still, clicks: [[2100, 960, 540, 0]], width: 1920, height: 1080, durationMs: 3600 });
  assert.equal(inside.length, 1);

  const elsewhere = suggestZoomSegments({ cursor: still, clicks: [[4500, 200, 200, 0]], width: 1920, height: 1080, durationMs: 6000 });
  assert.equal(elsewhere.length, 2);
  assert.equal(elsewhere[1].focusX, 200);
  assert.ok(elsewhere[1].startMs <= 4500 && elsewhere[1].endMs >= 4500);
});

test('光标没动过、只有点击：点击仍然推一段（点的地方就是焦点）', () => {
  const still = track(3000, 33, () => [640, 360]);
  const zoom = suggestZoomSegments({ cursor: still, clicks: [[1500, 640, 360, 0]], width: 1280, height: 720, durationMs: 3000 });
  assert.equal(zoom.length, 1);
  assert.equal(zoom[0].focusX, 640);
  assert.equal(zoom[0].focusY, 360);
});

test('太短的停留不算，相邻太近的并成一段', () => {
  const shortStop = track(600, 33, () => [100, 100]);
  assert.deepEqual(suggestZoomSegments({ cursor: shortStop, clicks: [], width: 1920, height: 1080, durationMs: 3000 }), []);

  /* 两段停留中间只断 150 ms：合并成一段 */
  const a = track(1500, 33, () => [300, 300]);
  const gap = 150;
  const b = track(1500, 33, () => [1400, 900]).map(([ms, x, y]) => [ms + 1500 + gap, x, y, -1, 0, 0]);
  const merged = suggestZoomSegments({ cursor: [...a, ...b], clicks: [], width: 1920, height: 1080, durationMs: 4000 });
  assert.equal(merged.length, 1);
  assert.ok(merged[0].endMs - merged[0].startMs >= 2 * HOLD_MS);
});

test('焦点被夹在画面里，段长不短于下限', () => {
  const cursor = [
    ...track(500, 33, (ms) => [ms * 2, 100]),
    ...track(2000, 33, () => [-500, 5000]).map(([ms, x, y]) => [ms + 500, x, y, -1, 0, 0]),
  ];
  const zoom = suggestZoomSegments({ cursor, clicks: [], width: 1000, height: 800, durationMs: 2500 });
  assert.equal(zoom.length, 1);
  assert.equal(zoom[0].focusX, 0);
  assert.equal(zoom[0].focusY, 800);
  assert.ok(zoom[0].endMs - zoom[0].startMs >= MIN_SEGMENT_MS);
});

test('片长为 0 也不炸：段按原样给出，不受 0 上限夹', () => {
  const cursor = [
    ...track(300, 33, (ms) => [10 + ms, 10]),
    ...track(2000, 33, () => [10, 10]).map(([ms, x, y]) => [ms + 300, x, y, -1, 0, 0]),
  ];
  const zoom = suggestZoomSegments({ cursor, clicks: [], width: 100, height: 100, durationMs: 0 });
  assert.equal(zoom.length, 1);
  assert.ok(zoom[0].endMs > zoom[0].startMs);
});
