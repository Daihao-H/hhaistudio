// @ts-check
/**
 * What the separation API refuses (studio/server/separation.mjs): a project that is not an absolute folder, and a source
 * that is not a file inside it — `../` and an absolute path are refused by files.mjs's own rules before any model runs.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { projectFolder, sourceFile } from './separation.mjs';

const makeProject = () => {
  const root = mkdtempSync(join(tmpdir(), 'sep-api-'));
  mkdirSync(join(root, 'assets', 'audio'), { recursive: true });
  writeFileSync(join(root, 'assets', 'audio', 'song.wav'), 'not really a wav, but a file');
  return root;
};

test('a project is an absolute path to a folder that is there', () => {
  const root = makeProject();
  try {
    assert.equal(projectFolder(root), resolve(root));
    assert.throws(() => projectFolder('assets'), (e) => e?.status === 400);
    assert.throws(() => projectFolder(join(root, 'nope')), (e) => e?.status === 404);
    assert.throws(() => projectFolder(join(root, 'assets', 'audio', 'song.wav')), (e) => e?.status === 400);
    assert.throws(() => projectFolder(42), (e) => e?.status === 400);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a source is a file inside the project; leaving it is refused', () => {
  const root = makeProject();
  const outside = mkdtempSync(join(tmpdir(), 'sep-outside-'));
  try {
    writeFileSync(join(outside, 'secret.wav'), 'outside');
    assert.equal(sourceFile(root, 'assets/audio/song.wav'), resolve(root, 'assets', 'audio', 'song.wav'));
    for (const rel of ['../secret.wav', 'assets/../../secret.wav', join(outside, 'secret.wav'), 'assets/audio/nope.wav', '']) {
      assert.throws(() => sourceFile(root, rel), (e) => e?.status === 400 || e?.status === 404, `${rel} is refused`);
    }
    assert.throws(() => sourceFile(root, 7), (e) => e?.status === 400);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
