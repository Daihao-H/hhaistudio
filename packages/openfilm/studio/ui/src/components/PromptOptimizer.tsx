/**
 * 提示词优化对话框（工具 → 提示词优化 / 命令面板）：一句话进，一条更具体的提示词出。
 *
 * **只有一条推理链路、一个模型**：这里与画布各节点、音效/音乐生成输入框旁的「优化提示词」按钮一样，
 * 都调服务端 `POST /api/ai/prompt/optimize`（studio/server/ai/prompt.mjs），固定走本机
 * Qwen2.5-1.5B-Instruct-Q4_K_M.gguf（不可在设置里换模型），外加项目级/媒体级优化技能。
 *
 * 会话与取消：每次打开弹窗、关闭弹窗或手动取消都会使旧会话序号失效并中止在途 HTTP 请求（服务端随之取消本机 llama 推理），
 * 因此旧请求晚返回绝不会把结果写进新会话；关闭后台也不会继续空跑占显存。
 *
 * 本机模型只在服务端如实报回「资产没找到（model-not-installed）」时，这里才提供
 * `optimizer.install()` 的下载/安装兜底与进度；不再一打开弹窗就预热占显存。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Loader2, Sparkles, Wand2, X } from 'lucide-react';
import { useT } from '@/i18n';
import { api } from '@/api';
import { LatestOnly, PROMPT_TEXT_LIMIT, promptErrorInfo } from '@/lib/prompt-assist';
import type { HostPromptOptimizer, HostPromptState } from '@/lib/host';
import { guessKind, PROMPT_KIND_CHIPS, type PromptKind } from '@/lib/prompt-kind';

/** 可选的风格倾向：四枚 chip，选一个或不选（不选就让模型自己看）。 */
const TONES = ['cinematic', 'ad', 'doc', 'anime'] as const;

export interface PromptOptimizerProps {
  open: boolean;
  onClose: () => void;
  /** 仅用于本机千问缺资产时的安装兜底；正常优化走服务端提示词助手，不直连它。 */
  optimizer?: HostPromptOptimizer | null;
  /** 打开时先填进来的那句话（从别处带过来的想法）。 */
  seed?: string;
  /** 当前项目 id：优化时叠加项目目录 skills/ 里的技能 */
  projectId?: string | null;
}

function bytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
  return `${Math.max(1, Math.round(value / 1024 ** 2))} MB`;
}

