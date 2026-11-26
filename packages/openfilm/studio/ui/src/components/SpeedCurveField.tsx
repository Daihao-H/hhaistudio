import * as React from 'react';
import { RotateCcw } from 'lucide-react';
import { FILM_SPEED_MAX, FILM_SPEED_MIN } from '@/lib/film';
import {
  curveDuration, makeSpeedCurve, moveCurvePoint,
  type SpeedCurvePoint, type SpeedCurvePreset,
} from '@/lib/clip-speed';
import { speedPosition } from '@/lib/clip-speed';
import { SectionAction, SubLabel } from './inspector-fields';

const WIDTH = 240;
const HEIGHT = 84;
const LEFT = 8;
const TOP = 8;
const GRAPH_W = WIDTH - LEFT * 2;
const GRAPH_H = HEIGHT - TOP * 2;
const PRESETS: SpeedCurvePreset[] = ['constant', 'ease-in', 'ease-out', 's-curve'];

/** A clip's source-local playback-rate curve. A drag previews locally and writes the whole curve once on release. */
export function SpeedCurveField({ t, curve, sourceLength, speed, lengthMs, onCommit }: {
  t: (path: string) => string;
  curve?: SpeedCurvePoint[];
  sourceLength: number;
  speed: number;
  lengthMs: number;
  onCommit: (curve: SpeedCurvePoint[] | null) => Promise<string | null> | void;
}) {
  const fallback = React.useMemo(() => makeSpeedCurve('constant', sourceLength, speed), [sourceLength, speed]);
  const [draft, setDraft] = React.useState<SpeedCurvePoint[] | null>(null);
  const drag = React.useRef<{ index: number; curve: SpeedCurvePoint[] } | null>(null);
  const svg = React.useRef<SVGSVGElement | null>(null);
  React.useEffect(() => { if (!drag.current) setDraft(null); }, [curve, sourceLength, speed]);

  const shown = draft ?? curve ?? fallback;
  const active = curve != null || draft != null;
  const seconds = curveDuration(shown, sourceLength) * 1000;
  const x = (at: number) => LEFT + Math.max(0, Math.min(1, at / sourceLength)) * GRAPH_W;
  const y = (rate: number) => TOP + (1 - speedPosition(rate)) * GRAPH_H;
  const points = shown.map((point) => ({ ...point, px: x(point.at), py: y(point.speed) }));
  const held = points.length ? `${points.map((point) => `${point.px},${point.py}`).join(' ')} ${x(sourceLength)},${points.at(-1)!.py}` : '';

  const update = (event: React.PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    const box = svg.current?.getBoundingClientRect();
    if (!current || !box) return;
    const at = ((event.clientX - box.left) / box.width * WIDTH - LEFT) / GRAPH_W * sourceLength;
    const py = (event.clientY - box.top) / box.height * HEIGHT;
    const rate = 10 ** (Math.log10(FILM_SPEED_MIN) + (1 - (py - TOP) / GRAPH_H) * (Math.log10(FILM_SPEED_MAX) - Math.log10(FILM_SPEED_MIN)));
    const next = moveCurvePoint(current.curve, current.index, at, rate, sourceLength);
    drag.current = { ...current, curve: next };
    setDraft(next);
  };
  const finish = (event: React.PointerEvent<SVGSVGElement>, write: boolean) => {
    const current = drag.current;
    drag.current = null;
    if (svg.current?.hasPointerCapture(event.pointerId)) svg.current.releasePointerCapture(event.pointerId);
    setDraft(null);
    if (write && current && JSON.stringify(current.curve) !== JSON.stringify(curve)) void onCommit(current.curve);
  };

  return (
    <div data-speed-curve="" className="flex flex-col gap-1.5">
      <SubLabel aside={(
        <span className="flex items-center gap-1">
          <span data-curve-length="" className="tabular-nums">
            {active && Math.abs(seconds - lengthMs) > 1 ? `${(lengthMs / 1000).toFixed(2)} → ${(seconds / 1000).toFixed(2)} s` : `${(seconds / 1000).toFixed(2)} s`}
          </span>
          {curve ? <SectionAction label={t('inspector.speedCurveReset')} onClick={() => onCommit(null)}><RotateCcw size={11} /></SectionAction> : null}
        </span>
      )}>
        {t('inspector.speedCurve')}
      </SubLabel>
      {fallback.length ? (
        <>
          <svg
            ref={svg}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            role="img"
            aria-label={t('inspector.speedCurve')}
            data-curve-graph=""
            className="h-[84px] w-full touch-none rounded-[5px] bg-[var(--bg-field)]"
            onPointerMove={update}
            onPointerUp={(event) => finish(event, true)}
            onPointerCancel={(event) => finish(event, false)}
          >
            <line x1={LEFT} y1={HEIGHT - TOP} x2={WIDTH - LEFT} y2={HEIGHT - TOP} stroke="var(--border-strong)" strokeWidth="1" />
            <line x1={LEFT} y1={TOP} x2={LEFT} y2={HEIGHT - TOP} stroke="var(--border-strong)" strokeWidth="1" />
            <polyline points={held} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" />
            {points.map((point, index) => (
              <circle
                key={index}
                cx={point.px}
                cy={point.py}
                r="4"
                fill="var(--bg-panel)"
                stroke="var(--accent)"
                strokeWidth="1.5"
                data-curve-point={index}
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(event) => {
                  event.stopPropagation();
                  drag.current = { index, curve: shown.map(({ at, speed }) => ({ at, speed })) };
                  svg.current?.setPointerCapture(event.pointerId);
                }}
              />
            ))}
          </svg>
          <div className="grid grid-cols-4 gap-1">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                data-curve-preset={preset}
                onClick={() => onCommit(makeSpeedCurve(preset, sourceLength, curve?.[0]?.speed ?? speed))}
                className="rounded-[4px] border border-[var(--border)] px-1 py-1 text-[10px] text-[var(--text-muted)] transition hover:border-[var(--text-faint)] hover:text-[var(--text)]"
              >
                {t(`inspector.speedCurve${preset === 'constant' ? 'Linear' : preset === 'ease-in' ? 'EaseIn' : preset === 'ease-out' ? 'EaseOut' : 'SCurve'}`)}
              </button>
            ))}
          </div>
          <p className="px-0.5 text-[10.5px] leading-snug text-[var(--text-faint)]">{t('inspector.speedCurveHint')}</p>
        </>
      ) : <p className="px-0.5 text-[10.5px] leading-snug text-[var(--text-faint)]">{t('inspector.speedCurveTooShort')}</p>}
    </div>
  );
}
