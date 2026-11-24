/**
 * The chart as React draws it in the editor: the library card's thumbnail, the editor panel's preview and the
 * animation's replay. The stage and the export draw the runtime page instead (one renderer there, see
 * library/charts/chart/files/chart.html); this one works on the same spec and the same math
 * (src/chart-spec.mjs), so what the editor shows while editing is what the clip will draw.
 */
import { applyChartEasing, chartAnimationProgress, formatChartNumber } from '../../../../../../src/chart-spec.mjs';
import type { ChartAnimationProgress, ChartSpec } from '@/lib/chart/types';
import { chartItemCount } from '@/lib/chart/types';
import { seriesColor } from '@/lib/chart/palette';

const n = (v: number) => (Math.round(v * 100) / 100).toString();
const FONT_STACK = `'Segoe UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif`;

type Progress = ChartAnimationProgress;
type Box = { w: number; h: number; top: number; bottom: number; left: number; right: number };

const inkOf = (spec: ChartSpec) => (spec.style.textColor || '#ffffff');
const familyOf = (spec: ChartSpec) => (spec.style.fontFamily?.trim() || FONT_STACK);

function words(spec: ChartSpec, v: number): string {
  return formatChartNumber(v, spec.format);
}

function Text({ spec, x, y, children, size = 14, anchor = 'start', weight, opacity = 1, fill }: {
  spec: ChartSpec; x: number; y: number; children: string; size?: number; anchor?: 'start' | 'middle' | 'end'; weight?: number; opacity?: number; fill?: string;
}) {
  return (
    <text x={n(x)} y={n(y)} fill={fill ?? inkOf(spec)} fontFamily={familyOf(spec)} fontSize={n(size)}
      textAnchor={anchor} fontWeight={weight} opacity={opacity}>
      {children}
    </text>
  );
}

function chrome(spec: ChartSpec, w: number, h: number): React.ReactNode {
  const nodes: React.ReactNode[] = [];
  const bg = spec.style.background;
  if (!bg.transparent && bg.color) {
    nodes.push(<rect key="bg" x={0} y={0} width={n(w)} height={n(h)} rx={n(spec.style.cornerRadius ?? 0)} fill={bg.color} opacity={n(Math.min(1, Math.max(0, bg.opacity ?? 1)))} />);
  }
  const border = spec.style.border;
  if (border?.visible && border.width > 0) {
    nodes.push(<rect key="bd" x={n(border.width / 2)} y={n(border.width / 2)} width={n(w - border.width)} height={n(h - border.width)} fill="none" stroke={border.color} strokeWidth={n(border.width)} />);
  }
  return nodes;
}

function titleOf(spec: ChartSpec, w: number): React.ReactNode {
  if (!spec.title) return null;
  return <Text spec={spec} x={w / 2} y={30} anchor="middle" weight={600} size={18}>{spec.title}</Text>;
}

function legendBox(spec: ChartSpec, w: number, h: number, names: readonly string[]): { node: React.ReactNode; top: number; bottom: number; left: number; right: number } {
  if (!spec.legend.visible || !names.length) return { node: null, top: 0, bottom: 0, left: 0, right: 0 };
  const size = spec.legend.fontSize ?? 14;
  const color = spec.legend.color || inkOf(spec);
  const swatch = 12;
  const items = names.map((name, i) => ({ name, color: colorOf(spec, i), width: swatch + 8 + name.length * size * 0.62 }));
  const total = items.reduce((a, b) => a + b.width + 18, 0);
  if (spec.legend.position === 'left' || spec.legend.position === 'right') {
    const widest = Math.max(...items.map((it) => it.width), 40);
    const side = spec.legend.position === 'left' ? 6 : w - widest - 6;
    const y0 = Math.max(8, (h - items.length * 26) / 2);
    return {
      node: items.map((it, i) => (
        <g key={it.name}>
          <rect x={n(side)} y={n(y0 + i * 26 + 2)} width={swatch} height={swatch} rx={3} fill={it.color} />
          <Text spec={spec} x={side + swatch + 8} y={y0 + i * 26 + swatch} size={size} fill={color}>{it.name}</Text>
        </g>
      )),
      top: 0, bottom: 0, left: spec.legend.position === 'left' ? widest + 16 : 0, right: spec.legend.position === 'right' ? widest + 16 : 0,
    };
  }
  let x = Math.max(6, (w - total) / 2);
  const y = spec.legend.position === 'top' ? (spec.title ? 52 : 22) : h - 14;
  const node = items.map((it) => {
    const at = x;
    x += it.width + 18;
    return (
      <g key={it.name}>
        <rect x={n(at)} y={n(y - swatch + 3)} width={swatch} height={swatch} rx={3} fill={it.color} />
        <Text spec={spec} x={at + swatch + 8} y={y + 3} size={size} fill={color}>{it.name}</Text>
      </g>
    );
  });
  return { node, top: spec.legend.position === 'top' ? 30 : 0, bottom: spec.legend.position === 'bottom' ? 34 : 0, left: 0, right: 0 };
}

