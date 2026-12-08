/**
 * The 导出 popover (SPEC §4.7): the container, the sample rate, whether the whole clip or the marked part goes,
 * and the loudness it is brought to. Several picked clips export as `名称_序号` files.
 */
import { useT } from '@/i18n';

const FIELD = 'w-full rounded-md bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'mb-1 block text-[11.5px] font-medium text-[var(--text-faint)]';

export const EXPORT_FORMATS = ['wav24', 'wav16', 'mp3', 'flac'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const EXPORT_RATES = [44100, 48000] as const;
export type ExportRate = (typeof EXPORT_RATES)[number];
export const EXPORT_LOUDNESS = [-14, -16] as const;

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
}

/** The file name a clip's export gets: on its own, its name; among several, its name and its place. */
export function exportFileName(name: string, index: number, count: number, format: ExportFormat): string {
  const ext = format === 'wav24' || format === 'wav16' ? 'wav' : format;
  const base = name.replace(/\.[^.]+$/, '') || 'audio';
  const serial = count > 1 ? `_${index + 1}` : '';
  return `${base}${serial}.${ext}`;
}

export function ExportPopover({
  format, rate, scope, loudness, count, onChange, onConfirm, onCancel, busy,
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
        <span className={LABEL}>{t('audioNode.export.format')}</span>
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
        <legend className={LABEL}>{t('audioNode.export.scope')}</legend>
        {(['all', 'selection'] as const).map((one) => (
          <label key={one} className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
            <input type="radio" name="audio-export-scope" checked={scope === one} onChange={() => onChange({ scope: one })} className="accent-[var(--accent)]" />
            <span>{t(`audioNode.export.scope.${one}`)}</span>
          </label>
        ))}
      </fieldset>

      <fieldset className="mt-2">
        <legend className={LABEL}>{t('audioNode.export.loudness')}</legend>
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

      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-md px-2 py-1 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
          {t('audioNode.cancel')}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50"
        >
          {t('audioNode.export.start')}
        </button>
      </div>
    </div>
  );
}
