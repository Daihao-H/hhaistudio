import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanStaleWorkDirs, cleanWorkDir, isWorkDir, makeWorkDir, withWorkDir, workDirOwner, workDirs } from './audio-work.mjs';

/**
 * This file's own temp root. The audio test files each have one, so a folder another file is making is never in the
 * way of the folder this file is looking at.
 */
const FILE_ROOT = mkdtempSync(join(tmpdir(), 'hhai-audio-work-'));
after(() => { rmSync(FILE_ROOT, { recursive: true, force: true }); });

/** A work root of its own, so the test never touches a real one. */
async function withRoot(fn) {
  const root = mkdtempSync(join(FILE_ROOT, 'root-'));
  try { return await fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

test('a work folder is made, and who owns it is written down', async () => {
  await withRoot((root) => {
    const dir = makeWorkDir('sample', { root });
    assert.ok(existsSync(dir));
    assert.equal(readFileSync(join(dir, '.owner'), 'utf8').trim(), String(process.pid));
    assert.equal(workDirOwner(dir).alive, true);
  });
});

test('the task that used a work folder takes it away afterwards', async () => {
  await withRoot(async (root) => {
    let inside = '';
    const result = await withWorkDir('clone', (dir) => { inside = dir; return 'done'; }, { root });
    assert.equal(result, 'done');
    assert.equal(existsSync(inside), false);
  });
});

test('a task that failed still takes its work folder away', async () => {
  await withRoot(async (root) => {
    let inside = '';
    await assert.rejects(withWorkDir('clone', (dir) => { inside = dir; throw new Error('the engine said no'); }, { root }), /the engine said no/);
    assert.equal(existsSync(inside), false);
  });
});

test('a folder of a process that is gone is a leftover, and goes', async () => {
  await withRoot((root) => {
    const dir = makeWorkDir('clone', { root });
    /* the owner is a pid that is not running */
    writeFileSync(join(dir, '.owner'), '999999\n', 'utf8');
    assert.equal(workDirOwner(dir).alive, false);
    const removed = cleanStaleWorkDirs({ root });
    assert.deepEqual(removed, [dir]);
    assert.equal(existsSync(dir), false);
  });
});

test('a folder of a running process is left alone', async () => {
  await withRoot((root) => {
    const dir = makeWorkDir('clone', { root });
    const removed = cleanStaleWorkDirs({ root });
    assert.deepEqual(removed, []);
    assert.equal(existsSync(dir), true);
  });
});

test('a folder nobody owns yet is left alone until it is old', async () => {
  await withRoot((root) => {
    const dir = makeWorkDir('clone', { root });
    rmSync(join(dir, '.owner'), { force: true });
    assert.deepEqual(cleanStaleWorkDirs({ root, maxAgeMs: 60_000 }), []);
    /* the folder is made to look two hours old: "old enough" must not depend on how fast the machine is */
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(dir, old, old);
    assert.deepEqual(cleanStaleWorkDirs({ root, maxAgeMs: 60_000 }), [dir]);
    assert.equal(existsSync(dir), false);
  });
});

test('only a folder inside the work root may be removed', async () => {
  await withRoot((root) => {
    const outside = mkdtempSync(join(tmpdir(), 'hhai-not-work-'));
    try {
      writeFileSync(join(outside, 'keep.txt'), 'not yours to delete');
      assert.equal(isWorkDir(outside, { root }), false);
      assert.equal(cleanWorkDir(outside, { root }), false);
      assert.equal(existsSync(join(outside, 'keep.txt')), true);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
});

test('the work folders that are there now are listed with their owners', async () => {
  await withRoot((root) => {
    const dir = makeWorkDir('generate', { root });
    const dirs = workDirs({ root });
    assert.equal(dirs.length, 1);
    assert.equal(dirs[0].dir, dir);
    assert.equal(dirs[0].owner, process.pid);
    assert.equal(dirs[0].running, true);
  });
});
