/**
 * One parameter control. Values are previewed while dragged and only written on release: the caller owns the draft
 * chain and the edit() boundary. i18n keys are placeholders for the third batch.
 */
import { ColorField, NumField, SelectField, SliderField } from '../inspector-fields';
import { useT } from '@/i18n';
import type { EffectParamValue, ParamSpec } from '@/lib/effects/model.ts';

export function EffectParamControl({
  spec, value, disabled = false, onPreview, onCommit,
}: {
  spec: ParamSpec;
  value: EffectParamValue;
  disabled?: boolean;
  onPreview?: (value: EffectParamValue) => void;
  onCommit: (value: EffectParamValue) => void;
}) {
  const t = useT();
  const label = t(spec.label);
  const min = spec.min ?? (spec.kind === 'color' || spec.kind === 'boolean' || spec.kind === 'enum' ? 0 : -100);
  const max = spec.max ?? (spec.kind === 'percent' || spec.kind === 'angle' ? 100 : 1000);
  const step = spec.step ?? 1;
  const number = typeof value === 'number' && Number.isFinite(value) ? value : Number(spec.default) || 0;
  const revert = () => onPreview?.(spec.default);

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
}
