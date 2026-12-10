/**
 * M5-3 — the per-parameter preview/export audit.
 *
 * The rule it records (`TR-M5-3.1`): every user-adjustable parameter of a chain effect either reaches the exported
 * picture or names, with one i18n key, why it cannot. This module is the machine-readable list; `export-audit.test.ts`
 * enforces it against the registry, so a new `ParamSpec` cannot be added without a decision.
 *
 * What "reaches the exported picture" means here, and why:
 * - `preview-css`: the preview's own CSS is what an export bakes (`composeFxCss` → `fxCssForFilm` → the renderer's
 *   `el.style`), so a parameter that changes the composed CSS is in the frames. This is the real path for every card:
 *   the renderer never consumes the ffmpeg `ExportStep` list.
 * - `none`: the parameter changes neither the preview nor the exported frames. That is allowed only with a `note` — the
 *   i18n key the card shows — so the limitation is stated instead of silently ignored.
 *
 * `adapter` records what the effect's `ExportAdapter` declares (`ffmpeg` step, `css-baked`, or no export), because the
 * audit asks about the adapter as well as the picture. A declared ffmpeg step is a capability/plan reading: for an
 * effect that also has a preview adapter its parameters still reach the frames through `preview-css`.
 *
 * Fixed items (`fixed.*`) are deliberately out of scope: they are the clip's own fields (box, style, speed, volume,
 * channel volume, panner) carried by film.html and drawn by the renderer, not parameters of a chain effect. The
 * milestone audits the new effect cards; fixed-field coverage lives in `fixed-mapping.test.ts`.
 */
import './builtins.ts';
import { EFFECT_IDS } from './defaults.ts';
import { effectRegistry } from './registry.ts';

/** How the exported picture gets a parameter's value. */
export type ExportCarrier = 'preview-css' | 'none';

/** What the effect's registered `ExportAdapter` declares. */
export type ExportAdapterKind = 'ffmpeg' | 'css-baked' | 'none';

/** One audited parameter. */
export type ParamExportRow = {
  effectId: string;
  key: string;
  carrier: ExportCarrier;
  adapter: ExportAdapterKind;
  /** The i18n key of the reason, when `carrier` is `none`. */
  note?: string;
};

type ParamOverride = { carrier?: ExportCarrier; note?: string };

type EffectRoute = {
  carrier: ExportCarrier;
  adapter: ExportAdapterKind;
  /** Applied to every parameter of the effect unless overridden. */
  note?: string;
  params?: Record<string, ParamOverride>;
};

const ROUTES: Readonly<Record<string, EffectRoute>> = {
  /* adjustments with a real ffmpeg filter; their preview is CSS and the export bakes that same CSS */
  [EFFECT_IDS.brightness]: { carrier: 'preview-css', adapter: 'ffmpeg' },
  [EFFECT_IDS.contrast]: { carrier: 'preview-css', adapter: 'ffmpeg' },
  [EFFECT_IDS.saturate]: { carrier: 'preview-css', adapter: 'ffmpeg' },
  [EFFECT_IDS.hue]: { carrier: 'preview-css', adapter: 'ffmpeg' },
  [EFFECT_IDS.grayscale]: { carrier: 'preview-css', adapter: 'ffmpeg' },
  [EFFECT_IDS.gaussian]: { carrier: 'preview-css', adapter: 'ffmpeg' },
  [EFFECT_IDS.sharpen]: { carrier: 'preview-css', adapter: 'ffmpeg' },
  [EFFECT_IDS.directional]: { carrier: 'preview-css', adapter: 'ffmpeg' },
  [EFFECT_IDS.mosaic]: { carrier: 'preview-css', adapter: 'ffmpeg' },

  [EFFECT_IDS.highlights]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.shadows]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.light]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.fade]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.vignette]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.colorPrimary]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.colorWheels]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.colorCurves]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.colorLut]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.lookCreative]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.colorKey]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.dropShadow]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.stroke]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.innerShadow]: { carrier: 'preview-css', adapter: 'css-baked' },

  /*
   * M5-6: the first batch of the effect families. Every one of them paints a filter part (or, for negate, a CSS
   * filter function), and the renderer bakes that same CSS into the exported frames — so every parameter is
   * `preview-css` and no note is needed.
   */
  [EFFECT_IDS.ripple]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.grain]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.scanlines]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.lightLeak]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.posterize]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.duotone]: { carrier: 'preview-css', adapter: 'css-baked' },
  [EFFECT_IDS.negate]: { carrier: 'preview-css', adapter: 'css-baked' },

  /*
   * The HSL target is a planar approximation: the ramp is read along the target hue's direction, so a pixel on that
   * ramp is always at hue distance 0 and `hueWidth`/`hueSoft` cannot narrow what is painted. The card's mappingNote
   * says exactly that. Denoise is an export-plan scalar: the preview cannot reproduce it and the renderer never runs
   * the hqdn3d plan string, so the card's own note is the declared reason. Both are `none` here — stated, not silent.
   */
  [EFFECT_IDS.colorHsl]: {
    carrier: 'preview-css',
    adapter: 'css-baked',
    params: {
      hueWidth: { carrier: 'none', note: 'effects.color.hsl.mappingNote' },
      hueSoft: { carrier: 'none', note: 'effects.color.hsl.mappingNote' },
      denoiseLuma: { carrier: 'none', note: 'effects.color.hsl.denoisePreviewNote' },
      denoiseChroma: { carrier: 'none', note: 'effects.color.hsl.denoisePreviewNote' },
    },
  },

  /*
   * E-14: the AI cut-out has no preview and no export until the matting service is connected; the export job reports
   * this exact key in its tray line and log.
   */
  [EFFECT_IDS.cutout]: {
    carrier: 'none',
    adapter: 'none',
    note: 'effects.export.note.aiCutout',
  },
};

/** The route declared for an effect, or undefined when the audit has no decision for it. */
export function exportRouteOf(effectId: string): EffectRoute | undefined {
  return ROUTES[effectId];
}

/**
 * Every audited parameter, one row per registered `ParamSpec` of a chain effect, in a stable order. The test asserts
 * the list is exactly the registry's non-fixed parameters, so there is no "unchecked" row and no stale one.
 */
export function paramExportAudit(): ParamExportRow[] {
  const rows: ParamExportRow[] = [];
  for (const def of effectRegistry.values()) {
    if (def.fixed) continue;
    const route = ROUTES[def.id];
    if (!route) continue;
    for (const spec of def.params) {
      const override = route.params?.[spec.key];
      const carrier = override?.carrier ?? route.carrier;
      const note = override?.note ?? route.note;
      rows.push({
        effectId: def.id,
        key: spec.key,
        carrier,
        adapter: route.adapter,
        ...(note !== undefined ? { note } : {}),
      });
    }
  }
  return rows.sort((a, b) => (a.effectId === b.effectId ? a.key.localeCompare(b.key) : a.effectId.localeCompare(b.effectId)));
}
