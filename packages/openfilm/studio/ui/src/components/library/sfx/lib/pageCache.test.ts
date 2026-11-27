import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPageCache, pageKey } from './pageCache.ts';

const req = (patch: Partial<Parameters<typeof pageKey>[1]> = {}) => ({
  folder: '', tags: [] as string[], query: '', offset: 0, limit: 80, ...patch,
});

test('pageKey: 标签顺序与重复不影响键，目录 / 词 / 偏移 / 页大小都参与', () => {
  const a = pageKey('sfx', req({ folder: 'drums', tags: ['b', ' a ', 'a'], query: ' rain ', offset: 80 }));
  const b = pageKey('sfx', req({ folder: 'drums', tags: ['a', 'b'], query: 'rain', offset: 80 }));
  assert.equal(a, b, '同一视图 = 同一个键');

  assert.notEqual(a, pageKey('sfx', req({ folder: 'drums', tags: ['a'], query: 'rain', offset: 80 })));
  assert.notEqual(a, pageKey('music', req({ folder: 'drums', tags: ['a', 'b'], query: 'rain', offset: 80 })));
  assert.notEqual(a, pageKey('sfx', req({ folder: 'drums', tags: ['a', 'b'], query: 'rain', offset: 160 })));
  assert.notEqual(a, pageKey('sfx', req({ folder: 'drums', tags: ['a', 'b'], query: 'rain', offset: 80, limit: 200 })));
});

test('createPageCache: 命中返回值并把它提到最新，超出容量淘汰最旧', () => {
  const cache = createPageCache<string>(3);
  cache.set('a', 'A');
  cache.set('b', 'B');
  cache.set('c', 'C');
  assert.equal(cache.get('a'), 'A', '取到');
  assert.equal(cache.size, 3);

  // a 刚被取过，最旧的是 b
  cache.set('d', 'D');
  assert.equal(cache.get('b'), undefined, '最旧的被淘汰');
  assert.equal(cache.get('a'), 'A');
  assert.equal(cache.get('c'), 'C');
  assert.equal(cache.get('d'), 'D');
});

test('createPageCache: 重复 set 是覆盖，size 不涨；clear 清空', () => {
  const cache = createPageCache<number>(2);
  cache.set('x', 1);
  cache.set('x', 2);
  assert.equal(cache.size, 1);
  assert.equal(cache.get('x'), 2);

  cache.set('y', 3);
  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(cache.get('x'), undefined);
});

test('createPageCache: 容量至少为 1，非法容量不炸', () => {
  const cache = createPageCache<number>(0);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.size, 1);
  assert.equal(cache.get('b'), 2);
});
