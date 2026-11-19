// @ts-check
/**
 * The runtime channel's one state machine (D-07/D-08/D-09): the card, the CUDA runtime's progress, which backend is
 * in use, and the update offer. The main process owns it; the page reads `snapshot()` and is told of every change.
 *
 * Nothing here blocks the window: a start begins the card query and the background download, and the page is told as
 * they move. A CUDA runtime that lands after the window opened is applied by restarting Studio (the caller passes
 * `onCudaReady`), which is why the engine's environment is only ever built from `envFor`.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runtimeConfig } from './config.mjs';
import { ensureCudaRuntime, withCudaRuntime } from './cuda.mjs';
import { detectGpu, manualGpu } from './gpu.mjs';
import { createRuntimeLog } from './log.mjs';
import { checkUpdate, downloadUpdate, launchInstaller, scheduleUpdateChecks, versionCodeOf } from './updater.mjs';

/** Where the last run's choices are kept (which runtime worked, which version the person put off). */
export const STATE_FILE = 'runtime-state.json';

/** @param {string} dataDir */
function readState(dataDir) {
  try {
    const said = JSON.parse(readFileSync(join(dataDir, STATE_FILE), 'utf8'));
    return said && typeof said === 'object' ? said : {};
  } catch {
    return {};
  }
}

/**
 * @param {{
 *   dataDir: string,
 *   env?: NodeJS.ProcessEnv,
 *   localVersion?: string,
 *   log?: ReturnType<typeof createRuntimeLog>,
 *   detect?: typeof detectGpu,
 *   ensure?: typeof ensureCudaRuntime,
 *   check?: typeof checkUpdate,
 *   downloadUpdateFn?: typeof downloadUpdate,
 *   launch?: typeof launchInstaller,
 *   onState?: (state: any) => void,
 *   onCudaReady?: (runtimeDir: string, state: any) => void,
 *   onInstalling?: (installer: string) => void,
 *   now?: () => number,
 * }} options
 */
