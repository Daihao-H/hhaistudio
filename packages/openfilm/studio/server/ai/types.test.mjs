import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_CHANNELS, AI_PLATFORMS, AI_STATES, MEDIA_FOLDER, TERMINAL_STATES, canMove, mossStateToAI } from './types.mjs';

test("a local run's own state is translated to the contract's, and nothing else is", () => {
  assert.equal(mossStateToAI('queued'), 'queued');
  assert.equal(mossStateToAI('loading'), 'preparing');
  assert.equal(mossStateToAI('sampling'), 'running');
  assert.equal(mossStateToAI('decoding'), 'running');
  assert.equal(mossStateToAI('saving'), 'running');
  assert.equal(mossStateToAI('done'), 'done');
  assert.equal(mossStateToAI('failed'), 'failed');
  assert.equal(mossStateToAI('cancelled'), 'canceled', "the page's spelling, everywhere");
  assert.equal(mossStateToAI('timeout'), 'timeout');
  for (const state of ['warming-up', 'canceled', '', undefined, null, 7, {}]) assert.equal(mossStateToAI(state), null, String(state));
});

test('a key of Object.prototype is not a state of a run: it is null, not a function', () => {
  for (const state of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) {
    assert.equal(mossStateToAI(state), null, state);
  }
});

test('the contract is one list of states, one set of ends, and a task only goes forwards', () => {
  assert.deepEqual(AI_STATES, ['queued', 'preparing', 'running', 'done', 'failed', 'canceled', 'timeout']);
  assert.deepEqual([...TERMINAL_STATES].sort(), ['canceled', 'done', 'failed', 'timeout']);
  assert.equal(canMove('queued', 'preparing'), true);
  assert.equal(canMove('preparing', 'running'), true);
  assert.equal(canMove('running', 'done'), true);
  assert.equal(canMove('queued', 'done'), true, 'a live state goes to any end');
  assert.equal(canMove('running', 'preparing'), false, 'never back');
  assert.equal(canMove('done', 'failed'), false, 'never out of an end');
  assert.equal(canMove('canceled', 'running'), false);
});

test('a platform is one of four, a channel adds the studio API, and each kind has its folder', () => {
  assert.deepEqual(AI_PLATFORMS, ['local-comfyui', 'comfyui-mirror', 'runninghub-cn', 'runninghub-global']);
  assert.deepEqual(AI_CHANNELS, [...AI_PLATFORMS, 'studio-api']);
  assert.deepEqual(MEDIA_FOLDER, { image: 'image', video: 'video', sfx: 'audio', music: 'audio', tts: 'audio' });
  /* nothing but a kind of its own is looked up here (settle refuses the rest before anything is copied) */
  for (const make of ['toString', 'constructor', '__proto__']) assert.equal(Object.hasOwn(MEDIA_FOLDER, make), false, make);
});
