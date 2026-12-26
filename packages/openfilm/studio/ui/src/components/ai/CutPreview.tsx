/**
 * 切点预览（C28，方案一 组 F）：检测出来的切点摆在这里，可以去掉几个、自己添几个，
 * 然后「应用 N 个切点」——应用走的是时间线自己的 split（服务端 studio/server/ai/cuts.mjs 的 apply）。
 *
 * 切点是**素材自己的时间**（秒，从这个文件的 0 起算）：这里显示的就是它，不换算到时间线上 ——
 * 落在时间线的哪一段上，是服务端按那个片段的 trim 找的。
 */
import React from 'react';
import { Scissors, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import type { CutPreview } from '@/api';

export function CutPreview({
  preview,
  cuts,
  onChange,
  onApply,
  busy = false,
  error = null,
}: {
  /** what the server answered (null: not asked yet) */
  preview: CutPreview | null;
  /** the cut points as they are now: the ones found, minus the ones taken away, plus the ones added by hand */
  cuts: number[];
  /** the list changed */
  onChange: (cuts: number[]) => void;
  /** cut the timeline at these points */
  onApply: () => void;
  busy?: boolean;
  error?: string | null;
}) {
  const t = useT();
  const [added, setAdded] = React.useState('');
  const found = preview?.cuts ?? [];
  const sorted = [...cuts].sort((a, b) => a - b);
  const source = (at: number) => found.find((one) => Math.abs(one.at - at) < 0.001)?.source ?? 'manual';
  /* 每种来源各几个：一排小标签就说完，不再把引擎名和毫秒数摊在面板上（那是排查时才要的东西，放进悬停提示） */
  const perSource = (['scene', 'silence', 'beat', 'bar', 'manual'] as const)
    .map((name) => ({ name, count: sorted.filter((at) => source(at) === name).length }))
    .filter((one) => one.count > 0);
  const diagnostics = preview ? `${preview.engine} · ${Math.round(preview.elapsedMs)} ms · ${found.length}` : '';
  const take = (at: number) => onChange(cuts.filter((one) => Math.abs(one - at) > 0.001));
  const add = () => {
    const at = Number(added);
    if (!Number.isFinite(at) || at <= 0) return;
    onChange([...cuts, Math.round(at * 1000) / 1000]);
    setAdded('');
  };
  return (
    <div className="flex flex-col gap-1.5" data-ai-cut-preview="">
      {preview ? (
        <div className="flex flex-wrap items-center gap-1" data-ai-cut-summary="">
          <span className="text-[12px] text-[var(--text-muted)]">{t('ai.cuts.found')} {found.length}</span>
          {perSource.map((one) => (
            <span key={one.name} data-ai-cut-count={one.name}
              className="rounded-[6px] bg-[var(--bg-field)] px-1.5 py-[1px] text-[11px] text-[var(--text-muted)]">
              {t(`ai.cuts.source.${one.name}`)} {one.count}
            </span>
          ))}
          <span title={diagnostics} data-ai-cut-diagnostics=""
            className="ml-auto shrink-0 cursor-help text-[11px] text-[var(--text-faint)]">
            {t('ai.cuts.details')}
          </span>
        </div>
      ) : null}
      <ul className="flex flex-col gap-0.5" data-ai-cut-list="">
        {sorted.map((at) => (
          <li key={at} className="flex items-center gap-1 text-[12px] text-[var(--text-muted)]" data-ai-cut={at}>
            <span className="w-14 shrink-0 tabular-nums text-[var(--text)]">{at.toFixed(2)}s</span>
            <span className="shrink-0 text-[var(--text-faint)]">{t(`ai.cuts.source.${source(at)}`)}</span>
            <button
              type="button"
              aria-label={t('ai.cuts.remove')}
              onClick={() => take(at)}
              data-ai-cut-remove={at}
              className="ml-auto shrink-0 rounded-[6px] p-0.5 text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--err)]"
            >
              <Trash2 size={11} />
            </button>
          </li>
        ))}
      </ul>
      {!sorted.length ? <p className="text-[12px] text-[var(--text-faint)]">{t('ai.cuts.none')}</p> : null}
      <div className="flex items-center gap-1">
        <input
          type="number"
          step="0.01"
          min="0"
          value={added}
          onChange={(event) => setAdded(event.target.value)}
          placeholder={t('ai.cuts.addAt')}
          data-ai-cut-add=""
          className="h-[24px] w-24 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-1.5 text-[12px] text-[var(--text)] outline-none focus:border-[var(--border-strong)]"
        />
        <button
          type="button"
          onClick={add}
          disabled={busy}
          data-ai-cut-add-do=""
          className="h-[24px] rounded-[6px] border border-[var(--border)] px-1.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50"
        >
          {t('ai.cuts.add')}
        </button>
      </div>
      {error ? <p className="text-[12px] text-[var(--err)]" data-ai-cut-error="">{error}</p> : null}
      <button
        type="button"
        onClick={onApply}
        disabled={busy || !sorted.length}
        data-ai-cut-apply=""
        className="flex h-[26px] self-start items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] px-2 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
      >
        <Scissors size={12} />
        {busy ? t('ai.cuts.applying') : `${t('ai.cuts.apply')} (${sorted.length})`}
      </button>
    </div>
  );
}