function colorOf(spec: ChartSpec, i: number): string {
  const segmented = spec.kind === 'pie' || spec.kind === 'donut';
  const s = spec.dataset.series[Math.min(i, spec.dataset.series.length - 1)];
  if (segmented && s?.segmentColors?.[i]) return s.segmentColors[i]!;
  if (!segmented && s?.color) return s.color;
  return seriesColor(spec, i);
}

function scaleOf(spec: ChartSpec) {
  const values = spec.dataset.series.flatMap((s) => s.values).filter(Number.isFinite);
  const saidMin = Number.isFinite(spec.axes.y.min) ? spec.axes.y.min : undefined;
  const saidMax = Number.isFinite(spec.axes.y.max) ? spec.axes.y.max : undefined;
  let lo = saidMin ?? Math.min(0, ...values);
  let hi = saidMax ?? Math.max(0, ...values);
  if (!(hi > lo)) hi = lo + 1;
  if (saidMin === undefined) lo = Math.min(lo, 0);
  if (saidMax === undefined) hi = hi * 1.06 + (hi === 0 ? 1 : 0);
  return { lo, hi, step: (hi - lo) / 4, at: (v: number) => (v - lo) / (hi - lo) };
}

function boxOf(spec: ChartSpec, w: number, h: number, legend: ReturnType<typeof legendBox>): Box {
  return { w, h, top: (spec.title ? 44 : 8) + legend.top, bottom: legend.bottom, left: legend.left, right: legend.right };
}

/* ── the kinds ── */

