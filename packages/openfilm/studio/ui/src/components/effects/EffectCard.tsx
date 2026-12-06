/**
 * A card in the effect chain. Fixed cards read their values from existing clip fields, cannot be removed or dragged,
 * and never become instances in `fx.effects`. Unknown ids are shown read-only with their raw parameters so a project
 * written by a newer plugin is never silently altered.
 *
 * The card is the chain's list row as well as its editor: folded it is one line of name and switches, unfolded it holds
 * this effect's parameters and — through `footer` — the frame strip and curve editor that belong to it. `selected`
 * marks the one row the inspector is showing frames for, so a curve is never floating beside a card it does not own.
 */
import { useState, type ReactNode } from 'react';
import { ChevronRight, EyeOff, GripVertical, Pencil, Pipette, Power, RotateCcw, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import { Tooltip } from '../Tooltip';
import { EFFECT_IDS } from '@/lib/effects/defaults.ts';
import { effectDefOf, unknownDefOf } from '@/lib/effects/registry.ts';
import { acceptsEffectDrag } from '@/lib/effects/catalog-drag.ts';
import { paramsWithDefaults, numberParam } from '@/lib/effects/params.ts';
import { isAnimatableParam, isKeyframeOff, keyframesOf, neighborKeyframes, valueAt } from '@/lib/effects/keyframes.ts';
import { EffectParamControl, type KeyframeControls } from './EffectParamControl';
import { GradeCurveEditor } from './GradeCurveEditor';
import { HslTargetEditor } from './HslTargetEditor';
import { HslSecondaryEditor } from './HslSecondaryEditor';
import type { EffectInstance, EffectParamPatch, EffectParamValue, Keyframe } from '@/lib/effects/model.ts';

/** How the panel wires keyframes into an ordinary (non-fixed) card; absent when the panel has no playhead (E-13). */
export type CardKeyframes = {
  /** The source second the playhead is on, where a diamond writes and a read parameter is evaluated. */
  at: number;
  onToggle: (key: string, add: boolean, value: number) => void;
  /** Take the playhead to a keyframe's source second. */
  onSeek: (t: number) => void;
  /** The parameter whose frames the dock shows; `at` also selects that exact frame in the shared keyframe store. */
  onSelect: (key: string, at?: number) => void;
  /** The animation switch (plan M1-4): switching it writes one edit and keeps every frame. */
  onEnabledChange?: (key: string) => void;
  /** Clear this parameter's frames: one edit, one undo, and the static value stays. */
  onClear?: (key: string) => void;
  /** Fixed cards read their frames from the unified channel model instead of an EffectInstance. */
  framesFor?: (key: string) => Keyframe[];
  valueAt?: (key: string, t: number) => number;
};

export function EffectCard({
  inst, expanded, fixedId, fixedParams, index, disabled = false, keyframes, selected = false, footer,
  onExpand, onToggle, onReset, onRemove, onRename, onDragStart, onDrop,
  onParamPreview, onParamCommit, onWhiteBalance,
}: {
  inst: EffectInstance;
  expanded: boolean;
  /** A fixed card is derived from a clip field; it has no instance in the chain. */
  fixedId?: string;
  fixedParams?: Record<string, EffectParamValue>;
  index?: number;
  disabled?: boolean;
  keyframes?: CardKeyframes;
  /** True on the card whose parameter the inspector is showing frames and a curve for: the row says so with a ring. */
  selected?: boolean;
  /** This card's own frame strip and curve editor, built by the panel; drawn after the parameters, inside the card. */
  footer?: ReactNode;
  onExpand: () => void;
  onToggle?: () => void;
  onReset?: () => void;
  onRemove?: () => void;
  /** Rename this instance (blank clears the label); one commit, one undo. */
  onRename?: (label: string) => void;
  onDragStart?: (index: number) => void;
  onDrop?: (index: number) => void;
  onParamPreview?: (patch: EffectParamPatch) => void;
  onParamCommit: (patch: EffectParamPatch) => void;
  /** M3-1: a screen colour picked for white balance; one call is one edit, one undo. */
  onWhiteBalance?: (hex: string) => void;
}) {
  const t = useT();
  const def = effectDefOf(inst.effectId) ?? unknownDefOf(inst.effectId);
  const unknown = effectDefOf(inst.effectId) === undefined;
  const params = fixedId ? fixedParams ?? {} : paramsWithDefaults(inst, effectDefOf(inst.effectId));
  const pairedKeys = new Set(def.params.flatMap((spec) => spec.kind === 'hue-pad' && spec.amountKey ? [spec.amountKey] : []));
  const visibleParams = def.params.filter((spec) => !pairedKeys.has(spec.key));
  const active = inst.enabled;
  const [editingLabel, setEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState(inst.label ?? '');
  const title = inst.label?.trim() || t(def.title);
  const startRename = () => {
    if (!onRename || disabled) return;
    setLabelDraft(inst.label ?? '');
    setEditingLabel(true);
  };
  const commitRename = () => {
    if (!editingLabel) return;
    onRename?.(labelDraft);
    setEditingLabel(false);
  };

  /* M3-1 tools belong to the primary-correction card only. Auto color is a disabled promise, not an effect instance. */
  const primary = !fixedId && !unknown && inst.effectId === EFFECT_IDS.colorPrimary && Boolean(onWhiteBalance);
  /* M3-3: the four grading curves share one canvas; their param rows are only summaries. */
  const curves = !fixedId && !unknown && inst.effectId === EFFECT_IDS.colorCurves;
  /* M3-4: the HSL target's hue range and sliders share one tool strip. */
  const hsl = !fixedId && !unknown && inst.effectId === EFFECT_IDS.colorHsl;
  const eyeDropper = typeof window !== 'undefined'
    && 'EyeDropper' in window
    ? (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper
    : undefined;
  const whiteBalanceState = !primary ? null
    : !eyeDropper ? 'unsupported'
      : disabled || !active ? 'disabled' : 'ready';
  const whiteBalanceReason = whiteBalanceState === 'unsupported'
    ? t('effects.color.whiteBalance.unsupported')
    : t('effects.color.whiteBalance.note');
  const autoReason = t('effects.color.autoFix.disabled');
  const pickWhiteBalance = async () => {
    if (whiteBalanceState !== 'ready' || !eyeDropper) return;
    try {
      const { sRGBHex } = await new eyeDropper().open();
      onWhiteBalance?.(sRGBHex);
    } catch { /* the person cancelled the picker */ }
  };

  return (
    <div
      data-fx-card={inst.id}
      data-fx-card-label={inst.label ?? ''}
      data-fx-unknown={unknown ? 'true' : undefined}
      {...(selected ? { 'data-fx-card-selected': '' } : {})}
      draggable={!fixedId && !disabled && onDragStart != null}
      onDragStart={(event) => {
        if (index == null || !onDragStart) return;
        event.dataTransfer.setData('text/plain', String(index));
        event.dataTransfer.effectAllowed = 'move';
        onDragStart(index);
      }}
      onDragOver={(event) => {
        /* an effect dragged out of the catalogue goes on the insertion lines between cards, never on a card */
        if (acceptsEffectDrag(event.dataTransfer)) return;
        if (!fixedId && onDrop) event.preventDefault();
      }}
      onDrop={(event) => {
        if (acceptsEffectDrag(event.dataTransfer)) return;
        if (index == null || !onDrop) return;
        event.preventDefault();
        const from = Number(event.dataTransfer.getData('text/plain'));
        if (Number.isInteger(from)) onDrop(index);
      }}
      className={`rounded-[6px] border bg-[var(--bg-field)] ${unknown ? 'border-dashed border-[var(--border)] opacity-70' : 'border-[var(--border)]'} ${active ? '' : 'opacity-60'} ${selected ? 'ring-1 ring-[var(--accent)]' : ''}`}
    >
      <div className="flex h-7 items-center gap-1 px-1">
        {editingLabel ? (
          <input
            autoFocus
            data-fx-label=""
            aria-label={t('effects.card.rename')}
            value={labelDraft}
            onChange={(event) => setLabelDraft(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') { event.preventDefault(); commitRename(); }
              else if (event.key === 'Escape') { event.preventDefault(); setEditingLabel(false); }
            }}
            className="h-5 min-w-0 flex-1 rounded border border-[var(--accent)] bg-[var(--bg-panel)] px-1 text-[11px] text-[var(--text)] outline-none"
          />
        ) : (
          <button type="button" aria-expanded={expanded} aria-label={title} onClick={onExpand}
            className="flex min-w-0 flex-1 items-center gap-1 rounded px-0.5 text-left text-[11px] text-[var(--text)]">
            <ChevronRight size={11} className={`shrink-0 text-[var(--text-faint)] transition-transform ${expanded ? 'rotate-90' : ''}`} />
            <span className="truncate">{title}</span>
            {unknown ? <span className="shrink-0 text-[9px] text-[var(--text-faint)]">{t('effects.card.unknown')}</span> : null}
            {fixedId ? <span className="shrink-0 text-[9px] text-[var(--text-faint)]">{t('effects.card.fixed')}</span> : null}
            {/* E-10: a card whose effect the export cannot run says so here, before the export rather than in the result */}
            {!fixedId && !unknown && !def.export.supported ? (
              <Tooltip label={t('effects.card.notExported')}>
                <span data-fx-not-exported="" aria-label={t('effects.card.notExported')}
                  className="shrink-0 text-[var(--text-faint)]"><EyeOff size={10} /></span>
              </Tooltip>
            ) : null}
          </button>
        )}
        {!fixedId && !disabled && onRename ? (
          <Tooltip label={t('effects.card.rename')}>
            <button type="button" data-fx-rename="" aria-label={t('effects.card.rename')}
              title={t('effects.card.rename')} onClick={startRename}
              className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)]"><Pencil size={10} /></button>
          </Tooltip>
        ) : null}
        {!fixedId && !disabled && onDragStart ? (
          <Tooltip label={t('effects.card.drag')}>
            <span aria-hidden className="flex h-5 w-4 shrink-0 cursor-grab items-center justify-center text-[var(--text-faint)]"><GripVertical size={11} /></span>
          </Tooltip>
        ) : null}
        {!fixedId && !disabled && onToggle ? (
          <Tooltip label={t(active ? 'effects.card.disable' : 'effects.card.enable')}>
            <button type="button" aria-label={t(active ? 'effects.card.disable' : 'effects.card.enable')} aria-pressed={active}
              onClick={onToggle} className={`flex h-5 w-5 items-center justify-center rounded ${active ? 'text-[var(--accent)]' : 'text-[var(--text-faint)]'}`}>
              <Power size={11} />
            </button>
          </Tooltip>
        ) : null}
        {!disabled && onReset ? (
          <Tooltip label={t('effects.card.reset')}>
            <button type="button" aria-label={t('effects.card.reset')} onClick={onReset} className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)]"><RotateCcw size={11} /></button>
          </Tooltip>
        ) : null}
        {!fixedId && !disabled && onRemove ? (
          <Tooltip label={t('effects.card.remove')}>
            <button type="button" aria-label={t('effects.card.remove')} onClick={onRemove} className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)]"><Trash2 size={11} /></button>
          </Tooltip>
        ) : null}
      </div>
      {expanded ? (
        unknown ? (
          <pre className="select-text overflow-auto border-t border-[var(--border)] px-2 py-1 text-[10px] leading-4 text-[var(--text-muted)]">
            {JSON.stringify(inst.params, null, 2)}
          </pre>
        ) : (
          <div className="flex flex-col gap-1 border-t border-[var(--border)] px-2 py-1.5">
            {visibleParams.map((spec, position) => {
              const frames = keyframes ? keyframes.framesFor?.(spec.key) ?? (fixedId ? [] : keyframesOf(inst, spec.key)) : [];
              /* E-13: a keyframed parameter reads what the playhead says; before any keyframe the committed value */
              const shown = frames.length ? keyframes?.valueAt?.(spec.key, keyframes.at) ?? valueAt(inst, spec.key, keyframes!.at) : params[spec.key] ?? spec.default;
              const near = frames.some((point) => Math.abs(Number(point.t) - Number(keyframes!.at)) <= 1e-3);
              const neighbors = frames.length && keyframes
                ? fixedId
                  ? { prev: frames.filter((point) => point.t < keyframes.at - 1e-3).at(-1), next: frames.find((point) => point.t > keyframes.at + 1e-3) }
                  : neighborKeyframes(inst, spec.key, keyframes.at)
                : {};
              const controls: KeyframeControls | undefined = keyframes
                ? {
                  count: frames.length,
                  animatable: isAnimatableParam(spec),
                  atKeyframe: near,
                  hasPrev: Boolean(neighbors.prev),
                  hasNext: Boolean(neighbors.next),
                  /* the switch is the instance's own when the frames live on it; a fixed card reads a clip field */
                  ...(!fixedId ? { enabled: !isKeyframeOff(inst, spec.key) } : {}),
                  ...(!fixedId && keyframes.onEnabledChange ? {
                    onEnabledChange: () => { keyframes.onSelect(spec.key); keyframes.onEnabledChange!(spec.key); },
                  } : {}),
                  onToggle: () => {
                    keyframes.onSelect(spec.key);
                    keyframes.onToggle(spec.key, !near, typeof shown === 'number' ? shown : Number(spec.default) || 0);
                  },
                  onPrev: () => {
                    if (!neighbors.prev) return;
                    keyframes.onSelect(spec.key, neighbors.prev.t);
                    keyframes.onSeek(neighbors.prev.t);
                  },
                  onNext: () => {
                    if (!neighbors.next) return;
                    keyframes.onSelect(spec.key, neighbors.next.t);
                    keyframes.onSeek(neighbors.next.t);
                  },
                  ...(keyframes.onClear ? { onClear: () => keyframes.onClear!(spec.key) } : {}),
                }
                : undefined;
              const preview = onParamPreview
                ? (patch: EffectParamPatch) => { keyframes?.onSelect(spec.key); onParamPreview(patch); }
                : undefined;
              return (
                /* the first field is marked so an effect just added from the catalogue can put the cursor in it */
                <div key={spec.key} {...(position === 0 ? { 'data-fx-param-first': '' } : {})}>
                  <EffectParamControl spec={spec} value={shown}
                    disabled={disabled || !active && !fixedId}
                    {...(preview ? { onPreview: (value) => preview({ [spec.key]: value }) } : {})}
                    {...(controls ? { keyframe: controls } : {})}
                    {...(spec.kind === 'hue-pad' && spec.amountKey ? {
                      pair: {
                        amountKey: spec.amountKey,
                        amount: numberParam(params, spec.amountKey, Number(spec.default) || 0),
                        onPreview: preview ?? (() => {}),
                        onCommit: onParamCommit,
                      },
                    } : {})}
                    onCommit={(value) => onParamCommit({ [spec.key]: value })} />
                </div>
              );
            })}
            {primary ? (
              <div data-fx-primary-tools="" className="mt-1 flex flex-col gap-1 border-t pt-1" style={{ borderColor: 'var(--border)' }}>
                <div className="flex items-center gap-1">
                  <Tooltip label={whiteBalanceReason}>
                    <button type="button"
                      data-fx-white-balance={whiteBalanceState ?? undefined}
                      disabled={whiteBalanceState !== 'ready'}
                      aria-label={t('effects.color.whiteBalance.pick')}
                      title={whiteBalanceReason}
                      onClick={() => { void pickWhiteBalance(); }}
                      className="flex h-[22px] min-w-0 items-center gap-1 rounded-[5px] border border-[var(--border)] px-1.5 text-[10px] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-50">
                      <Pipette size={11} aria-hidden />
                      <span className="truncate">{t('effects.color.whiteBalance.pick')}</span>
                    </button>
                  </Tooltip>
                  <Tooltip label={autoReason}>
                    <button type="button" disabled data-fx-auto-color=""
                      aria-label={autoReason} title={autoReason}
                      className="flex h-[22px] shrink-0 cursor-not-allowed items-center rounded-[5px] border border-[var(--border)] px-1.5 text-[10px] text-[var(--text-faint)] opacity-50">
                      {t('effects.color.autoFix.label')}
                    </button>
                  </Tooltip>
                </div>
                <p data-fx-white-balance-note="" className="text-[9.5px] leading-4 text-[var(--text-muted)]">
                  {t('effects.color.whiteBalance.note')}
                </p>
                <p data-fx-auto-color-note="" className="text-[9.5px] leading-4 text-[var(--text-muted)]">
                  {autoReason}
                </p>
                <p data-fx-color-mapping-note="" className="text-[9.5px] leading-4 text-[var(--text-faint)]">
                  {t('effects.color.mappingNote')}
                </p>
              </div>
            ) : null}
            {curves ? (
              <div data-fx-curves-tools="" className="mt-1 flex flex-col gap-1 border-t pt-1" style={{ borderColor: 'var(--border)' }}>
                <GradeCurveEditor
                  valueOf={(key) => { const value = params[key]; return typeof value === 'string' ? value : ''; }}
                  onPreview={(key, value) => onParamPreview?.({ [key]: value })}
                  onCommit={(key, value) => onParamCommit({ [key]: value })}
                  disabled={disabled || !active}
                />
                <p data-fx-curves-note="" className="text-[9.5px] leading-4 text-[var(--text-faint)]">
                  {t('effects.color.curves.approxNote')}
                </p>
              </div>
            ) : null}
            {hsl ? (
              <div className="mt-1 flex flex-col gap-1 border-t pt-1" style={{ borderColor: 'var(--border)' }}>
                <HslTargetEditor
                  valueOf={(key) => { const value = params[key]; return typeof value === 'number' ? value : 0; }}
                  onPreview={(patch) => onParamPreview?.(patch)}
                  onCommit={onParamCommit}
                  disabled={disabled || !active}
                />
                <p data-fx-hsl-note="" className="text-[9.5px] leading-4 text-[var(--text-faint)]">
                  {t('effects.color.hsl.mappingNote')}
                </p>
                <HslSecondaryEditor
                  valueOf={(key) => { const value = params[key]; return typeof value === 'number' ? value : 0; }}
                  onCommit={onParamCommit}
                  disabled={disabled || !active}
                />
              </div>
            ) : null}
            {/* parameters → this card's frames → the curve of the frame picked in them */}
            {footer}
          </div>
        )
      ) : null}
    </div>
  );
}
