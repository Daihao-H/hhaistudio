/**
 * Chart clips (the data-chart stickers): the spec's shape, its defaults, its cleaning, and the pure functions every
 * reader of a chart needs — number formats, the animation progress a frame is drawn from, and the CSV a dataset goes
 * in and out of. Plain JavaScript with no dependencies, so the editor, the runtime page's tests and the core tests
 * work on one truth. Nothing here touches the DOM.
 *
 * A chart is a page clip whose `attrs` carry the spec: `data-chart` (the JSON), `data-chart-kind` (its type) and
 * `data-chart-editable` (`true` while it can be edited again, `false` once fixed into a compound or a snapshot).
 * The runtime page (`library/charts/chart/files/chart.html`) draws the SVG per frame from that attribute; the
 * editor's panels read it and write it back. `attrs` keeps `data-*` as it is, so film.html carries the chart whole.
 */

/** The chart types there are; the first seven are the first version's. */
export const CHART_KINDS = ['bar', 'bar-horizontal', 'line', 'pie', 'donut', 'counter', 'progress', 'radar', 'gauge', 'ranking', 'table'];
/** The first version's types: what the library offers and the panels can make today. */
export const CHART_KINDS_FIRST = ['bar', 'bar-horizontal', 'line', 'pie', 'donut', 'counter', 'progress'];

/** The types a chart may be. */
export const CHART_ANIMATIONS = ['grow', 'draw', 'fade', 'sequence', 'none'];
/** The easings there are. `spring` draws as an ease-out for now. */
export const CHART_EASINGS = ['linear', 'ease-out', 'ease-in-out', 'spring'];
/** Where a legend may sit. */
export const CHART_LEGEND_POSITIONS = ['top', 'bottom', 'left', 'right'];

/** The spec version this code reads and writes; a spec that says none is taken as this one. */
export const CHART_VERSION = 1;

/** How much of everything a chart takes: a sticker, not a report. */
export const CHART_LIMITS = Object.freeze({
  categories: 50,
  series: 10,
  labelLength: 60,
  seriesNameLength: 60,
  titleLength: 120,
  paletteSize: 12,
});

/** A chart clip's own length on the timeline, when nothing else was said (the drag's default, in ms). */
export const CHART_DEFAULT_DURATION_MS = 5000;

/** The colors a chart paints with when nothing else was said: one line of hues that read on video. */
export const CHART_PALETTE = Object.freeze([
  '#38bdf8', '#a78bfa', '#f472b6', '#fbbf24', '#34d399', '#fb7185',
  '#60a5fa', '#f97316', '#22d3ee', '#a3e635', '#e879f9', '#facc15',
]);

/** The attributes a chart clip carries its spec by, on film.html's clip element. */
export const CHART_ATTR = Object.freeze({
  /** The whole spec, as JSON. */
  spec: 'data-chart',
  /** The chart's type, alone, so a reader need not parse the JSON to name the clip. */
  kind: 'data-chart-kind',
  /** `true` while the editor may change it; `false` on a fixed (compound, snapshot) chart. */
  editable: 'data-chart-editable',
});

/** The animation a chart of each type comes with. */
const ANIMATION_OF_KIND = {
  'bar': 'grow',
  'bar-horizontal': 'grow',
  'line': 'draw',
  'pie': 'fade',
  'donut': 'fade',
  'counter': 'grow',
  'progress': 'grow',
  'radar': 'draw',
  'gauge': 'grow',
  'ranking': 'sequence',
  'table': 'fade',
};

/** Whether a chart of this kind draws axes (a pie does not). */
export const chartKindHasAxes = (kind) => kind === 'bar' || kind === 'bar-horizontal' || kind === 'line';
/** Whether a chart of this kind takes a series color per category (a pie's segments, a donut's). */
export const chartKindIsSegmented = (kind) => kind === 'pie' || kind === 'donut';
/** The kinds where a negative value means nothing and is read as 0 (a negative slice, a negative progress). */
export const chartKindClampsValues = (kind) => kind === 'pie' || kind === 'donut' || kind === 'progress' || kind === 'counter';