function Bars({ spec, box, progress, horizontal }: { spec: ChartSpec; box: Box; progress: Progress; horizontal: boolean }) {
  const { labels, series } = spec.dataset;
  const scale = scaleOf(spec);
  const catSize = Math.max(...labels.map((t) => t.length), 1) * (spec.axes.x.fontSize ?? 13) * 0.62;
  const padL = 16 + box.left + (horizontal && spec.axes.x.visible ? Math.min(140, catSize) + 12 : spec.axes.y.visible && !horizontal ? 54 : 0);
  const padR = 16 + box.right + (spec.axes.y.visible && horizontal ? 64 : 0);
  const padT = 12 + box.top;
  const padB = 14 + box.bottom + (spec.axes.x.visible ? (horizontal ? 30 : 26) : 10);
  const pw = Math.max(10, box.w - padL - padR);
  const ph = Math.max(10, box.h - padT - padB);
  const nodes: React.ReactNode[] = [];
  if (spec.axes.y.visible) {
    for (let i = 0; i <= 4; i++) {
      const tick = scale.lo + scale.step * i;
      if (horizontal) {
        const x = padL + scale.at(tick) * pw;
        nodes.push(<line key={`g${i}`} x1={n(x)} y1={n(padT)} x2={n(x)} y2={n(padT + ph)} stroke={inkOf(spec)} strokeOpacity={0.14} />);
        nodes.push(<Text key={`t${i}`} spec={spec} x={x} y={padT + ph + 18} anchor="middle" size={spec.axes.y.fontSize ?? 12} opacity={0.75} fill={spec.axes.y.color || undefined}>{words(spec, tick)}</Text>);
      } else {
        const y = padT + (1 - scale.at(tick)) * ph;
        nodes.push(<line key={`g${i}`} x1={n(padL)} y1={n(y)} x2={n(padL + pw)} y2={n(y)} stroke={inkOf(spec)} strokeOpacity={0.14} />);
        nodes.push(<Text key={`t${i}`} spec={spec} x={padL - 8} y={y + 4} anchor="end" size={spec.axes.y.fontSize ?? 12} opacity={0.75} fill={spec.axes.y.color || undefined}>{words(spec, tick)}</Text>);
      }
    }
  }
  const zeroX = padL + scale.at(0) * pw;
  const zeroY = padT + (1 - scale.at(Math.max(scale.lo, Math.min(scale.hi, 0)))) * ph;
  const slot = (horizontal ? ph : pw) / Math.max(1, labels.length);
  const bars = series.length;
  const unit = Math.max(1, (slot * (1 - (spec.style.barGap ?? 0.25) / 2)) / bars);
  const barH = horizontal ? Math.min(unit * 0.72, unit) : unit;
  labels.forEach((cat, ci) => {
    const start = (horizontal ? padT : padL) + slot * (ci + 0.5) - (bars * (horizontal ? barH : unit)) / 2 + (slot * (spec.style.barGap ?? 0.25)) / 8;
    series.forEach((s, si) => {
      const p = progress.items[ci] ?? 1;
      const v = s.values[ci] ?? 0;
      const color = colorOf(spec, si);
      if (horizontal) {
        const len = (scale.at(v) - scale.at(0)) * pw * p;
        const y = start + si * barH;
        const x0 = Math.min(zeroX, zeroX + len);
        nodes.push(
          <rect key={`b${ci}-${si}`} x={n(x0)} y={n(y)} width={n(Math.abs(len))} height={n(barH)} fill={color}
            rx={n(Math.min(spec.style.cornerRadius ?? 0, Math.abs(len) / 2, barH / 2))} />,
        );
        if (spec.style.showValues && p > 0.95) {
          nodes.push(<Text key={`v${ci}-${si}`} spec={spec} x={zeroX + len + (v >= 0 ? 6 : -6)} y={y + barH * 0.6} anchor={v >= 0 ? 'start' : 'end'} size={Math.min(13, barH * 0.7)} opacity={0.85}>{words(spec, v)}</Text>);
        }
      } else {
        const len = (scale.at(v) - scale.at(0)) * ph * p;
        const y0 = Math.min(zeroY, zeroY - len);
        nodes.push(
          <rect key={`b${ci}-${si}`} x={n(start + si * unit)} y={n(y0)} width={n(unit)} height={n(Math.abs(len))} fill={color}
            rx={n(Math.min(spec.style.cornerRadius ?? 0, Math.abs(len) / 2, unit / 2))} />,
        );
        if (spec.style.showValues && p > 0.95) {
          nodes.push(<Text key={`v${ci}-${si}`} spec={spec} x={start + si * unit + unit / 2} y={zeroY - len - 6} anchor="middle" size={Math.min(13, unit * 0.6)} opacity={0.85}>{words(spec, v)}</Text>);
        }
      }
    });
    if (spec.axes.x.visible) {
      const at = (horizontal ? padT : padL) + slot * (ci + 0.5);
      nodes.push(horizontal
        ? <Text key={`c${ci}`} spec={spec} x={padL - 8} y={at + 4} anchor="end" size={spec.axes.x.fontSize ?? 13} opacity={0.85} fill={spec.axes.x.color || undefined}>{cat}</Text>
        : <Text key={`c${ci}`} spec={spec} x={at} y={padT + ph + 20} anchor="middle" size={spec.axes.x.fontSize ?? 13} opacity={0.85} fill={spec.axes.x.color || undefined}>{cat}</Text>);
    }
  });
  return <>{nodes}</>;
}

