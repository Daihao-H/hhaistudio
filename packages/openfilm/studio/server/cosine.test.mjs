// @ts-check
/**
 * server 的余弦（studio/server/cosine.mjs）与 UI 的余弦
 * （studio/ui/src/components/library/sfx/lib/similarity.ts）必须是同一套算术。
 *
 * 为什么要有这份重复：打包只带 `studio/ui/dist`，server 不能 import `ui/src`（否则安装后模块找不到）。
 * 这份对拍就是两份副本不漂移的保证——改任何一份，这里都会红。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cosineSimilarity as serverCosine } from './cosine.mjs';
import { cosineSimilarity as uiCosine } from '../ui/src/components/library/sfx/lib/similarity.ts';

/** 确定性的伪随机，避免用 Math.random 让失败不可复现。 @param {number} seed */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const next = rng(20261118);
const random = (/** @type {number} */ n) => Array.from({ length: n }, () => next() * 2 - 1);

/** 两组向量：等长随机、全零、长度不等、单元素、负值、空、近零范数、正负抵消。 */
const cases = /** @type {[string, number[], number[]][]} */ ([
  ['等长随机 32 维', random(32), random(32)],
  ['全零 vs 非零', Array(16).fill(0), random(16)],
  ['两边全零', Array(8).fill(0), Array(8).fill(0)],
  ['长度不等', random(16), random(15)],
  ['单元素正', [3], [4]],
  ['单元素反号', [-3], [4]],
  ['负值镜像', [1, -2, 3, -4], [-1, 2, -3, 4]],
  ['空数组', [], [1, 2, 3]],
  ['近零范数 1e-13', [1e-7, 0], [1e-7, 0]],
  ['正负抵消', [1, -1, 2, -2], [1, 1, 2, 2]],
]);

for (const [name, a, b] of cases) {
  test(`server 与 UI 的余弦逐位一致：${name}`, () => {
    const s = serverCosine(a, b);
    const u = uiCosine(a, b);
    assert.ok(Object.is(s, u) || Math.abs(s - u) <= 1e-15, `server=${s} ui=${u}`);
  });
}

test('已知值：同向为 1、反向为 -1、近零范数为 0', () => {
  assert.equal(serverCosine([1, 2, 3], [1, 2, 3]), 1);
  assert.equal(serverCosine([1, 2, 3], [-1, -2, -3]), -1);
  assert.equal(serverCosine([1e-7, 0], [1e-7, 0]), 0);
  assert.equal(serverCosine([1, 2], [1, 2, 3]), 0);
  assert.equal(serverCosine([], []), 0);
});
