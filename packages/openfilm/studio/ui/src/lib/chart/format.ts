/** How the panels and the previews say a value: the spec's own formatter, and a sample of it. */
export { formatChartNumber } from '../../../../../src/chart-spec.mjs';
import { formatChartNumber } from '../../../../../src/chart-spec.mjs';
import type { ChartNumberFormat, ChartSpec } from './types.ts';

/** The words a chart's first series' biggest value takes, as a preview of the format (the format panel's sample). */
export function formatSampleOf(spec: ChartSpec): string {
  const values = spec.dataset.series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
  const biggest = values.length ? Math.max(...values.map(Math.abs)) : 0;
  return formatChartNumber(biggest, spec.format as ChartNumberFormat);
}
