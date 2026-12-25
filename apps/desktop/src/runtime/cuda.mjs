// @ts-check
/**
 * The CUDA runtime, installed beside the app by its own installer (0.6.0).
 *
 * Nothing is downloaded any more. A standalone NSIS installer writes a whole engine (its exe, its ggml backends, the
 * CUDA runtime DLLs) into `%LOCALAPPDATA%\HHAIStudio\cuda\<arch>` and drops a `cuda.json` there. At start this module
 * finds that folder, asks the engine for its backends, and only an engine that answers `cuda` is used; anything else
 * is a logged fallback to the middle tier and then the CPU, never a crash.
 *
 * `HHAI_AUDIOCPP_DIR` points at the folder: nothing is written into the installation folder.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { engineFilesIn } from './extract.mjs';

/** What the installer leaves beside the engine: which architecture it is, and which files it carries. */
export const META_FILE = 'cuda.json';
/** The architecture the first installer ships; `%LOCALAPPDATA%\HHAIStudio\cuda\sm86`. */
export const DEFAULT_ARCH = 'sm86';

/** `sm86` for `8.6`. */
export const archDirOf = (/** @type {string} */ gpuArch) => `sm${String(gpuArch).replace(/\./g, '')}`;

/** The cuda.json a folder holds, or null. @param {string} dir */
export function readCudaMeta(dir) {
  try {
    const said = JSON.parse(readFileSync(join(dir, META_FILE), 'utf8'));
    return said && typeof said === 'object' ? said : null;
  } catch {
    return null;
  }
}

/**
 * The installed runtime for this card under `root`, or null: a `cuda.json`, and the engine it names.
 * A folder without the marker is not taken — a half-copied folder would only fail later, inside a run.
 * @param {{ root: string, gpuArch?: string | null, fallbackArch?: string }} options
 * @returns {{ dir: string, arch: string, meta: Record<string, any> } | null}
 */
export function locateCudaRuntime({ root, gpuArch = null, fallbackArch = DEFAULT_ARCH }) {
  const wanted = gpuArch ? archDirOf(gpuArch) : fallbackArch;
  for (const arch of [wanted, fallbackArch]) {
    const dir = join(String(root), arch);
    const meta = readCudaMeta(dir);
    if (!meta) continue;
    const files = engineFilesIn(dir, { platform: 'win32' });
    const engine = typeof meta.engine === 'string' && meta.engine ? join(dir, meta.engine) : files.exe;
    if (!existsSync(engine)) continue;
    return { dir, arch, meta };
  }
  return null;
}

/**
 * Ask the engine to enumerate real backend devices: `--list-devices` actually loads `ggml-cuda.dll` and only
 * prints a `CUDA:<n>` device line when a CUDA device can be initialized on this card and driver. `--version` alone
 * only proves CUDA was compiled in, which reports false positives on wrong-arch or old-driver machines.
 */
export function probeRuntime(dir, { timeoutMs = 15_000, run = runProgram } = {}) {
  const files = engineFilesIn(dir, { platform: 'win32' });
  if (!existsSync(files.exe)) return Promise.resolve({ ok: false, reason: 'engine-missing', said: '' });
  return run(files.exe, ['--list-devices'], timeoutMs).then((said) => {
    if (said === null) return { ok: false, reason: 'probe-failed', said: '' };
    const device = String(said).split(/\r?\n/).find((line) => /^\s*CUDA:\d+\s/.test(line));
    if (!device) return { ok: false, reason: 'cuda-not-reported', said: String(said).slice(0, 300) };
    return { ok: true, reason: null, said: device.trim() };
  });
}

/** Run a program, giving its combined words; null when it cannot run in time. */
function runProgram(program, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(program, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      resolve(error && !stdout && !stderr ? null : `${stdout ?? ''}\n${stderr ?? ''}`);
    });
  });
}

/**
 * The environment that makes the engine use an installed runtime: its folder is the engine, and its DLLs come first
 * on the PATH.
 * @param {NodeJS.ProcessEnv} env @param {string} runtimeDir
 */
export function withCudaRuntime(env, runtimeDir) {
  const sep = process.platform === 'win32' ? ';' : ':';
  const next = { ...env };
  next.HHAI_AUDIOCPP_DIR = runtimeDir;
  next.HHAI_CUDA_RUNTIME_DIR = runtimeDir;
  next.PATH = [runtimeDir, next.PATH ?? next.Path ?? ''].filter(Boolean).join(sep);
  delete next.Path;
  return next;
}
