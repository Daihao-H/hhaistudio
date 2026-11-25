/** Type side of chart-templates.mjs: the drawer's templates, shared with the library bundles. */
import type { ChartClipType, ChartSpec } from './chart-spec.d.mts';

export type ChartTemplateGroup = 'bars' | 'round' | 'numbers';

export interface ChartTemplate {
  /** The library item's id (`charts/bar`); catalogs/charts.json says the same ones. */
  id: string;
  kind: ChartClipType;
  group: ChartTemplateGroup;
  spec: ChartSpec;
}

export declare const CHART_TEMPLATE_GROUPS: readonly ChartTemplateGroup[];
export declare const CHART_TEMPLATES: readonly ChartTemplate[];
export declare function chartTemplateOf(id: string | null | undefined): ChartTemplate | null;
export declare function templateSpecOf(id: string): ChartSpec | null;