export function PromptOptimizer({ open, onClose, optimizer = null, seed = '', projectId }: PromptOptimizerProps) {
  const t = useT();
  const [text, setText] = React.useState('');
  const [tone, setTone] = React.useState<string>('');
  const [kind, setKind] = React.useState<PromptKind>('auto');
  const [output, setOutput] = React.useState('');
  const [via, setVia] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState('');
  const [problemDetail, setProblemDetail] = React.useState('');
  const [problemKey, setProblemKey] = React.useState('');
  const [state, setState] = React.useState<HostPromptState | null>(null);
  const [copied, setCopied] = React.useState(false);
  const input = React.useRef<HTMLTextAreaElement | null>(null);
  const guardRef = React.useRef(new LatestOnly());
  const abortRef = React.useRef<AbortController | null>(null);

  const stopInFlight = React.useCallback(() => {
    guardRef.current.invalidate();
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const closeModal = React.useCallback(() => {
    stopInFlight();
    setBusy(false);
    onClose();
  }, [onClose, stopInFlight]);

  React.useEffect(() => {
    if (!open) {
      stopInFlight();
      return;
    }
    /* 新会话：先把上一次可能仍在途的请求作废并中止（这才是安全的 setBusy(false)，不是盲目重置在途状态） */
    stopInFlight();
    setText(seed);
    setOutput('');
    setVia('');
    setProblem('');
    setProblemDetail('');
    setProblemKey('');
    setBusy(false);
    setCopied(false);
    const beat = window.setTimeout(() => input.current?.focus(), 0);
    if (optimizer) void optimizer.state().then(setState).catch(() => setState(null));
    return () => window.clearTimeout(beat);
  }, [open, optimizer, seed, stopInFlight]);

  /* 组件卸载兜底：中止推理，绝不留后台任务 */
  React.useEffect(() => () => stopInFlight(), [stopInFlight]);

  /* 装本机资产的过程中跟一下进度：服务端只保管一份，页面每 800 ms 问一次 */
  const installing = Boolean(state && (state.phase === 'server' || state.phase === 'model' || state.phase === 'unpack'));
  React.useEffect(() => {
    if (!open || !installing || !optimizer) return;
    const timer = window.setInterval(() => {
      void optimizer.state().then(setState).catch(() => {});
    }, 800);
    return () => window.clearInterval(timer);
  }, [installing, open, optimizer]);

  /* 焦点不在框里时 Esc 也要关得掉，并且不许冒到画布当成取消节点 */
  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeModal();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, closeModal]);

  if (!open) return null;

  const install = () => {
    if (!optimizer) return;
    setProblem('');
    setProblemDetail('');
    void optimizer.install().then((next) => {
      setState(next);
      if (next.phase === 'failed') setProblem(next.error || t('ai.sparkle.providerFailed'));
    }).catch(() => setProblem(t('ai.sparkle.providerFailed')));
  };

  const run = async () => {
    const ask = text.trim();
    if (!ask || busy) return;
    const actualKind = kind === 'auto' ? guessKind(ask) : kind;
    const token = guardRef.current.next();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setProblem('');
    setProblemDetail('');
    setProblemKey('');
    try {
      const answer = await api.aiPromptOptimize({
        text: ask,
        media: actualKind,
        ...(tone ? { tone: t(`promptOptimizer.tone_${tone}`) } : {}),
        ...(projectId ? { projectId } : {}),
      }, { signal: ctrl.signal });
      if (!guardRef.current.isCurrent(token)) return;
      if (typeof answer?.text === 'string' && answer.text.trim()) {
        setOutput(answer.text.trim());
        setVia(answer.via ?? '');
      } else {
        setProblem(t('ai.sparkle.emptyAnswer'));
      }
    } catch (e) {
      if (!guardRef.current.isCurrent(token)) return;
      const info = promptErrorInfo(e);
      if (info.kind === 'cancelled') {
        setProblem('');
        setProblemKey('');
        setProblemDetail('');
      } else {
        setProblemKey(info.kind === 'not-connected' ? 'not-connected' : info.kind);
        setProblem(t(info.i18nKey));
        setProblemDetail(info.detail);
      }
    } finally {
      if (guardRef.current.isCurrent(token)) {
        setBusy(false);
        if (abortRef.current === ctrl) abortRef.current = null;
      }
    }
  };

  const cancelRun = () => {
    stopInFlight();
    setBusy(false);
    setProblem('');
    setProblemDetail('');
    setProblemKey('');
  };

  const copy = () => {
    if (!output) return;
    void navigator.clipboard?.writeText(output).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  };

  const progress = state && state.total > 0 ? Math.min(100, Math.round((state.done / state.total) * 100)) : 0;
  const effectiveKind = kind === 'auto' ? guessKind(text) : kind;

  return createPortal(
    <div data-prompt-optimizer-backdrop className="fixed inset-0 z-[330] flex items-start justify-center bg-black/35 pt-[8vh]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('promptOptimizer.title')} data-prompt-optimizer
        className="w-[min(680px,calc(100vw-32px))] overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl"
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeModal(); }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void run(); }
        }}>
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
          <Wand2 size={15} className="shrink-0 text-[var(--accent)]" />
          <span className="text-[13px] font-medium text-[var(--text)]">{t('promptOptimizer.title')}</span>
          <span className="min-w-0 truncate text-[12px] text-[var(--text-faint)]">{t('promptOptimizer.subtitle')}</span>
          <button type="button" onClick={closeModal} aria-label={t('promptOptimizer.close')}
            className="ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={14} />
          </button>
        </div>

        <div className="px-3.5 py-3">
          <textarea ref={input} data-prompt-input value={text} maxLength={PROMPT_TEXT_LIMIT} onChange={(event) => setText(event.target.value)}
            placeholder={t(effectiveKind === 'auto' ? 'promptOptimizer.placeholder' : `promptOptimizer.placeholder_${effectiveKind}`)} rows={4}
            className="w-full resize-none rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-[13px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]" />
          <div className="mt-1 flex justify-end text-[11px] text-[var(--text-faint)]" data-prompt-count>{text.length} / {PROMPT_TEXT_LIMIT}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5" data-prompt-kinds>
            <span className="mr-1 text-[12px] text-[var(--text-faint)]">{t('promptOptimizer.kindLabel')}</span>
            {PROMPT_KIND_CHIPS.map((key) => (
              <button key={key} type="button" data-prompt-kind={key} aria-pressed={kind === key}
                onClick={() => setKind(key)}
                className={`inline-flex h-6 items-center rounded-[6px] px-2 text-[12px] transition ${kind === key ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'bg-[var(--bg-hover)] text-[var(--text-faint)] hover:text-[var(--text-muted)]'}`}>
                {t(`promptOptimizer.kind_${key}`)}
              </button>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[12px] text-[var(--text-faint)]">{t('promptOptimizer.toneLabel')}</span>
            {TONES.map((key) => (
              <button key={key} type="button" data-prompt-tone={key} aria-pressed={tone === key}
                onClick={() => setTone((was) => (was === key ? '' : key))}
                className={`inline-flex h-6 items-center rounded-[6px] px-2 text-[12px] transition ${tone === key ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'bg-[var(--bg-hover)] text-[var(--text-faint)] hover:text-[var(--text-muted)]'}`}>
                {t(`promptOptimizer.tone_${key}`)}
              </button>
            ))}
            <button type="button" data-prompt-run onClick={() => void run()} disabled={busy || !text.trim()}
              className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 text-[13px] font-medium text-[var(--accent-text,white)] transition hover:opacity-90 disabled:opacity-50">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              {busy ? t('promptOptimizer.running') : t('promptOptimizer.run')}
            </button>
            {busy ? (
              <button type="button" data-prompt-cancel onClick={cancelRun}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[var(--bg-hover)] px-2.5 text-[12px] text-[var(--text-muted)] transition hover:text-[var(--text)]">
                <X size={13} />{t('canvas.actions.cancel')}
              </button>
            ) : null}
          </div>

          {problem ? (
            <div className="mt-2">
              <div role="alert" title={problemDetail || undefined} className="text-[12px] leading-snug text-[var(--danger,#e5484d)]">{problem}</div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {problemKey === 'no-assets' && optimizer && !installing ? (
                  <button type="button" data-prompt-install onClick={install}
                    className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-2.5 text-[12px] font-medium text-[var(--accent-text,white)] transition hover:opacity-90">
                    <Sparkles size={12} />{t('promptOptimizer.install')}
                  </button>
                ) : null}
                {installing && state ? (
                  <div className="min-w-[220px] flex-1">
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                      <Loader2 size={11} className="animate-spin" />
                      <span>{t(`promptOptimizer.phase_${state.phase}`)}</span>
                      <span className="ml-auto tabular-nums text-[var(--text-faint)]">{bytes(state.done)}{state.total ? ` / ${bytes(state.total)}` : ''}</span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-[var(--bg-pressed)]">
                      <div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${Math.max(progress, 2)}%` }} />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="mt-3">
            <div className="mb-1 flex items-center gap-2 text-[11px] text-[var(--text-faint)]">
              <span>{t('promptOptimizer.result')}</span>
              {via ? <span data-prompt-via="" className="min-w-0 truncate text-[var(--text-muted)]">· {via}</span> : null}
              <span className="ml-auto">{t('promptOptimizer.hint')}</span>
            </div>
            <div data-prompt-output
              className="min-h-[72px] whitespace-pre-wrap break-words rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-[13px] leading-relaxed text-[var(--text)]">
              {output || <span className="text-[var(--text-faint)]">{t('promptOptimizer.empty')}</span>}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <button type="button" data-prompt-copy onClick={copy} disabled={!output}
                className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--bg-hover)] px-2.5 text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-pressed)] disabled:opacity-50">
                {copied ? <Check size={12} /> : <Copy size={12} />}
                {copied ? t('promptOptimizer.copied') : t('promptOptimizer.copy')}
              </button>
              {output ? (
                <button type="button" data-prompt-refine onClick={() => { setText(output); setOutput(''); }}
                  className="inline-flex h-7 items-center rounded-[6px] px-2.5 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)]">
                  {t('promptOptimizer.refine')}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
