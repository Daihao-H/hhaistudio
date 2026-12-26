/**
 * One parameter control. Values are previewed while dragged and only written on release: the caller owns the draft
 * chain and the edit() boundary. i18n keys are placeholders for the third batch.
 *
 * E-13: an animatable parameter also carries a diamond that writes (or removes) a keyframe at the playhead, and — once
 * it has any — two arrows that take the playhead to the neighbouring frames.
 */
import { ChevronLeft, ChevronRight, Diamond, Power, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ColorField, NumField, SelectField, SliderField } from '../inspector-fields';
import { HIT_24 } from '../dock-pane-bar';
import { Tooltip } from '../Tooltip';
import { useT } from '@/i18n';
import { encodeLut, lutNameOf, parseCube } from '@/lib/effects/lut.ts';
import { decodeCurve } from '@/lib/effects/curves.ts';
import { huePadPoint, huePadValue, type HuePadValue } from '@/lib/effects/color-tables.ts';
import type { EffectParamPatch, EffectParamValue, ParamSpec } from '@/lib/effects/model.ts';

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
        className="h-[22px] min-w-0 flex-1 truncate rounded-[6px] border border-[var(--border-strong)] px-2 text-left text-[11px] text-[var(--text)] disabled:opacity-50">
        {failed ? t('effects.lut.invalid') : name || t('effects.lut.import')}
      </button>
      {name ? (
        <button type="button" disabled={disabled} aria-label={t('effects.lut.clear')} title={t('effects.lut.clear')}
          onClick={() => { setFailed(false); onCommit(''); }}
          className={`${HIT_24} flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40`}>
          <X size={11} />
        </button>
      ) : null}
      <input ref={input} type="file" accept={spec.accept ?? '.cube'} className="hidden"
        onChange={(event) => {
          void read(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }} />
    </div>
  );
}

/** One colour wheel: position chooses hue and strength, and the whole drag is one parameter patch. */
function HuePadField({
  paramKey, amountKey, hue, amount, label, disabled, onPreview, onCommit,
}: {
  paramKey: string;
  amountKey: string;
  hue: number;
  amount: number;
  label: string;
  disabled: boolean;
  onPreview: (patch: EffectParamPatch) => void;
  onCommit: (patch: EffectParamPatch) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const original = useRef<HuePadValue>({ hue, amount });
  const [draft, setDraft] = useState<HuePadValue | null>(null);
  const shown = draft ?? { hue, amount };
  const point = huePadPoint(shown.hue, shown.amount);
  useEffect(() => {
    if (!dragging.current) setDraft(null);
  }, [hue, amount]);

  const patchOf = (next: HuePadValue): EffectParamPatch => ({
    [paramKey]: next.hue,
    [amountKey]: next.amount,
  });
  const preview = (next: HuePadValue): void => {
    setDraft(next);
    onPreview(patchOf(next));
  };
  const atPointer = (clientX: number, clientY: number): HuePadValue => {
    const rect = element.current!.getBoundingClientRect();
    const radius = Math.max(1, rect.width / 2 - 6);
    return huePadValue((clientX - rect.left - rect.width / 2) / radius, (clientY - rect.top - rect.height / 2) / radius);
  };
  const cancel = (): void => {
    dragging.current = false;
    setDraft(original.current);
    onPreview(patchOf(original.current));
  };
  const key = (event: KeyboardEvent): void => {
    if (disabled) return;
    const step = event.shiftKey ? 10 : 5;
    const next = { ...shown };
    if (event.key === 'ArrowLeft') next.hue = (next.hue - step + 360) % 360;
    else if (event.key === 'ArrowRight') next.hue = (next.hue + step) % 360;
    else if (event.key === 'ArrowUp') next.amount = Math.min(100, next.amount + step);
    else if (event.key === 'ArrowDown') next.amount = Math.max(0, next.amount - step);
    else if (event.key === 'Home') Object.assign(next, { hue: 0, amount: 0 });
    else if (event.key === 'Escape' && (dragging.current || draft != null)) { event.preventDefault(); event.stopPropagation(); cancel(); return; }
    else return;
    event.preventDefault();
    const patch = patchOf(next);
    onPreview(patch);
    onCommit(patch);
  };
  return (
    <div className="flex h-[76px] items-center gap-2">
      <span className="w-[64px] shrink-0 truncate text-[11px] text-[var(--text-muted)]" title={label}>{label}</span>
      <div ref={element} role="slider" tabIndex={disabled ? -1 : 0}
        data-hue-pad={paramKey} data-hue={shown.hue} data-amount={shown.amount}
        aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(shown.amount)}
        aria-valuetext={`${Math.round(shown.hue)}°, ${Math.round(shown.amount)}%`} aria-disabled={disabled || undefined}
        onKeyDown={key}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          dragging.current = true;
          original.current = { hue, amount };
          preview(atPointer(event.clientX, event.clientY));
        }}
        onPointerMove={(event) => { if (dragging.current) preview(atPointer(event.clientX, event.clientY)); }}
        onPointerUp={(event) => {
          if (!dragging.current) return;
          const next = atPointer(event.clientX, event.clientY);
          dragging.current = false;
          setDraft(null);
          onCommit(patchOf(next));
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={() => { if (dragging.current) cancel(); }}
        className="relative h-[72px] w-[72px] shrink-0 cursor-crosshair touch-none rounded-full border border-[var(--border-strong)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
        style={{ background: 'conic-gradient(from 90deg, #ff0000 0deg, #ffff00 60deg, #00ff00 120deg, #00ffff 180deg, #0000ff 240deg, #ff00ff 300deg, #ff0000 360deg)' }}>
        <span className="pointer-events-none absolute inset-0 rounded-full" style={{ background: 'radial-gradient(circle, #fff 0%, rgb(255 255 255 / 0%) 68%)' }} />
        <span className="pointer-events-none absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-[var(--text)] shadow-[0_0_0_1px_rgb(0_0_0/0.45)]"
          style={{ left: `${50 + point.x * 44}%`, top: `${50 + point.y * 44}%` }} />
      </div>
      <span data-hue-value="" className="min-w-0 flex-1 truncate text-[10px] tabular-nums text-[var(--text-muted)]">
        {Math.round(shown.hue)}° · {Math.round(shown.amount)}%
      </span>
    </div>
  );
}

