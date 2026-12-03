import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cacheHitOf, coldOf, doneOf, kindOf, msFormat, overviewOf, runNumbers, type Run } from './gen-metrics.ts';

/* 「生成实测」那几个数：三处最容易出错的地方 —— 命中缓存不算生成、冷启动拆成两段、没给的字段不凑。 */

const run = (patch: Partial<Run>): Run => ({
  taskId: 't1', promptId: 'p1', size: { width: 512, height: 512 }, steps: 20, cold: false,
  state: 'done', timings: {}, endedAt: Date.now(),
  durations: { startupMs: null, waitMs: null, samplingMs: null, decodeMs: null, totalMs: null },
  ...patch,
});

test('a run that hit the cache is not a generation: it has no time of its own to show', () => {
  const hit = run({ cacheHit: true, durations: { startupMs: 0, waitMs: 0, samplingMs: null, decodeMs: 0, totalMs: 30 } });
  assert.equal(cacheHitOf(hit), true);
  const n = runNumbers(hit);
  /* 那 30 毫秒是「没重画」的时间，不是生成耗时 */
  assert.equal(n.sampling, null, '没有采样，就没有采样时长');
  assert.equal(n.secondsPerStep, null, '没有采样，就没有秒/步');
  assert.equal(n.perMpx, null, '没有采样，就没有百万像素/秒');
});

test('a cold start and loading the weights into VRAM are two different things', () => {
  const old = run({ cold: true, durations: { startupMs: 94894, waitMs: 100, samplingMs: 19054, decodeMs: 500, totalMs: 114548 } });
  const n = runNumbers(old);
  assert.equal(n.load, null, '旧版服务端没有这一段');
  assert.equal(n.coldPart, 94894, '先拿进程启动那一段顶上，并标明它不是搬权重');
  assert.equal(n.share, 83, '94894 / 114548 ≈ 83%');
  assert.equal(coldOf(old), true);

  const now = run({ cold: true, processCold: false, modelCold: true, durations: { startupMs: 100, waitMs: 0, samplingMs: 19054, decodeMs: 500, totalMs: 20000, modelLoadMs: 94894 } });
  const m = runNumbers(now);
  assert.equal(m.load, 94894, '服务端给了搬权重那一段，就用它');
  assert.equal(m.coldPart, 94894);
  assert.equal(coldOf(now), true, '搬权重也算冷');
  assert.equal(coldOf(run({ cold: false, processCold: false })), false);
});

test('the speed of a run is told per step and per megapixel', () => {
  const n = runNumbers(run({ durations: { startupMs: 0, waitMs: 0, samplingMs: 19054, decodeMs: 0, totalMs: 20000 } }));
  assert.equal(Number(n.secondsPerStep?.toFixed(4)), 0.9527, '19054 ms / 20 步 = 0.9527 秒/步');
  assert.equal(Number(n.perMpx?.toFixed(4)), 0.0138, '512×512 = 0.262 百万像素，19.054 秒 → 0.0138 百万像素/秒');
  /* 大一点的图才有看头：2048×2048 用 19.054 秒 → 0.22 百万像素/秒 */
  const big = runNumbers(run({ size: { width: 2048, height: 2048 }, durations: { startupMs: 0, waitMs: 0, samplingMs: 19054, decodeMs: 0, totalMs: 20000 } }));
  assert.equal(Number(big.perMpx?.toFixed(2)), 0.22);
});

test('what the server did not send is left empty, not made up', () => {
  const bare = run({});
  const n = runNumbers(bare);
  assert.equal(n.total, null);
  assert.equal(n.coldPart, null);
  assert.equal(n.secondsPerStep, null);
  assert.equal(n.perMpx, null);
  assert.equal(n.share, null);
  assert.equal(msFormat(null), '—');
});

test('a time is said the way a person reads it', () => {
  assert.equal(msFormat(30), '30 ms');
  assert.equal(msFormat(19054), '19.1 s');
  assert.equal(msFormat(94894), '1 min 35 s');
  assert.equal(msFormat(undefined), '—');
});

test('pictures and videos are told apart, and a run that failed is not a generation', () => {
  assert.equal(kindOf(run({})), 'image', '没有 kind 时按出图算');
  assert.equal(kindOf(run({ kind: 'video' })), 'video');
  assert.equal(doneOf(run({ state: 'done' })), true);
  assert.equal(doneOf(run({ state: 'failed' })), false);
});

test('the glance tells the cold start, the warm run and the speed per step', () => {
  const cold = run({ taskId: 'cold', endedAt: 300, cold: true, modelCold: true, processCold: false,
    durations: { startupMs: 100, waitMs: 0, samplingMs: 19054, decodeMs: 500, totalMs: 114548, modelLoadMs: 94894 } });
  /* 「热」只认量到了的那次（modelLoadMs 是数字）；modelLoadMs===null 是「量不到」，见下一个用例 */
  const warm = run({ taskId: 'warm', endedAt: 200, cold: false, modelCold: false,
    durations: { startupMs: 0, waitMs: 0, modelLoadMs: 0, samplingMs: 19054, decodeMs: 0, totalMs: 20000 } });
  const o = overviewOf([warm, cold]);
  assert.equal(o.cold?.total, 114548, '冷启动取自最近一次冷的');
  assert.equal(o.cold?.load, 94894, '搬权重那一段单独给');
  assert.equal(o.warm?.total, 20000, '热跑取自最近一次量到了没搬权重的');
  assert.equal(Number(o.step?.toFixed(4)), 0.9527, '每步秒数来自最近一次有采样的');
});

test('modelCold false with nothing measured is a third state, not a warm run', () => {
  /* 契约 §3.2 坑一：modelCold===false 且 modelLoadMs===null —— 分不清是热跑还是量不到，所以不猜 */
  const unmeasured = run({ taskId: 'unmeasured', modelCold: false, processCold: false,
    durations: { startupMs: 1200, waitMs: 100, modelLoadMs: null, samplingMs: 4000, decodeMs: 500, totalMs: 5800 } });
  assert.equal(coldOf(unmeasured), null, '量不到是第三态，不是热跑');
  const o = overviewOf([unmeasured]);
  assert.equal(o.cold, null);
  assert.equal(o.warm, null, '不许把「量不到」摆成「上次热跑」');
  assert.equal(o.step !== null, true, '采样量到了，秒/步照给');
});

test('the glance never counts a cache hit as a run: 30 ms is not a warm generation', () => {
  const hit = run({ taskId: 'hit', endedAt: 900, cacheHit: true,
    durations: { startupMs: 0, waitMs: 0, samplingMs: null, decodeMs: 0, totalMs: 30 } });
  const warm = run({ taskId: 'warm', endedAt: 200, cold: false, modelCold: false,
    durations: { startupMs: 0, waitMs: 0, modelLoadMs: 0, samplingMs: 19054, decodeMs: 0, totalMs: 20000 } });
  const o = overviewOf([hit, warm]);
  assert.equal(o.warm?.total, 20000, '命中的那一次不算热跑');
  assert.notEqual(o.warm?.total, 30);
  assert.equal(o.step === null, false);
});

test('the glance says nothing when there is nothing to say', () => {
  const o = overviewOf([]);
  assert.equal(o.cold, null);
  assert.equal(o.warm, null);
  assert.equal(o.step, null);
  const failed = overviewOf([run({ state: 'failed', durations: { startupMs: 0, waitMs: 0, samplingMs: 0, decodeMs: 0, totalMs: 10 } })]);
  assert.equal(failed.warm, null, '失败的不算一次生成');
});
