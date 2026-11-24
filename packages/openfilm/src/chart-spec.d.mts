/** Chart clips: the spec's shape (see chart-spec.mjs for what each of these says). */

/** The chart types there are; the first seven are the first version's. */
export type ChartClipType =
  | 'bar'
  | 'bar-horizontal'
  | 'line'
  | 'pie'
  | 'donut'
  | 'counter'
  | 'progress'
  | 'radar'
  | 'gauge'
  | 'ranking'
  | 'table';

/** The chart types the first version offers. */
export declare const CHART_KINDS_FIRST: readonly ['bar', 'bar-horizontal', 'line', 'pie', 'donut', 'counter', 'progress'];

/** The dataset a chart draws: its categories, then one series a line of the table. */
export interface ChartDataset {
  labels: string[];
  series: ChartSeries[];
}

/** One series: its values along the labels; a pie / donut takes a color per segment instead of a color of its own. */
export interface ChartSeries {
  id: string;
  name: string;
  values: number[];
  color?: string;
  segmentColors?: (string | undefined)[];
}

/** One axis: whether it shows, the words under / beside it, and how its numbers are written. */
export interface ChartAxis {
  visible: boolean;
  label?: string;
  fontSize?: number;
  color?: string;
  min?: number;
  max?: number;
  unit?: string;
}

export interface ChartAxes {
  x: ChartAxis;
  y: ChartAxis;
}

export interface ChartLegend {
  visible: boolean;
  position: 'top' | 'bottom' | 'left' | 'right';
  fontSize?: number;
  color?: string;
}

/** How a value is read as words: its decimals, its unit / suffix / prefix, shortened or grouped. */
export interface ChartNumberFormat {
  decimals?: number;
  unit?: string;
  suffix?: string;
  prefix?: string;
  /** 10000 → 10k (and 1000000 → 1M, 1000000000 → 1B). */
  compact?: boolean;
  thousandsSeparator?: boolean;
}

export interface ChartStyle {
  palette: string[];
  background: {
    transparent: boolean;
    color?: string;
    opacity: number;
  };
  border?: {
    visible: boolean;
    color: string;
    width: number;
  };
  /** A donut's radiis, of its half side (0–1). */
  innerRadius?: number;
  outerRadius?: number;
  /** A bar's rounded corners, px. */
  cornerRadius?: number;
  /** The space between bars, of a bar's width (0–1). */
  barGap?: number;
  lineWidth?: number;
  pointRadius?: number;
  fontFamily?: string;
  textColor?: string;
  /** A counter's start: the value it counts up from. */
  startValue?: number;
  /** The values said on the bars, the points, the segments and the progress (its readout). */
  showValues?: boolean;
}

export interface ChartAnimation {
  type: 'grow' | 'draw' | 'fade' | 'sequence' | 'none';
  durationMs: number;
  staggerMs: number;
  mode: 'together' | 'sequence';
  easing: 'linear' | 'ease-out' | 'ease-in-out' | 'spring';
  /** The wait before the animation starts, ms; used to line a chart up with the film. */
  delayMs: number;
}

/** A chart clip's whole spec, as the clip's `data-chart` attribute holds it. */
export interface ChartSpec {
  /** The spec's version, for the migrations to come. */
  version: 1;
  kind: ChartClipType;
  title?: string;
  dataset: ChartDataset;
  axes: ChartAxes;
  legend: ChartLegend;
  format: ChartNumberFormat;
  style: ChartStyle;
  animation: ChartAnimation;
  /** The template it came from; a chart of the person's own has none. */
  templateId?: string;
  /** False once fixed (a compound, a snapshot): the panels show it, but nothing on them may change. */
  editable: boolean;
}

/** What cleaning and reading come back with: the spec as it is kept, and what was done to it, each said. */
export type ChartReadResult =
  | { spec: ChartSpec; problems: string[] }
  | { spec: null; problems: string[] };

/** How far an animation has come: the whole, each element's (already eased), and where in it it stands. */
export interface ChartAnimationProgress {
  /** 0 to 1. */
  global: number;
  /** One per element (a bar chart's categories, a line's series, a pie's segments), 0 to 1. */
  items: number[];
  phase: 'before' | 'playing' | 'done';
}

export declare const CHART_KINDS: readonly ChartClipType[];
export declare const CHART_ANIMATIONS: readonly ChartAnimation['type'][];
export declare const CHART_EASINGS: readonly ChartAnimation['easing'][];
export declare const CHART_LEGEND_POSITIONS: readonly ChartLegend['position'][];
export declare const CHART_VERSION: 1;
export declare const CHART_LIMITS: Readonly<{ categories: number; series: number; labelLength: number; seriesNameLength: number; titleLength: number; paletteSize: number }>;
export declare const CHART_DEFAULT_DURATION_MS: number;
export declare const CHART_PALETTE: readonly string[];
export declare const CHART_ATTR: Readonly<{ spec: 'data-chart'; kind: 'data-chart-kind'; editable: 'data-chart-editable' }>;

export declare function chartKindHasAxes(kind: ChartClipType): boolean;
export declare function chartKindIsSegmented(kind: ChartClipType): boolean;
export declare function chartKindClampsValues(kind: ChartClipType): boolean;

export declare function defaultDataset(kind: ChartClipType): ChartDataset;
export declare function defaultChartSpec(kind?: ChartClipType): ChartSpec;
export declare function cleanChartDataset(raw: unknown, kind?: ChartClipType): { dataset: ChartDataset; problems: string[] };
export declare function cleanChartSpec(value: unknown): { spec: ChartSpec; problems: string[] };

export declare function chartClipAttrs(spec: ChartSpec): Record<string, string>;
export declare function readChartClipAttrs(attrs: Record<string, string> | null | undefined): ChartReadResult;

export declare function formatChartNumber(value: number, format?: ChartNumberFormat | null | undefined): string;

export declare function applyChartEasing(p: number, easing?: ChartAnimation['easing']): number;
export declare function chartAnimationProgress(localMs: number, animation: ChartAnimation | null | undefined, count?: number): ChartAnimationProgress;
export declare function chartAnimationTotalMs(animation: ChartAnimation | null | undefined, count?: number): number;

export declare function csvToChartDataset(csv: string): { dataset: ChartDataset | null; problems: string[] };
export declare function chartDatasetToCsv(dataset: ChartDataset): string;
