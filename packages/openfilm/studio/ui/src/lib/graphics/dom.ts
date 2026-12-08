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
import { GRAPHIC_SCENE_LIMITS } from '../../../../../src/graphic-scene.mjs';
import { appearanceCss, type AppearanceKind } from './appearance.ts';
import type { OverrideAnim } from '../film-overrides.ts';
import {
  ADDRESS_MAX, NAME_ATTR, OVERRIDES_MAX, STYLE_ATTR, STYLE_KEY, STYLE_PROP_MAX, STYLE_VALUE_MAX, TEXT_VALUE_MAX, attrValueOf,
  maskCssFor, maskNotes, type MaskBox,
} from './layers.ts';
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
  /**
   * The animation channels of the entry.
   *
   * **The model does not hold them** — a layer's look is its strokes and its shadows, not the page's motion — so a
   * scene never writes them. The field is here because the entry the clip holds for the layer may carry them, and the
   * write-back keeps them.
   */
  anim?: OverrideAnim;
}

/** The kind of element a layer is, as the CSS that draws it needs it. */
export const kindOf = (layer: GraphicLayer): AppearanceKind => (layer.type === 'text' ? 'text' : 'shape');

/** A style entry the document gate takes: the key camelCase or a custom property, the value text within the limit or a finite number. */
function usableStyleEntry(key: string, value: string | number): boolean {
  if (!STYLE_KEY.test(key)) return false;
  if (typeof value === 'string') return value.length <= STYLE_VALUE_MAX;
  return typeof value === 'number' && Number.isFinite(value);
}

/** An override's `src` the document gate takes: a path inside the project, or an https address. */
function usableSrc(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value !== value.trim() || /[\u0000-\u001F\u007F]/.test(value)) return false;
  if (!(value.length > 0 && value.length <= ADDRESS_MAX)) return false;
  return /^https:\/\//i.test(value) || (!/^[a-z][a-z0-9+.-]*:/i.test(value) && !value.startsWith('/'));
}

/**
 * The CSS a layer is given: its look, and the words' own properties — **only what the document gate takes**.
 *
 * The model's own declarations come first and are the ones that stay; the CSS the model does not own (the layer's
 * `extra`) is written after them, as far as the document's own limit leaves room for it (`film-doc.mjs` takes at most
 * `STYLE_PROP_MAX` properties in an override's `style`). A property the gate would refuse is not written at all — a
 * film that cannot be read is worse than a layer that lost one property of its own CSS.
 *
 * The gate's rules are mirrored here; `dom.test.ts` feeds what is written to the gate itself, so the two cannot drift.
 */
export function layerStyle(layer: GraphicLayer): Record<string, string | number> {
  return styleOf(layer).style;
}

/**
 * How many of the layer's own CSS properties did not fit into the style the document takes for it.
 *
 * The document takes at most `STYLE_PROP_MAX` properties in an override's `style`, and the model's own declarations
 * come first — so the layer's own CSS is written as far as the room allows, and what does not fit is not written.
 */
export function styleLeftOut(layer: GraphicLayer): number {
  return styleOf(layer).left;
}

/**
 * What the model says a layer is drawn as: its own declarations, in the order the model writes them.
 *
 * `valueMax` is how long a style value may be in the channel this is compiled for: the old channel's 2000 characters,
 * or nothing at all for the picture (the scene channel's own check refuses what does not fit, and a picture trimmed in
 * silence is exactly what M5 is here to stop).
 */
function ownDeclarations(layer: GraphicLayer, valueMax: number): Record<string, string | number> {
  const own: Record<string, string | number> = {};
  for (const d of appearanceCss(layer.appearance, kindOf(layer), { value: valueMax })) own[d.prop] = d.value;
  if (layer.text) for (const d of textCss(layer.text)) own[d.prop] = d.value;
  if (layer.appearance.fill?.color && layer.type === 'text') own.color = layer.appearance.fill.color;
  if (layer.appearance.background?.color && layer.type !== 'text') own.backgroundColor = layer.appearance.background.color;
  if (layer.transform.opacity !== 1) own.opacity = layer.transform.opacity;
  if (!layer.visible) own.visibility = 'hidden';
  return own;
}