const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const isFinite = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const clamp01 = (v) => clamp(v, 0, 1);
/** A color as it is written (`#38bdf8`, a `rgb(…)` / `hsl(…)` function, or a named one), or null. */
const isColor = (v) => typeof v === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-z]{3,20})$/i.test(v.trim());
const text = (v, most) => (typeof v === 'string' ? v.slice(0, most) : undefined);

/* ── defaults ─────────────────────────────────────────────────────────────── */

/**
 * The dataset a new chart of `kind` starts with: a few months for the axis kinds, a few shares for the round ones,
 * one number for the counter and the progress. English, as every thing of the library says its own words in English.
 */
export function defaultDataset(kind) {
  if (kind === 'counter') {
    return { labels: [''], series: [{ id: 's1', name: 'Total', values: [12345] }] };
  }
  if (kind === 'progress') {
    return { labels: ['Progress'], series: [{ id: 's1', name: 'Done', values: [72] }] };
  }
  if (kind === 'pie' || kind === 'donut') {
    return {
      labels: ['Direct', 'Social', 'Search', 'Other'],
      series: [{ id: 's1', name: 'Share', values: [42, 26, 21, 11] }],
    };
  }
  return {
    labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May'],
    series: [
      { id: 's1', name: 'Sales', values: [12000, 15800, 9600, 12400, 18200] },
      { id: 's2', name: 'Profit', values: [3200, 4100, 2800, 3600, 5400] },
    ],
  };
}

/** A whole spec for a new chart of `kind`: every field at its own default, ready to be drawn as it is. */
export function defaultChartSpec(kind = 'bar') {
  const one = CHART_KINDS.includes(kind) ? kind : 'bar';
  return {
    version: CHART_VERSION,
    kind: one,
    title: '',
    dataset: defaultDataset(one),
    axes: {
      x: { visible: chartKindHasAxes(one), label: '', fontSize: 14, color: '' },
      y: { visible: chartKindHasAxes(one), label: '', fontSize: 14, color: '', unit: '' },
    },
    legend: { visible: false, position: 'top', fontSize: 14, color: '' },
    format: { decimals: 0, unit: '', suffix: '', prefix: '', compact: false, thousandsSeparator: true },
    style: {
      palette: [...CHART_PALETTE],
      background: { transparent: true, color: '#0f172a', opacity: 1 },
      border: { visible: false, color: '#ffffff', width: 1 },
      cornerRadius: 4,
      barGap: 0.25,
      lineWidth: 2.5,
      pointRadius: 3.5,
      fontFamily: '',
      textColor: '#ffffff',
      ...(one === 'donut' ? { innerRadius: 0.62, outerRadius: 0.95 } : {}),
      ...(one === 'counter' ? { startValue: 0 } : {}),
    },
    animation: {
      type: ANIMATION_OF_KIND[one] ?? 'grow',
      durationMs: 800,
      staggerMs: 120,
      mode: 'together',
      easing: 'ease-out',
      delayMs: 0,
    },
    editable: true,
  };
}

/* ── cleaning ─────────────────────────────────────────────────────────────── */

/**
 * A number a person typed or a file brought, as a number: commas read as thousand separators, anything that does not
 * read as one is 0 (the panels say so; nothing here throws).
 */
