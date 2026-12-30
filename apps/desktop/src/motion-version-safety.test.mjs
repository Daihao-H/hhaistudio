import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, unlink } from 'node:fs/promises';
import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { saveHgc, revisionsHgc, restoreHgc, recordMotionRender, exportPortable } from './hgc.mjs';
import { replaceRenderedFile } from './replace-file.mjs';
import { filmHtml } from 'hhai-studio/film-doc';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

test('01: historical motion MP4 is archived internally and restores with its own .bae version (not current newer MP4)', async () => {
  const base = await mkdtemp(join(tmpdir(), 'hhai-mv-'));
  try {
    const root = join(base, 'proj');
    await mkdir(join(root, '.film', 'motion'), { recursive: true });
    await mkdir(join(root, 'assets', 'motion'), { recursive: true });
    const motionId = 'm123456789abcd12';
    const v1Bae = Buffer.from('BAE-PROJECT-V1');
    const v2Bae = Buffer.from('BAE-PROJECT-V2-CHANGED');
    const mp4V1 = Buffer.concat([Buffer.from('mp4v1:'), Buffer.alloc(256, 0x11)]);
    const mp4V2 = Buffer.concat([Buffer.from('mp4v2:'), Buffer.alloc(300, 0x22)]);
    const motionRel = `assets/motion/${motionId}.mp4`;

    await writeFile(join(root, '.film', 'motion', motionId + '.bae'), v1Bae);
    await writeFile(join(root, 'assets', 'motion', motionId + '.mp4'), mp4V1);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: [{ id: 'm1clip', src: motionRel, at: 0, time: [0, 2] }] }] }));
    const s1 = await saveHgc(root);
    await recordMotionRender(root, { baeSha: sha(v1Bae), motionId, mp4Sha: sha(mp4V1), size: mp4V1.length, mp4Path: join(root, 'assets', 'motion', motionId + '.mp4') });

    // v2 render overwrites the fixed-name MP4 on disk, and a second render is recorded too
    await writeFile(join(root, '.film', 'motion', motionId + '.bae'), v2Bae);
    await writeFile(join(root, 'assets', 'motion', motionId + '.mp4'), mp4V2);
    await saveHgc(root);
    await recordMotionRender(root, { baeSha: sha(v2Bae), motionId, mp4Sha: sha(mp4V2), size: mp4V2.length, mp4Path: join(root, 'assets', 'motion', motionId + '.mp4') });

    const revs = await revisionsHgc(s1.file);
    assert.ok(revs.length >= 2, 'two saved versions exist');
    const v2 = revs[0], v1 = revs[revs.length - 1];

    const destDir = async (name) => { const p = join(base, name); await mkdir(p, { recursive: true }); return p; };
    // 1) Internal archive present: restoring v1 yields v1's MP4 directly (no external archive folder passed)
    const rep1 = { unresolved: [], structured: false };
    const out1 = await restoreHgc(s1.file, v1.id, v1.digest, rep1, await destDir('restored-v1'));
    assert.equal(typeof rep1.structured, 'boolean');
    assert.equal(rep1.unresolved.includes(motionRel), false, 'archived historical render resolves locally');
    assert.deepEqual(await readFile(join(out1, '.film', 'motion', motionId + '.bae')), v1Bae);
    assert.deepEqual(await readFile(join(out1, 'assets', 'motion', motionId + '.mp4')), mp4V1, 'restored MP4 is v1 bytes, not v2');
    assert.deepEqual(await readFile(join(out1, '.film', 'motion-renders', sha(mp4V1).toLowerCase() + '.mp4')), mp4V1);

    // 2) Archive blob deleted on disk: still refuses to pair v1 .bae with v2 MP4 (unresolved reported, wrong MP4 absent)
    await unlink(join(root, '.film', 'motion-renders', sha(mp4V1).toLowerCase() + '.mp4'));
    const rep2 = { unresolved: [], structured: false };
    const out2 = await restoreHgc(s1.file, v1.id, v1.digest, rep2, await destDir('restored-missing'));
    assert.equal(rep2.unresolved.includes(motionRel), true, 'missing historical render is explicitly reported unresolved');
    await assert.rejects(readFile(join(out2, 'assets', 'motion', motionId + '.mp4')), /ENOENT/);

    // 3) Portable package carries internal archive blobs + motion_render table and restores cleanly
    await writeFile(join(root, '.film', 'motion-renders', sha(mp4V1).toLowerCase() + '.mp4'), mp4V1);
    const portableFile = join(base, 'portable.hgc');
    await exportPortable(root, base, portableFile);
    const { DatabaseSync } = await import('node:sqlite');
    const pdb = new DatabaseSync(portableFile, { readOnly: true });
    try {
      const rows = pdb.prepare('SELECT bae_sha FROM motion_render').all();
      assert.equal(rows.length, 2, 'portable DB carries motion_render map for both bae versions');
      const blobs = pdb.prepare('SELECT src FROM embedded_media WHERE src LIKE ?').all('.film/motion-renders/%');
      assert.ok(blobs.some((r) => r.src.endsWith(sha(mp4V2).toLowerCase() + '.mp4')), 'v2 render MP4 blob packed inside portable archive');
    } finally { pdb.close(); }
    const pRev = (await revisionsHgc(portableFile))[0];
    const repP = { unresolved: [], structured: false };
    const outP = await restoreHgc(portableFile, pRev.id, pRev.digest, repP, await destDir('restored-portable'));
    assert.deepEqual(await readFile(join(outP, '.film', 'motion', motionId + '.bae')), v2Bae);
    assert.deepEqual(await readFile(join(outP, 'assets', 'motion', motionId + '.mp4')), mp4V2);
    assert.equal(repP.unresolved.includes(motionRel), false);

    // 4) Embedded repair: portable snapshot references v1 .bae while embedded_media current MP4 is v2 -> swaps in archived v1 MP4
    const { encodeSnapshot, decodeSnapshot } = await import('./hgc-codec.mjs');
    const tPortable = join(base, 'portable-repair.hgc');
    await (await import('node:fs/promises')).copyFile(portableFile, tPortable);
    const tdb = new DatabaseSync(tPortable);
    let tId = 0, tDigest = '';
    try {
      const row = tdb.prepare('SELECT id,digest,payload FROM revisions LIMIT 1').get();
      tId = row.id;
      const { parts } = decodeSnapshot(row.payload, row.digest, 3);
      const idx = parts.findIndex(([name]) => name === `.film/motion/${motionId}.bae`);
      assert.ok(idx > 0);
      parts[idx] = [parts[idx][0], v1Bae.toString('base64')];
      const nextData = Buffer.from(JSON.stringify(parts));
      tDigest = sha(nextData);
      tdb.prepare('UPDATE revisions SET payload=?, digest=? WHERE id=?').run(encodeSnapshot(nextData), tDigest, tId);
    } finally { tdb.close(); }
    const repT = { unresolved: [], structured: false };
    const outT = await restoreHgc(tPortable, tId, tDigest, repT, await destDir('restored-repair'));
    assert.deepEqual(await readFile(join(outT, '.film', 'motion', motionId + '.bae')), v1Bae);
    assert.deepEqual(await readFile(join(outT, 'assets', 'motion', motionId + '.mp4')), mp4V1, 'portable restore swapped mismatched MP4 to archived v1');
    assert.equal(repT.unresolved.includes(motionRel), false);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('07: replacing a rendered file never leaves a half-written file or loses the old file on failed commit', async () => {
  const base = await mkdtemp(join(tmpdir(), 'hhai-rf-'));
  try {
    const target = join(base, 'assets', 'm.mp4');
    await mkdir(join(base, 'assets'), { recursive: true });
    await writeFile(target, Buffer.from('GOOD-OLD-VIDEO'));
    assert.throws(() => replaceRenderedFile(join(base, 'missing.mp4'), target), /不存在|为空/);
    assert.equal((await readFile(target)).toString(), 'GOOD-OLD-VIDEO');
    const empty = join(base, 'empty.mp4');
    await writeFile(empty, Buffer.alloc(0));
    assert.throws(() => replaceRenderedFile(empty, target));
    assert.equal((await readFile(target)).toString(), 'GOOD-OLD-VIDEO');
    const staged = join(base, 'staged-new.mp4');
    await writeFile(staged, Buffer.from('BRAND-NEW-VIDEO'));
    let calls = 0;
    const failingRename = (a, b) => {
      calls += 1;
      if (b === target && a === staged && calls <= 3) throw Object.assign(Error('EPERM injected'), { code: 'EPERM' });
      return renameSync(a, b);
    };
    assert.throws(() => replaceRenderedFile(staged, target, failingRename), /EPERM/);
    assert.equal((await readFile(target)).toString(), 'GOOD-OLD-VIDEO', 'old file restored after failed commit');
    replaceRenderedFile(staged, target);
    assert.equal((await readFile(target)).toString(), 'BRAND-NEW-VIDEO');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
