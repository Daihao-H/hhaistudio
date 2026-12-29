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
import { AudioWaveform, Check, ChevronDown, Music, Settings, Sparkles, Square } from 'lucide-react';
import { api, ApiError, type AceMusicStatus } from '@/api';
import { useT } from '@/i18n';
import { aiAssistantError } from '@/lib/ai-page';
import { useLocalModelFolders, useLocalModels } from '@/lib/local-models';
import { useProviders } from '@/lib/providers';
import { refreshSaved } from '@/lib/saved';
import { audioTaskQueue, type AudioTaskState } from '@/lib/audio-node/audio-task-queue';
import {
  clampMusicSeconds, deriveMusicSeeds, isAceMusic, MUSIC_COUNT_CHOICES, MUSIC_COUNT_DEFAULT,
  MUSIC_DURATION_DEFAULT, MUSIC_DURATION_MAX, MUSIC_DURATION_MIN, musicOutName,
  resolveMusicDuration, type MusicDurationMode,
} from '@/lib/audio-node/music-duration';
import { resumeMusicUnit, runMusicUnit } from '@/lib/audio-node/music-run';
import { RadioPills } from '../audio/RadioPills';
import { AddToTimelineButton } from '../../ai/AddToTimelineButton';
import { useMediaPresence } from '../../ai/media-presence';
import { SparkleMenu } from '../../ai/SparkleMenu';
import { PromptOptimizeButton } from '../../PromptOptimizeButton';
import { preferredAudioModel } from './lib/audioModelDefault';
import { cancelLocalModelRun, extendLocalModelRun, fetchLocalModelRun, startLocalModelRun } from '@/lib/local-models';
import { GenProgress } from '@/components/GenProgress';
import type { AudioOrigin } from '@/lib/audio-node/audio-node-meta';
import { recallAudioOrigin, rememberAudioOrigin, workbenchAudioOrigin } from '@/lib/audio-node/audio-origin';

type Verb = 'sfx' | 'music';

/* what each kind takes: sfx keeps its own dial; music's bounds now come from the single source below */
const LIMITS: Record<Verb, { min: number; max: number; start: number }> = {
  /* what `openfilm get` itself takes for each verb (studio/server/get.mjs VERBS), so nothing asked here is refused */
  sfx: { min: 0.5, max: 22, start: 3 },
  music: { min: MUSIC_DURATION_MIN, max: MUSIC_DURATION_MAX, start: MUSIC_DURATION_DEFAULT },
};

/** One song in the current batch, as a line in the result area. */
interface Song {
  /** the queue job's id, for cancel / retry */
  id: string;
  /** the server task id, for resuming after the panel was closed */
  taskId: string;
  out: string;
  seed: number;
  state: AudioTaskState;
  progress: number;
  path?: string;
  durationMs?: number;
  error?: string;
  startedAt: number;
}

/* the one model each kind has, while the list from the server has not been read yet (or has none). */
const ALONE: Record<Verb, { id: string; name: string; memoryMb: number }> = {
  sfx: { id: 'stable-audio-3-small-sfx', name: 'Stable Audio 3 Small', memoryMb: 1600 },
  music: { id: 'ace-step-1.5-turbo', name: 'ACE-Step 1.5 Turbo', memoryMb: 2600 },
};

const STEPS_MAX = 8;

/* 计划级参数（docs/PROMPTING.md）：进 plan 后整条链都跟着走。常用调性给一排顺手的选项，自由填照旧可以 */
const KEYSCALE_CHOICES = ['C major', 'A minor', 'G major', 'E minor', 'D minor', 'F major', 'B♭ major', 'E♭ major'];
const TIMESIG_CHOICES = ['3', '4', '6'];

/* 正在跑（或刚跑完还没取走）的那件事，按「类别 + 项目」记着：切走界面再回来接着看；退出应用即失效 */
const runKey = (verb: Verb, folder: string) => `openfilm.ai.${verb}.${folder}`;

const FIELD = 'w-full rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'block text-[12px] font-medium text-[var(--text-faint)]';

/** Where a run is: 'running' says its step by how long it has taken; 'write' is the response read and Saved listed. */
type Phase = 'running' | 'write' | 'done' | 'failed' | 'cancelled';
interface Run { phase: Phase; path?: string; error?: string; origin?: AudioOrigin }

const STAGE_TEXT = { prepare: 'aiAudio.stagePrepare', load: 'aiAudio.stageLoad', run: 'aiAudio.stageRun', write: 'aiAudio.stageWrite' } as const;

