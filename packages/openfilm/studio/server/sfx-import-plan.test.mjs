import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planImport, safeRelative, withSuffix } from './lib/sfx-import-plan.mjs';

const file = (name, extra = {}) => ({ source: `/drop/${name}`, name, ...extra });

test('without keepStructure every file lands flat in the target folder', () => {
  const { copies, skipped } = planImport({
    files: [file('kick.wav'), file('snare.wav')],
    dest: 'D:/Library',
  });
  assert.deepEqual(copies.map((c) => c.path), ['D:/Library/kick.wav', 'D:/Library/snare.wav']);
  assert.equal(skipped.length, 0);
});

test('keepStructure carries the dropped folder shape, and a rel can never climb out', () => {
  const { copies } = planImport({
    files: [
      file('kick.wav', { rel: 'Drums/Kick/kick.wav' }),
      file('evil.wav', { rel: '../../outside/evil.wav' }),
    ],
    dest: 'D:/Library/Imported',
    keepStructure: true,
  });
  assert.deepEqual(copies.map((c) => c.path), [
    'D:/Library/Imported/Drums/Kick/kick.wav',
    'D:/Library/Imported/outside/evil.wav',
  ]);
});

test('take with a slashed dest and trailing separator still joins once', () => {
  const { copies } = planImport({ files: [file('a.wav')], dest: 'D:\\Library\\Sounds\\' });
  assert.equal(copies[0].path, 'D:/Library/Sounds/a.wav');
});

test('a taken name is skipped by default', () => {
  const { copies, skipped } = planImport({
    files: [file('kick.wav')],
    dest: 'D:/Library',
    taken: (p) => p === 'D:/Library/kick.wav',
  });
  assert.equal(copies.length, 0);
  assert.deepEqual(skipped, [{ source: '/drop/kick.wav', reason: 'exists' }]);
});

test('rename finds the next free " (n)" and keeps the extension', () => {
  const taken = new Set(['D:/Library/kick.wav', 'D:/Library/kick (2).wav']);
  const { copies } = planImport({
    files: [file('kick.wav'), file('kick.wav')],
    dest: 'D:/Library',
    onDuplicate: 'rename',
    taken: (p) => taken.has(p),
  });
  assert.deepEqual(copies.map((c) => c.path), ['D:/Library/kick (3).wav', 'D:/Library/kick (4).wav']);
});

test('two files of the same name in one batch do not overwrite each other', () => {
  const { copies, skipped } = planImport({
    files: [file('loop.wav', { source: '/a/loop.wav' }), file('loop.wav', { source: '/b/loop.wav' })],
    dest: 'D:/Library',
  });
  assert.deepEqual(copies.map((c) => c.path), ['D:/Library/loop.wav']);
  assert.deepEqual(skipped, [{ source: '/b/loop.wav', reason: 'exists' }]);
});

test('overwrite reuses the same destination instead of skipping', () => {
  const { copies, skipped } = planImport({
    files: [file('kick.wav')],
    dest: 'D:/Library',
    onDuplicate: 'overwrite',
    taken: () => true,
  });
  assert.deepEqual(copies.map((c) => c.path), ['D:/Library/kick.wav']);
  assert.equal(skipped.length, 0);
});

test('the same content already in the library is skipped even under a new name', () => {
  const { copies, skipped } = planImport({
    files: [file('renamed.wav', { hash: 'abc' }), file('other.wav', { hash: 'def' })],
    dest: 'D:/Library',
    knownHashes: new Set(['abc']),
  });
  assert.deepEqual(copies.map((c) => c.path), ['D:/Library/other.wav']);
  assert.deepEqual(skipped, [{ source: '/drop/renamed.wav', reason: 'duplicate' }]);
});

test('duplicate content inside one batch is copied once', () => {
  const { copies, skipped } = planImport({
    files: [file('a.wav', { hash: 'same' }), file('b.wav', { hash: 'same', source: '/drop/b.wav' })],
    dest: 'D:/Library',
  });
  assert.deepEqual(copies.map((c) => c.path), ['D:/Library/a.wav']);
  assert.deepEqual(skipped, [{ source: '/drop/b.wav', reason: 'duplicate' }]);
});

test('an unknown policy falls back to skip, and an unknown onDuplicate value cannot lose files', () => {
  const { copies, skipped } = planImport({
    files: [file('kick.wav')],
    dest: 'D:/Library',
    onDuplicate: 'explode',
    taken: () => true,
  });
  assert.equal(copies.length, 0);
  assert.deepEqual(skipped, [{ source: '/drop/kick.wav', reason: 'exists' }]);
});

test('the small helpers behave', () => {
  assert.equal(withSuffix('kick.wav', 3), 'kick (3).wav');
  assert.equal(withSuffix('loop', 2), 'loop (2)');
  assert.equal(safeRelative('a\\b\\..\\c.wav'), 'a/c.wav');
  assert.equal(safeRelative(''), '');
});
