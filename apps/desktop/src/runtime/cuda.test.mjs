import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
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

test('probe: only a device list with a live CUDA device counts as loaded (not --version text)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hhai-cuda-'));
  const dir = install(root, 'sm86');
  const live = 'load_backend: loaded CUDA backend from .../ggml-cuda.dll\navailable_devices=2\nCUDA:0 "NVIDIA GeForce RTX 2060" [GPU]\nCPU:0 "CPU" [CPU]';
  const says = (words) => async () => words;
  let seenArgs = null;
  assert.equal((await probeRuntime(dir, { run: async (_exe, args) => { seenArgs = args; return live; } })).ok, true);
  assert.deepEqual(seenArgs, ['--list-devices']);
  assert.equal((await probeRuntime(dir, { run: says('backends: cpu cuda vulkan') })).ok, false, 'compiled-in cuda without a CUDA device must not count');
  assert.equal((await probeRuntime(dir, { run: says('CUDA:0 "NVIDIA GeForce RTX 2060" [GPU]\nCPU:0 "CPU" [CPU]') })).ok, true);
  assert.equal((await probeRuntime(dir, { run: says('ggml_cuda_init: found 0 CUDA devices\nCPU:0 "CPU" [CPU]') })).reason, 'cuda-not-reported');
  assert.equal((await probeRuntime(dir, { run: says(null) })).reason, 'probe-failed');
  rmSync(root, { recursive: true, force: true });
  assert.equal((await probeRuntime(dir)).reason, 'engine-missing');
});

test('env: the runtime folder is the engine, and its DLLs come first on the PATH', () => {
  /* The runtime folder is a POSIX path on CI and a `D:\`-style one on Windows: split with the platform's own
     delimiter and a path that does not itself contain it, or `D:/cuda` splits at its colon on Linux. */
  const runtimeDir = process.platform === 'win32' ? 'D:\\cuda\\sm86' : '/opt/cuda/sm86';
  const env = withCudaRuntime({ PATH: 'C:/Windows', Path: 'C:/old' }, runtimeDir);
  assert.equal(env.HHAI_AUDIOCPP_DIR, runtimeDir);
  assert.equal(env.HHAI_CUDA_RUNTIME_DIR, runtimeDir);
  assert.equal(env.PATH.split(delimiter)[0], runtimeDir);
  assert.equal(env.Path, undefined);
});
