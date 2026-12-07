/**
 * M3-5: the secondary-selection tools of a `color.hsl` card — the L-band readout, the add/subtract eyedropper and the
 * black/white mask view.
 *
 * The three L scalars and the two denoise scalars are ordinary param rows on the card (builtins.ts declares them), so
 * this strip does not duplicate their controls: it shows the *resolved* interval and the two tools that act on it.
 * An eyedropper pick folds the sampled screen pixel into the single trapezoid and commits one patch, one undo; the add
 * /subtract mode and the pick history are transient UI state and never enter the document. The mask is a Studio-page
 * overlay marked `data-capture-hide` — the desktop shell hides it in viewer captures so the grey diagram is never
 * mistaken for the film picture, and it is never injected into the film iframe's CSS.
 */
import { useState } from 'react';
import { Eye, EyeOff, Pipette } from 'lucide-react';
import { useT } from '@/i18n';
import { hslMaskPart } from '@/lib/effects/hsl-mask.ts';
import {
  hslSecondaryFrom, mergeSelection, type HslPickMode, type Rgb,
} from '@/lib/effects/hsl-select.ts';
import type { EffectParamPatch } from '@/lib/effects/model.ts';

const hexRgb = (hex: string): Rgb | null => {
  const text = typeof hex === 'string' ? hex.trim().replace(/^#/, '') : '';
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(text)) return null;
  const raw = text.length === 3 ? text.split('').map((ch) => ch + ch).join('') : text;
  return [
    parseInt(raw.slice(0, 2), 16) / 255,
    parseInt(raw.slice(2, 4), 16) / 255,
    parseInt(raw.slice(4, 6), 16) / 255,
  ];
};

