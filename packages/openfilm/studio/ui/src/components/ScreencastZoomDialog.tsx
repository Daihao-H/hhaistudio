/**
 * 镜头段（录屏的自动推拉）在剪辑器里直接改：每一段的起止（源秒）、焦点（画面百分比）、倍率。
 *
 * 为什么要有这一页：录制时软件按鼠标位置切了几段推拉，"套用镜头跟随"把它们一次写成关键帧之后就只剩一串
 * 关键帧了 —— 想"这一段再推近一点""焦点偏到左边那个人"就得在曲线里逐个搬。这一页给的就是段本身：
 * 改完一次写回，覆盖页从录屏片段的 transform 上读镜头（`screencast-overlay` 的 `cameraAt`），光标与框一起跟上。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import type { ZoomRow } from '@/lib/screencast-zoom';

export function ScreencastZoomDialog({ open, rows, durationS, onApply, onCancel }: {
  open: boolean;
  rows: ZoomRow[];
  /** 源片子的长度（秒），只用来给输入框一个合理的上限与"加一段"的默认值。 */
  durationS: number;
  onApply: (rows: ZoomRow[]) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = React.useState<ZoomRow[]>(rows);
  /* 每次打开都从当前工程里的段开始（取消过的草稿不留到下一次） */
  React.useEffect(() => { if (open) setDraft(rows.map((one) => ({ ...one }))); }, [open, rows]);
  React.useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, onCancel]);
  if (!open) return null;

  const limit = Math.max(0.1, durationS || 0);
  const patch = (index: number, next: Partial<ZoomRow>) => setDraft((old) => old.map((one, i) => (i === index ? { ...one, ...next } : one)));
  const remove = (index: number) => setDraft((old) => old.filter((_, i) => i !== index));
  const add = () => setDraft((old) => {
    const last = old[old.length - 1];
    const from = last ? Math.min(limit, last.toS) : 0;
    const to = Math.min(limit, from + 2);
    return [...old, { fromS: round(from), toS: round(Math.max(to, from + 0.2)), x: last?.x ?? 0.5, y: last?.y ?? 0.5, zoom: last?.zoom ?? 1.32 }];
  });
  /* 起止一改就按顺序理一遍：反过来或重叠的段按前一段的结束收一下，至少留 0.2 秒 */
  const tidy = (index: number, next: Partial<ZoomRow>) => {
    const merged = { ...draft[index], ...next };
    const from = Math.max(0, Math.min(limit, Number(merged.fromS) || 0));
    const to = Math.max(from + 0.2, Math.min(limit, Number(merged.toS) || 0));
    patch(index, { fromS: round(from), toS: round(to) });
  };

  return createPortal(
    <div data-screencast-zoom-backdrop className="fixed inset-0 z-[330] flex items-center justify-center bg-black/40"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('timeline.zoomDialog.title')} data-screencast-zoom-dialog
        className="w-[min(680px,calc(100vw-32px))] rounded-[10px] border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-2xl">
        <h2 className="text-[14px] font-semibold text-[var(--text)]">{t('timeline.zoomDialog.title')}</h2>
        <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-muted)]">{t('timeline.zoomDialog.hint')}</p>

        <div className="mt-3 max-h-[min(46vh,360px)] overflow-auto">
          {draft.length ? (
            <table className="w-full border-separate border-spacing-y-1 text-[12px]">
              <thead>
                <tr className="text-[11px] text-[var(--text-faint)]">
                  <th className="w-[26px] font-normal" />
                  <th className="px-1 text-left font-normal">{t('timeline.zoomDialog.from')}</th>
                  <th className="px-1 text-left font-normal">{t('timeline.zoomDialog.to')}</th>
                  <th className="px-1 text-left font-normal">{t('timeline.zoomDialog.focusX')}</th>
                  <th className="px-1 text-left font-normal">{t('timeline.zoomDialog.focusY')}</th>
                  <th className="px-1 text-left font-normal">{t('timeline.zoomDialog.zoom')}</th>
                  <th className="w-[52px] font-normal" />
                </tr>
              </thead>
              <tbody>
                {draft.map((row, index) => (
                  <tr key={index} data-screencast-zoom-row={index}>
                    <td className="text-[11px] text-[var(--text-faint)]">{index + 1}</td>
                    <td className="px-1">
                      <Num value={row.fromS} step={0.1} min={0} max={limit} onCommit={(v) => tidy(index, { fromS: v })} testId={`zoom-from-${index}`} />
                    </td>
                    <td className="px-1">
                      <Num value={row.toS} step={0.1} min={0} max={limit} onCommit={(v) => tidy(index, { toS: v })} testId={`zoom-to-${index}`} />
                    </td>
                    <td className="px-1">
                      <Num value={Math.round(row.x * 100)} step={1} min={0} max={100} suffix="%"
                        onCommit={(v) => patch(index, { x: Math.min(1, Math.max(0, v / 100)) })} testId={`zoom-x-${index}`} />
                    </td>
                    <td className="px-1">
                      <Num value={Math.round(row.y * 100)} step={1} min={0} max={100} suffix="%"
                        onCommit={(v) => patch(index, { y: Math.min(1, Math.max(0, v / 100)) })} testId={`zoom-y-${index}`} />
                    </td>
                    <td className="px-1">
                      <Num value={row.zoom} step={0.01} min={1} max={3}
                        onCommit={(v) => patch(index, { zoom: Math.min(3, Math.max(1, v)) })} testId={`zoom-factor-${index}`} />
                    </td>
                    <td>
                      <button type="button" onClick={() => remove(index)} data-screencast-zoom-remove={index}
                        className="rounded-[6px] px-2 py-1 text-[11.5px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
                        {t('timeline.zoomDialog.remove')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="rounded-[8px] border border-dashed border-[var(--border)] px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">
              {t('timeline.zoomDialog.empty')}
            </p>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between">
          <button type="button" onClick={add} data-screencast-zoom-add
            className="rounded-[7px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-1.5 text-[12px] text-[var(--text)] outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
            {t('timeline.zoomDialog.add')}
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onCancel} data-screencast-zoom-cancel
              className="rounded-[7px] px-3 py-1.5 text-[12.5px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
              {t('timeline.zoomDialog.cancel')}
            </button>
            <button type="button" onClick={() => onApply(draft)} data-screencast-zoom-apply
              className="rounded-[7px] bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--accent-text,white)] outline-none transition hover:brightness-110 focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
              {t('timeline.zoomDialog.apply')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const round = (v: number) => Math.round(v * 100) / 100;

/** 一个数字输入：边打边改草稿，失焦时按上下限收一遍（键盘敲到一半不会把值弹回去）。 */
function Num({ value, step, min, max, suffix, onCommit, testId }: {
  value: number;
  step: number;
  min: number;
  max: number;
  suffix?: string;
  onCommit: (value: number) => void;
  testId: string;
}) {
  const [text, setText] = React.useState(String(value));
  React.useEffect(() => { setText(String(value)); }, [value]);
  const commit = () => {
    const parsed = Number.parseFloat(text);
    if (!Number.isFinite(parsed)) { setText(String(value)); return; }
    const clamped = Math.min(max, Math.max(min, parsed));
    setText(String(round(clamped)));
    onCommit(clamped);
  };
  return (
    <span className="inline-flex items-center gap-0.5">
      <input data-screencast-zoom-input={testId} type="number" inputMode="decimal" value={text} step={step} min={min} max={max}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }}
        className="w-[64px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1 text-[12px] text-[var(--text)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]" />
      {suffix ? <span className="text-[11px] text-[var(--text-faint)]">{suffix}</span> : null}
    </span>
  );
}
