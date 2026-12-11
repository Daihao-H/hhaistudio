/**
 * A sound effect or a piece of music made on this computer (Settings → Services → Local services, from the assets
 * drawer): what to make, how long, and the few things the model takes, sent to studio/server/local-models.mjs's
 * `POST /api/local-models/generate`.
 *
 * 请求只负责开跑：POST 立即返回 taskId，任务在后台跑；界面按 taskId 轮询 `/api/local-models/runs/<id>` 拿进度与结果，
 * 所以切走界面、关掉抽屉、换个项目再回来，任务都不会中断。taskId 记在 sessionStorage 里（退出应用即失效），
 * 回来时接着看同一件事。
 *
 * 进度按已花的时间说走到哪一步（准备模型、加载权重、推理、写文件），不编进度条。取消是请服务端停下这次运行。
 *
 * What is made lands in the project (the response's `path`) and in Saved under `saved/generated/`; the workbench's own
 * results list (`audioWork.results`) is where it is then seen.
 */
import React from 'react';
import { AudioWaveform, Check, Music, Sparkles, Square } from 'lucide-react';
import { useT } from '@/i18n';
import { useLocalModelFolders, useLocalModels } from '@/lib/local-models';
import { useProviders } from '@/lib/providers';
import { refreshSaved } from '@/lib/saved';
import { RadioPills } from '../audio/RadioPills';
import { AddToTimelineButton } from '../../ai/AddToTimelineButton';
import { useMediaPresence } from '../../ai/media-presence';
import { preferredAudioModel } from './lib/audioModelDefault';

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

const STEPS_MAX = 8;

/* 正在跑（或刚跑完还没取走）的那件事，按「类别 + 项目」记着：切走界面再回来接着看；退出应用即失效 */
const runKey = (verb: Verb, folder: string) => `openfilm.ai.${verb}.${folder}`;

const FIELD = 'w-full rounded-md bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'block text-[11.5px] font-medium text-[var(--text-faint)]';

/** Where a run is: 'running' says its step by how long it has taken; 'write' is the response read and Saved listed. */
type Phase = 'running' | 'write' | 'done' | 'failed' | 'cancelled';
interface Run { phase: Phase; path?: string; error?: string }

const STAGE_TEXT = { prepare: 'aiAudio.stagePrepare', load: 'aiAudio.stageLoad', run: 'aiAudio.stageRun', write: 'aiAudio.stageWrite' } as const;

