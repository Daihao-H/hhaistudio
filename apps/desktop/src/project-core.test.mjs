import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { createProjectCore, normalizeOpenRequest } from './project-core.mjs';

test('normalizeOpenRequest：相对路径按调用方 cwd 转绝对路径，拒绝 NUL 与外部协议式跳转', () => {
  const req = normalizeOpenRequest('sub/music', { cwd: 'C:\\caller\\work' });
  assert.equal(req.folder, resolve('C:\\caller\\work', 'sub/music'));
  assert.equal(req.key, `folder:${req.folder.toLowerCase()}`);
  assert.equal(req.fallback, 15);
  assert.equal(req.now, false);
  assert.throws(() => normalizeOpenRequest('bad\0path'), /无效/);
  assert.throws(() => normalizeOpenRequest({ to: '//evil.com/x' }), /非法/);
  assert.throws(() => normalizeOpenRequest({ to: 'https://evil.com' }), /非法/);
  assert.equal(normalizeOpenRequest({ to: '/projects/abc' }).folder, null);
});

test('createProjectCore：未 ready 时缓冲、相同目标合并只跑一次 /api/open 且不弹外部浏览器、ready 后按序执行', async () => {
  const calls = [];
  const tabs = [];
  let homeCount = 0;
  let focusCount = 0;
  let releaseFirst;
  const core = createProjectCore({
    studioRequest: async (path, method, body) => {
      calls.push({ path, method, body });
      if (body.path.endsWith('first')) {
        await new Promise((r) => { releaseFirst = r; });
        return { project: { id: 'p-first' }, url: 'http://local/open?1', pages: 1 };
      }
      if (body.path.endsWith('empty')) return { project: null, url: 'http://local/open?empty', pages: 0 };
      return { project: { id: 'p-second' }, url: 'http://local/open?2', pages: 1 };
    },
    openInTabs: (to) => tabs.push(to),
    showHome: () => { homeCount++; },
    focusWindow: () => { focusCount++; },
  });

  const p1 = core.open({ folder: 'C:\\work\\first' });
  const p2same = core.open({ folder: 'c:\\work\\FIRST' });
  assert.equal(core.pendingCount(), 1); // resolve 后同路径合并为同一个槽位
  const sameA = core.open('C:\\work\\same');
  const sameB = core.open('C:\\work\\SAME');
  assert.equal(core.pendingCount(), 2);
  core.setReady(true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.length, 1, 'ready 后第一个先执行，未完成的阻塞后续执行');
  assert.equal(calls[0].body.fallback, 0);
  assert.equal(calls[0].body.now, false);
  releaseFirst();
  const results = await Promise.all([p1, p2same, sameA, sameB]);
  assert.equal(calls.length, 2); // 4 个请求合并成 first 与 same 两次 /api/open
  assert.equal(results[0].to, '/projects/p-first');
  assert.equal(results[0].project.id, results[1].project.id);
  assert.equal(results[2].project.id, 'p-second');

  const homeBefore = homeCount;
  const emptyRes = await core.open('C:\\work\\empty');
  assert.equal(emptyRes.to, '/');
  assert.equal(homeCount, homeBefore + 1);
  assert.ok(tabs.includes('/projects/p-first'));
  assert.ok(tabs.includes('/projects/p-second'));
  assert.ok(focusCount >= 3);

  // 显式 to 跳转不调用 /api/open
  const prevCount = calls.length;
  const toRes = await core.open({ to: '/projects/direct-id' });
  assert.equal(toRes.to, '/projects/direct-id');
  assert.equal(calls.length, prevCount);
  assert.equal(tabs.at(-1), '/projects/direct-id');
});

test('createProjectCore：前一个打开失败会拒绝该批订阅但队列不卡死，后续继续执行', async () => {
  const done = [];
  const core = createProjectCore({
    studioRequest: async (_p, _m, body) => {
      if (body.path.endsWith('bad')) throw new Error('folder missing');
      return { project: { id: 'good' }, url: 'http://local/good', pages: 1 };
    },
    openInTabs: (to) => done.push(to),
    showHome: () => done.push('home'),
  });
  core.setReady(true);
  const badA = core.open('C:\\bad');
  const badB = core.open('C:\\bad');
  const good = core.open('C:\\good');
  await assert.rejects(badA, /folder missing/);
  await assert.rejects(badB, /folder missing/);
  const g = await good;
  assert.equal(g.project.id, 'good');
  assert.deepEqual(done, ['/projects/good']);
});