function Lines({ spec, box, progress }: { spec: ChartSpec; box: Box; progress: Progress }) {
  const { labels, series } = spec.dataset;
  const scale = scaleOf(spec);
  const padL = 16 + box.left + (spec.axes.y.visible ? 54 : 0);
  const padT = 14 + box.top;
  const padB = 16 + box.bottom + (spec.axes.x.visible ? 26 : 8);
  const pw = Math.max(10, box.w - padL - 16 - box.right);
  const ph = Math.max(10, box.h - padT - padB);
  const nodes: React.ReactNode[] = [];
  if (spec.axes.y.visible) {
    for (let i = 0; i <= 4; i++) {
      const tick = scale.lo + scale.step * i;
      const y = padT + (1 - scale.at(tick)) * ph;
      nodes.push(<line key={`g${i}`} x1={n(padL)} y1={n(y)} x2={n(padL + pw)} y2={n(y)} stroke={inkOf(spec)} strokeOpacity={0.14} />);
      nodes.push(<Text key={`t${i}`} spec={spec} x={padL - 8} y={y + 4} anchor="end" size={spec.axes.y.fontSize ?? 12} opacity={0.75} fill={spec.axes.y.color || undefined}>{words(spec, tick)}</Text>);
    }
  }
  const stepX = pw / Math.max(1, labels.length - 1);
  const point = (ci: number, v: number) => ({ x: padL + stepX * ci, y: padT + (1 - scale.at(v)) * ph });
  series.forEach((s, si) => {
    const color = colorOf(spec, si);
    const p = progress.items[si] ?? 1;
    const pts = s.values.map((v, ci) => point(ci, v));
    const shown = Math.max(1, Math.ceil(pts.length * p));
    const vis = pts.slice(0, shown);
    const d = vis.map((pt, i) => `${i ? 'L' : 'M'} ${n(pt.x)} ${n(pt.y)}`).join(' ');
    if (pts.length === 1) {
      nodes.push(<circle key={`p${si}`} cx={n(pts[0].x)} cy={n(pts[0].y)} r={n(Math.max(2.5, spec.style.pointRadius ?? 3.5))} fill={color} opacity={n(p)} />);
    } else {
      nodes.push(<path key={`l${si}`} d={d} fill="none" stroke={color} strokeWidth={n(spec.style.lineWidth ?? 2.5)} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeDashoffset={n(1 - p)} />);
      const r = spec.style.pointRadius ?? 3.5;
      if (r > 0) for (const [i, pt] of vis.entries()) nodes.push(<circle key={`p${si}-${i}`} cx={n(pt.x)} cy={n(pt.y)} r={n(r)} fill={color} />);
    }
    if (spec.style.showValues && vis.length) {
      const last = vis[vis.length - 1]!;
      nodes.push(<Text key={`v${si}`} spec={spec} x={last.x} y={last.y - 10} anchor="middle" size={12} fill={color}>{words(spec, s.values[vis.length - 1] ?? 0)}</Text>);
    }
  });
  if (spec.axes.x.visible) {
    labels.forEach((cat, ci) => {
      nodes.push(<Text key={`c${ci}`} spec={spec} x={padL + stepX * ci} y={padT + ph + 20} anchor={ci === 0 ? 'start' : ci === labels.length - 1 ? 'end' : 'middle'} size={spec.axes.x.fontSize ?? 13} opacity={0.85} fill={spec.axes.x.color || undefined}>{cat}</Text>);
    });
  }
  return <>{nodes}</>;
}

function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const x = (r: number, a: number) => n(cx + r * Math.cos(a));
  const y = (r: number, a: number) => n(cy + r * Math.sin(a));
  if (r0 <= 0.01) return `M ${x(r1, a0)} ${y(r1, a0)} A ${n(r1)} ${n(r1)} 0 ${large} 1 ${x(r1, a1)} ${y(r1, a1)} L ${n(cx)} ${n(cy)} Z`;
  return `M ${x(r0, a0)} ${y(r0, a0)} L ${x(r1, a0)} ${y(r1, a0)} A ${n(r1)} ${n(r1)} 0 ${large} 1 ${x(r1, a1)} ${y(r1, a1)} L ${x(r0, a1)} ${y(r0, a1)} A ${n(r0)} ${n(r0)} 0 ${large} 0 ${x(r0, a0)} ${y(r0, a0)} Z`;
}

