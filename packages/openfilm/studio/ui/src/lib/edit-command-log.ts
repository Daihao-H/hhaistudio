/**
 * Diagnostic log of unified editing commands (AI-00). The entry (mouse, shortcut, palette) and the commit record are
 * written here and to the console with a fixed prefix — never into film.html or the project's business diff.
 */
import type { GainChange, GainSource } from './clip-gain-command.ts';

export interface EditCommandRecord {
  at: string;
  commandId: string;
  source: GainSource;
  projectId: string;
  baseRev: string;
  resultRev: string | null;
  clipIds: string[];
  delta: { value: number; unit: 'dB' };
  changes: GainChange[];
  undo: { label: string; ops: unknown[] };
  status: 'done' | 'refused' | 'failed';
  reason?: string;
}

const records: EditCommandRecord[] = [];

/** All records of this page (tests and diagnostics read them). */
export const editCommandRecords = (): readonly EditCommandRecord[] => records;

export function logEditCommand(record: EditCommandRecord): void {
  records.push(record);
  if (records.length > 200) records.shift();
  try { console.info(`[HHAI:edit-command] ${JSON.stringify(record)}`); } catch { /* no console */ }
}
