/**
 * The agent's writes to film.html, as the page sees them while a turn runs.
 *
 * `local-agents-ipc.mjs` sends each session's updates to the page that started it ({ key, kind: 'update', update }),
 * the same ones the chat shows; nothing there says which tool touched which file. This turns them into the few events a
 * shadow preview needs — a turn's start, each write of film.html, its end — and keeps the turn's latest full text, so a
 * page that begins listening mid-turn can carry on with the next Edit (a snapshot, one copy per turn, not one event).
 *
 * Only film.html is taken: another page an agent writes (a clip's own page) is not the film's timeline. A Write is the
 * whole file; an Edit replaces the text it found (stale when that text is no longer there); a MultiEdit applies its steps
 * in order, and none of it when one step cannot (the call is refused as a whole rather than showing half of it).
 */

/** A write of film.html as the agent asked for it. */
export type ShadowTool =
  | { tool: 'write'; file: string; write: { content: string } }
  | { tool: 'edit'; file: string; edit: { oldText: string; newText: string; replaceAll?: boolean } }
  | { tool: 'multiedit'; file: string; edits: Array<{ oldText: string; newText: string; replaceAll?: boolean }> };

/** One thing a page learns while a turn runs (the app's `onAgentShadow`). */
export type AgentShadowEvent =
  | { kind: 'turn-start'; turnId: string; cwd: string; seq: number; snapshot?: string }
  | ({ kind: 'tool'; turnId: string; callId: string; seq: number } & ShadowTool)
  | { kind: 'turn-end'; turnId: string; ok: boolean; seq: number };

/** What an agent event looks like here (the fields this module reads of the app's own events). */
export interface RawAgentEvent { key?: string; kind?: string; update?: unknown; ok?: boolean; turnId?: string }

const FILM_FILE = 'film.html';

/** Whether a path the agent named is film.html (its last part, either slash). */
export function isFilmFile(file: string): boolean {
  const name = String(file).split(/[\\/]/).pop() ?? '';
  return name.toLowerCase() === FILM_FILE;
}

/** A tool call's text, from the shapes agents use for it (ACP's rawInput, Claude's and Codex's own names). */
function textOf(input: Record<string, unknown>, ...names: string[]): string | null {
  for (const name of names) {
    const value = input[name];
    if (typeof value === 'string') return value;
  }
  return null;
}

