import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMMUNITY_OFF_REASON, communityCatalog, communityReady, refreshCommunity } from './community-library.mjs';
import { fetchLibrary, libraryIndex } from './library.mjs';

const communityId = 'community/v1/sound/test-v1-' + 'a'.repeat(64) + '/community-sound-test-tone.m4a';

test('社区素材库已关闭：不发任何请求，不露出社区条目，也不从旧缓存导入', async (t) => {
  const calls = [];
  const realFetch = globalThis.fetch;
  const before = [process.env.OPENFILM_LIBRARY_URL, process.env.OPENFILM_COMMUNITY_LIBRARY_URL];
  process.env.OPENFILM_LIBRARY_URL = 'http://127.0.0.1:9/library';
  process.env.OPENFILM_COMMUNITY_LIBRARY_URL = 'http://127.0.0.1:9/community';
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error('社区库不得发请求'); };
  t.after(() => {
    globalThis.fetch = realFetch;
    ['OPENFILM_LIBRARY_URL', 'OPENFILM_COMMUNITY_LIBRARY_URL'].forEach((key, i) => {
      if (before[i] == null) delete process.env[key]; else process.env[key] = before[i];
    });
  });

  await refreshCommunity();
  await refreshCommunity();
  assert.deepEqual(calls, [], '目录刷新不碰网络');
  assert.deepEqual(communityCatalog().items, [], '社区目录为空');
  assert.equal(libraryIndex().items.some((item) => item.id.startsWith('community/')), false, '库索引里没有社区条目');
  assert.equal(communityReady('', communityId), false, '旧缓存里的社区条目也不能算就绪');
  assert.equal(await fetchLibrary(communityId), null, '社区素材不再下载');
  assert.deepEqual(calls, [], '全程无外发请求');
  assert.match(COMMUNITY_OFF_REASON, /社区素材库已关闭/, '关闭原因有中文文案');
});
