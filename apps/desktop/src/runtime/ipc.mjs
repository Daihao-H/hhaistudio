// @ts-check
/**
 * The IPC boundary of the runtime channel (D-09): one state channel the page listens to, and the actions the status
 * card and the update dialog ask for. Every call is checked to come from the window's own page; a call from anywhere
 * else is refused without a word.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
/** The channel the page listens to; the state is its payload. */
export const RUNTIME_STATE = 'desktop:runtime:changed';
/** The work order's progress channel: a small payload the renderer's updater store listens to. */
export const UPDATER_PROGRESS = 'updater:progress';

/**
 * The `updater:progress` payload for a snapshot (the work order's shape: percent / downloaded / total / version).
 * @param {{ update: { status: string, progress: number, manifest: any, error: string | null }, version: { version: string } }} snapshot
 */
export function updateProgressOf(snapshot) {
  const said = snapshot.update;
  const percent = Math.max(0, Math.min(100, Number(said.progress) || 0));
  const total = said.manifest?.size ?? 0;
  return {
    status: said.status,
    percent,
    downloaded: Math.round((total * percent) / 100),
    total,
    version: said.manifest?.latestVersion ?? null,
    currentVersion: snapshot.version?.version ?? null,
    error: said.error,
  };
}

/**
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   runtime: ReturnType<typeof import('./manager.mjs').createRuntimeManager>,
 *   trusted: (event: import('electron').IpcMainInvokeEvent | import('electron').IpcMainEvent) => boolean,
 *   openPath?: (path: string) => Promise<string>,
 *   exportDir?: string,
 * }} options
 */
export function registerRuntimeIpc({ ipcMain, runtime, trusted, openPath = async () => '', exportDir }) {
  const refuse = () => { throw new Error('not the window\'s page'); };
  const handle = (/** @type {string} */ channel, /** @type {(event: any, ...args: any[]) => any} */ run) => {
    ipcMain.handle(channel, (event, ...args) => (trusted(event) ? run(event, ...args) : refuse()));
  };

  handle('desktop:runtime:state', () => runtime.snapshot());
  handle('desktop:runtime:probe', () => runtime.probeNow());
  handle('desktop:runtime:choose-arch', (_event, arch) => runtime.chooseArch(String(arch ?? '')));
  handle('desktop:runtime:check-update', () => runtime.checkNow());
  handle('desktop:runtime:download-update', () => runtime.downloadNow());
  handle('desktop:runtime:install-update', () => runtime.installNow());
  handle('desktop:runtime:skip-update', () => runtime.skipNow());
  /* the work order's names (updater:*) beside the channels above: the same actions with the shape that order asks
     for; `updater:progress` is broadcast by main.mjs on every state change (updateProgressOf) */
  handle('updater:check', async () => {
    const next = await runtime.checkNow();
    return {
      hasUpdate: next.update.status === 'available',
      currentVersion: next.version.version,
      latestVersion: next.update.manifest?.latestVersion ?? null,
      releaseNote: next.update.manifest?.releaseNote ?? '',
      forceUpdate: next.update.manifest?.forceUpdate === true,
      error: next.update.error,
    };
  });
  handle('updater:download', () => runtime.downloadNow());
  handle('updater:install', () => runtime.installNow());
  handle('desktop:runtime:export-diagnostics', () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const to = `${String(exportDir ?? runtime.config.dataDir).replace(/[\\/]+$/, '')}/logs/diagnostics-${stamp}.txt`;
    return { ok: true, path: runtime.exportDiagnostics(to) };
  });
  handle('desktop:runtime:open-folder', async (_event, which) => {
    const folder = which === 'updates' ? runtime.config.updateDir : runtime.config.cacheRoot;
    const error = await openPath(folder);
    return { ok: !error, path: folder, error: error || null };
  });

  return { channel: RUNTIME_STATE };
}
