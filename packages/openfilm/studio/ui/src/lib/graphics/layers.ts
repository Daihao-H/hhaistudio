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
 * **Two rules the mask has to keep**: the SVG is drawn in **the masked layer's own box** (the words are placed
 * relative to it — mixing the stage's coordinates into that box would put the glyphs outside the SVG and cut
 * everything away), and the mask's value has to fit into the document (a style's value may be at most 2000
 * characters there, so words that are too long make a mask that cannot be written down — such a mask is not
 * applied, and `maskNotes` says why).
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
 * The document gate's own limits for one entry of a page clip's `overrides` (`src/film-doc.mjs`): the longest an
 * attribute's value may be (`OVERRIDE_ATTR_MAX`), the longest a **style value** may be, the most properties a
 * `style` may hold, the longest a `text` may be and the longest an address (`at`, `src`) may be.
 *
 * The write-back path writes only what these limits take: a value that would be refused would make the whole
 * `film.html` unreadable, which is worse than a picture that lost one property.
 */
export const ATTR_VALUE_MAX = 4096;
export const STYLE_VALUE_MAX = 2000;
export const STYLE_PROP_MAX = 24;
export const TEXT_VALUE_MAX = 2000;
export const ADDRESS_MAX = 512;

/**
 * The most attributes one override may hold (`src/film-doc.mjs`).
 *
 * The attributes an element carries are the editable ones (`data-*`, `aria-*`, `class`, `alt`, `title`, `role`), and
 * the document takes at most this many of them.
 */
export const ATTR_COUNT_MAX = 32;

/**
 * The most entries a page clip's `overrides` may hold (`src/film-doc.mjs`).
 *
 * This one is a limit on the **list**, not on one entry: the write-back writes one entry per layer, so a scene with
 * more layers than this cannot be written whole. The layers that are written are the first ones — the order the
 * scene is drawn in — and the rest are not written at all, because a film that cannot be read is worse than a scene
 * that lost some of its layers.
 */
export const OVERRIDES_MAX = 200;

/** A style key the gate takes: a CSS property in camelCase, or a custom property as CSS writes it (`--accent`). */
export const STYLE_KEY = /^(?:[a-zA-Z]{1,40}|--[A-Za-z0-9_-]{1,60})$/;

/**
 * An attribute's value the way the document gate takes it, or null when there is nothing that may be written.
 *
 * The gate takes an attribute's value only when it is text with no leading or trailing whitespace, no control
 * characters, at most `ATTR_VALUE_MAX` characters, and no `javascript:` / `data:` protocol (a name is only a name, but
 * the value is written into a page). A value that would still be refused is not written at all.
 */
export function attrValueOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!clean || clean.length > ATTR_VALUE_MAX) return null;
  if (/^(?:javascript|data):/i.test(clean)) return null;
  return clean;
}

/**
 * The patch that writes a layer's own name onto its element.
 *
 * The name is an attribute of the element (`data-layer-name`), not a property of the clip: the page's own element
 * keeps it, so it is there for the preview, for the export and for the next time the project is opened.
 *
 * **The name is cleaned before it is written** (`attrValueOf`): a name that would be refused is trimmed and stripped;
 * a name that would still be refused (empty, too long, a protocol) writes nothing at all.
 */
