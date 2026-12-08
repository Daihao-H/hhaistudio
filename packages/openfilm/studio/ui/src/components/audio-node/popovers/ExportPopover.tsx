/**
 * The 导出 popover (SPEC §4.7): the container, the sample rate, whether the whole clip or the marked part goes,
 * and the loudness it is brought to. Several picked clips export as `名称_序号` files.
 */
import { useT } from '@/i18n';
import {
  EXPORT_FORMATS, EXPORT_LOUDNESS, EXPORT_RATES, exportFileName, exportFileNames,
  type ExportFormat, type ExportRate,
} from '../../../lib/audio-node/audio-export.ts';

const FIELD = 'w-full rounded-md bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'mb-1 block text-[11.5px] font-medium text-[var(--text-faint)]';

export { EXPORT_FORMATS, EXPORT_RATES, EXPORT_LOUDNESS, exportFileName, exportFileNames };
export type { ExportFormat, ExportRate };

export interface ExportPopoverProps {
  format: ExportFormat;
  rate: ExportRate;
  /** The whole clip, or only what is marked. */
  scope: 'all' | 'selection';
  /** null: leave the loudness as it is. */
  loudness: -14 | -16 | null;
  /** How many clips are going out; more than one is named 名称_序号. */
  count: number;
  onChange(patch: { format?: ExportFormat; rate?: ExportRate; scope?: 'all' | 'selection'; loudness?: -14 | -16 | null }): void;
  onConfirm(): void;
  onCancel(): void;
  busy?: boolean;
  /**
   * Set while the capability behind this popover is not wired: the note is shown and the start button does
   * nothing, rather than closing the popover and quietly throwing the choices away.
   */
  notWired?: string;
}

export function ExportPopover({
  format, rate, scope, loudness, count, onChange, onConfirm, onCancel, busy, notWired,
}: ExportPopoverProps) {
  const t = useT();
  return (
    <div
      role="dialog"
      aria-label={t('audioNode.action.export')}
      className="w-[264px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] p-3 shadow-[var(--shadow-lg)]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <label className="block">
        <span className={LABEL}>{t('audioNode.export.formatLabel')}</span>
        <select value={format} onChange={(e) => onChange({ format: e.target.value as ExportFormat })} className={FIELD}>
          {EXPORT_FORMATS.map((one) => (
            <option key={one} value={one}>{t(`audioNode.export.format.${one}`)}</option>
          ))}
        </select>
      </label>

      <label className="mt-2 block">
        <span className={LABEL}>{t('audioNode.export.rate')}</span>
        <select value={rate} onChange={(e) => onChange({ rate: Number(e.target.value) as ExportRate })} className={FIELD}>
          {EXPORT_RATES.map((one) => <option key={one} value={one}>{one} Hz</option>)}
        </select>
      </label>

      <fieldset className="mt-2">
        <legend className={LABEL}>{t('audioNode.export.scopeLabel')}</legend>
        {(['all', 'selection'] as const).map((one) => (
          <label key={one} className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
            <input type="radio" name="audio-export-scope" checked={scope === one} onChange={() => onChange({ scope: one })} className="accent-[var(--accent)]" />
            <span>{t(`audioNode.export.scope.${one}`)}</span>
          </label>
        ))}
      </fieldset>

      <fieldset className="mt-2">
        <legend className={LABEL}>{t('audioNode.export.loudnessLabel')}</legend>
        <label className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
          <input type="radio" name="audio-export-loudness" checked={loudness === null} onChange={() => onChange({ loudness: null })} className="accent-[var(--accent)]" />
          <span>{t('audioNode.export.loudness.none')}</span>
        </label>
        {EXPORT_LOUDNESS.map((one) => (
          <label key={one} className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
            <input type="radio" name="audio-export-loudness" checked={loudness === one} onChange={() => onChange({ loudness: one })} className="accent-[var(--accent)]" />
            <span>{one} LUFS</span>
          </label>
        ))}
      </fieldset>

      {count > 1 ? (
        <p className="mt-2 text-[11.5px] text-[var(--text-muted)]">
          {t('audioNode.export.batch').replace('{n}', String(count))}
        </p>
      ) : null}

      {notWired ? (
        <p role="status" className="mt-2 rounded-md bg-[var(--warn)]/10 px-2 py-1.5 text-[11.5px] text-[var(--warn)]">
          {notWired}
        </p>
      ) : null}

      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-md px-2 py-1 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
          {t('audioNode.cancel')}
        </button>
        <button
          type="button"
          onClick={() => { if (!notWired) onConfirm(); }}
          disabled={busy}
          aria-disabled={notWired ? true : undefined}
          title={notWired}
          className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          {t('audioNode.export.start')}
        </button>
      </div>
    </div>
  );
}
