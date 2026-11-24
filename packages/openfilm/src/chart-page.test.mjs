// The chart runtime page (`library/charts/chart/files/chart.html`) carries its own copy of the spec's pure math
// (it travels inside its bundle, importing nothing), so the two are held to the same behavior here: a battery of
// specs read through both, and every frame the page draws a function of its spec and t alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import {
  applyChartEasing,
  chartAnimationProgress,
  cleanChartDataset,
  cleanChartSpec,
  defaultChartSpec,
  formatChartNumber,
} from './chart-spec.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PAGE = join(here, '..', 'library', 'charts', 'chart', 'files', 'chart.html');

/** The page's script, run in a bare window (a host, so no self loop; no DOM, which only `draw` touches). */
async function pageTest() {
  const html = await readFile(PAGE, 'utf8');
  const m = /<script>([\s\S]*)<\/script>/.exec(html);
  assert.ok(m, 'the page holds one inline script');
  const window = { filmHost: { version: 'test', name: 'chart-page.test' }, __chartTest: true };
  vm.runInNewContext(m[1], { window, performance: { now: () => 0 }, requestAnimationFrame: () => {} }, { timeout: 2000 });
  const hooks = window.__chartTest;
  assert.ok(hooks && typeof hooks.frameHtml === 'function', 'the page offers its test hooks');
  return hooks;
}

/** vm objects come from another realm, so the compares run on plain JSON copies (the spec itself travels as JSON). */
const json = (v) => JSON.parse(JSON.stringify(v));

const BATTERY = [
  defaultChartSpec('bar'),
  defaultChartSpec('bar-horizontal'),
  defaultChartSpec('line'),
  defaultChartSpec('pie'),
  defaultChartSpec('donut'),
  defaultChartSpec('counter'),
  defaultChartSpec('progress'),
  { kind: 'word-cloud' },
  null,
  'nonsense',
  {
    kind: 'bar',
    title: 'A chart with odd fields',
    dataset: { labels: ['', 'B', 'C'], series: [{ name: 'S', values: ['12,000', 'x', -3] }, { name: 'T', values: [1] }] },
    axes: { y: { min: 'no', max: 100 }, x: { fontSize: 400 } },
    legend: { visible: 1, position: 'middle' },
    format: { decimals: 9, compact: 'yes' },
    style: { palette: ['#fff', 'not-a-color'], innerRadius: 2, cornerRadius: -4 },
    animation: { type: 'wiggle', durationMs: 3, delayMs: -5 },
  },
];

test('chart page: the same spec reads the same through the page and chart-spec.mjs', async () => {
  const page = await pageTest();
  for (const raw of BATTERY) {
    const core = cleanChartSpec(raw);
    const theirs = page.cleanChartSpec(raw);
    assert.deepEqual(json(theirs.spec), json(core.spec), JSON.stringify(raw)?.slice(0, 80));
    assert.deepEqual(json(theirs.problems), json(core.problems));
  }
});

test('chart page: the dataset cleaning agrees', async () => {
  const page = await pageTest();
  for (const raw of [{ labels: ['A'], series: [{ name: 'S', values: [1] }] }, null, { labels: [], series: [] }]) {
    const core = cleanChartDataset(raw, 'pie');
    const theirs = page.cleanChartDataset(raw, 'pie');
    assert.deepEqual(json(theirs), json(core));
  }
});

test('chart page: numbers read the same words', async () => {
  const page = await pageTest();
  const formats = [
    {}, { decimals: 2, thousandsSeparator: true }, { compact: true }, { prefix: '$', suffix: '+', unit: '元' },
    { decimals: 1, compact: true }, { decimals: 0, thousandsSeparator: true },
  ];
  for (const v of [0, -2400, 12000, 1234567, 0.5, 999, 3000000000, Number.NaN]) {
    for (const f of formats) {
      assert.equal(page.formatChartNumber(v, f), formatChartNumber(v, f), `${v} ${JSON.stringify(f)}`);
    }
  }
});

test('chart page: the animation progress agrees at every frame', async () => {
  const page = await pageTest();
  const animations = [
    { type: 'grow', durationMs: 800, staggerMs: 120, mode: 'together', easing: 'ease-out', delayMs: 0 },
    { type: 'draw', durationMs: 1200, staggerMs: 200, mode: 'sequence', easing: 'linear', delayMs: 300 },
    { type: 'fade', durationMs: 500, staggerMs: 0, mode: 'together', easing: 'ease-in-out', delayMs: 0 },
    { type: 'none', durationMs: 800, staggerMs: 0, mode: 'together', easing: 'spring', delayMs: 0 },
  ];
  for (const a of animations) {
    for (const t of [0, 100, 400, 900, 1999, 5000]) {
      for (const n of [1, 4, 10]) {
        const core = chartAnimationProgress(t, a, n);
        const theirs = page.chartAnimationProgress(t, a, n);
        assert.deepEqual(json(theirs), json(core), `${a.type} t=${t} n=${n}`);
      }
    }
  }
  for (const easing of ['linear', 'ease-out', 'ease-in-out', 'spring']) {
    for (const p of [0, 0.3, 0.5, 1]) {
      assert.equal(page.applyChartEasing(p, easing), applyChartEasing(p, easing), `${easing} ${p}`);
    }
  }
});

test('chart page: every first-version kind draws an svg, and the same frame draws the same svg', async () => {
  const page = await pageTest();
  for (const kind of ['bar', 'bar-horizontal', 'line', 'pie', 'donut', 'counter', 'progress']) {
    const spec = defaultChartSpec(kind);
    for (const t of [0, 0.4, 2.5, 9]) {
      const one = page.frameHtml(spec, t, 1200, 800);
      assert.ok(one.startsWith('<svg'), kind);
      assert.ok(one.includes('</svg>'), kind);
      /* a pie says nothing by default: its labels are the legend's, off until asked */
      if (kind !== 'pie') assert.ok(one.includes('<text'), `${kind} says something`);
      assert.equal(one, page.frameHtml(structuredClone(spec), t, 1200, 800), `${kind} at ${t} is a function of its spec and t`);
    }
  }
});

test('chart page: a spec of a kind not drawn yet draws its placeholder, a broken one the default chart', async () => {
  const page = await pageTest();
  const later = page.frameHtml(defaultChartSpec('radar'), 1, 800, 600);
  assert.ok(later.includes('radar'));
  const broken = page.frameHtml(page.cleanChartSpec({ kind: 'nope' }).spec, 1, 800, 600);
  assert.ok(broken.startsWith('<svg'));
});

test('chart page: the page sets window.film with a frame', async () => {
  const html = await readFile(PAGE, 'utf8');
  const m = /<script>([\s\S]*)<\/script>/.exec(html);
  const window = { filmHost: { version: 'test', name: 'chart-page.test' } };
  vm.runInNewContext(m[1], { window, performance: { now: () => 0 }, requestAnimationFrame: () => {} }, { timeout: 2000 });
  assert.equal(typeof window.film.frame, 'function');
  /* without a host the page plays itself, and without a frameElement it still draws */
  const alone = { performance: { now: () => 5 }, requestAnimationFrame: () => {} };
  vm.runInNewContext(m[1], { window: {}, ...alone, document: undefined }, { timeout: 2000 });
  assert.equal(typeof window.film.frame, 'function');
});
