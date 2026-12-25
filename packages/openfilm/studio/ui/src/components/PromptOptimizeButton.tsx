/**
 * 输入框旁的「优化提示词」小按钮：全软件只走一条本机优化链路
 * （POST /api/ai/prompt/optimize → studio/server/ai/prompt.mjs），固定调用本机
 * Qwen2.5-1.5B-Instruct-Q4_K_M.gguf，并叠加按媒体配好的优化技能与项目级技能（不改模型）。
 *
 * 画布图片/视频/音乐/音效节点的面板、音效生成的描述框、音乐生成的风格框、在线音乐提示词框
 * 共用这一颗按钮。成功后给一枚单步「撤销优化」；错误按服务端 code 走五语 i18n，服务端原文放 title 附注。
 */
import React from 'react';
import { Loader2, Sparkles, Undo2, X } from 'lucide-react';
import { useT } from '@/i18n';
import { api } from '@/api';
import { LatestOnly, promptErrorInfo } from '@/lib/prompt-assist';
import type { PromptTargetKind } from '@/lib/prompt-kind';

export type PromptOptimizeMedia = PromptTargetKind | 'auto';

export interface PromptOptimizeButtonProps {
  /** 输入框当前的完整文本 */
  text: string;
  /** 决定补哪一类专业维度：图片场景 / 视频运镜 / 音乐风格配器BPM / 音效声源空间 */
  media: PromptOptimizeMedia;
  /** 改写成功（或点撤销）后把新文本写回输入框 */
  onApply: (next: string) => void;
  /** 可选的风格倾向（直接给翻译后的短语，如「电影感」） */
  tone?: string;
  /** 当前项目 id：传给服务端读取项目级 skills/ */
  projectId?: string | null;
  disabled?: boolean;
  /** canvas 用画布浮动面板配色；default 用普通面板配色 */
  variant?: 'default' | 'canvas';
}

export function PromptOptimizeButton({
  text, media, onApply, tone, projectId, disabled = false, variant = 'default',
}: PromptOptimizeButtonProps) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<{ text: string; detail: string } | null>(null);
  const [before, setBefore] = React.useState<string | null>(null);
  const guardRef = React.useRef(new LatestOnly());
  const abortRef = React.useRef<AbortController | null>(null);

  /* 换了用途（如画布声音节点在 音乐 / 音效 之间切）或卸载：中止旧请求，旧结果绝不写进新用途的输入框 */
  React.useEffect(() => {
    setBefore(null);
    setProblem(null);
    return () => {
      guardRef.current.invalidate();
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [media, projectId]);

  const run = async () => {
    const ask = text.trim();
    if (!ask || busy || disabled) return;
    const token = guardRef.current.next();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.aiPromptOptimize(
        { text: ask, media, ...(tone?.trim() ? { tone: tone.trim() } : {}), ...(projectId ? { projectId } : {}) },
        { signal: ctrl.signal },
      );
      if (!guardRef.current.isCurrent(token)) return;
      if (typeof answer?.text !== 'string' || !answer.text.trim()) {
        const info = promptErrorInfo(Object.assign(new Error(''), { body: { code: 'empty-answer' } }));
        setProblem({ text: t(info.i18nKey), detail: '' });
        return;
      }
      setBefore(text);
      onApply(answer.text.trim());
    } catch (e) {
      if (!guardRef.current.isCurrent(token)) return;
      const info = promptErrorInfo(e);
      if (info.kind === 'cancelled') setProblem(null);
      else setProblem({ text: t(info.i18nKey), detail: info.detail });
    } finally {
      if (guardRef.current.isCurrent(token)) setBusy(false);
    }
  };

  const btn = variant === 'canvas'
    ? 'nodrag flex h-7 items-center gap-1 rounded-[8px] bg-[var(--cv-chip)] px-2 text-[12px] text-[var(--cv-ink-2)] transition hover:bg-[var(--cv-float-hover)] hover:text-[var(--cv-ink)] disabled:pointer-events-none disabled:opacity-40'
    : 'inline-flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-50';
  const errText = variant === 'canvas' ? 'text-[12px] leading-snug text-red-400' : 'text-[11px] leading-snug text-[var(--err)]';

  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1" data-prompt-optimize={media}>
      <button
        type="button"
        data-prompt-optimize-run=""
        disabled={disabled || busy || !text.trim()}
        aria-busy={busy || undefined}
        onClick={() => void run()}
        title={busy ? t('ai.sparkle.busy') : t('ai.tools.optimize')}
        className={btn}
      >
        {busy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} className={busy ? 'animate-pulse' : undefined} />}
        <span>{busy ? t('ai.sparkle.busy') : t('ai.tools.optimize')}</span>
      </button>
      {busy ? (
        <button
          type="button"
          data-prompt-optimize-cancel=""
          onClick={() => { guardRef.current.invalidate(); abortRef.current?.abort(); abortRef.current = null; setBusy(false); setProblem(null); }}
          title={t('canvas.actions.cancel')}
          className={btn}
        >
          <X size={12} />
          <span>{t('canvas.actions.cancel')}</span>
        </button>
      ) : null}
      {before !== null ? (
        <button
          type="button"
          data-prompt-optimize-undo=""
          onClick={() => { onApply(before); setBefore(null); }}
          title={t('aiAudio.optimize.undo')}
          className={btn}
        >
          <Undo2 size={12} />
          <span>{t('aiAudio.optimize.undo')}</span>
        </button>
      ) : null}
      {problem ? <div role="alert" data-prompt-optimize-error="" title={problem.detail || undefined} className={`w-full select-text ${errText}`}>{problem.text}</div> : null}
    </div>
  );
}
