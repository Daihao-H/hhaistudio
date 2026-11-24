// The UI's chart helpers: the templates cover the first version's kinds, a template's attrs round-trip back to a
// spec, and the clip-binding reads and writes what the panels will write to film.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readChartClipAttrs } from '../../../../../src/chart-spec.mjs';
import { CHART_TEMPLATES, chartTemplateOf, templateSpecOf } from './defaults.ts';
import { PALETTE_PRESETS, seriesColor, withPalette } from './palette.ts';
import { formatSampleOf } from './format.ts';
import { isBlankDataset, problemsOf } from './validation.ts';
import { chartTemplateGroups, templateKindsCovered } from './template-list.ts';
import { chartAttrsFor, chartItemCount } from './types.ts';
import { chartOf, chartAttrsOp, isChartClipRow, isChartClipSrc, withChartAttrs, withoutChartAttrs } from './clip-binding.ts';

test('templates: one for each kind of the first version, and the drawer groups them whole', () => {
  assert.ok(templateKindsCovered());
  const groups = chartTemplateGroups();
  assert.deepEqual(groups.map((g) => g.group), ['bars', 'round', 'numbers']);
  assert.equal(groups.reduce((n, g) => n + g.templates.length, 0), CHART_TEMPLATES.length);
  for (const t of CHART_TEMPLATES) {
    assert.equal(chartTemplateOf(t.id)?.kind, t.kind);
    assert.equal(templateSpecOf(t.id)?.kind, t.kind);
    /* a copy: editing a template's spec must not touch the template */
    const spec = templateSpecOf(t.id)!;
    spec.title = 'changed';
    assert.notEqual(templateSpecOf(t.id)!.title, 'changed');
  }
});

test('templates: the catalog ids and the template ids say the same seven', () => {
  const catalog = JSON.parse(readFileSync(new URL('../../../../../library/catalogs/charts.json', import.meta.url), 'utf8')) as { items: { id: string }[] };
  assert.deepEqual(catalog.items.map((i) => i.id).sort(), CHART_TEMPLATES.map((t) => t.id).sort());
});

test('chartAttrsFor: the attrs a drag carries read back as the template\'s spec', () => {
  const attrs = chartAttrsFor('charts/bar');
  assert.equal(attrs['data-chart-kind'], 'bar');
  assert.equal(attrs['data-chart-editable'], 'true');
  const { spec, problems } = readChartClipAttrs(attrs);
  assert.deepEqual(problems, []);
  assert.equal(spec.kind, 'bar');
  assert.equal(spec.templateId, 'charts/bar');
});

test('chartItemCount: a bar counts its categories, a line its series, a counter one', () => {
  assert.equal(chartItemCount({ ...templateSpecOf('charts/bar')!, dataset: { labels: ['a', 'b', 'c'], series: [{ id: 's', name: 'S', values: [1, 2, 3] }] } }), 3);
  assert.equal(chartItemCount(templateSpecOf('charts/line')!), 2);
  assert.equal(chartItemCount(templateSpecOf('charts/counter')!), 1);
});

test('palette: a preset lands on a copy, and seriesColor turns by the palette', () => {
  const spec = templateSpecOf('charts/bar')!;
  const next = withPalette(spec, PALETTE_PRESETS[2].colors);
  assert.deepEqual(next.style.palette, PALETTE_PRESETS[2].colors);
  assert.notDeepEqual(spec.style.palette, next.style.palette);
  assert.equal(seriesColor(next, 0), PALETTE_PRESETS[2].colors[0]);
  assert.equal(seriesColor(next, 7), PALETTE_PRESETS[2].colors[1]);
});

test('format: the sample says the biggest value as the chart would', () => {
  const spec = templateSpecOf('charts/bar')!;
  spec.format = { decimals: 0, thousandsSeparator: true };
  assert.equal(formatSampleOf(spec), '18,200');
  spec.format = { compact: true };
  assert.equal(formatSampleOf(spec), '18.2k');
});

test('validation: a template is clean, a blank dataset is known as blank', () => {
  for (const t of CHART_TEMPLATES) assert.deepEqual(problemsOf(templateSpecOf(t.id)!), [], t.id);
  const blank = templateSpecOf('charts/bar')!;
  blank.dataset = { labels: ['Category 1', 'Category 2'], series: [{ id: 's1', name: 'S', values: [0, 0] }] };
  assert.ok(isBlankDataset(blank));
  assert.ok(!isBlankDataset(templateSpecOf('charts/bar')!));
});

test('clip-binding: a clip row reads, writes and loses its chart without losing its other attrs', () => {
  const attrs = { title: 'kept', 'data-chart': '{"kind":"bar","dataset":{"labels":["A"],"series":[{"name":"S","values":[1]}]}}' };
  assert.ok(isChartClipRow({ attrs }));
  const chart = chartOf({ attrs });
  assert.equal(chart?.spec.kind, 'bar');
  const written = withChartAttrs(attrs, templateSpecOf('charts/line')!);
  assert.equal(written.title, 'kept');
  assert.equal(written['data-chart-kind'], 'line');
  const off = withoutChartAttrs(written);
  assert.equal(off?.title, 'kept');
  assert.equal(off?.['data-chart'], undefined);
  assert.equal(isChartClipRow({ attrs: off }), false);
  const op = chartAttrsOp('clip-1', written);
  assert.deepEqual(op, { op: 'set', clip: 'clip-1', field: 'attrs', value: written });
});

test('clip-binding: a broken chart says its problems instead of a spec', () => {
  const chart = chartOf({ attrs: { 'data-chart': '{' } });
  assert.equal(chart, null);
  assert.equal(chartOf({ attrs: { title: 'no chart' } }), null);
  assert.equal(chartOf(null), null);
});

test('clip-binding: the chart page\'s src is known where it lands in a project', () => {
  assert.ok(isChartClipSrc('saved/openfilm/charts-bar/chart.html#t=0,5'));
  assert.ok(isChartClipSrc('saved/openfilm/charts-bar/chart.html'));
  assert.ok(!isChartClipSrc('saved/openfilm/effects-snow/files/snow.html'));
  assert.ok(!isChartClipSrc('assets/video.mp4'));
});
