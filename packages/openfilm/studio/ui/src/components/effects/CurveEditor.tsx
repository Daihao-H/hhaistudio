/**
 * E-15: the easing curve of the selected keyframe, drawn and draggable. It reads the curve through `curveOfPoint`, so a
 * frame written before curves existed opens on the curve its name stands for; a drag writes an arbitrary one, a preset
 * writes back a name. Writes go through the panel action, so each drag is one undo.
 */
import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useT } from '@/i18n';
import { CURVE_PRESETS, curveOfPoint, presetOf, sampleCurve, withHandle } from '@/lib/effects/curve';
import type { EaseCurve, Keyframe } from '@/lib/effects/model';

const SIZE = 100;

export function CurveEditor({
  point, disabled = false, onEasing,
}: {
  point: Keyframe;
  disabled?: boolean;
  onEasing: (easing: { ease?: Keyframe['ease']; curve?: EaseCurve }) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<EaseCurve | null>(null);
  const dragging = useRef<1 | 2 | null>(null);
  const curve = draft ?? curveOfPoint(point);
  const preset = draft ? null : presetOf(curve);
  const path = sampleCurve(curve)
    .map((one, i) => `${i === 0 ? 'M' : 'L'}${(one.x * SIZE).toFixed(2)},${(SIZE - one.y * SIZE).toFixed(2)}`)
    .join(' ');
  const handle = (index: 1 | 2): { x: number; y: number } => ({
    x: curve[index === 1 ? 0 : 2] * SIZE,
    y: SIZE - curve[index === 1 ? 1 : 3] * SIZE,
  });

  const move = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragging.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left) / rect.width;
    const y = 1 - (event.clientY - rect.top) / rect.height;
    setDraft(withHandle(curve, dragging.current, x, y));
  };
  const release = () => {
    if (!dragging.current) return;
    dragging.current = null;
    if (draft) onEasing({ curve: draft });
  };

  return (
    <div data-fx-curve="" className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--text-muted)]">{t('effects.curve.title')}</span>
        {CURVE_PRESETS.map((name) => (
          <button key={name} type="button" disabled={disabled}
            data-fx-curve-preset={name}
            aria-pressed={preset === name}
            onClick={() => { setDraft(null); onEasing({ ease: name }); }}
            className={`rounded-[6px] px-1 py-[1px] text-[10px] ${
              preset === name ? 'bg-[var(--accent)] text-[var(--accent-foreground)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
            } disabled:opacity-40`}>
            {t(`effects.curve.${name === 'ease-in' ? 'easeIn' : name === 'ease-out' ? 'easeOut' : name === 'ease-in-out' ? 'easeInOut' : 'linear'}`)}
          </button>
        ))}
      </div>
      <svg viewBox={`-4 -4 ${SIZE + 8} ${SIZE + 8}`} className="mt-1 h-[76px] w-full touch-none select-none"
        onPointerMove={move} onPointerUp={release} onPointerCancel={release} onPointerLeave={release}>
        <rect x={0} y={0} width={SIZE} height={SIZE} className="fill-none stroke-[var(--border-strong)]" strokeWidth={1} />
        <line x1={0} y1={SIZE} x2={SIZE} y2={0} className="stroke-[var(--border)]" strokeWidth={1} strokeDasharray="2 3" />
        <path d={path} className="fill-none stroke-[var(--accent)]" strokeWidth={2} />
        {([1, 2] as const).map((index) => {
          const at = handle(index);
          return (
            <g key={index}>
              <line x1={index === 1 ? 0 : SIZE} y1={index === 1 ? SIZE : 0} x2={at.x} y2={at.y}
                className="stroke-[var(--text-faint)]" strokeWidth={1} />
              <circle cx={at.x} cy={at.y} r={5} data-fx-curve-handle={index}
                className="cursor-grab fill-[var(--bg-panel)] stroke-[var(--accent)]" strokeWidth={2}
                onPointerDown={(event) => {
                  if (disabled) return;
                  dragging.current = index;
                  event.currentTarget.setPointerCapture(event.pointerId);
                }} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
