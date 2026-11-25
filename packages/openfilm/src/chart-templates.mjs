/**
 * The chart templates the drawer offers and the library bundles carry: one a kind of the first version, each its own
 * default spec (the palette, the look, the words it starts with). This is the one copy of those specs: the studio UI
 * reads it for the drawer and the drag, and the library preview script reads it to render each bundle's own picture.
 * A template is only a spec — nothing of another editor's is copied here (§13.2); the names come from i18n.
 */
import { defaultChartSpec } from './chart-spec.mjs';

/** Where the drawer's cards group. */
export const CHART_TEMPLATE_GROUPS = ['bars', 'round', 'numbers'];

const template = (id, kind, group, over) => {
  const spec = defaultChartSpec(kind);
  over(spec);
  return { id, kind, group, spec };
};

/** The first version's seven, in the drawer's order. */
export const CHART_TEMPLATES = [
  template('charts/bar', 'bar', 'bars', (s) => {
    s.title = '';
    s.style.palette = ['#3b82f6', '#8b5cf6', '#f59e0b', '#10b981', '#ef4444', '#06b6d4'];
    s.style.showValues = true;
    s.animation = { ...s.animation, type: 'grow', mode: 'sequence' };
  }),
  template('charts/bar-horizontal', 'bar-horizontal', 'bars', (s) => {
    s.style.palette = ['#6366f1', '#22d3ee', '#a3e635', '#fbbf24', '#fb7185', '#a78bfa'];
    s.style.showValues = true;
    s.animation = { ...s.animation, mode: 'sequence' };
  }),
  template('charts/line', 'line', 'bars', (s) => {
    s.style.palette = ['#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4'];
    s.style.lineWidth = 3;
    s.style.pointRadius = 4;
  }),
  template('charts/pie', 'pie', 'round', (s) => {
    s.style.palette = ['#fbbf24', '#f472b6', '#a78bfa', '#60a5fa', '#34d399', '#fb7185'];
    s.style.showValues = true;
  }),
  template('charts/donut', 'donut', 'round', (s) => {
    s.style.palette = ['#38bdf8', '#818cf8', '#c084fc', '#f472b6', '#34d399', '#fbbf24'];
    s.style.innerRadius = 0.68;
    s.style.outerRadius = 0.92;
  }),
  template('charts/counter', 'counter', 'numbers', (s) => {
    s.style.palette = ['#fbbf24', '#38bdf8'];
    s.animation = { ...s.animation, durationMs: 1600, easing: 'ease-out' };
  }),
  template('charts/progress', 'progress', 'numbers', (s) => {
    s.style.palette = ['#34d399', '#ffffff'];
    s.style.cornerRadius = 10;
    s.axes.y.max = 100;
  }),
];

/** A template by the library item's id, or null. */
export function chartTemplateOf(id) {
  if (!id) return null;
  return CHART_TEMPLATES.find((t) => t.id === id) ?? null;
}

/** A fresh copy of a template's spec, ready to be edited without touching the template. */
export function templateSpecOf(id) {
  const t = chartTemplateOf(id);
  return t ? structuredClone(t.spec) : null;
}
