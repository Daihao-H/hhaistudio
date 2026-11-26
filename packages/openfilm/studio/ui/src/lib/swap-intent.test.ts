import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swapCompanions, swapGestureIntent, swapPreviewKey } from './swap-intent.ts';

test('a swap needs both modifiers and a clip under the pointer', () => {
  assert.equal(swapGestureIntent(false, true, 1, true), 'none');
  assert.equal(swapGestureIntent(true, false, 1, true), 'none');
  assert.equal(swapGestureIntent(true, true, 1, false), 'none');
});

test('one selected clip over another clip intends a swap', () => {
  assert.equal(swapGestureIntent(true, true, 1, true), 'single');
});

test('multiple selected clips over another clip block the swap instead of moving the group', () => {
  assert.equal(swapGestureIntent(true, true, 2, true), 'blocked-multi');
});

test('linked clips selected with the dragged clip are not independent swap companions', () => {
  assert.deepEqual(swapCompanions(['av', 'aa', 'other'], 'av', ['aa']), ['other']);
  assert.deepEqual(swapCompanions(['av', 'aa'], 'av', ['aa']), []);
});

test('a clip cache key changes when it becomes the swap target', () => {
  const idle = swapPreviewKey(null, 'bv');
  const target = swapPreviewKey({ swapTargetId: 'bv', swapBlocked: null }, 'bv');
  assert.notEqual(target, idle);
  assert.equal(swapPreviewKey({ swapTargetId: 'av', swapBlocked: null }, 'bv'), idle);
});

test('a clip cache key changes for every clip when swap feedback is blocked', () => {
  assert.notEqual(
    swapPreviewKey({ swapTargetId: 'bv', swapBlocked: 'unavailable' }, 'av'),
    swapPreviewKey(null, 'av'),
  );
});
