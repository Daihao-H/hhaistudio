import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOSS_TO_AI as SERVER_MOSS_TO_AI } from '../../../server/ai/types.mjs';
import { MOSS_TO_AI, aiProgressOf, aiStateOf } from './ai-tasks.ts';

test("a local run's states are translated the same way by the page and by the server", () => {
  assert.deepEqual(MOSS_TO_AI, SERVER_MOSS_TO_AI, 'ui/src/lib/ai-tasks.ts and studio/server/ai/types.mjs must agree');
  assert.equal(MOSS_TO_AI.cancelled, 'canceled', "the page's spelling, everywhere");
  assert.equal(MOSS_TO_AI.loading, 'preparing');
  assert.equal(MOSS_TO_AI.sampling, 'running');
  assert.equal(MOSS_TO_AI.decoding, 'running');
  assert.equal(MOSS_TO_AI.saving, 'running');
  assert.equal(aiStateOf('cancelled'), 'canceled');
  assert.equal(aiStateOf('done'), 'done');
  assert.equal(aiStateOf('nonsense'), null);
  assert.equal(aiStateOf(undefined), null);
  /* a key of Object.prototype is not a state of a run: null, never a function that says it is an AIState */
  for (const state of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) assert.equal(aiStateOf(state), null, state);
});

test('a local run has a percentage only while sampling: loading and decoding are not a made-up 99%', () => {
  assert.equal(aiProgressOf({ state: 'sampling', percent: 42, pct: 42 }), 42);
  assert.equal(aiProgressOf({ state: 'sampling', percent: null, pct: 17 }), 17, 'the older field still counts');
  assert.equal(aiProgressOf({ state: 'sampling', percent: null, pct: null }), null);
  assert.equal(aiProgressOf({ state: 'loading', percent: null, pct: null }), null);
  assert.equal(aiProgressOf({ state: 'decoding', percent: 100, pct: 100 }), null, 'decoding says nothing of how far it is');
  assert.equal(aiProgressOf({ state: 'done', percent: 100, pct: 100 }), null);
});
