// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSavedFilters, removeSavedFilter, saveSavedFilter, savedFilterBody, savedFiltersFile } from './library-saved-filters.mjs';

/** 一个临时目录当音效库的数据目录。 */
const scratch = () => mkdtempSync(join(tmpdir(), 'of-saved-filters-'));

/** 前端那个 LibraryFilter 的样子（studio/ui/src/components/library/sfx/lib/libraryFilter.ts）。 */
const aFilter = (patch = {}) => ({
  quick: 'untagged',
  folder: null,
  colors: [],
  shapes: [],
  ratings: [],
  formats: [],
  tags: ['雨', '夜'],
  matchAllTags: false,
  ucs: [],
  favoritesOnly: false,
  ...patch,
});

test('它存哪：与 tags.json / ai-tags.json 同级，两套库各存各的', () => {
  const dir = scratch();
  assert.equal(savedFiltersFile(dir), join(dir, 'saved-filters.json'));
  assert.equal(savedFiltersFile(dir, 'music'), join(dir, 'music-saved-filters.json'));
});

test('存一条、读回来：条件原样在，名字与时间都对', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  const saved = saveSavedFilter(file, { name: '雨夜城市', filter: aFilter() });
  assert.ok(saved.id);
  assert.equal(saved.name, '雨夜城市');
  assert.deepEqual(saved.filter, aFilter());
  assert.ok(Number.isFinite(Date.parse(saved.createdAt)), 'createdAt 是个时间');

  const read = readSavedFilters(file);
  assert.equal(read.length, 1);
  assert.deepEqual(read[0], saved);
});

test('存下来的就是文件里的：重启（重新读文件）条件还在', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  saveSavedFilter(file, { name: '重启还在', filter: aFilter({ tags: ['雨'] }) });
  /* 另一个进程（= 重新起服务）读同一个文件 */
  const again = readSavedFilters(file);
  assert.equal(again.length, 1);
  assert.equal(again[0].name, '重启还在');
  assert.deepEqual(again[0].filter.tags, ['雨']);
});

test('删一条：删掉了说删掉了；没有这条就说没有', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  const one = saveSavedFilter(file, { name: '要清空的', filter: aFilter() });
  assert.equal(removeSavedFilter(file, one.id), true);
  assert.equal(readSavedFilters(file).length, 0);
  assert.equal(removeSavedFilter(file, one.id), false, '已经没有这条了');
  assert.equal(removeSavedFilter(file, ''), false, '空 id');
});

test('坏 JSON 当没有：文件坏了不炸，只是没有筛选', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  writeFileSync(file, '{ this is not json', 'utf8');
  assert.deepEqual(readSavedFilters(file), []);
});

test('文件不是数组、或没有文件：当没有', () => {
  const dir = scratch();
  assert.deepEqual(readSavedFilters(savedFiltersFile(dir)), []);
  const file = join(dir, 'weird.json');
  writeFileSync(file, JSON.stringify({ items: 'not an array' }), 'utf8');
  assert.deepEqual(readSavedFilters(file), []);
  writeFileSync(file, JSON.stringify([1, 2, 3]), 'utf8');
  assert.deepEqual(readSavedFilters(file), []);
});

test('坏条目一条条跳过：别的不丢', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  writeFileSync(file, JSON.stringify({
    version: 1,
    items: [
      { id: 'sf-good', name: '好的', filter: aFilter(), createdAt: '2026-12-03T00:00:00.000Z' },
      { id: 'no name', filter: aFilter() },
      { name: '没有 id', filter: aFilter() },
      { id: 'sf-bad-filter', name: '坏的筛选', filter: { ratings: '五分' } },
      { id: 'sf-bad-id!', name: 'id 不认识', filter: aFilter() },
    ],
  }), 'utf8');
  const read = readSavedFilters(file);
  assert.equal(read.length, 1);
  assert.equal(read[0].id, 'sf-good');
  assert.equal(read[0].createdAt, '2026-12-03T00:00:00.000Z');
});

