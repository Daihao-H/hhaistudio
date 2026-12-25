import React from 'react';
import { Loader2, Undo2, Wand2, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { imageInputPaths, pickImageRef, ReversePromptRunner } from '@/lib/prompt-assist';

/**
 * 图片反推提示词（与文本优化分开的一条视觉通道）：
 * 调服务端 `POST /api/ai/prompt/reverse`（studio/server/ai/prompt.mjs），由能看图的视觉模型看图写出提示词。
 * 文本优化固定用本机 Qwen2.5-1.5B 纯文本权重，不受影响。
 *
 * 状态与竞态/取消/错误映射核心在纯运行时类 `ReversePromptRunner`（lib/prompt-assist.ts）里，node --test 直接测行为；
 * 这里只负责把它的状态订阅进 React 与渲染按钮。
 */
export function useReversePrompt() {
  const t = useT();
  const tRef = React.useRef(t);
  tRef.current = t;
  const runnerRef = React.useRef<ReversePromptRunner | null>(null);
  if (!runnerRef.current) {
    runnerRef.current = new ReversePromptRunner({
      request: (body, opts) => api.aiPromptReverse(body, opts),
      localize: (key) => tRef.current(key),
    });
  }
  const runner = runnerRef.current;
  const state = React.useSyncExternalStore(runner.subscribe, runner.getState, runner.getState);

  React.useEffect(() => () => { runner.cancel(); }, [runner]);

  return {
    busy: state.busy,
    result: state.result,
    via: state.via,
    problem: state.problem,
    problemDetail: state.problemDetail,
    problemCode: state.problemCode,
    run: (imageRef: string | string[] | null | undefined, projectId?: string) => runner.run(imageRef, projectId),
    cancel: () => runner.cancel(),
    reset: () => runner.reset(),
  };
}

export interface ReversePromptButtonProps {
  /** 默认参考图（兼容旧调用）；imageChoices 里有多张时以选择器选中的为准 */
  imageRef?: string | null;
  /** 该节点连入的全部图片参考路径：多于 1 张时渲染下拉选择，绝不静默只取 inputs.find 第一张 */
  imageChoices?: string[];
  projectId?: string;
  /** 当前输入框文本：反推填入前记下它，填入后提供「撤销填入」 */
  text?: string;
  onApply: (text: string) => void;
  disabled?: boolean;
  /** canvas 用画布浮动面板配色；default 用普通面板配色 */
  variant?: 'default' | 'canvas';
}

/** 嵌在生成输入框旁的紧凑反推按钮：选参考图 → 反推填入（可撤销）→ 可取消，失败按错误码本地化提示。 */
export function ReversePromptButton({ imageRef, imageChoices, projectId, text = '', onApply, disabled = false, variant = 'default' }: ReversePromptButtonProps) {
  const t = useT();
  const reverse = useReversePrompt();
  const [chosen, setChosen] = React.useState<string | null>(imageRef ?? null);
  const [undoText, setUndoText] = React.useState<string | null>(null);

  const choices = imageChoices?.length ? imageChoices : imageInputPaths(imageRef ? [{ path: imageRef, media: 'image' }] : []);
  const activeRef = pickImageRef(choices, chosen ?? imageRef);

  React.useEffect(() => { setChosen(imageRef ?? null); }, [imageRef]);
  React.useEffect(() => { setUndoText(null); }, [projectId]);

  const btn = variant === 'canvas'
    ? 'nodrag flex h-7 items-center gap-1 rounded-[8px] bg-[var(--cv-chip)] px-2 text-[12px] text-[var(--cv-ink-2)] transition hover:bg-[var(--cv-float-hover)] hover:text-[var(--cv-ink)] disabled:pointer-events-none disabled:opacity-40'
    : 'inline-flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-50';
  const errText = variant === 'canvas' ? 'text-[12px] leading-snug text-red-400' : 'text-[11px] leading-snug text-[var(--err)]';

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      {choices.length > 1 ? (
        <select
          data-reverse-ref-select=""
          className="nodrag h-7 max-w-[120px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-panel)] px-1 text-[11.5px] text-[var(--text)]"
          value={activeRef ?? ''}
          title={t('canvas.actions.reversePickRef')}
          aria-label={t('canvas.actions.reversePickRef')}
          disabled={disabled || reverse.busy}
          onChange={(e) => setChosen(e.target.value)}
        >
          {choices.map((path, index) => (
            <option key={path} value={path}>{`${index + 1} · ${path.split('/').pop() || path}`}</option>
          ))}
        </select>
      ) : null}
      <button
        type="button"
        data-reverse-fill=""
        disabled={disabled || !activeRef || reverse.busy}
        title={activeRef ? t('canvas.actions.reversePromptHint') : t('canvas.actions.reversePromptNeedImage')}
        onClick={() => {
          void reverse.run(activeRef, projectId).then((next) => {
            if (!next) return;
            setUndoText(text);
            onApply(next);
          });
        }}
        className={btn}
      >
        {reverse.busy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}
        {reverse.busy ? t('promptOptimizer.running') : t('canvas.actions.reversePrompt')}
      </button>
      {reverse.busy ? (
        <button type="button" data-reverse-cancel="" onClick={() => reverse.cancel()} className={btn} title={t('canvas.actions.cancel')}>
          <X size={12} />
          <span>{t('canvas.actions.cancel')}</span>
        </button>
      ) : null}
      {undoText !== null && !reverse.busy ? (
        <button
          type="button"
          data-reverse-undo=""
          onClick={() => { onApply(undoText); setUndoText(null); }}
          title={t('canvas.actions.reverseUndo')}
          className={btn}
        >
          <Undo2 size={12} />
          <span>{t('canvas.actions.reverseUndo')}</span>
        </button>
      ) : null}
      {reverse.problem ? <span data-reverse-problem="" title={reverse.problemDetail || undefined} className={`max-w-[280px] ${errText}`}>{reverse.problem}</span> : null}
    </span>
  );
}
