/**
 * M4-7: a layer's own name, the looks several layers share, and the text that masks what is under it.
 *
 * **The name is kept on the element.** A layer the person has renamed keeps that name in the page itself (an
 * attribute on the element), so the name survives a reload, a save and an export — it is not a label the panel
 * remembers for the session.
 *
 * **A look several layers share** is a **named style**: the layers that wear it name it, and the style itself is
 * held in the project — in the project's own editor state, next to the templates
 * (`src/graphic-templates.mjs`: `.film/graphic-templates.json`'s `styles` section). The layers keep the *name*, not a
 * copy of the look, so changing the style changes every layer that wears it — that is what "reused" means here. A
 * layer whose style is resolved is written out as the CSS the runtime paints, so the page never has to know about
 * styles at all.
 *
 * **The text that masks what is under it**: a text layer marked as a mask shows the layers under it **only inside
 * the shape of the words**. The mask is an SVG the text draws, given to the layers under it as `mask-image`. The
 * export of a page clip is the page rendered by a browser, so what the preview shows is what the export draws —
 * the text mask is in the export as it is in the preview.
 *
 * Pure: no DOM, no React.
 */
import { svgData } from '../effects/color-filter.ts';
import type { OverrideGeometry } from '../film-overrides.ts';
import type { GraphicAppearance, GraphicLayer, GraphicScene, TextProps } from './scene.ts';

/** The attribute a layer's own name is kept in, on the element in the page. */
export const NAME_ATTR = 'data-layer-name';

/** The attribute the name of the look a layer wears is kept in. */
export const STYLE_ATTR = 'data-layer-style';

/**
 * The patch that writes a layer's own name onto its element.
 *
 * The name is an attribute of the element (`data-layer-name`), not a property of the clip: the page's own element
 * keeps it, so it is there for the preview, for the export and for the next time the project is opened.
 */
export function renamePatch(name: string): OverrideGeometry {
  return { attrs: { [NAME_ATTR]: name } };
}

/** A layer's own name, from the attributes it has. */
export function nameOf(attrs: Record<string, string | null> | undefined): string | undefined {
  const name = attrs?.[NAME_ATTR];
  return typeof name === 'string' && name ? name : undefined;
}

/**
 * The patch that makes a layer wear a named look.
 *
 * The name is kept on the element; the look itself is resolved when the scene is written out (see `resolveStyles`),
 * so the page never has to know what a style is.
 */
export function stylePatch(ref: string): OverrideGeometry {
  return { attrs: { [STYLE_ATTR]: ref } };
}

/** The name of the look a layer wears, from the attributes it has. */
export function styleRefOf(attrs: Record<string, string | null> | undefined): string | undefined {
  const ref = attrs?.[STYLE_ATTR];
  return typeof ref === 'string' && ref ? ref : undefined;
}

/** The named looks of a project: a name, and the look itself. */
export type GraphicStyles = Readonly<Record<string, GraphicAppearance>>;

/**
 * The scene with the looks resolved: every layer that wears a named look has that look.
 *
 * A layer that wears a style that is not in the registry keeps its own look — a style that is not there is no
 * style, not an empty one. Nothing is written back to the registry: the layers wear the style by name, so the
 * style can still be changed for all of them.
 */
export function resolveStyles(scene: GraphicScene, styles: GraphicStyles): GraphicScene {
  return {
    ...scene,
    layers: scene.layers.map((layer) => {
      const ref = layer.styleRef;
      if (!ref) return layer;
      const style = styles[ref];
      if (!style) return layer;
      return { ...layer, appearance: { ...style, strokes: [...style.strokes], shadows: [...style.shadows] } };
    }),
  };
}

/** A box in stage px. */
export interface MaskBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** The characters XML would read as markup. */
const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/**
 * The SVG that masks a layer: white where the words are, black where they are not.
 *
 * The words are drawn as they are set — the same family, the same size, the same weight — so the mask follows the
 * shape of the text. The SVG is a document of its own, and the house escaping (`effects/color-filter.ts`'s `svgData`)
 * is used, so the data URL carries no parenthesis for a filter list to mistake for a CSS call.
 */
export function textMaskSvg(text: TextProps, box: MaskBox): string {
  const size = text.fontSize ?? 16;
  const family = text.fontFamily ?? 'sans-serif';
  const weight = text.fontWeight != null ? ` font-weight='${fmt(text.fontWeight)}'` : '';
  const anchor = text.align === 'center' ? " text-anchor='middle'" : text.align === 'right' ? " text-anchor='end'" : '';
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${fmt(box.w)} ${fmt(box.h)}' preserveAspectRatio='none'>`
    + `<defs><mask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='${fmt(box.w)}' height='${fmt(box.h)}'>`
    + `<text x='${fmt(box.x)}' y='${fmt(box.y)}' fill='#ffffff' font-family='${xmlText(family)}' font-size='${fmt(size)}'${weight}${anchor}>${xmlText(text.content)}</text>`
    + `</mask></defs>`
    + `<rect x='0' y='0' width='${fmt(box.w)}' height='${fmt(box.h)}' fill='#ffffff' mask='url(#m)'/>`
    + `</svg>`;
}

/** The CSS that masks a layer with a text layer's shape. */
export function textMaskCss(text: TextProps, box: MaskBox): { prop: string; value: string }[] {
  const url = `url("data:image/svg+xml,${svgData(textMaskSvg(text, box))}")`;
  return [
    { prop: 'maskImage', value: url },
    { prop: 'maskSize', value: '100% 100%' },
    { prop: 'maskRepeat', value: 'no-repeat' },
  ];
}

/**
 * The layers a text mask covers: the layers drawn under it.
 *
 * The scene's order is the order things are drawn in (the page's own order), so the layers under the mask are the
 * ones before it.
 */
export function maskedLayers(scene: GraphicScene, maskId: string): GraphicLayer[] {
  const at = scene.layers.findIndex((layer) => layer.id === maskId);
  if (at < 0) return [];
  return scene.layers.slice(0, at);
}

/**
 * The CSS the layers under a text mask are given.
 *
 * The mask layer's own box is needed: the mask is drawn in the same place as the words. A mask layer with no words
 * masks nothing.
 */
export function maskCssFor(
  scene: GraphicScene,
  maskId: string,
  box: MaskBox,
): Record<string, { prop: string; value: string }[]> {
  const mask = scene.layers.find((layer) => layer.id === maskId);
  if (!mask?.text?.content) return {};
  const css = textMaskCss(mask.text, box);
  const out: Record<string, { prop: string; value: string }[]> = {};
  for (const layer of maskedLayers(scene, maskId)) out[layer.id] = css;
  return out;
}