function numberFrom(value) {
  if (typeof value === 'number') return isFinite(value) ? value : 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value !== 'string') return 0;
  const n = Number(value.trim().replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** A label as it is kept: text, cut to its most; empty becomes `Category n`. */
function labelFrom(value, index) {
  const t = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  return (t || `Category ${index + 1}`).slice(0, CHART_LIMITS.labelLength);
}

/**
 * A dataset as it is kept: labels and series cut to the limits, every value a number, short series padded with 0.
 * `kind` decides what a negative value means: the axis kinds and the line keep it, the round ones and the counter /
 * progress read it as 0. Returns the dataset and what was done to it, each with its place.
 */
export function cleanChartDataset(raw, kind = 'bar') {
  const problems = [];
  const clampValues = chartKindClampsValues(kind);
  if (!isObject(raw)) return { dataset: defaultDataset(kind), problems: ['dataset: not an object — the chart starts from its default data.'] };
  const rows = Array.isArray(raw.labels) ? raw.labels : [];
  const labels = rows.slice(0, CHART_LIMITS.categories).map((v, i) => labelFrom(v, i));
  if (rows.length > CHART_LIMITS.categories) problems.push(`dataset: ${rows.length} categories is more than the ${CHART_LIMITS.categories} a chart takes — the rest were left out.`);
  const seriesIn = Array.isArray(raw.series) ? raw.series : [];
  const series = [];
  seriesIn.slice(0, CHART_LIMITS.series).forEach((s, si) => {
    const name = text(isObject(s) ? s.name : undefined, CHART_LIMITS.seriesNameLength)?.trim() || `Series ${si + 1}`;
    const id = text(isObject(s) ? s.id : undefined, 80)?.trim() || `s${si + 1}`;
    const valuesIn = isObject(s) && Array.isArray(s.values) ? s.values : [];
    const values = labels.map((_, vi) => {
      let n = numberFrom(valuesIn[vi]);
      if (clampValues && n < 0) n = 0;
      return n;
    });
    const color = isColor(isObject(s) ? s.color : undefined) ? s.color.trim() : undefined;
    const segmentColors = isObject(s) && Array.isArray(s.segmentColors)
      ? s.segmentColors.slice(0, CHART_LIMITS.categories).map((c) => (isColor(c) ? c.trim() : undefined))
      : undefined;
    series.push({ id, name, values, ...(color ? { color } : {}), ...(segmentColors ? { segmentColors } : {}) });
  });
  if (seriesIn.length > CHART_LIMITS.series) problems.push(`dataset: ${seriesIn.length} series is more than the ${CHART_LIMITS.series} a chart takes — the rest were left out.`);
  if (!series.length) {
    series.push({ id: 's1', name: 'Series 1', values: labels.map(() => 0) });
    problems.push('dataset: no series — one empty series was added.');
  }
  if (!labels.length) {
    labels.push(...defaultDataset(kind).labels.map((v, i) => labelFrom(v, i)));
    for (const s of series) s.values = labels.map((_, i) => s.values[i] ?? 0);
    problems.push('dataset: no categories — the default ones were brought back.');
  }
  return { dataset: { labels, series }, problems };
}

/** One axis as it is kept, every field at its default when missing or wrong. */
function cleanAxis(raw, problems, where) {
  const out = { visible: true, label: '', fontSize: 14, color: '' };
  if (!isObject(raw)) return out;
  if (raw.visible !== undefined) out.visible = raw.visible === true;
  out.label = text(raw.label, CHART_LIMITS.labelLength) ?? '';
  if (raw.fontSize !== undefined) {
    if (!isFinite(raw.fontSize) || raw.fontSize < 8 || raw.fontSize > 96) problems.push(`${where}.fontSize is 8 to 96 px — ${raw.fontSize} was brought back to 14.`);
    else out.fontSize = raw.fontSize;
  }
  if (raw.color !== undefined) {
    if (!isColor(raw.color) && raw.color !== '') problems.push(`${where}.color is a CSS color or empty.`);
    else out.color = raw.color;
  }
  for (const k of ['min', 'max']) {
    if (raw[k] === undefined || raw[k] === null || raw[k] === '') continue;
    if (!isFinite(raw[k])) problems.push(`${where}.${k} is a number, or left out.`);
    else out[k] = raw[k];
  }
  if (out.min !== undefined && out.max !== undefined && out.min >= out.max) {
    problems.push(`${where}.min has to stay below its max — both were left out.`);
    delete out.min;
    delete out.max;
  }
  if (raw.unit !== undefined) out.unit = text(raw.unit, 16) ?? '';
  return out;
}

/**
 * A whole spec as it is kept: what is missing comes from `defaultChartSpec`, what is wrong is brought back into
 * range (each with a line in `problems`), and the dataset is cleaned. Never throws; an empty or broken value comes
 * back as the default chart, with its problems said — the editor shows them, the clip is not lost.
 */
export function cleanChartSpec(value) {
  const problems = [];
  if (!isObject(value)) {
    return { spec: defaultChartSpec('bar'), problems: ['the chart spec is not an object — the default chart was brought back.'] };
  }
  let kind = CHART_KINDS.includes(value.kind) ? value.kind : null;
  if (!kind) problems.push(`kind "${value.kind ?? ''}" is not a chart kind — the default one was brought back.`);
  kind ??= 'bar';
  const spec = defaultChartSpec(kind);
  spec.title = text(value.title, CHART_LIMITS.titleLength) ?? '';
  const dataset = cleanChartDataset(value.dataset, kind);
  spec.dataset = dataset.dataset;
  problems.push(...dataset.problems.map((p) => `dataset: ${p}`));
  if (isObject(value.axes)) {
    spec.axes.x = cleanAxis(value.axes.x, problems, 'axes.x');
    spec.axes.y = cleanAxis(value.axes.y, problems, 'axes.y');
    if (!chartKindHasAxes(kind)) { spec.axes.x.visible = false; spec.axes.y.visible = false; }
  }
  if (isObject(value.legend)) {
    if (value.legend.visible !== undefined) spec.legend.visible = value.legend.visible === true;
    if (value.legend.position !== undefined) {
      if (CHART_LEGEND_POSITIONS.includes(value.legend.position)) spec.legend.position = value.legend.position;
      else problems.push(`legend.position "${value.legend.position}" is not one of ${CHART_LEGEND_POSITIONS.join(' / ')} — top was brought back.`);
    }
    const legend = cleanAxis(value.legend, problems, 'legend');
    spec.legend.fontSize = legend.fontSize;
    spec.legend.color = legend.color;
  }
  if (isObject(value.format)) {
    const f = value.format;
    if (f.decimals !== undefined) {
      const n = Math.round(numberFrom(f.decimals));
      if (!isFinite(numberFrom(f.decimals)) || n < 0 || n > 6) problems.push('format.decimals is 0 to 6 — it was brought back to 0.');
      else spec.format.decimals = n;
    }
    for (const [k, most] of [['unit', 16], ['suffix', 16], ['prefix', 16]]) {
      if (f[k] !== undefined) spec.format[k] = text(f[k], most) ?? '';
    }
    if (f.compact !== undefined) spec.format.compact = f.compact === true;
    if (f.thousandsSeparator !== undefined) spec.format.thousandsSeparator = f.thousandsSeparator === true;
  }
  if (isObject(value.style)) {
    const s = value.style;
    if (Array.isArray(s.palette)) {
      const palette = s.palette.filter((c) => isColor(c)).map((c) => c.trim()).slice(0, CHART_LIMITS.paletteSize);
      if (palette.length) spec.style.palette = palette;
      else problems.push('style.palette had no colors in it — the default palette stays.');
    }
    if (isObject(s.background)) {
      if (s.background.transparent !== undefined) spec.style.background.transparent = s.background.transparent === true;
      if (s.background.color !== undefined && (isColor(s.background.color) || s.background.color === '')) spec.style.background.color = s.background.color;
      if (s.background.opacity !== undefined) {
        if (!isFinite(s.background.opacity) || s.background.opacity < 0 || s.background.opacity > 1) problems.push('style.background.opacity is 0 to 1 — it was brought back to 1.');
        else spec.style.background.opacity = s.background.opacity;
      }
    }
    if (isObject(s.border)) {
      if (s.border.visible !== undefined) spec.style.border.visible = s.border.visible === true;
      if (s.border.color !== undefined && isColor(s.border.color)) spec.style.border.color = s.border.color;
      if (s.border.width !== undefined) {
        if (!isFinite(s.border.width) || s.border.width < 0 || s.border.width > 40) problems.push('style.border.width is 0 to 40 px — it was brought back to 1.');
        else spec.style.border.width = s.border.width;
      }
    }
    const ranges = [['innerRadius', 0, 1], ['outerRadius', 0, 1], ['cornerRadius', 0, 40], ['barGap', 0, 1], ['lineWidth', 0.5, 20], ['pointRadius', 0, 20], ['startValue', -1e12, 1e12]];
    for (const [k, min, max] of ranges) {
      if (s[k] === undefined || s[k] === null || s[k] === '') continue;
      if (!isFinite(s[k])) problems.push(`style.${k} is a number, or left out.`);
      else if (s[k] < min || s[k] > max) problems.push(`style.${k} is ${min} to ${max} — it was brought back into range.`);
      else spec.style[k] = s[k];
    }
    if (s.fontFamily !== undefined) spec.style.fontFamily = text(s.fontFamily, 120) ?? '';
    if (s.textColor !== undefined) {
      if (!isColor(s.textColor) && s.textColor !== '') problems.push('style.textColor is a CSS color or empty.');
      else spec.style.textColor = s.textColor;
    }
    if (s.showValues !== undefined) spec.style.showValues = s.showValues === true;
    /* a donut whose radiis crossed: back to the defaults, said */
    if (kind === 'donut' && (spec.style.innerRadius ?? 0) >= (spec.style.outerRadius ?? 1)) {
      problems.push('style.innerRadius has to stay below its outerRadius — both were brought back.');
      delete spec.style.innerRadius;
      delete spec.style.outerRadius;
    }
  }
  if (isObject(value.animation)) {
    const a = value.animation;
    if (a.type !== undefined) {
      if (CHART_ANIMATIONS.includes(a.type)) spec.animation.type = a.type;
      else problems.push(`animation.type "${a.type}" is not one of ${CHART_ANIMATIONS.join(' / ')}.`);
    }
    if (a.durationMs !== undefined) {
      if (!isFinite(a.durationMs) || a.durationMs < 100 || a.durationMs > 10000) problems.push('animation.durationMs is 100 to 10000 ms — it was brought back to 800.');
      else spec.animation.durationMs = Math.round(a.durationMs);
    }
    if (a.staggerMs !== undefined) {
      if (!isFinite(a.staggerMs) || a.staggerMs < 0 || a.staggerMs > 2000) problems.push('animation.staggerMs is 0 to 2000 ms — it was brought back to 120.');
      else spec.animation.staggerMs = Math.round(a.staggerMs);
    }
    if (a.mode !== undefined) {
      if (a.mode === 'together' || a.mode === 'sequence') spec.animation.mode = a.mode;
      else problems.push(`animation.mode "${a.mode}" is together or sequence.`);
    }
    if (a.easing !== undefined) {
      if (CHART_EASINGS.includes(a.easing)) spec.animation.easing = a.easing;
      else problems.push(`animation.easing "${a.easing}" is not one of ${CHART_EASINGS.join(' / ')}.`);
    }
    if (a.delayMs !== undefined) {
      if (!isFinite(a.delayMs) || a.delayMs < 0 || a.delayMs > 10000) problems.push('animation.delayMs is 0 to 10000 ms — it was brought back to 0.');
      else spec.animation.delayMs = Math.round(a.delayMs);
    }
  }
  if (value.templateId !== undefined) spec.templateId = text(value.templateId, 120) ?? undefined;
  if (value.editable !== undefined) spec.editable = value.editable === true;
  return { spec, problems };
}

/* ── clip attributes ─────────────────────────────────────────────────────── */

/** The attrs a clip carries a chart by: the spec as JSON (minified), its kind alone, and whether it may change. */
export function chartClipAttrs(spec) {
  const cleaned = cleanChartSpec(spec).spec;
  return {
    [CHART_ATTR.spec]: JSON.stringify(cleaned),
    [CHART_ATTR.kind]: cleaned.kind,
    [CHART_ATTR.editable]: cleaned.editable === false ? 'false' : 'true',
  };
}

/**
 * The spec a clip's attrs hold: `{ spec, problems }`, the spec null when the attribute is not there at all. A
 * broken JSON comes back as the default chart with its problems said (the editor shows them) — never a throw.
 */
export function readChartClipAttrs(attrs) {
  const raw = isObject(attrs) ? attrs[CHART_ATTR.spec] : undefined;
  if (typeof raw !== 'string' || !raw.trim()) return { spec: null, problems: [`no ${CHART_ATTR.spec} attribute on the clip.`] };
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return { spec: null, problems: [`${CHART_ATTR.spec} does not read as JSON.`] };
  }
  const { spec, problems } = cleanChartSpec(value);
  return { spec, problems };
}

