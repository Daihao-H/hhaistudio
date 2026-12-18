import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readLatestYml, sha512Matches } from '../src/updates.mjs';
import { latestYml, sha512OfFile, updateFeedArgs, writeFeedFor } from './update-feed.mjs';

test('latest.yml 与更新器的读法对得上（同一份文件，两边都认）', () => {
  const yml = latestYml({ version: '1.1.3', file: 'HHAIStudio-v1.1.3-setup.exe', size: 123, sha512: 'abc=', date: '2026-12-17T00:00:00.000Z' });
  assert.deepEqual(readLatestYml(yml), {
    version: '1.1.3', file: 'HHAIStudio-v1.1.3-setup.exe', url: 'HHAIStudio-v1.1.3-setup.exe', size: 123, sha512: 'abc=',
  });
});

test('写一份真文件：sha512 与内容对得上，version 取桌面应用的 package.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-feed-'));
  try {
    const exe = join(dir, 'HHAIStudio-v9.9.9-setup.exe');
    writeFileSync(exe, 'fake installer bytes');
    const { out, yml } = writeFeedFor(exe);
    assert.equal(out, join(dir, 'latest.yml'));
    assert.equal(readFileSync(out, 'utf8'), yml);
    const latest = readLatestYml(yml);
    const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
    assert.equal(latest.version, version);
    assert.equal(latest.size, 'fake installer bytes'.length);
    assert.ok(sha512Matches(latest.sha512, sha512OfFile(exe)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--exe 少了就报用法，不悄悄写一个空 feed', () => {
  assert.throws(() => updateFeedArgs([]), /--exe/);
  assert.equal(updateFeedArgs(['--exe', 'C:\\tmp\\a.exe']).exe, 'C:\\tmp\\a.exe');
});
