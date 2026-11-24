/**
 * The windows the app has open, kept in one place (W1): the main one, whose tabs share one page at a time, and the
 * stage window the picture is watched in (W2). Closing the main window takes the others with it and ends the app;
 * closing any other window leaves the rest as they are. Pure, so it is tested without Electron (window-registry.test.mjs).
 */

/** The main window's id: the one whose tabs are the app. */
export const MAIN_WINDOW = 'main';

/** The stage window's id: one per project it shows. */
export const stageWindowId = (projectId) => `stage:${projectId}`;

/** A satellite window's id (P3): one per project and panel (mixer, scopes, library). */
export const satelliteWindowId = (projectId, panel) => `satellite:${panel}:${projectId}`;

/** A set of the windows open, by id. */
export function createWindowRegistry() {
  /** @type {Map<string, { id: string, kind: 'main' | 'stage' | 'satellite', window: unknown }>} */
  const entries = new Map();
  return {
    add(entry) { entries.set(entry.id, entry); return entry; },
    remove(id) { entries.delete(id); },
    get(id) { return entries.get(id) ?? null; },
    list() { return [...entries.values()]; },
    /** the entry of this kind (the stage window: the only one), or null */
    ofKind(kind) { return [...entries.values()].find((entry) => entry.kind === kind) ?? null; },
  };
}

/**
 * What closing one window does to the others: which are closed with it, and whether the app ends. Closing the main
 * window closes every other one and quits; closing any other window asks nothing of the rest.
 * @param {Array<{ id: string, kind: 'main' | 'stage' | 'satellite' }>} entries
 * @param {string} closingId
 */
export function windowsToCloseOnClose(entries, closingId) {
  const closing = entries.find((entry) => entry.id === closingId);
  if (!closing) return { quit: false, close: [] };
  const others = entries.filter((entry) => entry.id !== closingId).map((entry) => entry.id);
  return closing.kind === 'main' ? { quit: true, close: others } : { quit: false, close: [] };
}
