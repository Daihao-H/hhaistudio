// @ts-check
/**
 * What the local models did, and why they did not: one line of JSON per run in the person's own folder
 * (`~/.hhai-studio/logs/local-models.log`), so that a person who says "it did not work" can be told what the engine
 * said without the engine's words ever reaching the screen.
 *
 * One line says: when, which task, which kind, which engine and model, what was asked (a summary, never the text
 * itself), how long it took, what it made, and the last words of the engine when it failed.
 *
 * The log is never a place a run depends on: a log that cannot be written must not break what is being made.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The folder the person's own things are kept in (the same one prefs.mjs uses). */
const home = () => process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');

/** Where the log is written. */
export const logDir = () => join(home(), 'logs');

/** The log itself: one JSON line per run. */
export const logFile = () => join(logDir(), 'local-models.log');

/**
 * One run, written as one line of JSON.
 * @param {{
 *   task?: string, verb?: string, engine?: string, model?: string,
 *   params?: Record<string, unknown>, ok?: boolean, ms?: number,
 *   bytes?: number, path?: string, code?: string, error?: string, detail?: string,
 * }} entry
 */
export function logRun(entry) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  try {
    mkdirSync(logDir(), { recursive: true });
    appendFileSync(logFile(), `${line}\n`, 'utf8');
  } catch {
    /* a log that cannot be written must not break the run it is about */
  }
}

/**
 * The last `n` runs, newest first, as they were written; empty when there is no log yet.
 * @param {number} [n]
 * @returns {Record<string, unknown>[]}
 */
export function recentRuns(n = 50) {
  let text = '';
  try { text = readFileSync(logFile(), 'utf8'); } catch { return []; }
  const lines = text.split('\n').filter(Boolean).slice(-n).reverse();
  /** @type {Record<string, unknown>[]} */
  const runs = [];
  for (const line of lines) {
    try { runs.push(JSON.parse(line)); } catch { /* a half-written line: skipped */ }
  }
  return runs;
}