/* ── numbers as words ────────────────────────────────────────────────────── */

/**
 * A value as a chart shows it: its decimals, thousands grouped or the whole shortened (`12000` → `12k`), then its
 * unit, suffix and prefix around it, each exactly where it was asked. A value that is not a number reads as 0.
 */
export function formatChartNumber(value, format = {}) {
  const f = isObject(format) ? format : {};
  const decimals = Math.round(numberFrom(f.decimals)) || 0;
  const v = isFinite(value) ? value : 0;
  let body;
  let mark = '';
  if (f.compact === true) {
    const abs = Math.abs(v);
    if (abs >= 1e9) { body = v / 1e9; mark = 'B'; }
    else if (abs >= 1e6) { body = v / 1e6; mark = 'M'; }
    else if (abs >= 1e3) { body = v / 1e3; mark = 'k'; }
  }
  if (mark) {
    body = decimals > 0 ? body.toFixed(decimals) : String(Math.round(body * 10) / 10);
  } else {
    body = Math.abs(v) >= 1e21 ? v.toExponential(0) : v.toFixed(clamp(decimals, 0, 6));
    if (f.thousandsSeparator === true) {
      const [whole, dot] = body.split('.');
      body = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dot !== undefined ? `.${dot}` : '');
    }
  }
  const unit = typeof f.unit === 'string' ? f.unit : '';
  const suffix = typeof f.suffix === 'string' ? f.suffix : '';
  const prefix = typeof f.prefix === 'string' ? f.prefix : '';
  return `${prefix}${body}${mark}${unit}${suffix}`;
}

