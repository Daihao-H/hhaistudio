// @ts-check
/**
 * The manifests of the third-party speech packs (service-manifests.mjs): Breeze TTS 2 says where its entry script,
 * health path and port variable are, and what dtype its weights are; IndexTTS 2 says its version and the precision
 * `model_config.json` asks for. A pack without a manifest is still recognised by its old layout, and a manifest whose
 * layout is incomplete still marks the folder as that service (its checkpoints are never the model list's).
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { breezeManifest, detectService, indexttsManifest } from './service-manifests.mjs';

/** @type {string[]} */
const made = [];
after(() => { for (const one of made) rmSync(one, { recursive: true, force: true }); });

/** A folder holding the files named; removed after the tests. @param {Record<string, string>} files */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'service-pack-'));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    const at = join(root, ...rel.split('/'));
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  return root;
}

const PROFILE = JSON.stringify({
  packageName: 'breeze-tts-portable',
  entryScript: 'server/app.py',
  pythonPathDirs: ['repo'],
  server: { healthPath: '/api/status', portEnv: 'BREEZE_PORT' },
  offlineVars: { HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
});

test('Breeze says its own entry, health path, port variable, version and dtype', () => {
  const folder = tree({
    'portable.profile.json': PROFILE,
    'BUILDINFO.txt': 'package    : breeze-tts-portable-update\nname       : BreezeTTS2_V3_update\nbuilt      : 2026-11-09\n',
    'python/python.exe': '',
    'app/server/app.py': '',
    'app/weights/breeze-tts-2/config.json': JSON.stringify({ torch_dtype: 'bfloat16' }),
  });
  const manifest = breezeManifest(folder);
  assert.ok(manifest);
  assert.equal(manifest.id, 'breeze');
  assert.equal(manifest.appDir, join(folder, 'app'));
  assert.equal(manifest.entry, 'server/app.py');
  assert.equal(manifest.python, join(folder, 'python', 'python.exe'));
  assert.deepEqual(manifest.pythonPathDirs, ['repo']);
  assert.equal(manifest.healthPath, '/api/status');
  assert.equal(manifest.portEnv, 'BREEZE_PORT');
  assert.deepEqual(manifest.offlineVars, { HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' });
  assert.equal(manifest.version, 'V3', 'the version BUILDINFO.txt names');
  assert.equal(manifest.precision, 'bf16', 'torch_dtype bfloat16, as a person reads it');
  assert.equal(detectService(folder), 'breeze');
});

test('IndexTTS says its version, launcher, health and load paths, and its four fp16 flags', () => {
  const folder = tree({
    'BUILD_INFO.json': JSON.stringify({ schema: 'indextts-portable-build/1', version: 'V4' }),
    'model_config.json': JSON.stringify({ fp16: true, s2mel_fp16: true, w2v_fp16: true, qwen_fp16: true }),
    'server.py': '',
    'start_server.bat': '',
  });
  const manifest = indexttsManifest(folder);
  assert.ok(manifest);
  assert.equal(manifest.id, 'indextts2');
  assert.equal(manifest.version, 'V4');
  assert.equal(manifest.precision, 'fp16');
  assert.equal(manifest.entry, 'server.py');
  assert.equal(manifest.launcher, 'start_server.bat');
  assert.equal(manifest.healthPath, '/api/v1/health');
  assert.equal(manifest.loadPath, '/api/v1/model/load');
  assert.equal(manifest.python, join(folder, 'runtime', 'python.exe'));
  assert.equal(detectService(folder), 'indextts2');
});

test('a precision that is only partly fp16 is said as mixed, and none as fp32', () => {
  const mixed = tree({
    'BUILD_INFO.json': JSON.stringify({ schema: 'indextts-portable-build/1', version: 'V4' }),
    'model_config.json': JSON.stringify({ fp16: true, s2mel_fp16: false, w2v_fp16: true, qwen_fp16: false }),
    'server.py': '',
    'start_server.bat': '',
  });
  assert.equal(indexttsManifest(mixed)?.precision, 'mixed');
  const plain = tree({
    'BUILD_INFO.json': JSON.stringify({ schema: 'indextts-portable-build/1', version: 'V3' }),
    'model_config.json': JSON.stringify({ fp16: false, s2mel_fp16: false, w2v_fp16: false, qwen_fp16: false }),
    'server.py': '',
    'start_server.bat': '',
  });
  assert.equal(indexttsManifest(plain)?.precision, 'fp32');
});

test('a pack without a manifest is recognised by its old layout; a manifest of another pack is not taken', () => {
  const legacy = tree({ 'python/python.exe': '', 'app/server/app.py': '' });
  assert.equal(breezeManifest(legacy), null);
  assert.equal(detectService(legacy), 'breeze', 'old VoiceLab layout still counts');

  const other = tree({
    'portable.profile.json': JSON.stringify({ packageName: 'something-else' }),
    'python/python.exe': '',
    'app/server/app.py': '',
  });
  assert.equal(breezeManifest(other), null, 'only breeze-tts-portable is Breeze');
  assert.equal(detectService(other), 'breeze', 'but the layout still says VoiceLab');

  const unknown = tree({ 'notes.txt': 'nothing here' });
  assert.equal(detectService(unknown), null);
});

test('a manifest whose layout is incomplete still marks the folder as that service', () => {
  const folder = tree({
    'BUILD_INFO.json': JSON.stringify({ schema: 'indextts-portable-build/1', version: 'V4' }),
    'model_config.json': JSON.stringify({ fp16: true, s2mel_fp16: true, w2v_fp16: true, qwen_fp16: true }),
  });
  assert.equal(detectService(folder), 'indextts2', 'its checkpoints belong to it even when it cannot start');
});
