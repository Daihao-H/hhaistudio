// @ts-check
/**
 * 显卡租约（T1/T2）：一次只租给一个引擎，交接时真卸对方，收尾按偏好决定还卡还是留着。
 * 用假的卸载动作跑，不碰真的 ComfyUI / ACE。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bindEngineLease, claimEngine, disposeEngineLease, engineOfKind, finishJob, leaseHolder, releaseEngine } from './gpu-lease.mjs';
import { retainForWarmup } from './gpu-lease.mjs';

test('speculative warmup may retain only the current owner and never overrides release preference',async()=>{
  disposeEngineLease();
  const h=harness({mode:'idle'});
  let count=0;
  const reserve=()=>{count++;return true;};
  try {
    assert.equal(await retainForWarmup('ace',reserve),false);
    await claimEngine('comfy');
    assert.equal(await retainForWarmup('ace',reserve),false);
    assert.deepEqual(h.calls,[]);
    assert.equal(leaseHolder(),'comfy');
    await claimEngine('ace');
    h.setMode('always');
    assert.equal(await retainForWarmup('ace',reserve),false);
    h.setMode('idle');
    assert.equal(await retainForWarmup('ace',()=>false),false);
    assert.equal(await retainForWarmup('ace',reserve),true);
    assert.equal(count,1);
  } finally {disposeEngineLease();}
});

/** 每个测试自己换一份卸载动作与偏好，跑完复位 */
function harness(/** @type {{ mode?: string, idleMs?: number, failComfy?: boolean }} [opts] */ opts = {}) {
  /** @type {string[]} */
  const calls = [];
  let mode = opts.mode ?? 'always';
  bindEngineLease({
    unloadComfy: async () => { calls.push('comfy'); if (opts.failComfy) throw new Error('nope'); },
    unloadAce: async () => { calls.push('ace'); },
    unloadTela: async () => { calls.push('tela'); },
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
  /* 视频这一段是唯一看模型的：同一支片可能由 Tela 出，也可能由 ComfyUI 出 */
  assert.equal(engineOfKind('video', 'tela'), 'tela');
  assert.equal(engineOfKind('video', 'comfy'), 'comfy');
  assert.equal(engineOfKind('image', 'tela'), 'comfy', '图片永远在 ComfyUI 那边，Tela 出不了 MOSS');
});

test('a Tela render takes the card from ComfyUI, and finishing it leaves nothing to unload', async () => {
  const { calls } = harness({ mode: 'never' });
  disposeEngineLease();
  try {
    await claimEngine('comfy');
    await claimEngine('tela');
    assert.deepEqual(calls, ['comfy'], 'ComfyUI is unloaded before Tela starts');
    assert.equal(leaseHolder(), 'tela');
    /* 'never' 也不该留住 Tela：它是一次一个进程，进程退了显存就没了，没有可留的东西 */
    const done = await finishJob('tela');
    assert.equal(done.released, true);
    assert.equal(leaseHolder(), '', 'the card is free again the moment the render ends');
    assert.deepEqual(calls, ['comfy', 'tela'], 'finishing asks Tela to reap leftovers, not to free VRAM');
  } finally { disposeEngineLease(); }
});

test('a leftover Tela process is reaped when another engine needs the card', async () => {
  const { calls } = harness({ mode: 'idle' });
  disposeEngineLease();
  try {
    await claimEngine('tela');
    /* 没走 finishJob 就切走（取消/崩溃）：claim 仍要把 Tela 收掉再交接 */
    await claimEngine('ace');
    assert.deepEqual(calls, ['tela']);
    assert.equal(leaseHolder(), 'ace');
  } finally { disposeEngineLease(); }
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

test("ACE keeps warm after a job and hands the card over immediately when ComfyUI asks", async () => {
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

test('ACE dynamic warm keep follows configured idleMs instead of a fixed 60s cooldown', async () => {
  const { calls } = harness({ mode: 'always', idleMs: 120 });
  disposeEngineLease();
  await claimEngine('ace');
  const done = await finishJob('ace');
  assert.equal(done.released, false, 'still warm right after job');
  await new Promise((r) => setTimeout(r, 320));
  assert.deepEqual(calls, ['ace'], 'unloaded once configured idleMs elapsed, not held for a fixed minute');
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
