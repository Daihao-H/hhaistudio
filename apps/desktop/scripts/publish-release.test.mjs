import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { githubToken, parseArgs, publishRelease, versionOf } from './publish-release.mjs';

test('参数：--exe 必填，版本从安装包名取，tag 默认 v<版本>', () => {
  assert.throws(() => parseArgs([]), /--exe/);
  const args = parseArgs(['--exe', 'C:\\tmp\\HHAI-Studio-v1.1.11-setup.exe', '--draft', '--dry-run']);
  assert.ok(args.exe.endsWith('HHAI-Studio-v1.1.11-setup.exe'));
  assert.equal(args.repo, 'Daihao-H/hhaistudio');
  assert.equal(args.draft, true);
  assert.equal(args.dryRun, true);
  assert.equal(versionOf(args.exe), '1.1.11');
  assert.equal(parseArgs(['--exe', 'x.exe', '--tag', 'v9.9.9']).tag, 'v9.9.9');
});

test('token：环境变量优先，空的话才去问 git 凭据', () => {
  assert.equal(githubToken({ GH_TOKEN: 'a', GITHUB_TOKEN: 'b' }), 'a');
  assert.equal(githubToken({ GITHUB_TOKEN: 'b' }), 'b');
});

test('dry-run 不建 release、不传文件，只报计划；缺 latest.yml 时说明会先写一份', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-pub-'));
  try {
    const exe = join(dir, 'HHAI-Studio-v1.1.11-setup.exe');
    writeFileSync(exe, 'MZ');
    const lines = [];
    const result = await publishRelease(
      { exe, dryRun: true },
      { log: (line) => lines.push(line) },
    );
    assert.equal(result.dryRun, true);
    assert.equal(result.version, '1.1.11');
    assert.equal(result.tag, 'v1.1.11');
    assert.ok(lines.some((l) => l.includes('会先写')));
    assert.ok(lines.some((l) => l.includes('会传：HHAI-Studio-v1.1.11-setup.exe + latest.yml')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('versionOf：文件名无版本时回落 package.json，JSON 损坏抛可读错误而非裸 SyntaxError', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-pub-pkg-'));
  try {
    const good = join(dir, 'good-package.json');
    writeFileSync(good, JSON.stringify({ version: '2.4.6' }));
    assert.equal(versionOf('setup.exe', good), '2.4.6');
    const bad = join(dir, 'bad-package.json');
    writeFileSync(bad, '{ broken json');
    assert.throws(() => versionOf('setup.exe', bad), /package\.json 无法解析/);
    assert.throws(() => versionOf('setup.exe', join(dir, 'missing.json')), /package\.json 无法解析/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