/* ── animation, one frame at a time ──────────────────────────────────────── */

/** An easing by its name; `spring` draws as an ease-out for now. */
export function applyChartEasing(p, easing = 'linear') {
  const x = clamp01(p);
  if (easing === 'ease-out' || easing === 'spring') return 1 - (1 - x) ** 3;
  if (easing === 'ease-in-out') return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
  return x;
}

/**
 * How far a chart's animation has come `localMs` into its clip, from the spec's animation alone — the one function
 * the stage, the editor's preview and the export all draw from, so a frame is the same everywhere. `count` is how
 * many elements take part (a bar chart's categories, a line's series, a pie's segments).
 *
 * Returns `{ global, items, phase }`: the whole animation's progress and each element's, both 0 to 1 and already
 * eased, and whether the animation is still before, playing, or done. The same inputs always give the same output.
 */
export function chartAnimationProgress(localMs, animation, count = 0) {
  const a = isObject(animation) ? animation : defaultChartSpec('bar').animation;
  const n = Math.max(0, Math.round(numberFrom(count)));
  if (a.type === 'none') return { global: 1, items: Array.from({ length: n }, () => 1), phase: 'done' };
  const duration = clamp(numberFrom(a.durationMs) || 800, 1, 1e6);
  const stagger = clamp(numberFrom(a.staggerMs) || 0, 0, 1e6);
  const delay = clamp(numberFrom(a.delayMs) || 0, 0, 1e6);
  const raw = (localMs - delay) / duration;
  const global = clamp01(raw);
  const items = Array.from({ length: n }, (_, i) => {
    /* mode sequence staggers the elements; a type of sequence is staggering itself (§10.2: 依次出现) */
    const start = a.mode === 'sequence' || a.type === 'sequence' ? i * stagger : 0;
    const p = (localMs - delay - start) / duration;
    return applyChartEasing(p, a.easing);
  });
  const phase = raw <= 0 ? 'before' : global >= 1 ? 'done' : 'playing';
  return { global, items, phase };
}