function Round({ spec, box, progress }: { spec: ChartSpec; box: Box; progress: Progress }) {
  const donut = spec.kind === 'donut';
  const s = spec.dataset.series[0];
  const padL = 16 + box.left;
  const padT = 14 + box.top;
  const pw = Math.max(10, box.w - padL - 16 - box.right);
  const ph = Math.max(10, box.h - padT - 14 - box.bottom);
  const cx = padL + pw / 2;
  const cy = padT + ph / 2;
  const outer = (Math.min(1, Math.max(0.1, spec.style.outerRadius ?? 0.95)) * Math.min(pw, ph)) / 2;
  const inner = donut ? (Math.min(1, Math.max(0, spec.style.innerRadius ?? 0.62)) * Math.min(pw, ph)) / 2 : 0;
  const total = (s?.values ?? []).reduce((a, b) => a + Math.max(0, b), 0);
  const nodes: React.ReactNode[] = [];
  let a = -Math.PI / 2;
  (s?.values ?? []).forEach((v, i) => {
    const p = progress.items[i] ?? 1;
    const share = total > 0 ? Math.max(0, v) / total : 0;
    const sweep = share * Math.PI * 2 * p;
    const a0 = a;
    const a1 = a + sweep;
    a = a1;
    if (sweep <= 0.0001) return;
    const color = colorOf(spec, i);
    if (sweep >= Math.PI * 2 - 0.0005) {
      nodes.push(inner > 0.01
        ? <circle key={`s${i}`} cx={n(cx)} cy={n(cy)} r={n((inner + outer) / 2)} fill="none" stroke={color} strokeWidth={n(outer - inner)} />
        : <circle key={`s${i}`} cx={n(cx)} cy={n(cy)} r={n(outer)} fill={color} />);
      return;
    }
    nodes.push(<path key={`s${i}`} d={arcPath(cx, cy, inner, outer, a0, a1)} fill={color}
      stroke={donut && (spec.style.cornerRadius ?? 0) > 0 ? color : undefined}
      strokeWidth={donut && (spec.style.cornerRadius ?? 0) > 0 ? Math.min(12, spec.style.cornerRadius ?? 0) : undefined}
      strokeLinejoin={donut && (spec.style.cornerRadius ?? 0) > 0 ? 'round' : undefined} />);
    if (spec.style.showValues && p >= 1) {
      const mid = (a0 + a1) / 2;
      const at = donut ? (inner + outer) / 2 : outer + 14;
      nodes.push(<Text key={`v${i}`} spec={spec} x={cx + at * Math.cos(mid)} y={cy + at * Math.sin(mid)} anchor="middle" size={12} opacity={0.9}>{words(spec, v)}</Text>);
    }
  });
  if (donut) {
    nodes.push(<Text key="total" spec={spec} x={cx} y={cy + 8} anchor="middle" weight={600} size={Math.min(26, outer * 0.34)} opacity={0.92}>{words(spec, total)}</Text>);
  }
  return <>{nodes}</>;
}

function Counter({ spec, box, progress }: { spec: ChartSpec; box: Box; progress: Progress }) {
  const target = spec.dataset.series[0]?.values[0] ?? 0;
  const start = Number.isFinite(spec.style.startValue) ? spec.style.startValue! : 0;
  const eased = progress.items[0] ?? 1;
  const v = start + (target - start) * eased;
  const size = Math.min(box.w * 0.22, box.h * 0.42, 160);
  const head = spec.title || spec.dataset.series[0]?.name || '';
  /* a caption the cleaning named itself (`Category 1`) says nothing: only one the person wrote shows */
  const caption = spec.dataset.labels[0] && !/^Category \d+$/.test(spec.dataset.labels[0]) ? spec.dataset.labels[0] : '';
  return (
    <>
      {head ? <Text spec={spec} x={box.w / 2} y={box.h / 2 - size * 0.52} anchor="middle" size={Math.max(14, size * 0.28)} opacity={0.75}>{head}</Text> : null}
      <Text spec={spec} x={box.w / 2} y={box.h / 2 + size * 0.3} anchor="middle" weight={700} size={size} fill={colorOf(spec, 0)}>{words(spec, v)}</Text>
      {caption ? <Text spec={spec} x={box.w / 2} y={box.h / 2 + size * 0.3 + Math.max(22, size * 0.2)} anchor="middle" size={Math.max(12, size * 0.16)} opacity={0.7}>{caption}</Text> : null}
    </>
  );
}

