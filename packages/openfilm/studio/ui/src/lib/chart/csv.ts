/** CSV in and out of the data table: a file the person picks, or a download of what the table holds now. */
import { csvToChartDataset, chartDatasetToCsv } from '../../../../../src/chart-spec.mjs';
import type { ChartDataset } from './types.ts';

/** A picked file's text as a dataset (the parsing itself is the spec's own, shared with the tests). */
export async function readCsvFile(file: File): Promise<{ dataset: ChartDataset | null; problems: string[] }> {
  let text = '';
  try {
    text = await file.text();
  } catch {
    return { dataset: null, problems: ['the file could not be read.'] };
  }
  return csvToChartDataset(text);
}

/** A dataset as a download named `name.csv`; a browser-only helper (the panels call it from a click). */
export function downloadCsv(dataset: ChartDataset, name = 'chart-data'): void {
  const csv = chartDatasetToCsv(dataset);
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60) || 'chart-data'}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** A dataset as CSV text (what a copy-to-clipboard pastes). */
export const csvTextOf = (dataset: ChartDataset): string => chartDatasetToCsv(dataset);
