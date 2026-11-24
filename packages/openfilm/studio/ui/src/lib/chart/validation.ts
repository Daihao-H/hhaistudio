/** What the panels check before a change is written: the spec's own cleaning, asked for what it would say. */
import { cleanChartSpec, CHART_LIMITS } from '../../../../../src/chart-spec.mjs';
import type { ChartSpec } from './types.ts';

/** The problems a spec as it stands would be cleaned of (empty when the panels may write it as it is). */
export const problemsOf = (spec: ChartSpec): string[] => cleanChartSpec(spec).problems;

/** The limits the table honors, said where the panel reads them (§11.3). */
export const CHART_LIMITS_OF = CHART_LIMITS;

/** Whether a dataset is empty of everything but its defaults: the panels start from one. */
export function isBlankDataset(spec: ChartSpec): boolean {
  const values = spec.dataset.series.flatMap((s) => s.values);
  return values.every((v) => v === 0) && spec.dataset.labels.every((l, i) => l === `Category ${i + 1}`);
}