export function HslSecondaryEditor({
  valueOf, onCommit, disabled = false,
}: {
  /** Read a parameter by key, defaults already applied by the caller. */
  valueOf: (key: string) => number;
  /** Commit one folded selection patch; one edit and one undo. */
  onCommit: (patch: EffectParamPatch) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [mode, setMode] = useState<HslPickMode>('add');
  const [maskOn, setMaskOn] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);
  const eyeDropper = typeof window !== 'undefined' && 'EyeDropper' in window
    ? (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper
    : undefined;

  const sel = hslSecondaryFrom(valueOf);
  const ready = !disabled && Boolean(eyeDropper);
  const note = eyeDropper
    ? t('effects.color.hsl.pickNote')
    : t('effects.color.hsl.pickUnsupported');

  const pick = async (kind: HslPickMode): Promise<void> => {
    if (!ready || !eyeDropper) return;
    try {
      const { sRGBHex } = await new eyeDropper().open();
      const rgb = hexRgb(sRGBHex);
      if (!rgb) return;
      /* M3-5 fix (I-M3-5-03): the mode is the one the pressed button carries. The old handler called `setMode(kind)`
         and `pick()` in the same tick, so `pick()` closed over the *previous* mode and the first subtract behaved
         like an add. The mode is now an argument, so one click is one mode. */
      const next = mergeSelection(sel, rgb, kind);
      onCommit({
        hueCenter: Math.round(next.hueCenter),
        hueWidth: Math.round(next.hueWidth),
        hueSoft: Math.round(next.hueSoft),
        satMin: Math.round(next.satMin * 100),
        satMax: Math.round(next.satMax * 100),
        satSoft: Math.round(next.satSoft * 100),
        strength: Math.round(next.strength * 100),
        lMin: Math.round(next.lMin * 100),
        lMax: Math.round(next.lMax * 100),
        lSoft: Math.round(next.lSoft * 100),
      });
      setPicks((history) => [...history, sRGBHex]);
    } catch { /* the person cancelled the picker */ }
  };

  const part = maskOn ? hslMaskPart(sel) : null;
  /* M3-5 fix (I-M3-5-04): `part.args` is already a *quoted* data URL ("data:image/svg+xml,…"), which is exactly what a
     CSS `url()` token wants. The old code stripped those quotes and wrote a bare token; the data URL carries spaces and
     single quotes, so Chromium dropped the whole declaration and the mask never painted. */
  const url = part?.args ?? '';
  const range = `H ${Math.round(sel.hueCenter)}° ±${Math.round(sel.hueWidth)}°`
    + ` · S ${Math.round(sel.satMin * 100)}–${Math.round(sel.satMax * 100)}%`
    + ` · L ${Math.round(sel.lMin * 100)}–${Math.round(sel.lMax * 100)}%`;

  return (
    <div data-fx-hsl-secondary="" className="mt-1 flex flex-col gap-1 border-t pt-1" style={{ borderColor: 'var(--border)' }}>
      <div data-fx-hsl-selection="" className="text-[10px] tabular-nums text-[var(--text-muted)]" title={t('effects.param.lMin')}>
        {range}
      </div>
      <div className="flex items-center gap-1">
        {(['add', 'subtract'] as const).map((kind) => (
          <button key={kind} type="button"
            data-fx-hsl-pick={kind}
            aria-pressed={mode === kind}
            disabled={!ready}
            title={note}
            onClick={() => { setMode(kind); void pick(kind); }}
            className={`flex h-[22px] min-w-0 items-center gap-1 rounded-[5px] border px-1.5 text-[10px] disabled:cursor-not-allowed disabled:opacity-50 ${mode === kind ? 'border-[var(--accent)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)]'}`}>
            <Pipette size={11} aria-hidden />
            <span className="truncate">{t(kind === 'add' ? 'effects.color.hsl.pickAdd' : 'effects.color.hsl.pickSubtract')}</span>
          </button>
        ))}
        <button type="button"
          data-fx-hsl-mask={maskOn ? 'on' : 'off'}
          aria-pressed={maskOn}
          title={t('effects.color.hsl.maskNote')}
          onClick={() => setMaskOn((on) => !on)}
          className="flex h-[22px] shrink-0 items-center gap-1 rounded-[5px] border border-[var(--border)] px-1.5 text-[10px] text-[var(--text-muted)]">
          {maskOn ? <EyeOff size={11} aria-hidden /> : <Eye size={11} aria-hidden />}
          <span className="truncate">{t('effects.color.hsl.maskLabel')}</span>
        </button>
      </div>
      {maskOn ? (
        <div data-fx-hsl-mask-view="" data-capture-hide=""
          className="relative h-[64px] w-full overflow-hidden rounded-[4px] border border-[var(--border)]"
          style={{ background: 'var(--bg-panel)' }}>
          {url ? (
            /* M3-5 fix (I-M3-5-05): the mask is a self-contained SVG that paints the black/white selection profile —
               white where the selection takes, black where it does not. It covers the box, so the strip is all the
               user sees: a diagram of the very profile the picture preview applies. */
            <div data-fx-hsl-mask-image="" className="absolute inset-0"
              style={{ backgroundImage: `url(${url})`, backgroundSize: '100% 100%' }} />
          ) : null}
        </div>
      ) : null}
      <p data-fx-hsl-mask-note="" className="text-[9.5px] leading-4 text-[var(--text-faint)]">
        {t('effects.color.hsl.maskNote')}
      </p>
      <p data-fx-hsl-pick-note="" className="text-[9.5px] leading-4 text-[var(--text-muted)]">
        {note}{picks.length ? ` · ${picks.length}` : ''}
      </p>
      <p data-fx-hsl-denoise-note="" className="text-[9.5px] leading-4 text-[var(--text-faint)]">
        {t('effects.color.hsl.denoisePreviewNote')}
      </p>
      <p data-fx-hsl-secondary-note="" className="text-[9.5px] leading-4 text-[var(--text-faint)]">
        {t('effects.color.hslSecondaryMappingNote')}
      </p>
    </div>
  );
}
