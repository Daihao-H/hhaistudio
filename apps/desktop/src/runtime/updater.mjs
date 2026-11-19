// @ts-check
/**
 * Software updates, over the same static server as the CUDA archives (D-08).
 *
 * The check runs in the background and never blocks a start (UPD-06). `versionCode` decides what is newer;
 * `forceUpdate` decides whether the person may keep working (UPD-01/02). The installer is downloaded through the
 * same resume/checksum code as the CUDA archive, and only a verified file is launched (UPD-05). A download that
 * cannot start for want of disk is refused before it starts (UPD-07).
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { commitDownload, downloadWithResume } from './downloader.mjs';
import { ensureSpace } from './disk.mjs';
import { verifySha256 } from './hash.mjs';
import { fetchUpdateManifest } from './manifest.mjs';
import { safeUrl } from './log.mjs';

/** How often the app looks again while it stays open. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * A version as an integer the manifest's `versionCode` is compared with: 0.5.0 → 500, 1.2.3 → 10203. A pre-release
 * suffix is ignored (the manifest carries the integer itself).
 * @param {unknown} version
 */
export function versionCodeOf(version) {
  const found = String(version ?? '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!found) return 0;
  return Number(found[1]) * 10_000 + Number(found[2]) * 100 + Number(found[3] ?? 0);
}

/**
 * What an update manifest means for this copy: nothing, an offer, or a gate.
 * @param {number} localCode @param {{ versionCode: number, forceUpdate: boolean }} manifest
 * @returns {{ hasUpdate: boolean, gate: 'none' | 'optional' | 'forced' }}
 */
export function updateDecision(localCode, manifest) {
  if (!(manifest.versionCode > localCode)) return { hasUpdate: false, gate: 'none' };
  return { hasUpdate: true, gate: manifest.forceUpdate ? 'forced' : 'optional' };
}

/**
 * Ask the update manifest what is newer. A failure is a value (`error`), not a thrown error: the window stays open.
 * @param {{ config: any, local: number, fetch?: typeof fetch, log?: any }} options
 */
export async function checkUpdate({ config, local, fetch: fetchImpl = fetch, log = { info() {}, warn() {}, error() {} } }) {
  try {
    const manifest = await fetchUpdateManifest(config.updateManifestUrl, { fetch: fetchImpl });
    const decision = updateDecision(local, manifest);
    log.info('update.checked', {
      url: safeUrl(config.updateManifestUrl), local, remote: manifest.versionCode, latest: manifest.latestVersion,
      hasUpdate: decision.hasUpdate, gate: decision.gate,
    });
    return { ...decision, manifest, error: null };
  } catch (error) {
    const said = /** @type {any} */ (error);
    log.warn('update.check-failed', { url: safeUrl(config.updateManifestUrl), code: said?.code ?? 'unknown', message: said?.message ?? String(error) });
    return { hasUpdate: false, gate: /** @type {const} */ ('none'), manifest: null, error: said?.code ?? 'update-check-failed' };
  }
}

/** The installer's file name: the manifest URL's last part, kept as it is. @param {{ downloadUrl: string }} manifest */
export const installerName = (manifest) => basename(new URL(manifest.downloadUrl, 'http://localhost').pathname) || 'HHAIStudio-setup.exe';

/**
 * Download the installer, check it, and only then turn it into the file that may be launched.
 * @param {{ config: any, manifest: any, fetch?: typeof fetch, log?: any,
 *           onProgress?: (received: number, total: number) => void,
 *           download?: typeof downloadWithResume, verify?: typeof verifySha256 }} options
 */
export async function downloadUpdate({
  config, manifest, fetch: fetchImpl = fetch, log = { info() {}, warn() {}, error() {} },
  onProgress = () => {}, download = downloadWithResume, verify = verifySha256,
}) {
  const savePath = join(config.updateDir, installerName(manifest));
  const temp = `${savePath}.tmp`;
  try {
    ensureSpace(config.updateDir, manifest.size, config.updateReserveBytes);
  } catch (error) {
    const said = /** @type {any} */ (error);
    log.warn('update.no-space', { need: said?.needBytes ?? manifest.size, available: said?.availableBytes ?? null });
    throw Object.assign(new Error('There is not enough disk space for the update installer.'), { code: said?.code ?? 'no-space' });
  }
  await download(manifest.downloadUrl, savePath, {
    totalSize: manifest.size,
    onProgress,
    beforeRetry: async () => {
      const fresh = await fetchUpdateManifest(config.updateManifestUrl, { fetch: fetchImpl });
      return { url: fresh.downloadUrl, totalSize: fresh.size };
    },
  });
  if (!(await verify(temp, manifest.sha256))) {
    rmSync(temp, { force: true });
    log.warn('update.hash-mismatch', { expected: manifest.sha256, file: installerName(manifest) });
    throw Object.assign(new Error('The update installer did not match its checksum; it was deleted.'), { code: 'checksum' });
  }
  commitDownload(temp, savePath);
  log.info('update.downloaded', { file: installerName(manifest), size: manifest.size, sha256: manifest.sha256 });
  return savePath;
}

/**
 * Start the installer and leave it running on its own. The caller decides whether this process then quits (a forced
 * update) or says the update is ready for the next restart (an offered one).
 * @param {string} installerPath @param {{ spawn?: typeof spawn, exists?: (path: string) => boolean }} [options]
 */
export function launchInstaller(installerPath, { spawn: spawnImpl = spawn, exists = existsSync } = {}) {
  if (!exists(installerPath)) return { ok: false, error: 'installer-missing' };
  try {
    const child = spawnImpl(installerPath, [], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Look now, then every `everyMs` while the app stays open. `stop` ends it (the app quitting).
 * @param {{ check: () => Promise<unknown>, everyMs?: number, delayMs?: number }} options
 */
export function scheduleUpdateChecks({ check, everyMs = CHECK_EVERY_MS, delayMs = 5_000 }) {
  let timer = null;
  let stopped = false;
  const run = async () => {
    if (stopped) return;
    await check().catch(() => {});
    if (!stopped) timer = setTimeout(run, everyMs);
  };
  const startTimer = setTimeout(run, delayMs);
  return {
    stop() {
      stopped = true;
      clearTimeout(startTimer);
      if (timer) clearTimeout(timer);
    },
  };
}
