import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkUpdate, downloadUpdate, launchInstaller, scheduleUpdateChecks, updateDecision, versionCodeOf } from './updater.mjs';
import { createRuntimeManager } from './manager.mjs';
import { runtimeConfig } from './config.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'hhai-update-'));
const manifestOf = (over = {}) => ({
  schemaVersion: '1.0', channel: 'stable', latestVersion: '0.5.0', versionCode: 500, releaseNote: '新版本',
  forceUpdate: false, size: 4, sha256: 'a'.repeat(64), downloadUrl: 'http://h/update/HHAIStudio-v0.5.0-setup.exe', publishedAt: '', ...over,
});

test('versions: versionCode is the number compared, and a forced version gates the app', () => {
  assert.equal(versionCodeOf('0.5.0'), 500);
  assert.equal(versionCodeOf('1.2.3'), 10203);
  assert.equal(versionCodeOf(''), 0);
  assert.deepEqual(updateDecision(400, { versionCode: 500, forceUpdate: false }), { hasUpdate: true, gate: 'optional' });
  assert.deepEqual(updateDecision(400, { versionCode: 500, forceUpdate: true }), { hasUpdate: true, gate: 'forced' });
  assert.deepEqual(updateDecision(500, { versionCode: 500, forceUpdate: true }), { hasUpdate: false, gate: 'none' });
});

test('check: a newer manifest is an offer, a failed fetch is a value, and the window is never blocked', async () => {
  const config = runtimeConfig({ env: { HHAI_LAN_BASE: 'http://h', HHAI_DATA_DIR: 'C:/d' } });
  const fake = async () => new Response(JSON.stringify(manifestOf()), { status: 200 });
  const found = await checkUpdate({ config, local: 400, fetch: fake });
  assert.equal(found.hasUpdate, true);
  assert.equal(found.gate, 'optional');
  assert.equal(found.manifest.versionCode, 500);

  const down = async () => { throw new Error('offline'); };
  const failed = await checkUpdate({ config, local: 400, fetch: down });
  assert.equal(failed.hasUpdate, false);
  assert.equal(failed.error, 'network');
});

test('download: only a checksummed installer is turned into the file that may be launched', async () => {
  const dir = scratch();
  const config = runtimeConfig({ env: { HHAI_DATA_DIR: dir } });
  const manifest = manifestOf();
  const write = async (_url, savePath) => { writeFileSync(`${savePath}.tmp`, 'setup'); return { path: `${savePath}.tmp` }; };

  const installer = await downloadUpdate({ config, manifest, download: write, verify: async () => true });
  assert.equal(existsSync(installer), true);
  assert.equal(readFileSync(installer, 'utf8'), 'setup');

  rmSync(installer, { force: true });
  await assert.rejects(
    downloadUpdate({ config, manifest, download: write, verify: async () => false }),
    (error) => error.code === 'checksum',
  );
  assert.equal(existsSync(`${installer}.tmp`), false);

  assert.deepEqual(launchInstaller(installer, { exists: () => false }), { ok: false, error: 'installer-missing' });
  rmSync(dir, { recursive: true, force: true });
});

test('schedule: it checks once, then every interval, and stops without another call', async () => {
  let calls = 0;
  const scheduler = scheduleUpdateChecks({ check: async () => { calls++; }, delayMs: 1, everyMs: 10 });
  await new Promise((resolve) => setTimeout(resolve, 35));
  scheduler.stop();
  const seen = calls;
  assert.ok(seen >= 2, `checked ${seen} times`);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, seen);
});

test('manager: the card, CUDA, the forced update, download, install and skip are one state machine', async () => {
  const dir = scratch();
  const gpu = { vendor: 'nvidia', name: 'RTX 3060', driverVersion: '551.23', gpuArch: '8.6', memoryGb: 12 };
  const events = [];
  let installed = 0;
  const manager = createRuntimeManager({
    dataDir: dir,
    localVersion: '0.4.0',
    appliedRuntimeDir: join(dir, 'cache', 'cuda-sm86'),
    detect: async () => ({ gpu, devices: [gpu], source: 'nvml' }),
    ensure: async ({ manualArch }) => (manualArch || !gpu.gpuArch
      ? { backend: 'cuda', runtimeDir: join(dir, 'cache', 'cuda-sm86'), cached: false, package: 'cuda-sm86', gpuArch: manualArch ?? '8.6', said: 'cuda' }
      : { backend: 'cuda', runtimeDir: join(dir, 'cache', 'cuda-sm86'), cached: true, package: 'cuda-sm86', gpuArch: '8.6', said: 'cuda' }),
    check: async () => ({ hasUpdate: true, gate: 'forced', manifest: manifestOf({ forceUpdate: true }), error: null }),
    downloadUpdateFn: async () => join(dir, 'updates', 'setup.exe'),
    launch: () => ({ ok: true, error: null }),
    onState: (next) => events.push(next),
    onInstalling: () => { installed++; },
  });
  await manager.start();
  await new Promise((resolve) => setTimeout(resolve, 20));

  const state = manager.snapshot();
  assert.equal(state.backend, 'cuda');
  assert.equal(state.cuda.status, 'ready');
  assert.equal(state.gpu.gpuArch, '8.6');
  assert.equal(state.update.status, 'available');
  assert.equal(state.update.gate, 'forced');
  assert.ok(events.length > 0, 'every change was told to the page');

  assert.equal(manager.skipNow().ok, false, 'a forced update cannot be put off');
  const downloading = await manager.downloadNow();
  assert.equal(downloading.ok, true);
  assert.equal(manager.snapshot().update.status, 'ready');
  assert.deepEqual(manager.installNow(), { ok: true, error: null });
  assert.equal(installed, 1, 'a forced update takes the app down to install');

  const env = manager.envFor({ PATH: 'C:/Windows' });
  assert.equal(env.HHAI_AUDIOCPP_DIR, join(dir, 'cache', 'cuda-sm86'));
  assert.match(env.PATH, /cuda-sm86/);

  manager.dispose();
  rmSync(dir, { recursive: true, force: true });
});

test('manager: an unreadable architecture waits for the manual choice, then downloads for that architecture', async () => {
  const dir = scratch();
  const gpu = { vendor: 'nvidia', name: 'NVIDIA GPU', driverVersion: '', gpuArch: null, memoryGb: null };
  const asked = [];
  const manager = createRuntimeManager({
    dataDir: dir,
    localVersion: '0.5.0',
    detect: async () => ({ gpu, devices: [gpu], source: 'nvml' }),
    ensure: async ({ manualArch }) => {
      asked.push(manualArch);
      if (!manualArch) return { needsManual: true, reason: 'arch-unknown', devices: [gpu] };
      return { backend: 'cuda', runtimeDir: join(dir, 'cache', 'cuda-sm86'), cached: false, package: 'cuda-sm86', gpuArch: manualArch, said: 'cuda' };
    },
    check: async () => ({ hasUpdate: false, gate: 'none', manifest: null, error: null }),
  });
  await manager.start();
  assert.equal(manager.snapshot().manual.required, true);
  assert.equal(manager.snapshot().backend, 'dml');

  const chosen = await manager.chooseArch('8.6');
  assert.equal(chosen.ok, true);
  assert.equal(manager.snapshot().backend, 'cuda');
  assert.deepEqual(asked, [null, '8.6']);

  manager.dispose();
  rmSync(dir, { recursive: true, force: true });
});
