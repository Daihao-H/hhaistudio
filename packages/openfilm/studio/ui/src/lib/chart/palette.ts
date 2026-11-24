/** The palette presets the style panel offers, and how a palette lands on a spec. */
import type { ChartSpec } from './types.ts';

export interface PalettePreset {
  /** The i18n key (`chart.palette.<id>`). */
  id: string;
  colors: string[];
}

/** Each preset: colors that read on video, the first ones doing the most work. */
export const PALETTE_PRESETS: readonly PalettePreset[] = [
  { id: 'bright', colors: ['#38bdf8', '#a78bfa', '#f472b6', '#fbbf24', '#34d399', '#fb7185'] },
  { id: 'business', colors: ['#3b82f6', '#8b5cf6', '#f59e0b', '#10b981', '#ef4444', '#06b6d4'] },
  { id: 'pastel', colors: ['#fbbf24', '#f472b6', '#a78bfa', '#60a5fa', '#34d399', '#fb7185'] },
  { id: 'fresh', colors: ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#fb7185', '#22d3ee'] },
  { id: 'deep', colors: ['#6366f1', '#0ea5e9', '#14b8a6', '#eab308', '#f97316', '#ec4899'] },
  { id: 'mono', colors: ['#e2e8f0', '#94a3b8', '#64748b', '#475569', '#334155', '#1e293b'] },
];

/** A preset's colors onto a spec's palette (a copy; the panel writes the spec back as a whole). */
export function withPalette(spec: ChartSpec, colors: readonly string[]): ChartSpec {
  return { ...spec, style: { ...spec.style, palette: [...colors] } };
}

/** One series' color out of a spec: its own when it says one, else the palette's turn. */
export function seriesColor(spec: ChartSpec, index: number): string {
  const s = spec.dataset.series[index];
  if (s?.color && /^#|rgb|hsl/i.test(s.color)) return s.color;
  const palette = spec.style.palette.length ? spec.style.palette : ['#38bdf8'];
  return palette[index % palette.length];
}
