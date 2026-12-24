import test from 'node:test';
import assert from 'node:assert/strict';
import { probeIndexTts } from './indextts-health.mjs';

test('IndexTTS needs an explicit boolean readiness flag', async t => {
  for (const [body, up, loaded] of [
    ['<html>', false, false], ['{}', false, false],
    ['{"model_loaded":"false"}', false, false],
    ['{"model_loaded":false}', true, false], ['{"model_loaded":true}', true, true],
  ]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => new Response(body));
    try {
      assert.deepEqual(await probeIndexTts('http://localhost', 500), { up, loaded });
    } finally {
      mock.mock.restore();
    }
  }
});
