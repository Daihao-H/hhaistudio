import assert from 'node:assert/strict';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { motionIdOf, openMotion, readMotion, removeMotion, storeFromWork, writeMotion } from './motion-store.mjs';

async function project() {
  const root = await mkdtemp(join(tmpdir(), 'hhai-motion-safe-p-'));
  await writeFile(join(root, 'film.html'), '<html></html>');
  return root;
}
const work = () => mkdtemp(join(tmpdir(), 'hhai-motion-safe-w-'));

test('03: 8 concurrent writes of one motion all succeed with unique temp files and no ENOENT', async () => {
  const root = await project();
  const id = 'mconc1';
  const payloads = Array.from({ length: 8 }, (_, i) => Buffer.concat([Buffer.from(`v${i}:`), Buffer.alloc(131072 + i, 65 + i)]));
  const results = await Promise.all(payloads.map((bytes) => writeMotion(root, id, bytes)));
  assert.equal(results.length, 8);
  const stored = await readMotion(root, id);
  assert.ok(payloads.some((p) => p.equals(stored)), 'stored file is one complete write, not a torn mix');
  const names = await readdir(join(root, '.film', 'motion'));
  assert.deepEqual(names, [id + '.bae'], 'no leftover .partial files');
});

test('02: openMotion never overwrites a newer unsynced working copy; only explicit overwrite replaces it', async () => {
  const root = await project();
  const dir = await work();
  await writeMotion(root, 'm2', Buffer.from('stored-v1'));

  // Case 1: auto-sync disabled / failed / quick leave-and-return -> unsynced edits survive re-open.
  const first = await openMotion(root, 'm2', dir);
  await writeFile(first.file, 'unsaved-draft-v2');
  const again = await openMotion(root, 'm2', dir);
  assert.equal(again.recovered, true);
  assert.equal((await readFile(again.file)).toString(), 'unsaved-draft-v2');

  // Explicit user-confirmed overwrite replaces it with stored.
  const forced = await openMotion(root, 'm2', dir, { overwrite: true });
  assert.equal((await readFile(forced.file)).toString(), 'stored-v1');
  assert.equal(forced.recovered, false);

  // Case 2: unsynced edit after a synced baseline is also protected.
  await writeFile(forced.file, 'unsaved-draft-v3');
  const third = await openMotion(root, 'm2', dir);
  assert.equal((await readFile(third.file)).toString(), 'unsaved-draft-v3');

  // Storing back updates the baseline so next open is clean.
  await storeFromWork(root, 'm2', dir);
  const afterStore = await openMotion(root, 'm2', dir);
  assert.equal(afterStore.recovered, false);
  assert.equal((await readFile(afterStore.file)).toString(), 'unsaved-draft-v3');
});

test('06: removeMotion retires the active work copy (keeping bytes recoverable) so same-id reopen never reads old draft', async () => {
  const root = await project();
  const dir = await work();
  const big = Buffer.alloc(512000, 7);
  await writeMotion(root, 'm6', big);
  const opened = await openMotion(root, 'm6', dir);
  assert.equal((await stat(opened.file)).size, 512000);

  await removeMotion(root, 'm6', dir);
  const reopened = await openMotion(root, 'm6', dir);
  await assert.rejects(stat(reopened.file), /ENOENT/, 'old work copy is not handed back after removeMotion');
  // Unsynced bytes were not hard-deleted: they sit renamed in the work dir for recovery.
  const leftovers = (await readdir(reopened.dir)).filter((n) => n.startsWith('removed-') && n.endsWith('.bae'));
  assert.equal(leftovers.length, 1);
  assert.equal((await stat(join(reopened.dir, leftovers[0]))).size, 512000);
});

test('09: shared motionIdOf normalises fragments, backslashes and case without matching ordinary videos', () => {
  for (const src of [
    'assets/motion/mA1.mp4#t=1.2,3.4',
    'assets\\motion\\mA1.MP4',
    '../../assets/motion/mA1.webm',
    '/assets/MOTION/mA1.m4v',
    'file:///C:/proj/assets/motion/mA1.mp4',
  ]) assert.equal(motionIdOf(src), 'ma1', src);
  for (const src of [
    'assets/motion/mA1.mp4/extra',
    'assets/motion/mA1.mp4x',
    'assets/motion/../mA1.mp4',
    'assets/foo/../motion/mA1.mp4',
    'assets/motion/sub/mA1.mp4',
    'assets/other/mA1.mp4',
    '',
    null,
  ]) assert.equal(motionIdOf(src), null, String(src));
});
