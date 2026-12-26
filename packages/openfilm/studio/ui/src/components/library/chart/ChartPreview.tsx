/**
 * The editor panel's picture of the chart: what it stands as when its animation is done, and a replay that runs
 * the animation once from its first frame — the editor's own preview; the stage draws the clip itself.
 */
import React from 'react';
import type { ChartSpec } from '@/lib/chart/types';
import { chartItemCount } from '@/lib/chart/types';
import { chartAnimationProgress } from '../../../../../../src/chart-spec.mjs';
import { ChartRenderer } from './ChartRenderer';
import { useT } from '@/i18n';

const easingCurve = (easing: string): string => {
  const pts: string[] = [];
  for (let i = 0; i <= 20; i++) {
    const p = i / 20;
    const x = easing === 'linear' ? p
      : easing === 'ease-out' || easing === 'spring' ? 1 - (1 - p) ** 3
      : p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
    pts.push(`${n(p)},${n(1 - x)}`);
  }
  return `M ${pts.join(' L ')}`;
};
const n = (v: number) => (Math.round(v * 100) / 100).toString();

/** The chart at its final state, at whatever size the panel gives it. */
export function ChartStillPreview({ spec, w, h }: { spec: ChartSpec; w: number; h: number }) {
  const items = Array.from({ length: chartItemCount(spec) }, () => 1);
  return (
    <div className="flex items-center justify-center overflow-hidden rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]" style={{ height: h }}>
      <div style={{ width: w, height: h }}>
        <ChartRenderer spec={spec} progress={{ global: 1, items, phase: 'done' }} w={w} h={h} />
      </div>
    </div>
  );
}

/** The chart running its animation once, from 0 to its end (a replay button starts it again). */
export function ChartAnimationPreview({ spec, w, h }: { spec: ChartSpec; w: number; h: number }) {
  const t = useT();
  const count = chartItemCount(spec);
  const [run, setRun] = React.useState(0);
  const [tSec, setTSec] = React.useState(0);
  const raf = React.useRef(0);
  React.useEffect(() => {
    const t0 = performance.now();
    const total = Math.max(200, spec.animation.delayMs + (spec.animation.mode === 'sequence' ? Math.max(0, count - 1) * spec.animation.staggerMs : 0) + spec.animation.durationMs) + 250;
    const step = () => {
      const at = (performance.now() - t0) / 1000;
      if (at * 1000 >= total) { setTSec(total / 1000); return; }
      setTSec(at);
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [run, spec.animation, count]);
  const progress = chartAnimationProgress(tSec * 1000, spec.animation, count);
  const ms = Math.round(progress.global * 100);
  return (
    <div className="flex flex-col gap-1">
      <div className="relative flex items-center justify-center overflow-hidden rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]" style={{ height: h }}>
        <div style={{ width: w, height: h }}>
          <ChartRenderer spec={spec} progress={progress} w={w} h={h} />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setRun((v) => v + 1)}
          className="flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          ▶ {t('chart.anim.replay')}
        </button>
        <div className="relative h-1 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)]">
          <div className="absolute inset-y-0 left-0 rounded-[6px] bg-[var(--accent)]" style={{ width: `${ms}%` }} />
        </div>
        <span className="tabular-nums text-[10px] text-[var(--text-muted)]">{ms}%</span>
        <svg width={54} height={18} className="shrink-0 opacity-70">
          <path d={easingCurve(spec.animation.easing)} fill="none" stroke="currentColor" strokeWidth={1.2}
            style={{ color: 'var(--text-muted)' }} transform="translate(2, 2)" />
        </svg>
      </div>
    </div>
  );
}
