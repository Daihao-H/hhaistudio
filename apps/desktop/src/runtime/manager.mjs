// @ts-check
/**
 * The runtime channel's one state machine (D-07/D-08/D-09): the card, which backend is in use, and which CUDA runtime
 * was found. The main process owns it; the page reads `snapshot()` and is told of every change.
 *
 * Nothing here is fetched: the CUDA runtime is installed by its own installer into `config.cudaRoot`, and this module
 * only finds it and asks the engine whether it answers `cuda`. A runtime that lands after the window opened is applied
 * by restarting Studio (the caller passes `onCudaReady`), which is why the engine's environment is only ever built
 * from `envFor`.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runtimeConfig } from './config.mjs';
import { locateCudaRuntime, probeRuntime, withCudaRuntime } from './cuda.mjs';
import { detectGpu, manualGpu } from './gpu.mjs';
import { createRuntimeLog } from './log.mjs';

/** Where the last run's choices are kept (which runtime worked, and which folder the person chose). */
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
 *   locate?: typeof locateCudaRuntime,
 *   probe?: typeof probeRuntime,
 *   onState?: (state: any) => void,
 *   onCudaReady?: (runtimeDir: string, state: any) => void,
 *   appliedRuntimeDir?: string | null,
 * }} options
 */
export function createRuntimeManager({
  dataDir, env = process.env, localVersion = '0.6.0', log: givenLog, detect = detectGpu,
  locate = locateCudaRuntime, probe = probeRuntime,
  onState = () => {}, onCudaReady = () => {}, appliedRuntimeDir = null,
}) {
  let config = runtimeConfig({ env, dataDir });
  /* 设置里指定过目录就先用它（记在 runtime-state.json 的 cudaDir），否则用 config 的默认目录 */
  const kept = readState(dataDir);
  if (typeof kept.cudaDir === 'string' && kept.cudaDir.trim()) config = { ...config, cudaRoot: kept.cudaDir.trim() };
  let appliedDir = appliedRuntimeDir ? String(appliedRuntimeDir) : '';
  const log = givenLog ?? createRuntimeLog({ dir: join(dataDir, 'logs') });

  const state = {
    phase: /** @type {'starting' | 'ready'} */ ('starting'),
    version: { version: localVersion },
    gpu: /** @type {any} */ (null),
    devices: /** @type {any[]} */ ([]),
    manual: { required: false, chosen: null, devices: /** @type {any[]} */ ([]) },
    cuda: {
      status: /** @type {'idle' | 'checking' | 'ready' | 'unavailable'} */ ('idle'),
      progress: 0, received: 0, total: 0, package: /** @type {string | null} */ (null),
      reason: /** @type {string | null} */ (null), detail: '', runtimeDir: /** @type {string | null} */ (null), cached: false,
    },
    backend: /** @type {'cuda' | 'dml' | 'cpu'} */ ('cpu'),
    backendLabel: 'CPU',
    notice: /** @type {string | null} */ (null),
  };

  const persist = () => {
    try {
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(join(dataDir, STATE_FILE), `${JSON.stringify({
        lastBackend: state.backend,
        cudaRuntimeDir: state.cuda.runtimeDir,
        cudaGpuArch: state.cuda.runtimeDir ? state.gpu?.gpuArch ?? null : null,
        cudaDir: config.cudaRoot,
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

  /** A plain copy for the page and the IPC boundary. */
  function snapshot() {
    return {
      phase: state.phase,
      version: { ...state.version },
      gpu: state.gpu ? { ...state.gpu } : null,
      devices: state.devices.map((one) => ({ ...one })),
      manual: { ...state.manual, devices: state.manual.devices.map((one) => ({ ...one })) },
      cuda: { ...state.cuda },
      backend: state.backend,
      backendLabel: state.backendLabel,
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
   * @param {{ backend?: string, runtimeDir?: string, package?: string | null, cached?: boolean, said?: string, reason?: string, detail?: string }} result
   */
  function applyCuda(result) {
    if (result?.backend === 'cuda') {
      state.cuda = {
        ...state.cuda, status: 'ready', progress: 100, package: result.package ?? null, reason: null, detail: '',
        runtimeDir: result.runtimeDir ?? null, cached: result.cached === true,
      };
      state.manual = { ...state.manual, required: false, chosen: state.gpu?.gpuArch ?? null };
      say('cuda', 'CUDA');
      log.info('backend.chosen', { backend: 'cuda', runtimeDir: result.runtimeDir, arch: result.package });
      emit();
      /* a runtime already applied before the window opened needs no restart; remember what was applied so a later
         probeNow() (or settings re-check) never asks for the same runtime to restart Studio again */
      if (String(result.runtimeDir) !== appliedDir) {
        appliedDir = String(result.runtimeDir);
        onCudaReady(String(result.runtimeDir), snapshot());
      }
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

  /** The CUDA step: find the installed runtime for this card, then ask its engine. Never downloads. */
  async function runCuda(/** @type {any} */ gpu) {
    state.cuda = { ...state.cuda, status: 'checking', progress: 0, received: 0, total: 0, reason: null, detail: '' };
    emit();
    const found = locate({ root: config.cudaRoot, gpuArch: gpu?.gpuArch ?? state.manual.chosen ?? null });
    if (!found) {
      applyCuda({
        backend: 'dml', reason: 'cuda-missing',
        detail: `没有找到已安装的 CUDA 运行时（${config.cudaRoot}）。安装一次 HHAIStudio CUDA Runtime 再启动，就会用上它。`,
      });
      return;
    }
    const tried = await probe(found.dir).catch((error) => ({ ok: false, reason: /** @type {any} */ (error)?.code ?? 'probe-failed', said: '' }));
    if (!tried.ok) {
      applyCuda({ backend: 'dml', reason: 'init-failed', detail: `CUDA 运行时在 ${found.dir}，但引擎没能用 CUDA 启动（${tried.reason}）。` });
      return;
    }
    applyCuda({ backend: 'cuda', runtimeDir: found.dir, package: found.arch, cached: true, said: tried.said });
  }

  let starting = null;
  /** Begin: the card, then the CUDA runtime it can use. Resolves when both are decided. */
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
      await runCuda(state.gpu);
      state.phase = 'ready';
      emit();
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
    await runCuda(state.gpu);
    return { ok: true, state: snapshot() };
  }

  /** Ask the card again (the status card's "重新探测"), then find the runtime once more. */
  async function probeNow() {
    state.manual = { ...state.manual, required: false };
    const found = await detect({ timeoutMs: 15_000 }).catch(() => null);
    if (found) {
      state.gpu = found.gpu;
      state.devices = found.devices;
      log.info('gpu.enumerated', { source: found.source, vendor: found.gpu.vendor, name: found.gpu.name, gpuArch: found.gpu.gpuArch });
    }
    emit();
    await runCuda(state.gpu);
    return snapshot();
  }

  /** 设置里手工指定 CUDA 目录（必须是文件夹）：下一次探测用它。 */
  function setCudaDir(/** @type {string} */ dir) {
    const folder = String(dir ?? '').trim();
    if (!folder) return { ok: false, error: 'empty' };
    if (!existsSync(folder)) return { ok: false, error: 'missing' };
    config = { ...config, cudaRoot: folder };
    persist();
    return { ok: true, path: folder };
  }

  /** The environment the engine and Studio get: an installed runtime, when one is in use. */
  function envFor(/** @type {NodeJS.ProcessEnv} */ base) {
    const dir = state.cuda.runtimeDir;
    return dir && state.backend === 'cuda' ? withCudaRuntime(base, dir) : { ...base };
  }

  /** A runtime found before the window opens, so the first Studio run already uses it (the probe follows). */
  function cachedRuntimeDir() {
    const found = locate({ root: config.cudaRoot, gpuArch: kept.cudaGpuArch ?? null });
    return found ? found.dir : null;
  }

  function exportDiagnostics(/** @type {string} */ to) {
    return log.exportDiagnostics({
      to,
      facts: { state: snapshot(), config: { cudaRoot: config.cudaRoot, cacheRoot: config.cacheRoot, dataDir: config.dataDir } },
    });
  }

  return {
    config, log, state,
    start, chooseArch, probeNow, setCudaDir,
    envFor, cachedRuntimeDir, snapshot, exportDiagnostics,
    dispose() { if (telling) clearTimeout(telling); },
  };
}
