/**
 * The choice a clip with a volume curve needs before "lower by 3 dB" (AI-00): shift the whole curve, or adjust only
 * the static base under it. The original curve is kept in both cases.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';

export function GainCurveDialog({ open, clipCount, onShift, onBase, onCancel }: {
  open: boolean;
  clipCount: number;
  onShift: () => void;
  onBase: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  React.useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, onCancel]);
  if (!open) return null;
  return createPortal(
    <div data-gain-curve-backdrop className="fixed inset-0 z-[330] flex items-center justify-center bg-black/40"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('editCommand.curveTitle')} data-gain-curve-dialog
        className="w-[min(520px,calc(100vw-32px))] rounded-[10px] border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-2xl">
        <h2 className="text-[14px] font-semibold text-[var(--text)]">{t('editCommand.curveTitle')}</h2>
        <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
          {t('editCommand.curveExplain').replace('{n}', String(clipCount))}
        </p>
        <div className="mt-4 flex flex-col gap-2">
          <button type="button" data-gain-curve-shift onClick={onShift}
            className="rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-3 py-2.5 text-left outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
            <span className="block text-[13px] text-[var(--text)]">{t('editCommand.curveShift')}</span>
            <span className="mt-0.5 block text-[11.5px] text-[var(--text-muted)]">{t('editCommand.curveShiftNote')}</span>
          </button>
          <button type="button" data-gain-curve-base onClick={onBase}
            className="rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-3 py-2.5 text-left outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
            <span className="block text-[13px] text-[var(--text)]">{t('editCommand.curveBase')}</span>
            <span className="mt-0.5 block text-[11.5px] text-[var(--text-muted)]">{t('editCommand.curveBaseNote')}</span>
          </button>
        </div>
        <div className="mt-4 flex justify-end">
          <button type="button" data-gain-curve-cancel onClick={onCancel}
            className="rounded-[7px] px-3 py-1.5 text-[12.5px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
            {t('editCommand.cancel')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