/**
 * M3-3: a grading-curve parameter's row. The real editing happens on the card's shared `GradeCurveEditor` canvas; this
 * row only names the channel and says how many control points it holds, so the parameter still reads correctly in any
 * panel that renders specs generically and never falls through to the number slider below.
 */
function CurveField({ label, value }: { label: string; value: EffectParamValue }) {
  const t = useT();
  const text = typeof value === 'string' ? value : '';
  const count = decodeCurve(text)?.length ?? 0;
  return (
    <div className="flex h-[22px] items-center gap-2">
      <span className="w-[64px] shrink-0 truncate text-[11px] text-[var(--text-muted)]" title={label}>{label}</span>
      <span data-fx-curve-summary="" className="min-w-0 flex-1 truncate text-[10px] text-[var(--text-faint)]">
        {count ? t('effects.color.curves.points').replace('{count}', String(count)) : t('effects.color.curves.linear')}
      </span>
    </div>
  );
}

/** What the card hands down so a parameter can be keyframed (E-13); absent for fixed items and unwired panels. */
export type KeyframeControls = {
  /** The parameter's keyframe count: the arrows only appear once there is one. */
  count: number;
  /** Whether this parameter accepts keyframes at all; a refused one shows a disabled switch with the reason. */
  animatable: boolean;
  /** A keyframe sits on the playhead's frame, so the diamond is filled and pressing it removes. */
  atKeyframe: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  /**
   * The animation switch (plan M1-4): off keeps every keyframe and only stops it driving the value. Absent on a panel
   * that has no switch, where the parameter simply reads as on.
   */
  enabled?: boolean;
  onToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
  onEnabledChange?: () => void;
  /** Clear every keyframe of this parameter: a separate, undoable edit, never a side effect of the switch. */
  onClear?: () => void;
};

