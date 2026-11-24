// The chart spec's pure functions: cleaning, reading a clip's attrs, the number formats, the animation progress,
// and the CSV in and out — every acceptance case of the first version's matrix that needs no picture to check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHART_DEFAULT_DURATION_MS,
  CHART_LIMITS,
  chartAnimationProgress,
  chartAnimationTotalMs,
  chartClipAttrs,
  chartDatasetToCsv,
  cleanChartDataset,
  cleanChartSpec,
  csvToChartDataset,
  defaultChartSpec,
  formatChartNumber,
  readChartClipAttrs,
} from './chart-spec.mjs';

/* ── defaults ── */

test('defaultChartSpec: every kind gives a whole spec that cleans to itself', () => {
  for (const kind of ['bar', 'bar-horizontal', 'line', 'pie', 'donut', 'counter', 'progress']) {
    const { spec, problems } = cleanChartSpec(defaultChartSpec(kind));
    assert.equal(spec.kind, kind);
    assert.deepEqual(problems, [], kind);
    assert.ok(spec.dataset.labels.length >= 1);
    assert.ok(spec.dataset.series.length >= 1);
    assert.equal(spec.editable, true);
    assert.equal(spec.version, 1);
  }
});

test('defaultChartSpec: an unknown kind falls back to bar', () => {
  assert.equal(defaultChartSpec('nope').kind, 'bar');
});

test('defaultChartSpec: the default duration is the first version\'s 5 s', () => {
  assert.equal(CHART_DEFAULT_DURATION_MS, 5000);
});

/* ── cleaning ── */

test('cleanChartSpec: an empty value comes back as the default chart, with the problem said', () => {
  const { spec, problems } = cleanChartSpec(null);
  assert.equal(spec.kind, 'bar');
  assert.ok(problems.length > 0);
  const { spec: broken } = cleanChartSpec('nonsense');
  assert.equal(broken.kind, 'bar');
});

test('cleanChartSpec: a missing version is taken as the current one', () => {
  const raw = defaultChartSpec('line');
  delete raw.version;
  const { spec, problems } = cleanChartSpec(raw);
  assert.equal(spec.version, 1);
  assert.deepEqual(problems, []);
});

test('cleanChartSpec: labels and values are matched up by padding 0', () => {
  const { spec } = cleanChartSpec({
    kind: 'bar',
    dataset: { labels: ['A', 'B', 'C'], series: [{ name: 'S', values: [1] }] },
  });
  assert.deepEqual(spec.dataset.series[0].values, [1, 0, 0]);
});

test('cleanChartSpec: labels that say nothing are named by their place', () => {
  const { spec } = cleanChartSpec({ kind: 'bar', dataset: { labels: ['', '  '], series: [{ name: 'S', values: [1, 2] }] } });
  assert.deepEqual(spec.dataset.labels, ['Category 1', 'Category 2']);
});

test('cleanChartSpec: a value that is not a number reads as 0', () => {
  const { spec } = cleanChartSpec({ kind: 'bar', dataset: { labels: ['A'], series: [{ name: 'S', values: ['x'] }] } });
  assert.deepEqual(spec.dataset.series[0].values, [0]);
});

test('cleanChartSpec: thousands commas in a typed value are read', () => {
  const { spec } = cleanChartSpec({ kind: 'bar', dataset: { labels: ['A'], series: [{ name: 'S', values: ['12,000'] }] } });
  assert.deepEqual(spec.dataset.series[0].values, [12000]);
});

test('cleanChartSpec: a pie takes no negative value, a bar keeps one', () => {
  const pie = cleanChartSpec({ kind: 'pie', dataset: { labels: ['A', 'B'], series: [{ name: 'S', values: [-5, 3] }] } });
  assert.deepEqual(pie.spec.dataset.series[0].values, [0, 3]);
  const bar = cleanChartSpec({ kind: 'bar', dataset: { labels: ['A', 'B'], series: [{ name: 'S', values: [-5, 3] }] } });
  assert.deepEqual(bar.spec.dataset.series[0].values, [-5, 3]);
});

test('cleanChartSpec: more than the limits is cut to them, and said', () => {
  const labels = Array.from({ length: CHART_LIMITS.categories + 5 }, (_, i) => `c${i}`);
  const values = labels.map(() => 1);
  const series = Array.from({ length: CHART_LIMITS.series + 2 }, (_, i) => ({ name: `S${i}`, values }));
  const { spec, problems } = cleanChartSpec({ kind: 'bar', dataset: { labels, series } });
  assert.equal(spec.dataset.labels.length, CHART_LIMITS.categories);
  assert.equal(spec.dataset.series.length, CHART_LIMITS.series);
  assert.ok(problems.some((p) => p.includes('categories')));
  assert.ok(problems.some((p) => p.includes('series')));
});

