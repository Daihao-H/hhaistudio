/**
 * AI 音频分离（四轨）：勾要哪几轨、选模型，交给 studio/server/separation.mjs 去跑；模型没装就先下（进度读
 * models 里的 download.pct）。跑的时候每 800ms 问一次任务（阶段 + 0~100%），done 时把几轨交回调用方落轨
 * （ProjectView 刷新素材、在原 clip 下方的新轨道上插入），error / cancelled 就停下来说清楚。
 *
 * 接口还没上（404）时说「这个版本的服务端没有它」，不空白也不崩。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { api, ApiError, type SeparationDownload, type SeparationModel, type SeparationStem, type SeparationTask } from '@/api';
import { useT } from '@/i18n';
import { sizeText } from '@/lib/local-models';
import { Card, CardActions, CardButton } from '../Card';

/** 四轨：键名同时在 API 的 stems 与 i18n 的 labels 里用。 */
export const SEPARATION_STEMS = ['vocals', 'drums', 'bass', 'other'] as const;
export type SeparationStemKey = (typeof SEPARATION_STEMS)[number];

/** 原 clip 落在哪：落轨要的几样（时间、时长与它所在的轨道）。 */
export interface SeparationTarget {
  /** 素材在工程内的相对路径（时间轴 clip 的 src） */
  rel: string;
  /** 这个 clip 的名字，弹窗上说给谁分离 */
  title: string;
  /** 它所在的 film.html 轨道（新轨道插在它下面） */
  track: number;
  startMs: number;
  endMs: number;
  /** 它在源文件里的入点（ms）；截过的 clip 新轨也从这里开始 */
  inMs?: number;
}

type Phase = 'idle' | 'running' | 'placing' | 'failed' | 'cancelled';

/** 一个下载已经停下（不论成败）：不再轮询 */
const settled = (download: SeparationDownload | null | undefined) => Boolean(download && ['done', 'failed', 'cancelled'].includes(download.state));