/** The whole length an animation takes for `count` elements, in ms (its delay, its staggers, its duration). */
export function chartAnimationTotalMs(animation, count = 0) {
  const a = isObject(animation) ? animation : {};
  const duration = clamp(numberFrom(a.durationMs) || 800, 1, 1e6);
  const stagger = clamp(numberFrom(a.staggerMs) || 0, 0, 1e6);
  const delay = clamp(numberFrom(a.delayMs) || 0, 0, 1e6);
  const staggers = a.mode === 'sequence' || a.type === 'sequence' ? Math.max(0, Math.round(numberFrom(count)) - 1) * stagger : 0;
  return delay + staggers + duration;
}

/* ── CSV, in and out ─────────────────────────────────────────────────────── */

/** One CSV row cut at `delim`, quotes read (`"a,b"` one cell, `""` a quote). */
function csvRow(line, delim) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) { cells.push(cell); cell = ''; }
    else cell += ch;
  }
  cells.push(cell);
  return cells;
}

/**
 * CSV text as a dataset: the first row the series' names, the first column the categories' labels, the delimiter
 * sniffed among comma, semicolon and tab, empty values 0, a header taken twice given `-2`, `-3`. `null` with what
 * is wrong said when the text holds no table at all. The limits apply as in `cleanChartDataset`.
 */
