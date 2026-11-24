/**
 * A chart clip's attrs, read and written: the spec's JSON on `data-chart`, its kind on `data-chart-kind`, and
 * whether it may still be edited on `data-chart-editable`. The panels change a chart by writing the clip's attrs
 * whole (the op `set` with field `attrs`), keeping the attrs that are not the chart's as they were.
 */
import { CHART_ATTR, chartClipAttrs, readChartClipAttrs } from '../../../../../src/chart-spec.mjs';
import type { ChartSpec } from './types.ts';

/** Whether a clip row carries a chart at all. */
export const isChartClipRow = (row: { attrs?: Record<string, string> | null } | null | undefined): boolean =>
  Boolean(row?.attrs?.[CHART_ATTR.spec]);

/** Whether a clip's src is the chart runtime page the library brings in (`saved/openfilm/charts-…/chart.html`). */
export const isChartClipSrc = (src: string | null | undefined): boolean =>
  /^saved\/openfilm\/charts-[^/]+\/chart\.html(?:#|$)/.test(src ?? '');

/**
 * The spec a clip's attrs hold (null when the clip is not a chart, or its JSON is broken — the panel then shows
 * the problems instead of the table).
 */
export function chartOf(row: { attrs?: Record<string, string> | null } | null | undefined): { spec: ChartSpec; problems: string[] } | null {
  if (!isChartClipRow(row)) return null;
  const read = readChartClipAttrs(row?.attrs);
  return read.spec ? { spec: read.spec, problems: read.problems } : null;
}

/** A clip's attrs with the chart's keys replaced and the rest (alt, title, aria-…) kept as they were. */
export function withChartAttrs(attrs: Record<string, string> | null | undefined, spec: ChartSpec): Record<string, string> {
  return { ...(attrs ?? {}), ...chartClipAttrs(spec) };
}

const CHART_KEYS: readonly string[] = [CHART_ATTR.spec, CHART_ATTR.kind, CHART_ATTR.editable];

/** A clip's attrs with the chart's keys taken off (a chart turned back into a plain page). */
export function withoutChartAttrs(attrs: Record<string, string> | null | undefined): Record<string, string> | undefined {
  const rest = Object.fromEntries(Object.entries(attrs ?? {}).filter(([k]) => !CHART_KEYS.includes(k)));
  return Object.keys(rest).length ? rest : undefined;
}

/** The op that writes a chart's attrs onto a clip (the panels' one write). */
export const chartAttrsOp = (clipId: string, attrs: Record<string, string>): { op: 'set'; clip: string; field: string; value: Record<string, string> } => ({ op: 'set', clip: clipId, field: 'attrs', value: attrs });

/** The attrs a drag's chartSpec JSON carries (guarded: a drag from elsewhere that says nonsense lands as no chart). */
export function chartAttrsFromSpecJson(json: string | null | undefined): Record<string, string> | null {
  if (!json) return null;
  try {
    const raw: unknown = JSON.parse(json);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return chartClipAttrs(raw as ChartSpec);
  } catch {
    return null;
  }
}
