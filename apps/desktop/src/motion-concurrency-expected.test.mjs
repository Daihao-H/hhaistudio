import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { newMotionId, openMotion, storeFromWork } from './motion-store.mjs';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

test('#03: 8 concurrent 512000-byte writes for one motion id complete atomically and leave a valid baseline hash', async () => {
  const base = await mkdtemp(join(tmpdir(), 'hhai-8w-'));
  try {
    const root = join(base, 'proj');
    await (await import('node:fs/promises')).mkdir(root, { recursive: true });
    const workRoot = join(base, 'work');
    const mid = newMotionId();
    const first = await openMotion(root, mid, workRoot);
    const workDir = dirname(first.file);
    const workFile = first.file;

    const markers = Array.from({ length: 8 }, (_, i) => {
      const buf = Buffer.alloc(512000, i + 1);
      Buffer.from(`WRITER-${i}-${Date.now()}\0`).copy(buf, 0);
      return buf;
    });
    const hashes = new Set(markers.map(sha));

    // Each writer writes its own 512000-byte buffer to the work copy, then calls storeFromWork concurrently
    const results = await Promise.all(markers.map(async (buf) => {
      await writeFile(workFile, buf);
      return storeFromWork(root, mid, workRoot);
    }));
    assert.equal(results.length, 8);
    const stored = await readFile(join(root, '.film', 'motion', mid + '.bae'));
    assert.equal(stored.length, 512000);
    assert.ok(hashes.has(sha(stored)), 'final stored bytes are one complete writer buffer, never torn');
    assert.equal(results[results.length - 1].baseSha !== undefined, true);
    // all revisions written through storeFromWork are one of the complete buffers
    const baseMark = (await readFile(join(workDir, '.base-sha'), 'utf8')).trim();
    assert.equal(baseMark, sha(stored), '.base-sha matches final stored sha');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('#03/#02: expectedBaseSha blocks stale overwrite after external version change; explicit overwrite restores stored copy', async () => {
  const base = await mkdtemp(join(tmpdir(), 'hhai-base-'));
  try {
    const root = join(base, 'proj');
    await (await import('node:fs/promises')).mkdir(root, { recursive: true });
    const workRoot = join(base, 'work');
    const id = newMotionId();
    const storedPath = join(root, '.film', 'motion', id + '.bae');

    // initial store of v1 bytes
    const opened0 = await openMotion(root, id, workRoot);
    assert.equal(typeof opened0.file, 'string');
    const workFile = opened0.file;
    await writeFile(workFile, Buffer.from('V1-STORED-BYTES'));
    const s1 = await storeFromWork(root, id, workRoot);
    assert.equal(s1.baseSha, sha(Buffer.from('V1-STORED-BYTES')));

    // open mirror -> returns baseSha of current stored
    const mirror = await openMotion(root, id, workRoot);
    assert.equal(mirror.baseSha, s1.baseSha);
    assert.equal(mirror.recovered, false);

    // BAE edits work copy into draft V2 (not synced yet)
    await writeFile(workFile, Buffer.from('V2-DRAFT-IN-WORK'));
    // meanwhile an external version restore changes stored .film/motion/<id>.bae to V0-OLD
    await writeFile(storedPath, Buffer.from('V0-RESTORED-OLD'));

    // stale sync with old expectedBaseSha must fail with conflict and leave stored untouched + draft intact
    await assert.rejects(
      storeFromWork(root, id, workRoot, { expectedBaseSha: mirror.baseSha }),
      (err) => err.code === 'MOTION_BASE_CHANGED',
    );
    assert.equal((await readFile(storedPath)).toString(), 'V0-RESTORED-OLD', 'stale sync did not clobber externally updated stored .bae');
    assert.equal((await readFile(workFile)).toString(), 'V2-DRAFT-IN-WORK', 'draft preserved in work copy');

    // force:true (explicit user retry) overwrites with the draft and refreshes baseSha
    const forced = await storeFromWork(root, id, workRoot, { expectedBaseSha: mirror.baseSha, force: true });
    assert.equal((await readFile(storedPath)).toString(), 'V2-DRAFT-IN-WORK');
    assert.equal(forced.baseSha, sha(Buffer.from('V2-DRAFT-IN-WORK')));

    // draft 2-choice: recovered flag + overwrite:true restores work copy from stored
    await writeFile(workFile, Buffer.from('UNPROMISED-DRAFT'));
    const openedDraft = await openMotion(root, id, workRoot);
    assert.equal(openedDraft.recovered, true);
    assert.equal((await readFile(workFile)).toString(), 'UNPROMISED-DRAFT', 'default keeps draft');
    const overwritten = await openMotion(root, id, workRoot, { overwrite: true });
    assert.equal(overwritten.recovered, false);
    assert.equal(overwritten.state, 'overwritten');
    assert.equal((await readFile(workFile)).toString(), 'V2-DRAFT-IN-WORK', 'overwrite:true replaced draft with stored archive');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
