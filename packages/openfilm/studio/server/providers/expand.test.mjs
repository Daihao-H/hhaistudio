import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandPlan } from './local.mjs';

/* 扩图的账：服务端只负责把「问的那一档」夹回 MOSS 上限（单边 1024、总像素 1 MP），按比例往下收，
   收到 0 就是「已经到顶」。这几条把边界与不该扩的情形钉死。 */
test('without a wired picture, or with an unknown side, there is nothing to expand', () => {
  assert.equal(expandPlan({ expand: 'left', 'expand-base': '512x512' }, ''), null, 'no reference picture');
  assert.equal(expandPlan({ expand: 'diagonal', 'expand-base': '512x512' }, 'a.png'), null, 'unknown side');
  assert.equal(expandPlan({ expand: 'left' }, 'a.png'), null, 'no base size: the canvas must say how big the picture is');
  assert.equal(expandPlan({ expand: 'left', 'expand-base': 'wide' }, 'a.png'), null, 'unparseable base');
  assert.equal(expandPlan({}, 'a.png'), null, 'nothing asked');
});

test('one side grows by the asked share and keeps the picture shape elsewhere', () => {
  const plan = expandPlan({ expand: 'left', 'expand-base': '512x512', 'expand-pct': '50' }, 'a.png');
  assert.deepEqual(plan?.pads, { left: 256, right: 0, top: 0, bottom: 0 });
  assert.equal(plan?.width, 768);
  assert.equal(plan?.height, 512, 'untouched sides keep the base size');
  assert.equal(plan?.pct, 50);
});

test('horizontal/vertical/all grow two or four sides from the same share', () => {
  const wide = expandPlan({ expand: 'horizontal', 'expand-base': '400x300', 'expand-pct': '20' }, 'a.png');
  assert.deepEqual(wide?.pads, { left: 80, right: 80, top: 0, bottom: 0 });
  assert.equal(wide?.width, 560);
  const tall = expandPlan({ expand: 'vertical', 'expand-base': '400x300', 'expand-pct': '20' }, 'a.png');
  assert.deepEqual(tall?.pads, { left: 0, right: 0, top: 60, bottom: 60 });
  const all = expandPlan({ expand: 'all', 'expand-base': '400x300', 'expand-pct': '20' }, 'a.png');
  assert.deepEqual(all?.pads, { left: 80, right: 80, top: 60, bottom: 60 });
  assert.equal(all?.width, 560);
  assert.equal(all?.height, 420);
});

test('the asked share is squeezed down until the result fits 1024 a side and 1 MP', () => {
  /* 1000x1000 想四周各长 100%（=3000x3000，3 MP）：收到 5% 还剩 1100 宽，仍超 1024 —— 只到顶 */
  const tight = expandPlan({ expand: 'all', 'expand-base': '1000x1000', 'expand-pct': '100' }, 'a.png');
  assert.deepEqual(tight?.pads, { left: 0, top: 0, right: 0, bottom: 0 }, 'already at the ceiling: nothing to add');
  assert.equal(tight?.pct, 0);
  /* 900x900 向一边长 100%：1800 宽超 1024，往下收到 10%（990）才进得来 */
  const one = expandPlan({ expand: 'left', 'expand-base': '900x900', 'expand-pct': '100' }, 'a.png');
  assert.equal(one?.width, 990);
  assert.equal(one?.pct, 10, 'it reports the share it actually used');
  /* 每边都在 1024 内，但总面积超 1 MP 也要收：700x700 四周 20% → 980x980 = 960k 可以；30% → 1120 超 */
  const area = expandPlan({ expand: 'all', 'expand-base': '700x700', 'expand-pct': '30' }, 'a.png');
  assert.ok(area && area.width <= 1024 && area.height <= 1024 && area.width * area.height <= 1024 * 1024);
  assert.ok(area.pct < 30, 'the area cap bites before the side cap');
});

test('percentages outside 5..100 are clamped, missing or junk falls back to 50', () => {
  assert.equal(expandPlan({ expand: 'left', 'expand-base': '400x400' }, 'a.png')?.pct, 50, 'no pct asked');
  assert.equal(expandPlan({ expand: 'left', 'expand-base': '400x400', 'expand-pct': 'abc' }, 'a.png')?.pct, 50);
  assert.equal(expandPlan({ expand: 'left', 'expand-base': '400x400', 'expand-pct': '999' }, 'a.png')?.pct, 100, 'above the cap is pulled back to 100');
  assert.equal(expandPlan({ expand: 'left', 'expand-base': '400x400', 'expand-pct': '1' }, 'a.png')?.pct, 5, 'below the floor is pulled up to 5');
  assert.equal(expandPlan({ expand: 'left', 'expand-base': '400x400', 'expand-pct': '999' }, 'a.png')?.width, 800, '800 fits, so nothing is squeezed');
});
