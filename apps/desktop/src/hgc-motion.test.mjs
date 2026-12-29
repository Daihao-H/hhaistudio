import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inspectHgc, metadataFiles, restoreHgc, saveHgc } from './hgc.mjs';
import { decodeSnapshot } from './hgc-codec.mjs';
import { maxMotions } from './hgc-sequence.mjs';

async function project() {
  const root = await mkdtemp(join(tmpdir(), 'hhai-hgc-motion-'));
  await writeFile(join(root, 'film.html'), '<html><body></body></html>');
  return root;
}

async function latest(file) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare('SELECT id,digest,payload FROM revisions ORDER BY id DESC LIMIT 1').get();
  } finally { db.close(); }
}

test('a motion project is stored inside Project.hgc beside the timeline, and comes back unchanged', async () => {
  const root = await project();
  const bytes = Buffer.from('PK\u0003\u0004 the motion project as BAE writes it');
  await mkdir(join(root, '.film', 'motion'), { recursive: true });
  await writeFile(join(root, '.film', 'motion', 'm1.bae'), bytes);

  assert.deepEqual(await metadataFiles(root), [
    'film.html', '.film/settings.json', '.film/subtitles.json', '.film/markers.json', '.film/mix.json',
    '.film/multicam.json', '.film/graphic-templates.json', '.film/voice-presets.json', '.film/canvas.json',
    '.film/motion/m1.bae',
  ]);

  const { file } = await saveHgc(root);
  const row = await latest(file);
  const { parts } = decodeSnapshot(row.payload, row.digest, 3);
  const stored = parts.find(([name]) => name === '.film/motion/m1.bae');
  assert.ok(stored, 'motion entry missing from the snapshot');
  assert.equal(stored[1], bytes.toString('base64'));
  assert.equal((await inspectHgc(file)).changed, false);
});

test('restoring a version puts the motion back on disk, so the project reopens with its animation', async () => {
  const root = await project();
  const bytes = Buffer.from('PK\u0003\u0004 restore me');
  await mkdir(join(root, '.film', 'motion'), { recursive: true });
  await writeFile(join(root, '.film', 'motion', 'm2.bae'), bytes);
  const { file } = await saveHgc(root);
  const row = await latest(file);

  const destination = await mkdtemp(join(tmpdir(), 'hhai-hgc-motion-restore-'));
  const restored = await restoreHgc(file, row.id, row.digest, { unresolved: [], structured: false }, destination);
  assert.ok((await readFile(join(restored, '.film', 'motion', 'm2.bae'))).equals(bytes));
  assert.ok((await readFile(join(restored, 'Project.hgc'))).length > 0);
});

test('only plain .bae files count as motions: temp files, notes and upper case names stay out of the snapshot', async () => {
  const root = await project();
  const dir = join(root, '.film', 'motion');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'm1.bae'), 'ok');
  await writeFile(join(dir, 'm1.bae.partial'), 'half written');
  await writeFile(join(dir, 'M2.BAE'), 'wrong case');
  await writeFile(join(dir, 'notes.txt'), 'hello');
  const names = await metadataFiles(root);
  assert.deepEqual(names.filter((name) => name.startsWith('.film/motion/')), ['.film/motion/m1.bae']);
});

test('more motions than the budget is refused instead of writing an unreadable snapshot', async () => {
  const root = await project();
  const dir = join(root, '.film', 'motion');
  await mkdir(dir, { recursive: true });
  for (let index = 0; index <= maxMotions; index += 1)
    await writeFile(join(dir, 'm' + index + '.bae'), 'x');
  await assert.rejects(metadataFiles(root), /动效数量超出限制/);
  await assert.rejects(saveHgc(root), /动效数量超出限制/);
});
