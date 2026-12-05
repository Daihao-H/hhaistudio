/** P0 tonal controls as animatable CSS filter steps, shared by the live preview and the CSS-baked export. */
import type { FxStep } from './model.ts';

export type TonalKind = 'highlights' | 'shadows' | 'light' | 'fade';

const clamp01 = (value: number): number => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const round = (value: number): number => Math.round(value * 100) / 100;

/**
 * The tonal look as ordinary CSS filter functions. Unlike a data-URI SVG filter, these values interpolate in WAAPI,
 * so a keyframed amount stays continuous in the export instead of jumping between two opaque URLs.
 *
 * Highlights and shadows are deliberately honest approximations: CSS has no luminance-masked tone control, so a
 * paired brightness/contrast move stands in for the masked curve. The effect descriptions say so in every language.
 */
export function tonalSteps(kind: TonalKind, amount: number): FxStep[] {
  const k = clamp01(amount / 100);
  if (k <= 0) return [];
  if (kind === 'highlights') return [
    { kind: 'adjust', key: 'brightness', value: round(k * 25) },
    { kind: 'adjust', key: 'contrast', value: round(k * 10) },
  ];
  if (kind === 'shadows') return [
    { kind: 'adjust', key: 'brightness', value: round(-k * 20) },
    { kind: 'adjust', key: 'contrast', value: round(k * 15) },
  ];
  if (kind === 'light') return [
    { kind: 'adjust', key: 'brightness', value: round(k * 12) },
    { kind: 'adjust', key: 'contrast', value: round(-k * 8) },
    { kind: 'adjust', key: 'saturate', value: round(k * 5) },
  ];
  return [
    { kind: 'adjust', key: 'contrast', value: round(-k * 25) },
    { kind: 'adjust', key: 'brightness', value: round(k * 8) },
    { kind: 'adjust', key: 'saturate', value: round(-k * 20) },
  ];
}
