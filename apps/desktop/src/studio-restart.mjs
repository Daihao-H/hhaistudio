/**
 * How long the app waits before starting its Studio again after it stopped. A Studio that stops again and again at
 * once (a port taken, a project it cannot open) was started again every second, without end: each start loading
 * every tab again. Now the wait doubles each time it stops soon after starting, up to RESTART_MAX_MS; one that ran a
 * while (SETTLED_MS) starts again at once, as before. Reads no Electron module, so `node --test` can use it.
 */
export const RESTART_MS = 1000;
export const RESTART_MAX_MS = 60_000;
export const SETTLED_MS = 60_000;

/** The wait before the next start: `last`, the wait before this Studio started (0: none); `ran`, how long it ran (ms). */
export function restartDelay(last, ran) {
  if (ran >= SETTLED_MS || !last) return RESTART_MS;
  return Math.min(RESTART_MAX_MS, last * 2);
}

/**
 * Stop a running Studio child gracefully (it writes its history on `{ type: 'quit' }`), killing its process tree
 * if it overruns `quitWaitMs`.
 *
 * `stop(false)` is app quit: `isQuitting()` becomes true and stays true, so the exit handler does not start Studio again.
 * `stop(true)` is a restart (e.g. to switch Studio onto a newly ready CUDA runtime): `isQuitting()` stays false, so the
 * normal `onExit` path starts Studio again and reloads its open pages. Repeated calls share one stop; an app quit during
 * an in-flight restart flips `isQuitting()` so the exit is not followed by a restart.
 */
export function createStopController({ child, killTree, quitWaitMs = 10_000 }) {
  let quitting = false;
  let stopping = null;
  let lastForRestart = false;
  const killFallback = () => {
    try { killTree(child, lastForRestart); } catch { try { child.kill(); } catch { /* gone */ } }
  };
  const stop = (forRestart = false) => {
    lastForRestart = forRestart;
    if (!forRestart) quitting = true;
    if (stopping) return stopping;
    stopping = new Promise((done) => {
      if (child.pid == null) { done(undefined); return; }
      const timer = setTimeout(() => {
        killFallback();
        done(undefined);
      }, quitWaitMs);
      child.once('exit', () => { clearTimeout(timer); done(undefined); });
      try {
        child.postMessage({ type: 'quit', keepEngines: forRestart });
      } catch {
        clearTimeout(timer);
        killFallback();
        done(undefined);
      }
    });
    return stopping;
  };
  return { isQuitting: () => quitting, stop };
}
