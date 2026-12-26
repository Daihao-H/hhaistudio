/**
 * M1-6: one channel drawn as a value graph or a rate graph, its frames draggable in time and value. The arithmetic lives
 * in `curve-graph.ts`; here only the pixels, and one commit on release so a drag is one undo.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import { useT } from '@/i18n';
import type { KeyframeChannel } from '@/lib/keyframe-model.ts';
import {
  dragGraphPoint, graphPath, graphPoints, graphRangeOf, graphSamples, type GraphMode, type GraphRange,
} from '@/lib/animation/curve-graph';

const WIDTH = 240;
const HEIGHT = 96;
/** The value axis, drawn as five lines from top to bottom. */
const RULES = [0, 0.25, 0.5, 0.75, 1];

export function ValueGraphEditor({
  channel, minAt, maxAt, disabled = false, onCommit, onClose,
}: {
  channel: KeyframeChannel;
  /** The earliest second a frame may move to (its model's own start). */
  minAt?: number;
  /** The latest second a frame may move to. */
  maxAt?: number;
  disabled?: boolean;
  onCommit: (channel: KeyframeChannel) => void;
  onClose?: () => void;
}) {
  const t = useT();
  const [mode, setMode] = React.useState<GraphMode>('value');
  const [draft, setDraft] = React.useState<KeyframeChannel | null>(null);
  const [frozen, setFrozen] = React.useState<GraphRange | null>(null);
  const svg = React.useRef<SVGSVGElement | null>(null);
  const drag = React.useRef<{ index: number; x: number; y: number; before: KeyframeChannel } | null>(null);
  const shown = draft ?? channel;
  /* a drag keeps the window it started on, so the frame follows the pointer instead of the window following the frame */
  const range = frozen ?? graphRangeOf(shown, mode);
  const samples = graphSamples(shown, mode, range, WIDTH, HEIGHT);
  const points = graphPoints(shown, mode, range, WIDTH, HEIGHT);

  React.useEffect(() => { setDraft(null); setFrozen(null); drag.current = null; }, [channel.key, mode]);

  const scaleOf = (): { x: number; y: number } => {
    const rect = svg.current?.getBoundingClientRect();
    return { x: rect && rect.width ? WIDTH / rect.width : 1, y: rect && rect.height ? HEIGHT / rect.height : 1 };
  };
  const start = (event: React.PointerEvent, index: number): void => {
    if (disabled || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    svg.current?.setPointerCapture(event.pointerId);
    setFrozen(range);
    drag.current = { index, x: event.clientX, y: event.clientY, before: shown };
  };
  const move = (event: React.PointerEvent): void => {
    if (!drag.current) return;
    const scale = scaleOf();
    const next = dragGraphPoint(drag.current.before, drag.current.index,
      (event.clientX - drag.current.x) * scale.x, (event.clientY - drag.current.y) * scale.y,
      range, WIDTH, HEIGHT, { minAt, maxAt, mode });
    setDraft(next === drag.current.before ? null : next);
  };
  const release = (): void => {
    if (!drag.current) return;
    const next = draft;
    drag.current = null;
    setDraft(null); setFrozen(null);
    if (next) onCommit(next);
  };

  return (
    <div data-value-graph={mode} className="relative z-30 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--text-muted)]" title={channel.label}>{channel.label}</span>
        {(['value', 'rate'] as const).map((each) => (
          <button key={each} type="button" data-graph-mode={each} aria-pressed={mode === each} disabled={disabled}
            onClick={() => { setDraft(null); setFrozen(null); setMode(each); }}
            className={`rounded-[6px] px-1 py-[1px] text-[10px] ${
              mode === each ? 'bg-[var(--accent)] text-[var(--accent-foreground)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
            } disabled:opacity-40`}>
            {t(`timeline.keyframe.graph.${each}`)}
          </button>
        ))}
        {onClose ? (
          <button type="button" onClick={onClose} disabled={disabled} aria-label={t('timeline.keyframe.graph.close')}
            className="flex h-4 w-4 items-center justify-center rounded-[6px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] disabled:opacity-40">
            <X size={10} />
          </button>
        ) : null}
      </div>
      <svg ref={svg} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} data-graph-canvas=""
        className="mt-1 h-[96px] w-full touch-none select-none"
        onPointerMove={move} onPointerUp={release} onPointerCancel={release}>
        {RULES.map((rule) => (
          <line key={rule} x1={0} x2={WIDTH} y1={rule * HEIGHT} y2={rule * HEIGHT}
            className="stroke-[var(--border)]" strokeWidth={0.5} opacity={0.6} />
        ))}
        <path d={graphPath(samples)} data-graph-curve="" className="fill-none stroke-[var(--accent)]" strokeWidth={1.5} />
        {points.map((point) => (
          <circle key={`${point.at}:${point.index}`} cx={point.x} cy={point.y} r={4} data-graph-point={point.index}
            aria-label={`${point.at.toFixed(2)}s ${point.value.toFixed(2)}${channel.unit}`}
            className={`cursor-grab fill-[var(--bg-panel)] stroke-[var(--accent)] ${disabled ? 'opacity-40' : ''}`}
            strokeWidth={1.5} onPointerDown={(event) => start(event, point.index)} />
        ))}
      </svg>
      <div className="flex items-center justify-between text-[10px] text-[var(--text-faint)]">
        <span>{range.min.toFixed(2)}{channel.unit}</span>
        <span>{range.max.toFixed(2)}{channel.unit}</span>
      </div>
    </div>
  );
}
