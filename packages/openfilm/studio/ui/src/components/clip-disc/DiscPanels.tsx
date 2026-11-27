/**
 * The disc's three side panels: speed, volume and the two fades.
 *
 * They are here, not in the clip menu, because a menu row can only say "do it" (ContextMenu.tsx:27-52 carries no value
 * and no commit). Each panel is a controlled slider over the same value the timeline's own handles drag — speed as the
 * inspector's slider writes it (`prop: 'speed'`), volume on lib/clip-volume's dB steps and taper, fades on
 * lib/clip-fade's rule — so the disc, the handles and the inspector cannot drift apart.
 *
 * One drag is one undo step: the value moves locally, and the write happens once, a beat after the hand stops (or at
 * once on release). Nothing is written per pointer frame.
 */
import * as React from 'react';
import { speedText } from '@/lib/playback-speed';
import { roundSpeed } from '@/lib/clip-speed';
import { VOLUME_MAX, volumeToDb } from '@/lib/loudness';
import { volumeAtLineY, volumeLineY, volumeText } from '@/lib/clip-volume';
import { SPEED_SLIDER_MAX, SPEED_SLIDER_MIN, sliderAtSpeed, speedAtSlider } from '@/lib/clip-commands';
import { useT } from '@/i18n';

/** How long after the last change a panel writes: one step per gesture, not one per pointer frame. */
const COMMIT_MS = 260;

/** The write a panel schedules: called once the hand has rested, and at once on release. */
function useCommit(write: (value: number | readonly [number, number]) => void) {
  const timer = React.useRef(0);
  const pending = React.useRef<number | readonly [number, number] | null>(null);
  const writeRef = React.useRef(write);
  writeRef.current = write;
  const flush = React.useCallback(() => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = 0; }
    const value = pending.current;
    pending.current = null;
    if (value != null) writeRef.current(value);
  }, []);
  const schedule = React.useCallback((value: number | readonly [number, number]) => {
    pending.current = value;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, COMMIT_MS);
  }, [flush]);
  React.useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  return { schedule, flush };
}

function Slider({
  label, value, min = 0, max = 1, step = 0.001, onChange, onDone,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  onDone: () => void;
}) {
  return (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.currentTarget.value))}
      onPointerUp={onDone}
      onKeyUp={onDone}
      onBlur={onDone}
      className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[var(--border)] accent-[var(--accent)] outline-none"
    />
  );
}

function PanelShell({ title, value, children }: { title: string; value: string; children: React.ReactNode }) {
  return (
    <div
      /* a press in here is the panel's: it must not read as a press outside the disc */
      onPointerDown={(e) => e.stopPropagation()}
      className="flex w-[236px] flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-raised)]/95 p-3 shadow-[var(--shadow-lg)] backdrop-blur"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium text-[var(--text)]">{title}</span>
        <span className="text-[11px] tabular-nums text-[var(--text-faint)]">{value}</span>
      </div>
      {children}
    </div>
  );
}

/** Speed: 0.1× to 100× on a logarithmic slider (three decades), as people hear it. */
export function SpeedPanel({ speed, lengthMs, onCommit }: { speed: number; lengthMs: number; onCommit: (speed: number) => void }) {
  const t = useT();
  const [shown, setShown] = React.useState(speed);
  const { schedule, flush } = useCommit((value) => { if (typeof value === 'number') onCommit(roundSpeed(value)); });
  React.useEffect(() => { setShown(speed); }, [speed]);
  const move = (t: number) => {
    const next = speedAtSlider(t);
    setShown(next);
    schedule(next);
  };
  return (
    <PanelShell title={t('timeline.speed')} value={speedText(roundSpeed(shown))}>
      <Slider label={t('timeline.speed')} value={sliderAtSpeed(shown)} onChange={move} onDone={flush} />
      <div className="flex items-center justify-between text-[10px] leading-none text-[var(--text-faint)]">
        <span>{SPEED_SLIDER_MIN}×</span>
        <button
          type="button"
          onClick={() => { setShown(1); onCommit(1); }}
          className="rounded px-1 py-0.5 text-[10px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          {t('clipDisc.reset')}
        </button>
        <span>{SPEED_SLIDER_MAX}×</span>
      </div>
      <p className="text-[10px] leading-snug text-[var(--text-faint)]">
        {t('clipDisc.speedHint').replace('{sec}', (lengthMs / 1000).toFixed(2))}
      </p>
    </PanelShell>
  );
}

/** Volume: the same taper the clip's own line uses (cube root of the linear volume, −∞ to +14 dB at 500%).
    A clip with a volume curve shows that instead — the curve is its volume, and the constant slider would lie. */
