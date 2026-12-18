// @ts-check
/**
 * 显卡租约（T1/T2）：一次只租给一个引擎，交接时真卸对方，收尾按偏好决定还卡还是留着。
 * 用假的卸载动作跑，不碰真的 ComfyUI / ACE。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bindEngineLease, claimEngine, disposeEngineLease, engineOfKind, finishJob, leaseHolder, releaseEngine } from './gpu-lease.mjs';

/** 每个测试自己换一份卸载动作与偏好，跑完复位 */
function harness(/** @type {{ mode?: string, idleMs?: number, failComfy?: boolean }} [opts] */ opts = {}) {
  /** @type {string[]} */
  const calls = [];
  let mode = opts.mode ?? 'always';
  bindEngineLease({
    unloadComfy: async () => { calls.push('comfy'); if (opts.failComfy) throw new Error('nope'); },
    unloadAce: async () => { calls.push('ace'); },
    mode: () => mode,
    idleMs: () => opts.idleMs ?? 15 * 60 * 1000,
    log: () => {},
  });
  return { calls, setMode: (/** @type {string} */ next) => { mode = next; } };
}

test('kinds map to the engine that would hold the card', () => {
  assert.equal(engineOfKind('image'), 'comfy');
  assert.equal(engineOfKind('video'), 'comfy');
  assert.equal(engineOfKind('sr'), 'comfy');
  assert.equal(engineOfKind('music'), 'ace');
  assert.equal(engineOfKind('sfx'), 'ace');
});

test('a claim takes the card, and the other engine is unloaded before it does', async () => {
  const { calls } = harness();
  disposeEngineLease();
  await claimEngine('comfy');
  assert.equal(leaseHolder(), 'comfy');
  assert.deepEqual(calls, [], 'nothing to unload when the card was free');

  await claimEngine('ace');
  assert.equal(leaseHolder(), 'ace');
  assert.deepEqual(calls, ['comfy'], 'ComfyUI let go of its weights first');
  disposeEngineLease();
});

test('the same engine claims twice without unloading itself', async () => {
  const { calls } = harness();
  disposeEngineLease();
  await claimEngine('ace');
  await claimEngine('ace');
  assert.deepEqual(calls, []);
  assert.equal(leaseHolder(), 'ace');
  disposeEngineLease();
});

test('two engines asking at once end up one after the other, never both', async () => {
  const { calls } = harness();
  disposeEngineLease();
  await Promise.all([claimEngine('comfy'), claimEngine('ace'), claimEngine('comfy')]);
  assert.equal(leaseHolder(), 'comfy', 'the last claim wins');
  assert.deepEqual(calls, ['comfy', 'ace'], 'each handover unloaded the engine that held it');
  disposeEngineLease();
});

test("'always' hands the card back as soon as a picture is done", async () => {
  const { calls } = harness({ mode: 'always' });
  disposeEngineLease();
  await claimEngine('comfy');
  const done = await finishJob('comfy');
  assert.equal(done.released, true);
  assert.deepEqual(calls, ['comfy']);
  assert.equal(leaseHolder(), '', 'the card is free again');
});

test("'always' gives ACE a cooling-off minute instead of a cold start between candidates", async () => {
  const { calls } = harness({ mode: 'always' });
  disposeEngineLease();
  await claimEngine('ace');
  const done = await finishJob('ace');
  assert.equal(done.released, false, 'the service is not stopped mid-way through a pair of candidates');
  assert.deepEqual(calls, []);
  /* 冷却期间出图：claim 会真的把它停掉，显存不会被两边同时占着 */
  await claimEngine('comfy');
  assert.deepEqual(calls, ['ace']);
  assert.equal(leaseHolder(), 'comfy');
  disposeEngineLease();
});

test("'never' keeps the models where they are", async () => {
  const { calls } = harness({ mode: 'never' });
  disposeEngineLease();
  await claimEngine('ace');
  const done = await finishJob('ace');
  assert.equal(done.released, false);
  assert.deepEqual(calls, []);
  assert.equal(leaseHolder(), 'ace');
  disposeEngineLease();
});

test("'idle' keeps them until the idle delay runs out, then unloads", async () => {
  const { calls } = harness({ mode: 'idle', idleMs: 20 });
  disposeEngineLease();
  await claimEngine('comfy');
  await finishJob('comfy');
  assert.deepEqual(calls, [], 'still warm right after the job');
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(calls, ['comfy'], 'released once the delay passed');
  assert.equal(leaseHolder(), '');
  disposeEngineLease();
});

test('a failed unload keeps ownership and allows a subsequent retry', async () => {
  harness({ failComfy: true });
  disposeEngineLease();
  await claimEngine('comfy');
  await assert.rejects(claimEngine('ace'), /comfy/);
  assert.equal(leaseHolder(), 'comfy');
  bindEngineLease({ unloadComfy: async () => ({ released: false, reason: 'busy' }) });
  await assert.rejects(claimEngine('ace'), /busy/);
  assert.equal(leaseHolder(), 'comfy');
  harness();
  await claimEngine('ace');
  assert.equal(leaseHolder(), 'ace');
  disposeEngineLease();
});

test('a warm reclaim cancels the previous idle timeout', async () => {
  const { calls } = harness({ mode: 'idle', idleMs: 20 });
  disposeEngineLease();
  await claimEngine('ace');
  await finishJob('ace');
  await claimEngine('ace');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(calls, []);
  disposeEngineLease();
});

test('releasing an engine that holds nothing is quiet', async () => {
  const { calls } = harness();
  disposeEngineLease();
  const said = await releaseEngine('comfy');
  assert.equal(said.released, true);
  assert.deepEqual(calls, ['comfy']);
  assert.equal(leaseHolder(), '');
});

test('a second engine cannot start while an idle unload is still in progress', async () => {
  disposeEngineLease();
  harness();
  const order = [];
  bindEngineLease({ unloadComfy: async () => {
    order.push('start');
    await new Promise(resolve => setTimeout(resolve, 20));
    order.push('end');
  } });
  await claimEngine('comfy');
  await Promise.all([releaseEngine('comfy'), claimEngine('ace').then(() => order.push('ace'))]);
  assert.deepEqual(order, ['start', 'end', 'ace']);
  disposeEngineLease();
});