export function renamePatch(name: string): OverrideGeometry {
  const clean = attrValueOf(name);
  return clean ? { attrs: { [NAME_ATTR]: clean } } : {};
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
 *
 * **The name is cleaned before it is written, exactly as a layer's own name is** (`attrValueOf`): a name that would
 * be refused by the document gate is trimmed and stripped; a name that would still be refused (empty, too long, a
 * protocol) writes nothing at all — a film that cannot be read is worse than a layer that wears no named look.
 */
export function stylePatch(ref: string): OverrideGeometry {
  const clean = attrValueOf(ref);
  return clean ? { attrs: { [STYLE_ATTR]: clean } } : {};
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
 *
 * **A style is a look, not a flag**: the layer's own `fill` and `background` are kept where the style says nothing
 * about them, and the layer's **functional** marks (the one that says it is a text mask) are never replaced by a
 * style — a style that lost the mask mark would make the mask disappear from the preview and the export.
 */
export function resolveStyles(scene: GraphicScene, styles: GraphicStyles): GraphicScene {
  return {
    ...scene,
    layers: scene.layers.map((layer) => {
      const ref = layer.styleRef;
      if (!ref) return layer;
      const style = styles[ref];
      if (!style) return layer;
      return {
        ...layer,
        appearance: {
          ...layer.appearance,
          ...style,
          strokes: style.strokes.length ? [...style.strokes] : [...layer.appearance.strokes],
          shadows: style.shadows.length ? [...style.shadows] : [...layer.appearance.shadows],
        },
      };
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
 * **One SVG per masked layer, drawn in that layer's own box.** The mask is painted onto the layer under the words
 * (`mask-image`, scaled to the layer's own box), so the SVG's viewBox is **that** layer's box and the words are
 * placed where they are **relative to it** — the words sit on the bottom of their own box, which is where their
 * baseline is. Mixing the stage's coordinates into the box's own viewBox would put the glyphs outside the SVG's
 * viewport, and the mask would cut everything away.
 *
 * The words are drawn as they are set — the same family, the same size, the same weight — so the mask follows the
 * shape of the text. The SVG is a document of its own, and the house escaping (`effects/color-filter.ts`'s `svgData`)
 * is used, so the data URL carries no parenthesis for a filter list to mistake for a CSS call.
 */
export function textMaskSvg(text: TextProps, layer: MaskBox, words: MaskBox): string {
  const size = text.fontSize ?? 16;
  const family = text.fontFamily ?? 'sans-serif';
  const weight = text.fontWeight != null ? ` font-weight='${fmt(text.fontWeight)}'` : '';
  const anchor = text.align === 'center' ? 'middle' : text.align === 'right' ? 'end' : 'start';
  /* where the words sit, relative to the layer they are cut into — the anchor says which edge of their own box the
     words hang from, so the words are placed by that edge and not by their left one */
  const x = text.align === 'center' ? words.x + words.w / 2 - layer.x
    : text.align === 'right' ? words.x + words.w - layer.x
    : words.x - layer.x;
  const y = words.y + words.h - layer.y;
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${fmt(layer.w)} ${fmt(layer.h)}' preserveAspectRatio='none'>`
    + `<defs><mask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='${fmt(layer.w)}' height='${fmt(layer.h)}'>`
    + `<text x='${fmt(x)}' y='${fmt(y)}' fill='#ffffff' font-family='${xmlText(family)}' font-size='${fmt(size)}'${weight} text-anchor='${anchor}'>${xmlText(text.content)}</text>`
    + `</mask></defs>`
    + `<rect x='0' y='0' width='${fmt(layer.w)}' height='${fmt(layer.h)}' fill='#ffffff' mask='url(#m)'/>`
    + `</svg>`;
}

/** The CSS that masks a layer with a text layer's shape. */
export function textMaskCss(text: TextProps, layer: MaskBox, words: MaskBox): { prop: string; value: string }[] {
  const url = `url("data:image/svg+xml,${svgData(textMaskSvg(text, layer, words))}")`;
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
 * The boxes are needed on both sides: the **words'** box (where the text sits on the stage) and the **masked
 * layer's** box (the shape the mask is cut to). A layer whose box is not known is not cut — there is no shape to
 * cut it with.
 *
 * `valueMax` is how long a style value may be in the channel the mask is written into: the old channel's 2000
 * characters, or the scene channel's 16384 (M5) — a mask that does not fit is not applied, and `maskNotes` says so.
 */
export function maskCssFor(
  scene: GraphicScene,
  maskId: string,
  boxes: Readonly<Record<string, MaskBox>>,
  valueMax: number = STYLE_VALUE_MAX,
): Record<string, { prop: string; value: string }[]> {
  const mask = scene.layers.find((layer) => layer.id === maskId);
  if (!mask?.text?.content) return {};
  const words = boxes[maskId];
  if (!words) return {};
  const out: Record<string, { prop: string; value: string }[]> = {};
  for (const layer of maskedLayers(scene, maskId)) {
    const box = boxes[layer.id];
    if (!box) continue;
    /* a layer that carries a mask of its own keeps it: the text mask does not take it away */
    if (layer.extra?.maskImage) continue;
    const css = textMaskCss(mask.text, box, words);
    if (!maskFits(css, valueMax)) continue;
    out[layer.id] = css;
  }
  return out;
}

/**
 * Whether a mask fits into the channel it is written into: a style's value may be at most `valueMax` characters
 * (the old channel's `STYLE_VALUE_MAX`, or the scene channel's own limit), and the mask's value is the whole SVG as a
 * data URL — so words that are too long make a mask that **cannot be written down** in that channel.
 */
export function maskFits(css: readonly { prop: string; value: string }[], valueMax: number = STYLE_VALUE_MAX): boolean {
  return css.every((one) => one.value.length <= valueMax);
}

/**
 * Why a mask was not applied — the reasons a panel can show.
 *
 * A mask is not applied when the words have no box (there is no place to draw them), when the layer under them has
 * no box (there is no shape to cut), when the mask is too long to be written into the document, when the layer under
 * them carries a mask of its own (that one is kept — the text mask does not take it away), or when an upper mask
 * already cuts that layer (a layer under two masks is cut by the one drawn on top of it).
 */
export function maskNotes(scene: GraphicScene, boxes: Readonly<Record<string, MaskBox>>, valueMax: number = STYLE_VALUE_MAX): string[] {
  const notes: string[] = [];
  /* the text masks, in the order they are drawn (the upper one is the one drawn on top) */
  const masks = scene.layers.filter((layer) => layer.appearance?.textMask && layer.text?.content);
  /* for each layer, the masks that cut it — the last one is the upper one, and the upper one is the one that cuts */
  const cutters = new Map<string, string[]>();
  for (const mask of masks) {
    const words = boxes[mask.id];
    const text = mask.text;
    if (!text) continue;
    if (!words) {
      notes.push(`“${mask.name}” is a text mask, but its place on the stage is not known: nothing is cut by it.`);
      continue;
    }
    for (const under of maskedLayers(scene, mask.id)) {
      const box = boxes[under.id];
      if (!box) {
        notes.push(`“${under.name}” is cut by the text mask “${mask.name}”, but its place on the stage is not known: it is not cut.`);
        continue;
      }
      if (under.extra?.maskImage) {
        notes.push(`“${under.name}” carries a mask of its own, so the text mask “${mask.name}” does not cut it.`);
        continue;
      }
      const css = textMaskCss(text, box, words);
      const long = css.find((one) => one.value.length > valueMax);
      if (long) {
        notes.push(`The text mask “${mask.name}” is too long to be written into the document (${long.value.length} characters, the document takes ${valueMax}): “${under.name}” is not cut.`);
        continue;
      }
      const list = cutters.get(under.id) ?? [];
      list.push(mask.id);
      cutters.set(under.id, list);
    }
  }
  /* where two masks cut the same layer, the upper one is the one that cuts it */
  const nameOfMask = (id: string) => masks.find((m) => m.id === id)?.name ?? id;
  for (const [underId, ids] of cutters) {
    if (ids.length < 2) continue;
    const under = scene.layers.find((layer) => layer.id === underId);
    const upper = nameOfMask(ids[ids.length - 1]!);
    for (const id of ids.slice(0, -1)) {
      notes.push(`“${under?.name ?? underId}” is cut by the upper text mask “${upper}”, so the text mask “${nameOfMask(id)}” does not cut it.`);
    }
  }
  return notes;
}