/** The style a layer is given, and how much of its own CSS did not fit into it. */
function styleOf(layer: GraphicLayer): { style: Record<string, string | number>; left: number } {
  const own = ownDeclarations(layer, STYLE_VALUE_MAX);
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(own)) if (usableStyleEntry(key, value)) out[key] = value;
  let room = STYLE_PROP_MAX - Object.keys(out).length;
  let left = 0;
  for (const [key, value] of Object.entries(layer.extra ?? {})) {
    /* a property the model writes itself is written by the model; the layer's own copy of it adds nothing (an own
       property, not one inherited from the prototype: a layer's own CSS may be called `toString`) */
    if (Object.hasOwn(out, key)) continue;
    if (!usableStyleEntry(key, value)) continue;
    if (room <= 0) { left += 1; continue; }
    room -= 1;
    out[key] = value;
  }
  return { style: out, left };
}

/**
 * One layer, as the runtime is told to paint it.
 *
 * A layer the person has hidden is painted with `visibility: hidden` — the old structure's own way of hiding a layer
 * (an override's visibility), so the page still draws it, and it is still there when it is shown again.
 *
 * The layer's own **name** and the **look it wears** are written as attributes on the element (`data-layer-name`,
 * `data-layer-style`), which is where the page keeps them: they survive a reload, a save and an export.
 *
 * **Only what the document gate takes is written.** A name with an edge space or a control character is cleaned
 * (`attrValueOf`); a name or a style reference that would still be refused, a text longer than the gate's limit, an
 * offset that is not a pair of numbers, a scale that is not above zero, a picture that is not a path inside the
 * project — none of those is written. A layer whose address the gate would refuse is not painted at all.
 */
