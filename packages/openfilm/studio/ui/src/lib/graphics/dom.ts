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
 * Pure: no DOM, no React.
 */
import { appearanceCss, type AppearanceKind } from './appearance.ts';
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
}

/** The kind of element a layer is, as the CSS that draws it needs it. */
const kindOf = (layer: GraphicLayer): AppearanceKind => (layer.type === 'text' ? 'text' : 'shape');

/** The CSS a layer is given: its look, and the words' own properties. */
export function layerStyle(layer: GraphicLayer): Record<string, string | number> {
  const out: Record<string, string | number> = {};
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
 */
export function layerInstruction(layer: GraphicLayer): DomInstruction | null {
  const at = layer.target?.at ?? layer.id;
  if (!at) return null;
  const { transform } = layer;
  const style = layerStyle(layer);
  const instruction: DomInstruction = { at, ...(layer.target?.n != null ? { n: layer.target.n } : {}) };
  if (transform.x !== 0 || transform.y !== 0) instruction.t = [transform.x, transform.y];
  if (transform.scaleX !== 1 || transform.scaleY !== 1) {
    instruction.s = transform.uniformScale ? transform.scaleX : [transform.scaleX, transform.scaleY];
  }
  if (transform.rotation !== 0) instruction.r = transform.rotation;
  if (Object.keys(style).length) instruction.style = style;
  if (layer.text && layer.text.content) instruction.text = layer.text.content;
  if (layer.resource) instruction.src = layer.resource;
  return instruction;
}

/**
 * A scene, as the runtime is told to paint it: one instruction per layer, in the scene's own order.
 *
 * A layer with no address of its own (a layer that is not of a page) is left out: there is no element to paint.
 */
export function domInstructions(scene: GraphicScene): DomInstruction[] {
  const out: DomInstruction[] = [];
  for (const layer of scene.layers) {
    const instruction = layerInstruction(layer);
    if (instruction) out.push(instruction);
  }
  return out;
}
