import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { discardWork, listMotions, motionAsset, motionIdOf, motionLimit, newMotionId, openMotion, readMotion, removeMotion, storeFromWork, writeMotion } from './motion-store.mjs';

async function project() {
  const root = await mkdtemp(join(tmpdir(), 'hhai-motion-project-'));
  await writeFile(join(root, 'film.html'), '<html></html>');
  return root;
}

const work = () => mkdtemp(join(tmpdir(), 'hhai-motion-work-'));

test('a project without motions lists none, and reads one as missing', async () => {
  const root = await project();
  assert.deepEqual(await listMotions(root), []);
  await assert.rejects(readMotion(root, 'm1'), /ENOENT/);
});

test('a stored motion comes back byte for byte and is listed with its size and time', async () => {
  const root = await project();
  const bytes = Buffer.from('PK\u0003\u0004 pretend this is a .bae zip');
  const id = newMotionId();
  assert.match(id, /^m[0-9a-f]{16}$/);
  const stored = await writeMotion(root, id, bytes);
  assert.equal(stored.bytes, bytes.length);
  assert.equal((await readFile(join(root, '.film', 'motion', id + '.bae'))).toString(), bytes.toString());
  assert.ok((await readMotion(root, id)).equals(bytes));
  const [item] = await listMotions(root);
  assert.equal(item.id, id);
  assert.equal(item.bytes, bytes.length);
  assert.ok(!Number.isNaN(Date.parse(item.at)));
});

test('only lower case ids of at most 32 characters are accepted, so nothing escapes the project folder', async () => {
  const root = await project();
  for (const id of ['', '../escape', 'm1.bae', 'M1', 'm/1', 'a'.repeat(33), '.hidden', 'm 1'])
    await assert.rejects(writeMotion(root, id, Buffer.from('x')), /无效的动效编号/, id);
  await assert.rejects(readMotion(root, '../escape'), /无效的动效编号/);
  await writeMotion(root, 'a'.repeat(32), Buffer.from('x'));
});

test('a motion past the snapshot budget is refused instead of silently breaking Project.hgc', async () => {
  const root = await project();
  await assert.rejects(writeMotion(root, 'm1', Buffer.alloc(motionLimit + 1)), /超出大小上限/);
  await assert.rejects(readMotion(root, 'm1'), /ENOENT/);
});

test('the working copy mirrors the stored project, accepts edits, and stores them back atomically', async () => {
  const root = await project();
  const dir = await work();
  const bytes = Buffer.from('original project');
  await writeMotion(root, 'm7', bytes);
  const opened = await openMotion(root, 'm7', dir);
  assert.equal(opened.id, 'm7');
  assert.ok((await readFile(opened.file)).equals(bytes));

  await writeFile(opened.file, 'edited in BAE');
  await storeFromWork(root, 'm7', dir);
  assert.equal((await readMotion(root, 'm7')).toString(), 'edited in BAE');
  assert.equal((await stat(join(root, '.film', 'motion', 'm7.bae.partial')).catch(() => null)), null);

  await discardWork(root, 'm7', dir);
  await assert.rejects(stat(opened.dir), /ENOENT/);
});

test('a brand new motion gets an empty working folder for BAE to create its project in', async () => {
  const root = await project();
  const dir = await work();
  const opened = await openMotion(root, 'new1', dir);
  await assert.rejects(stat(opened.file), /ENOENT/);
  assert.deepEqual(await listMotions(root), []);
});

test('removing a motion forgets it, and removing one twice is harmless', async () => {
  const root = await project();
  await writeMotion(root, 'm3', Buffer.from('x'));
  await removeMotion(root, 'm3');
  assert.deepEqual(await listMotions(root), []);
  await removeMotion(root, 'm3');
});

test('a rendered motion lands at assets/motion/<id>.mp4, and a clip source names it back', async () => {
  const root = await project();
  assert.equal(motionAsset(root, 'm5'), join(root, 'assets', 'motion', 'm5.mp4'));
  for (const src of ['assets/motion/m5.mp4', '/assets/motion/m5.mp4', 'assets/motion/m5.MOV', 'file:///x/assets/motion/m5.mp4'])
    assert.equal(motionIdOf(src), 'm5', src);
  for (const src of ['assets/motion/m5.png', 'assets/motion/../etc/passwd', 'assets/motion/m5.mp4/extra', '', null, 'assets/motion/.mp4'])
    assert.equal(motionIdOf(src), null, String(src));
  assert.throws(() => motionAsset(root, '../x'), /无效的动效编号/);
});