export function SeparateDialog({ project, rel, title, onClose, onDone }: {
  /** 工程文件夹的绝对路径（POST /api/separation/start 的 project） */
  project: string;
  /** 素材在工程内的相对路径 */
  rel: string;
  /** 这个 clip 的名字（弹窗上说给谁分离） */
  title: string;
  onClose: () => void;
  /** 分好了：外面刷新素材、落轨；返回 null 或为什么没放成 */
  onDone: (stems: SeparationStem[]) => Promise<string | null>;
}) {
  const t = useT();
  const [models, setModels] = React.useState<SeparationModel[] | null>(null);
  const [modelsError, setModelsError] = React.useState<{ text: string; missing: boolean } | null>(null);
  const [modelId, setModelId] = React.useState('');
  const [stems, setStems] = React.useState<ReadonlySet<SeparationStemKey>>(() => new Set(SEPARATION_STEMS));
  const [installing, setInstalling] = React.useState(false);
  const [starting, setStarting] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>('idle');
  const [task, setTask] = React.useState<SeparationTask | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const taskId = React.useRef<string | null>(null);
  /* 落轨只做一次：一次任务的后几次轮询都读到 done 时不要放两遍 */
  const placed = React.useRef(false);
  const onDoneRef = React.useRef(onDone);
  onDoneRef.current = onDone;
  /* 轮询的 effect 不能因为外面重画（播放头在走）就重启：关掉也走 ref */
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  const say = React.useCallback((e: unknown): string => (
    e instanceof ApiError && e.status === 404
      ? t('separation.unavailable')
      : e instanceof Error && e.message ? e.message : String(e)
  ), [t]);

  const readModels = React.useCallback(async (): Promise<void> => {
    try {
      const list = await api.separationModels();
      setModels(list);
      setModelsError(null);
      setModelId((id) => (id && list.some((m) => m.id === id)
        ? id
        : list.find((m) => m.default)?.id ?? list[0]?.id ?? ''));
    } catch (e) {
      setModelsError({ text: say(e), missing: e instanceof ApiError && e.status === 404 });
    }
  }, [say]);

  React.useEffect(() => { void readModels(); }, [readModels]);

  /* 有模型在下载：每 800ms 读一次 models，看它的 download.pct；下完就不问了（安装请求还没回也先问着） */
  const polling = Boolean(installing || models?.some((m) => m.download && !settled(m.download)));
  React.useEffect(() => {
    if (!polling) return;
    const timer = window.setTimeout(() => void readModels(), 800);
    return () => window.clearTimeout(timer);
  }, [polling, models, readModels]);

  /* 跑着的任务：每 800ms 问一次；done 时把几轨交回调用方落轨，error / cancelled 停下 */
  React.useEffect(() => {
    if (phase !== 'running' || !taskId.current) return;
    let live = true;
    let timer = 0;
    const poll = async (): Promise<void> => {
      const id = taskId.current;
      if (!id) return;
      let next: SeparationTask;
      try {
        next = await api.separationTask(id);
      } catch (e) {
        if (live) { setProblem(say(e)); setPhase('failed'); }
        return;
      }
      if (!live) return;
      setTask(next);
      if (next.state === 'done') {
        if (placed.current) return;
        placed.current = true;
        const made = next.stems ?? [];
        if (!made.length) { setProblem(t('separation.noMade')); setPhase('failed'); return; }
        setPhase('placing');
        let why: string | null;
        try {
          why = await onDoneRef.current(made);
        } catch (e) {
          why = say(e);
        }
        /* 上面 setPhase('placing') 会让这个 effect 收尾，但那只是停止轮询；落轨的结果照样要说 */
        if (why) { setProblem(why); setPhase('failed'); } else { onCloseRef.current(); }
        return;
      }
      if (next.state === 'error') { setProblem(next.error ?? t('separation.failed')); setPhase('failed'); return; }
      if (next.state === 'cancelled') { setPhase('cancelled'); return; }
      timer = window.setTimeout(() => void poll(), 800);
    };
    timer = window.setTimeout(() => void poll(), 800);
    return () => { live = false; window.clearTimeout(timer); };
  }, [phase, say, t]);

  const busy = phase === 'running' || phase === 'placing' || starting;

  /* Esc 关掉（跑着的、正在落轨的不关，要先取消） */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || busy) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);

  const model = models?.find((m) => m.id === modelId) ?? null;
  const download = model?.download ?? null;

  const toggle = (key: SeparationStemKey, on: boolean): void => {
    setStems((all) => {
      const next = new Set(all);
      if (on) next.add(key); else next.delete(key);
      return next;
    });
  };

  const install = async (): Promise<void> => {
    if (!modelId) return;
    setProblem(null);
    setInstalling(true);
    try {
      await api.separationInstall(modelId);
      await readModels();
    } catch (e) {
      setProblem(t('separation.installFailed').replace('{reason}', say(e)));
    } finally {
      setInstalling(false);
    }
  };

  const start = async (): Promise<void> => {
    if (!modelId || !stems.size) return;
    setProblem(null);
    setStarting(true);
    try {
      const made = await api.separationStart({ project, rel, stems: SEPARATION_STEMS.filter((key) => stems.has(key)), model: modelId });
      taskId.current = made.taskId;
      placed.current = false;
      setTask(null);
      setPhase('running');
    } catch (e) {
      setProblem(t('separation.failed').replace('{reason}', say(e)));
    } finally {
      setStarting(false);
    }
  };

  const cancel = async (): Promise<void> => {
    const id = taskId.current;
    if (!id) return;
    setProblem(null);
    setCancelling(true);
    try {
      await api.separationCancel(id);
      setPhase('cancelled');
    } catch (e) {
      setProblem(say(e));
    } finally {
      setCancelling(false);
    }
  };

  const pct = Math.max(0, Math.min(100, Math.round((task?.progress ?? 0) * 100)));
  const phaseText = phase === 'placing' ? t('separation.placing')
    : !task ? t('separation.running')
      : task.phase === 'decode' ? t('separation.phase.decode')
        : task.phase === 'infer' ? t('separation.phase.infer')
          : task.phase === 'mux' ? t('separation.phase.mux')
            : t('separation.phase.done');
  const downloadPct = Math.max(0, Math.min(100, Math.round(download?.pct ?? 0)));
  const fileName = rel.split('/').pop() ?? rel;
  /* 下载这一步过了就开始得了：即使服务端还没把 installed 翻成 true */
  const usable = Boolean(model?.installed || download?.state === 'done');
  const canInstall = Boolean(model && !model.installed && (!download || !['done', 'running'].includes(download.state)));

  return createPortal(
    <div
      className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={() => { if (!busy) onClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-label={t('separation.title')} className="w-full max-w-[460px]" onClick={(e) => e.stopPropagation()}>
        <Card title={t('separation.title')} body={title && title !== fileName ? `${title} · ${fileName}` : fileName} onClose={busy ? undefined : onClose}>
          {modelsError ? (
            <>
              <p role="alert" className="mt-3 whitespace-pre-line break-words text-[12px] leading-relaxed text-[var(--err)]">
                {t('separation.modelsFailed').replace('{reason}', modelsError.text)}
              </p>
              <CardActions>
                {modelsError.missing ? null : <CardButton weight="quiet" onClick={() => { setModelsError(null); void readModels(); }}>{t('separation.retry')}</CardButton>}
                <CardButton weight="primary" onClick={onClose}>{t('separation.close')}</CardButton>
              </CardActions>
            </>
          ) : !models ? (
            <div className="mt-3 flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
              <Loader2 size={13} className="animate-spin" />{t('separation.loading')}
            </div>
          ) : (
            <>
              <div className="mt-3">
                <div className="text-[11.5px] text-[var(--text-faint)]">{t('separation.stems')}</div>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-2">
                  {SEPARATION_STEMS.map((key) => (
                    <label key={key} className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] text-[var(--text)]">
                      <input type="checkbox" checked={stems.has(key)} disabled={busy} onChange={(e) => toggle(key, e.target.checked)}
                        className="accent-[var(--primary)]" />
                      {t(`separation.${key}`)}
                    </label>
                  ))}
                </div>
              </div>

              <div className="mt-3">
                <label className="block text-[11.5px] text-[var(--text-faint)]" htmlFor="separation-model">{t('separation.model')}</label>
                <select id="separation-model" value={modelId} disabled={busy || installing} onChange={(e) => setModelId(e.target.value)}
                  className="mt-1 h-8 w-full min-w-0 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50">
                  {models.map((m) => <option key={m.id} value={m.id}>{m.name}{m.installed ? '' : ` · ${sizeText(m.bytes)}`}</option>)}
                </select>
                {!models.length ? <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">{t('separation.noModels')}</p> : null}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
                  {model?.license ? <span className="min-w-0 truncate">{model.license}</span> : null}
                  {canInstall ? (
                    <CardButton onClick={() => void install()} disabled={installing || busy}>
                      {t('separation.download').replace('{size}', sizeText(model!.bytes))}
                    </CardButton>
                  ) : null}
                </div>
                {download && !settled(download) ? (
                  <div className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--accent)]">
                    <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-[var(--bg-pressed)]">
                      <span className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${downloadPct}%` }} />
                    </span>
                    {t('separation.downloading').replace('{pct}', String(downloadPct))}
                  </div>
                ) : null}
                {download?.state === 'failed' ? (
                  <p className="mt-1 break-words text-[11.5px] leading-relaxed text-[var(--err)]">
                    {t('separation.downloadFailed').replace('{reason}', download.error ?? '')}
                  </p>
                ) : null}
              </div>

              {phase === 'running' || phase === 'placing' ? (
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
                    <span>{phaseText}</span>
                    <span className="tabular-nums">{pct}%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
                    <div className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-300" style={{ width: `${Math.max(4, pct)}%` }} />
                  </div>
                  {task?.message ? <p className="mt-1.5 break-words text-[11px] leading-relaxed text-[var(--text-faint)]">{task.message}</p> : null}
                </div>
              ) : null}

              {phase === 'cancelled' ? <p className="mt-2 text-[11.5px] text-[var(--text-muted)]">{t('separation.cancelled')}</p> : null}
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('separation.note')}</p>
              {problem ? <p role="alert" className="mt-1.5 whitespace-pre-line break-words text-[11.5px] leading-relaxed text-[var(--err)]">{problem}</p> : null}

              <CardActions>
                {phase === 'running' ? (
                  <CardButton weight="quiet" onClick={() => void cancel()} disabled={cancelling}>
                    {cancelling ? t('separation.cancelling') : t('separation.cancel')}
                  </CardButton>
                ) : (
                  <CardButton weight="quiet" onClick={onClose} disabled={busy}>{t('separation.close')}</CardButton>
                )}
                <CardButton weight="primary" disabled={busy || cancelling || installing || !stems.size || !usable}
                  onClick={() => void start()}>
                  {starting ? <Loader2 size={13} className="animate-spin" /> : null}
                  {t(starting ? 'separation.starting' : 'separation.start')}
                </CardButton>
              </CardActions>
            </>
          )}
        </Card>
      </div>
    </div>,
    document.body,
  );
}
