/**
 * 输入框旁的「优化提示词」小按钮：全软件只走一条服务端提示词助手链路
 * （POST /api/ai/prompt/optimize → studio/server/ai/prompt.mjs），用的是
 * 「设置 → 提示词助手」里为「优化提示词」选好的模型、以及按媒体配好的技能。
 *
 * 画布图片/视频/音乐/音效节点的面板、音效生成的描述框、音乐生成的风格框、在线音乐提示词框
 * 共用这一颗按钮，不各写各的请求与错误映射。成功后给一枚单步「撤销优化」。
 */
import React from 'react';
import { Loader2, Sparkles, Undo2 } from 'lucide-react';
import { useT } from '@/i18n';
import { api } from '@/api';
import { aiAssistantError } from '@/lib/ai-page';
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
  disabled?: boolean;
  /** canvas 用画布浮动面板配色；default 用普通面板配色 */
  variant?: 'default' | 'canvas';
  /** 没配模型或没密钥时显示的快捷入口：跳到 设置 → 提示词助手 */
  onOpenSettings?: () => void;
}

export function PromptOptimizeButton({
  text, media, onApply, tone, disabled = false, variant = 'default', onOpenSettings,
}: PromptOptimizeButtonProps) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<{ key: string; text: string } | null>(null);
  const [before, setBefore] = React.useState<string | null>(null);

  /* 换了用途（如画布声音节点在 音乐 / 音效 之间切）：旧的撤销与报错不再适用 */
  React.useEffect(() => { setBefore(null); setProblem(null); }, [media]);

  const run = async () => {
    const ask = text.trim();
    if (!ask || busy || disabled) return;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.aiPromptOptimize({ text: ask, media, ...(tone?.trim() ? { tone: tone.trim() } : {}) });
      if (typeof answer?.text !== 'string' || !answer.text.trim()) throw new Error('empty-answer');
      setBefore(text);
      onApply(answer.text.trim());
    } catch (e) {
      const key = aiAssistantError(e);
      setProblem({ key, text: t(`ai.sparkle.${key}`) });
    } finally {
      setBusy(false);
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
      {problem && (problem.key === 'no-model' || problem.key === 'no-key') && onOpenSettings ? (
        <button type="button" onClick={onOpenSettings} className={`${btn} underline underline-offset-2`}>
          {t('settings.sections.prompt-assistant')}
        </button>
      ) : null}
      {problem ? <div role="alert" data-prompt-optimize-error="" className={`w-full select-text ${errText}`}>{problem.text}</div> : null}
    </div>
  );
}