export function csvToChartDataset(csv) {
  const problems = [];
  if (typeof csv !== 'string' || !csv.trim()) return { dataset: null, problems: ['the file holds no text.'] };
  const lines = csv.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');
  if (lines.length < 2) return { dataset: null, problems: ['the file needs a header row and at least one row of values.'] };
  const head = lines[0];
  const counts = [',', ';', '\t'].map((d) => ({ d, n: head.split(d).length })).sort((a, b) => b.n - a.n);
  const delim = counts[0].n > 1 ? counts[0].d : ',';
  const header = csvRow(head, delim);
  if (header.length < 2) return { dataset: null, problems: ['the header row needs a label column and at least one series column.'] };
  const names = [];
  for (let i = 1; i < header.length; i++) {
    let name = header[i].trim() || `Series ${i}`;
    for (let k = 2; names.includes(name); k++) name = `${header[i].trim() || `Series ${i}`}-${k}`;
    names.push(name.slice(0, CHART_LIMITS.seriesNameLength));
  }
  const rows = lines.slice(1, 1 + CHART_LIMITS.categories);
  if (lines.length - 1 > CHART_LIMITS.categories) problems.push(`${lines.length - 1} rows is more than the ${CHART_LIMITS.categories} a chart takes — the rest were left out.`);
  const labels = [];
  const values = names.map(() => []);
  rows.forEach((line, ri) => {
    const cells = csvRow(line, delim);
    labels.push(labelFrom(cells[0], ri));
    for (let i = 1; i <= names.length; i++) values[i - 1]?.push(numberFrom(cells[i]));
  });
  const series = names.map((name, si) => ({ id: `s${si + 1}`, name, values: values[si] }));
  const { dataset } = cleanChartDataset({ labels, series }, 'bar');
  return { dataset, problems };
}

/** A dataset as CSV text: the labels' column, then one column a series; a label or name with a comma in it, quoted. */
export function chartDatasetToCsv(dataset) {
  const { dataset: clean } = cleanChartDataset(dataset, 'bar');
  const cell = (v) => {
    const t = String(v ?? '');
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const head = ['', ...clean.series.map((s) => cell(s.name))];
  const rows = clean.labels.map((label, i) => [cell(label), ...clean.series.map((s) => cell(s.values[i] ?? 0))]);
  return [head, ...rows].map((r) => r.join(',')).join('\n');
}