/** The file a tool call names: its raw input's own keys, else the path its title ends with. */
function fileOf(update: { title?: unknown; rawInput?: unknown }): string | null {
  const input = update.rawInput && typeof update.rawInput === 'object' ? update.rawInput as Record<string, unknown> : {};
  const named = textOf(input, 'file_path', 'filePath', 'path', 'file', 'filename');
  if (named) return named;
  const title = typeof update.title === 'string' ? update.title : '';
  const at = /(?:[A-Za-z]:)?[^\s"']*film\.html\b/i.exec(title);
  return at ? at[0] : null;
}

interface ToolUpdate { title?: unknown; kind?: unknown; rawInput?: unknown; toolCallId?: unknown }

/**
 * The write of film.html an update carries, when it is one. An update without raw input (a run of a tool call already
 * seen, its status) is not one: the call was taken when it first arrived.
 */
export function toolFromUpdate(update: unknown): ShadowTool | null {
  if (!update || typeof update !== 'object') return null;
  const u = update as ToolUpdate;
  if (typeof u.toolCallId !== 'string' || !u.rawInput || typeof u.rawInput !== 'object') return null;
  const file = fileOf(u);
  if (!file || !isFilmFile(file)) return null;
  const input = u.rawInput as Record<string, unknown>;
  const edits = Array.isArray(input.edits)
    ? input.edits.flatMap((one) => {
      if (!one || typeof one !== 'object') return [];
      const e = one as Record<string, unknown>;
      const oldText = textOf(e, 'oldText', 'old_string', 'old_text');
      const newText = textOf(e, 'newText', 'new_string', 'new_text');
      if (oldText == null || newText == null) return [];
      return [{ oldText, newText, ...(e.replace_all === true || e.replaceAll === true ? { replaceAll: true } : {}) }];
    })
    : [];
  if (Array.isArray(input.edits)) return edits.length ? { tool: 'multiedit', file, edits } : null;
  const content = textOf(input, 'content', 'text', 'newContent');
  if (content != null) return { tool: 'write', file, write: { content } };
  const oldText = textOf(input, 'oldText', 'old_string', 'old_text');
  const newText = textOf(input, 'newText', 'new_string', 'new_text');
  if (oldText != null && newText != null) {
    const replaceAll = input.replace_all === true || input.replaceAll === true;
    return { tool: 'edit', file, edit: { oldText, newText, ...(replaceAll ? { replaceAll } : {}) } };
  }
  return null;
}

/** What to do with a tool call's text: the new text and whether an Edit no longer matched, or `discard`. */
export type ShadowApply = { text: string; stale: boolean } | { discard: true };

/** Apply a tool call to the text of film.html as the turn has it so far (`null`: no baseline yet). */
export function applyShadowTool(text: string | null, tool: ShadowTool): ShadowApply {
  if (tool.tool === 'write') return { text: tool.write.content, stale: false };
  if (text == null) return { discard: true };
  if (tool.tool === 'edit') return replaceOnce(text, tool.edit);
  let next = text;
  for (const edit of tool.edits) {
    const done = replaceOnce(next, edit);
    if ('discard' in done) return done;
    /* an Edit's old text no longer there: the whole MultiEdit is refused, as the agent's own would be */
    if (done.stale) return { discard: true };
    next = done.text;
  }
  return { text: next, stale: false };
}

function replaceOnce(text: string, edit: { oldText: string; newText: string; replaceAll?: boolean }): ShadowApply {
  if (!edit.oldText) return { discard: true };
  const at = text.indexOf(edit.oldText);
  if (at < 0) return { text, stale: true };
  if (edit.replaceAll) return { text: text.split(edit.oldText).join(edit.newText), stale: false };
  return { text: text.slice(0, at) + edit.newText + text.slice(at + edit.oldText.length), stale: false };
}

interface Turn { turnId: string; cwd: string; text: string | null; calls: Set<string>; n: number }

/**
 * The events of the turns running in this page, and the text each has so far. One per page; `cwd()` is the project the
 * page shows now (a page with no project hears nothing). `snapshot()` is what a listener that begins mid-turn is given
 * first: the turn's whole text so far, so its next Edit has a baseline.
 */
export class AgentShadowTap {
  private seq = 0;
  private turns = new Map<string, Turn>();
  private latestKey: string | null = null;
  private readonly cwd: () => string | null;

  constructor(cwd: () => string | null) {
    this.cwd = cwd;
  }

  /** The events one agent event makes (none for an update that touches no film.html). */
  push(raw: RawAgentEvent): AgentShadowEvent[] {
    const cwd = this.cwd();
    if (!cwd) return [];
    const key = typeof raw.key === 'string' ? raw.key : '';
    if (raw.kind === 'done' || raw.kind === 'exit') {
      const turn = this.turns.get(key);
      if (!turn) return [];
      this.turns.delete(key);
      if (this.latestKey === key) this.latestKey = null;
      return [{ kind: 'turn-end', turnId: turn.turnId, ok: raw.kind === 'done' && raw.ok !== false, seq: ++this.seq }];
    }
    if (raw.kind !== 'update') return [];
    let turn = this.turns.get(key);
    const out: AgentShadowEvent[] = [];
    if (!turn || turn.cwd !== cwd) {
      /* the page now shows another project: the turn it heard of before is not this one's */
      turn = { turnId: `${key}#${Date.now().toString(36)}-${this.seq + 1}`, cwd, text: null, calls: new Set(), n: 0 };
      this.turns.set(key, turn);
      this.latestKey = key;
      out.push({ kind: 'turn-start', turnId: turn.turnId, cwd, seq: ++this.seq });
    }
    const update = raw.update as ToolUpdate | undefined;
    const callId = typeof update?.toolCallId === 'string' ? update.toolCallId : '';
    if (!callId || turn.calls.has(callId)) return out;
    const tool = toolFromUpdate(raw.update);
    if (!tool) return out;
    /* a Write starts from nothing; an Edit is applied when there is a baseline here. Either way the call is handed on:
       the page has film.html's own text as the baseline (see use-film), and applies what this tap could not. */
    turn.calls.add(callId);
    const applied = applyShadowTool(turn.text, tool);
    if (!('discard' in applied)) turn.text = applied.text;
    this.latestKey = key;
    out.push({ kind: 'tool', turnId: turn.turnId, callId, seq: ++this.seq, ...tool });
    return out;
  }

  /** The full text a page that begins mid-turn needs first (one copy, the latest), or null. */
  snapshot(): AgentShadowEvent | null {
    const turn = this.latestKey == null ? null : this.turns.get(this.latestKey) ?? null;
    if (!turn || turn.text == null) return null;
    return { kind: 'turn-start', turnId: turn.turnId, cwd: turn.cwd, seq: this.seq, snapshot: turn.text };
  }
}
