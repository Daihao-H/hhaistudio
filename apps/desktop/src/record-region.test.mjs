/**
 * record-region 的验收：拖出来的框、`Shift`/`Alt` 的两种约束、DIP→物理像素的换算，以及不合格时说的是哪一句。
 * 用本机双屏的真实数字（左屏 0…2560、右屏 2560…5120，125% 缩放）当用例，不靠猜。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { rectOf, squareOf, centredOf, physicalOf, pickerRegion, deskBounds } from './record-region.mjs';

test('rectOf: 往右上拖也是正的宽高', () => {
  assert.deepEqual(rectOf({ x: 100, y: 200 }, { x: 300, y: 150 }), { x: 100, y: 150, w: 200, h: 50 });
  assert.deepEqual(rectOf({ x: 300, y: 150 }, { x: 100, y: 200 }), { x: 100, y: 150, w: 200, h: 50 });
});

test('squareOf: Shift 取长边，方向跟着拖动走', () => {
  assert.deepEqual(squareOf({ x: 0, y: 0 }, { x: 100, y: 40 }), { x: 0, y: 0, w: 100, h: 100 });
  assert.deepEqual(squareOf({ x: 100, y: 100 }, { x: 0, y: 60 }), { x: 0, y: 0, w: 100, h: 100 });
});

test('centredOf: Alt 以按下点为中心铺开', () => {
  assert.deepEqual(centredOf({ x: 100, y: 100 }, { x: 150, y: 80 }), { x: 50, y: 80, w: 100, h: 40 });
});

test('physicalOf: 100% 时原样、125% 时按两点各算', () => {
  assert.deepEqual(physicalOf({ x: 10, y: 20, w: 300, h: 200 }), { x: 10, y: 20, w: 300, h: 200 });
  /* 左屏 125%：DIP 乘 1.25；右下角另算一次，宽高才是缩放后的 */
  const atLeft = (point) => ({ x: Math.round(point.x * 1.25), y: Math.round(point.y * 1.25) });
  assert.deepEqual(physicalOf({ x: 0, y: 0, w: 800, h: 600 }, atLeft), { x: 0, y: 0, w: 1000, h: 750 });
});

test('pickerRegion: 太小的框说 small，越出虚拟屏说 outside', () => {
  const bounds = { x: 0, y: 0, w: 5120, h: 1440 };
  assert.deepEqual(pickerRegion({ x: 10, y: 10, w: 4, h: 4 }, { bounds }), { ok: false, reason: 'small' });
  assert.deepEqual(pickerRegion({ x: 5100, y: 10, w: 200, h: 200 }, { bounds }), { ok: false, reason: 'outside' });
  assert.deepEqual(pickerRegion({ x: 10, y: 10, w: 200, h: 200 }, { bounds }), { ok: true, region: { x: 10, y: 10, w: 200, h: 200 } });
});

test('pickerRegion: 跨屏（左屏右半 + 右屏左半）也落在虚拟屏内', () => {
  const bounds = { x: 0, y: 0, w: 5120, h: 1440 };
  assert.deepEqual(
    pickerRegion({ x: 2000, y: 300, w: 1200, h: 700 }, { bounds }),
    { ok: true, region: { x: 2000, y: 300, w: 1200, h: 700 } },
  );
});

test('deskBounds: 两块屏合起来是整个桌面，负坐标也在里面', () => {
  const displays = [
    { bounds: { x: 0, y: 0, width: 2560, height: 1440 } },
    { bounds: { x: 2560, y: 0, width: 2560, height: 1440 } },
  ];
  assert.deepEqual(deskBounds(displays), { x: 0, y: 0, w: 5120, h: 1440 });
  assert.deepEqual(deskBounds([{ bounds: { x: -1920, y: 0, width: 1920, height: 1080 } }, displays[0]]), { x: -1920, y: 0, w: 4480, h: 1440 });
});
