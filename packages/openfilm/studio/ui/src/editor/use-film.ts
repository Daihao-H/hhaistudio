/**
 * The film being edited: film.html as the server last wrote it, plus the edits made here since, already applied.
 *
 * An edit shows at once: it is applied here with the server's own code (server/ops.mjs), the picture is told, and the
 * edit is sent to be written, one request at a time, each against the revision the last one produced. When the
 * server answers that the film moved on without it (the agent removed the clip), the film here becomes the server's;
 * so it does when the folder's film, once every edit here is written, is not the one here (the agent wrote it a moment
 * before, and the server applied the edit on top). A film.html that cannot be read (the agent is halfway through
 * writing it, or wrote it wrong) is `broken`: the film here stays as it last was, and edits wait for it to be whole.
 *
 * Undo and redo are edits too, worked out by clip id from the film before and after (`inverse`), so undoing a move
 * puts that clip back without putting back what the agent changed meanwhile.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyOps, EditError } from '../../../server/ops.mjs';
import { filmHead, readFilmFile } from '../../../../src/film-doc.mjs';
import { api, ApiError, projectEvents, type Film, type Op, type ProjectFilm } from '../api';
import { applyShadowTool, type AgentShadowEvent } from '../lib/agent-shadow';
import { parseFilmDocLoc } from '../lib/film.ts';
import {
  add as addFx, applyPreset as applyFxPreset, chainOf, chainToField, clearKeyframesInChain, composedLookOf, deletePreset as deleteFxPreset,
  emptyChain, fixedEditsOf, insertAt as insertAtFx, presetById, readPresets, remove as removeFx,
  removeKeyframeInChain, renamePreset as renameFxPreset, reorder as reorderFx, reset as resetFx, savePreset as saveFxPreset,
  setEasingInChain, setKeyframeInChain, setParamAnimationInChain, toggle as toggleFx, updateParam as updateFxParam,
  type CompareClip, type EaseCurve, type EffectChain, type EffectParamValue, type EffectPresets, type Keyframe,
} from '../lib/effects/index.ts';
import { studioHost } from '../lib/host';
import { inverse } from './undo';
import { dropStep, inTurn, moveStep, nextStep, pushStep, type Steps } from './steps';

export type FilmState = { value: Film; rev: string };

/**
 * What the timeline shows while an agent writes film.html: the turn's text as it comes (`shadow`, parsed on a 100 ms
 * beat, latest only), then for a moment the same film while its write lands (`settling`), then back to the film on
 * disk. A shadow is shown only while a turn runs; a page that begins mid-turn is given the turn's whole text first.
 */
export type FilmPreview =
  | { mode: 'none' }
  | { mode: 'shadow'; turnId: string; film: Film; stale: boolean }
  | { mode: 'settling'; film: Film };

/** The beat the studio's shadow preview is sent on (the plan: a fixed 100 ms, never more). */
const SHADOW_MS = 100;
/** How long the settling film stays after the turn ends, while the write lands (rev moves sooner and clears it). */
const SETTLE_MS = 300;

