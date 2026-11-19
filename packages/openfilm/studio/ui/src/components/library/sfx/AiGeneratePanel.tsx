/**
 * A sound effect or a piece of music made on this computer (Settings → Services → Local services, from the assets
 * drawer): what to make, how long, and the few things the model takes, sent to studio/server/local-models.mjs's
 * `POST /api/local-models/generate`.
 *
 * That is one request: nothing comes back while it runs, so the panel says which step the run is at from how long the
 * request has been in (preparing the model, loading the weights, making it, writing the file) and how long that has
 * taken — never a made-up bar. Cancel aborts the request, and the server stops the run with it.
 *
 * What is made lands in the project (the response's `path`) and in Saved under `saved/generated/`: the panel lists those
 * under it, each played by one <audio> (the same `/api/saved/file` the media pane reads).
 */
import React from 'react';
import { AudioWaveform, Check, Music, Play, Sparkles, Square, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import { useLocalModelFolders, useLocalModels } from '@/lib/local-models';
import { useProviders } from '@/lib/providers';
import { refreshSaved, savedActions } from '@/lib/saved';
import { recycleRefusalWords } from '@/lib/recycle';
import { clearResourceDrag, dragPicture, setResourceDragData, type ResourceDragItem } from '@/lib/resource-drag';
import { RadioPills } from '../audio/RadioPills';
import { AudioPeakWave, savedWaveUrl } from '../audio/AudioPeakWave';
import { AudioClipDialog, type AudioClipSource } from '../audio/AudioClipDialog';

type Verb = 'sfx' | 'music';

/* what each kind takes: the seconds it may run for, and the length it starts at */
const LIMITS: Record<Verb, { min: number; max: number; start: number }> = {
  /* what `openfilm get` itself takes for each verb (studio/server/get.mjs VERBS), so nothing asked here is refused */
  sfx: { min: 0.5, max: 22, start: 3 },
  music: { min: 3, max: 300, start: 30 },
};

/* the one model each kind has, while the list from the server has not been read yet (or has none). */
const ALONE: Record<Verb, { id: string; name: string; memoryMb: number }> = {
  sfx: { id: 'stable-audio-3-small-sfx', name: 'Stable Audio 3 Small', memoryMb: 1600 },
  music: { id: 'ace-step-1.5-turbo', name: 'ACE-Step 1.5 Turbo', memoryMb: 2600 },
};

/** Where the server keeps what it makes here, as the library's paths name it. */
const GENERATED = 'saved/generated/';

/** The filename prefix each verb's generations carry in Saved. saved.mjs flattens with basename(rel), so there
    are no `audio/sfx`-style directories here — only these prefixes tell the two routes apart. */
const GENERATED_PREFIX: Record<Verb, string[]> = {
  sfx: ['sfx-'],
  music: ['music-'],
};
/** The basename of a Saved path (the Saved layer is flat, but read the name defensively). */
const basenameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

const STEPS_MAX = 8;

const FIELD = 'w-full rounded-md bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'block text-[11.5px] font-medium text-[var(--text-faint)]';

/** Where a run is: 'running' says its step by how long it has taken; 'write' is the response read and Saved listed. */
type Phase = 'running' | 'write' | 'done' | 'failed' | 'cancelled';
interface Run { phase: Phase; path?: string; saved?: string; error?: string }

const STAGE_TEXT = { prepare: 'aiAudio.stagePrepare', load: 'aiAudio.stageLoad', run: 'aiAudio.stageRun', write: 'aiAudio.stageWrite' } as const;

const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function AiGeneratePanel({ verb, folder, onGenerated }: {
  verb: Verb;
  /** the project's own folder: what is made lands in it (the server refuses one that has no film.html) */
  folder?: string;
  /** the file made, as the project names it (`audio/sfx/…wav`) */
  onGenerated?: (path: string) => void;
}) {
  const t = useT();
  const { models } = useLocalModels();
  const { data: folders } = useLocalModelFolders();
  const providers = useProviders();
  const limits = LIMITS[verb];
  const root = (folder ?? '').trim();

  const [prompt, setPrompt] = React.useState('');
  const [secondsText, setSecondsText] = React.useState(String(limits.start));
  const [lyrics, setLyrics] = React.useState('');
  const [style, setStyle] = React.useState('');
  const [seed, setSeed] = React.useState('');
  const [stepsText, setStepsText] = React.useState('8');
  const [vocalMode, setVocalMode] = React.useState<'vocal' | 'instrumental'>('vocal');
  const [run, setRun] = React.useState<Run | null>(null);
  const [startedAt, setStartedAt] = React.useState<number | null>(null);
  const [clock, setClock] = React.useState(() => Date.now());
  /** 正在跑的这件还剩多久、还能再等几次；到点前两分钟才把「继续等待」摆出来（§3.2-D） */
  const [wait, setWait] = React.useState<{ deadlineAt: number; extended: number; extendMax: number } | null>(null);
  const taskId = React.useRef<string | null>(null);
  const [mine, setMine] = React.useState<{ path: string; name: string }[] | null>(null);
  /* the made thing being previewed, and the one armed for deleting (a second click within the beat deletes it) */
  const [clip, setClip] = React.useState<AudioClipSource | null>(null);
  const [armed, setArmed] = React.useState<string | null>(null);
  const [delError, setDelError] = React.useState<string | null>(null);

  const abort = React.useRef<AbortController | null>(null);
  const disarmed = React.useRef(0);

  /* a new kind starts its own length again */
  React.useEffect(() => { setSecondsText(String(LIMITS[verb].start)); }, [verb]);

  /* how long the run has been in, a few times a second */
  React.useEffect(() => {
    if (startedAt === null) return undefined;
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const elapsed = startedAt === null ? 0 : Math.max(0, (clock - startedAt) / 1000);

  /* 运行中每 10s 问一次剩余时间：到点前问人要不要继续等，而不是到点后才说超时（§3.2-D） */
  React.useEffect(() => {
    if (startedAt === null) return undefined;
    let stopped = false;
    const ask = async () => {
      const id = taskId.current;
      if (!id) return;
      try {
        const res = await fetch(`/api/local-models/runs/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const data = await res.json() as { state?: string; deadlineAt?: number; extended?: number; extendMax?: number };
        if (stopped) return;
        if (data.state === 'running' && typeof data.deadlineAt === 'number') {
          setWait({ deadlineAt: data.deadlineAt, extended: data.extended ?? 0, extendMax: data.extendMax ?? 2 });
        } else {
          setWait(null);
        }
      } catch { /* 运行本身的回答才是准的，问不到就不问 */ }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), 10_000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [startedAt]);

  /* 继续等待：+10 分钟，最多两次；服务端到上限后不再加 */
  const waitMore = async () => {
    const id = taskId.current;
    if (!id) return;
    try {
      const res = await fetch(`/api/local-models/runs/${encodeURIComponent(id)}/extend`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const data = await res.json() as { ok?: boolean; deadlineAt?: number; extended?: number; extendMax?: number };
      if (data.ok && typeof data.deadlineAt === 'number') {
        setWait({ deadlineAt: data.deadlineAt, extended: data.extended ?? 0, extendMax: data.extendMax ?? 2 });
      }
    } catch { /* 加不上就让它按原时限结束 */ }
  };

  /* a request still in when the panel goes stops the run too (the server aborts on the closed request) */
  React.useEffect(() => () => {
    abort.current?.abort();
    window.clearTimeout(disarmed.current);
  }, []);

  const seconds = within(Number(secondsText) || limits.start, limits.min, limits.max);
  const steps = within(Math.round(Number(stepsText) || STEPS_MAX), 1, STEPS_MAX);
  const estimate = verb === 'music' ? Math.round(seconds * 4) : 0;

  /* the kind's models: the release list, then what this kind's own folders hold (global subscription), else the one
     it is made with. The provider is offered by the server's usable() now, so a scan: choice can be shown too. */
  const perKind = folders?.[verb];
  const found = (models ?? []).filter((m) => m.kind === verb);
  const scanned = (perKind?.models ?? []).filter((m) => m.kind === verb);
  const options = found.length
    ? found.map((m) => ({ id: m.id, name: m.name, memoryMb: m.memoryMb }))
    : [ALONE[verb]];
  /* 真源一元化: providers.state.model[verb] (written by Settings, and by the workbench's AudioModelBar) is the single
     source of truth; this kind's per-kind selected is the fallback. No global folders.selected priority — that used to
     couple the kinds. A scan: id names the weight file directly, so body.model below stays exactly the chosen id. */
  const ids = [...found.map((m) => m.id), ...scanned.map((m) => m.id), ALONE[verb].id];
  const source = providers.state?.model[verb] ?? perKind?.selected;
  const chosen = source && ids.includes(source) ? source : options[0].id;
  /* Yue2 weights demand a style tag; the server throws without one, so gate the button here. */
  const needsStyle = verb === 'music' && /yue2/i.test(chosen) && !style.trim();
  /* the server answered, and has no model of this kind: say where it is set up instead of hiding the panel */
  const absent = models !== null && found.length === 0;

  const readMine = React.useCallback(async () => {
    try {
      const res = await fetch('/api/saved/files', { cache: 'no-store' });
      const body = await res.json().catch(() => null) as { files?: Array<{ path?: unknown }> } | null;
      const prefixes = GENERATED_PREFIX[verb];
      const made = (body?.files ?? [])
        .map((f) => (typeof f.path === 'string' ? f.path : ''))
        .filter((path) => path.startsWith(GENERATED) && prefixes.some((p) => basenameOf(path).startsWith(p)))
        .map((path) => ({ path, name: path.slice(GENERATED.length) }))
        .reverse();
      setMine(made);
    } catch {
      setMine([]);
    }
  }, [verb]);
  React.useEffect(() => { void readMine(); }, [readMine]);

  /* What a drag of one made sound carries: its Saved copy, which ProjectView's saved branch brings into the project. */
  const dragItemOf = (f: { path: string; name: string }): ResourceDragItem =>
    ({ path: f.path, name: f.name, kind: 'audio', saved: f.path });

  /* One sound, previewed: its part picked there is the part a drag carries (see AudioClipDialog).
     The Saved copy is what is dropped — ProjectView's saved branch copies it into the project when it lands. */
  const preview = (f: { path: string; name: string }) => {
    setDelError(null);
    setClip({
      name: f.name,
      playUrl: `/api/saved/file?path=${encodeURIComponent(f.path)}`,
      peaksUrl: savedWaveUrl(f.path),
      dragBase: dragItemOf(f),
    });
  };

  /* Deleting only ever takes the Saved copy (`saved/generated/…`): the project's own copy and the timeline's clips are
     made from it when it was dropped, so nothing on the timeline points at what goes. A refused delete (409, in use)
     keeps the row and says why — the list never shows a thing that is still on disk. */
  const remove = async (path: string) => {
    if (armed !== path) {
      setDelError(null);
      setArmed(path);
      window.clearTimeout(disarmed.current);
      disarmed.current = window.setTimeout(() => setArmed((cur) => (cur === path ? null : cur)), 3000);
      return;
    }
    setArmed(null);
    window.clearTimeout(disarmed.current);
    const answer = await savedActions.remove(path);
    if (answer !== 'ok') {
      const why = typeof answer === 'string' ? t('saved.inUse') : recycleRefusalWords(t, answer);
      setDelError(t('aiAudio.deleteFailed').replace('{why}', why));
      await readMine();
      return;
    }
    await readMine();
    refreshSaved();
  };

  const busy = run?.phase === 'running' || run?.phase === 'write';
  const stage: keyof typeof STAGE_TEXT = run?.phase === 'write' ? 'write' : elapsed < 2 ? 'prepare' : elapsed < 8 ? 'load' : 'run';

  const generate = () => {
    /* 音乐没有「要做什么」：歌词与风格就是它要的全部；词可空，风格必有。服务端的 prompt 只是兜底必填。
       Instrumental only needs the style: the lyrics stay in state but never enter the request; body.instrumental
       tells the engine to run without vocals. */
    const instrumental = verb === 'music' && vocalMode === 'instrumental';
    const asked = verb === 'music' ? (instrumental ? style.trim() : (lyrics.trim() || style.trim())) : prompt.trim();
    if (!asked || !root || busy || (verb === 'music' && !style.trim())) return;
    const controller = new AbortController();
    abort.current = controller;
    const at = Date.now();
    const task = `r${at.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    taskId.current = task;
    setWait(null);
    setClock(at);
    setStartedAt(at);
    setRun({ phase: 'running' });

    const seedNumber = Number(seed.trim());
    const body: Record<string, unknown> = {
      folder: root, verb, prompt: asked, seconds, model: chosen, steps, taskId: task,
      ...(seed.trim() && Number.isFinite(seedNumber) ? { seed: seedNumber } : {}),
      ...(verb === 'music' && !instrumental && lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
      ...(verb === 'music' && instrumental ? { instrumental: true } : {}),
      ...(verb === 'music' && style.trim() ? { style: style.trim() } : {}),
    };

    void (async () => {
      try {
        const res = await fetch('/api/local-models/generate', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal,
        });
        const answer = await res.json().catch(() => ({})) as { path?: string; saved?: string; error?: string };
        if (!res.ok) throw new Error(answer.error ?? `HTTP ${res.status}`);
        const path = typeof answer.path === 'string' ? answer.path : '';
        setRun({ phase: 'write' });
        refreshSaved();
        await readMine();
        setRun({ phase: 'done', path, saved: answer.saved });
        if (path) onGenerated?.(path);
      } catch (e) {
        if (controller.signal.aborted) { setRun({ phase: 'cancelled' }); return; }
        setRun({ phase: 'failed', error: e instanceof Error && e.message ? e.message : String(e) });
      } finally {
        abort.current = null;
        taskId.current = null;
        setWait(null);
        setStartedAt(null);
      }
    })();
  };

  const cancel = () => abort.current?.abort();

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-y-auto px-3 pb-[calc(var(--drawer-under,0px)+14px)] pt-2.5">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--bg-field)] text-[var(--text)]">
          {verb === 'music' ? <Music size={15} strokeWidth={1.75} /> : <AudioWaveform size={15} strokeWidth={1.75} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-[var(--text)]">{t('aiAudio.title')}</div>
          <div className="truncate text-[11px] text-[var(--text-faint)]">{t(`settings.local.kinds.${verb}`)} · {t('settings.local.tagline')}</div>
        </div>
      </div>

      {verb === 'sfx' ? (
        <>
          <label className={`${LABEL} mt-3`} htmlFor="ai-audio-prompt">{t('aiAudio.prompt')}</label>
          <textarea id="ai-audio-prompt" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)}
            placeholder={t('aiAudio.promptHint')} className={`${FIELD} mt-1 resize-none leading-relaxed`} />
        </>
      ) : null}

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="shrink-0">
          <label className={LABEL} htmlFor="ai-audio-seconds">{t('aiAudio.seconds')}</label>
          <input id="ai-audio-seconds" type="number" inputMode="decimal" min={limits.min} max={limits.max}
            step={verb === 'music' ? 1 : 0.5} value={secondsText} onChange={(e) => setSecondsText(e.target.value)}
            onBlur={() => setSecondsText(String(seconds))} className={`${FIELD} mt-1 w-[88px] tabular-nums`} />
        </div>
        <div className="min-w-0 pb-1 text-[11px] leading-snug text-[var(--text-faint)]">
          <div className="tabular-nums">{`${limits.min}–${limits.max} s`}</div>
          <div>{t('aiAudio.estimateLabel')}: {verb === 'music' ? t('aiAudio.estimateSeconds').replace('{n}', String(estimate)) : t('aiAudio.estimateInstant')}</div>
        </div>
      </div>

      {verb === 'music' ? (
        <>
          <div className="mt-3">
            <RadioPills
              ariaLabel={t('aiAudio.vocal.label')}
              options={[{ id: 'vocal', label: t('aiAudio.vocal.withVocals') },
                { id: 'instrumental', label: t('aiAudio.vocal.instrumental') }]}
              value={vocalMode} onChange={(v) => setVocalMode(v as 'vocal' | 'instrumental')} />
          </div>
          {vocalMode === 'vocal' ? (
            <>
              <label className={`${LABEL} mt-3`} htmlFor="ai-audio-lyrics">{t('aiAudio.lyrics')}</label>
              <textarea id="ai-audio-lyrics" rows={2} value={lyrics} onChange={(e) => setLyrics(e.target.value)}
                placeholder={t('aiAudio.lyricsHint')} className={`${FIELD} mt-1 resize-none leading-relaxed`} />
            </>
          ) : null}

          <label className={`${LABEL} mt-3`} htmlFor="ai-audio-style">{t('aiAudio.style')}</label>
          <input id="ai-audio-style" value={style} onChange={(e) => setStyle(e.target.value)}
            placeholder={t('aiAudio.styleHint')} className={`${FIELD} mt-1`} />
          <p className={`mt-1 text-[11px] leading-snug ${needsStyle ? 'text-[var(--err)]' : 'text-[var(--text-faint)]'}`}>{t('aiAudio.styleNeeds')}</p>
        </>
      ) : null}

      <div className="mt-3 grid grid-cols-1 gap-2 @[300px]:grid-cols-2">
        <div className="min-w-0">
          <label className={LABEL} htmlFor="ai-audio-seed">{t('aiAudio.seed')}</label>
          <input id="ai-audio-seed" value={seed} onChange={(e) => setSeed(e.target.value)}
            placeholder={t('aiAudio.seedHint')} className={`${FIELD} mt-1 tabular-nums`} />
        </div>
        <div className="min-w-0">
          <label className={LABEL} htmlFor="ai-audio-steps">{t('aiAudio.steps')}</label>
          <input id="ai-audio-steps" type="number" inputMode="numeric" min={1} max={STEPS_MAX} value={stepsText}
            onChange={(e) => setStepsText(e.target.value)} onBlur={() => setStepsText(String(steps))}
            className={`${FIELD} mt-1 tabular-nums`} />
        </div>
      </div>

      {absent ? (
        <div className="mt-2 rounded-lg bg-[var(--bg-field)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
          <div>{t('aiAudio.noModel')}</div>
          <div className="mt-1 text-[var(--text-faint)]">{t('aiAudio.goSettings')}</div>
        </div>
      ) : null}
      {root ? null : <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--err)]">{t('aiAudio.noFolder')}</p>}

      <div className="mt-3 flex items-center gap-2">
        {busy ? (
          <button type="button" onClick={cancel}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
            <Square size={11} fill="currentColor" />{t('aiAudio.cancel')}
          </button>
        ) : (
          <button type="button" onClick={generate}
            disabled={!root || needsStyle || (verb === 'music' ? !style.trim() : !prompt.trim())}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--on-accent)] hover:brightness-110 disabled:cursor-default disabled:opacity-40">
            <Sparkles size={13} />{t('aiAudio.generate')}
          </button>
        )}
        {busy ? <span className="text-[11px] tabular-nums text-[var(--text-faint)]">{Math.floor(elapsed)} s</span> : null}
      </div>

      {run ? (
        <div className="mt-2.5 rounded-lg bg-[var(--bg-field)] px-2.5 py-2 text-[11.5px] leading-relaxed">
          {busy ? (
            <>
              <div className="text-[var(--text)]">{t(STAGE_TEXT[stage])}</div>
              {stage === 'load' ? <div className="mt-1 text-[var(--text-muted)]">{t('aiAudio.firstRun')}</div> : null}
              {stage === 'run' && verb === 'music' && elapsed > estimate ? <div className="mt-1 text-[var(--text-muted)]">{t('aiAudio.stillRunning')}</div> : null}
              {wait && wait.deadlineAt - clock <= 120_000 ? (
                <div className="mt-1.5 rounded-md border border-[var(--border)] px-2 py-1.5">
                  <div className="text-[var(--text-muted)]">{t('aiAudio.slowLoad')}</div>
                  <div className="mt-1 flex items-center gap-2">
                    <button type="button" onClick={() => void waitMore()} disabled={wait.extended >= wait.extendMax}
                      className="inline-flex h-6 items-center rounded border border-[var(--border)] px-2 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
                      {t('aiAudio.waitMore')}
                    </button>
                    <span className="text-[11px] tabular-nums text-[var(--text-faint)]">
                      {t('aiAudio.waitsLeft').replace('{n}', String(Math.max(0, wait.extendMax - wait.extended)))}
                    </span>
                  </div>
                </div>
              ) : null}
            </>
          ) : run.phase === 'done' ? (
            <>
              <div className="flex items-center gap-1.5 font-medium text-[var(--ok)]"><Check size={12} />{t('aiAudio.done')}</div>
              <div className="mt-0.5 break-all font-mono text-[11px] text-[var(--text-muted)]">{run.path}</div>
              {run.saved ? <div className="mt-1 text-[var(--text-muted)]">{t('aiAudio.savedToMine')}</div> : null}
            </>
          ) : run.phase === 'failed' ? (
            <>
              <div className="text-[var(--err)]">{t('aiAudio.error')}</div>
              <div className="mt-0.5 whitespace-pre-wrap text-[var(--text-muted)]">{run.error}</div>
            </>
          ) : run.phase === 'cancelled' ? (
            <div className="text-[var(--text-muted)]">{t('aiAudio.cancelled')}</div>
          ) : null}
        </div>
      ) : null}

      <div className="mt-5 border-t border-[var(--border)] pt-2.5">
        <div className="text-[11px] font-medium text-[var(--text-faint)]">{t('aiAudio.mine')}</div>
        {mine === null ? null : mine.length ? (
          <div className="mt-1.5 flex flex-col gap-0.5">
            {mine.map((f) => (
              <div key={f.path} data-mine-row={f.path} draggable
                onDragStart={(e) => {
                  setResourceDragData(e.dataTransfer, dragItemOf(f));
                  dragPicture(e);
                  e.dataTransfer.effectAllowed = 'copyMove';
                }}
                onDragEnd={() => clearResourceDrag()}
                className="group flex h-8 items-center gap-1.5 rounded-md pl-1.5 pr-1 hover:bg-[var(--bg-field)]">
                <button type="button" onClick={() => preview(f)} title={f.path}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left text-[12px] text-[var(--text)]">
                  <Play size={10} fill="currentColor" className="shrink-0 text-[var(--text-faint)]" />
                  <span className="w-[38%] min-w-0 shrink-0 truncate">{f.name}</span>
                  <AudioPeakWave url={savedWaveUrl(f.path)} className="h-4 min-w-0 flex-1" />
                </button>
                <button type="button" onClick={() => void remove(f.path)}
                  aria-label={t('aiAudio.delete')} title={armed === f.path ? t('aiAudio.deleteConfirm') : t('aiAudio.delete')}
                  className={`inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] ${armed === f.path
                    ? 'bg-[var(--err)] text-[var(--on-accent)]'
                    : 'text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--err)]'}`}>
                  <Trash2 size={11} />{armed === f.path ? t('aiAudio.deleteConfirm') : null}
                </button>
              </div>
            ))}
          </div>
        ) : <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('aiAudio.noMine')}</p>}
        {delError ? <p className="mt-1 text-[11px] leading-snug text-[var(--err)]">{delError}</p> : null}
      </div>

      <AudioClipDialog source={clip} onClose={() => setClip(null)} />
    </div>
  );
}
