/**
 * The chart templates the drawer offers, as the studio sees them. The specs themselves live in
 * `src/chart-templates.mjs` so the library's preview renderer draws the same chart a drag puts on the timeline;
 * this module only gives them their UI types. A template is only a spec — nothing of another editor's is copied
 * here (§13.2); the names come from the i18n table (`chart.template.<id>`).
 */
export { CHART_TEMPLATES, chartTemplateOf, templateSpecOf } from '../../../../../src/chart-templates.mjs';
export type { ChartTemplate, ChartTemplateGroup } from '../../../../../src/chart-templates.d.mts';
