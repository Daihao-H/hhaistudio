import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuditionSource, type AuditionPlayer } from './audition-source.ts';

test('audition swaps a single snapshot, ignores repeats, and stops notifying on unsubscribe', () => {
  const source = createAuditionSource();
  const seen: (string | null)[] = [];
  assert.equal(source.get(), null);
  const off = source.subscribe(() => seen.push(source.get()?.item?.id ?? null));
  const first = { item: { id: 'music' }, time: 0 } as AuditionPlayer;
  source.publish(first);
  source.publish(first);
  source.publish({ ...first, time: 1 });
  assert.equal(source.get()?.time, 1);
  source.publish({ item: { id: 'fx' } } as AuditionPlayer);
  source.publish(null);
  off();
  source.publish(first);
  assert.deepEqual(seen, ['music', 'music', 'fx', null]);
});

test('separate project windows never share an audition snapshot', () => {
  const a = createAuditionSource();
  const b = createAuditionSource();
  a.publish({ item: { id: 'music' } } as AuditionPlayer);
  assert.equal(b.get(), null);
});
