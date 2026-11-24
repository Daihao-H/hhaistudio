import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archDirOf, locateCudaRuntime, probeRuntime, readCudaMeta, withCudaRuntime } from './cuda.mjs';

/** A runtime folder the installer would leave: the marker, the engine, and its DLLs. */
function install(root, arch, { engine = 'audiocpp_cli.exe', meta = true, exe = true } = {}) {
  const dir = join(root, arch);
  mkdirSync(dir, { recursive: true });
  if (meta) writeFileSync(join(dir, 'cuda.json'), JSON.stringify({ arch, version: '0.6.0', engine }));
  if (exe) writeFileSync(join(dir, engine), '');
  return dir;
}

test('archDirOf: a compute capability names the folder the installer uses', () => {
  assert.equal(archDirOf('8.6'), 'sm86');
  assert.equal(archDirOf('12.0'), 'sm120');
});

test('locate: the folder matching the card, with its marker and engine', () => {
  const root = mkdtempSync(join(tmpdir(), 'hhai-cuda-'));
  const dir = install(root, 'sm86');
  const found = locateCudaRuntime({ root, gpuArch: '8.6' });
  assert.equal(found?.dir, dir);
  assert.equal(found?.arch, 'sm86');
  assert.deepEqual(readCudaMeta(dir)?.arch, 'sm86');
  rmSync(root, { recursive: true, force: true });
});

test('locate: a folder without cuda.json, or without the engine, is not taken', () => {
  const root = mkdtempSync(join(tmpdir(), 'hhai-cuda-'));
  install(root, 'sm86', { meta: false });
  assert.equal(locateCudaRuntime({ root, gpuArch: '8.6' }), null);
  rmSync(root, { recursive: true, force: true });

  const other = mkdtempSync(join(tmpdir(), 'hhai-cuda-'));
  install(other, 'sm86', { exe: false });
  assert.equal(locateCudaRuntime({ root: other, gpuArch: '8.6' }), null);
  rmSync(other, { recursive: true, force: true });
});

test('locate: an unknown card falls back to the shipped architecture, and nothing installed is null', () => {
  const root = mkdtempSync(join(tmpdir(), 'hhai-cuda-'));
  install(root, 'sm86');
  assert.equal(locateCudaRuntime({ root })?.arch, 'sm86');
  assert.equal(locateCudaRuntime({ root, gpuArch: '8.9' })?.arch, 'sm86', 'the only installed runtime answers for another card too; the probe decides');
  rmSync(root, { recursive: true, force: true });
  assert.equal(locateCudaRuntime({ root }), null);
});

test('probe: only an engine that reports cuda counts as loaded', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hhai-cuda-'));
  const dir = install(root, 'sm86');
  const says = (words) => async () => words;
  assert.equal((await probeRuntime(dir, { run: says('backends: cpu cuda vulkan') })).ok, true);
  assert.equal((await probeRuntime(dir, { run: says('backends: cpu vulkan') })).reason, 'cuda-not-reported');
  assert.equal((await probeRuntime(dir, { run: says(null) })).reason, 'probe-failed');
  rmSync(root, { recursive: true, force: true });
  assert.equal((await probeRuntime(dir)).reason, 'engine-missing');
});

test('env: the runtime folder is the engine, and its DLLs come first on the PATH', () => {
  const env = withCudaRuntime({ PATH: 'C:/Windows', Path: 'C:/old' }, 'D:/cuda/sm86');
  assert.equal(env.HHAI_AUDIOCPP_DIR, 'D:/cuda/sm86');
  assert.equal(env.HHAI_CUDA_RUNTIME_DIR, 'D:/cuda/sm86');
  assert.equal(env.PATH.split(process.platform === 'win32' ? ';' : ':')[0], 'D:/cuda/sm86');
  assert.equal(env.Path, undefined);
});