function Progress({ spec, box, progress }: { spec: ChartSpec; box: Box; progress: Progress }) {
  const value = Math.max(0, spec.dataset.series[0]?.values[0] ?? 0);
  /* without a total of its own, the value reads against 100 (a progress says a percent) */
  const max = Math.max(Number.isFinite(spec.axes.y.max) && spec.axes.y.max! > 0 ? spec.axes.y.max! : 0, value, 100);
  const fill = colorOf(spec, 0);
  const trackColor = spec.style.palette[1] ?? inkOf(spec);
  const h = Math.min(64, Math.max(14, box.h * 0.22));
  const y = box.h / 2 - h / 2 + (spec.dataset.labels[0] || spec.style.showValues !== false ? -12 : 0);
  const w = Math.max(10, box.w - 32);
  const radius = Math.min(spec.style.cornerRadius ?? 0, h / 2);
  const p = progress.items[0] ?? 1;
  return (
    <>
      <rect x={16} y={n(y)} width={n(w)} height={n(h)} rx={n(radius)} fill={trackColor} opacity={0.16} />
      {/* the fill grows to the value's share of the whole, by the animation's progress */}
      {p > 0 ? <rect x={16} y={n(y)} width={n(w * (value / max) * p)} height={n(h)} rx={n(radius)} fill={fill} /> : null}
      {spec.dataset.labels[0] || spec.dataset.series[0]?.name
        ? <Text spec={spec} x={16} y={y - 10} size={14} opacity={0.8}>{spec.dataset.labels[0] || spec.dataset.series[0]?.name}</Text>
        : null}
      {spec.style.showValues !== false
        ? <Text spec={spec} x={16 + w} y={y - 10} anchor="end" size={14} opacity={0.8}>{`${words(spec, value)} · ${Math.round((value / max) * 100)}%`}</Text>
        : null}
    </>
  );
}

function Placeholder({ spec, box }: { spec: ChartSpec; box: Box }) {
  return (
    <>
      <rect x={n(box.w / 2 - 150)} y={n(box.h / 2 - 34)} width={300} height={68} rx={12} fill={inkOf(spec)} opacity={0.08} />
      <Text spec={spec} x={box.w / 2} y={box.h / 2 - 4} anchor="middle" weight={600} size={18} opacity={0.75}>{spec.kind}</Text>
      <Text spec={spec} x={box.w / 2} y={box.h / 2 + 20} anchor="middle" size={12} opacity={0.55}>not drawn in this version</Text>
    </>
  );
}

/** The whole chart at `progress`, drawn into `w` × `h`. */
export function ChartRenderer({ spec, progress, w, h }: { spec: ChartSpec; progress: Progress; w: number; h: number }) {
  const names = spec.kind === 'pie' || spec.kind === 'donut' ? spec.dataset.labels : spec.dataset.series.map((s) => s.name);
  const legend = legendBox(spec, w, h, names);
  const box = boxOf(spec, w, h, legend);
  return (
    <svg width={n(w)} height={n(h)} viewBox={`0 0 ${n(w)} ${n(h)}`} xmlns="http://www.w3.org/2000/svg">
      {chrome(spec, w, h)}
      {titleOf(spec, w)}
      {legend.node}
      {spec.kind === 'counter' ? <Counter spec={spec} box={box} progress={progress} />
        : spec.kind === 'progress' ? <Progress spec={spec} box={box} progress={progress} />
        : spec.kind === 'pie' || spec.kind === 'donut' ? <Round spec={spec} box={box} progress={progress} />
        : spec.kind === 'line' ? <Lines spec={spec} box={box} progress={progress} />
        : spec.kind === 'bar' || spec.kind === 'bar-horizontal' ? <Bars spec={spec} box={box} progress={progress} horizontal={spec.kind === 'bar-horizontal'} />
        : <Placeholder spec={spec} box={box} />}
    </svg>
  );
}

/** The chart at `t` seconds into its clip (the preview and the panel's replay draw from this). */
export function ChartAt({ spec, t, w, h }: { spec: ChartSpec; t: number; w: number; h: number }) {
  const progress = chartAnimationProgress(t * 1000, spec.animation, chartItemCount(spec));
  return <ChartRenderer spec={spec} progress={progress} w={w} h={h} />;
}

/** The chart as it stands when its animation is done (the drawer's thumbnail). */
export function ChartStill({ spec, w, h }: { spec: ChartSpec; w: number; h: number }) {
  const count = chartItemCount(spec);
  const items = Array.from({ length: count }, () => 1);
  return <ChartRenderer spec={spec} progress={{ global: 1, items, phase: 'done' }} w={w} h={h} />;
}

/** One easing, for the panel's little curve sketch. */
export { applyChartEasing };