export function createRuntimeManager({
  dataDir, env = process.env, localVersion = '0.5.0', log: givenLog, detect = detectGpu, ensure = ensureCudaRuntime,
  check = checkUpdate, downloadUpdateFn = downloadUpdate, launch = launchInstaller,
  onState = () => {}, onCudaReady = () => {}, onInstalling = () => {}, now = () => Date.now(),
  appliedRuntimeDir = null,
}) {
  const config = runtimeConfig({ env, dataDir });
  const log = givenLog ?? createRuntimeLog({ dir: join(dataDir, 'logs') });
  const kept = readState(dataDir);
  const local = versionCodeOf(localVersion);

  const state = {
    phase: /** @type {'starting' | 'ready'} */ ('starting'),
    version: { version: localVersion, versionCode: local },
    base: { lanDebug: config.lanDebug, url: config.activeBase },
    gpu: /** @type {any} */ (null),
    devices: /** @type {any[]} */ ([]),
    manual: { required: false, chosen: null, devices: /** @type {any[]} */ ([]) },
    cuda: {
      status: /** @type {'idle' | 'checking' | 'downloading' | 'ready' | 'unavailable'} */ ('idle'),
      progress: 0, received: 0, total: 0, package: /** @type {string | null} */ (null),
      reason: /** @type {string | null} */ (null), detail: '', runtimeDir: /** @type {string | null} */ (null), cached: false,
    },
    backend: /** @type {'cuda' | 'dml' | 'cpu'} */ ('cpu'),
    backendLabel: 'CPU',
    update: {
      status: /** @type {'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'failed'} */ ('idle'),
      manifest: /** @type {any} */ (null), progress: 0, error: /** @type {string | null} */ (null),
      gate: /** @type {'none' | 'optional' | 'forced'} */ ('none'), installer: /** @type {string | null} */ (null),
      skipped: kept.skippedVersion ?? null, checkedAt: /** @type {number | null} */ (null),
    },
    notice: /** @type {string | null} */ (null),
  };

  const persist = () => {
    try {
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(join(dataDir, STATE_FILE), `${JSON.stringify({
        lastBackend: state.backend,
        cudaRuntimeDir: state.cuda.runtimeDir,
        cudaGpuArch: state.cuda.runtimeDir ? state.gpu?.gpuArch ?? null : null,
        skippedVersion: state.update.skipped,
        checkedAt: state.update.checkedAt,
      }, null, 2)}\n`);
    } catch { /* the next run starts fresh */ }
  };

  /** @type {any} */
  let telling = 0;
  const emit = () => {
    telling = 0;
    try { onState(snapshot()); } catch { /* the page may be closing */ }
    persist();
  };
  /** Progress arrives per chunk; the page needs a few dozen updates, not thousands. */
  const emitProgress = () => {
    if (telling) return;
    telling = setTimeout(emit, 250);
  };

  /** A plain copy for the page and the IPC boundary. */
  function snapshot() {
    return {
      phase: state.phase,
      version: { ...state.version },
      base: { ...state.base },
      gpu: state.gpu ? { ...state.gpu } : null,
      devices: state.devices.map((one) => ({ ...one })),
      manual: { ...state.manual, devices: state.manual.devices.map((one) => ({ ...one })) },
      cuda: { ...state.cuda },
      backend: state.backend,
      backendLabel: state.backendLabel,
      update: { ...state.update, manifest: state.update.manifest ? { ...state.update.manifest } : null },
      notice: state.notice,
    };
  }

  const say = (/** @type {string} */ backend, /** @type {string} */ label) => {
    state.backend = /** @type {any} */ (backend);
    state.backendLabel = label;
  };

  /**
   * Apply a CUDA result: `cuda` is used; anything else is the middle tier (the requirements' DML, carried by the
   * engine's Vulkan backend) unless the engine has no middle tier at all, which a start will show as CPU.
   */
  function applyCuda(result) {
    if (result?.needsManual) {
      state.manual = { required: true, chosen: null, devices: result.devices ?? [] };
      state.cuda = { ...state.cuda, status: 'unavailable', reason: 'arch-unknown', detail: 'The card\'s architecture could not be read.' };
      say('dml', 'DML (Vulkan)');
      emit();
      return;
    }
    if (result?.backend === 'cuda') {
      state.cuda = {
        ...state.cuda, status: 'ready', progress: 100, package: result.package, reason: null, detail: '',
        runtimeDir: result.runtimeDir, cached: result.cached === true,
      };
      state.manual = { ...state.manual, required: false, chosen: state.gpu?.gpuArch ?? null };
      say('cuda', 'CUDA');
      log.info('backend.chosen', { backend: 'cuda', runtimeDir: result.runtimeDir, cached: result.cached === true });
      emit();
      /* a runtime already applied before the window opened needs no restart */
      if (String(result.runtimeDir) !== String(appliedRuntimeDir ?? '')) onCudaReady(String(result.runtimeDir), snapshot());
      return;
    }
    state.cuda = {
      ...state.cuda, status: 'unavailable', progress: 0, reason: result?.reason ?? 'unavailable',
      detail: result?.detail ?? '', runtimeDir: null, package: null,
    };
    say('dml', 'DML (Vulkan)');
    log.info('backend.chosen', { backend: 'dml', reason: state.cuda.reason, detail: state.cuda.detail });
    emit();
  }

  /** The CUDA step, from a card already read (or a manual choice). */
  async function runCuda(/** @type {any} */ gpu, /** @type {import('./gpu.mjs').GpuInfo[]} */ devices, /** @type {string | null} */ manualArch) {
    state.cuda = { ...state.cuda, status: 'checking', progress: 0, received: 0, total: 0, reason: null, detail: '' };
    emit();
    const result = await ensure({
      config, gpu, devices, manualArch, log,
      onProgress: (/** @type {number} */ received, /** @type {number} */ total) => {
        state.cuda = { ...state.cuda, status: 'downloading', progress: total ? Math.min(100, Math.round((received / total) * 100)) : 0, received, total };
        emitProgress();
      },
    }).catch((error) => ({ backend: 'dml', reason: /** @type {any} */ (error)?.code ?? 'cuda-failed', detail: /** @type {any} */ (error)?.message ?? String(error) }));
    applyCuda(result);
  }

  let starting = null;
  /**
   * Begin: the card, then CUDA in the background, and the first update check after the window has opened.
   * Resolves when the card query and the CUDA decision are done (the download may still be running in `runCuda`).
   */
  function start() {
    starting ??= (async () => {
      const found = await detect({ timeoutMs: 15_000 }).catch(() => null);
      if (found) {
        state.gpu = found.gpu;
        state.devices = found.devices;
        log.info('gpu.enumerated', {
          source: found.source, vendor: found.gpu.vendor, name: found.gpu.name, driver: found.gpu.driverVersion,
          gpuArch: found.gpu.gpuArch, memoryGb: found.gpu.memoryGb,
          devices: found.devices.map((one) => `${one.vendor}:${one.name}`),
        });
      } else {
        state.gpu = { vendor: 'unknown', name: '未知显卡', driverVersion: '', gpuArch: null, memoryGb: null };
        log.warn('gpu.unreadable', {});
      }
      emit();
      await runCuda(state.gpu, state.devices, state.manual.chosen);
      state.phase = 'ready';
      emit();
      void checkNow();
    })();
    return starting;
  }

  /** The person chose an architecture in the manual dialog. */
  async function chooseArch(/** @type {string} */ arch) {
    const chosen = manualGpu(arch);
    if (!chosen) return { ok: false, error: 'unknown-arch' };
    state.manual = { ...state.manual, required: false, chosen: chosen.gpuArch };
    state.gpu = { ...chosen, memoryGb: state.gpu?.memoryGb ?? null };
    log.info('gpu.manual', { arch: chosen.gpuArch });
    emit();
    await runCuda(state.gpu, state.devices, chosen.gpuArch);
    return { ok: true, state: snapshot() };
  }

  /** Ask the card again (the status card's "重新探测"), then run the CUDA step once more. */
  async function probeNow() {
    state.manual = { ...state.manual, required: false };
    const found = await detect({ timeoutMs: 15_000 }).catch(() => null);
    if (found) {
      state.gpu = found.gpu;
      state.devices = found.devices;
      log.info('gpu.enumerated', { source: found.source, vendor: found.gpu.vendor, name: found.gpu.name, gpuArch: found.gpu.gpuArch });
    }
    emit();
    await runCuda(state.gpu, state.devices, state.manual.chosen);
    return snapshot();
  }

  /** The update check, as a value; a failure leaves `update.error` and never stops the app. */
  async function checkNow() {
    if (['checking', 'downloading', 'ready'].includes(state.update.status)) return snapshot();
    state.update = { ...state.update, status: 'checking', error: null };
    emit();
    const result = await check({ config, local, log });
    state.update = {
      ...state.update, checkedAt: now(),
      status: result.error ? 'failed' : result.hasUpdate ? 'available' : 'none',
      manifest: result.manifest ?? null, gate: result.hasUpdate ? result.gate : 'none',
      error: result.error, ...(result.hasUpdate && result.manifest && result.manifest.versionCode === state.update.skipped ? { status: 'none' } : {}),
    };
    emit();
    return snapshot();
  }

  /** The person chose to update: download and check the installer. */
  async function downloadNow() {
    const manifest = state.update.manifest;
    if (!manifest || !['available', 'failed'].includes(state.update.status)) return { ok: false, error: 'not-available' };
    state.update = { ...state.update, status: 'downloading', progress: 0, error: null, installer: null, gate: manifest.forceUpdate ? 'forced' : 'optional' };
    emit();
    try {
      const installer = await downloadUpdateFn({
        config, manifest, log,
        onProgress: (/** @type {number} */ received, /** @type {number} */ total) => {
          state.update = { ...state.update, progress: total ? Math.min(100, Math.round((received / total) * 100)) : 0 };
          emitProgress();
        },
      });
      state.update = { ...state.update, status: 'ready', progress: 100, installer };
      log.info('update.ready', { installer: installer.split(/[\\/]/).pop() });
      emit();
      return { ok: true, installer };
    } catch (error) {
      state.update = { ...state.update, status: 'failed', error: /** @type {any} */ (error)?.code ?? 'download-failed' };
      log.error('update.download-failed', { code: state.update.error, message: /** @type {any} */ (error)?.message ?? String(error) });
      emit();
      return { ok: false, error: state.update.error };
    }
  }

  /** Launch the verified installer. A forced update takes the app down with it; an offered one waits for a restart. */
  function installNow() {
    if (state.update.status !== 'ready' || !state.update.installer) return { ok: false, error: 'not-ready' };
    const result = launch(state.update.installer);
    log.info('update.launch', { ok: result.ok, error: result.error ?? null });
    if (result.ok && state.update.gate === 'forced') {
      try { onInstalling(String(state.update.installer)); } catch { /* the caller quits */ }
    }
    return result;
  }

  /** Put an offered version off; it is not shown again until the app starts anew. */
  function skipNow() {
    if (state.update.gate === 'forced') return { ok: false, error: 'forced' };
    state.update = { ...state.update, skipped: state.update.manifest?.versionCode ?? null, status: 'none' };
    emit();
    return { ok: true };
  }

  /** The environment the engine and Studio get: a downloaded runtime, when one is in use. */
  function envFor(/** @type {NodeJS.ProcessEnv} */ base) {
    const dir = state.cuda.runtimeDir;
    return dir && state.backend === 'cuda' ? withCudaRuntime(base, dir) : { ...base };
  }

  /** A runtime the last run used, applied before the window opens (the check that it still works runs after). */
  function cachedRuntimeDir() {
    const dir = String(kept.cudaRuntimeDir ?? '');
    if (!dir) return null;
    const exe = process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli';
    return existsSync(join(dir, exe)) ? dir : null;
  }

  function exportDiagnostics(/** @type {string} */ to) {
    return log.exportDiagnostics({
      to,
      facts: { state: snapshot(), config: { lanDebug: config.lanDebug, base: config.activeBase, cacheRoot: config.cacheRoot, updateDir: config.updateDir } },
    });
  }

  const scheduler = scheduleUpdateChecks({ check: async () => { await checkNow(); } });

  return {
    config, log, state,
    start, chooseArch, checkNow, downloadNow, installNow, skipNow, probeNow,
    envFor, cachedRuntimeDir, snapshot, exportDiagnostics,
    dispose() { scheduler.stop(); if (telling) clearTimeout(telling); },
  };
}
