// @ts-check
/**
 * The runtime channel's own log (D-10): one JSON line per event, in `runtime.log` beside the app's `studio.log`,
 * covering everything B.3 asks for — GPU enumeration, manifest fetch, matched package, download milestones, hash
 * results, extraction, backend fallbacks, update checks and the installer launch. Nothing here writes a URL with
 * credentials or a feed's message: addresses are recorded as their host and file name.
 *
 * A small ring buffer keeps the latest lines in memory, so the diagnostics page can show them without reading the
 * disk, and `exportDiagnostics` writes everything (from the file) into one readable text file.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The most lines kept in memory (the file itself is never trimmed here). */
export const KEEP = 2000;
/** The levels, lowest first. */
export const LEVELS = /** @type {const} */ (['info', 'warn', 'error']);

/** A URL as a log may name it: its host and file, never its query. @param {unknown} value */
export function safeUrl(value) {
  const text = String(value ?? '');
  try {
    const url = new URL(text);
    return `${url.origin}${url.pathname}`;
  } catch {
    return text.replace(/[?#].*$/, '');
  }
}

/**
 * The runtime log. `dir` is created when missing; a log that cannot be written still keeps its memory copy (a disk
 * that is full must not stop a download from reporting why).
 * @param {{ dir: string, file?: string, keep?: number, now?: () => Date }} options
 */
export function createRuntimeLog({ dir, file = 'runtime.log', keep = KEEP, now = () => new Date() }) {
  const at = join(dir, file);
  try { mkdirSync(dir, { recursive: true }); } catch { /* the memory copy still works */ }
  /** @type {{ at: string, level: string, event: string, fields: Record<string, unknown> }[]} */
  const kept = [];

  /**
   * One line: `event` is a short stable name (`gpu.enumerated`, `download.started`), `fields` its values.
   * @param {'info' | 'warn' | 'error'} level @param {string} event @param {Record<string, unknown>} [fields]
   */
  function write(level, event, fields = {}) {
    const entry = { at: now().toISOString(), level, event, fields };
    kept.push(entry);
    if (kept.length > keep) kept.splice(0, kept.length - keep);
    try { appendFileSync(at, `${JSON.stringify(entry)}\n`); } catch { /* the memory copy is what the page shows */ }
    return entry;
  }

  return {
    at,
    info: (/** @type {string} */ event, /** @type {Record<string, unknown>} */ fields) => write('info', event, fields),
    warn: (/** @type {string} */ event, /** @type {Record<string, unknown>} */ fields) => write('warn', event, fields),
    error: (/** @type {string} */ event, /** @type {Record<string, unknown>} */ fields) => write('error', event, fields),
    write,
    /** The latest entries in memory, oldest first, filtered by level and time. */
    read({ level = 'info', since = null, limit = 500 } = {}) {
      const from = LEVELS.indexOf(/** @type {any} */ (level));
      return kept
        .filter((entry) => LEVELS.indexOf(/** @type {any} */ (entry.level)) >= from)
        .filter((entry) => !since || Date.parse(entry.at) >= since)
        .slice(-limit);
    },
    /** Every line on disk, oldest first; the memory copy when the file cannot be read. */
    all() {
      try {
        if (existsSync(at)) {
          return readFileSync(at, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => {
            try { return JSON.parse(line); } catch { return { at: '', level: 'info', event: 'unreadable', fields: { line } }; }
          });
        }
      } catch { /* the memory copy */ }
      return [...kept];
    },
    /**
     * Write one readable text file with every line and the machine's facts a support person needs.
     * @param {{ to: string, facts?: Record<string, unknown> }} options
     */
    exportDiagnostics({ to, facts = {} }) {
      const lines = [
        `HHAIStudio runtime diagnostics`,
        `exported at: ${now().toISOString()}`,
        `facts: ${JSON.stringify(facts, null, 2)}`,
        '',
        ...this.all().map((entry) => `${entry.at} ${String(entry.level).toUpperCase()} ${entry.event} ${JSON.stringify(entry.fields)}`),
        '',
      ];
      mkdirSync(join(to, '..'), { recursive: true });
      writeFileSync(to, lines.join('\n'), 'utf8');
      return to;
    },
  };
}
