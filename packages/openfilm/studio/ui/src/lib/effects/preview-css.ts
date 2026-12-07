/**
 * The one place that turns FxSteps into a preview style. It composes with clip-look/grade helpers instead of
 * overwriting whole CSS channels: grade stays first, adjustments and filter parts follow, drop-shadows come after
 * them, and a mask stroke stays last. `mask-image` is never touched here (clip-mask owns it).
 */
import {
  declared, filterParts, innerShadowCss, innerShadowOf, isMaskStroke, placedStrokeCss, placedStrokeOf,
  withAdjust, withDeclarations, withShadow,
  type AdjustKey, type PlacedStroke, type Shadow,
} from '../clip-look.ts';
import { isLookPart, withGrade } from '../grade.ts';
import { effectDefOf } from './registry.ts';
import { vignetteShadowCss } from './vignette.ts';
import type { EffectChain, FxFilterPart, MediaKind, PreviewContext } from './model.ts';

export type FxPreviewContext = {
  /** The committed clip.style, as written in the document. */
  css: string;
  read: (prop: string) => string | undefined;
  box?: { w?: number; h?: number };
  kind: MediaKind;
  /** Optional real clip for adapters that need source/field context; P0 builtins do not. */
  clip?: PreviewContext['clip'];
};

export type FxPreviewPatch = {
  /** Complete preview style, or null to restore the committed style (nothing to preview). */
  css: string | null;
  /** The composed filter, for assertions and later export validation. */
  filter: string | null;
  changed: boolean;
};

type Part = { name: string; args: string };

const partText = (part: Part): string => `${part.name}(${part.args})`;
const joinParts = (parts: readonly Part[]): string => parts.map(partText).join(' ');

/** E-16: a vignette as one inset shadow — the composer writes declarations for the clip's own element only.
 *  M3-7: the shape itself lives in vignette.ts, so the legacy card and the parametric one cannot drift apart. */

/** Insert an adjustment through clip-look, then keep the result as structured parts. */
function withAdjustParts(parts: Part[], key: AdjustKey, value: number): Part[] {
  return filterParts(withAdjust(joinParts(parts), key, value) ?? '') ?? [];
}

/** Insert a drop-shadow through clip-look, in its slot before a mask stroke. */
function withShadowParts(parts: Part[], shadow: Shadow): Part[] {
  return filterParts(withShadow(joinParts(parts), shadow) ?? '') ?? [];
}

/** Insert a filter part before any drop-shadow (and therefore before the mask stroke appended at the end). */
function withFilterPart(parts: Part[], part: FxFilterPart): Part[] {
  const next = parts.filter((p) => !(p.name === part.name && p.args === part.args));
  const shadow = next.findIndex((p) => p.name === 'drop-shadow' || isMaskStroke(p));
  next.splice(shadow < 0 ? next.length : shadow, 0, { name: part.name, args: part.args });
  return next;
}

/**
 * Compose a preview for a draft chain. Disabled, unknown and unsupported effects are skipped. An empty or no-op
 * chain returns a null patch so the caller can clear the preview without touching the document.
 */
export function composeFxCss(chain: EffectChain, ctx: FxPreviewContext): FxPreviewPatch {
  const read = (prop: string): string | undefined => ctx.read?.(prop) ?? declared(ctx.css ?? '', prop);
  const oldFilter = read('filter') ?? '';
  const original = filterParts(oldFilter) ?? [];
  const grade = original.find(isLookPart);
  const maskStroke = original.filter(isMaskStroke);
  let parts: Part[] = original.filter((p) => !isLookPart(p) && !isMaskStroke(p));
  const set: Record<string, string | null> = {};
  const wasStroke = placedStrokeOf(read);
  let applied = 0;

  /* The box-shadow an effect would replace: what this composition already wrote wins over the committed style, so a
     later vignette or inner shadow always wins over an earlier one instead of both reading the old document. */
  const currentBoxShadow = (): string | undefined =>
    Object.prototype.hasOwnProperty.call(set, 'box-shadow') ? set['box-shadow'] ?? undefined : read('box-shadow');
  const canWriteBoxShadow = (): boolean => {
    const parsed = innerShadowOf(currentBoxShadow());
    /* undefined: nothing there; an inner shadow: ours to replace; null: an outer or multiple shadows — leave them. */
    return parsed === undefined || parsed !== null;
  };

  for (const inst of chain.effects) {
    if (!inst.enabled) continue;
    const def = effectDefOf(inst.effectId);
    if (!def || !def.preview.supported) continue;
    const steps = def.preview.toPreview(inst, { clip: ctx.clip ?? { src: '' }, declared: read });
    if (!steps?.length) continue;
    applied += 1;
    for (const step of steps) {
      switch (step.kind) {
        case 'adjust':
          parts = withAdjustParts(parts, step.key, step.value);
          break;
        case 'filterPart':
          parts = withFilterPart(parts, step.part);
          break;
        case 'shadow':
          parts = withShadowParts(parts, step.shadow);
          break;
        case 'stroke':
          Object.assign(set, placedStrokeCss(step.stroke as PlacedStroke, wasStroke));
          break;
        case 'innerShadow': {
          /* an outer box-shadow belongs to the clip's own look: do not replace it with an inner shadow */
          if (canWriteBoxShadow()) {
            set['box-shadow'] = innerShadowCss(step.shadow);
          }
          break;
        }
        case 'vignette':
          /* M3-7: the legacy card (a project that carries `amount` alone) still writes the very same inset shadow, so a
             migrated project renders exactly as it did. The parametric ramp rides a filter part instead (see vignette.ts). */
          if (canWriteBoxShadow()) set['box-shadow'] = vignetteShadowCss(step.amount);
          break;
      }
    }
  }

  if (!applied) return { css: null, filter: null, changed: false };

  const composed = withGrade(joinParts(parts) || undefined, grade ? partText(grade) : null);
  const finalParts = filterParts(composed ?? '') ?? [];
  finalParts.push(...maskStroke);
  const filter = joinParts(finalParts) || null;

  const declarations: Record<string, string | null> = { filter };
  let changed = (filter ?? '') !== oldFilter;
  for (const [prop, value] of Object.entries(set)) {
    declarations[prop] = value;
    if ((read(prop) ?? '') !== (value ?? '')) changed = true;
  }
  if (!changed) return { css: null, filter: null, changed: false };

  return { css: withDeclarations(ctx.css ?? '', declarations), filter, changed: true };
}