test('名字为空 / 太长：当场说清楚要做什么', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  assert.throws(() => saveSavedFilter(file, { name: '   ', filter: aFilter() }), (e) => {
    assert.equal(e.code, 'bad-request');
    assert.match(e.message, /还没有名字/);
    assert.match(e.action, /起个名字/);
    return true;
  });
  assert.throws(() => saveSavedFilter(file, { name: 'x'.repeat(41), filter: aFilter() }), (e) => {
    assert.equal(e.code, 'bad-request');
    assert.match(e.message, /太长了/);
    return true;
  });
  assert.deepEqual(readSavedFilters(file), [], '不合的没有存进去');
});

test('筛选条件形状不对：当场说清楚，不留半条坏数据', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  for (const bad of [null, '雨夜', 42, ['雨']]) {
    assert.throws(() => saveSavedFilter(file, { name: '坏的', filter: bad }), (e) => {
      assert.equal(e.code, 'bad-request');
      assert.match(e.message, /筛选条件/);
      assert.ok(e.action, '得说下一步做什么');
      return true;
    });
  }
  assert.throws(() => saveSavedFilter(file, { name: '坏的', filter: aFilter({ ratings: '五分' }) }), (e) => {
    assert.match(e.message, /评分/);
    return true;
  });
  assert.throws(() => saveSavedFilter(file, { name: '坏的', filter: aFilter({ quick: '随便' }) }), (e) => {
    assert.match(e.message, /视角/);
    return true;
  });
  assert.throws(() => saveSavedFilter(file, { name: '坏的', filter: aFilter({ folder: 7 }) }), (e) => {
    assert.match(e.message, /目录/);
    return true;
  });
  assert.deepEqual(readSavedFilters(file), []);
});

test('不认识的字段照存：前端以后加维度，服务端不用跟着改', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  const filter = aFilter({ 以后加的维度: { loudness: -18 } });
  const saved = saveSavedFilter(file, { name: '新的', filter });
  assert.deepEqual(saved.filter['以后加的维度'], { loudness: -18 });
  assert.deepEqual(readSavedFilters(file)[0].filter['以后加的维度'], { loudness: -18 });
});

test('重复的名字是允许的：每条有自己的 id（与声音转化预设一个口径）', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  const one = saveSavedFilter(file, { name: '雨夜', filter: aFilter() });
  const two = saveSavedFilter(file, { name: '雨夜', filter: aFilter({ tags: ['风'] }) });
  assert.notEqual(one.id, two.id);
  const read = readSavedFilters(file);
  assert.equal(read.length, 2);
  assert.deepEqual(read.map((item) => item.name), ['雨夜', '雨夜']);
});

test('带同一个 id 存回来是改那一条，不是再加一条', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  const one = saveSavedFilter(file, { name: '雨夜', filter: aFilter() });
  const again = saveSavedFilter(file, { id: one.id, name: '雨夜（改）', filter: aFilter({ tags: ['风'] }) });
  assert.equal(again.id, one.id);
  assert.equal(again.name, '雨夜（改）');
  const read = readSavedFilters(file);
  assert.equal(read.length, 1);
  assert.deepEqual(read[0].filter.tags, ['风']);
});

test('写盘是原子的：换名换上去，不留临时的半个文件', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  saveSavedFilter(file, { name: '原子', filter: aFilter() });
  const left = readdirSync(dir).filter((one) => one.includes('.tmp'));
  assert.deepEqual(left, [], '没有留下临时文件');
  const written = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(written.version, 1);
  assert.equal(Array.isArray(written.items), true);
  assert.equal(written.items.length, 1);
});

test('文件里写的东西不认：谁写的都当别人写的', () => {
  const dir = scratch();
  const file = savedFiltersFile(dir);
  writeFileSync(file, JSON.stringify({ version: 99, items: [{ id: 'sf-x', name: '还在', filter: aFilter() }] }), 'utf8');
  const read = readSavedFilters(file);
  assert.equal(read.length, 1, '版本号不认识也照读（每条自己验过）');
});

test('筛选条件本身可以直接验一遍（前端形状）', () => {
  assert.deepEqual(savedFilterBody(aFilter()), aFilter());
  assert.deepEqual(savedFilterBody({}), {}, '空的筛选也是一组筛选（什么都不限）');
  for (const bad of [null, '雨夜', 42, ['雨']]) {
    assert.throws(() => savedFilterBody(bad), (e) => {
      assert.equal(e.code, 'bad-request');
      return true;
    });
  }
});
