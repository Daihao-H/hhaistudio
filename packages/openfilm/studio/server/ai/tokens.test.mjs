import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOKEN_TTL_MS, createTokenStore } from './tokens.mjs';

const bound = { projectId: 'p1', tabId: 'tab-a', workflowId: 'krea2', platform: 'local-comfyui', inputsHash: 'hash-in', refsHash: 'hash-refs', batch: { size: 1, seed: 7, seedStep: 1, keys: ['k0'] } };
const asked = { projectId: 'p1', tabId: 'tab-a', inputsHash: 'hash-in', refsHash: 'hash-refs' };

test('a prepared run is confirmed once: the token is spent, and gone', () => {
  const tokens = createTokenStore();
  const token = tokens.issue(bound);
  assert.equal(token.used, false);
  assert.equal(token.expiresAt - Date.now() <= TOKEN_TTL_MS, true);
  assert.equal(tokens.size(), 1);
  assert.deepEqual(tokens.peek(token.token)?.workflowId, 'krea2', 'peeking does not spend it');
  const spent = tokens.consume(token.token, asked);
  assert.equal(spent.ok, true);
  assert.equal(spent.ok && spent.token.used, true);
  assert.equal(spent.ok && spent.token.workflowId, 'krea2', 'what it was bound to comes back with it');
  assert.equal(tokens.size(), 0);
  const again = tokens.consume(token.token, asked);
  assert.deepEqual(again, { ok: false, code: 'token-unknown' }, 'a second confirmation is refused');
});

test('a token is bound to its project, its tab, its inputs and its reference files; a wrong one is refused and spends nothing', () => {
  for (const [field, value] of /** @type {Array<[keyof typeof asked, string]>} */ ([['projectId', 'p2'], ['tabId', 'tab-b'], ['inputsHash', 'other'], ['refsHash', 'other']])) {
    const tokens = createTokenStore();
    const token = tokens.issue(bound);
    const wrong = tokens.consume(token.token, { ...asked, [field]: value });
    assert.deepEqual(wrong, { ok: false, code: 'token-mismatch' }, field);
    assert.equal(tokens.size(), 1, `${field}: it is still there`);
    assert.equal(tokens.consume(token.token, asked).ok, true, `${field}: and the right one still works`);
  }
  const tokens = createTokenStore();
  assert.deepEqual(tokens.consume('never-issued', asked), { ok: false, code: 'token-unknown' });
  assert.deepEqual(tokens.consume(undefined, asked), { ok: false, code: 'token-unknown' });
});

test('a token dies after five minutes', () => {
  let at = 1_000_000;
  const tokens = createTokenStore({ now: () => at });
  const token = tokens.issue(bound);
  at += TOKEN_TTL_MS - 1;
  assert.equal(tokens.consume(token.token, asked).ok, true, 'still good just before it');
  const second = tokens.issue(bound);
  at += TOKEN_TTL_MS;
  assert.deepEqual(tokens.consume(second.token, asked), { ok: false, code: 'token-unknown' }, 'five minutes later it is gone');
  assert.equal(tokens.size(), 0, 'an expired one is not kept either');
});

test('a run not gone on with is let go at once, by its own tab only', () => {
  const tokens = createTokenStore();
  const token = tokens.issue(bound);
  assert.equal(tokens.release(token.token, { projectId: 'p1', tabId: 'tab-b' }), false, 'another tab cannot');
  assert.equal(tokens.size(), 1);
  assert.equal(tokens.release(token.token, { projectId: 'p1', tabId: 'tab-a' }), true);
  assert.equal(tokens.size(), 0);
  assert.equal(tokens.release(token.token, { projectId: 'p1', tabId: 'tab-a' }), false);
});
