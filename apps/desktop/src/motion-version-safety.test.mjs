import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { filmHtml } from 'hhai-studio/film-doc';
import { recordMotionRender, restoreHgc, revisionsHgc, saveHgc } from './hgc.mjs';
import { replaceRenderedFile } from './replace-file.mjs';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

test('01: restoring an old motion version never silently pairs its .bae with the current folder’s newer MP4', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hhai-mix-p-'));
  await mkdir(join(root, '.film', 'motion'), { recursive: true });
  await mkdir(join(root, 'assets', 'motion'), { recursive: true });
  const film = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'c1', src: 'assets/motion/m1.mp4', kind: 'video', time: [0, 2] }] }] });
  await writeFile(join(root, 'film.html'), film);

  // Version 1: source bae1 + render mp4_1 recorded in Project.hgc.
  const bae1 = Buffer.from('PK BAE SOURCE VERSION ONE');
  const mp4_1 = Buffer.from('FAKE-MP4-VIDEO-VERSION-ONE');
  await writeFile(join(root, '.film', 'motion', 'm1.bae'), bae1);
  await writeFile(join(root, 'assets', 'motion', 'm1.mp4'), mp4_1);
  await recordMotionRender(root, { baeSha: sha(bae1), motionId: 'm1', mp4Sha: sha(mp4_1), size: mp4_1.length });
  const s1 = await saveHgc(root);

  // Version 2: source bae2 + render mp4_2 overwrites fixed assets/motion/m1.mp4.
  const bae2 = Buffer.from('PK BAE SOURCE VERSION TWO CHANGED');
  const mp4_2 = Buffer.from('FAKE-MP4-VIDEO-VERSION-TWO');
  await writeFile(join(root, '.film', 'motion', 'm1.bae'), bae2);
  await writeFile(join(root, 'assets', 'motion', 'm1.mp4'), mp4_2);
  await recordMotionRender(root, { baeSha: sha(bae2), motionId: 'm1', mp4Sha: sha(mp4_2), size: mp4_2.length });
  await saveHgc(root);

  const rev1 = (await revisionsHgc(s1.file)).find((r) => r.id === s1.revision);
  const dest = await mkdtemp(join(tmpdir(), 'hhai-mix-dest-'));
  const report = { unresolved: [], structured: false };
  const copy = await restoreHgc(s1.file, rev1.id, rev1.digest, report, dest);

  assert.equal(report.structured, true);
  assert.ok((await readFile(join(copy, '.film', 'motion', 'm1.bae'))).equals(bae1), 'restored source is v1');
  assert.ok(report.unresolved.includes('assets/motion/m1.mp4'), 'missing historical render is explicitly reported unresolved');
  await assert.rejects(readFile(join(copy, 'assets', 'motion', 'm1.mp4')), /ENOENT/, 'current v2 MP4 is NOT copied over as v1’s video');

  // When a verified copy of v1's MP4 exists under the chosen media root, it IS restored byte-for-byte.
  const archive = await mkdtemp(join(tmpdir(), 'hhai-mix-archive-'));
  await mkdir(join(archive, 'assets', 'motion'), { recursive: true });
  await writeFile(join(archive, 'assets', 'motion', 'm1.mp4'), mp4_1);
  const report2 = { unresolved: [], structured: false };
  const copy2 = await restoreHgc(s1.file, rev1.id, rev1.digest, report2, undefined, archive);
  assert.deepEqual(report2.unresolved, []);
  assert.ok((await readFile(join(copy2, 'assets', 'motion', 'm1.mp4'))).equals(mp4_1), 'verified v1 render restored when available');
});

test('07: replaceRenderedFile keeps old video intact on failure and rolls back failed rename', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hhai-replace-'));
  const out = join(dir, 'assets', 'motion', 'm1.mp4');
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, 'OLD-GOOD-VIDEO');

  // 1. Missing temp -> throws, old file untouched.
  assert.throws(() => replaceRenderedFile(join(dir, 'nope.mp4'), out), /已保留上一份成片/);
  assert.equal(await readFile(out, 'utf8'), 'OLD-GOOD-VIDEO');

  // 2. Empty temp (render produced nothing) -> old file untouched.
  const empty = join(dir, 'empty.mp4');
  await writeFile(empty, '');
  assert.throws(() => replaceRenderedFile(empty, out));
  assert.equal(await readFile(out, 'utf8'), 'OLD-GOOD-VIDEO');

  // 3. Second rename (temp -> out) fails -> rollback restores old file at `out`.
  const temp = join(dir, 'new.partial.mp4');
  await writeFile(temp, 'NEW-VIDEO');
  const { renameSync, readdirSync } = await import('node:fs');
  assert.throws(() => replaceRenderedFile(temp, out, (from, to) => {
    if (from === temp) throw new Error('simulated disk error on commit');
    return renameSync(from, to);
  }), /simulated disk error/);
  assert.equal(await readFile(out, 'utf8'), 'OLD-GOOD-VIDEO', 'old video restored after failed commit');

  // 4. Healthy commit replaces out with new video and leaves no .bak files.
  await replaceRenderedFile(temp, out);
  assert.equal(await readFile(out, 'utf8'), 'NEW-VIDEO');
  assert.deepEqual(readdirSync(dirname(out)), ['m1.mp4']);
});
