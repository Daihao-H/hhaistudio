/**
 * A1 work-dir guard tests: every failure exits non-zero before packaging and leaves sentinel files untouched;
 * legal fresh directories are created only inside the allocated path; auto mode creates unique children atomically.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareWorkDir, WorkDirError } from './work-dir-guard.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const RELEASE = join(here, 'release.mjs');
const REPO = resolve(here, '..', '..', '..');
const DESKTOP = resolve(here, '..');
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'of-workdir-guard-'));
  const sentinel = join(root, 'sentinel.txt');
  writeFileSync(sentinel, 'sentinel: must stay byte-identical\n');
  const before = sha(sentinel);
  const run = (...args) => spawnSync(process.execPath, [RELEASE, '--platform=win', '--arch=x64', ...args], {
    cwd: DESKTOP, encoding: 'utf8', timeout: 30000,
  });
  const cleanup = () => { try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); } catch { /* temp */ } };
  return { root, sentinel, before, run, cleanup };
}

test('missing/empty/split/duplicate/relative/traversal arguments fail non-zero before any write', () => {
  const s = sandbox();
  try {
    const cases = [
      ['missing value', ['--work-dir']],
      ['empty value', ['--work-dir=']],
      ['split empty + path', ['--work-dir=', join(s.root, 'fresh-a')]],
      ['split without equals', ['--work-dir', join(s.root, 'fresh-b')]],
      ['duplicate arguments', ['--work-dir=' + join(s.root, 'fresh-c'), '--work-dir=' + join(s.root, 'fresh-d')]],
      ['relative path', ['--work-dir=relative\\out']],
      ['path traversal', ['--work-dir=' + s.root + '\\a\\..\\fresh-e']],
      ['root path', ['--work-dir=' + (process.platform === 'win32' ? 'C:\\' : '/')]],
      ['repository root', ['--work-dir=' + REPO]],
      ['historical .release/win-x64', ['--work-dir=' + join(DESKTOP, '.release', 'win-x64')]],
      ['repo path outside builds', ['--work-dir=' + join(DESKTOP, '.release', 'artifacts', 'fresh-x')]],
      ['protected user config', ['--work-dir=' + join(process.env.USERPROFILE ?? tmpdir(), '.hhai-studio', 'fresh-y')]],
    ];
    for (const [name, args] of cases) {
      const res = s.run(...args);
      assert.notEqual(res.status, 0, name + ' must fail; stdout=' + res.stdout + ' stderr=' + res.stderr);
      assert.equal(sha(s.sentinel), s.before, name + ' must not change sentinel');
      assert.doesNotMatch(res.stdout + res.stderr, /built in|electron-builder|vite/i, name + ' must stop before packaging');
    }
    for (const name of ['fresh-a', 'fresh-b', 'fresh-c', 'fresh-d', 'fresh-e', 'fresh-x']) {
      assert.equal(existsSync(join(s.root, name)), false, name + ' must not be created');
    }
    assert.equal(existsSync(join(DESKTOP, '.release', 'artifacts', 'fresh-x')), false);
  } finally { s.cleanup(); }
});

test('an existing directory and its sentinel are refused unchanged', () => {
  const s = sandbox();
  try {
    const existing = join(s.root, 'already-there');
    mkdirSync(existing);
    const inner = join(existing, 'keep.bin'); writeFileSync(inner, 'keep');
    const beforeInner = sha(inner);
    const res = s.run('--check-work-dir', '--work-dir=' + existing);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /already exists|exists/);
    assert.equal(sha(s.sentinel), s.before);
    assert.equal(sha(inner), beforeInner);
  } finally { s.cleanup(); }
});

test('a directory junction (redirectable path) is refused and its target stays untouched', () => {
  const s = sandbox();
  try {
    const target = join(s.root, 'target'); mkdirSync(target);
    const keep = join(target, 'keep.txt'); writeFileSync(keep, 'keep');
    const beforeKeep = sha(keep);
    const link = join(s.root, 'linked');
    symlinkSync(target, link, 'junction');
    const res = s.run('--check-work-dir', '--work-dir=' + join(link, 'newchild'));
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /symlink|redirect/i);
    assert.equal(sha(keep), beforeKeep);
    assert.equal(existsSync(join(target, 'newchild')), false);
  } finally { s.cleanup(); }
});

test('legal absolute path with spaces and Chinese creates only the allocated directory', () => {
  const s = sandbox();
  try {
    const parent = join(s.root, '空格 中文 目录');
    mkdirSync(parent);
    const work = join(parent, '构建 输出 一');
    const res = s.run('--check-work-dir', '--work-dir=' + work);
    assert.equal(res.status, 0, res.stderr);
    const printed = JSON.parse(res.stdout.trim().split(/\r?\n/).pop());
    assert.equal(printed.work, resolve(work));
    assert.equal(printed.explicit, true);
    assert.equal(existsSync(work), true);
    assert.equal(sha(s.sentinel), s.before);
    // sibling directory list only contains the expected parent and sentinel
    assert.deepEqual(requireList(s.root), ['sentinel.txt', '空格 中文 目录']);
  } finally { s.cleanup(); }
});

function requireList(dir) {
  return readdirSync(dir).sort();
}

test('concurrent same-name claims: exactly one creator succeeds and one is refused', async () => {
  const s = sandbox();
  try {
    const work = join(s.root, 'race');
    const args = [RELEASE, '--platform=win', '--arch=x64', '--check-work-dir', '--work-dir=' + work];
    const spawnAsync = () => import('node:child_process').then(({ spawn }) => new Promise((done) => {
      const child = spawn(process.execPath, args, { cwd: DESKTOP, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('close', (code) => done({ code, out, err }));
    }));
    const [a, b] = await Promise.all([spawnAsync(), spawnAsync()]);
    const codes = [a.code, b.code].sort((x, y) => x - y);
    assert.equal(codes[0], 0, 'one claimant succeeds: ' + JSON.stringify([a, b]));
    assert.notEqual(codes[1], 0, 'the other claimant is refused: ' + JSON.stringify([a, b]));
    assert.equal(existsSync(work), true);
    assert.equal(sha(s.sentinel), s.before);
  } finally { s.cleanup(); }
});

test('no --work-dir creates a brand-new unique child atomically under the controlled .release/builds parent', () => {
  const root = mkdtempSync(join(tmpdir(), 'of-workdir-auto-'));
  try {
    const fakeDesktop = join(root, 'desktop'); mkdirSync(join(fakeDesktop, '.release'), { recursive: true });
    const sentinel = join(fakeDesktop, '.release', 'keep.txt'); writeFileSync(sentinel, 'keep'); const before = sha(sentinel);
    const ctx = { desktop: fakeDesktop, repoRoot: join(root, 'repo'), home: join(root, 'home') };
    const one = prepareWorkDir([], ctx);
    const two = prepareWorkDir([], ctx);
    assert.equal(one.explicit, false);
    assert.notEqual(one.work, two.work);
    assert.match(one.work, /[\\/]\.release[\\/]builds[\\/]build-/);
    assert.equal(existsSync(join(fakeDesktop, '.release', 'builds')), true);
    assert.equal(existsSync(one.work), true);
    assert.equal(existsSync(two.work), true);
    assert.equal(sha(sentinel), before);
    assert.throws(() => prepareWorkDir(['--work-dir=' + one.work], ctx), WorkDirError);
  } finally { try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); } catch { /* temp */ } }
});