const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function AiGeneratePanel({ verb, folder, projectId, onAdd, onGenerated, initialPrompt, onOpenSettings }: {
  verb: Verb;
  /** the project's own folder: what is made lands in it (the server refuses one that has no film.html) */
  folder?: string;
  /** the project the made file belongs to: whether it is still there is asked of it */
  projectId?: string | null;
  /** put the made file on the film at the playhead */
  onAdd?: (path: string, durationMs?: number, origin?: AudioOrigin) => void;
  /** the file made, as the project names it (`audio/sfx/…wav`), and the exact request that made it */
  onGenerated?: (path: string, origin?: AudioOrigin) => void;
  /** Words brought from another entry (e.g. a timeline clip); applied once per `n`. */
  initialPrompt?: { text: string; n: number };
  /** 「这个模型不在本机」时那颗真按钮：打开 设置 › 服务 › 本地服务（没给就不画按钮，不留假链接） */
  onOpenSettings?: () => void;
}) {
  const t = useT();
  const { models } = useLocalModels();
  const { data: folders } = useLocalModelFolders();
  const providers = useProviders();
  const limits = LIMITS[verb];
  /* Boolean() on purpose: a plain `const music = verb === 'music'` makes TypeScript narrow `verb` to 'sfx' in every
     branch afterwards, and the sfx path's own checks then look like impossible comparisons. */
  const music = Boolean(verb === 'music');
  const root = (folder ?? '').trim();

  const [prompt, setPrompt] = React.useState('');
  const [style, setStyle] = React.useState('');
  const initialPromptSeen = React.useRef(0);
  React.useEffect(() => {
    if (!initialPrompt || initialPrompt.n === initialPromptSeen.current) return;
    initialPromptSeen.current = initialPrompt.n;
    if (verb === 'music') setStyle(initialPrompt.text);
    else setPrompt(initialPrompt.text);
  }, [initialPrompt, verb]);
  const [secondsText, setSecondsText] = React.useState(String(limits.start));
  const [lyrics, setLyrics] = React.useState('');
  const [seed, setSeed] = React.useState('');
  const [stepsText, setStepsText] = React.useState('8');
  const [vocalMode, setVocalMode] = React.useState<'vocal' | 'instrumental'>('vocal');
  const [run, setRun] = React.useState<Run | null>(null);
  /* music makes N songs per click; each is its own queue job and its own line in the result area */
  const [songs, setSongs] = React.useState<Song[]>([]);
  const [durationMode, setDurationMode] = React.useState<MusicDurationMode>('auto');
  const [limitText, setLimitText] = React.useState(String(MUSIC_DURATION_DEFAULT));
  const [count, setCount] = React.useState<number>(MUSIC_COUNT_DEFAULT);
  /* 风格框的提示词助手：两级撤销 —— 撤销优化回到上一次优化结果，还原原文回到第一次优化之前 */
  const [optimizing, setOptimizing] = React.useState(false);
  const [styleOriginal, setStyleOriginal] = React.useState<string | null>(null);
  const [styleHistory, setStyleHistory] = React.useState<string[]>([]);
  const [notice, setNotice] = React.useState<string | null>(null);
  /* ACE Music 的计划级参数与「留乐谱」：三项都空时请求里一个字段都不发（不填 = 引擎自己定，Q7 不进提示词优化） */
  const [planOpen, setPlanOpen] = React.useState(false);
  const [bpmText, setBpmText] = React.useState('');
  const [keyscale, setKeyscale] = React.useState('');
  const [timesig, setTimesig] = React.useState('');
  const [leaveScore, setLeaveScore] = React.useState(false);
  /* 准备模型（Q6 不自动弹）：ACE 的就绪状态每 3 秒问一次；点「现在准备」才去预热，预热中按钮禁用 */
  const [aceStatus, setAceStatus] = React.useState<AceMusicStatus | null>(null);
  const [waking, setWaking] = React.useState<number | null>(null);
  /** 「准备模型」这一次失败的原因（服务端说了什么、下一步做什么）；成功或再点一次就清掉 */
  const [wakeProblem, setWakeProblem] = React.useState<string | null>(null);
  const [stoppingWake, setStoppingWake] = React.useState(false);
  const [wakeClock, setWakeClock] = React.useState(() => Date.now());
  /* whether the files these runs made are still there: one that was deleted is not offered */
  const present = useMediaPresence(projectId, [
    ...(run?.phase === 'done' && run.path ? [run.path] : []),
    ...songs.filter((one) => one.path).map((one) => one.path as string),
  ]);
  const [startedAt, setStartedAt] = React.useState<number | null>(null);
  const [clock, setClock] = React.useState(() => Date.now());
  /** 正在跑的这件还剩多久、还能再等几次；到点前两分钟才把「继续等待」摆出来（§3.2-D） */
  const [wait, setWait] = React.useState<{ deadlineAt: number; extended: number; extendMax: number } | null>(null);
  const taskId = React.useRef<string | null>(null);
  const runOrigin = React.useRef<AudioOrigin | null>(null);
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
  /** 引擎真报的进度（服务端 runs 快照里的 progress）；null = 没分步，画流动条 */
  const [live, setLive] = React.useState<{ pct: number; note: string } | null>(null);

  /* 回来时接着看同一次运行：面板重挂载（切界面、关抽屉、换项目回来）也还在 */
  React.useEffect(() => {
    if (music) return undefined; /* music keeps N records; its own effect below reads them */
    let held: { taskId?: string; at?: number; origin?: AudioOrigin } | null = null;
    try { held = JSON.parse(sessionStorage.getItem(runKey(verb, root)) ?? 'null') as { taskId?: string; at?: number; origin?: AudioOrigin } | null; } catch { held = null; }
    if (held?.taskId) {
      if (held.origin) runOrigin.current = held.origin;
      taskId.current = held.taskId;
      setClock(held.at ?? Date.now());
      setStartedAt(held.at ?? Date.now());
      setRun((cur) => cur ?? { phase: 'running' });
    }
  }, [verb, root]);

  /* 音乐队列是模块级单例：切走界面回来，行和进度都还在；这里把它投影成面板的行 */
  React.useEffect(() => {
    if (!music) return undefined;
    return audioTaskQueue.subscribe(() => {
      const list = audioTaskQueue.list().filter((task) => {
        const params = task.params as { verb?: string; folder?: string } | null;
        return params?.verb === 'music' && params.folder === root;
      });
      setSongs((previous) => {
        const known = new Map(previous.map((one) => [one.taskId, one]));
        const rows = list.map((task) => {
          const params = task.params as { taskId?: string; out?: string; seed?: number };
          const taskIdOfRun = typeof params.taskId === 'string' ? params.taskId : task.id;
          const before = known.get(taskIdOfRun);
          const result = task.result;
          return {
            id: task.id,
            taskId: taskIdOfRun,
            out: typeof params.out === 'string' ? params.out : '',
            seed: typeof params.seed === 'number' ? params.seed : 0,
            state: task.state,
            progress: task.progress,
            path: before?.path ?? (task.state === 'done' && result?.localPath ? result.localPath : undefined),
            durationMs: before?.durationMs ?? (typeof result?.duration === 'number' ? Math.round(result.duration * 1000) : undefined),
            error: task.error?.message,
            startedAt: before?.startedAt ?? task.createdAt,
          } satisfies Song;
        });
        return rows;
      });
    });
  }, [music, root]);

  /* 重挂载续看：按 sessionStorage 里的 N 条任务号接着轮询，绝不重新生成一遍 */
  React.useEffect(() => {
    if (!music || !root) return;
    type HeldMusic = { songs?: { taskId: string; seed: number; out?: string; at?: number }[] };
    let held: HeldMusic | null = null;
    try { held = JSON.parse(sessionStorage.getItem(runKey(verb, root)) ?? 'null') as HeldMusic | null; } catch { held = null; }
    const saved = held?.songs ?? [];
    if (!saved.length) return;
    const already = new Set(audioTaskQueue.list().map((task) => {
      const params = task.params as { taskId?: string } | null;
      return params?.taskId ?? '';
    }));
    setSongs((previous) => previous.length ? previous : saved.map((one) => ({
      id: '', taskId: one.taskId, out: one.out ?? '', seed: one.seed, state: 'running' as AudioTaskState,
      progress: 0, startedAt: one.at ?? Date.now(),
      path: undefined, durationMs: undefined, error: undefined,
    })));
    for (const one of saved) {
      if (already.has(one.taskId)) continue;
      const job = audioTaskQueue.submit({
        kind: 'generate', label: t('aiAudio.generate'),
        params: { verb: 'music', folder: root, taskId: one.taskId, out: one.out ?? '', seed: one.seed, resume: true },
        run: async (signal, progress) => {
          const outcome = await resumeMusicUnit(one, signal, progress);
          setSongs((rows) => rows.map((row) => row.taskId === one.taskId
            ? { ...row, path: outcome.localPath, durationMs: outcome.durationMs } : row));
          return { localPath: outcome.localPath, duration: outcome.durationMs ? outcome.durationMs / 1000 : undefined };
        },
      });
      setSongs((rows) => rows.map((row) => row.taskId === one.taskId ? { ...row, id: job.id } : row));
    }
  }, [music, root, verb, t]);

  /* 全部结束：续看记录就没用了；保留结果行让人还能点「加入时间线」 */
  React.useEffect(() => {
    if (!music || !songs.length) return;
    if (songs.some((one) => one.state === 'pending' || one.state === 'running')) return;
    try { sessionStorage.removeItem(runKey(verb, root)); } catch { /* 记不住也没关系 */ }
  }, [music, songs, verb, root]);

  /* 继续等待：+10 分钟，最多两次；服务端到上限后不再加 */
  const waitMore = async () => {
    const id = taskId.current;
    if (!id) return;
    try {
      const next = await extendLocalModelRun(id);
      if (next) setWait(next);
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
  const yue2 = verb === 'music' && /yue2/i.test(chosen);
  const ace = music && isAceMusic(chosen);
  /* 时长两档：自动档一个字段都不发；上限档按引擎能力落到 maxSeconds（ACE）或 seconds（ace_step） */
  const askedDuration = music && !yue2
    ? resolveMusicDuration({ mode: durationMode,
      maxSeconds: durationMode === 'limit' && limitText.trim() ? Number(limitText) : null }, chosen)
    : {};
  /* Yue2 weights demand a style tag; the server throws without one, so gate the button here. */
  const needsStyle = yue2 && !style.trim();
  /* the server answered, and has no model of this kind: say where it is set up instead of hiding the panel */
  const absent = models !== null && found.length === 0;
  /* 清单还没读到（models 为 null）：这时的 chosen 只是内部兜底 id（ACE-Step），拿去生成必被后端拒。
     真机上 providers 要 17 s、local-models 要 8 s，所以这段时间不给点生成，也不冒充「已选好」。 */
  const readingModels = models === null;
  /* 服务端说「正在预热」也算在准备：重新打开面板不能退回「还没启动」——那是假信息，用户会以为点击没反应 */
  const serverWarming = ace === true && (aceStatus?.readiness === 'warming' || aceStatus?.loading === true);
  const warming = waking !== null || serverWarming;
  const waited = waking !== null ? Math.floor(Math.max(0, (wakeClock - waking) / 1000)) : null;

  /* 运行中每 2s 问一次状态：拿剩余时间、拿结果、或拿失败；问不到就下次再问（运行本身不依赖这个请求） */
  React.useEffect(() => {
    if (startedAt === null) return undefined;
    let stopped = false;
    /* 连着几次说「没有这个任务」才算失败：刚开跑与服务端短暂失联不算 */
    let misses = 0;
    const settle = (data: {
      state?: string; deadlineAt?: number; extended?: number; extendMax?: number;
      result?: { path?: unknown; saved?: unknown }; error?: { message?: unknown; code?: unknown };
      progress?: { pct?: number; note?: string } | null;
    }) => {
      if (data.state === 'running') {
        misses = 0;
        const seen = typeof data.progress?.pct === 'number' ? data.progress.pct : null;
        setLive(seen === null || seen <= 0 ? null : { pct: seen, note: typeof data.progress?.note === 'string' ? data.progress.note : '' });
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
        const origin = runOrigin.current ?? undefined;
        if (path && origin) rememberAudioOrigin(path, origin);
        setRun({ phase: 'done', path, ...(origin ? { origin } : {}) });
        refreshSaved();
        if (path) onGeneratedRef.current?.(path, origin);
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
        const data = await fetchLocalModelRun(id);
        if (!stopped) settle(data);
      } catch { /* 运行本身的回答才是准的，问不到就不问 */ }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), 2000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [startedAt, verb, root, t]);

  /* 提示词助手只挂在风格框：改写它，给出两级撤销；歌词框一个字都不碰 */
  const optimizeStyle = async () => {
    if (!style.trim() || optimizing) return;
    setOptimizing(true);
    setNotice(null);
    try {
      const answer = await api.aiPromptOptimize({ text: style, media: 'music', ...(projectId ? { projectId } : {}) });
      if (typeof answer?.text !== 'string' || !answer.text.trim()) throw new Error('empty');
      setStyleOriginal((original) => original ?? style);
      setStyleHistory((history) => [...history, answer.text]);
      setStyle(answer.text);
      setNotice(t('aiAudio.optimize.done'));
    } catch (e) {
      setNotice(t(`ai.sparkle.${aiAssistantError(e)}`));
    } finally {
      setOptimizing(false);
    }
  };
  /* 撤销一次：回到上一次优化结果；没有上一层时回到第一次优化前的原文 */
  const undoStyle = () => {
    setStyleHistory((history) => {
      if (history.length > 1) { setStyle(history[history.length - 2]); return history.slice(0, -1); }
      setStyle(styleOriginal ?? '');
      setStyleOriginal(null);
      return [];
    });
  };
  const restoreStyle = () => {
    setStyle(styleOriginal ?? '');
    setStyleOriginal(null);
    setStyleHistory([]);
    setNotice(null);
  };

  const busy = music
    ? songs.some((one) => one.state === 'pending' || one.state === 'running')
    : run?.phase === 'running' || run?.phase === 'write';

  /* ACE 的就绪状态：只在选中它时问（每 3 秒一次，很便宜）；就绪后这条提示自己收起 */
  React.useEffect(() => {
    if (!ace) { setAceStatus(null); return undefined; }
    let stopped = false;
    const tick = async () => {
      try { const said = await api.aceMusicStatus(); if (!stopped) setAceStatus(said); }
      catch { /* 下次再问 */ }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 3000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [ace]);
  /* 打开音乐面板就先在后台热起来：服务端只在卡空着、没任务在跑时才动（aceAheadDecision），
     用户写提示词的这几十秒正好用来加载 5 GB 权重，点生成时几乎立刻开始。每次挂载只问一次。 */
  const aheadAsked = React.useRef(false);
  React.useEffect(() => {
    if (aheadAsked.current || verb !== 'music' || !ace) return;
    if (aceStatus?.ready || aceStatus?.readiness === 'warming') { aheadAsked.current = true; return; }
    aheadAsked.current = true;
    void api.aceMusicPrepare().catch(() => {});
  }, [verb, ace, aceStatus?.ready, aceStatus?.readiness]);
  // Warm only on deliberate typing. Restored form state and hidden tabs stay idle.
  const [musicEdit, setMusicEdit] = React.useState(0);
  const consumedEdit = React.useRef(0);
  React.useEffect(() => {
    if (musicEdit === consumedEdit.current) return;
    if (!ace || busy || waking !== null || !aceStatus?.running || aceStatus.readiness !== 'cold') {
      consumedEdit.current = musicEdit;
      return;
    }
    const timer = window.setTimeout(() => {
      consumedEdit.current = musicEdit;
      const field = document.activeElement;
      if (document.visibilityState !== 'visible' || !document.hasFocus() ||
          !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) ||
          !['ai-audio-lyrics','ai-audio-style'].includes(field.id) || !field.value.trim()) return;
      void api.aceMusicPrepare().catch(() => {});
    }, 900);
    return () => window.clearTimeout(timer);
  }, [musicEdit,ace,busy,waking,aceStatus?.running,aceStatus?.readiness]);
  /* 预热中每半秒走一下表：显示「已等 N 秒」这种真实信息，不编进度条（X11）；
     自己点的用真实起点，别处已经预热着的只显示「正在准备…首次约 2 分钟」，不编一个从零开始的秒数 */
  React.useEffect(() => {
    if (!warming) return undefined;
    setWakeClock(Date.now());
    const timer = window.setInterval(() => setWakeClock(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [warming]);
  /** 现在准备：预热完成才回答（首次约 2 分钟，走 nanovllm+INT8；整段 warmup 是服务自带的）；失败的原因当场显示
   *  （服务端也会落到 status.error 上，见 ace-music.mjs 的 own.error），按钮随即可用。 */
  const wakeNow = async () => {
    if (waking !== null) return;
    setWaking(Date.now());
    setWakeClock(Date.now());
    setWakeProblem(null);
    try { await api.aceMusicWake(); } catch (e) {
      /* 以前这里是空 catch：起不来（比如显卡驱动旧、ACE 直接拒绝启动）时界面什么都不说，人以为按钮坏了。
         现在把服务端那一句 + 下一步都摆出来，并把这次失败留在 status 轮询也会带回来的位置。 */
      const said = e instanceof Error ? e.message : String(e);
      const action = e instanceof ApiError ? e.action : undefined;
      setWakeProblem(action && !said.includes(action) ? `${said}${action}` : said);
    } finally { setWaking(null); }
  };
  /** 取消这次准备：请服务端把服务停掉、把卡还回去；就绪状态轮询会看到它回到 cold */
  const stopWarming = async () => {
    if (stoppingWake) return;
    setStoppingWake(true);
    try { await api.aceMusicStop(); } catch { /* 状态轮询会显示真实结果 */ }
    finally { setStoppingWake(false); setWaking(null); }
  };

  /* 计划级参数与「留乐谱」：填了才发（X6 —— 不填 = 引擎自己定，保持「同 seed 同参数 = 同一首歌」的可复现性）；
     只有 ACE 认它们（X7），所以整块只在 ace 下存在。 */
  const bpmNumber = Number(bpmText.trim());
  const plan = ace ? {
    ...(bpmText.trim() && Number.isFinite(bpmNumber) && bpmNumber >= 20 && bpmNumber <= 300 ? { bpm: Math.round(bpmNumber) } : {}),
    ...(keyscale.trim() ? { keyscale: keyscale.trim() } : {}),
    ...(timesig ? { timesignature: Number(timesig) } : {}),
    ...(leaveScore ? { leaveScore: true } : {}),
  } : {};
  /* the file this run made, once it is done: what 「加入时间线」 would put on the film */
  const madePath = run?.phase === 'done' ? run.path ?? '' : '';
  const stage: keyof typeof STAGE_TEXT = run?.phase === 'write' ? 'write' : elapsed < 2 ? 'prepare' : elapsed < 8 ? 'load' : 'run';

  /** 一次点击 → N 个执行单元：每条一个队列 job、一个服务端 task、一行结果；一条失败不拖累其余。 */
  const generateMusic = () => {
    if (!music || busy || submitting.current || !root || !style.trim() || readingModels) return;
    const instrumental = vocalMode === 'instrumental';
    const asked = instrumental ? style.trim() : (lyrics.trim() || style.trim());
    if (!asked) return;
    submitting.current = true;
    try {
      /* 种子：用户填了就用它当 base，没填随机一个并回填；每条 base + i（对齐 ACE 原生 batch） */
      const entered = seed.trim();
      const parsed = Number(entered);
      const base = entered && Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
      const seeds = deriveMusicSeeds(base, count);
      if (base === null) setSeed(String(seeds[0]));
      const at = Date.now();
      const rows: Song[] = seeds.map((value, i) => ({
        id: '',
        taskId: `r${at.toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        out: musicOutName('music', i, at),
        seed: value, state: 'pending', progress: 0, startedAt: at,
      }));
      /* 续看记 N 条，不是 1 条 */
      try {
        sessionStorage.setItem(runKey(verb, root), JSON.stringify({ songs: rows.map((row) => ({
          taskId: row.taskId, seed: row.seed, out: row.out, at,
        })) }));
      } catch { /* 记不住也只是回来时看不到进度 */ }
      setSongs((previous) => [...previous.filter((one) => one.state === 'pending' || one.state === 'running'), ...rows]);
      setClock(at);
      rows.forEach((row, i) => {
        const request = {
          folder: root, verb: 'music' as const, model: chosen, prompt: asked,
          taskId: row.taskId, out: row.out, seed: row.seed,
          ...askedDuration,
          ...plan,
          ...(instrumental ? { instrumental: true } : {}),
          ...(!instrumental && lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
          ...(style.trim() ? { style: style.trim() } : {}),
          steps,
        };
        const origin = workbenchAudioOrigin({ verb: 'music', model: chosen, prompt: style.trim() || asked, body: request });
        rememberAudioOrigin(request.out, origin);
        /* params 一定要带 seed 与 out：队列的 isQueued 按 JSON.stringify(params) 去重，缺了就会静默丢掉第二条 */
        const job = audioTaskQueue.submit({
          kind: 'generate', label: `${i + 1}/${rows.length}`,
          params: { verb: 'music', folder: root, taskId: row.taskId, out: row.out, seed: row.seed, duration: askedDuration },
          run: async (signal, progress) => {
            const outcome = await runMusicUnit(request, signal, progress);
            setSongs((current) => current.map((one) => one.taskId === row.taskId
              ? { ...one, path: outcome.localPath, durationMs: outcome.durationMs } : one));
            rememberAudioOrigin(outcome.localPath, origin);
            refreshSaved();
            onGeneratedRef.current?.(outcome.localPath, origin);
            return { localPath: outcome.localPath,
              duration: outcome.durationMs ? outcome.durationMs / 1000 : undefined,
              data: { seed: row.seed, out: row.out } };
          },
        });
        setSongs((current) => current.map((one) => one.taskId === row.taskId ? { ...one, id: job.id } : one));
      });
    } finally {
      submitting.current = false;
    }
  };

  const generate = () => {
    if (music) { generateMusic(); return; }
    /* 音乐没有「要做什么」：歌词与风格就是它要的全部；词可空，风格必有。服务端的 prompt 只是兜底必填。
       Instrumental only needs the style: the lyrics stay in state but never enter the request; body.instrumental
       tells the engine to run without vocals. */
    const instrumental = verb === 'music' && vocalMode === 'instrumental';
    const asked = verb === 'music' ? (instrumental ? style.trim() : (lyrics.trim() || style.trim())) : prompt.trim();
    if (!asked || !root || busy || readingModels || submitting.current || (verb === 'music' && !style.trim())) return;
    submitting.current = true;
    const at = Date.now();
    const task = `r${at.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    setWait(null);
    setClock(at);
    setLive(null);
    setRun({ phase: 'running' });

    const seedNumber = Number(seed.trim());
    const body: Record<string, unknown> = {
      folder: root, verb, prompt: asked, model: chosen, steps, taskId: task,
      /* yue2 的时长由引擎定：不问、不发 */
      ...(yue2 ? {} : { seconds }),
      ...(seed.trim() && Number.isFinite(seedNumber) ? { seed: seedNumber } : {}),
      ...(verb === 'music' && !instrumental && lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
      ...(verb === 'music' && instrumental ? { instrumental: true } : {}),
      ...(verb === 'music' && style.trim() ? { style: style.trim() } : {}),
    };
    const origin = workbenchAudioOrigin({ verb: 'sfx', model: chosen, prompt: asked, body });
    runOrigin.current = origin;

    void (async () => {
      try {
        const answer = await startLocalModelRun(body);
        /* 202：任务已经登记，进度与结果由上面的轮询接手（不在这里等）。采用服务端的 taskId，再开始读计时 */
        const id = answer.taskId || task;
        taskId.current = id;
        try { sessionStorage.setItem(runKey(verb, root), JSON.stringify({ taskId: id, at, origin })); } catch { /* 记不住也只是回来时看不到这次进度 */ }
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
    if (music) {
      /* 每行一个队列 job：取消全部正在排队/生成中的歌；已完成的保留 */
      for (const one of songs) if (one.id) audioTaskQueue.cancel(one.id);
      return;
    }
    const id = taskId.current;
    if (!id) return;
    void cancelLocalModelRun(id);
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-y-auto px-3 pb-[calc(var(--drawer-under,0px)+14px)] pt-2.5">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[var(--bg-field)] text-[var(--text)]">
          {verb === 'music' ? <Music size={15} strokeWidth={1.75} /> : <AudioWaveform size={15} strokeWidth={1.75} />}
        </span>
        <div className="min-w-0 flex-1">
          {/* 头部说的必须是真实状态：模型不在本机时不能还写「在这台电脑上运行 · 内容不离开电脑」 */}
          <div className="truncate text-[13px] font-semibold text-[var(--text)]">
            {absent ? t('aiAudio.notInstalled') : t('aiAudio.title')}
          </div>
          <div className="truncate text-[11px] text-[var(--text-faint)]">
            {t(`settings.local.kinds.${verb}`)} · {absent ? t('aiAudio.localMissing') : t('settings.local.tagline')}
          </div>
        </div>
      </div>

      {/* 准备模型（Q6 不自动弹）：只在 ACE 未就绪时摆一条静态提示 + 按钮。三态都是真的：
          预热中（不管是谁点的）只说正在准备与已等多少秒、可取消；加载失败说失败；其余才是「还没启动」 */}
      {ace && aceStatus && !aceStatus.ready ? (
        <div data-wake-block="" data-wake-state={warming ? 'warming' : (wakeProblem || aceStatus.error || aceStatus.readiness === 'failed') ? 'failed' : 'cold'}
          className="mt-2 flex flex-wrap items-center gap-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
          <span data-wake-said="" className={`min-w-0 flex-1 ${wakeProblem || aceStatus.error ? 'text-[var(--err)]' : ''}`}>
            {warming
              ? `${t('aiAudio.wake.busy').replace('{n}', '1')}${waited !== null ? ` · ${waited} s` : ''}`
              : wakeProblem
                ? wakeProblem
                : aceStatus.error
                  ? aceStatus.error
                  : aceStatus.readiness === 'failed'
                    ? t('aiAudio.wake.failed')
                    : t('aiAudio.wake.cold')}
          </span>
          {warming ? (
            <button type="button" data-wake-cancel="" onClick={() => void stopWarming()} disabled={stoppingWake}
              className="shrink-0 rounded-[6px] border border-[var(--border)] px-2 py-1 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-50">
              {t('aiAudio.wake.cancel')}
            </button>
          ) : (
            <button type="button" data-wake-prepare="" onClick={() => void wakeNow()} disabled={waking !== null}
              className="shrink-0 rounded-[6px] border border-[var(--border)] px-2 py-1 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-50">
              {t('aiAudio.wake.label')}
            </button>
          )}
        </div>
      ) : null}
      {ace && aceStatus?.ready ? (
        <p data-wake-state="ready" className="mt-2 text-[11px] leading-snug text-[var(--text-faint)]">{t('aiAudio.wake.ready')}</p>
      ) : null}

      {verb === 'sfx' ? (
        <>
          <div className="mt-3 flex items-center justify-between gap-2">
            <label className={LABEL} htmlFor="ai-audio-prompt">{t('aiAudio.prompt')}</label>
            <PromptOptimizeButton text={prompt} media="sfx" projectId={projectId} onApply={(next) => setPrompt(next)} />
          </div>
          <textarea id="ai-audio-prompt" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)}
            placeholder={t('aiAudio.promptHint')} className={`${FIELD} mt-1 min-h-[84px] flex-1 resize-none leading-relaxed`} />
        </>
      ) : null}

      {yue2 ? (
        <p className="mt-3 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('aiAudio.yue2Fixed')}</p>
      ) : music ? (
        <>
          <div className="mt-3" data-duration-block="">
            <span className={LABEL}>{t('aiAudio.duration.label')}</span>
            <RadioPills ariaLabel={t('aiAudio.duration.label')}
              options={[{ id: 'auto', label: t('aiAudio.duration.auto') }, { id: 'limit', label: t('aiAudio.duration.limit') }]}
              value={durationMode} onChange={(value) => setDurationMode(value as MusicDurationMode)} />
            {durationMode === 'limit' ? (
              <div className="mt-1.5 flex items-center gap-2">
                <input data-duration-seconds="" id="ai-audio-limit" type="number" inputMode="numeric"
                  min={MUSIC_DURATION_MIN} max={MUSIC_DURATION_MAX} value={limitText}
                  onChange={(e) => setLimitText(e.target.value)}
                  onBlur={() => setLimitText(String(clampMusicSeconds(Number(limitText))))}
                  className={`${FIELD} w-[88px] tabular-nums`} />
                <span className="text-[11px] text-[var(--text-faint)]">{t('aiAudio.duration.unit')}</span>
              </div>
            ) : null}
            <p className="mt-1 text-[11px] leading-snug text-[var(--text-faint)]">
              {t(durationMode === 'auto' ? 'aiAudio.duration.autoHint'
                : ace ? 'aiAudio.duration.limitHint' : 'aiAudio.duration.limitHintStep')}
            </p>
          </div>
          <div className="mt-3" data-count-block="">
            <span className={LABEL}>{t('aiAudio.count.label')}</span>
            <RadioPills ariaLabel={t('aiAudio.count.label')}
              options={MUSIC_COUNT_CHOICES.map((n) => ({ id: String(n), label: String(n) }))}
              value={String(count)} onChange={(value) => setCount(Number(value))} />
            <p className="mt-1 text-[11px] leading-snug text-[var(--text-faint)]">{t('aiAudio.count.hint')}</p>
          </div>
        </>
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
            {/* 模型没装时不给「几乎立刻」这种承诺：它是按已装引擎估的 */}
            {absent ? null : (
              <div>{t('aiAudio.estimateLabel')}: {verb === 'music' ? t('aiAudio.estimateSeconds').replace('{n}', String(estimate)) : t('aiAudio.estimateInstant')}</div>
            )}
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
              <textarea id="ai-audio-lyrics" rows={4} value={lyrics} onChange={(e) => { setLyrics(e.target.value); setMusicEdit(n=>n+1); }}
                placeholder={t('aiAudio.lyricsHint')} className={`${FIELD} mt-1 min-h-[120px] flex-1 resize-none leading-relaxed`} />
            </>
          ) : null}

          <div className="mt-3 flex items-center justify-between gap-2">
            <label className={LABEL} htmlFor="ai-audio-style">{t('aiAudio.style')}</label>
            {/* 只挂风格框，歌词框绝不挂：参考文件在音乐场景里也没有可取的地方 */}
            <span data-ai-style-sparkle="">
              <SparkleMenu single busy={optimizing} disabled={!style.trim()}
                onOptimize={() => void optimizeStyle()} onReverse={undoStyle} />
            </span>
          </div>
          <input id="ai-audio-style" value={style} onChange={(e) => { setStyle(e.target.value); setMusicEdit(n=>n+1); }}
            placeholder={t('aiAudio.styleHint')} className={`${FIELD} mt-1`} />
          <p className={`mt-1 text-[11px] leading-snug ${needsStyle ? 'text-[var(--err)]' : 'text-[var(--text-faint)]'}`}>{t('aiAudio.styleNeeds')}</p>
          {notice ? <p data-ai-style-notice="" className="mt-1 text-[11px] text-[var(--text-muted)]">{notice}</p> : null}
          {styleHistory.length || styleOriginal !== null ? (
            <div className="mt-1 flex items-center gap-2">
              {styleHistory.length ? (
                <button type="button" data-ai-style-undo="" onClick={undoStyle}
                  className="text-[11px] text-[var(--accent)] hover:underline">{t('aiAudio.optimize.undo')}</button>
              ) : null}
              <button type="button" data-ai-style-restore="" onClick={restoreStyle}
                className="text-[11px] text-[var(--text-muted)] hover:underline">{t('aiAudio.optimize.restore')}</button>
            </div>
          ) : null}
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

      {/* 计划级参数（BPM / 调性 / 拍号）与「留乐谱」：只在 ACE 选中时显示（X7）——audio.cpp 与 yue2 都不认 */}
      {ace ? (
        <div className="mt-3 rounded-[8px] border border-[var(--border)] px-2.5 py-2" data-plan-block="">
          <button type="button" data-plan-toggle="" onClick={() => setPlanOpen((was) => !was)}
            aria-expanded={planOpen}
            className="flex w-full items-center justify-between text-[12px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text)]">
            {t('aiAudio.plan.label')}
            <ChevronDown size={12} className={`shrink-0 transition ${planOpen ? 'rotate-180' : ''}`} />
          </button>
          {planOpen ? (
            <div className="mt-2 grid grid-cols-1 gap-2 @[300px]:grid-cols-3">
              <div className="min-w-0">
                <label className={LABEL} htmlFor="ai-audio-bpm">{t('aiAudio.plan.bpm')}</label>
                <input id="ai-audio-bpm" data-plan-bpm="" type="number" inputMode="numeric" min={20} max={300}
                  value={bpmText} onChange={(e) => setBpmText(e.target.value)} placeholder={t('aiAudio.plan.empty')}
                  className={`${FIELD} mt-1 tabular-nums`} />
              </div>
              <div className="min-w-0">
                <label className={LABEL} htmlFor="ai-audio-keyscale">{t('aiAudio.plan.keyscale')}</label>
                <input id="ai-audio-keyscale" data-plan-keyscale="" list="ai-audio-keyscale-choices" value={keyscale}
                  onChange={(e) => setKeyscale(e.target.value)} placeholder={t('aiAudio.plan.keyscaleHint')}
                  className={`${FIELD} mt-1`} />
                <datalist id="ai-audio-keyscale-choices">
                  {KEYSCALE_CHOICES.map((one) => <option key={one} value={one} />)}
                </datalist>
              </div>
              <div className="min-w-0">
                <label className={LABEL} htmlFor="ai-audio-timesig">{t('aiAudio.plan.timesignature')}</label>
                <select id="ai-audio-timesig" data-plan-timesignature="" value={timesig}
                  onChange={(e) => setTimesig(e.target.value)} className={`${FIELD} mt-1`}>
                  <option value="">{t('aiAudio.plan.empty')}</option>
                  {TIMESIG_CHOICES.map((one) => <option key={one} value={one}>{one}</option>)}
                </select>
              </div>
            </div>
          ) : null}
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-muted)]" data-leave-score="">
            <input type="checkbox" checked={leaveScore} onChange={(e) => setLeaveScore(e.target.checked)}
              className="size-3.5 accent-[var(--accent)]" />
            {t('aiAudio.plan.leaveScore')}
          </label>
          <p className="mt-1 text-[11px] leading-snug text-[var(--text-faint)]">{t('aiAudio.plan.leaveScoreHint')}</p>
        </div>
      ) : null}

      {absent ? (
        <div data-ai-audio-absent="" className="mt-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
          <div>{t('aiAudio.noModel')}</div>
          {onOpenSettings ? (
            <button type="button" data-ai-audio-open-settings="" onClick={onOpenSettings}
              className="mt-1.5 inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border)] px-2 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
              <Settings size={12} />{t('aiAudio.openSettings')}
            </button>
          ) : null}
        </div>
      ) : null}
      {root ? null : <p className="mt-2 text-[12px] leading-relaxed text-[var(--err)]">{t('aiAudio.noFolder')}</p>}
      {readingModels ? (
        <p data-ai-audio-reading-models="" className="mt-2 text-[11px] leading-snug text-[var(--text-faint)]">
          {t('aiAudio.readingModels')}
        </p>
      ) : null}

      <div className="mt-3 flex items-center gap-2">
        {busy ? (
          <button type="button" onClick={cancel}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
            <Square size={11} fill="currentColor" />{t('aiAudio.cancel')}
          </button>
        ) : (
          <button type="button" onClick={generate}
            disabled={!root || readingModels || absent || needsStyle || (verb === 'music' ? !style.trim() : !prompt.trim())}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--generate-border)] bg-[var(--generate-bg)] px-3 text-[12px] font-medium text-[var(--generate-fg)] transition hover:opacity-90 disabled:cursor-default disabled:opacity-40">
            <Sparkles size={13} />{t('aiAudio.generate')}
          </button>
        )}
        {busy ? <span className="text-[11px] tabular-nums text-[var(--text-faint)]">{Math.floor(elapsed)} s</span> : null}
      </div>

      {music && songs.length ? (
        <div className="mt-2.5 space-y-2" data-music-results="">
          {songs.map((one, i) => {
            const path = one.path;
            const done = one.state === 'done';
            return (
              <div key={`${one.taskId}-${i}`} data-music-result="" data-music-state={one.state}
                className="rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--text)]">
                    {t('aiAudio.result.name').replace('{n}', String(i + 1))} · seed {one.seed}
                  </span>
                  <span className="text-[11px] text-[var(--text-faint)]">
                    {one.state === 'pending' ? t('aiAudio.stagePrepare')
                      : one.state === 'running' ? `${Math.round(one.progress * 100)}%`
                        : one.state === 'done' ? t('aiAudio.done')
                          : one.state === 'error' ? t('aiAudio.error') : t('aiAudio.cancelled')}
                  </span>
                </div>
                {one.state === 'running' ? (
                  <GenProgress pct={one.progress > 0.05 && one.progress < 0.99 ? one.progress * 100 : null}
                    note={t('aiAudio.stageRun')} seconds={null} />
                ) : null}
                {one.error ? <div className="mt-0.5 whitespace-pre-wrap text-[var(--err)]">{one.error}</div> : null}
                {done && path ? (
                  <>
                    <div className="mt-0.5 break-all font-mono text-[11px] text-[var(--text-muted)]">{path}</div>
                    {one.durationMs !== undefined ? (
                      <div data-music-result-duration="" className="mt-0.5 text-[var(--text-muted)]">
                        {t('aiAudio.result.seconds').replace('{n}', String(Math.round(one.durationMs / 1000)))}
                      </div>
                    ) : null}
                    <div className="mt-1 flex items-center gap-2">
                      <AddToTimelineButton path={path} present={present[path] === true}
                        onAdd={onAdd && present[path] ? () => onAdd(path, one.durationMs, recallAudioOrigin(path, one.out)) : undefined} />
                      <button type="button" data-music-retry="" onClick={() => { if (one.id) audioTaskQueue.retry(one.id); }}
                        className="text-[11px] text-[var(--accent)] hover:underline">{t('aiAudio.result.retry')}</button>
                    </div>
                  </>
                ) : null}
                {(one.state === 'pending' || one.state === 'running') ? (
                  <button type="button" data-music-cancel="" onClick={() => { if (one.id) audioTaskQueue.cancel(one.id); }}
                    className="mt-1 text-[11px] text-[var(--text-muted)] hover:underline">{t('aiAudio.result.cancel')}</button>
                ) : null}
                {(one.state === 'error' || one.state === 'canceled') ? (
                  <button type="button" data-music-retry="" onClick={() => { if (one.id) audioTaskQueue.retry(one.id); }}
                    className="mt-1 text-[11px] text-[var(--accent)] hover:underline">{t('aiAudio.result.retry')}</button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {!music && run ? (
        <div className="mt-2.5 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed">
          {busy ? (
            <>
              <div className="text-[var(--text)]">{live?.note?.trim() ? live.note : t(STAGE_TEXT[stage])}</div>
              <GenProgress pct={live && live.pct > 0 ? live.pct : null} note="" seconds={elapsed} />
              {stage === 'load' ? <div className="mt-1 text-[var(--text-muted)]">{t('aiAudio.firstRun')}</div> : null}
              {stage === 'run' && verb === 'music' && elapsed > estimate ? <div className="mt-1 text-[var(--text-muted)]">{t('aiAudio.stillRunning')}</div> : null}
              {wait && wait.deadlineAt - clock <= 120_000 ? (
                <div className="mt-1.5 rounded-[6px] border border-[var(--border)] px-2 py-1.5">
                  <div className="text-[var(--text-muted)]">{t('aiAudio.slowLoad')}</div>
                  <div className="mt-1 flex items-center gap-2">
                    <button type="button" onClick={() => void waitMore()} disabled={wait.extended >= wait.extendMax}
                      className="inline-flex h-6 items-center rounded-[6px] border border-[var(--border)] px-2 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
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
                  onAdd={onAdd && madePath ? () => onAdd(madePath, undefined, run.origin ?? recallAudioOrigin(madePath)) : undefined} />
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