export function layerInstruction(layer: GraphicLayer): DomInstruction | null {
  const at = layer.target?.at ?? layer.id;
  if (typeof at !== 'string' || !at || at.length > ADDRESS_MAX) return null;
  const { transform } = layer;
  const style = layerStyle(layer);
  const attrs: Record<string, string | null> = {};
  const name = layer.name && layer.name !== layer.id ? attrValueOf(layer.name) : null;
  if (name) attrs[NAME_ATTR] = name;
  const ref = attrValueOf(layer.styleRef);
  if (ref) attrs[STYLE_ATTR] = ref;
  const instruction: DomInstruction = { at };
  const n = layer.target?.n;
  if (n != null && Number.isInteger(n) && n > 0) instruction.n = n;
  if ((transform.x !== 0 || transform.y !== 0) && Number.isFinite(transform.x) && Number.isFinite(transform.y)) {
    instruction.t = [transform.x, transform.y];
  }
  const scales = [transform.scaleX, transform.scaleY];
  if ((transform.scaleX !== 1 || transform.scaleY !== 1) && scales.every((one) => Number.isFinite(one) && one > 0)) {
    /* one factor only when the two axes are the same: a scene that says otherwise (a scene file is not checked) would
       lose the other axis */
    instruction.s = transform.scaleX === transform.scaleY ? transform.scaleX : [transform.scaleX, transform.scaleY];
  }
  if (transform.rotation !== 0 && Number.isFinite(transform.rotation)) instruction.r = transform.rotation;
  if (Object.keys(style).length) instruction.style = style;
  /* the gate takes words only as text: a length alone is not enough (an array and a String object have a length too) */
  const words = layer.text?.content;
  if (typeof words === 'string' && words && words.length <= TEXT_VALUE_MAX) instruction.text = words;
  if (usableSrc(layer.resource)) instruction.src = layer.resource;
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
 *
 * **A mask whose properties would not fit into the layer's style is not applied either**: the document takes at most
 * `STYLE_PROP_MAX` properties in an override's `style`, and the mask adds up to three of its own (`maskNotesOf` says
 * when that is what stopped it).
 *
 * **Only as many layers as the room allows are written**: a page clip holds at most `OVERRIDES_MAX` overrides and one
 * layer is one override, so the caller says how much room is left in the clip's list (`room`) — the list may hold
 * other entries too (the clip's own entry, the ones the scene does not model). The layers that do not fit are the last
 * ones, the order the scene is drawn in.
 */
export function domInstructions(
  scene: GraphicScene,
  boxes?: Readonly<Record<string, MaskBox>>,
  room: number = OVERRIDES_MAX,
): DomInstruction[] {
  const maskCss = maskCssByLayer(scene, boxes);
  const out: DomInstruction[] = [];
  for (const layer of scene.layers) {
    if (out.length >= room) break;
    const instruction = layerInstruction(layer);
    if (!instruction) continue;
    const css = maskCss.get(layer.id);
    if (css?.length) {
      const style = { ...(instruction.style ?? {}) };
      const added = css.filter((d) => !(d.prop in style)).length;
      if (Object.keys(style).length + added <= STYLE_PROP_MAX) {
        for (const d of css) style[d.prop] = d.value;
        instruction.style = style;
      }
    }
    out.push(instruction);
  }
  return out;
}

/**
 * Why a text mask was not applied — the reasons `maskNotes` gives, and the one only the instructions know: a mask
 * whose own properties would not fit into the style the document takes for the layer it cuts.
 */
export function maskNotesOf(scene: GraphicScene, boxes?: Readonly<Record<string, MaskBox>>): string[] {
  const notes = maskNotes(scene, boxes ?? {});
  if (!boxes) return notes;
  const masks = maskCssByLayer(scene, boxes);
  for (const layer of scene.layers) {
    const css = masks.get(layer.id);
    const instruction = layerInstruction(layer);
    if (!css?.length || !instruction) continue;
    const style = instruction.style ?? {};
    const added = css.filter((d) => !(d.prop in style)).length;
    if (Object.keys(style).length + added > STYLE_PROP_MAX) {
      notes.push(`“${layer.name}” is cut by a text mask, but the mask's own properties would not fit into the style the document takes for it (${Object.keys(style).length} properties, the document takes ${STYLE_PROP_MAX}): it is not cut.`);
    }
  }
  return notes;
}

/** The mask CSS each layer is given: the layers under a text mask are cut by the words. */
function maskCssByLayer(
  scene: GraphicScene,
  boxes?: Readonly<Record<string, MaskBox>>,
  valueMax: number = STYLE_VALUE_MAX,
): Map<string, { prop: string; value: string }[]> {
  const out = new Map<string, { prop: string; value: string }[]>();
  if (!boxes) return out;
  for (const layer of scene.layers) {
    if (!layer.appearance?.textMask) continue;
    if (!boxes[layer.id]) continue;
    for (const [id, css] of Object.entries(maskCssFor(scene, layer.id, boxes, valueMax))) {
      /* the upper mask wins: a layer under two masks is cut by the one drawn on top of it (an element carries one
         mask, and the mask that is in front is the one whose shape is seen through it) */
      out.set(id, css);
    }
  }
  return out;
}

/* ── M5: the picture of a layer, for the scene channel ─────────────────────────── */

/**
 * The capacity of the scene channel: what one layer's picture may hold (`src/graphic-scene.mjs`).
 *
 * The picture is written **whole** — every declaration the model makes, every property the layer carried — and what
 * does not fit is refused by the channel (`sceneRefusals`), not trimmed here. A picture trimmed in the silence is
 * exactly what M5 is here to stop.
 */
export const PICTURE_LIMITS = Object.freeze({
  value: GRAPHIC_SCENE_LIMITS.styleValue,
  props: GRAPHIC_SCENE_LIMITS.styleProps,
  text: GRAPHIC_SCENE_LIMITS.text,
  attrs: GRAPHIC_SCENE_LIMITS.attrs,
  attrValue: GRAPHIC_SCENE_LIMITS.attrValue,
});

/**
 * One layer's picture for the scene channel: everything the model says it is drawn as.
 *
 * **Nothing is left out to fit a limit** — not a property of the layer's own CSS, not a word, not an attribute, not
 * the animation. What the channel cannot hold is refused when the scene is written (`writeScene`), and said by name.
 *
 * What is left out is what the runtime would paint anyway: an offset of 0, a scale of 1, a turn of 0 (writing them
 * would change the picture — the page's own transform would be overridden by a no-op) and a layer that is not locked.
 * The layer's own name and the name of the look it wears are written on the element, cleaned the way the document
 * takes them (`attrValueOf`); a name that cannot be written at all is left out — the model keeps it either way.
 *
 * Null when the layer has no address: there is no element to paint, so the layer cannot be written.
 */
export function pictureEntry(layer: GraphicLayer, maskCss: readonly { prop: string; value: string }[] = []): DomInstruction | null {
  const at = layer.target?.at ?? layer.id;
  if (typeof at !== 'string' || !at) return null;
  const { transform } = layer;
  /* the layer's own CSS first, then the model's own declarations over it, then the mask: the model's own property
     wins over the layer's copy of it, as it does in the old channel */
  const style: Record<string, string | number> = { ...(layer.extra ?? {}) };
  Object.assign(style, ownDeclarations(layer, Number.POSITIVE_INFINITY));
  for (const d of maskCss) style[d.prop] = d.value;
  const entry: DomInstruction = { at };
  const n = layer.target?.n;
  if (n != null && Number.isInteger(n) && n > 0) entry.n = n;
  if (transform.x !== 0 || transform.y !== 0) entry.t = [transform.x, transform.y];
  if (transform.scaleX !== 1 || transform.scaleY !== 1) {
    entry.s = transform.scaleX === transform.scaleY ? transform.scaleX : [transform.scaleX, transform.scaleY];
  }
  if (transform.rotation !== 0) entry.r = transform.rotation;
  if (Object.keys(style).length) entry.style = style;
  /* the words as the model holds them, an empty text included: a layer whose words were cleared stays cleared */
  const words = layer.text?.content;
  if (typeof words === 'string') entry.text = words;
  if (typeof layer.resource === 'string' && layer.resource) entry.src = layer.resource;
  if (layer.locked) entry.lock = true;
  const attrs: Record<string, string | null> = {};
  if (layer.name && layer.name !== layer.id) {
    const name = attrValueOf(layer.name);
    if (name) attrs[NAME_ATTR] = name;
  }
  const ref = attrValueOf(layer.styleRef);
  if (ref) attrs[STYLE_ATTR] = ref;
  for (const [key, value] of Object.entries(layer.attrs ?? {})) attrs[key] = value;
  if (Object.keys(attrs).length) entry.attrs = attrs;
  /* the animation is the layer's own now (M5, Q-M4-⑨): it is written as the model holds it, not patched from the
     entry the clip happened to hold */
  if (layer.anim) entry.anim = JSON.parse(JSON.stringify(layer.anim)) as OverrideAnim;
  return entry;
}

/** A scene's pictures: one per layer, in the scene's own order — the order the section's `paint` counts in. */
export interface ScenePictures {
  /** One picture per layer; null where the layer has no address and so cannot be painted. */
  pictures: (DomInstruction | null)[];
  /** The layers that cannot be painted at all, by name: they stop the write rather than being left out of it. */
  missing: string[];
}

/**
 * The pictures of a scene, for the scene channel.
 *
 * **One picture per layer, in the scene's order** — the section's `paint` names layers by their place in it, so the
 * pictures have to come back in that same order. A layer with no address has no picture: it is named in `missing`,
 * and the write is refused rather than quietly dropping the layer.
 *
 * The text masks are compiled for the channel's own capacity (`PICTURE_LIMITS.value`), so a mask that the old channel
 * could not hold is written here.
 */
export function scenePictures(scene: GraphicScene, boxes?: Readonly<Record<string, MaskBox>>): ScenePictures {
  const masks = maskCssByLayer(scene, boxes, PICTURE_LIMITS.value);
  const pictures = scene.layers.map((layer) => pictureEntry(layer, masks.get(layer.id) ?? []));
  const missing = scene.layers.filter((_, index) => pictures[index] == null).map((layer) => layer.name || layer.id);
  return { pictures, missing };
}
