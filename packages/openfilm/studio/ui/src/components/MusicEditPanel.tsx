/**
 * AI music editor (Inspector → Audio → AI Music Editor).
 *
 * The analysis and the four cuts are made once on the server (`studio/server/music-edit.mjs`); this panel only asks
 * for a target length, shows the four versions, and writes the one in use to the clip's `musicEdit`. Changing a version
 * writes the whole object (one undo step), never a nested path: the server's `props` op replaces the field as a whole.
 */
import * as React from 'react';
import { Check, Music2, Play, RefreshCw, Sparkles, Trash2 } from 'lucide-react';

import { useT } from '@/i18n';
import type { MusicEdit, MusicEditTask } from '@/api';
import { api } from '@/api';
import { NumField, Row, Section, SectionAction, SubLabel } from './inspector-fields';
import type { TimelineBlock } from '@/lib/timeline-layout';
import type { ClipEdit } from '@/lib/film-clip-edits';

type Props = {
  /** The project folder (absolute), as the server's music-edit route wants it. */
  project?: string;
  /** The clip's file inside the project. */
  rel?: string;
  block: TimelineBlock;
  /** What the clip's `musicedit` says now (null: none). */
  musicEdit?: MusicEdit | null;
  disabled?: boolean;
  /** Writes the clip's properties; the panel writes `musicEdit` as a whole. */
  commit: (edits: ClipEdit[]) => Promise<string | null>;
  /** Move the playhead to the clip (ms). */
  onSeek?: (ms: number) => void;
  /** Play the clip with `lengthMs` of it (the caller owns playback). */
  onAudition?: (block: TimelineBlock, lengthMs: number) => void;
  /** A menu asked for something: `beats` detects, `live` opens Live Trim, `open` only shows the panel. */
  ask?: { mode: 'open' | 'beats' | 'live'; n: number; targetMs?: number } | null;
  /** The ask was taken (so a later selection does not run it again). */
  onAsked?: () => void;
  /** Live Trim's switch, kept by the editor so the timeline's right edge knows it too. */
  liveTrimOn?: boolean;
  onLiveTrimChange?: (on: boolean) => void;
};

const MIN_MS = 200;
const MAX_MS = 3_600_000;
const VOCAL_KEY = 'openfilm.musicEdit.vocal';
const EXACT_KEY = 'openfilm.musicEdit.exact';

/** The switch's last choice, shared by every clip in the studio; on when storage is unavailable. */
function vocalPref(): boolean {
  try { return window.localStorage.getItem(VOCAL_KEY) !== '0'; } catch { return true; }
}

/** Whether a short bar-aligned plan is filled up to the typed target with the source tail. */
function exactPref(): boolean {
  try { return window.localStorage.getItem(EXACT_KEY) === '1'; } catch { return false; }
}

/** Seconds with a tenth at most: 1:03.4, not a long float. */
function timeText(ms: number): string {
  const sec = Math.max(0, ms) / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)} s`;
  const m = Math.floor(sec / 60);
  return `${m}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

function clampTarget(ms: number): number {
  return Math.min(MAX_MS, Math.max(MIN_MS, Math.round(ms / 100) * 100));
}

/** A plan from the task, made the clip's own object (schema: version 1 and one selected version). */
function asMusicEdit(plan: Omit<MusicEdit, 'version' | 'selected' | 'analysisId'>, analysisId: string | undefined, selected: number): MusicEdit {
  return { version: 1, ...plan, ...(analysisId ? { analysisId } : {}), selected: Math.max(0, Math.min(3, selected)) };
}

