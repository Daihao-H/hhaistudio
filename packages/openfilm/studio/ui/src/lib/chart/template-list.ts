/** The drawer's chart tab: the templates it lists, and the card facts it shows for one. */
import { CHART_KINDS_FIRST as CHART_KINDS } from '../../../../../src/chart-spec.mjs';
import { CHART_TEMPLATES, type ChartTemplate } from './defaults.ts';

/** The templates in the drawer's order, grouped the way the cards are headed. */
export function chartTemplateGroups(): { group: ChartTemplate['group']; templates: ChartTemplate[] }[] {
  const groups: ChartTemplate['group'][] = ['bars', 'round', 'numbers'];
  return groups.map((group) => ({ group, templates: CHART_TEMPLATES.filter((t) => t.group === group) }));
}

/** Whether the first version's templates cover each of its kinds (a check the tests hold the catalog to). */
export function templateKindsCovered(): boolean {
  const kinds = new Set(CHART_TEMPLATES.map((t) => t.kind));
  return CHART_KINDS.every((k) => kinds.has(k));
}

/** A template's search words: its name's key, its kind, and the words the catalog gave it. */
export const templateSearchWords = (t: ChartTemplate, words: readonly string[] = []): string[] => [`chart.template.${t.id.split('/').pop()}`, t.kind, ...words];