export function VolumePanel({ volume, curve, onCommit, onCurveCommit }: {
  volume: number;
  /** The clip pressed's curve, when it has one: shown as a summary with the way back to the constant. */
  curve?: readonly { at: number; gainDb: number }[];
  onCommit: (volume: number) => void;
  onCurveCommit?: (curve: readonly { at: number; gainDb: number }[] | null) => void;
}) {
  const t = useT();
  const [shown, setShown] = React.useState(volume);
  const { schedule, flush } = useCommit((value) => { if (typeof value === 'number') onCommit(value); });
  React.useEffect(() => { setShown(volume); }, [volume]);
  /* the slider runs left = silence (1 at the line's bottom) to right = the loudest a clip goes */
  const move = (k: number) => {
    const next = volumeAtLineY(1 - k, 1);
    setShown(next);
    schedule(next);
  };
  if (curve?.length) {
    const min = Math.min(...curve.map((point) => point.gainDb));
    const max = Math.max(...curve.map((point) => point.gainDb));
    return (
      <PanelShell title={t('clipDisc.volume')} value={t('clipDisc.curvePoints').replace('{n}', String(curve.length))}>
        <p className="text-[10px] leading-snug text-[var(--text-faint)]">
          {t('clipDisc.curveRange').replace('{min}', min.toFixed(1)).replace('{max}', max.toFixed(1))}
        </p>
        <p className="text-[10px] leading-snug text-[var(--text-faint)]">
          {t('clipDisc.curveHint')}
        </p>
        {onCurveCommit ? (
          <button
            type="button"
            onClick={() => onCurveCommit(null)}
            className="rounded border border-[var(--border)] px-1 py-1 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          >
            {t('clipDisc.curveDelete')}
          </button>
        ) : null}
      </PanelShell>
    );
  }
  return (
    <PanelShell title={t('clipDisc.volume')} value={volumeText(shown)}>
      <Slider
        label={t('clipDisc.volume')}
        value={Math.min(1, Math.max(0, 1 - volumeLineY(shown, 1)))}
        onChange={move}
        onDone={flush}
      />
      <div className="flex items-center justify-between text-[10px] leading-none text-[var(--text-faint)]">
        <span>−∞ dB</span>
        <button
          type="button"
          onClick={() => { setShown(1); onCommit(1); }}
          className="rounded px-1 py-0.5 text-[10px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          {t('clipDisc.reset')}
        </button>
        <span>+{volumeToDb(VOLUME_MAX).toFixed(0)} dB</span>
      </div>
    </PanelShell>
  );
}

/** Fades: one slider an edge, in seconds, never past the clip's own length (lib/clip-fade fits what it can hold). */
export function FadePanel({ fade, lengthMs, onCommit }: {
  fade: readonly [number, number];
  lengthMs: number;
  onCommit: (fade: readonly [number, number]) => void;
}) {
  const t = useT();
  const [shown, setShown] = React.useState<readonly [number, number]>(fade);
  const { schedule, flush } = useCommit((value) => { if (typeof value !== 'number') onCommit(value); });
  React.useEffect(() => { setShown(fade); }, [fade]);
  const maxSec = Math.max(0.1, lengthMs / 1000);
  const set = (edge: 'in' | 'out', secs: number) => {
    const next: readonly [number, number] = edge === 'in' ? [secs, shown[1]] : [shown[0], secs];
    setShown(next);
    schedule(next);
  };
  return (
    <PanelShell title={t('clipDisc.fade')} value={`${shown[0].toFixed(2)} / ${shown[1].toFixed(2)} s`}>
      {(['in', 'out'] as const).map((edge) => (
        <div key={edge} className="flex flex-col gap-1">
          <span className="text-[10px] leading-none text-[var(--text-faint)]">
            {t(edge === 'in' ? 'clipDisc.fadeIn' : 'clipDisc.fadeOut')}
          </span>
          <Slider
            label={t(edge === 'in' ? 'clipDisc.fadeIn' : 'clipDisc.fadeOut')}
            value={Math.min(maxSec, edge === 'in' ? shown[0] : shown[1])}
            min={0}
            max={maxSec}
            step={0.01}
            onChange={(secs) => set(edge, secs)}
            onDone={flush}
          />
        </div>
      ))}
      <p className="text-[10px] leading-snug text-[var(--text-faint)]">
        {t('clipDisc.fadeHint').replace('{sec}', maxSec.toFixed(2))}
      </p>
    </PanelShell>
  );
}
