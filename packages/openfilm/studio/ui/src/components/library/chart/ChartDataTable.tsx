/** The chart's data as a table: the labels down the side, a column a series, CSV in and out. */
import React from 'react';
import type { ChartSpec } from '@/lib/chart/types';
import { CHART_LIMITS } from '../../../../../../src/chart-spec.mjs';
import { readCsvFile, downloadCsv } from '@/lib/chart/csv';
import { useT } from '@/i18n';

const small = 'h-[26px] min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none';

export function ChartDataTable({ spec, onChange, disabled }: { spec: ChartSpec; onChange: (next: ChartSpec) => void; disabled?: boolean }) {
  const t = useT();
  const file = React.useRef<HTMLInputElement | null>(null);
  const labels = spec.dataset.labels;
  const series = spec.dataset.series;

  const set = (dataset: ChartSpec['dataset']) => onChange({ ...spec, dataset });
  const setLabel = (i: number, value: string) => set({ ...spec.dataset, labels: labels.map((l, at) => (at === i ? value : l)) });
  const setValue = (si: number, i: number, raw: string) => {
    const n = Number(raw.replace(/,/g, '').trim());
    set({ ...spec.dataset, series: series.map((s, at) => (at === si ? { ...s, values: s.values.map((v, vi) => (vi === i ? (Number.isFinite(n) ? n : 0) : v) ) } : s)) });
  };
  const setName = (si: number, value: string) => set({ ...spec.dataset, series: series.map((s, at) => (at === si ? { ...s, name: value } : s)) });
  const setSeriesColor = (si: number, color: string) => set({ ...spec.dataset, series: series.map((s, at) => (at === si ? { ...s, ...(color ? { color } : { color: undefined }) } : s)) });
  const addRow = () => {
    if (labels.length >= CHART_LIMITS.categories) return;
    set({
      labels: [...labels, `Category ${labels.length + 1}`],
      series: series.map((s) => ({ ...s, values: [...s.values, 0] })),
    });
  };
  const removeRow = (i: number) => {
    if (labels.length <= 1) return;
    set({ labels: labels.filter((_, at) => at !== i), series: series.map((s) => ({ ...s, values: s.values.filter((_, at) => at !== i) })) });
  };
  const addSeries = () => {
    if (series.length >= CHART_LIMITS.series) return;
    set({ ...spec.dataset, series: [...series, { id: `s${series.length + 1}`, name: `Series ${series.length + 1}`, values: labels.map(() => 0) }] });
  };
  const removeSeries = (si: number) => {
    if (series.length <= 1) return;
    set({ ...spec.dataset, series: series.filter((_, at) => at !== si) });
  };
  const onCsv = async (picked: File | null) => {
    if (!picked) return;
    const { dataset } = await readCsvFile(picked);
    if (dataset) onChange({ ...spec, dataset });
  };
  const seg = spec.kind === 'pie' || spec.kind === 'donut';

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-y-1 text-[11px]">
          <thead>
            <tr>
              <th className="w-6" />
              <th className="px-1 text-left font-medium text-[var(--text-muted)]">{t('chart.data.labels')}</th>
              {series.map((s, si) => (
                <th key={s.id} className="min-w-[86px] px-1">
                  <div className="flex items-center gap-1">
                    <input
                      className={`${small} h-6 flex-none font-medium`}
                      value={s.name}
                      disabled={disabled}
                      onChange={(e) => setName(si, e.target.value)}
                      aria-label={t('chart.data.seriesName')}
                    />
                    {!disabled && series.length > 1
                      ? <button type="button" title={t('chart.data.removeSeries')} onClick={() => removeSeries(si)} className="text-[var(--text-muted)] hover:text-[var(--text)]">×</button>
                      : null}
                  </div>
                </th>
              ))}
              {series.length < CHART_LIMITS.series && !disabled
                ? <th className="w-7"><button type="button" title={t('chart.data.addSeries')} onClick={addSeries} className="h-5 w-5 rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">+</button></th>
                : <th className="w-7" />}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, i) => (
              <tr key={i}>
                <td className="text-center text-[10px] tabular-nums text-[var(--text-muted)]">{i + 1}</td>
                <td className="px-1">
                  <input className={small} value={label} disabled={disabled} onChange={(e) => setLabel(i, e.target.value)} aria-label={`${t('chart.data.labels')} ${i + 1}`} />
                </td>
                {series.map((s, si) => (
                  <td key={s.id} className="px-1">
                    <input
                      className={`${small} tabular-nums`}
                      value={String(s.values[i] ?? 0)}
                      disabled={disabled}
                      inputMode="decimal"
                      onChange={(e) => setValue(si, i, e.target.value)}
                      aria-label={`${s.name} ${label}`}
                    />
                  </td>
                ))}
                <td className="w-7 text-center">
                  {!disabled && labels.length > 1
                    ? <button type="button" title={t('chart.data.removeRow')} onClick={() => removeRow(i)} className="text-[var(--text-muted)] hover:text-[var(--text)]">×</button>
                    : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={addRow} className="h-6 rounded-[6px] px-2 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('chart.data.addRow')}</button>
          <button type="button" onClick={() => file.current?.click()} className="h-6 rounded-[6px] px-2 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('chart.data.importCsv')}</button>
          <button type="button" onClick={() => downloadCsv(spec.dataset)} className="h-6 rounded-[6px] px-2 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('chart.data.exportCsv')}</button>
          <input
            ref={file}
            type="file"
            accept=".csv,.txt,text/csv"
            className="hidden"
            onChange={(e) => { void onCsv(e.target.files?.[0] ?? null); e.target.value = ''; }}
          />
          <span className="min-w-0 flex-1 truncate text-right text-[10px] text-[var(--text-muted)]">{t('chart.data.hint')}</span>
        </div>
      ) : null}
      {seg && !disabled ? <div className="text-[10px] text-[var(--text-muted)]">{t('chart.data.roundHint')}</div> : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-[var(--text-muted)]">{t('chart.data.seriesColors')}</span>
        {series.map((s, si) => (
          <label key={s.id} className="flex items-center gap-1">
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}/.test(s.color ?? '') ? (s.color as string).slice(0, 7) : seriesColorOf(spec, si)}
              disabled={disabled}
              onChange={(e) => setSeriesColor(si, e.target.value)}
              className="h-5 w-5 cursor-pointer rounded-[6px] border border-[var(--border)] bg-transparent p-0"
              aria-label={`${s.name} ${t('chart.data.seriesColors')}`}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function seriesColorOf(spec: ChartSpec, index: number): string {
  const palette = spec.style.palette.length ? spec.style.palette : ['#38bdf8'];
  return palette[index % palette.length];
}
