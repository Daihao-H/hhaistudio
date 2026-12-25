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

test('junctions are followed to find installs behind them, and a broken junction is skipped', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'discover-junction-'));
  const root = join(base, 'scan');
  const target = join(base, 'outside-tela');
  const link = join(root, 'models-link');
  const broken = join(root, 'gone-link');
  try {
    mkdirSync(join(target, 'app', 'bin'), { recursive: true });
    writeFileSync(join(target, 'app', 'bin', 'tela.exe'), '');
    mkdirSync(root, { recursive: true });
    try {
      symlinkSync(target, link, 'junction');
      symlinkSync(join(base, 'does-not-exist'), broken, 'junction');
    } catch { t.skip('this account cannot create a junction'); return; }
    const hasTela = (/** @type {string} */ dir) => existsSync(join(dir, 'app', 'bin', 'tela.exe'));
    const found = findFolders({ roots: [root], maxDepth: 3, accept: hasTela });
    assert.deepEqual(found.found, [link], 'the junction path itself is reported');
    const walked = walkFolders({ roots: [root], maxDepth: 3 });
    assert.ok(walked.dirs.includes(join(link, 'app')), 'descends through the junction');
    assert.ok(!walked.dirs.some((one) => one.startsWith(broken)), 'dangling link is not descended into');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('junction cycles between folders terminate without tripping the folder cap', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'discover-cycle-'));
  const root = join(base, 'root');
  const other = join(base, 'other');
  try {
    mkdirSync(join(root, 'outer', 'inner'), { recursive: true });
    mkdirSync(join(other, 'leaf'), { recursive: true });
    try {
      symlinkSync(other, join(root, 'outer', 'link-other'), 'junction');
      symlinkSync(root, join(other, 'back-root'), 'junction');
      symlinkSync(join(root, 'outer'), join(other, 'leaf', 'back-outer'), 'junction');
    } catch { t.skip('this account cannot create a junction'); return; }
    const said = walkFolders({ roots: [root], maxDepth: 20, maxDirs: 200 });
    assert.ok(said.dirs.includes(join(root, 'outer', 'link-other', 'leaf')), 'the linked tree itself is visited');
    assert.ok(said.visited < 12, `cycle links did not walk forever (visited ${said.visited})`);
    assert.equal(said.truncated, false, 'a cycle cut by ancestry is not a budget truncation');
    assert.equal(new Set(said.dirs).size, said.dirs.length, 'no duplicate paths reported');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a deep root after a shallow root rescans shared folders with the larger remaining depth', () => {
  const root = mkdtempSync(join(tmpdir(), 'discover-depth-'));
  try {
    const sub = join(root, 'sub');
    const leaf = join(sub, 'child', 'leaf');
    mkdirSync(leaf, { recursive: true });
    const said = walkFolders({ roots: [{ root: sub, depth: 1 }, { root, depth: 4 }], maxDepth: 4 });
    assert.ok(said.dirs.includes(leaf), 'the leaf below what the shallow root could reach is found');
    assert.equal(new Set(said.dirs).size, said.dirs.length, 'paths reported once each');
    const found = findFolders({
      roots: [{ root: sub, depth: 1 }, { root, depth: 4 }],
      maxDepth: 4,
      accept: (dir) => dir === leaf,
    });
    assert.deepEqual(found.found, [leaf], 'findFolders finds the leaf once');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('hitting maxDirs stops visiting immediately and marks truncation; AbortSignal stops the walk', () => {
  const root = mkdtempSync(join(tmpdir(), 'discover-budget-'));
  try {
    for (let i = 0; i < 30; i += 1) mkdirSync(join(root, `d${String(i).padStart(2, '0')}`));
    /** @type {string[]} */
    const asked = [];
    const capped = findFolders({ roots: [root], maxDepth: 3, maxDirs: 3, accept: (dir) => { asked.push(dir); return false; } });
    assert.equal(capped.visited, 3);
    assert.equal(capped.truncated, true);
    assert.equal(asked.length, 3, 'accept is not called for folders after the cap');

    const pre = walkFolders({ roots: [root], signal: AbortSignal.abort() });
    assert.deepEqual(pre, { dirs: [], visited: 0, truncated: true });

    const controller = new AbortController();
    let calls = 0;
    const aborted = findFolders({
      roots: [root], maxDepth: 3, signal: controller.signal,
      accept: () => { calls += 1; if (calls === 2) controller.abort(); return false; },
    });
    assert.equal(calls, 2, 'stopped on the iteration after abort');
    assert.equal(aborted.truncated, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
