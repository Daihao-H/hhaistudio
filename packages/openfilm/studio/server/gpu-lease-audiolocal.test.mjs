// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import { bindEngineLease, claimEngine, disposeEngineLease, finishJob, leaseHolder } from './gpu-lease.mjs';

function harness(opts = {}) {
  const calls = /** @type {string[]} */ ([]);
  const mode = opts.mode ?? 'never';
  bindEngineLease({
    unloadComfy: async () => { calls.push('comfy'); },
    unloadAce: async () => { calls.push('ace'); },
    unloadTela: async () => { calls.push('tela'); },
    unloadAudiocppLocal: async () => {
      calls.push('audiocpp-local');
      return opts.failLocalUnload ? { released: false, reason: 'busy' } : { released: true };
    },
    mode: () => mode,
    idleMs: () => 60_000,
    log: () => {},
  });
  return calls;
}

test('audiocpp-local lease hands over safely between comfy, ace and itself', async () => {
  const calls = harness({ mode: 'never' });
  disposeEngineLease();
  try {
    await claimEngine('comfy');
    assert.deepEqual(calls, []);
    await claimEngine('audiocpp-local');
    assert.equal(leaseHolder(), 'audiocpp-local');
    assert.deepEqual(calls, ['comfy'], 'ComfyUI unloaded before resident audio server loads weights');

    // Same engine claims again: does not evict its own warm model.
    await claimEngine('audiocpp-local');
    assert.deepEqual(calls, ['comfy']);

    // 'never' release preference does NOT block handover to another engine.
    await claimEngine('ace');
    assert.deepEqual(calls, ['comfy', 'audiocpp-local']);
    assert.equal(leaseHolder(), 'ace');
  } finally { disposeEngineLease(); }
});

test('audiocpp-local refuses to give up the card when weight unload fails (no concurrent GPU jobs)', async () => {
  const calls = harness({ mode: 'idle', failLocalUnload: true });
  disposeEngineLease();
  try {
    await claimEngine('audiocpp-local');
    await assert.rejects(claimEngine('comfy'), /audiocpp-local/);
    assert.equal(leaseHolder(), 'audiocpp-local', 'holder must remain unchanged when unload fails');
    assert.deepEqual(calls, ['audiocpp-local']);
  } finally {
    // Rebind a working unloader so dispose/reset never leaks failure state.
    harness({ mode: 'idle', failLocalUnload: false });
    disposeEngineLease();
  }
});

test('audiocpp-local dynamic keep-warm survives releaseAfterJob=always (same as ACE)', async () => {
  const calls = harness({ mode: 'always' });
  disposeEngineLease();
  try {
    await claimEngine('audiocpp-local');
    const res = await finishJob('audiocpp-local');
    assert.equal(res.released, false, 'kept warm on idle timer instead of immediate unload');
    assert.deepEqual(calls, [], 'unloader not called at finish time');
    // Another engine claiming later still evicts it.
    await claimEngine('tela');
    assert.deepEqual(calls, ['audiocpp-local']);
  } finally { disposeEngineLease(); }
});
