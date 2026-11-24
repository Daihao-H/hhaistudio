// @ts-check
/**
 * The IPC boundary of the runtime channel: one state channel the page listens to, and the actions the status card
 * asks for. Every call is checked to come from the window's own page; a call from anywhere else is refused without a
 * word.
 *
 * There is no update IPC: updates are no longer checked, downloaded or installed from inside the app.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
/** The channel the page listens to; the state is its payload. */
export const RUNTIME_STATE = 'desktop:runtime:changed';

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
  handle('desktop:runtime:set-cuda-dir', (_event, dir) => runtime.setCudaDir(String(dir ?? '')));
  handle('desktop:runtime:export-diagnostics', () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const to = `${String(exportDir ?? runtime.config.dataDir).replace(/[\\/]+$/, '')}/logs/diagnostics-${stamp}.txt`;
    return { ok: true, path: runtime.exportDiagnostics(to) };
  });
  handle('desktop:runtime:open-folder', async (_event, which) => {
    const folder = which === 'cuda' ? runtime.config.cudaRoot : runtime.config.cacheRoot;
    const error = await openPath(folder);
    return { ok: !error, path: folder, error: error || null };
  });

  return { channel: RUNTIME_STATE };
}
