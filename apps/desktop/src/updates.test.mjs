import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  compareVersions, COS_RELEASE_FEED, createUpdates, DEFAULT_UPDATE_FEEDS, downloadUrlOf, feedRoot, GITHUB_RELEASE_FEED, parseFeedList, parseVersion,
  progressOf, readLatestYml, readUpdateFeed, readUpdateJson, sha512Matches, UPDATE_CONFIG_FILE,
} from './updates.mjs';

test('版本号：三段比较，读不成的算最旧', () => {
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
  assert.equal(parseVersion('1.2'), null);
  assert.equal(compareVersions('1.1.2', '1.1.1'), 1);
  assert.equal(compareVersions('1.1.1', '1.1.1'), 0);
  assert.equal(compareVersions('1.0.9', '1.1.0'), -1);
  assert.equal(compareVersions('坏版本', '0.0.1'), -1);
});

test('feed 结尾补斜杠；没有源时如实返回 null', () => {
  assert.equal(feedRoot('https://dl.example.com/hhai'), 'https://dl.example.com/hhai/');
  assert.equal(feedRoot('https://dl.example.com/hhai/'), 'https://dl.example.com/hhai/');
  assert.equal(feedRoot(''), null);
});

test('feed 读取：环境变量优先，其次 userData/update.json，都没有就是项目默认源', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-feed-'));
  try {
    /* 没有配置文件时用项目默认源（COS 主源优先，GitHub 与镜像兜底） */
    const byDefault = readUpdateFeed({ userData: dir, env: {} });
    assert.equal(byDefault.from, 'default');
    assert.deepEqual(byDefault.feeds, DEFAULT_UPDATE_FEEDS);
    assert.ok(byDefault.feed.startsWith(COS_RELEASE_FEED));
    assert.ok(byDefault.feeds.includes(GITHUB_RELEASE_FEED));
    assert.deepEqual(readUpdateFeed({ userData: dir, env: {}, defaults: [] }).feeds, []);
    writeFileSync(join(dir, UPDATE_CONFIG_FILE), JSON.stringify({ feed: 'https://dl.example.com/a' }));
    const fromFile = readUpdateFeed({ userData: dir, env: {} });
    assert.equal(fromFile.feed, 'https://dl.example.com/a/');
    assert.equal(fromFile.from, 'file');
    const fromEnv = readUpdateFeed({ userData: dir, env: { HHAI_UPDATE_FEED: 'https://dl.example.com/b' } });
    assert.equal(fromEnv.feed, 'https://dl.example.com/b/');
    assert.equal(fromEnv.from, 'env');
    /* 一个值里写多个源（逗号/数组都认）：顺序即优先级 */
    assert.deepEqual(parseFeedList('https://a.example.com/x, https://b.example.com/y'), ['https://a.example.com/x/', 'https://b.example.com/y/']);
    assert.deepEqual(parseFeedList(['https://a.example.com/x', 'https://a.example.com/x/']), ['https://a.example.com/x/']);
    writeFileSync(join(dir, UPDATE_CONFIG_FILE), 'not json');
    assert.equal(readUpdateFeed({ userData: dir, env: {} }).from, 'default');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('update.json 里明确关掉自动更新：off，不回落默认源', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-feed-'));
  try {
    writeFileSync(join(dir, UPDATE_CONFIG_FILE), JSON.stringify({ feed: null }));
    assert.deepEqual(readUpdateFeed({ userData: dir, env: {} }).feeds, []);
    writeFileSync(join(dir, UPDATE_CONFIG_FILE), JSON.stringify({ autoCheck: false }));
    assert.deepEqual(readUpdateFeed({ userData: dir, env: {} }).feeds, []);
    const updates = createUpdates({ currentVersion: '1.1.1', feeds: [], dir: join(dir, 'dl') });
    assert.equal((await updates.check()).status, 'off');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('多个源按顺序试：前一个不通就走下一个，下载也走答上话的那条路', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-up-'));
  try {
    const bytes = Buffer.from('MZ mirror');
    const sha512 = createHash('sha512').update(bytes).digest('base64');
    const yml = `version: 1.2.0\nfiles:\n  - url: HHAI-Studio-v1.2.0-setup.exe\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: HHAI-Studio-v1.2.0-setup.exe\n`;
    const seen = [];
    const impl = async (url) => {
      seen.push(url);
      if (String(url).startsWith('https://dead.example.com/')) throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      if (String(url).endsWith('latest.yml')) return new Response(yml, { status: 200 });
      return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
    };
    const updates = createUpdates({
      currentVersion: '1.1.1', feeds: ['https://dead.example.com/hhai', 'https://mirror.example.com/hhai'], dir, fetchImpl: impl,
    });
    const state = await updates.check();
    assert.equal(state.status, 'ready');
    assert.equal(state.availableVersion, '1.2.0');
    assert.ok(seen.includes('https://dead.example.com/hhai/latest.yml'));
    assert.ok(seen.includes('https://mirror.example.com/hhai/HHAI-Studio-v1.2.0-setup.exe'), '安装包从答上话的镜像下');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('latest.yml：读 version / files[0] / path / sha512 / size', () => {
  const latest = readLatestYml([
    'version: 1.1.2',
    'files:',
    '  - url: HHAIStudio-v1.1.2-setup.exe',
    '    sha512: abc=',
    '    size: 910146126',
    'path: HHAIStudio-v1.1.2-setup.exe',
    "sha512: 'abc='",
    "releaseDate: '2026-12-17T00:00:00.000Z'",
  ].join('\n'));
  assert.deepEqual(latest, { version: '1.1.2', file: 'HHAIStudio-v1.1.2-setup.exe', url: 'HHAIStudio-v1.1.2-setup.exe', size: 910146126, sha512: 'abc=' });
  assert.equal(readLatestYml('version: 1.1.2'), null, '没有文件就没有可下的');
  assert.equal(readLatestYml('<html>404</html>'), null);
});

test('latest.yml：files[].url 写绝对地址（对象存储）时优先用它，文件名仍取 path', () => {
  const latest = readLatestYml([
    'version: 1.1.17',
    'files:',
    '  - url: https://hhaistudio-dl-1256933608.cos.ap-shanghai.myqcloud.com/HHAI-Studio-v1.1.17-setup.exe',
    '    sha512: abc=',
    '    size: 910560304',
    'path: HHAI-Studio-v1.1.17-setup.exe',
    "sha512: 'abc='",
  ].join('\n'));
  assert.equal(latest.url, 'https://hhaistudio-dl-1256933608.cos.ap-shanghai.myqcloud.com/HHAI-Studio-v1.1.17-setup.exe');
  assert.equal(latest.file, 'HHAI-Studio-v1.1.17-setup.exe', 'URL 不能当本地文件名');
  assert.equal(downloadUrlOf(COS_RELEASE_FEED, latest), latest.url, '绝对地址不再拼 feed');
  /* 只有绝对 url、没有 path：文件名取 URL 最后一段 */
  const noPath = readLatestYml(['version: 1.1.17', 'files:', '  - url: https://cdn.example.com/a/b/x.exe'].join('\n'));
  assert.equal(noPath.file, 'x.exe');
  assert.equal(noPath.url, 'https://cdn.example.com/a/b/x.exe');
});

test('update.json：url 可相对 feed，也可整条绝对地址', () => {
  const feed = 'https://dl.example.com/hhai';
  assert.deepEqual(readUpdateJson({ version: '1.1.2', url: 'HHAIStudio-setup.exe', size: 10 }, feed), {
    version: '1.1.2', file: 'HHAIStudio-setup.exe', url: 'https://dl.example.com/hhai/HHAIStudio-setup.exe', size: 10, sha512: null,
  });
  assert.equal(readUpdateJson({ version: '1.1.2', url: 'https://cdn.example.com/x.exe' }, feed).url, 'https://cdn.example.com/x.exe');
  assert.equal(readUpdateJson({ version: 'oops', url: 'x.exe' }, feed), null);
  assert.equal(downloadUrlOf(feed, { url: 'x.exe' }), 'https://dl.example.com/hhai/x.exe');
});

test('sha512 认 base64 与 hex 两种写法；空期望不校验', () => {
  const bytes = Buffer.from('hhai');
  const base64 = createHash('sha512').update(bytes).digest('base64');
  const hex = createHash('sha512').update(bytes).digest('hex');
  assert.ok(sha512Matches(base64, base64));
  assert.ok(sha512Matches(hex, base64));
  assert.ok(sha512Matches('', base64));
  assert.ok(!sha512Matches('nope', base64));
  assert.equal(progressOf(50, 200), 25);
  assert.equal(progressOf(5, 0), 0);
});

/** 一次检查要走的假网络：latest.yml + 安装包字节。 */
function fakeFetch({ yml, bytes, sha512, failStatus = 0, timeout = false }) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (timeout) { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; }
    if (failStatus) return new Response('no', { status: failStatus });
    if (String(url).endsWith('latest.yml')) return new Response(yml, { status: 200 });
    return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
  };
  impl.calls = calls;
  return impl;
}

test('没有 feed：状态是 off，不假装检查过', async () => {
  const updates = createUpdates({ currentVersion: '1.1.1', feed: null, dir: mkdtempSync(join(tmpdir(), 'hhai-up-')) });
  const state = await updates.check();
  assert.equal(state.status, 'off');
  assert.equal(state.checkedAt, null);
});

test('查到新版：available → 下载 → 校验 → ready，安装包落到盘上', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-up-'));
  try {
    const bytes = Buffer.from('MZ fake installer');
    const sha512 = createHash('sha512').update(bytes).digest('base64');
    const yml = `version: 1.1.2\nfiles:\n  - url: HHAIStudio-v1.1.2-setup.exe\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: HHAIStudio-v1.1.2-setup.exe\n`;
    const seen = [];
    let spawned = null;
    let quit = false;
    const updates = createUpdates({
      currentVersion: '1.1.1', feed: 'https://dl.example.com/hhai', dir,
      fetchImpl: fakeFetch({ yml, bytes, sha512 }),
      spawnInstaller: (file) => { spawned = file; },
      quit: () => { quit = true; },
    });
    updates.onState((state) => seen.push(state.status));
    const state = await updates.check();
    assert.equal(state.status, 'ready');
    assert.equal(state.availableVersion, '1.1.2');
    assert.equal(state.progress, 100);
    assert.ok(seen.includes('downloading'));
    assert.deepEqual(readFileSync(join(dir, 'HHAIStudio-v1.1.2-setup.exe')), bytes);
    const restarted = await updates.restart();
    assert.deepEqual(restarted, { ok: true });
    assert.equal(spawned, join(dir, 'HHAIStudio-v1.1.2-setup.exe'));
    assert.equal(updates.state().status, 'installing');
    await new Promise((resolve) => setTimeout(resolve, 450));
    assert.ok(quit);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('已经是最新：current，不下载', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-up-'));
  try {
    const net = fakeFetch({ yml: 'version: 1.1.1\nfiles:\n  - url: same.exe\n', bytes: Buffer.from('x') });
    const updates = createUpdates({ currentVersion: '1.1.1', feed: 'https://dl.example.com/hhai', dir, fetchImpl: net });
    const state = await updates.check();
    assert.equal(state.status, 'current');
    assert.equal(net.calls.length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('校验不过：error，半个文件不冒充安装包', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-up-'));
  try {
    const bytes = Buffer.from('MZ tail');
    const yml = `version: 1.1.2\nfiles:\n  - url: bad.exe\n    sha512: WRONG\npath: bad.exe\n`;
    const updates = createUpdates({ currentVersion: '1.1.1', feed: 'https://dl.example.com/hhai', dir, fetchImpl: fakeFetch({ yml, bytes }) });
    const state = await updates.check();
    assert.equal(state.status, 'error');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('连不上：error(offline)；服务端 5xx 且没有 update.json：unavailable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-up-'));
  try {
    const offline = createUpdates({ currentVersion: '1.1.1', feed: 'https://dl.example.com/hhai', dir, fetchImpl: fakeFetch({ timeout: true }) });
    assert.deepEqual([(await offline.check()).status, (await offline.check()).error], ['error', 'offline']);
    const bad = createUpdates({ currentVersion: '1.1.1', feed: 'https://dl.example.com/hhai', dir, fetchImpl: fakeFetch({ failStatus: 503 }) });
    assert.deepEqual([(await bad.check()).status, (await bad.check()).error], ['error', 'unavailable']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('只有 update.json 的源也认', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-up-'));
  try {
    const bytes = Buffer.from('MZ json');
    const impl = async (url) => {
      if (String(url).endsWith('latest.yml')) return new Response('nope', { status: 404 });
      if (String(url).endsWith('update.json')) return new Response(JSON.stringify({ version: '1.2.0', url: 'HHAIStudio-v1.2.0-setup.exe', size: bytes.length }), { status: 200 });
      return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
    };
    const updates = createUpdates({ currentVersion: '1.1.1', feed: 'https://dl.example.com/hhai', dir, fetchImpl: impl });
    const state = await updates.check();
    assert.equal(state.status, 'ready');
    assert.equal(state.availableVersion, '1.2.0');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('没有下好包时 restart 不装：install-failed', async () => {
  const updates = createUpdates({ currentVersion: '1.1.1', feed: null, dir: mkdtempSync(join(tmpdir(), 'hhai-up-')) });
  assert.deepEqual(await updates.restart(), { ok: false, error: 'install-failed' });
});
