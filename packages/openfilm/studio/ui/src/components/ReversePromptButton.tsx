import React from 'react';
import { Loader2, Wand2 } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { aiAssistantError } from '@/lib/ai-page';

/**
 * 图片反推提示词（与文本优化分开的一条视觉通道）：
 * 调服务端 `POST /api/ai/prompt/reverse`（studio/server/ai/prompt.mjs），由能看图的视觉模型看图写出提示词。
 * 文本优化固定用本机 Qwen2.5-1.5B 纯文本权重，不受影响。
 *
 * 两个入口共用这里的 hook，不各写请求与错误处理：
 *  - 画布图片文件节点工具栏（上传/导入图片后点「反推提示词」→ 看结果 → 一键拿去生图）；
 *  - 画布图片生成节点（已有参考图时一键把参考图反推成 prompt 填入输入框，可接着点旁边的「优化提示词」）。
 */
export function useReversePrompt() {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState('');
  const [via, setVia] = React.useState('');
  const [problem, setProblem] = React.useState<string | null>(null);

  const run = async (imageRef: string | null | undefined, projectId?: string): Promise<string | null> => {
    if (!imageRef || busy) return null;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.aiPromptReverse({ refs: [imageRef], media: 'image', ...(projectId ? { projectId } : {}) });
      if (typeof answer?.text !== 'string' || !answer.text.trim()) throw new Error(t('promptOptimizer.why_failed'));
      const text = answer.text.trim();
      setResult(text);
      setVia(typeof answer.via === 'string' ? answer.via : '');
      return text;
    } catch (e) {
      const key = aiAssistantError(e);
      if (key === 'no-vision' || key === 'no-key') {
        setProblem(t(`ai.sparkle.${key}`));
      } else if (key === 'failed' && e instanceof Error && e.message && !e.message.startsWith('Studio answered')) {
        setProblem(e.message);
      } else {
        setProblem(t(`ai.sparkle.${key}`));
      }
      return null;
    } finally {
      setBusy(false);
    }
  };

  const reset = () => { setResult(''); setVia(''); setProblem(null); };

  return { busy, result, via, problem, run, reset };
}

export interface ReversePromptButtonProps {
  imageRef?: string | null;
  projectId?: string;
  onApply: (text: string) => void;
  disabled?: boolean;
  /** canvas 用画布浮动面板配色；default 用普通面板配色 */
  variant?: 'default' | 'canvas';
}

/** 嵌在生成输入框旁的紧凑反推按钮：从参考图直接反推并填入输入框。 */
export function ReversePromptButton({ imageRef, projectId, onApply, disabled = false, variant = 'default' }: ReversePromptButtonProps) {
  const t = useT();
  const reverse = useReversePrompt();
  const btn = variant === 'canvas'
    ? 'nodrag flex h-7 items-center gap-1 rounded-[8px] bg-[var(--cv-chip)] px-2 text-[12px] text-[var(--cv-ink-2)] transition hover:bg-[var(--cv-float-hover)] hover:text-[var(--cv-ink)] disabled:pointer-events-none disabled:opacity-40'
    : 'inline-flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-50';
  const errText = variant === 'canvas' ? 'text-[12px] leading-snug text-red-400' : 'text-[11px] leading-snug text-[var(--err)]';
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      <button
        type="button"
        data-reverse-fill=""
        disabled={disabled || !imageRef || reverse.busy}
        title={imageRef ? t('canvas.actions.reversePromptHint') : t('canvas.actions.reversePromptNeedImage')}
        onClick={() => { void reverse.run(imageRef, projectId).then((text) => { if (text) onApply(text); }); }}
        className={btn}
      >
        {reverse.busy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}
        {reverse.busy ? t('promptOptimizer.running') : t('canvas.actions.reversePrompt')}
      </button>
      {reverse.problem ? <span data-reverse-problem="" className={`max-w-[280px] ${errText}`}>{reverse.problem}</span> : null}
    </span>
  );
}
