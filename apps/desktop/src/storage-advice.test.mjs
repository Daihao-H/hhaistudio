import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendProjectsStorage } from './storage-advice.mjs';

test('首次推荐工程位置：只在全新库未提示过且 C 盘 < 100GB 时推荐非 C 本地 SSD，老用户/弹过的不弹', () => {
  const vols = [
    { root: 'C:\\', freeBytes: 40 * 1024 ** 3, isSsd: true },
    { root: 'D:\\', freeBytes: 900 * 1024 ** 3, isSsd: false },
    { root: 'E:\\', freeBytes: 1200 * 1024 ** 3, isSsd: true },
  ];
  const r = recommendProjectsStorage({ volumes: vols });
  assert.equal(r.shouldPrompt, true);
  assert.equal(r.recommended.path, 'E:\\HHAIStudio-Projects');
  assert.equal(recommendProjectsStorage({ volumes: vols, alreadyPrompted: true }).shouldPrompt, false);
  assert.equal(recommendProjectsStorage({ volumes: vols, existingCount: 3 }).shouldPrompt, false);
  assert.equal(recommendProjectsStorage({ volumes: vols, customFolderSet: true }).shouldPrompt, false);
  const plenty = vols.map((v) => v.root === 'C:\\' ? { ...v, freeBytes: 200 * 1024 ** 3 } : v);
  assert.equal(recommendProjectsStorage({ volumes: plenty }).shouldPrompt, false);
  /* 网络盘 isLocal:false 不推荐 */
  const onlyNet = [{ root: 'C:\\', freeBytes: 20 * 1024 ** 3, isSsd: true }, { root: 'Z:\\', freeBytes: 900 * 1024 ** 3, isLocal: false }];
  assert.equal(recommendProjectsStorage({ volumes: onlyNet }).recommended, null);
});
