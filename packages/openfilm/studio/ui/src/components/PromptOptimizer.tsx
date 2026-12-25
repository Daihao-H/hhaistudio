/**
 * 提示词优化助手：一句话进，一条更具体的提示词出。模型在这台电脑上跑（主进程的 `promptOptimizer`，默认
 * Qwen3-1.7B，约 1.1 GB），没装时就在这个框里装——下载进度、起没起来、失败的原因都如实写出来。
 *
 * 入口只有一个：命令面板里那条「优化提示词」（用户拍板：不新开第二个入口、不另造一套轮子）。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Loader2, Sparkles, Wand2, X } from 'lucide-react';
import { useT } from '@/i18n';
import type { HostPromptOptimizer, HostPromptState } from '@/lib/host';
import { guessKind, PROMPT_KIND_CHIPS, type PromptKind } from '@/lib/prompt-kind';

/** 没改写成时那句原因，按主进程给的 reason 挑（不认识的按失败说）。 */
const WHY: Record<string, string> = {
  empty: 'promptOptimizer.why_empty',
  'not-installed': 'promptOptimizer.why_notInstalled',
  'start-failed': 'promptOptimizer.why_startFailed',
  'empty-answer': 'promptOptimizer.why_emptyAnswer',
  failed: 'promptOptimizer.why_failed',
  denied: 'promptOptimizer.why_denied',
};

/** 可选的倾向：四枚 chip，选一个或不选（不选就让模型自己看）。 */
const TONES = ['cinematic', 'ad', 'doc', 'anime'] as const;


export interface PromptOptimizerProps {
  open: boolean;
  onClose: () => void;
  /** 主进程的本机模型（`studioHost.promptOptimizer`）；浏览器里没有，就说清没有，不装作能用。 */
  optimizer?: HostPromptOptimizer | null;
  /** 打开时先填进来的那句话（从别处带过来的想法）。 */
  seed?: string;
}

function bytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
  return `${Math.max(1, Math.round(value / 1024 ** 2))} MB`;
}

