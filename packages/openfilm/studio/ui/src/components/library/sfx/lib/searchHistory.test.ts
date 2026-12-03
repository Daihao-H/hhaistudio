import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyCompletion,
  clearSearchHistory,
  isSystemTag,
  partialTermOf,
  pushSearchHistory,
  readSearchHistory,
  suggestFromTags,
  tagNameOf,
  writeSearchHistory,
  SEARCH_HISTORY_KEY,
  SEARCH_HISTORY_MAX,
  type StorageLike,
} from './searchHistory.ts';

/** 内存版 localStorage：只实现本模块用到的那三个方法 */
function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key)! : null),
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

test('搜索历史：读写往返，存的是 JSON 数组', () => {
  const storage = memoryStorage();
  writeSearchHistory(['雨', '风'], storage);
  assert.equal(storage.data.get(SEARCH_HISTORY_KEY), JSON.stringify(['雨', '风']));
  assert.deepEqual(readSearchHistory(storage), ['雨', '风']);
});

test('搜索历史：坏数据当空历史（不让搜索框打不开）', () => {
  assert.deepEqual(readSearchHistory(memoryStorage({ [SEARCH_HISTORY_KEY]: 'not json' })), []);
  assert.deepEqual(readSearchHistory(memoryStorage({ [SEARCH_HISTORY_KEY]: '{"a":1}' })), []);
  assert.deepEqual(readSearchHistory(memoryStorage({ [SEARCH_HISTORY_KEY]: '[1,2]' })), []);
  assert.deepEqual(readSearchHistory(memoryStorage({ [SEARCH_HISTORY_KEY]: '["", "  "]' })), []);
  assert.deepEqual(readSearchHistory(null), []);
});

test('搜索历史：新的放最前，同一条不重复（忽略大小写）', () => {
  let history = pushSearchHistory('雨', []);
  history = pushSearchHistory('风', history);
  assert.deepEqual(history, ['风', '雨']);
  history = pushSearchHistory('雨', history);
  assert.deepEqual(history, ['雨', '风'], '搜过的词再搜一次不该出现两条');
  history = pushSearchHistory('雨声', history);
  assert.deepEqual(history, ['雨声', '雨', '风']);
});

test('搜索历史：保留用户最新那次的大小写写法', () => {
  const history = pushSearchHistory('Rain', pushSearchHistory('rain', []));
  assert.deepEqual(history, ['Rain']);
});

test('搜索历史：空串不记', () => {
  assert.deepEqual(pushSearchHistory('', ['雨']), ['雨']);
  assert.deepEqual(pushSearchHistory('   ', ['雨']), ['雨']);
});

test('搜索历史：最多 10 条，超出丢最旧的', () => {
  let history: string[] = [];
  for (let index = 0; index < 14; index += 1) history = pushSearchHistory(`词${index}`, history);
  assert.equal(history.length, SEARCH_HISTORY_MAX);
  assert.equal(history[0], '词13');
  assert.equal(history[9], '词4');
});

test('搜索历史：清空', () => {
  const storage = memoryStorage({ [SEARCH_HISTORY_KEY]: '["雨"]' });
  clearSearchHistory(storage);
  assert.equal(storage.data.has(SEARCH_HISTORY_KEY), false);
  assert.deepEqual(readSearchHistory(storage), []);
});

test('搜索历史：存不下不抛错（搜索本身不受影响）', () => {
  const broken: StorageLike = {
    getItem: () => null,
    setItem: () => { throw new Error('quota'); },
    removeItem: () => { throw new Error('quota'); },
  };
  writeSearchHistory(['雨'], broken);
  clearSearchHistory(broken);
});

test('补全：按前缀给出标签原文，保留大小写', () => {
  const tags = ['雨声', '雨天街道', '风', 'Rain', 'rainbow'];
  assert.deepEqual(suggestFromTags('雨', tags), ['雨声', '雨天街道']);
  /* 与前缀完全相同的（忽略大小写）不给出：那已经是搜过的词 */
  assert.deepEqual(suggestFromTags('rain', tags), ['rainbow']);
  assert.deepEqual(suggestFromTags('rai', tags), ['Rain', 'rainbow']);
});

test('补全：空前缀不补全（否则等于列出全部标签）', () => {
  assert.deepEqual(suggestFromTags('', ['雨声']), []);
  assert.deepEqual(suggestFromTags('   ', ['雨声']), []);
});

test('补全：排除系统标签（ucs:）与完全相同的词', () => {
  const tags = ['ucs:AIRBlow', '雨声', '雨'];
  assert.deepEqual(suggestFromTags('u', tags), []);
  assert.deepEqual(suggestFromTags('雨', tags), ['雨声']);
  assert.equal(isSystemTag('ucs:AIRBlow'), true);
  assert.equal(isSystemTag('雨'), false);
});

test('补全：服务端那种 { tag, count } 形状也认，去重且有上限', () => {
  const tags = [
    { tag: '雨声', count: 3 },
    { tag: '雨声', count: 1 },
    { tag: '雨天', count: 2 },
    { tag: '雨水', count: 1 },
  ];
  assert.deepEqual(suggestFromTags('雨', tags), ['雨声', '雨天', '雨水']);
  assert.deepEqual(suggestFromTags('雨', tags, 2), ['雨声', '雨天']);
  assert.equal(tagNameOf({ tag: ' 雨声 ' }), '雨声');
  assert.equal(tagNameOf('雨声'), '雨声');
});

test('补全：坏形状的词表项跳过，不抛错', () => {
  const tags = [{ tag: 5 } as unknown as { tag: string }, '雨声'];
  assert.deepEqual(suggestFromTags('雨', tags), ['雨声']);
});

test('半截词：只取光标前最后一段（遇空格 / 括号就停）', () => {
  assert.equal(partialTermOf('雨'), '雨');
  assert.equal(partialTermOf('雨 AND 街'), '街');
  assert.equal(partialTermOf('雨 AND (街'), '街');
  assert.equal(partialTermOf('雨 AND '), '');
  assert.equal(partialTermOf(''), '');
});

test('补全替换：只换最后那半截，前面的表达式不动', () => {
  assert.equal(applyCompletion('雨', '雨声'), '雨声');
  assert.equal(applyCompletion('雨 AND 街', '街道'), '雨 AND 街道');
  assert.equal(applyCompletion('雨 AND (街', '街道'), '雨 AND (街道');
  assert.equal(applyCompletion('雨 AND ', '街道'), '雨 AND 街道');
  assert.equal(applyCompletion('雨', '  '), '雨', '空补全词不动输入');
});
