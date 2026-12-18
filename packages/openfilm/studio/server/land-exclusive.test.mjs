/**
 * A file that is never written over (V3.6 勘误): the name is taken exclusively, and a name that is taken gets a
 * new one — so two runs that make the same name both keep their own sound, and neither writes over the other.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exclusiveName, writeExclusive } from './land-exclusive.mjs';

test('two runs that make the same name both keep their own file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'land-exclusive-'));
  const at = join(dir, 'sfx.wav');
  const [one, two] = await Promise.all([writeExclusive(at, 'A'), writeExclusive(at, 'B')]);
  assert.notEqual(one, two, 'the second run does not take the name the first one has');
  const files = (await readdir(dir)).sort();
  assert.equal(files.length, 2, 'both files are there');
  const bytes = await Promise.all(files.map((f) => readFile(join(dir, f), 'utf8')));
  assert.deepEqual(bytes.sort(), ['A', 'B'], 'neither file is the other');
});

test('the name a taken file gets is its own', () => {
  assert.equal(exclusiveName('a/b/intro.wav', 2), 'a/b/intro-2.wav');
  assert.equal(exclusiveName('a/b/intro', 3), 'a/b/intro-3');
});

test('a name that is free is the name that is used', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'land-exclusive-'));
  const at = join(dir, 'sfx.wav');
  assert.equal(await writeExclusive(at, 'A'), at);
});