export function PromptOptimizer({ open, onClose, optimizer = null, seed = '' }: PromptOptimizerProps) {
  const t = useT();
  const [text, setText] = React.useState('');
  const [tone, setTone] = React.useState<string>('');
  const [kind, setKind] = React.useState<PromptKind>('auto');
  const [output, setOutput] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState('');
  const [state, setState] = React.useState<HostPromptState | null>(null);
  const [copied, setCopied] = React.useState(false);
  const input = React.useRef<HTMLTextAreaElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setText(seed);
    setOutput('');
    setProblem('');
    setBusy(false);
    setCopied(false);
    const beat = window.setTimeout(() => input.current?.focus(), 0);
    void optimizer?.state().then((next) => {
      setState(next);
      /* 已经装好就先叫醒：用户还在打字，模型已经在显卡里了 */
      if (next.ready) void optimizer?.warm().catch(() => {});
    }).catch(() => setState(null));
    return () => window.clearTimeout(beat);
  }, [open, optimizer, seed]);

  /* 装的过程中跟一下进度：主进程只保管一份，页面每 800 ms 问一次 */
  const installing = Boolean(state && (state.phase === 'server' || state.phase === 'model' || state.phase === 'unpack'));
  React.useEffect(() => {
    if (!open || !installing || !optimizer) return;
    const timer = window.setInterval(() => {
      void optimizer.state().then(setState).catch(() => {});
    }, 800);
    return () => window.clearInterval(timer);
  }, [installing, open, optimizer]);

  /* 焦点不在框里（比如还没装模型、没有输入框可聚焦）时 Esc 也要关得掉，并且不许冒到画布当成取消节点 */
  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const ready = Boolean(state?.ready);
  const install = () => {
    if (!optimizer) return;
    void optimizer.install().then(setState).catch(() => setProblem(t('promptOptimizer.failed')));
  };

  const run = async () => {
    const ask = text.trim();
    if (!optimizer || !ask || busy) return;
    setBusy(true);
    setProblem('');
    try {
      const actualKind = kind === 'auto' ? guessKind(ask) : kind;
      const answer = await optimizer.optimize(ask, tone ? t(`promptOptimizer.tone_${tone}`) : '', actualKind);
      if (answer.ok) setOutput(answer.text);
      else setProblem(t(WHY[answer.reason] ?? 'promptOptimizer.why_failed'));
    } catch {
      setProblem(t('promptOptimizer.why_failed'));
    } finally {
      setBusy(false);
    }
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
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('promptOptimizer.title')} data-prompt-optimizer
        className="w-[min(680px,calc(100vw-32px))] overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl"
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void run(); }
        }}>
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
          <Wand2 size={15} className="shrink-0 text-[var(--accent)]" />
          <span className="text-[13px] font-medium text-[var(--text)]">{t('promptOptimizer.title')}</span>
          <span className="truncate text-[11.5px] text-[var(--text-faint)]">{t('promptOptimizer.subtitle')}</span>
          <button type="button" onClick={onClose} aria-label={t('promptOptimizer.close')}
            className="ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={14} />
          </button>
        </div>

        {!optimizer ? (
          <div className="px-3.5 py-6 text-center text-[12.5px] text-[var(--text-muted)]">{t('promptOptimizer.noHost')}</div>
        ) : !ready ? (
          <div className="px-3.5 py-4">
            <div className="rounded-md bg-[var(--bg-hover)] px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
              {t('promptOptimizer.notInstalled').replace('{model}', state?.modelId ?? 'Qwen3-1.7B')}
            </div>
            {installing ? (
              <div className="mt-3">
                <div className="mb-1 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                  <Loader2 size={12} className="animate-spin" />
                  <span>{t(`promptOptimizer.phase_${state?.phase ?? 'server'}`)}</span>
                  <span className="ml-auto tabular-nums text-[var(--text-faint)]">
                    {bytes(state?.done ?? 0)}{state?.total ? ` / ${bytes(state.total)}` : ''}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-pressed)]">
                  <div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${Math.max(progress, 2)}%` }} />
                </div>
              </div>
            ) : (
              <button type="button" data-prompt-install onClick={install}
                className="mt-3 inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent)] px-3 text-[12.5px] font-medium text-[var(--accent-text,white)] transition hover:opacity-90">
                <Sparkles size={13} />{t('promptOptimizer.install')}
              </button>
            )}
            {state?.phase === 'failed' && state.error ? (
              <div className="mt-2 break-all text-[11.5px] text-[var(--danger,#e5484d)]">{t('promptOptimizer.failed')} {state.error}</div>
            ) : null}
          </div>
        ) : (
          <div className="px-3.5 py-3">
            <textarea ref={input} data-prompt-input value={text} onChange={(event) => setText(event.target.value)}
              placeholder={t(effectiveKind === 'auto' ? 'promptOptimizer.placeholder' : `promptOptimizer.placeholder_${effectiveKind}`)} rows={4}
              className="w-full resize-none rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-[13px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]" />
            <div className="mt-2 break-all text-[11px] text-[var(--text-faint)]" data-prompt-folder>
              {t('promptOptimizer.localAt').replace('{model}', state?.modelId ?? 'Qwen3-1.7B').replace('{folder}', state?.folder ?? '')}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5" data-prompt-kinds>
              <span className="mr-1 text-[11.5px] text-[var(--text-faint)]">{t('promptOptimizer.kindLabel')}</span>
              {PROMPT_KIND_CHIPS.map((key) => (
                <button key={key} type="button" data-prompt-kind={key} aria-pressed={kind === key}
                  onClick={() => setKind(key)}
                  className={`inline-flex h-6 items-center rounded px-2 text-[11.5px] transition ${kind === key ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'bg-[var(--bg-hover)] text-[var(--text-faint)] hover:text-[var(--text-muted)]'}`}>
                  {t(`promptOptimizer.kind_${key}`)}
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11.5px] text-[var(--text-faint)]">{t('promptOptimizer.toneLabel')}</span>
              {TONES.map((key) => (
                <button key={key} type="button" data-prompt-tone={key} aria-pressed={tone === key}
                  onClick={() => setTone((was) => (was === key ? '' : key))}
                  className={`inline-flex h-6 items-center rounded px-2 text-[11.5px] transition ${tone === key ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'bg-[var(--bg-hover)] text-[var(--text-faint)] hover:text-[var(--text-muted)]'}`}>
                  {t(`promptOptimizer.tone_${key}`)}
                </button>
              ))}
              <button type="button" data-prompt-run onClick={() => void run()} disabled={busy || !text.trim()}
                className="ml-auto inline-flex h-7 items-center gap-1.5 rounded bg-[var(--accent)] px-3 text-[12.5px] font-medium text-[var(--accent-text,white)] transition hover:opacity-90 disabled:opacity-50">
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {busy ? t('promptOptimizer.running') : t('promptOptimizer.run')}
              </button>
            </div>

            {problem ? <div className="mt-2 text-[11.5px] text-[var(--danger,#e5484d)]">{problem}</div> : null}

            <div className="mt-3">
              <div className="mb-1 flex items-center gap-2 text-[11px] text-[var(--text-faint)]">
                <span>{t('promptOptimizer.result')}</span>
                <span className="ml-auto">{t('promptOptimizer.hint')}</span>
              </div>
              <div data-prompt-output
                className="min-h-[72px] whitespace-pre-wrap break-words rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-[13px] leading-relaxed text-[var(--text)]">
                {output || <span className="text-[var(--text-faint)]">{t('promptOptimizer.empty')}</span>}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button type="button" data-prompt-copy onClick={copy} disabled={!output}
                  className="inline-flex h-7 items-center gap-1.5 rounded bg-[var(--bg-hover)] px-2.5 text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-pressed)] disabled:opacity-50">
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  {copied ? t('promptOptimizer.copied') : t('promptOptimizer.copy')}
                </button>
                {output ? (
                  <button type="button" data-prompt-refine onClick={() => { setText(output); setOutput(''); }}
                    className="inline-flex h-7 items-center rounded px-2.5 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)]">
                    {t('promptOptimizer.refine')}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
