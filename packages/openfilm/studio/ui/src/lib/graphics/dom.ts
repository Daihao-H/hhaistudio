/**
 * M4-1: a scene written back as the DOM and CSS the runtime already honours.
 *
 * The runtime paints a page clip's layers from the clip's `overrides`: a flat list of selector-addressed patches,
 * each with an offset (`t`), a scale (`s`), a turn (`r`), a bag of CSS (`style`), the words (`text`) and the picture
 * (`src`). That is the only channel a page layer's look travels through — at playback, in the preview, and in the
 * export (the export of a page clip is the page rendered by a browser, so what is written here is what is drawn).
 *
 * So the scene's **DOM adaptation** is: one instruction per layer, in the shape the runtime reads. Nothing new is
 * invented for the browser, and the old structure stays what it is on disk.
 *
 * **The instruction is the old structure.** The shape below is the shape of one entry of a page clip's `overrides`
 * (`film-doc.mjs`'s `OVERRIDE_FIELDS`), so what the scene is written back as can go straight into a `film.html` —
 * which is why every property in it is spelled the way the document gate accepts (camelCase, `--custom`, `lock`,
 * `attrs`).
 *
 * Pure: no DOM, no React.
 */
import { appearanceCss, type AppearanceKind } from './appearance.ts';
import { maskCssFor, NAME_ATTR, STYLE_ATTR, type MaskBox } from './layers.ts';
import type { GraphicLayer, GraphicScene } from './scene.ts';
import { textCss } from './typography.ts';

/** One layer, as the runtime is told to paint it. */
export interface DomInstruction {
  /** The CSS selector of the element in the page. */
  at: string;
  /** Which match of the selector, from 1. */
  n?: number;
  /** The element's offset in px. */
  t?: [number, number];
  /** The element's scale: one factor, or one per axis. */
  s?: number | [number, number];
  /** The element's turn in degrees. */
  r?: number;
  /** The CSS the element is given, as the overrides write it (camelCase keys). */
  style?: Record<string, string | number>;
  /** The words written into the element. */
  text?: string;
  /** The picture drawn in the element's place. */
  src?: string;
  /** The editor's lock on the layer (`lock: true`; the film itself ignores it). */
  lock?: boolean;
  /** The attributes written onto the element (a name, the look it wears). */
  attrs?: Record<string, string | null>;
}

/** The kind of element a layer is, as the CSS that draws it needs it. */
const kindOf = (layer: GraphicLayer): AppearanceKind => (layer.type === 'text' ? 'text' : 'shape');

/**
 * The CSS a layer is given: its look, and the words' own properties.
 *
 * The properties the model does not own (the layer's `extra`) are written first, so the model's own properties are
 * written over them — a layer that is read and written back keeps the CSS it had.
 */
export function layerStyle(layer: GraphicLayer): Record<string, string | number> {
  const out: Record<string, string | number> = { ...(layer.extra ?? {}) };
  for (const d of appearanceCss(layer.appearance, kindOf(layer))) out[d.prop] = d.value;
  if (layer.text) for (const d of textCss(layer.text)) out[d.prop] = d.value;
  if (layer.appearance.fill?.color && layer.type === 'text') out.color = layer.appearance.fill.color;
  if (layer.appearance.background?.color && layer.type !== 'text') out.backgroundColor = layer.appearance.background.color;
  if (layer.transform.opacity !== 1) out.opacity = layer.transform.opacity;
  if (!layer.visible) out.visibility = 'hidden';
  return out;
}

/**
 * One layer, as the runtime is told to paint it.
 *
 * A layer the person has hidden is painted with `visibility: hidden` — the old structure's own way of hiding a layer
 * (an override's visibility), so the page still draws it, and it is still there when it is shown again.
 *
 * The layer's own **name** and the **look it wears** are written as attributes on the element (`data-layer-name`,
 * `data-layer-style`), which is where the page keeps them: they survive a reload, a save and an export.
 */
export function layerInstruction(layer: GraphicLayer): DomInstruction | null {
  const at = layer.target?.at ?? layer.id;
  if (!at) return null;
  const { transform } = layer;
  const style = layerStyle(layer);
  const attrs: Record<string, string | null> = {};
  if (layer.name && layer.name !== layer.id) attrs[NAME_ATTR] = layer.name;
  if (layer.styleRef) attrs[STYLE_ATTR] = layer.styleRef;
  const instruction: DomInstruction = { at, ...(layer.target?.n != null ? { n: layer.target.n } : {}) };
  if (transform.x !== 0 || transform.y !== 0) instruction.t = [transform.x, transform.y];
  if (transform.scaleX !== 1 || transform.scaleY !== 1) {
    instruction.s = transform.uniformScale ? transform.scaleX : [transform.scaleX, transform.scaleY];
  }
  if (transform.rotation !== 0) instruction.r = transform.rotation;
  if (Object.keys(style).length) instruction.style = style;
  if (layer.text && layer.text.content) instruction.text = layer.text.content;
  if (layer.resource) instruction.src = layer.resource;
  if (layer.locked) instruction.lock = true;
  if (Object.keys(attrs).length) instruction.attrs = attrs;
  return instruction;
}

/**
 * A scene, as the runtime is told to paint it: one instruction per layer, in the scene's own order.
 *
 * A layer with no address of its own (a layer that is not of a page) is left out: there is no element to paint.
 *
 * **The text mask** (M4-7): a text layer marked as a mask shows the layers under it only inside the shape of the
 * words. Those layers are given the mask as `mask-image` (the SVG the words draw), so the mask is in the preview and
 * in the export at once — the export of a page clip is the page rendered by a browser.
 *
 * The mask is drawn where the words are, so it needs the mask layer's **box** on the stage: the boxes are given by
 * the caller (the stage knows where it measured the elements). A mask layer whose box is not known masks nothing —
 * there is no shape to cut with.
 */
export function domInstructions(
  scene: GraphicScene,
  boxes?: Readonly<Record<string, MaskBox>>,
): DomInstruction[] {
  const maskCss = maskCssByLayer(scene, boxes);
  const out: DomInstruction[] = [];
  for (const layer of scene.layers) {
    const instruction = layerInstruction(layer);
    if (!instruction) continue;
    const css = maskCss.get(layer.id);
    if (css?.length) {
      instruction.style = { ...(instruction.style ?? {}) };
      for (const d of css) instruction.style[d.prop] = d.value;
    }
    out.push(instruction);
  }
  return out;
}

/** The mask CSS each layer is given: the layers under a text mask are cut by the words. */
function maskCssByLayer(
  scene: GraphicScene,
  boxes?: Readonly<Record<string, MaskBox>>,
): Map<string, { prop: string; value: string }[]> {
  const out = new Map<string, { prop: string; value: string }[]>();
  if (!boxes) return out;
  for (const layer of scene.layers) {
    if (!layer.appearance?.textMask) continue;
    if (!boxes[layer.id]) continue;
    for (const [id, css] of Object.entries(maskCssFor(scene, layer.id, boxes))) {
      /* the upper mask wins: a layer under two masks is cut by the one drawn on top of it (an element carries one
         mask, and the mask that is in front is the one whose shape is seen through it) */
      out.set(id, css);
    }
  }
  return out;
}
