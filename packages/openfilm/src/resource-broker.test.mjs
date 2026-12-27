import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourceBroker, estimateMbForCost, profileFor } from './resource-broker.mjs';

const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

test('旧归一化 cost（vramGb 1 / 0.5）按 kind 画像折算真实 MB，不误算成 1GB', () => {
  assert.equal(profileFor('video').workClass, 'heavy');
  assert.ok(estimateMbForCost('video', { vramGb: 1 }).vramMb >= 10000);
  assert.equal(estimateMbForCost('separation', { vramGb: 0.5 }).vramMb, 1500);
  assert.equal(estimateMbForCost('mystery', { vramGb: 3 }).vramMb, 3 * 1024);
});

test('heavy 任务串行，light 任务在预算内并发，heavy 不与 light 叠在同一时刻', async () => {
  const b = createResourceBroker({ totalVramMb: 12 * 1024 });
  const r1 = await b.acquire('video', {}, { priority: 'foreground' });
  let secondStarted = false;
  let lightStarted = false;
  const p2 = b.acquire('image', {}, { priority: 'foreground' }).then((r) => { secondStarted = true; return r; });
  const pl = b.acquire('asr', {}, { priority: 'foreground' }).then((r) => { lightStarted = true; return r; });
  await tick(30);
  assert.equal(secondStarted, false);
  assert.equal(lightStarted, false);
  assert.equal(b.snapshot().queued.length, 2);
  r1();
  const r2 = await p2;
  await tick(20);
  assert.equal(lightStarted, false, 'heavy 在跑时 light 不插队');
  r2();
  const rl = await pl;
  assert.equal(lightStarted, true);
  rl();
});

test('light 并发受真实显存预算约束（预算满了等释放，但取消排队位置不泄漏）', async () => {
  /* 预算 8192 - 1024 = 7168MB：分离任务每个 1500MB，最多 4 个并发，第 5 个排队 */
  const b = createResourceBroker({ totalVramMb: 8192, systemReserveMb: 1024 });
  const running = [];
  for (let i = 0; i < 4; i += 1) running.push(await b.acquire('separation'));
  assert.equal(b.snapshot().active.length, 4);
  const abort = new AbortController();
  const cancelled = b.acquire('separation', {}, { signal: abort.signal });
  abort.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(b.snapshot().queued.length, 0, '取消后队列清空');
  running[0]();
  await b.acquire('separation').then((r) => r());
  for (const r of running.slice(1)) r();
});

test('排队优先前台，前台 heavy 排队时挡住后台 light，避免饥饿', async () => {
  const b = createResourceBroker({ totalVramMb: 24 * 1024 });
  const order = [];
  const holdBg = await b.acquire('proxy', {}, { priority: 'background' });
  const orderDone = [];
  const pBg = b.acquire('proxy', {}, { priority: 'background' }).then((r) => { orderDone.push('bg'); return r; });
  const pHeavy = b.acquire('image', {}, { priority: 'foreground' }).then((r) => { orderDone.push('heavy'); return r; });
  await tick(20);
  order.push('phase1');
  assert.deepEqual(orderDone, [], 'heavy 在跑时不放行 bg');
  holdBg();
  const rHeavy = await pHeavy;
  assert.deepEqual(orderDone, ['heavy']);
  /* 后台 light 仍在排队（因为前台 heavy 先排），heavy 释放后 bg 走 */
  rHeavy();
  const rBg = await pBg;
  assert.deepEqual(orderDone, ['heavy', 'bg']);
  rBg();
});

test('heavy 前自动驱逐空闲热模型，正在运行的 active 绝不被驱逐', async () => {
  const evicted = [];
  const b = createResourceBroker({ totalVramMb: 12 * 1024, log: () => {} });
  b.registerEvictor('ace', async () => { evicted.push('ace'); });
  b.registerEvictor('comfy', async () => { evicted.push('comfy'); });
  b.reportWarm('comfy', 7000);
  b.reportWarm('ace', 4500);
  const releaseTts = await b.acquire('tts');
  /* 正在跑的 tts active 不会被驱逐；结束后 heavy 拿到前排，触发清 warm */
  releaseTts();
  const rImg = await b.acquire('image');
  assert.deepEqual(evicted.sort(), ['ace', 'comfy']);
  assert.equal(b.snapshot().warmVramMb, 0);
  rImg();
});

test('音乐任务进场不驱逐自己这台引擎的热模型（准备模型才算数），别的引擎照赶', async () => {
  const evicted = [];
  const b = createResourceBroker({ totalVramMb: 12 * 1024, log: () => {} });
  b.registerEvictor('ace', async () => { evicted.push('ace'); });
  b.registerEvictor('comfy', async () => { evicted.push('comfy'); });
  b.reportWarm('ace', 9000);
  b.reportWarm('comfy', 7000);
  const rMusic = await b.acquire('music');
  assert.deepEqual(evicted, ['comfy'], 'ACE 的热模型要留着，出图那台才该让位');
  assert.equal(b.snapshot().warmVramMb, 9000);
  rMusic();
  /* 换成出图：这时 ACE 才是「别人」，必须赶下卡 */
  const rImg = await b.acquire('image');
  assert.deepEqual(evicted, ['comfy', 'ace']);
  rImg();
});

test('准备模型（wake）本身是 light，进场也不该把刚热好的自己赶掉', async () => {
  const evicted = [];
  const b = createResourceBroker({ totalVramMb: 12 * 1024, log: () => {} });
  b.registerEvictor('ace', async () => { evicted.push('ace'); });
  b.reportWarm('ace', 9000);
  const rWake = await b.acquire('ace', {}, { priority: 'background' });
  assert.deepEqual(evicted, [], 'wake 占的是同一台引擎，赶掉等于自废');
  rWake();
});

test('release 幂等，重复调用不释放别人的名额', async () => {
  const b = createResourceBroker({ totalVramMb: 12 * 1024 });
  const release = await b.acquire('video');
  release();
  release();
  const next = await b.acquire('image');
  assert.equal(b.snapshot().active.length, 1);
  assert.equal(b.snapshot().active[0].kind, 'image');
  next();
});

test('GGUF 音乐/音效声明 keepWarm=audiocpp-local：保留常驻 server 热权重，赶出图引擎；后续出图再正常收走', async () => {
  const evicted = [];
  const b = createResourceBroker({ totalVramMb: 12 * 1024, log: () => {} });
  b.registerEvictor('ace', async () => { evicted.push('ace'); });
  b.registerEvictor('comfy', async () => { evicted.push('comfy'); });
  b.registerEvictor('audiocpp-local', async () => { evicted.push('audiocpp-local'); });
  b.reportWarm('audiocpp-local', 10000);
  b.reportWarm('comfy', 7000);
  const rMusic = await b.acquire('music', {}, { keepWarm: 'audiocpp-local' });
  assert.deepEqual(evicted, ['comfy'], 'GGUF 音乐要保住自己的常驻权重，只赶出图那台');
  assert.equal(b.snapshot().warmVramMb, 10000);
  rMusic();
  const rSfx = await b.acquire('sfx', {}, { keepWarm: 'audiocpp-local' });
  assert.deepEqual(evicted, ['comfy'], '紧接着音效也不自我驱逐');
  rSfx();
  const rImg = await b.acquire('image');
  assert.deepEqual(evicted, ['comfy', 'audiocpp-local'], '出图来时照常把 GGUF 热权重收走');
  rImg();
});