const folderOf = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * One edit a person made here, undoable: what undoes it, what makes it again, and what to call it in the history.
 * `outside`: an edit of another file than film.html (a subtitle's times, in its transcript), undone and made again by
 * its own calls, which resolve to null or why they could not; its `undo` and `redo` are empty, unless the edit changed
 * film.html too (a layer pasted into a page of its own): then the other file is undone or made again first, and
 * film.html only once it is.
 */
export type Step = { undo: Op[]; redo: Op[]; label: string; at: number; outside?: OutsideStep };
export type OutsideStep = { undo: () => Promise<string | null>; redo: () => Promise<string | null> };

/**
 * The film of a project, editable. `onChange(value, kind, head)` tells the picture: `edit` for an edit made here (try
 * it in place), `server` for the film as the folder has it now (the agent wrote it, or an edit was refused), with its
 * file's head when known (a changed one is the film loaded again: its styles are not in the value).
 */
export function useFilm(projectId: string, initial: FilmState | null, onChange: (value: Film, kind: 'edit' | 'server', head?: string) => void, onRead: (latest: ProjectFilm) => void, projectPath = '') {
  const [state, setState] = useState<FilmState | null>(initial);
  const [error, setError] = useState<string | null>(null);
  /** the agent's film.html as it is being written, when a turn runs (see FilmPreview) */
  const [preview, setPreview] = useState<FilmPreview>({ mode: 'none' });
  const previewRef = useRef(preview);
  previewRef.current = preview;
  /** the turn's whole text so far (one copy, the plan's snapshot) and the beat it is shown on */
  const shadow = useRef<{ turnId: string; text: string; seq: number; stale: boolean; touched: boolean } | null>(null);
  const shadowBeat = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleBeat = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** film.html's text as last read or written: the baseline a turn's first Edit is applied to */
  const diskText = useRef<string | null>(null);
  /** why film.html cannot be read now (null: it can) */
  const [broken, setBroken] = useState<string | null>(null);
  const brokenRev = useRef<string | null>(null);
  /** edits applied here and not yet written */
  const pending = useRef(0);
  const [steps, setStepsState] = useState<Steps<Step>>({ done: [], undone: [] });
  /* the steps as they are now, ahead of the render: an undo pressed right after an edit (a nudge written the moment
     before it) undoes that edit, not the one before */
  const stepsRef = useRef(steps);
  const setSteps = useCallback((next: (s: Steps<Step>) => Steps<Step>) => {
    stepsRef.current = next(stepsRef.current);
    setStepsState(stepsRef.current);
  }, []);
  const ref = useRef(state);
  const queue = useRef(Promise.resolve());
  const changed = useRef(onChange);
  changed.current = onChange;
  const read = useRef(onRead);
  read.current = onRead;
  /** The FX preview is a UI bypass: the handler paints a temporary clip.style, never writes the document. */
  const fxPreview = useRef<((loc: string, css: string | null, transient?: boolean) => void) | null>(null);
  useEffect(() => { if (initial && !ref.current) { ref.current = initial; setState(initial); } }, [initial]);

  /** Accept a disk snapshot only while it still belongs to this view and no newer edit superseded it. */
  const fromServer = useCallback(async ({ signal, accept = () => true, force = false }: { signal?: AbortSignal; accept?: () => boolean; force?: boolean } = {}) => {
    const latest = await api.film(projectId, signal);
    if (!accept()) return 'stale';
    read.current(latest);
    diskText.current = latest.text;
    if (latest.filmMissing || !latest.doc || !latest.value) {
      brokenRev.current = latest.rev;
      setBroken(latest.filmMissing ? null : latest.problems.join('\n') || 'film.html cannot be read');
      return 'broken';
    }
    if (!force && !brokenRev.current && latest.rev === ref.current?.rev) return 'current';
    if (brokenRev.current) { brokenRev.current = null; setBroken(null); setError(null); }
    const next = { value: latest.value, rev: latest.rev };
    ref.current = next;
    setState(next);
    changed.current(next.value, 'server', filmHead(latest.text));
    return 'current';
  }, [projectId]);

  /* One refresh at a time. A transient read failure must not lose the folder's only change event. A read started
     before another change or an optimistic edit is rechecked after it, instead of painting an older timeline. */
  useEffect(() => {
    const life = new AbortController();
    let wanted: { rev?: string; force: boolean } | null = null;
    let reading = false, failures = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const sync = async () => {
      if (reading || retry || !wanted || life.signal.aborted) return;
      reading = true;
      try {
        await queue.current;
        if (life.signal.aborted || pending.current) return;
        const job = wanted;
        wanted = null;
        if (!job.force && job.rev && job.rev === ref.current?.rev && !brokenRev.current) return;
        const before = ref.current;
        try {
          const result = await fromServer({
            signal: AbortSignal.any([life.signal, AbortSignal.timeout(8000)]), force: job.force,
            accept: () => !life.signal.aborted && !wanted && !pending.current && ref.current === before,
          });
          if (result === 'stale') wanted ??= job;
          failures = 0;
        } catch (error) {
          if (life.signal.aborted || wanted || (error instanceof ApiError && [401, 404, 410].includes(error.status))) return;
          if (failures < 4) {
            wanted = job;
            retry = setTimeout(() => { retry = null; void sync(); }, 250 * 2 ** failures++);
          }
        }
      } finally {
        reading = false;
        if (wanted) void sync();
      }
    };
    const request = (rev?: string, force = false) => {
      wanted = { rev, force: force || Boolean(wanted?.force) };
      failures = 0;
      if (retry) { clearTimeout(retry); retry = null; }
      void sync();
    };
    const stop = projectEvents(projectId, (event) => {
      if (event.type === 'film') request(event.rev, !event.rev);
      /* The stream's initial project snapshot comes after the watcher is attached. Catch a write between the
         first HTTP read and that attachment, and recheck when a temporarily missing file is reported. */
      else if (event.type === 'project') request();
      else if (event.type === 'film-missing') { brokenRev.current ??= 'missing'; request(); }
    });
    const visible = () => { if (document.visibilityState === 'visible') request(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    return () => {
      life.abort();
      if (retry) clearTimeout(retry);
      stop();
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
    };
  }, [projectId, fromServer]);

  /* The agent's film.html while a turn runs: its writes come as the session's updates, are applied to the turn's whole
     text here, and are shown on a fixed 100 ms beat (the latest only: a page slow to paint skips beats, never queueing
     them). A write that cannot be applied (a truncated Write, an Edit whose text is gone) keeps the last frame. */
  useEffect(() => {
    shadow.current = null;
    if (shadowBeat.current) { clearTimeout(shadowBeat.current); shadowBeat.current = null; }
    if (settleBeat.current) { clearTimeout(settleBeat.current); settleBeat.current = null; }
    setPreview({ mode: 'none' });
    const listen = studioHost?.onAgentShadow;
    if (!listen || !projectPath) return;
    const folder = folderOf(projectPath);
    const parse = (text: string): Film | null => {
      if (!text.trim()) return null;
      try {
        const read = readFilmFile(text) as unknown as { value: Film | null; doc: unknown };
        return read.doc ? read.value : null;
      } catch {
        return null;
      }
    };
    const flush = () => {
      const turn = shadow.current;
      if (!turn || !turn.touched) return;
      const film = parse(turn.text);
      if (film) setPreview({ mode: 'shadow', turnId: turn.turnId, film, stale: turn.stale });
    };
    const beat = () => {
      if (shadowBeat.current) return;
      shadowBeat.current = setTimeout(() => { shadowBeat.current = null; flush(); }, SHADOW_MS);
    };
    const stop = listen((event: AgentShadowEvent) => {
      if ('cwd' in event && event.cwd && folderOf(event.cwd) !== folder) return;
      if (event.kind === 'turn-start') {
        if (settleBeat.current) { clearTimeout(settleBeat.current); settleBeat.current = null; }
        shadow.current = { turnId: event.turnId, text: event.snapshot ?? diskText.current ?? '', seq: event.seq, stale: false, touched: event.snapshot != null };
        beat();
        return;
      }
      if (event.kind === 'turn-end') {
        if (shadowBeat.current) { clearTimeout(shadowBeat.current); shadowBeat.current = null; }
        const turn = shadow.current;
        shadow.current = null;
        const film = turn?.touched ? parse(turn.text) : null;
        if (!film) { setPreview({ mode: 'none' }); return; }
        setPreview({ mode: 'settling', film });
        settleBeat.current = setTimeout(() => { settleBeat.current = null; setPreview({ mode: 'none' }); }, SETTLE_MS);
        return;
      }
      const turn = shadow.current;
      if (!turn || turn.turnId !== event.turnId || event.seq <= turn.seq) return;
      const applied = applyShadowTool(turn.text, event);
      if ('discard' in applied) return;
      shadow.current = { turnId: turn.turnId, text: applied.text, seq: event.seq, stale: applied.stale, touched: true };
      beat();
    });
    return () => {
      stop();
      if (shadowBeat.current) { clearTimeout(shadowBeat.current); shadowBeat.current = null; }
      if (settleBeat.current) { clearTimeout(settleBeat.current); settleBeat.current = null; }
    };
  }, [projectId, projectPath]);

  /* the film on disk moved (the turn's write landed): the authoritative film is now the one to show */
  useEffect(() => {
    if (previewRef.current.mode === 'none') return;
    shadow.current = null;
    if (shadowBeat.current) { clearTimeout(shadowBeat.current); shadowBeat.current = null; }
    if (settleBeat.current) { clearTimeout(settleBeat.current); settleBeat.current = null; }
    setPreview({ mode: 'none' });
  }, [state?.rev]);

  /**
   * Apply `ops` here at once, then write them. Resolves once written: null, or why it was not (the film here is then
   * the folder's again). Resolves at once with the reason when the film here refuses them.
   */
  /* `quiet`: the caller says why it was refused itself (the inspector, beside its field), so `error` is not set.
     `one`: the step an undo or redo takes, moved to the other list once applied here */
  const run = useCallback((ops: Op[], record: 'do' | 'undo' | 'redo' = 'do', label = 'history.stepEdit', quiet = false, one?: Step, outside?: OutsideStep, exact?: { base: string; onDone?: (result: { rev: string | null; error: string | null }) => void }): Promise<string | null> => {
    const current = ref.current;
    if (!current || !ops.length) { exact?.onDone?.({ rev: null, error: 'nothing to edit' }); return Promise.resolve(null); }
    /* film.html cannot be read: the edit could not be written, and shown it would draw the picture again from the
       broken file. Nothing changes; the note on the film already says why (`broken`) */
    if (brokenRev.current) { exact?.onDone?.({ rev: null, error: 'film.html cannot be read' }); return Promise.resolve(null); }
    let after: Film;
    try { after = applyOps(structuredClone(current.value), ops) as Film; }
    catch (e) {
      const why = e instanceof EditError ? e.message : String(e);
      exact?.onDone?.({ rev: null, error: why });
      if (!quiet) setError(why);
      return Promise.resolve(why);
    }
    const before = current.value;
    const next = { value: after, rev: current.rev };
    ref.current = next;
    setState(next);
    setError(null);
    changed.current(after, 'edit');
    pending.current += 1;
    const step: Step = { undo: inverse(before, after, ops), redo: ops, label, at: Date.now(), ...(outside ? { outside } : {}) };
    setSteps((s) => (record === 'do' ? pushStep(s, step) : one ? moveStep(s, one, record) : s));
    const written = queue.current.then(async (): Promise<string | null> => {
      let done;
      try {
        done = await api.edit(projectId, exact ? exact.base : ref.current?.rev ?? null, ops, record === 'undo', Boolean(exact));
        if (typeof done?.rev !== 'string' || !done.value) throw new Error('Studio did not return the saved film.');
      } catch (e) {
        pending.current -= 1;
        const why = e instanceof ApiError ? e.message : String(e);
        exact?.onDone?.({ rev: null, error: why });
        /* what was not written is not a step to undo */
        if (record === 'do') setSteps((s) => ({ ...s, done: s.done.filter((x) => x !== step) }));
        const recovered = pending.current ? 'stale' : await fromServer({
          signal: AbortSignal.timeout(8000), accept: () => !pending.current, force: true,
        }).catch(() => 'failed');
        if ((recovered === 'broken' || recovered === 'failed') && !pending.current) {
          /* the folder's film cannot be read: back to the film as it was before this edit (the note on the film says
             why, so it is not said again) */
          ref.current = current;
          setState(current);
          changed.current(current.value, 'server');
          if (recovered === 'broken') return null;
        }
        if (!quiet) setError(why);
        return why;
      }
      pending.current -= 1;
      const here = ref.current;
      if (!here) { exact?.onDone?.({ rev: null, error: 'the film is gone' }); return null; }
      diskText.current = done.text;
      exact?.onDone?.({ rev: done.rev, error: null });
      /* Every edit here written: the folder's film is the truth (another write came in under this one). */
      const theirs = pending.current === 0 ? done.value : null;
      if (theirs && (done.rebased || JSON.stringify(theirs) !== JSON.stringify(here.value))) {
        ref.current = { value: theirs, rev: done.rev };
        setState(ref.current);
        changed.current(theirs, 'server', filmHead(done.text));
      } else {
        ref.current = { ...here, rev: done.rev };
        setState(ref.current);
      }
      return null;
    });
    queue.current = written.then(() => {}, () => {});
    return written;
  }, [projectId, fromServer, setSteps]);

  /* a step of another file: moved between the lists at once, its call made in turn with the film's writes; one that
     cannot be undone (the file changed since, elsewhere) leaves both lists, and says why. Resolves once made: true,
     or false when it could not be */
  const runOutside = useCallback((step: Step, kind: 'undo' | 'redo'): Promise<boolean> => {
    setSteps((s) => moveStep(s, step, kind));
    const written = queue.current.then(async () => {
      const why = await step.outside![kind]().catch((e: unknown) => String(e instanceof Error ? e.message : e));
      if (why) {
        setError(why);
        setSteps((s) => dropStep(s, step));
      }
      return !why;
    });
    queue.current = written.then(() => {}, () => {});
    return written;
  }, [setSteps]);
  /* a step of the film: one whose ops cannot be applied or written now (the agent removed its clip since) leaves both
     lists, as one of another file does, so the next undo takes the step before it and the history ends at the oldest.
     Resolves once the next step can be taken: at once for film.html alone, once written for another file. */
  const step = useCallback((one: Step, kind: 'undo' | 'redo'): Promise<void> => {
    const ops = kind === 'undo' ? one.undo : one.redo;
    const drop = (why: string | null) => { if (why) setSteps((s) => dropStep(s, one)); };
    if (one.outside && !ops.length) return runOutside(one, kind).then(() => {});
    /* film.html and another file: the other file first, both ways (it can be refused: written since), film.html only
       once it is written, so the two never disagree */
    if (one.outside) return runOutside(one, kind).then((ok) => (ok ? run(ops, kind).then(drop) : undefined));
    /* nothing to apply (an edit that changed nothing): it only moves */
    if (!ops.length) { setSteps((s) => moveStep(s, one, kind)); return Promise.resolve(); }
    /* applied here at once: the next step can be taken now, its write queued after this one's */
    void run(ops, kind, undefined, false, one).then(drop);
    return Promise.resolve();
  }, [run, runOutside, setSteps]);
  /* undo, redo and the history's jumps one at a time: the next step is looked for once the last one is taken */
  const turn = useRef(inTurn());
  const undo = useCallback(() => {
    void turn.current(() => { const one = nextStep(stepsRef.current, 'undo'); return one ? step(one, 'undo') : undefined; });
  }, [step]);
  const redo = useCallback(() => {
    void turn.current(() => { const one = nextStep(stepsRef.current, 'redo'); return one ? step(one, 'redo') : undefined; });
  }, [step]);
  /** Undo or redo until `done` steps are done (the edit history's rows: click one to go back or forward to it), one
      step after another, each once the one before is taken (a step of another file waits for its write) */
  const rollbackTo = useCallback((done: number) => {
    void turn.current(async () => {
      let { done: d, undone: u } = stepsRef.current;
      const order: Array<[Step, 'undo' | 'redo']> = [];
      while (d.length > done && d.length) { const one = d[d.length - 1]!; order.push([one, 'undo']); u = [...u, one]; d = d.slice(0, -1); }
      while (d.length < done && u.length) { const one = u[u.length - 1]!; order.push([one, 'redo']); d = [...d, one]; u = u.slice(0, -1); }
      for (const [one, kind] of order) await step(one, kind);
    });
  }, [step]);
  /** `outside`: another file this edit changed too, made already; one undo takes both back (see Step). */
  const edit = useCallback((ops: Op[], label?: string, quiet?: boolean, outside?: OutsideStep) => run(ops, 'do', label, quiet, undefined, outside), [run]);
  /** AI-00: one command written against the exact baseline revision it was planned on; the server refuses if film.html moved on. */
  const editExact = useCallback((base: string, ops: Op[], label?: string, quiet?: boolean, onDone?: (result: { rev: string | null; error: string | null }) => void) =>
    run(ops, 'do', label, quiet, undefined, undefined, { base, onDone }), [run]);

  /* ── FX actions (E-04) ─────────────────────────────────────────────────────────────────────────────────── */
  /** Resolve a film.html location to the clip it names. No clip (a cue, a compound) means no FX write. */
  const fxClipAt = useCallback((loc: string) => {
    const at = parseFilmDocLoc(loc);
    if (!at) return null;
    const clip = ref.current?.value.tracks[at.track]?.clips[at.clip];
    return clip && typeof clip.id === 'string' ? { clip, id: clip.id } : null;
  }, []);

  const getChain = useCallback((loc: string): EffectChain => {
    const hit = fxClipAt(loc);
    return hit ? chainOf({ fx: hit.clip.fx }) : emptyChain();
  }, [fxClipAt]);

  /** One commit = one edit = one undo step; an empty chain writes fx:null, which removes the field. */
  const commitChain = useCallback((loc: string, chain: EffectChain, label = 'effects.step.edit') => {
    const hit = fxClipAt(loc);
    if (!hit) return;
    void edit([{ op: 'fields', clip: hit.id, fields: { fx: chainToField(chain) } }], label);
  }, [fxClipAt, edit]);

  const addEffect = useCallback((loc: string, effectId: string) => {
    commitChain(loc, addFx(getChain(loc), effectId), 'effects.step.add');
  }, [commitChain, getChain]);
  /**
   * Add at a position (the catalogue's insertion line, T03). `index` is clamped into the chain by `insertAt`; an explicit
   * `id` lets the panel open the card it just made. Still one commit, so one undo — `addEffect` keeps its signature.
   */
  const addEffectAt = useCallback((loc: string, effectId: string, index: number, id?: string) => {
    commitChain(loc, insertAtFx(getChain(loc), effectId, index, id), 'effects.step.add');
  }, [commitChain, getChain]);
  const removeEffect = useCallback((loc: string, instId: string) => {
    commitChain(loc, removeFx(getChain(loc), instId), 'effects.step.remove');
  }, [commitChain, getChain]);
  const toggleEffect = useCallback((loc: string, instId: string) => {
    commitChain(loc, toggleFx(getChain(loc), instId), 'effects.step.toggle');
  }, [commitChain, getChain]);
  /** Several resets in one new chain: still a single edit, so a single undo. */
  const resetEffect = useCallback((loc: string, ids?: string[]) => {
    commitChain(loc, resetFx(getChain(loc), ids), 'effects.step.reset');
  }, [commitChain, getChain]);
  const reorderEffects = useCallback((loc: string, from: number, to: number) => {
    commitChain(loc, reorderFx(getChain(loc), from, to), 'effects.step.reorder');
  }, [commitChain, getChain]);
  const updateParam = useCallback((loc: string, instId: string, key: string, value: EffectParamValue) => {
    commitChain(loc, updateFxParam(getChain(loc), instId, key, value), 'effects.step.param');
  }, [commitChain, getChain]);

  /* ── Effect presets (E-11), a project-level field: reads are the film's, writes are edits ─────────────────── */
  const getPresets = useCallback((): EffectPresets => readPresets(ref.current?.value.fxPresets), []);
  /** Saving, deleting and renaming are film edits like any other: one edit, one undo step, written by the server. */
  const commitPresets = useCallback((presets: EffectPresets, label: string) => {
    void edit([{ op: 'fxPresets', presets }], label);
  }, [edit]);
  const savePreset = useCallback((loc: string, name: string) => {
    const presets = getPresets();
    const next = saveFxPreset(presets, getChain(loc), name);
    if (next !== presets) commitPresets(next, 'effects.preset.stepSave');
  }, [commitPresets, getChain, getPresets]);
  /** Applying is a chain edit (merged, never duplicated); the preset list itself does not change. */
  const applyPreset = useCallback((loc: string, presetId: string) => {
    const presets = getPresets();
    const preset = presetById(presets, presetId);
    if (!preset) return;
    const result = applyFxPreset(getChain(loc), preset, { version: presets.version });
    if (result.applied) commitChain(loc, result.chain, 'effects.preset.stepApply');
  }, [commitChain, getChain, getPresets]);
  const deletePreset = useCallback((presetId: string) => {
    const presets = getPresets();
    const next = deleteFxPreset(presets, presetId);
    if (next !== presets) commitPresets(next, 'effects.preset.stepDelete');
  }, [commitPresets, getPresets]);
  const renamePreset = useCallback((presetId: string, name: string) => {
    const presets = getPresets();
    const next = renameFxPreset(presets, presetId, name);
    if (next !== presets) commitPresets(next, 'effects.preset.stepRename');
  }, [commitPresets, getPresets]);

  /** Fixed effects live in the clip's own fields; batching every edit of one change into a single undo step. */
  const commitFixed = useCallback((loc: string, id: string, patch: Record<string, EffectParamValue>, label = 'effects.step.fixed') => {
    const hit = fxClipAt(loc);
    if (!hit) return;
    const ops = fixedEditsOf(loc, hit.clip as unknown as Record<string, unknown>, id, patch);
    if (ops.length) void edit(ops, label);
  }, [fxClipAt, edit]);

  /**
   * Preview state never reaches edit(): it only composes a temporary style and hands it to the registered painter.
   * Clearing (chain null) asks the painter to put the committed style back. `transient` paints without recording the
   * live look: an animation playing repaints every frame and must not churn the stage's own preview state.
   */
  const setFxPreview = useCallback((handler: ((loc: string, css: string | null, transient?: boolean) => void) | null) => {
    fxPreview.current = handler;
  }, []);
  const previewFx = useCallback((loc: string, chain: EffectChain | null, at?: number, transient = false) => {
    const hit = fxClipAt(loc);
    if (!hit) return;
    if (!chain) { fxPreview.current?.(loc, null, transient); return; }
    /* E-13: with a playhead, keyframed parameters read their value at that film second; without one the chain is
       previewed as committed (a hover or a drag on a still value needs no time). M3-8: the composition is the one the
       scopes read too (lib/effects/color-compare.ts), so the picture and the scopes cannot drift apart. */
    fxPreview.current?.(loc, composedLookOf(hit.clip as unknown as CompareClip, chain, at), transient);
  }, [fxClipAt]);

  /** E-13: writing a keyframe is an edit like any other, so one undo takes it back. `t` is a source second. */
  const setKeyframe = useCallback((loc: string, instId: string, key: string, t: number, value: EffectParamValue) => {
    const chain = getChain(loc);
    const next = setKeyframeInChain(chain, instId, key, t, value);
    if (next !== chain) commitChain(loc, next, 'effects.step.keyframe');
  }, [commitChain, getChain]);
  const removeKeyframe = useCallback((loc: string, instId: string, key: string, t: number) => {
    const chain = getChain(loc);
    const next = removeKeyframeInChain(chain, instId, key, t);
    if (next !== chain) commitChain(loc, next, 'effects.step.keyframe');
  }, [commitChain, getChain]);
  /** Plan M1-4: a parameter's animation switch is one edit; its frames stay in the document, so undo only flips it back. */
  const setParamAnimation = useCallback((loc: string, instId: string, key: string, enabled: boolean) => {
    const chain = getChain(loc);
    const next = setParamAnimationInChain(chain, instId, key, enabled);
    if (next !== chain) commitChain(loc, next, 'effects.step.animation');
  }, [commitChain, getChain]);
  /** Clear one parameter's frames as one edit; the switch and the static value are independent of this write. */
  const clearKeyframes = useCallback((loc: string, instId: string, key: string) => {
    const chain = getChain(loc);
    const next = clearKeyframesInChain(chain, instId, key);
    if (next !== chain) commitChain(loc, next, 'effects.step.keyframe');
  }, [commitChain, getChain]);
  /** E-15: a curve drag is one edit, like a keyframe write, so a single undo takes the whole drag back. */
  const setKeyframeEasing = useCallback(
    (loc: string, instId: string, key: string, t: number, easing: { ease?: Keyframe['ease']; curve?: EaseCurve }) => {
      const chain = getChain(loc);
      const next = setEasingInChain(chain, instId, key, t, easing);
      if (next !== chain) commitChain(loc, next, 'effects.step.curve');
    },
    [commitChain, getChain],
  );

  /** An edit of another file, made already: kept as a step, so ⌘Z undoes it in turn with the film's. */
  const record = useCallback((label: string, outside: OutsideStep) => {
    setSteps((s) => pushStep(s, { undo: [], redo: [], label, at: Date.now(), outside }));
  }, [setSteps]);
  /** The film was replaced as a whole (an earlier version put back): the edits made before are not undone into it. */
  const forget = useCallback(() => setSteps(() => ({ done: [], undone: [] })), [setSteps]);

  return {
    film: state?.value ?? null, rev: state?.rev ?? null, preview, error, broken, edit, editExact, record, undo, redo, rollbackTo, forget, steps,
    canUndo: steps.done.length > 0, canRedo: steps.undone.length > 0, settled: () => queue.current,
    /* FX state bridge: every write above goes through edit(); previewFx deliberately does not. */
    fx: {
      getChain, commitChain, addEffect, addEffectAt, removeEffect, toggleEffect, resetEffect, reorderEffects,
      updateParam, previewFx, setKeyframe, removeKeyframe, setKeyframeEasing, setParamAnimation, clearKeyframes,
      getPresets, savePreset, applyPreset, deletePreset, renamePreset,
    },
    commitFixed, setFxPreview,
  };
}
