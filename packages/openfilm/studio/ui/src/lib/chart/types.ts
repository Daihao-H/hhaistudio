/**
 * Chart clips as the editor's UI sees them: the spec's own types (src/chart-spec, shared with the runtime page and
 * the tests) and the few the panels add — the templates the drawer offers, and a clip's chart read back from its
 * film.html attrs.
 */
import { CHART_KINDS_FIRST, defaultChartSpec, chartClipAttrs, readChartClipAttrs, CHART_ATTR } from '../../../../../src/chart-spec.mjs';
import type {
  ChartAnimation,
  ChartAnimationProgress,
  ChartAxes,
  ChartClipType,
  ChartDataset,
  ChartLegend,
  ChartNumberFormat,
  ChartSpec,
  ChartStyle,
} from '../../../../../src/chart-spec.d.mts';

export type {
  ChartAnimation,
  ChartAnimationProgress,
  ChartAxes,
  ChartClipType,
  ChartDataset,
  ChartLegend,
  ChartNumberFormat,
  ChartSpec,
  ChartStyle,
};

/** The types the first version makes. */
export const CHART_KINDS = CHART_KINDS_FIRST;

/** What a chart clip carries its spec by, on film.html's clip element. */
export const CHART_CLIP_ATTR = CHART_ATTR;

/** A chart clip's spec read back from its attrs, or null when the clip is not one. */
export function chartSpecOf(attrs: Record<string, string> | null | undefined): { spec: ChartSpec; problems: string[] } | null {
  const read = readChartClipAttrs(attrs);
  return read.spec ? { spec: read.spec, problems: read.problems } : null;
}

/** The attrs a clip carries a chart template by: the template's spec as it comes, ready for `insert`. */
export function chartAttrsFor(templateId: string, spec: ChartSpec = defaultChartSpec(kindOfTemplate(templateId))): Record<string, string> {
  return chartClipAttrs({ ...spec, templateId, editable: true });
}

function kindOfTemplate(templateId: string): ChartClipType {
  /* the template's id ends in its kind (`charts/bar`); anything else reads as the default chart */
  const kind = templateId.split('/').pop() ?? '';
  return (CHART_KINDS as readonly string[]).includes(kind) ? kind as ChartClipType : 'bar';
}

/** How many elements take part in a chart's animation (its categories, series or segments, by kind). */
export function chartItemCount(spec: ChartSpec): number {
  if (spec.kind === 'counter' || spec.kind === 'progress') return 1;
  if (spec.kind === 'pie' || spec.kind === 'donut') return spec.dataset.series[0]?.values.length ?? 0;
  if (spec.kind === 'line') return spec.dataset.series.length;
  return spec.dataset.labels.length;
}
