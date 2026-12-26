import test from 'node:test';
import assert from 'node:assert/strict';
import { planTelaSsdCache, diskWaterline } from './tela-cache-policy.mjs';

test('Tela SSD 热缓存默认上限 24GB；C 盘可用 < 60GB 时禁止落 C 盘', () => {
  const okD = planTelaSsdCache({ requestedDir: 'D:\\tela-cache', cacheDriveFreeGb: 400, systemDriveFreeGb: 30 });
  assert.equal(okD.enabled, true);
  assert.equal(okD.maxGb, 24);
  const noC = planTelaSsdCache({ requestedDir: 'C:\\Users\\x\\cache', systemDriveFreeGb: 55 });
  assert.equal(noC.enabled, false);
  assert.equal(noC.dir, null);
  const okC = planTelaSsdCache({ requestedDir: 'C:\\cache', systemDriveFreeGb: 80, cacheDriveFreeGb: 200 });
  assert.equal(okC.enabled, true);
  const lowCache = planTelaSsdCache({ requestedDir: 'E:\\cache', cacheDriveFreeGb: 15 });
  assert.equal(lowCache.enabled, false);
});

test('磁盘水位护栏：< 20GB 可用时暂停预热/缓存写入并给人话提醒', () => {
  assert.equal(diskWaterline({ freeBytes: 10 * 1024 ** 3, path: 'C:\\' }).pauseWrites, true);
  assert.equal(diskWaterline({ freeBytes: 80 * 1024 ** 3 }).pauseWrites, false);
  assert.equal(diskWaterline({ freeBytes: null }).pauseWrites, false);
});