export function EffectParamControl({
  spec, value, disabled = false, onPreview, onCommit, keyframe, pair,
}: {
  spec: ParamSpec;
  value: EffectParamValue;
  disabled?: boolean;
  onPreview?: (value: EffectParamValue) => void;
  onCommit: (value: EffectParamValue) => void;
  keyframe?: KeyframeControls;
  pair?: {
    amountKey: string;
    amount: number;
    onPreview: (patch: EffectParamPatch) => void;
    onCommit: (patch: EffectParamPatch) => void;
  };
}) {
  const t = useT();
  const label = t(spec.label);
  const min = spec.min ?? (spec.kind === 'color' || spec.kind === 'boolean' || spec.kind === 'enum' ? 0 : -100);
  const max = spec.max ?? (spec.kind === 'percent' || spec.kind === 'angle' ? 100 : 1000);
  const step = spec.step ?? 1;
  const number = typeof value === 'number' && Number.isFinite(value) ? value : Number(spec.default) || 0;
  const revert = () => onPreview?.(spec.default);

  const body = ((): ReactNode => {
    if (spec.kind === 'curve') return <CurveField label={label} value={value} />;

    if (spec.kind === 'hue-pad') {
      return pair ? (
        <HuePadField paramKey={spec.key} amountKey={pair.amountKey} hue={number} amount={pair.amount}
          label={label} disabled={disabled} onPreview={pair.onPreview} onCommit={pair.onCommit} />
      ) : null;
    }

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
          <SelectField label={label} value={typeof value === 'string' ? value : String(spec.default)} disabled={disabled}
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
          <ColorField label={label} value={typeof value === 'string' ? value : String(spec.default)} disabled={disabled}
            {...(spec.validateColor ? { validate: spec.validateColor } : {})}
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
  const animatable = keyframe.animatable;
  /* A switch exists for every animatable parameter. With no frames it is visible but disabled: M1-4's switch turns an
     existing animation on and off, it does not create one. A non-animatable parameter says why instead of hiding. */
  const switchLabel = !animatable
    ? t('effects.keyframe.notAnimatable')
    : keyframe.count === 0
      ? t('effects.keyframe.noFrames')
      : t(keyframe.enabled === false ? 'effects.keyframe.enable' : 'effects.keyframe.disable');
  return (
    <div className="flex items-center gap-1">
      <div className="flex shrink-0 items-center">
        {animatable ? (
          <Tooltip label={t(keyframe.atKeyframe ? 'effects.keyframe.remove' : 'effects.keyframe.add')}>
            <button type="button" disabled={disabled}
              data-fx-keyframe={keyframe.atKeyframe ? 'on' : keyframe.count ? 'some' : 'off'}
              aria-pressed={keyframe.atKeyframe} aria-label={t(keyframe.atKeyframe ? 'effects.keyframe.remove' : 'effects.keyframe.add')}
              onClick={keyframe.onToggle}
              className={`flex h-[18px] w-[15px] items-center justify-center rounded-[6px] disabled:opacity-40 ${
                keyframe.atKeyframe ? 'text-[var(--accent)]' : keyframe.count ? 'text-[var(--text-muted)]' : 'text-[var(--text-faint)]'}`}>
              <Diamond size={9} fill={keyframe.atKeyframe ? 'currentColor' : 'none'} />
            </button>
          </Tooltip>
        ) : (
          <Tooltip label={switchLabel}>
            <button type="button" disabled data-fx-animation="blocked"
              aria-label={switchLabel} title={switchLabel}
              className="flex h-[18px] w-[15px] cursor-not-allowed items-center justify-center rounded-[6px] text-[var(--text-faint)] opacity-40">
              <Power size={9} />
            </button>
          </Tooltip>
        )}
        {animatable && keyframe.onEnabledChange ? (
          <Tooltip label={switchLabel}>
            <button type="button" disabled={disabled || keyframe.count === 0}
              data-fx-animation={keyframe.count === 0 ? 'empty' : keyframe.enabled === false ? 'off' : 'on'}
              aria-pressed={keyframe.count > 0 && keyframe.enabled !== false}
              aria-label={switchLabel} title={switchLabel}
              onClick={keyframe.onEnabledChange}
              className={`flex h-[18px] w-[15px] items-center justify-center rounded-[6px] disabled:cursor-not-allowed disabled:opacity-40 ${
                keyframe.count === 0 ? 'text-[var(--text-faint)]' : keyframe.enabled === false ? 'text-[var(--text-faint)]' : 'text-[var(--accent)]'}`}>
              <Power size={9} />
            </button>
          </Tooltip>
        ) : null}
        {animatable && keyframe.count ? (
          <>
            <button type="button" disabled={disabled || !keyframe.hasPrev} aria-label={t('effects.keyframe.prev')}
              onClick={keyframe.onPrev}
              className="flex h-[18px] w-[13px] items-center justify-center rounded-[6px] text-[var(--text-muted)] disabled:opacity-30">
              <ChevronLeft size={10} />
            </button>
            <button type="button" disabled={disabled || !keyframe.hasNext} aria-label={t('effects.keyframe.next')}
              onClick={keyframe.onNext}
              className="flex h-[18px] w-[13px] items-center justify-center rounded-[6px] text-[var(--text-muted)] disabled:opacity-30">
              <ChevronRight size={10} />
            </button>
            {keyframe.onClear ? (
              <Tooltip label={t('effects.keyframe.clear')}>
                <button type="button" disabled={disabled} data-fx-keyframe-clear=""
                  aria-label={t('effects.keyframe.clear')} title={t('effects.keyframe.clear')}
                  onClick={keyframe.onClear}
                  className="flex h-[18px] w-[13px] items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--err)] disabled:opacity-30">
                  <X size={9} />
                </button>
              </Tooltip>
            ) : null}
          </>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">{body}</div>
    </div>
  );
}