test('cleanChartSpec: wrong fields come back into range, each with a problem said', () => {
  const raw = defaultChartSpec('bar');
  raw.animation.durationMs = 5;
  raw.animation.staggerMs = 99999;
  raw.format.decimals = 40;
  raw.style.background.opacity = 7;
  raw.legend.position = 'middle';
  const { spec, problems } = cleanChartSpec(raw);
  assert.equal(spec.animation.durationMs, 800);
  assert.equal(spec.animation.staggerMs, 120);
  assert.equal(spec.format.decimals, 0);
  assert.equal(spec.style.background.opacity, 1);
  assert.equal(spec.legend.position, 'top');
  assert.equal(problems.length, 5);
});

test('cleanChartSpec: an unknown kind in a saved spec is named, and the default brought back', () => {
  const { spec, problems } = cleanChartSpec({ kind: 'word-cloud', dataset: { labels: ['A'], series: [{ name: 'S', values: [1] }] } });
  assert.equal(spec.kind, 'bar');
  assert.ok(problems.some((p) => p.includes('word-cloud')));
});

/* ── clip attributes ── */

test('chartClipAttrs: the attrs a clip carries round-trip through readChartClipAttrs', () => {
  const spec = defaultChartSpec('donut');
  spec.title = 'Shares';
  const attrs = chartClipAttrs(spec);
  assert.equal(attrs['data-chart-kind'], 'donut');
  assert.equal(attrs['data-chart-editable'], 'true');
  const { spec: back, problems } = readChartClipAttrs(attrs);
  assert.deepEqual(problems, []);
  assert.deepEqual(back, spec);
});

test('chartClipAttrs: a fixed chart carries editable false', () => {
  const spec = defaultChartSpec('bar');
  spec.editable = false;
  const attrs = chartClipAttrs(spec);
  assert.equal(attrs['data-chart-editable'], 'false');
});

test('readChartClipAttrs: a broken JSON is a problem, not a throw', () => {
  const { spec, problems } = readChartClipAttrs({ 'data-chart': '{"kind": "bar", ' });
  assert.equal(spec, null);
  assert.ok(problems[0].includes('JSON'));
});

test('readChartClipAttrs: no attribute at all says so', () => {
  const { spec, problems } = readChartClipAttrs({});
  assert.equal(spec, null);
  assert.ok(problems.length > 0);
  const again = readChartClipAttrs(undefined);
  assert.equal(again.spec, null);
});

test('readChartClipAttrs: a JSON that says nothing of a chart comes back as the default, not a crash', () => {
  const { spec, problems } = readChartClipAttrs({ 'data-chart': '{"hello": 1}' });
  assert.equal(spec.kind, 'bar');
  assert.ok(problems.length > 0);
});

/* ── numbers as words ── */

test('formatChartNumber: decimals, grouping, unit, suffix and prefix land where they were asked', () => {
  assert.equal(formatChartNumber(12000, { decimals: 0, thousandsSeparator: true }), '12,000');
  assert.equal(formatChartNumber(12000, { decimals: 2, thousandsSeparator: true }), '12,000.00');
  assert.equal(formatChartNumber(1234.5, { decimals: 1 }), '1234.5');
  assert.equal(formatChartNumber(98, { prefix: '$', suffix: '+', unit: '元' }), '$98元+');
  assert.equal(formatChartNumber(-2400, { thousandsSeparator: true }), '-2,400');
});

test('formatChartNumber: compact shortens by the thousands', () => {
  assert.equal(formatChartNumber(12000, { compact: true }), '12k');
  assert.equal(formatChartNumber(1234567, { compact: true, decimals: 2 }), '1.23M');
  assert.equal(formatChartNumber(3000000000, { compact: true }), '3B');
  assert.equal(formatChartNumber(999, { compact: true }), '999');
  assert.equal(formatChartNumber(1500, { compact: true }), '1.5k');
});

test('formatChartNumber: a value that is not a number reads as 0', () => {
  assert.equal(formatChartNumber(Number.NaN, {}), '0');
  assert.equal(formatChartNumber(Number.NaN, { compact: true }), '0');
});

/* ── animation ── */

test('chartAnimationProgress: before, playing and done, each where it should be', () => {
  const a = { type: 'grow', durationMs: 1000, staggerMs: 0, mode: 'together', easing: 'linear', delayMs: 0 };
  assert.equal(chartAnimationProgress(0, a, 3).phase, 'before');
  const mid = chartAnimationProgress(500, a, 3);
  assert.equal(mid.phase, 'playing');
  assert.ok(Math.abs(mid.global - 0.5) < 1e-9);
  assert.deepEqual(mid.items, [0.5, 0.5, 0.5]);
  const end = chartAnimationProgress(2000, a, 3);
  assert.equal(end.phase, 'done');
  assert.deepEqual(end.items, [1, 1, 1]);
});

test('chartAnimationProgress: the delay holds the chart before it starts', () => {
  const a = { type: 'grow', durationMs: 1000, staggerMs: 0, mode: 'together', easing: 'linear', delayMs: 400 };
  assert.equal(chartAnimationProgress(300, a, 1).phase, 'before');
  assert.equal(chartAnimationProgress(900, a, 1).global, 0.5);
});

