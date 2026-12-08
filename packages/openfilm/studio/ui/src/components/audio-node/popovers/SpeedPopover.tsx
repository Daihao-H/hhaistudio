/**
 * The 变速 popover (SPEC §4.3): the speed, the mode, whether the pitch is kept, and what the change would cost
 * before anything is applied. It hangs under the toolbar; Esc closes it before it closes the toolbar.
 */
import {
  clampSpeed, SPEED_MAX, SPEED_MIN, SPEED_PRESETS, SPEED_STEP, speedConflicts, speedDuration,
} from '../../../lib/audio-node/audio-node-actions.ts';
import { useT } from '@/i18n';

const FIELD = 'w-full rounded-md bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'mb-1 block text-[11.5px] font-medium text-[var(--text-faint)]';

export type SpeedMode = 'stretch' | 'resample';

export interface SpeedPopoverProps {
  /** The clip's length in seconds, as it is now. */
  seconds: number;
  speed: number;
  mode: SpeedMode;
  pitchLock: boolean;
  /** The clips to the right on the same track, for the conflict count. */
  neighbours: readonly { startSec: number; endSec: number }[];
  /** Where the clip starts and ends on the timeline, for the conflict count. */
  startSec: number;
  endSec: number;
  onChange(patch: { speed?: number; mode?: SpeedMode; pitchLock?: boolean }): void;
  onConfirm(): void;
  onCancel(): void;
  busy?: boolean;
  /**
   * Set while the capability behind this popover is not wired: the note is shown and 确定 does nothing, rather
   * than closing the popover and quietly throwing the choices away.
   */
  notWired?: string;
}

export function SpeedPopover({
  seconds, speed, mode, pitchLock, neighbours, startSec, endSec, onChange, onConfirm, onCancel, busy, notWired,
}: SpeedPopoverProps) {
  const t = useT();
  const next = speedDuration(seconds, speed);
  const conflicts = speedConflicts(startSec, endSec, speed, neighbours);
  const keyLockAvailable = mode === 'stretch';

  return (
    <div
      role="dialog"
      aria-label={t('audioNode.action.speed')}
      className="w-[264px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] p-3 shadow-[var(--shadow-lg)]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <label className="block">
        <span className={LABEL}>{t('audioNode.speed.value')}</span>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={SPEED_MIN}
            max={SPEED_MAX}
            step={SPEED_STEP}
            value={speed}
            aria-label={t('audioNode.speed.value')}
            onChange={(e) => onChange({ speed: clampSpeed(Number(e.target.value)) })}
            className="min-w-0 flex-1 accent-[var(--accent)]"
          />
          <input
            type="number"
            min={SPEED_MIN}
            max={SPEED_MAX}
            step={SPEED_STEP}
            value={speed}
            aria-label={t('audioNode.speed.type')}
            onChange={(e) => onChange({ speed: clampSpeed(Number(e.target.value)) })}
            className={`${FIELD} w-20`}
          />
        </div>
      </label>

      <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label={t('audioNode.speed.presets')}>
        {SPEED_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            aria-pressed={speed === preset}
            onClick={() => onChange({ speed: preset })}
            className={`rounded px-2 py-1 text-[11.5px] ${speed === preset
              ? 'bg-[var(--accent)]/18 text-[var(--accent)]'
              : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}
          >
            {preset}×
          </button>
        ))}
      </div>

      <fieldset className="mt-3">
        <legend className={LABEL}>{t('audioNode.speed.mode')}</legend>
        <label className="flex items-start gap-2 text-[11.5px] text-[var(--text-muted)]">
          <input
            type="radio"
            name="audio-speed-mode"
            checked={mode === 'stretch'}
            onChange={() => onChange({ mode: 'stretch', pitchLock: true })}
            className="mt-0.5 accent-[var(--accent)]"
          />
          <span>{t('audioNode.speed.stretch')}</span>
        </label>
        <label className="mt-1 flex items-start gap-2 text-[11.5px] text-[var(--text-muted)]">
          <input
            type="radio"
            name="audio-speed-mode"
            checked={mode === 'resample'}
            onChange={() => onChange({ mode: 'resample', pitchLock: false })}
            className="mt-0.5 accent-[var(--accent)]"
          />
          <span>{t('audioNode.speed.resample')}</span>
        </label>
      </fieldset>

      <label className={`mt-2 flex items-center gap-2 text-[11.5px] ${keyLockAvailable ? 'text-[var(--text-muted)]' : 'text-[var(--text-faint)] opacity-60'}`}>
        <input
          type="checkbox"
          checked={keyLockAvailable && pitchLock}
          disabled={!keyLockAvailable}
          onChange={(e) => onChange({ pitchLock: e.target.checked })}
          className="accent-[var(--accent)]"
        />
        <span>{t('audioNode.speed.keyLock')}</span>
      </label>

      <p className="mt-3 text-[11.5px] text-[var(--text-muted)]" data-speed-preview="">
        {seconds.toFixed(2)}s → <strong className="font-medium text-[var(--text)]">{next.toFixed(2)}s</strong>
      </p>
      {conflicts > 0 ? (
        <p role="status" className="mt-1 text-[11.5px] text-[var(--err)]">
          {t('audioNode.speed.conflicts').replace('{n}', String(conflicts))}
        </p>
      ) : null}

      {notWired ? (
        <p role="status" className="mt-3 rounded-md bg-[var(--warn)]/10 px-2 py-1.5 text-[11.5px] text-[var(--warn)]">
          {notWired}
        </p>
      ) : null}

      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-md px-2 py-1 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
          {t('audioNode.cancel')}
        </button>
        <button
          type="button"
          onClick={() => { if (!notWired) onConfirm(); }}
          disabled={busy}
          aria-disabled={notWired ? true : undefined}
          title={notWired}
          className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          {t('audioNode.confirm')}
        </button>
      </div>
    </div>
  );
}
