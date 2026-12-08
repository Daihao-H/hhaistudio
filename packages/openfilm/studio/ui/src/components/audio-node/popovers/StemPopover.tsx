/**
 * The 音频分轨 popover (SPEC §4.4): the tier, where the stems go, and the two switches — with the tier that
 * needs the video card refused up front, together with the tier to drop to, rather than running until the card
 * runs out of memory.
 */
import { STEM_TIERS, stemCheck, type StemTier } from '../../../lib/audio-node/audio-node-actions.ts';
import { useT } from '@/i18n';

const LABEL = 'mb-1 block text-[11.5px] font-medium text-[var(--text-faint)]';

export type StemOutput = 'newTrack' | 'replace' | 'keepSelected';

export interface StemPopoverProps {
  tier: StemTier['id'];
  output: StemOutput;
  alignLoudness: boolean;
  muteOriginal: boolean;
  /** Whether the card could be asked about its free memory, and what it said. */
  vramChecked?: boolean;
  vramFreeGb?: number;
  onChange(patch: { tier?: StemTier['id']; output?: StemOutput; alignLoudness?: boolean; muteOriginal?: boolean }): void;
  onConfirm(): void;
  onCancel(): void;
  busy?: boolean;
  /**
   * Set while the capability behind this popover is not wired: the note is shown and the start button does
   * nothing, rather than closing the popover and quietly throwing the choices away.
   */
  notWired?: string;
}

export function StemPopover({
  tier, output, alignLoudness, muteOriginal, vramChecked, vramFreeGb, onChange, onConfirm, onCancel, busy, notWired,
}: StemPopoverProps) {
  const t = useT();
  const chosen = STEM_TIERS.find((one) => one.id === tier) ?? STEM_TIERS[1];
  const check = stemCheck(chosen, { vramChecked, vramFreeGb });

  return (
    <div
      role="dialog"
      aria-label={t('audioNode.action.stem')}
      className="w-[300px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] p-3 shadow-[var(--shadow-lg)]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <fieldset>
        <legend className={LABEL}>{t('audioNode.stem.tier')}</legend>
        {STEM_TIERS.map((one) => {
          const state = stemCheck(one, { vramChecked, vramFreeGb });
          return (
            <label key={one.id} className={`mt-1 flex items-start gap-2 text-[11.5px] ${state.allowed ? 'text-[var(--text-muted)]' : 'text-[var(--text-faint)]'}`}>
              <input
                type="radio"
                name="audio-stem-tier"
                checked={tier === one.id}
                onChange={() => onChange({ tier: one.id })}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <span>{one.label}</span>
            </label>
          );
        })}
      </fieldset>

      {!check.allowed ? (
        <p role="alert" className="mt-2 rounded-md bg-[var(--err)]/10 px-2 py-1.5 text-[11.5px] text-[var(--err)]">
          {check.reason}
        </p>
      ) : null}

      <fieldset className="mt-3">
        <legend className={LABEL}>{t('audioNode.stem.outputLabel')}</legend>
        {(['newTrack', 'replace', 'keepSelected'] as const).map((one) => (
          <label key={one} className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
            <input
              type="radio"
              name="audio-stem-output"
              checked={output === one}
              onChange={() => onChange({ output: one })}
              className="accent-[var(--accent)]"
            />
            <span>{t(`audioNode.stem.output.${one}`)}</span>
          </label>
        ))}
      </fieldset>

      <label className="mt-3 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
        <input type="checkbox" checked={alignLoudness} onChange={(e) => onChange({ alignLoudness: e.target.checked })} className="accent-[var(--accent)]" />
        <span>{t('audioNode.stem.alignLoudness')}</span>
      </label>
      <label className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
        <input type="checkbox" checked={muteOriginal} onChange={(e) => onChange({ muteOriginal: e.target.checked })} className="accent-[var(--accent)]" />
        <span>{t('audioNode.stem.muteOriginal')}</span>
      </label>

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
          disabled={busy || !check.allowed}
          aria-disabled={notWired ? true : undefined}
          title={notWired}
          className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-[12px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          {t('audioNode.stem.start')}
        </button>
      </div>
    </div>
  );
}