const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function AiGeneratePanel({ verb, folder, projectId, onAdd, onGenerated }: {
  verb: Verb;
  /** the project's own folder: what is made lands in it (the server refuses one that has no film.html) */
  folder?: string;
  /** the project the made file belongs to: whether it is still there is asked of it */
  projectId?: string | null;
  /** put the made file on the film at the playhead */
  onAdd?: (path: string, durationMs?: number) => void;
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
  /* whether the file this run made is still there: one that was deleted is not offered */
  const present = useMediaPresence(projectId, run?.phase === 'done' && run.path ? [run.path] : []);
  const [startedAt, setStartedAt] = React.useState<number | null>(null);
  const [clock, setClock] = React.useState(() => Date.now());
  /** 正在跑的这件还剩多久、还能再等几次；到点前两分钟才把「继续等待」摆出来（§3.2-D） */
  const [wait, setWait] = React.useState<{ deadlineAt: number; extended: number; extendMax: number } | null>(null);
  const taskId = React.useRef<string | null>(null);
  /* POST 还没回来之前 busy 还是 false：连点两下会开出两个同样的任务，抢同一张卡、写同一个文件 */
  const submitting = React.useRef(false);

  /* 最新的 onGenerated：父组件每次渲染都会给一个新函数，放进 ref，轮询 effect 才不会被反复拆掉 */
  const onGeneratedRef = React.useRef(onGenerated);
  onGeneratedRef.current = onGenerated;
  /* a new kind starts its own length again */
  React.useEffect(() => { setSecondsText(String(LIMITS[verb].start)); }, [verb]);

  /* how long the run has been in, a few times a second */
  React.useEffect(() => {
    if (startedAt === null) return undefined;
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const elapsed = startedAt === null ? 0 : Math.max(0, (clock - startedAt) / 1000);

  /* 回来时接着看同一次运行：面板重挂载（切界面、关抽屉、换项目回来）也还在 */
  React.useEffect(() => {
    let held: { taskId?: string; at?: number } | null = null;
    try { held = JSON.parse(sessionStorage.getItem(runKey(verb, root)) ?? 'null') as { taskId?: string; at?: number } | null; } catch { held = null; }
    if (held?.taskId) {
      taskId.current = held.taskId;
      setClock(held.at ?? Date.now());
      setStartedAt(held.at ?? Date.now());
      setRun((cur) => cur ?? { phase: 'running' });
    }
  }, [verb, root]);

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

  const seconds = within(Number(secondsText) || limits.start, limits.min, limits.max);
  const steps = within(Math.round(Number(stepsText) || STEPS_MAX), 1, STEPS_MAX);
  const estimate = verb === 'music' ? Math.round(seconds * 4) : 0;

  /* the kind's models: the release list, then what this kind's own folders hold (global subscription), else the one
     it is made with. The provider is offered by the server's usable() now, so a scan: choice can be shown too. */
  const perKind = folders?.[verb];
  const found = (models ?? []).filter((m) => m.kind === verb && m.installed && m.on);
  const scanned = (perKind?.models ?? []).filter((m) => m.kind === verb);
  /* 真源一元化: providers.state.model[verb] (written by Settings, and by the workbench's AudioModelBar) is the single
     source of truth; this kind's per-kind selected is the fallback. No global folders.selected priority — that used to
     couple the kinds. A scan: id names the weight file directly, so body.model below stays exactly the chosen id. */
  const installed = [...found.map((m) => m.id), ...scanned.map((m) => m.id)];
  const ids = [...installed, ALONE[verb].id];
  const source = providers.state?.model[verb] ?? perKind?.selected;
  /* 没选过时：音乐先落在 ace_step（它尊重请求秒数，yue2 自己定整首长度）；本机一个可用模型都没有才用 ALONE 兜底 */
  const chosen = source && ids.includes(source) ? source : preferredAudioModel(verb, installed.length ? installed : [ALONE[verb].id]);
  /* yue2 的时长由引擎自己定，改不了；界面上的秒数因此对它隐藏，请求里也不带 seconds */
  const songs = verb === 'music' && /yue2/i.test(chosen);
  /* Yue2 weights demand a style tag; the server throws without one, so gate the button here. */
  const needsStyle = songs && !style.trim();
  /* the server answered, and has no model of this kind: say where it is set up instead of hiding the panel */
  const absent = models !== null && found.length === 0;

  /* 运行中每 2s 问一次状态：拿剩余时间、拿结果、或拿失败；问不到就下次再问（运行本身不依赖这个请求） */
  React.useEffect(() => {
    if (startedAt === null) return undefined;
    let stopped = false;
    /* 连着几次说「没有这个任务」才算失败：刚开跑与服务端短暂失联不算 */
    let misses = 0;
    const settle = (data: {
      state?: string; deadlineAt?: number; extended?: number; extendMax?: number;
      result?: { path?: unknown; saved?: unknown }; error?: { message?: unknown; code?: unknown };
    }) => {
      if (data.state === 'running') {
        misses = 0;
        if (typeof data.deadlineAt === 'number') setWait({ deadlineAt: data.deadlineAt, extended: data.extended ?? 0, extendMax: data.extendMax ?? 2 });
        return;
      }
      if (data.state === 'gone') {
        misses += 1;
        if (misses < 3) return;
      }
      /* 终态：先让秒数停下、把这次的记录收掉，再摆结果 —— 任何分支都不会把它留在「运行中」 */
      taskId.current = null;
      try { sessionStorage.removeItem(runKey(verb, root)); } catch { /* 无所谓 */ }
      setWait(null);
      setStartedAt(null);
      if (data.state === 'done') {
        const path = typeof data.result?.path === 'string' ? data.result.path : '';
        setRun({ phase: 'done', path });
        refreshSaved();
        if (path) onGeneratedRef.current?.(path);
      } else if (data.state === 'failed') {
        setRun(data.error?.code === 'cancelled'
          ? { phase: 'cancelled' }
          : { phase: 'failed', error: typeof data.error?.message === 'string' ? data.error.message : t('aiAudio.error') });
      } else {
        setRun({ phase: 'failed', error: t('aiAudio.taskGone') });
      }
    };
    const ask = async () => {
      const id = taskId.current;
      if (!id) return;
      try {
        const res = await fetch(`/api/local-models/runs/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const data = await res.json() as Parameters<typeof settle>[0];
        if (!stopped) settle(data);
      } catch { /* 运行本身的回答才是准的，问不到就不问 */ }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), 2000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [startedAt, verb, root, t]);

  const busy = run?.phase === 'running' || run?.phase === 'write';
  /* the file this run made, once it is done: what 「加入时间线」 would put on the film */
  const madePath = run?.phase === 'done' ? run.path ?? '' : '';
  const stage: keyof typeof STAGE_TEXT = run?.phase === 'write' ? 'write' : elapsed < 2 ? 'prepare' : elapsed < 8 ? 'load' : 'run';

  const generate = () => {
    /* 音乐没有「要做什么」：歌词与风格就是它要的全部；词可空，风格必有。服务端的 prompt 只是兜底必填。
       Instrumental only needs the style: the lyrics stay in state but never enter the request; body.instrumental
       tells the engine to run without vocals. */
    const instrumental = verb === 'music' && vocalMode === 'instrumental';
    const asked = verb === 'music' ? (instrumental ? style.trim() : (lyrics.trim() || style.trim())) : prompt.trim();
    if (!asked || !root || busy || submitting.current || (verb === 'music' && !style.trim())) return;
    submitting.current = true;
    const at = Date.now();
    const task = `r${at.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    setWait(null);
    setClock(at);
    setRun({ phase: 'running' });

    const seedNumber = Number(seed.trim());
    const body: Record<string, unknown> = {
      folder: root, verb, prompt: asked, model: chosen, steps, taskId: task,
      /* yue2 的时长由引擎定：不问、不发 */
      ...(songs ? {} : { seconds }),
      ...(seed.trim() && Number.isFinite(seedNumber) ? { seed: seedNumber } : {}),
      ...(verb === 'music' && !instrumental && lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
      ...(verb === 'music' && instrumental ? { instrumental: true } : {}),
      ...(verb === 'music' && style.trim() ? { style: style.trim() } : {}),
    };

    void (async () => {
      try {
        const res = await fetch('/api/local-models/generate', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        });
        const answer = await res.json().catch(() => ({})) as { error?: string; taskId?: string };
        if (!res.ok) throw new Error(answer.error ?? `HTTP ${res.status}`);
        /* 202：任务已经登记，进度与结果由上面的轮询接手（不在这里等）。采用服务端的 taskId，再开始读计时 */
        const id = typeof answer.taskId === 'string' && answer.taskId ? answer.taskId : task;
        taskId.current = id;
        try { sessionStorage.setItem(runKey(verb, root), JSON.stringify({ taskId: id, at })); } catch { /* 记不住也只是回来时看不到这次进度 */ }
        setStartedAt(at);
      } catch (e) {
        if (taskId.current !== task && taskId.current !== null) return;
        taskId.current = null;
        try { sessionStorage.removeItem(runKey(verb, root)); } catch { /* 无所谓 */ }
        setRun({ phase: 'failed', error: e instanceof Error && e.message ? e.message : String(e) });
        setWait(null);
        setStartedAt(null);
      } finally {
        submitting.current = false;
      }
    })();
  };

  /* 请服务端停下这次运行：状态轮询会看到 failed/cancelled 并收起进度 */
  const cancel = () => {
    const id = taskId.current;
    if (!id) return;
    void fetch('/api/local-models/cancel', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ taskId: id }),
    }).catch(() => { /* 运行本身到点也会停 */ });
  };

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
            placeholder={t('aiAudio.promptHint')} className={`${FIELD} mt-1 min-h-[84px] flex-1 resize-none leading-relaxed`} />
        </>
      ) : null}

      {songs ? (
        <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('aiAudio.yue2Fixed')}</p>
      ) : (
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
      )}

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
                placeholder={t('aiAudio.lyricsHint')} className={`${FIELD} mt-1 min-h-[64px] flex-1 resize-none leading-relaxed`} />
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
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--generate-border)] bg-[var(--generate-bg)] px-3 text-[12px] font-medium text-[var(--generate-fg)] transition hover:opacity-90 disabled:cursor-default disabled:opacity-40">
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
              <div className="mt-1 flex">
                <AddToTimelineButton path={madePath} present={madePath ? present[madePath] : false}
                  onAdd={onAdd && madePath ? () => onAdd(madePath, undefined) : undefined} />
              </div>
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
    </div>
  );
}
