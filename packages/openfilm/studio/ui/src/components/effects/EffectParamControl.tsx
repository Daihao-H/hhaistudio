/**
 * One parameter control. Values are previewed while dragged and only written on release: the caller owns the draft
 * chain and the edit() boundary. i18n keys are placeholders for the third batch.
 *
 * E-13: an animatable parameter also carries a diamond that writes (or removes) a keyframe at the playhead, and — once
 * it has any — two arrows that take the playhead to the neighbouring frames.
 */
import { ChevronLeft, ChevronRight, Diamond } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { ColorField, NumField, SelectField, SliderField } from '../inspector-fields';
import { Tooltip } from '../Tooltip';
import { useT } from '@/i18n';
import { encodeLut, lutNameOf, parseCube } from '@/lib/effects/lut.ts';
import type { EffectParamValue, ParamSpec } from '@/lib/effects/model.ts';

/**
 * A `file` parameter: an import button and the name of what was imported. The LUT itself is reduced on the spot (see
 * lut.ts) and committed as the parameter's string value, so the card holds no file handle and the document stays small.
 */
function FileParam({
  spec, value, label, disabled, onCommit,
}: {
  spec: ParamSpec;
  value: EffectParamValue;
  label: string;
  disabled: boolean;
  onCommit: (value: EffectParamValue) => void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  const name = lutNameOf(typeof value === 'string' ? value : '');
  const read = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      const cube = parseCube(await file.text());
      if (!cube) {
        setFailed(true);
        return;
      }
      setFailed(false);
      onCommit(encodeLut(cube.title || file.name.replace(/\.cube$/i, ''), cube));
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="flex h-[26px] items-center gap-2">
      <span className="w-[64px] shrink-0 truncate text-[11px] text-[var(--text-muted)]" title={label}>{label}</span>
      <button type="button" disabled={disabled} onClick={() => input.current?.click()}
        title={name ? t('effects.lut.replace') : t('effects.lut.import')}
        className="h-[22px] min-w-0 flex-1 truncate rounded border border-[var(--border-strong)] px-2 text-left text-[11px] text-[var(--text)] disabled:opacity-50">
        {failed ? t('effects.lut.invalid') : name || t('effects.lut.import')}
      </button>
      <input ref={input} type="file" accept={spec.accept ?? '.cube'} className="hidden"
        onChange={(event) => {
          void read(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }} />
    </div>
  );
}

/** What the card hands down so a parameter can be keyframed (E-13); absent for fixed items and unwired panels. */
export type KeyframeControls = {
  /** The parameter's keyframe count: the arrows only appear once there is one. */
  count: number;
  /** A keyframe sits on the playhead's frame, so the diamond is filled and pressing it removes. */
  atKeyframe: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  onToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
};

export function EffectParamControl({
  spec, value, disabled = false, onPreview, onCommit, keyframe,
}: {
  spec: ParamSpec;
  value: EffectParamValue;
  disabled?: boolean;
  onPreview?: (value: EffectParamValue) => void;
  onCommit: (value: EffectParamValue) => void;
  keyframe?: KeyframeControls;
}) {
  const t = useT();
  const label = t(spec.label);
  const min = spec.min ?? (spec.kind === 'color' || spec.kind === 'boolean' || spec.kind === 'enum' ? 0 : -100);
  const max = spec.max ?? (spec.kind === 'percent' || spec.kind === 'angle' ? 100 : 1000);
  const step = spec.step ?? 1;
  const number = typeof value === 'number' && Number.isFinite(value) ? value : Number(spec.default) || 0;
  const revert = () => onPreview?.(spec.default);

  const body = ((): ReactNode => {
    if (spec.kind === 'boolean') {
      const on = value === true;
      return (
        <div className="flex h-[26px] items-center justify-between gap-2">
          <span className="truncate text-[11px] text-[var(--text-muted)]" title={label}>{label}</span>
          <button type="button" role="checkbox" aria-checked={on} aria-label={label} disabled={disabled}
            onClick={() => onCommit(!on)}
            className={`h-[18px] w-[32px] shrink-0 rounded-full p-[2px] transition ${on ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'} disabled:opacity-50`}>
            <span className={`block h-[14px] w-[14px] rounded-full bg-white transition-transform ${on ? 'translate-x-[14px]' : ''}`} />
          </button>
        </div>
      );
    }

    if (spec.kind === 'file') {
      return <FileParam spec={spec} value={value} label={label} disabled={disabled} onCommit={onCommit} />;
    }

    if (spec.kind === 'enum') {
      return (
        <div className="flex h-[26px] items-center gap-2">
          <span className="w-[64px] shrink-0 truncate text-[11px] text-[var(--text-muted)]" title={label}>{label}</span>
          <SelectField label={label} value={typeof value === 'string' ? value : String(spec.default)}
            options={(spec.options ?? []).map((option) => ({ value: option.value, label: t(option.label) }))}
            {...(onPreview ? { onPreview: (next: string) => onPreview(next), onRevert: revert } : {})}
            onCommit={(next) => onCommit(next)} />
        </div>
      );
    }

    if (spec.kind === 'color') {
      return (
        <div className="flex h-[26px] items-center gap-2">
          <span className="w-[64px] shrink-0 truncate text-[11px] text-[var(--text-muted)]" title={label}>{label}</span>
          <ColorField label={label} value={typeof value === 'string' ? value : String(spec.default)}
            {...(onPreview ? { onPreview: (next: string) => onPreview(next) } : {})}
            onCommit={(next) => onCommit(next)} />
        </div>
      );
    }

    if (spec.kind === 'number' && (spec.min == null || spec.max == null)) {
      return (
        <NumField label={label} value={number} min={spec.min} max={spec.max} step={step} unit={spec.unit}
          disabled={disabled}
          {...(onPreview ? { onPreview: (next: number) => onPreview(next), onRevert: revert } : {})}
          onCommit={(next) => onCommit(next)} />
      );
    }

    return (
      <SliderField label={label} value={number} min={min} max={max} step={step}
        neutral={typeof spec.default === 'number' ? spec.default : 0}
        unit={spec.unit ?? (spec.kind === 'percent' ? '%' : spec.kind === 'angle' ? '°' : undefined)}
        disabled={disabled}
        {...(onPreview ? { onPreview: (next: number) => onPreview(next), onRevert: revert } : {})}
        onCommit={(next) => onCommit(next)} />
    );
  })();

  if (!keyframe) return <>{body}</>;
  return (
    <div className="flex items-center gap-1">
      <div className="flex shrink-0 items-center">
        <Tooltip label={t(keyframe.atKeyframe ? 'effects.keyframe.remove' : 'effects.keyframe.add')}>
          <button type="button" disabled={disabled}
            data-fx-keyframe={keyframe.atKeyframe ? 'on' : keyframe.count ? 'some' : 'off'}
            aria-pressed={keyframe.atKeyframe} aria-label={t(keyframe.atKeyframe ? 'effects.keyframe.remove' : 'effects.keyframe.add')}
            onClick={keyframe.onToggle}
            className={`flex h-[18px] w-[15px] items-center justify-center rounded disabled:opacity-40 ${
              keyframe.atKeyframe ? 'text-[var(--accent)]' : keyframe.count ? 'text-[var(--text-muted)]' : 'text-[var(--text-faint)]'}`}>
            <Diamond size={9} fill={keyframe.atKeyframe ? 'currentColor' : 'none'} />
          </button>
        </Tooltip>
        {keyframe.count ? (
          <>
            <button type="button" disabled={disabled || !keyframe.hasPrev} aria-label={t('effects.keyframe.prev')}
              onClick={keyframe.onPrev}
              className="flex h-[18px] w-[13px] items-center justify-center rounded text-[var(--text-muted)] disabled:opacity-30">
              <ChevronLeft size={10} />
            </button>
            <button type="button" disabled={disabled || !keyframe.hasNext} aria-label={t('effects.keyframe.next')}
              onClick={keyframe.onNext}
              className="flex h-[18px] w-[13px] items-center justify-center rounded text-[var(--text-muted)] disabled:opacity-30">
              <ChevronRight size={10} />
            </button>
          </>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">{body}</div>
    </div>
  );
}
