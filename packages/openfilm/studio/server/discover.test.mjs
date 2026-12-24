/**
 * discover.mjs is the walker ACE, VoiceLab and Tela now share. What it has to get right, and what these tests pin:
 * a depth budget, a folder budget that reports itself as truncated, the usual big folders left unopened, a hit that
 * is not descended into, a junction back into the same tree counted once, and prefs read the same three ways.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import test from 'node:test';
import { findFolders, rootsForKind, walkFolders } from './discover.mjs';

/** A small tree shaped like a model root: one branch three deep, one node_modules, one engine with a tela.exe. */
function tree() {
  const root = mkdtempSync(join(tmpdir(), 'discover-'));
  mkdirSync(join(root, 'a', 'b', 'c'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'deep'), { recursive: true });
  mkdirSync(join(root, 'engine', 'app', 'bin'), { recursive: true });
  writeFileSync(join(root, 'engine', 'app', 'bin', 'tela.exe'), '');
  return root;
}

test('walkFolders stops at the depth it was given', () => {
  const root = tree();
  try {
    const said = walkFolders({ roots: [{ root, depth: 1 }], maxDepth: 4 });
    assert.ok(said.dirs.includes(root), 'a root is always reported');
    assert.ok(said.dirs.includes(join(root, 'a')), 'one level below is reported');
    assert.ok(!said.dirs.includes(join(root, 'a', 'b')), 'two levels below is not');
    assert.equal(said.truncated, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('walkFolders stops at the folder cap and says so', () => {
  const root = tree();
  try {
    const said = walkFolders({ roots: [root], maxDepth: 5, maxDirs: 2 });
    assert.equal(said.visited, 2);
    assert.equal(said.dirs.length, 2);
    assert.equal(said.truncated, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the usual big folders are never opened', () => {
  const root = tree();
  try {
    const said = walkFolders({ roots: [root], maxDepth: 5 });
    assert.ok(!said.dirs.some((one) => one.toLowerCase().includes('node_modules')), 'node_modules is skipped');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('findFolders keeps a hit and does not walk into it', () => {
  const root = tree();
  try {
    /** @type {string[]} */
    const asked = [];
    const said = findFolders({
      roots: [root],
      maxDepth: 5,
      accept: (dir) => { asked.push(dir); return existsSync(join(dir, 'app', 'bin', 'tela.exe')); },
    });
    assert.deepEqual(said.found, [join(root, 'engine')], 'one hit, reported as the path it was given');
    assert.ok(!asked.some((one) => one.includes(`${sep}app`)), 'the hit\'s own tree is not walked');
    assert.equal(said.truncated, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a junction back into the same tree is walked once', (t) => {
  const root = tree();
  const link = join(root, 'link');
  try {
    try { symlinkSync(join(root, 'a'), link, 'junction'); }
    catch { t.skip('this account cannot create a junction'); return; }
    const said = walkFolders({ roots: [root], maxDepth: 4 });
    const both = said.dirs.filter((one) => one === join(root, 'a') || one === link);
    assert.equal(both.length, 1, 'the real folder and its junction are one folder');
  } finally {
    try { rmSync(link, { force: true }); } catch { /* the link may not have been made */ }
    rmSync(root, { recursive: true, force: true });
  }
});

test('rootsForKind reads the three places prefs keeps a kind\'s folders', () => {
  const roots = rootsForKind({
    modelRoot: 'Z:\\MX',
    modelFoldersByKind: { music: { root: 'F:\\HMXK', folders: ['G:\\lib', ''] } },
  }, 'music', 2);
  assert.deepEqual(roots, [
    { root: 'F:\\HMXK', depth: 2 },
    { root: 'G:\\lib', depth: 2 },
    { root: 'Z:\\MX', depth: 2 },
  ]);
});

test('rootsForKind answers nothing when prefs says nothing', () => {
  assert.deepEqual(rootsForKind(null, 'music'), []);
  assert.deepEqual(rootsForKind({}, 'music'), []);
  assert.deepEqual(rootsForKind({ modelFoldersByKind: { tts: {} } }, 'music'), []);
  assert.deepEqual(rootsForKind({ modelFoldersByKind: { music: { root: 'D:\\x' } } }, 'music', 3), [{ root: 'D:\\x', depth: 3 }]);
});