export function MusicEditPanel({ project, rel, block, musicEdit, disabled = false, commit, onSeek, onAudition, ask, onAsked, liveTrimOn, onLiveTrimChange }: Props) {
  const t = useT();
  const [targetMs, setTargetMs] = React.useState(() => clampTarget(
    musicEdit?.targetMs ?? ((block.endMs - block.startMs) || 1_000),
  ));
  const [liveLocal, setLiveLocal] = React.useState(false);
  const liveTrim = Boolean(liveTrimOn) || liveLocal;
  const setLiveTrim = React.useCallback((on: boolean) => {
    setLiveLocal(on);
    onLiveTrimChange?.(on);
  }, [onLiveTrimChange]);
  const [taskId, setTaskId] = React.useState<string | null>(null);
  const [task, setTask] = React.useState<MusicEditTask | null>(null);
  const [plan, setPlan] = React.useState<MusicEdit | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [summary, setSummary] = React.useState<Record<string, unknown> | null>(null);
  const [vocalOn, setVocalOn] = React.useState(vocalPref);
  const [exactOn, setExactOn] = React.useState(exactPref);
  const vocal = summary?.vocal && typeof summary.vocal === 'object'
    ? summary.vocal as { state?: string; model?: string; provider?: string }
    : null;
  const analysisRef = React.useRef<string | undefined>(musicEdit?.analysisId);
  /* Turning protection back on invalidates an analysis made without it: the server must hear the vocals again. */
  const setVocal = React.useCallback((on: boolean): void => {
    setVocalOn(on);
    try { window.localStorage.setItem(VOCAL_KEY, on ? '1' : '0'); } catch { /* private mode: this session only */ }
    if (on) analysisRef.current = undefined;
  }, []);
  const setExact = React.useCallback((on: boolean): void => {
    setExactOn(on);
    try { window.localStorage.setItem(EXACT_KEY, on ? '1' : '0'); } catch { /* private mode: this session only */ }
  }, []);
  /* The last length typed, in a ref too: the Generate button's click arrives in the same event as the input's blur,
     before React draws the new state, and would otherwise plan the length from before the edit. */
  const targetRef = React.useRef(clampTarget(musicEdit?.targetMs ?? ((block.endMs - block.startMs) || 1_000)));
  const chooseTarget = React.useCallback((ms: number): void => {
    const next = clampTarget(ms);
    targetRef.current = next;
    setTargetMs(next);
  }, []);
  const askSeen = React.useRef(0);
  const latest = React.useRef({ commit, onSeek, loc: block.loc, startMs: block.startMs, plan, musicEdit });
  latest.current = { commit, onSeek, loc: block.loc, startMs: block.startMs, plan, musicEdit };
  const running = task?.state === 'running';
  const editable = !disabled;

  /* the film's version is the truth (a write, an undo, the app's agent); the panel never keeps a preview the film lost */
  React.useEffect(() => {
    if (!musicEdit) { setPlan(null); return; }
    analysisRef.current = musicEdit.analysisId;
    setPlan(musicEdit);
    chooseTarget(musicEdit.targetMs);
  }, [musicEdit, chooseTarget]);

  React.useEffect(() => () => {
    if (taskId) void api.musicEditCancel(taskId).catch(() => {});
  }, [taskId]);

  /** Write `musicEdit` and the fields it replaces: a clip with `musicEdit` keeps no `time`, rate or remap (film-doc). */
  const writeMusicEdit = React.useCallback((loc: string, value: MusicEdit | null): Promise<string | null> => {
    const edits: ClipEdit[] = [{ loc, prop: 'time', value: null }];
    /* only the rate fields this clip has: a `timeRemap: null` would be read as a remap edit, not as clearing one */
    if (block.speed != null && block.speed !== 1) edits.push({ loc, prop: 'speed', value: null });
    if (block.speedCurve?.length) edits.push({ loc, prop: 'speedCurve', value: null });
    if (block.timeRemap) edits.push({ loc, prop: 'timeRemap', value: null });
    edits.push({ loc, prop: 'musicEdit', value: value as unknown as Record<string, unknown> | null });
    return commit(edits);
  }, [commit, block.speed, block.speedCurve, block.timeRemap]);

  /** Ask the server for a plan; `analysisId` is reused when it is still the same song's. */
  const startPlan = React.useCallback(async (askedMs = targetRef.current): Promise<void> => {
    if (!project || !rel) { setError(t('musicEdit.noSource')); return; }
    const target = clampTarget(askedMs);
    chooseTarget(target);
    setError(null);
    setSummary(null);
    try {
      const asked = analysisRef.current
        ? { analysisId: analysisRef.current, targetMs: target, vocal: vocalOn, exact: exactOn }
        : { project, rel, targetMs: target, vocal: vocalOn, exact: exactOn };
      const { taskId: id } = await api.musicEditPlan(asked);
      setTaskId(id);
      setTask({ taskId: id, state: 'running', phase: 'plan', progress: 0, message: t('musicEdit.planning') });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  }, [project, rel, chooseTarget, t, vocalOn, exactOn]);

  /** Only listen: BPM, meter and the beat grid, with no plan yet. */
  const startAnalyze = React.useCallback(async (): Promise<void> => {
    if (!project || !rel) { setError(t('musicEdit.noSource')); return; }
    setError(null);
    setSummary(null);
    try {
      const { taskId: id } = await api.musicEditAnalyze({ project, rel, vocal: vocalOn });
      setTaskId(id);
      setTask({ taskId: id, state: 'running', phase: 'analyze', progress: 0, message: t('musicEdit.analyzing') });
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  }, [project, rel, t, vocalOn]);

  /* poll the one task; the route keeps one running at a time */
  React.useEffect(() => {
    if (!taskId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async (): Promise<void> => {
      try {
        const next = await api.musicEditTask(taskId);
        if (stopped) return;
        setTask(next);
        if (next.state === 'running') { timer = setTimeout(() => { void tick(); }, 250); return; }
        setTaskId(null);
        if (next.state === 'error') { setError(next.error ?? t('musicEdit.failed')); return; }
        if (next.state === 'cancelled') return;
        if (next.analysisId) analysisRef.current = next.analysisId;
        if (next.summary) setSummary(next.summary);
        if (!next.plan) return;
        const live = latest.current;
        const base = live.musicEdit ?? live.plan;
        const nextPlan = asMusicEdit(next.plan, next.analysisId, base?.selected ?? 0);
        setPlan(nextPlan);
        setTargetMs(clampTarget(nextPlan.targetMs));
        if (!live.loc) return;
        /* the first plan, and every Live Trim replan, is written at once: the timeline must show what was heard */
        const failed = await writeMusicEdit(live.loc, nextPlan);
        if (failed) setError(failed);
        else live.onSeek?.(live.startMs);
      } catch (e) {
        if (!stopped) setError(String(e instanceof Error ? e.message : e));
      }
    };
    void tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [taskId, t, writeMusicEdit]);

  /* a right-click entry arrives once per click; `n` makes the same click distinguishable from the last */
  React.useEffect(() => {
    if (!ask || ask.n === askSeen.current) return;
    askSeen.current = ask.n;
    if (ask.mode === 'beats') { void startAnalyze(); onAsked?.(); return; }
    if (ask.mode === 'live') {
      setLiveTrim(true);
      if (ask.targetMs != null) { void startPlan(ask.targetMs); onAsked?.(); return; }
    }
    onAsked?.();
  }, [ask, plan, musicEdit, startAnalyze, startPlan, onAsked, setLiveTrim]);

  /** Write the version chosen, as one whole `musicEdit` (one undo step). */
  const selectVersion = React.useCallback(async (index: number, audition: boolean): Promise<void> => {
    const base = plan ?? musicEdit;
    if (!base || !block.loc) return;
    const next = { ...base, selected: index };
    setPlan(next);
    setError(null);
    const failed = await writeMusicEdit(block.loc, next);
    if (failed) { setError(failed); return; }
    onSeek?.(block.startMs);
    if (audition) onAudition?.(block, next.versions[index]?.actualMs ?? next.actualMs);
  }, [plan, musicEdit, block, writeMusicEdit, onSeek, onAudition]);

  const remove = React.useCallback(async (): Promise<void> => {
    if (!block.loc) return;
    const failed = await writeMusicEdit(block.loc, null);
    if (failed) setError(failed);
    else { setPlan(null); chooseTarget(block.endMs - block.startMs); }
  }, [block.loc, block.endMs, block.startMs, writeMusicEdit, chooseTarget]);

  const shown = plan ?? musicEdit ?? null;
  const selected = shown?.selected ?? 0;
  const progress = Math.round((task?.progress ?? 0) * 100);
  const canAsk = Boolean(project && rel) && editable;
  const current = shown?.versions[selected];

  return (
    <Section
      id="music-edit"
      title={t('musicEdit.title')}
      aside={shown ? (
        <SectionAction label={t('musicEdit.remove')} onClick={() => { void remove(); }} disabled={!editable || running}>
          <Trash2 size={11} />
        </SectionAction>
      ) : null}
    >
      <p className="text-[10.5px] leading-[1.45] text-[var(--text-muted)]">{t('musicEdit.hint')}</p>

      {error ? <p role="alert" data-music-edit-error className="rounded-[5px] bg-red-500/10 px-2 py-1.5 text-[10.5px] text-red-600 dark:text-red-300">{error}</p> : null}

      {running ? (
        <div data-music-edit-progress className="flex flex-col gap-1.5 rounded-[5px] bg-[var(--bg-field)] px-2 py-2">
          <div className="flex items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
            <RefreshCw size={11} className="animate-spin" />
            <span className="min-w-0 flex-1 truncate">{task?.message ?? (task?.phase === 'analyze' ? t('musicEdit.analyzing') : t('musicEdit.planning'))}</span>
            <span className="tabular-nums">{progress}%</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-[var(--border)]">
            <div className="h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.max(4, progress)}%` }} />
          </div>
          <button type="button" className="self-start text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
            onClick={() => { if (taskId) void api.musicEditCancel(taskId).catch(() => {}); }}>
            {t('musicEdit.cancel')}
          </button>
        </div>
      ) : null}

      <Row>
        <span className="contents" data-music-edit-target>
          <NumField
            label={t('musicEdit.targetLength')}
            word
            value={targetMs / 1000}
            unit="s"
            step={0.1}
            min={MIN_MS / 1000}
            max={MAX_MS / 1000}
            disabled={!editable || running}
            onPreview={(n) => chooseTarget(n * 1000)}
            onCommit={(n) => {
              const next = clampTarget(n * 1000);
              chooseTarget(next);
              if (liveTrim) void startPlan(next);
            }}
          />
        </span>
        <div className="flex items-stretch gap-1">
          <button
            type="button"
            data-music-edit-generate
            className="flex h-[26px] min-w-0 flex-1 items-center justify-center gap-1 rounded-[5px] bg-[var(--accent)] px-2 text-[10.5px] font-medium text-[var(--on-accent)] transition disabled:opacity-40"
            disabled={!canAsk || running}
            onClick={() => { void startPlan(); }}
          >
            <Sparkles size={12} />{shown ? t('musicEdit.replan') : t('musicEdit.generate')}
          </button>
          {!shown ? (
            <button type="button" title={t('musicEdit.detect')} aria-label={t('musicEdit.detect')}
              className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40"
              disabled={!canAsk || running} onClick={() => { void startAnalyze(); }}>
              <Music2 size={12} />
            </button>
          ) : null}
        </div>
      </Row>

      {/* Live Trim: the length is dragged, and the plan follows when the hand lets go */}
      <div className="flex flex-col gap-1 rounded-[5px] bg-[var(--bg-field)] px-2 py-1.5" data-music-edit-live={liveTrim ? 'on' : 'off'}>
        <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--text)]">
          <input type="checkbox" checked={liveTrim} disabled={!editable || running}
            onChange={(e) => setLiveTrim(e.target.checked)} className="h-3 w-3 accent-[var(--accent)]" />
          <span>{t('musicEdit.liveTrim')}</span>
          <span className="ml-auto text-[10px] text-[var(--text-faint)]">{t('musicEdit.liveTrimHint')}</span>
        </label>
        {liveTrim ? (
          <input
            type="range"
            aria-label={t('musicEdit.targetLength')}
            min={MIN_MS} max={Math.max(MIN_MS + 100, Math.min(MAX_MS, shown?.durationMs ?? MAX_MS))}
            step={100} value={targetMs}
            disabled={!editable || running}
            className="h-1 w-full cursor-ew-resize accent-[var(--accent)]"
            onChange={(e) => setTargetMs(Number(e.target.value))}
            onPointerUp={() => { void startPlan(targetMs); }}
            onKeyUp={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') void startPlan(targetMs); }}
          />
        ) : null}
      </div>

      {/* SCNet is optional: on a slower machine the editor still works without it, and the switch decides before analysis */}
      <label className="flex cursor-pointer items-center gap-1.5 rounded-[5px] bg-[var(--bg-field)] px-2 py-1.5 text-[10.5px] text-[var(--text)]">
        <input
          type="checkbox"
          data-music-edit-vocal
          aria-label={t('musicEdit.vocalToggle')}
          checked={vocalOn}
          disabled={!editable || running}
          onChange={(e) => setVocal(e.target.checked)}
          className="h-3 w-3 accent-[var(--accent)]"
        />
        <span>{t('musicEdit.vocalToggle')}</span>
        <span className="ml-auto text-[10px] text-[var(--text-faint)]">{t('musicEdit.vocalToggleHint')}</span>
      </label>

      {/* Exact fill is optional: bar alignment is DaVinci's default, and only a small gap can be filled with the source tail */}
      <label className="flex cursor-pointer items-center gap-1.5 rounded-[5px] bg-[var(--bg-field)] px-2 py-1.5 text-[10.5px] text-[var(--text)]">
        <input
          type="checkbox"
          data-music-edit-exact
          aria-label={t('musicEdit.exactToggle')}
          checked={exactOn}
          disabled={!editable || running}
          onChange={(e) => setExact(e.target.checked)}
          className="h-3 w-3 accent-[var(--accent)]"
        />
        <span>{t('musicEdit.exactToggle')}</span>
        <span className="ml-auto text-[10px] text-[var(--text-faint)]">{t('musicEdit.exactToggleHint')}</span>
      </label>

      {summary && !shown ? (
        <p className="text-[10.5px] text-[var(--text-muted)]">
          {t('musicEdit.detected')
            .replace('{bpm}', String(Math.round(Number(summary.bpm) || 0)))
            .replace('{meter}', String(summary.meter ?? 4))
            .replace('{bars}', String(summary.bars ?? '—'))}
        </p>
      ) : null}

      {!vocalOn ? (
        <p data-music-edit-vocal-off className="text-[10px] leading-[1.4] text-[var(--text-faint)]">{t('musicEdit.vocalOff')}</p>
      ) : vocal ? (
        <p className="text-[10px] leading-[1.4] text-[var(--text-faint)]">
          {vocal.state === 'ready'
            ? t('musicEdit.vocalReady')
              .replace('{model}', String(vocal.model ?? 'SCNet').toUpperCase())
              .replace('{provider}', String(vocal.provider ?? 'CPU'))
            : vocal.state === 'quiet'
              ? t('musicEdit.vocalQuiet')
              : t('musicEdit.vocalMissing')}
        </p>
      ) : null}

      {shown ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <SubLabel>{t('musicEdit.versions')}</SubLabel>
            <span className="text-[10px] tabular-nums text-[var(--text-faint)]">
              {Math.round(shown.bpm)} BPM · {shown.meter}/4 · {t('musicEdit.targetShort')} {timeText(shown.targetMs)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label={t('musicEdit.versions')}>
            {shown.versions.map((v, i) => {
              const on = i === selected;
              return (
                <div key={v.profile + i} className={`relative rounded-[6px] border p-1.5 transition ${on ? 'border-[var(--accent)] bg-[var(--accent)]/10' : 'border-[var(--border)] bg-[var(--bg-field)]'}`}>
                  <button type="button" role="radio" aria-checked={on} disabled={!editable || running}
                    className="block w-full text-left disabled:opacity-50"
                    onClick={() => { void selectVersion(i, false); }}>
                    <span className="flex items-center gap-1 text-[10.5px] font-medium text-[var(--text)]">
                      {on ? <Check size={11} className="shrink-0 text-[var(--accent)]" /> : <span className="w-[11px] shrink-0" />}
                      {t(`musicEdit.profile.${v.profile}`)}
                    </span>
                    <span className="mt-0.5 block text-[10px] tabular-nums text-[var(--text-muted)]">
                      {timeText(v.actualMs)} · {t('musicEdit.bars').replace('{n}', String(Math.max(1, Math.round(v.actualMs / (shown.barMs || 1)))))}
                    </span>
                  </button>
                  <button type="button" aria-label={t('musicEdit.audition')} title={t('musicEdit.audition')}
                    className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
                    disabled={!editable || running}
                    onClick={() => { void selectVersion(i, true); }}>
                    <Play size={11} />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" className="flex h-[24px] flex-1 items-center justify-center gap-1 rounded-[5px] bg-[var(--bg-field)] text-[10px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              disabled={!editable || running} onClick={() => { if (current) onAudition?.(block, current.actualMs); }}>
              <Play size={10} />{t('musicEdit.audition')}
            </button>
            <span className="text-[9.5px] text-[var(--text-faint)]">{t('musicEdit.applied')}</span>
          </div>
          {shown.warnings?.length ? (
            <p className="text-[10px] leading-[1.4] text-amber-600 dark:text-amber-300">{shown.warnings.slice(0, 3).join(' · ')}</p>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}