test('chartAnimationProgress: sequence staggers the elements by staggerMs', () => {
  const a = { type: 'grow', durationMs: 1000, staggerMs: 200, mode: 'sequence', easing: 'linear', delayMs: 0 };
  const at = chartAnimationProgress(300, a, 3);
  assert.equal(at.items[0], 0.3);
  assert.equal(at.items[1], 0.1);
  assert.equal(at.items[2], 0);
});

test('chartAnimationProgress: an easing changes the element progress, linear changes nothing', () => {
  const a = { type: 'grow', durationMs: 1000, staggerMs: 0, mode: 'together', easing: 'ease-out', delayMs: 0 };
  const at = chartAnimationProgress(500, a, 1);
  assert.ok(at.items[0] > 0.5);
  const linear = { ...a, easing: 'linear' };
  assert.equal(chartAnimationProgress(500, linear, 1).items[0], 0.5);
});

test('chartAnimationProgress: none is done at once, whatever the time', () => {
  const a = { type: 'none', durationMs: 1000, staggerMs: 0, mode: 'together', easing: 'linear', delayMs: 0 };
  const at = chartAnimationProgress(0, a, 2);
  assert.equal(at.phase, 'done');
  assert.deepEqual(at.items, [1, 1]);
});

test('chartAnimationProgress: the same frame always reads the same', () => {
  const a = { type: 'grow', durationMs: 900, staggerMs: 120, mode: 'sequence', easing: 'ease-in-out', delayMs: 50 };
  const one = chartAnimationProgress(432.765, a, 5);
  const two = chartAnimationProgress(432.765, a, 5);
  assert.deepEqual(one, two);
});

test('chartAnimationTotalMs: a sequence takes its staggers and its duration', () => {
  const a = { type: 'grow', durationMs: 800, staggerMs: 100, mode: 'sequence', easing: 'linear', delayMs: 200 };
  assert.equal(chartAnimationTotalMs(a, 4), 200 + 3 * 100 + 800);
  const together = { ...a, mode: 'together' };
  assert.equal(chartAnimationTotalMs(together, 4), 200 + 800);
});

/* ── CSV ── */

test('csvToChartDataset: the spec\'s own example reads whole', () => {
  const csv = ['月份,销售额,利润', '1月,12000,3200', '2月,15800,4100', '3月,9600,2800'].join('\n');
  const { dataset, problems } = csvToChartDataset(csv);
  assert.deepEqual(problems, []);
  assert.deepEqual(dataset.labels, ['1月', '2月', '3月']);
  assert.equal(dataset.series.length, 2);
  assert.deepEqual(dataset.series.map((s) => s.name), ['销售额', '利润']);
  assert.deepEqual(dataset.series[1].values, [3200, 4100, 2800]);
});

test('csvToChartDataset: semicolons and tabs are sniffed', () => {
  const semi = csvToChartDataset('A;B\n1;2\n3;4');
  assert.deepEqual(semi.dataset.series.map((s) => s.name), ['B']);
  const tab = csvToChartDataset('A\tB\n1\t2');
  assert.deepEqual(tab.dataset.series.map((s) => s.name), ['B']);
});

test('csvToChartDataset: an empty cell is 0, a header twice gets -2', () => {
  const { dataset, problems } = csvToChartDataset('M,S,S\n1,10,\n2,20,30');
  assert.equal(dataset.series.length, 2);
  assert.equal(dataset.series[1].name, 'S-2');
  assert.equal(dataset.series[1].values[0], 0);
  assert.deepEqual(problems, []);
});

test('csvToChartDataset: a quoted comma stays one cell', () => {
  const { dataset } = csvToChartDataset('Label,Value\n"Q1, north",5\nQ2,7');
  assert.deepEqual(dataset.labels, ['Q1, north', 'Q2']);
  assert.deepEqual(dataset.series[0].values, [5, 7]);
});

test('csvToChartDataset: no table, no header row of values — said, nothing thrown', () => {
  assert.equal(csvToChartDataset('').dataset, null);
  assert.equal(csvToChartDataset('A,B').dataset, null);
  /* a row with a label and no values: the empty values read as 0 (§11.2) */
  const one = csvToChartDataset('A,B\n1');
  assert.deepEqual(one.dataset.labels, ['1']);
  assert.deepEqual(one.dataset.series[0].values, [0]);
});

test('chartDatasetToCsv: round-trips through csvToChartDataset', () => {
  const spec = defaultChartSpec('bar');
  const csv = chartDatasetToCsv(spec.dataset);
  const { dataset, problems } = csvToChartDataset(csv);
  assert.deepEqual(problems, []);
  assert.deepEqual(dataset.labels, spec.dataset.labels);
  assert.deepEqual(dataset.series.map((s) => s.name), spec.dataset.series.map((s) => s.name));
  assert.deepEqual(dataset.series.map((s) => s.values), spec.dataset.series.map((s) => s.values));
});
