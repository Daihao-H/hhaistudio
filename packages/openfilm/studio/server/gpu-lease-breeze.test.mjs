// @ts-check
/**
 * Breeze 配音纳入显卡互斥租约的单侧边界检验：专测「空闲让卡 / 忙时拒让 / 反向请走别人」三条路径，
 * 不碰真实 Python 与显卡。跑完用 disposeEngineLease 复位单例状态，避免污染同进程其它用例。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bindEngineLease, claimEngine, disposeEngineLease, finishJob, leaseHolder, releaseEngine } from './gpu-lease.mjs';

function bindFake({ breezeBusy = false, mode = 'idle', idleMs = 60_000 } = {}) {
  /** @type {string[]} */
  const calls = [];
  bindEngineLease({
    unloadComfy: async () => { calls.push('unload-comfy'); return { released: true }; },
    unloadAce: async () => { calls.push('unload-ace'); return { released: true }; },
    unloadBreeze: async () => {
      if (breezeBusy) return { released: false, reason: '正在配音' };
      calls.push('unload-breeze');
      return { released: true };
    },
    mode: () => mode,
    idleMs: () => idleMs,
    log: () => {},
  });
  return { calls };
}

test('idle Breeze holding the lease is unloaded before ComfyUI takes the card', async () => {
  disposeEngineLease();
  const { calls } = bindFake();
  try {
    await claimEngine('breeze');
    const got = await claimEngine('comfy');
    assert.equal(leaseHolder(), 'comfy');
    assert.equal(got.switched, true);
    assert.deepEqual(calls, ['unload-breeze'], 'comfy handover must actually unload Breeze, not just flip the label');
    await releaseEngine('comfy');
  } finally { disposeEngineLease(); }
});

test('busy Breeze (a speech run in flight) refuses eviction: comfy claim fails and lease stays with breeze', async () => {
  disposeEngineLease();
  const { calls } = bindFake({ breezeBusy: true });
  try {
    await claimEngine('breeze');
    await assert.rejects(claimEngine('comfy'), (err) => {
      const message = String(/** @type {Error} */ (err).message);
      assert.match(message, /breeze/);
      assert.match(message, /正在配音/);
      return true;
    });
    assert.equal(leaseHolder(), 'breeze', 'a failed eviction must never hand the lease to the newcomer');
    assert.deepEqual(calls, [], 'Breeze itself was not torn down while speaking');
  } finally { disposeEngineLease(); }
});

test('Breeze speech claims the card and evicts a warm ComfyUI first', async () => {
  disposeEngineLease();
  const { calls } = bindFake();
  try {
    await claimEngine('comfy');
    const got = await claimEngine('breeze');
    assert.equal(leaseHolder(), 'breeze');
    assert.equal(got.from, 'comfy');
    assert.deepEqual(calls, ['unload-comfy']);
    await releaseEngine('breeze');
  } finally { disposeEngineLease(); }
});

test("finishJob('breeze') in 'always' mode keeps dynamic warmth instead of killing the process immediately", async () => {
  disposeEngineLease();
  const { calls } = bindFake({ mode: 'always', idleMs: 60_000 });
  try {
    await claimEngine('breeze');
    const done = await finishJob('breeze');
    assert.equal(done.released, false);
    assert.equal(done.mode, 'always');
    assert.equal(leaseHolder(), 'breeze');
    assert.deepEqual(calls, [], 'Breeze reload costs ~80 s, so always must not hard-kill it right after one line');
  } finally { disposeEngineLease(); }
});
