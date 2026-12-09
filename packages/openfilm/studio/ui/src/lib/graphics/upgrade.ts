/**
 * M4-1: the old web layers a page clip holds, read into the graphic scene model — and the scene written back.
 *
 * **What an old web layer is.** A page clip is a web page; its layers are that page's own elements, and what a
 * person changed in them is kept in the clip's `overrides` (`film.html`). There is no layer list on disk: the layers
 * are the page's DOM, and the changes to them are a flat list of selector-addressed patches. This module reads that
 * patch list — one entry per element — into one `GraphicLayer`, and the whole set into a `GraphicScene`.
 *
 * **Nothing is migrated on disk.** The scene is what the layers look like when they are read (a view), so an old
 * project opens exactly as it did, and what an agent writes in the old shape still reads. Writing a scene back gives
 * the old shape again (`sceneToOld`), so the two are one another's inverse for everything the old structure has a
 * place for.
 *
 * Pure: no DOM, no React.
 */
import { defaultTransform } from '../animation/types.ts';
import type { Transform } from '../animation/types.ts';
import type { OverrideAnim } from '../film-overrides.ts';
import {
  GRAPHIC_SCENE_ATTR, GRAPHIC_SCENE_VERSION, refusal, refusalText, sceneRefusals, type SceneRefusal,
} from '../../../../../src/graphic-scene.mjs';
import { appearanceNotes, appearanceOf } from './appearance.ts';
import {
  domInstructions, kindOf, layerInstruction, scenePictures, styleLeftOut, type DomInstruction,
} from './dom.ts';
import {
  nameOf, styleRefOf, attrValueOf, ATTR_COUNT_MAX, NAME_ATTR, OVERRIDES_MAX, STYLE_ATTR, STYLE_PROP_MAX, TEXT_VALUE_MAX, maskNotes, type MaskBox,
} from './layers.ts';
import type { GraphicAppearance, GraphicLayer, GraphicLayerType, GraphicScene, GraphicTarget, PinEdge, TextProps } from './scene.ts';
import { upgradeText } from './typography.ts';

/** The version the scene is written in. */
export const SCENE_VERSION = 1;

/**
 * One old web layer, as a page clip holds it: one entry of the clip's `overrides`.
 *
 * This is the shape the runtime reads (`src/overrides.mjs`) and the shape the document gate checks
 * (`film-doc.mjs`'s `OVERRIDE_FIELDS`): the element's address, the offset, the scale, the turn, a bag of CSS, the
 * words, the picture, the editor's lock and the attributes written on the element.
 */
export type OldWebLayer = DomInstruction;

/**
 * The clip's own entry: the one **without an address**, holding the clip's fades (`[in, out]` in seconds).
 *
 * The document allows exactly one of them in a clip's `overrides` (`film-doc.mjs`), and it is not a layer: it says
 * nothing about an element. It belongs to the clip, so it is **kept** by the write-back rather than modelled by the
 * scene.
 */
export interface OldOwn {
  /** The clip's own entry has no address. */
  at?: undefined;
  /** The clip's fades: the in point and the out point, in seconds, 0 or more. */
  fade?: [number, number];
}

/** One entry of a page clip's `overrides`: an element's entry, or the clip's own entry. */
export type OldOverride = OldWebLayer | OldOwn;

/** Whether an entry is the clip's own (the one without an address). */
const isOwn = (entry: OldOverride): entry is OldOwn => entry.at === undefined;

/** The address of an entry: the selector, with its match number. */
const targetKey = (at: string, n: number | undefined): string => JSON.stringify([at, n ?? null]);

/** The layer's own address in a scene: its selector, with its match number. */
export const layerIdOf = (target: GraphicTarget): string => (target.n != null ? `${target.at}#${target.n}` : target.at);

/**
 * What kind of layer an old layer is.
 *
 * **The old structure does not say**: an override is a patch on an element, and the element's kind is the page's own
 * business. What the patch says is enough to tell the kinds apart: the words it writes make it a text layer, the
 * picture it puts in its place makes it an image, the words' own properties (the size, the family, the spacing) make
 * it a text layer too — anything else is a shape.
 */
const typeOf = (old: OldWebLayer): GraphicLayerType => {
  if (old.text != null) return 'text';
  if (old.src != null) return 'image';
  const style = old.style ?? {};
  const textual = ['fontSize', 'fontFamily', 'fontWeight', 'letterSpacing', 'lineHeight', 'verticalAlign', 'textAlign', 'whiteSpace', 'writingMode'];
  if (textual.some((key) => key in style)) return 'text';
  return 'shape';
};

/** The scale of an old layer, as one factor per axis. */
const scaleOf = (s: OldWebLayer['s']): [number, number] => {
  if (Array.isArray(s)) return [s[0] ?? 1, s[1] ?? 1];
  if (typeof s === 'number' && s > 0) return [s, s];
  return [1, 1];
};

/** A number read from a style record, when it is one. */
const numberOf = (style: Record<string, string | number> | undefined, prop: string): number | undefined => {
  const raw = style?.[prop];
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== 'string') return undefined;
  const m = /^(-?\d+(?:\.\d+)?|-?\.\d+)(px)?$/.exec(raw.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
};

/** The transform of an old layer: its offset, its scale, its turn, and how opaque it is. */
export function transformOf(old: OldWebLayer): Transform {
  const [scaleX, scaleY] = scaleOf(old.s);
  const opacity = numberOf(old.style, 'opacity');
  return defaultTransform({
    x: old.t?.[0] ?? 0,
    y: old.t?.[1] ?? 0,
    scaleX,
    scaleY,
    uniformScale: scaleX === scaleY,
    rotation: old.r ?? 0,
    ...(opacity != null ? { opacity } : {}),
  });
}

/** The look of an old layer: its fill, its strokes and its shadows. */
export function appearanceOfLayer(old: OldWebLayer): GraphicAppearance {
  const { strokes, shadows } = appearanceOf(old.style);
  const color = old.style?.color;
  const background = old.style?.backgroundColor;
  /* the keys stand in the order the scene is written in (`serializeScene`), so a scene that is read back is the scene
     that was written — down to the order of the keys */
  return {
    ...(typeof color === 'string' ? { fill: { color } } : {}),
    strokes,
    shadows,
    ...(typeof background === 'string' ? { background: { color: background } } : {}),
  };
}

/**
 * The style properties the model does **not** own: the layer's own CSS that says nothing the model holds.
 *
 * They are kept as they were, so a layer that is read and written back is the same layer — a rounded corner, a
 * letter spacing the words do not set, a grid the page laid the element out in: none of it is the model's business,
 * and none of it may be lost.
 *
 * **A property the model could not read is kept too**: `opacity: 50%`, `font-size: 2em`, `font-weight: bold` — the
 * model has no way to hold those, so it keeps the value it was given rather than dropping it (which would let the
 * page's own CSS take over and change the picture). Only the properties the model really took something from are
 * written by the model itself.
 */
function extraOf(style: Record<string, string | number> | undefined, taken: Set<string>): Record<string, string | number> | undefined {
  if (!style) return undefined;
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(style)) {
    const camel = camelOf(key);
    if (taken.has(key) || taken.has(camel)) continue;
    out[camel] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The spelling the runtime writes a property in (camelCase; a custom property keeps its own name). */
function camelOf(key: string): string {
  if (key.startsWith('--')) return key;
  return key.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

/**
 * The style properties the model took something from — the ones it writes back itself.
 *
 * A property is taken when the model could read it: the look it read into strokes and shadows, the words' own
 * properties, the layer's opacity, its colour and its background.
 */
function takenKeys(old: OldWebLayer, text: TextProps | undefined, transform: Transform): Set<string> {
  const taken = new Set<string>();
  for (const key of appearanceOf(old.style).took) taken.add(key);
  if (transform.opacity !== 1) taken.add('opacity');
  if (text) {
    if (text.fontFamily != null) taken.add('fontFamily');
    if (text.fontSize != null) taken.add('fontSize');
    if (text.fontWeight != null) taken.add('fontWeight');
    if (text.letterSpacing != null) taken.add('letterSpacing');
    if (text.lineHeight != null) taken.add('lineHeight');
    if (text.baselineShift != null) taken.add('verticalAlign');
    if (text.align != null) taken.add('textAlign');
    if (text.wrap != null) taken.add('whiteSpace');
    if (text.vertical === true) taken.add('writingMode');
    if (text.color != null) taken.add('color');
  }
  if (typeof old.style?.backgroundColor === 'string') taken.add('backgroundColor');
  return taken;
}

/**
 * One old web layer, read into the scene model.
 *
 * **The words, the transform and the picture are not lost**: the words become the layer's text, the offset, the
 * scale and the turn become its transform, and the picture it draws stays its resource. The layer's own **name** and
 * the **look it wears** are read from the attributes on the element (`data-layer-name`, `data-layer-style`), and a
 * layer that is hidden (its visibility) or locked comes back as it is.
 *
 * **The animation and the element's own attributes are not lost either** (M5, Q-M4-⑨): the entry's animation channels
 * become the layer's `anim`, and the attributes that are not the layer's name or the name of its look become the
 * layer's `attrs` — `null` (an attribute taken off) kept as it is. Before, the model held neither, so a layer that was
 * read and written back had to be patched from the entry the clip held; now the model holds them itself.
 */
export function upgradeLayer(old: OldWebLayer): GraphicLayer {
  const target: GraphicTarget = { at: old.at, ...(old.n != null ? { n: old.n } : {}) };
  const id = layerIdOf(target);
  const layer: GraphicLayer = {
    id,
    target,
    type: typeOf(old),
    name: nameOf(old.attrs) ?? id,
    visible: old.style?.visibility !== 'hidden',
    locked: old.lock === true,
    transform: transformOf(old),
    appearance: appearanceOfLayer(old),
  };
  const text = upgradeText({ ...(old.text != null ? { text: old.text } : {}), ...(old.style ? { style: old.style } : {}) });
  if (text) layer.text = text;
  if (old.src) layer.resource = old.src;
  const extra = extraOf(old.style, takenKeys(old, text, layer.transform));
  if (extra) layer.extra = extra;
  const ref = styleRefOf(old.attrs);
  if (ref) layer.styleRef = ref;
  if (old.anim) layer.anim = old.anim;
  const attrs = ownAttrsOf(old.attrs);
  if (attrs) layer.attrs = attrs;
  return layer;
}

/**
 * The attributes of the element that are not the layer's own name or the name of the look it wears.
 *
 * The model owns those two (`name`, `styleRef`): they are written onto the element from the model's fields, so they
 * are not kept twice here. Everything else the entry wrote onto the element is the element's own and belongs to the
 * layer, `null` (taken off) included.
 */
function ownAttrsOf(attrs: Record<string, string | null> | undefined): Record<string, string | null> | undefined {
  if (!attrs) return undefined;
  const out: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (key === NAME_ATTR || key === STYLE_ATTR) continue;
    out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The old web layers of a page clip, read into a scene.
 *
 * **The clip's own entry is not a layer**: it has no address and holds the clip's fades, so it is left out here and
 * **kept by the write-back** (`writeBack`) — it belongs to the clip, not to the graphics of a page.
 */
export function upgradeScene(olds: readonly OldOverride[]): GraphicScene {
  return { version: SCENE_VERSION, layers: olds.filter((old) => !isOwn(old)).map(upgradeLayer) };
}

/**
 * A scene written back into the old structure: the layers as the page clip holds them.
 *
 * **This is the scene's layers, not the clip's whole list**: the clip's own entry (its fades) and the entries the
 * scene does not model are not in it — `writeBack` writes the whole list and keeps them. The layers that do not fit
 * into the room the caller gives are the last ones (the order the scene is drawn in), so the caller has to leave room
 * for the entries the clip already holds — `writeBack` does that for it.
 *
 * **What the old structure has a place for comes back**: the address, the offset, the scale, the turn, the look, the
 * words, the picture, the hiding, the lock, the layer's own name and the look it wears (the last two as attributes on
 * the element), and **the CSS the model could not read** (a rounded corner, `opacity: 50%`, `font-size: 2em` — kept
 * as they were, so the page's own CSS does not take over). What the old structure has **no place for** is left out
 * rather than invented: the responsive rules and the template bindings — those live in the scene's own text
 * (`serializeScene`).
 *
 * **One difference is known and stated**: a shadow read from a `box-shadow` or a `text-shadow` is written back as a
 * `filter` chain, and a stroke read from a `border` is written back as the model's own stroke — an `outline` on a
 * shape, a stroke on the glyph of a text — because those are the channels the model's own shadows and strokes are
 * drawn in (the house does the same: `clip-look.ts`'s `placedStrokeCss` writes a changed border as an outline). The
 * picture of a shadow, and of a border, therefore changes when a scene is written back. Everything else is written back
 * as it was read.
 */
export function sceneToOld(scene: GraphicScene, room: number = OVERRIDES_MAX): OldWebLayer[] {
  return domInstructions(scene, undefined, room);
}

/**
 * The clip's `overrides` after the scene is written back into the list the clip already holds.
 *
 * **The scene's layers are written in the model's order.** The panel's order is the one way a person can say which
 * layer lies on top, and the runtime paints the entries in the order they stand in (the later one wins on an element
 * two of them name, `src/overrides.mjs`) — so the list the scene writes has to be the list the panel shows.
 *
 * **The entry the clip holds for a layer is merged into the model's entry, not replaced by it** — the way the
 * repository writes an edit into a clip (`film-overrides.ts`'s `nextOverrides` merges the patch into the entry that is
 * already there). The fields the model does not write are kept: the animation channels of the entry, the attributes of
 * the element that are not its name or the name of its look, and the words when the model has none (a layer whose words
 * were cleared keeps them cleared).
 *
 * **The entries the scene does not hold are kept**, each in the place it had: the one the clip holds for an element
 * the scene does not model (an override a person made by hand), and the clip's own entry (its fades). They keep their
 * place relative to the scene's layers, so the picture does not change because of them.
 *
 * **The list stays within what the document takes**: a page clip holds at most `OVERRIDES_MAX` overrides
 * (`film-doc.mjs`). `writeNotesOf` says what was left out — and a list that would be refused by the gate would make
 * the whole `film.html` unreadable.
 */
export function writeBack(
  scene: GraphicScene,
  current: readonly OldOverride[] = [],
  boxes?: Readonly<Record<string, MaskBox>>,
): OldOverride[] {
  return writeBackOf(scene, current, boxes).list;
}

/**
 * The write-back: the clip's list, and how much of the scene did not fit into it.
 *
 * The list is rebuilt in the order the clip holds it (see `writeBack`), and the layers the list does not hold yet are
 * appended as long as the document has room for them.
 */
function writeBackOf(
  scene: GraphicScene,
  current: readonly OldOverride[],
  boxes?: Readonly<Record<string, MaskBox>>,
): {
  list: OldOverride[];
  /** the layers that were written */
  written: string[];
  /** the layers that were not written */
  left: string[];
  /** the clip's entries the scene does not hold: they are kept */
  kept: number;
  /** the clip's entries that did not fit into the list */
  dropped: number;
} {
  const instructions = domInstructions(scene, boxes, Number.POSITIVE_INFINITY);
  /* the scene's entry for each layer, in the model's order */
  const model = instructions.map((instruction) => ({
    instruction,
    key: targetKey(instruction.at, instruction.n),
    id: instruction.n != null ? `${instruction.at}#${instruction.n}` : instruction.at,
  }));
  const index = new Map<string, number>();
  model.forEach((one, at) => { if (!index.has(one.key)) index.set(one.key, at); });
  /* the clip's entries: the ones the scene holds are replaced where they are, the others are kept where they were */
  const kept: { entry: OldOverride; anchor: number }[] = [];
  const previous = new Map<number, OldOverride>();
  let anchor = -1;
  for (let at = current.length - 1; at >= 0; at -= 1) {
    const entry = current[at]!;
    const held = isOwn(entry) ? undefined : index.get(targetKey(entry.at, entry.n));
    if (held == null) { kept.push({ entry, anchor }); continue; }
    previous.set(held, entry);
    anchor = held;
  }
  kept.reverse();
  const byAnchor = new Map<number, OldOverride[]>();
  for (const one of kept) {
    const list = byAnchor.get(one.anchor) ?? [];
    list.push(one.entry);
    byAnchor.set(one.anchor, list);
  }

  const out: OldOverride[] = [];
  const written: string[] = [];
  const left: string[] = [];
  let dropped = 0;
  const push = (entry: OldOverride): boolean => {
    if (out.length >= OVERRIDES_MAX) return false;
    out.push(entry);
    return true;
  };
  for (let at = 0; at < model.length; at += 1) {
    /* the entries the clip held for the layers after this one keep their place before it */
    for (const entry of byAnchor.get(at) ?? []) { if (!push(entry)) dropped += 1; }
    const one = model[at]!;
    if (push(mergedEntry(one.instruction, previous.get(at)))) written.push(one.id);
    else left.push(one.id);
  }
  /* the entries that had no layer after them */
  for (const entry of byAnchor.get(-1) ?? []) { if (!push(entry)) dropped += 1; }
  return { list: out, written, left, kept: kept.length, dropped };
}

/**
 * The model's entry for a layer, merged into the entry the clip holds for it.
 *
 * **The fields the model does not write are kept** — the animation channels of the entry, the attributes of the
 * element that are not its name or the name of its look, and the words when the model has none (a layer whose words
 * were cleared keeps them cleared). This is how the repository writes an edit into a clip (`film-overrides.ts`'s
 * `nextOverrides` merges the patch into the entry that is already there).
 */
function mergedEntry(model: OldWebLayer, previous: OldOverride | undefined): OldWebLayer {
  if (!previous || isOwn(previous)) return model;
  const out: OldWebLayer = { ...model };
  if (previous.anim != null) out.anim = previous.anim;
  if (previous.text != null && out.text == null) out.text = previous.text;
  if (previous.src != null && out.src == null) out.src = previous.src;
  const attrs: Record<string, string | null> = { ...(model.attrs ?? {}) };
  let room = ATTR_COUNT_MAX - Object.keys(attrs).length;
  for (const [key, value] of Object.entries(previous.attrs ?? {})) {
    if (room <= 0) break;
    if (Object.hasOwn(attrs, key)) continue;
    attrs[key] = value;
    room -= 1;
  }
  if (Object.keys(attrs).length) out.attrs = attrs;
  return out;
}

/**
 * Why some of the scene was not written — the reasons a panel can show.
 *
 * Six things stop the write-back, and each of them is said:
 *   - the clip's list has no room for more layers (a page clip holds at most `OVERRIDES_MAX` overrides, and one layer
 *     is one override) — the layers that did not fit are named;
 *   - a layer has no address the document takes (it is not painted at all);
 *   - a layer's words are not written (they are not text, or they are over the document's limit);
 *   - a layer's name, or the name of the look it wears, is not written (the document would refuse it);
 *   - a layer's own CSS does not fit into the style the document takes for it;
 *   - a look has more rings than a style's value can hold, or a colour that cannot be written.
 */
export function writeNotesOf(scene: GraphicScene, current: readonly OldOverride[] = []): string[] {
  const notes: string[] = [];
  const { left, kept, dropped } = writeBackOf(scene, current, undefined);
  if (left.length) {
    notes.push(`The document takes at most ${OVERRIDES_MAX} overrides in one clip: ${left.length} of the scene's layers did not fit and are not written (${left.map((id) => `“${id}”`).join(', ')}).`);
  }
  if (dropped) {
    notes.push(`The clip's list holds more entries than the document takes (${OVERRIDES_MAX}): ${dropped} of them are not written.`);
  }
  if (kept) {
    notes.push(`The clip holds ${kept} entries the scene does not hold: they are kept as they were.`);
  }
  for (const layer of scene.layers) {
    if (!layerInstruction(layer)) {
      notes.push(`“${layer.name}” has no address the document takes: it is not painted.`);
      continue;
    }
    /* an empty text is not a text that was left out: a layer that is read with a style of its own gets an empty text,
       and the page keeps its own words either way */
    const words = layer.text?.content;
    if (words !== undefined && !(typeof words === 'string' && (words === '' || words.length <= TEXT_VALUE_MAX))) {
      notes.push(`The words of “${layer.name}” are not written into the document: the page keeps its own words.`);
    }
    if (layer.name && layer.name !== layer.id && !attrValueOf(layer.name)) {
      notes.push(`The name of the layer “${layer.id}” is not written into the document: the page keeps its own.`);
    }
    if (layer.styleRef && !attrValueOf(layer.styleRef)) {
      notes.push(`The name of the look the layer “${layer.id}” wears is not written into the document: the page keeps its own.`);
    }
    const leftOut = styleLeftOut(layer);
    if (leftOut) {
      notes.push(`“${layer.name}” has ${leftOut} properties that do not fit into the style the document takes (at most ${STYLE_PROP_MAX}): they are not written.`);
    }
    for (const note of appearanceNotes(layer.appearance, kindOf(layer))) {
      notes.push(`“${layer.name}”: ${note}`);
    }
  }
  return notes;
}

/**
 * The scene as text: the shape it is written in, in a fixed order, so the same scene always writes the same text.
 */
export function serializeScene(scene: GraphicScene): string {
  return JSON.stringify({
    version: scene.version,
    ...(scene.templateId ? { templateId: scene.templateId } : {}),
    layers: scene.layers.map(modelOf),
  });
}

/**
 * One layer as the scene's text holds it: the model, in a fixed order — the same layer always writes the same text.
 *
 * The channel's own `picture` is written beside it by `serializeSceneSection`; a scene file (a template's, an
 * exported scene) holds the model alone.
 */
function modelOf(layer: GraphicLayer) {
  return {
    id: layer.id,
    ...(layer.target ? { target: { at: layer.target.at, ...(layer.target.n != null ? { n: layer.target.n } : {}) } } : {}),
    type: layer.type,
    name: layer.name,
    visible: layer.visible,
    locked: layer.locked,
    transform: { ...layer.transform },
    appearance: {
      ...(layer.appearance.fill ? { fill: { ...layer.appearance.fill } } : {}),
      strokes: layer.appearance.strokes.map((s) => ({ ...s })),
      shadows: layer.appearance.shadows.map((s) => ({ ...s })),
      ...(layer.appearance.background ? { background: { ...layer.appearance.background } } : {}),
      ...(layer.appearance.textMask ? { textMask: true } : {}),
    },
    ...(layer.text ? { text: { ...layer.text } } : {}),
    ...(layer.resource ? { resource: layer.resource } : {}),
    ...(layer.extra ? { extra: { ...layer.extra } } : {}),
    ...(layer.styleRef ? { styleRef: layer.styleRef } : {}),
    ...(layer.responsive ? { responsive: { ...layer.responsive, pinEdges: [...layer.responsive.pinEdges] } } : {}),
    ...(layer.templateBindings ? { templateBindings: layer.templateBindings.map((b) => ({ ...b })) } : {}),
    /* M5 (Q-M4-⑨): the animation of the element and the element's own attributes are the layer's, and are written
       as they are — a layer that is written and read back is the same layer, motion and attributes included */
    ...(layer.anim ? { anim: JSON.parse(JSON.stringify(layer.anim)) as OverrideAnim } : {}),
    ...(layer.attrs ? { attrs: { ...layer.attrs } } : {}),
  };
}

/**
 * A scene read back from its text.
 *
 * **Reading is idempotent**: what comes out of the text is the scene that was written, and reading it again gives
 * the same thing. A file that is not a scene at all is no scene (nothing is thrown at the reader).
 */
export function readScene(text: string): GraphicScene {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { version: SCENE_VERSION, layers: [] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { version: SCENE_VERSION, layers: [] };
  const record = raw as { version?: unknown; templateId?: unknown; layers?: unknown };
  const layers = Array.isArray(record.layers) ? record.layers.map(readLayer).filter((l): l is GraphicLayer => l != null) : [];
  const version = typeof record.version === 'number' && Number.isFinite(record.version) ? record.version : SCENE_VERSION;
  return {
    version,
    ...(typeof record.templateId === 'string' && record.templateId ? { templateId: record.templateId } : {}),
    layers,
  };
}

/** A fill or a background read back: it needs a colour, or it is nothing. */
function readFill(raw: unknown): { color: string; opacity?: number } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as { color?: unknown; opacity?: unknown };
  if (typeof r.color !== 'string' || !r.color) return null;
  return { color: r.color, ...(typeof r.opacity === 'number' && Number.isFinite(r.opacity) ? { opacity: r.opacity } : {}) };
}

/** The text of a layer read back: the words, and the properties it says. */
function readText(raw: Record<string, unknown>): TextProps | null {
  if (typeof raw.content !== 'string') return null;
  const text: TextProps = { content: raw.content };
  if (typeof raw.fontFamily === 'string') text.fontFamily = raw.fontFamily;
  if (typeof raw.fontSize === 'number') text.fontSize = raw.fontSize;
  if (typeof raw.fontWeight === 'number') text.fontWeight = raw.fontWeight;
  if (typeof raw.letterSpacing === 'number') text.letterSpacing = raw.letterSpacing;
  if (typeof raw.lineHeight === 'number') text.lineHeight = raw.lineHeight;
  if (typeof raw.baselineShift === 'number') text.baselineShift = raw.baselineShift;
  if (raw.align === 'left' || raw.align === 'center' || raw.align === 'right') text.align = raw.align;
  if (typeof raw.vertical === 'boolean') text.vertical = raw.vertical;
  if (raw.wrap === 'point' || raw.wrap === 'paragraph') text.wrap = raw.wrap;
  if (typeof raw.color === 'string') text.color = raw.color;
  return text;
}

/** One layer read back from its text; null when the text does not hold a layer. */
function readLayer(raw: unknown): GraphicLayer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  const target = r.target && typeof r.target === 'object' && !Array.isArray(r.target)
    ? (() => {
      const t = r.target as { at?: unknown; n?: unknown };
      if (typeof t.at !== 'string' || !t.at) return null;
      return { at: t.at, ...(typeof t.n === 'number' ? { n: t.n } : {}) };
    })()
    : null;
  const transform = r.transform && typeof r.transform === 'object' && !Array.isArray(r.transform)
    ? { ...defaultTransform(), ...(r.transform as Partial<Transform>) }
    : defaultTransform();
  const appearance = r.appearance && typeof r.appearance === 'object' && !Array.isArray(r.appearance)
    ? (() => {
      const a = r.appearance as Record<string, unknown>;
      const fill = readFill(a.fill);
      const background = readFill(a.background);
      return {
        ...(fill ? { fill } : {}),
        strokes: Array.isArray(a.strokes) ? a.strokes.filter((s) => s && typeof s === 'object').map((s) => ({ ...(s as object) } as GraphicAppearance['strokes'][number])) : [],
        shadows: Array.isArray(a.shadows) ? a.shadows.filter((s) => s && typeof s === 'object').map((s) => ({ ...(s as object) } as GraphicAppearance['shadows'][number])) : [],
        ...(background ? { background } : {}),
        ...(a.textMask === true ? { textMask: true } : {}),
      };
    })()
    : { strokes: [], shadows: [] };
  const layer: GraphicLayer = {
    id: r.id,
    ...(target ? { target } : {}),
    type: (r.type === 'text' || r.type === 'shape' || r.type === 'image' || r.type === 'group') ? r.type : 'shape',
    name: typeof r.name === 'string' && r.name ? r.name : r.id,
    visible: r.visible !== false,
    locked: r.locked === true,
    transform,
    appearance,
  };
  if (r.text && typeof r.text === 'object' && !Array.isArray(r.text)) {
    const text = readText(r.text as Record<string, unknown>);
    if (text) layer.text = text;
  }
  if (typeof r.resource === 'string' && r.resource) layer.resource = r.resource;
  if (r.extra && typeof r.extra === 'object' && !Array.isArray(r.extra)) {
    const extra: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(r.extra as Record<string, unknown>)) {
      if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) extra[key] = value;
    }
    /* the field is kept as it was written, even when it is empty: a layer written with no extra is read back with an
       empty extra, not with a field that vanished (the channel refuses what the editor would drop) */
    layer.extra = extra;
  }
  if (typeof r.styleRef === 'string' && r.styleRef) layer.styleRef = r.styleRef;
  /* M5 (Q-M4-⑨): the animation of the element and the element's own attributes come back as they were written. A
     malformed one is not dropped in silence — it is kept as it is, and the write-back refuses to write a scene whose
     animation the document would not take (so the loss is said, not hidden). */
  if (r.anim && typeof r.anim === 'object' && !Array.isArray(r.anim)) layer.anim = r.anim as OverrideAnim;
  if (r.attrs && typeof r.attrs === 'object' && !Array.isArray(r.attrs)) {
    const attrs: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(r.attrs as Record<string, unknown>)) {
      if (typeof value === 'string' || value === null) attrs[key] = value;
    }
    layer.attrs = attrs;
  }
  if (r.responsive && typeof r.responsive === 'object' && !Array.isArray(r.responsive)) {
    const resp = r.responsive as { pinToLayerId?: unknown; pinEdges?: unknown; pinToClipTime?: unknown; clipTimeMs?: unknown };
    const pinEdges = Array.isArray(resp.pinEdges)
      ? resp.pinEdges.filter((e): e is PinEdge => e === 'top' || e === 'right' || e === 'bottom' || e === 'left' || e === 'center')
      : [];
    layer.responsive = {
      ...(typeof resp.pinToLayerId === 'string' ? { pinToLayerId: resp.pinToLayerId } : {}),
      pinEdges,
      pinToClipTime: resp.pinToClipTime === true,
      ...(typeof resp.clipTimeMs === 'number' && Number.isFinite(resp.clipTimeMs) ? { clipTimeMs: resp.clipTimeMs } : {}),
    };
  }
  if (Array.isArray(r.templateBindings)) {
    const bindings = r.templateBindings
      .filter((b): b is Record<string, unknown> => !!b && typeof b === 'object' && !Array.isArray(b))
      .filter((b) => typeof b.param === 'string')
      .map((b) => ({
        param: b.param as string,
        value: (typeof b.value === 'string' || typeof b.value === 'number' || typeof b.value === 'boolean'
          ? b.value
          : Array.isArray(b.value) && b.value.every((v) => typeof v === 'number')
            ? [...b.value] as number[]
            : '') as string | number | boolean | readonly number[],
      }));
    /* the field is kept as it was written, even when it is empty: a layer that was written with no binding is read
       back with no binding, not with a field that appeared out of nowhere */
    layer.templateBindings = bindings;
  }
  return layer;
}

/* ── M5: the scene written into the clip's own channel ──────────────────────────── */

/**
 * One item of a section's paint order: a layer of the scene (by its place in it), or an entry of the clip's own list
 * (by its place in the list the write leaves behind).
 */
export type PaintItem = { layer: number } | { keep: number };

/**
 * The scene as the clip carries it: the model of every layer **and the picture it is drawn as**, and the order the
 * clip's entries are painted in.
 *
 * `version` is the **channel's** version (`src/graphic-scene.mjs`); `modelVersion` is the model's own, so a reader
 * knows which model it is reading without mistaking the channel's version for it.
 */
export function serializeSceneSection(
  scene: GraphicScene,
  pictures: readonly (DomInstruction | null)[],
  paint: readonly PaintItem[],
): string {
  return JSON.stringify({
    version: GRAPHIC_SCENE_VERSION,
    modelVersion: scene.version,
    ...(scene.templateId ? { templateId: scene.templateId } : {}),
    layers: scene.layers.map((layer, index) => ({ ...modelOf(layer), picture: pictures[index] ?? null })),
    paint,
  });
}

/** What a write of the scene into the clip's channel comes back with. */
export interface WriteScene {
  /**
   * Whether anything may be written at all. **False when `refusals` is not empty** — and then `overrides` is the list
   * the clip already had and `section` is empty: the caller writes nothing (a scene that cannot be written whole is
   * not written half-way).
   */
  written: boolean;
  /** The clip's `overrides` after the write: the entries the scene does not model, each in the place it had. */
  overrides: OldOverride[];
  /** The scene's text, for the clip's `data-graphic-scene` attribute. */
  section: string;
  /** The attribute the clip carries its scene by. */
  attrs: Record<string, string>;
  /** The order the clip's entries are painted in, as written. */
  paint: PaintItem[];
  /** What stopped the write: which layer, which property, how big it is, what the channel takes, and what to do. */
  refusals: SceneRefusal[];
  /** What a person should know about the picture that was written (a look that could not be drawn, a mask not applied). */
  notes: string[];
  /**
   * How many of the clip's entries the scene now holds — they are not in `overrides` any more.
   *
   * A clip that carried no section: the entries of its list the scene took over. A clip that already carried one (a
   * re-write): the layers its section carries — the list holds none of them, and none of it is taken out of the list.
   */
  modelled: number;
  /** The addresses of the entries that were taken out because the scene no longer holds their layer. */
  removed: string[];
}

/** What a write of the scene needs to know beyond the scene and the clip's list. */
export interface WriteSceneOptions {
  /** The boxes of the layers on the stage, for the text masks (a mask is drawn in the masked layer's own box). */
  boxes?: Readonly<Record<string, MaskBox>>;
  /**
   * The scene the clip carried before this write. An entry of the clip's list whose layer the previous scene held and
   * this one does not is **taken out** (the layer was deleted); an entry no scene ever held is kept as it was (an
   * override made by hand).
   */
  previous?: GraphicScene | null;
  /**
   * The section the clip carried before this write (`data-graphic-scene`, as the document holds it). A clip that carries
   * a section has had the scene's entries moved into it by the write that made it: **no entry of its list is one of the
   * scene's layers any more**, every one of them is kept, and each keeps the place the section's own order gave it.
   * Without it (a clip that carries no section) the entries are paired with the scene's layers by their place among the
   * entries of their address, as before.
   */
  previousSection?: string;
}

/** The place each entry of a clip's list is painted in, read from the section the clip already carries. */
type CarriedOrder =
  | { read: true; anchorOfKept: Map<number, number | null> }
  | { read: false; refusal: SceneRefusal };

/**
 * The order a clip that already carries a section paints its list's entries in, read from that section.
 *
 * Each entry of the list keeps the place the previous section's `paint` gave it: right before the layer that followed
 * it there, or after every layer when no layer followed it. The layers are told apart by **id and place among the layers
 * of that id** (two layers on one element share an id), so an entry stays with its layer when the layers are reordered
 * in the panel, and an entry whose layer is gone from the scene stands before the next layer that is still there.
 *
 * A section's `keep` items count in the list the document holds, as the channel says they do. A list that was changed by
 * hand since the section was written no longer holds what those items count in: the write cannot say where its entries
 * are painted, and refuses rather than paint another entry in their place.
 */
function carriedOrderOf(text: string, scene: GraphicScene, current: readonly OldOverride[]): CarriedOrder {
  const say = (why: string): CarriedOrder => ({
    read: false,
    refusal: refusal('the section the clip carries', 'paint', why, 'the order the clip painted its entries in',
      'the clip\'s list was changed since its section was written: write the scene into a clip that carries no section, or put the list back as the section was written against'),
  });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return say('not a scene this write can read');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return say('not a scene this write can read');
  const record = raw as { layers?: unknown; paint?: unknown };
  if (!Array.isArray(record.layers) || !Array.isArray(record.paint)) return say('not a scene this write can read');

  /* a layer is its id, and its place among the layers of that id: the k-th layer of an id is the k-th of them */
  const keyOfId = (id: string, seen: Map<string, number>): string => {
    const place = seen.get(id) ?? 0;
    seen.set(id, place + 1);
    return `${id}#${place}`;
  };
  const keysBefore: string[] = [];
  const seenBefore = new Map<string, number>();
  for (const layer of record.layers) {
    const id = layer && typeof layer === 'object' && !Array.isArray(layer) ? (layer as { id?: unknown }).id : undefined;
    if (typeof id !== 'string' || !id) return say('a layer of it that is not named');
    keysBefore.push(keyOfId(id, seenBefore));
  }
  const indexNow = new Map<string, number>();
  const seenNow = new Map<string, number>();
  scene.layers.forEach((layer, index) => {
    const key = keyOfId(layer.id, seenNow);
    if (!indexNow.has(key)) indexNow.set(key, index);
  });

  /* walking back through the order: an entry's place is the nearest layer after it that the scene still holds */
  const anchorOfKept = new Map<number, number | null>();
  const counted = new Set<number>();
  let nextAnchor: number | null = null;
  for (let at = record.paint.length - 1; at >= 0; at -= 1) {
    const item = record.paint[at];
    if (!item || typeof item !== 'object' || Array.isArray(item)) return say('not an order of layers and entries');
    const keys = Object.keys(item);
    if (keys.length !== 1) return say('not an order of layers and entries');
    const value = (item as Record<string, unknown>)[keys[0]!];
    if (keys[0] === 'layer') {
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) >= keysBefore.length) {
        return say('naming a layer it does not hold');
      }
      const now = indexNow.get(keysBefore[value as number]!);
      if (now !== undefined) nextAnchor = now;
      continue;
    }
    if (keys[0] === 'keep') {
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) >= current.length) {
        return say('counting an entry the clip\'s list no longer holds');
      }
      const entry = current[value as number]!;
      if (isOwn(entry) || counted.has(value as number)) return say('counting an entry the clip\'s list no longer holds');
      counted.add(value as number);
      anchorOfKept.set(value as number, nextAnchor);
      continue;
    }
    return say('not an order of layers and entries');
  }
  /* and every entry of the list that paints something has a place in that order */
  for (let at = 0; at < current.length; at += 1) {
    if (!isOwn(current[at]!) && !anchorOfKept.has(at)) return say('saying nothing of an entry the clip\'s list holds');
  }
  return { read: true, anchorOfKept };
}

/**
 * The scene written into the clip's own channel (M5): the model and the picture of every layer, the clip's list
 * without the entries the scene now holds, and the order everything is painted in.
 *
 * **This is the whole write, or nothing.** The picture is compiled without a capacity of its own (`scenePictures`),
 * the section is checked by the channel's own rules (`sceneRefusals`), and a single thing that does not fit stops the
 * write and is said by name — which layer, which property, how big, what the channel takes, what to do about it.
 *
 * **Nothing is painted in an order nobody chose.** The scene's layers are painted in the scene's order (the panel's
 * order is the one way a person says which layer lies on top), and the entries of the clip's list that the scene does
 * not model stay where they stood: each is painted right before the layer whose entry followed it in the list. A
 * scene read from a clip and written straight back is painted in exactly the order it was painted in before.
 *
 * **Nothing is lost.** An entry the scene holds is in the section now (model and picture), an entry no scene holds is
 * kept as it was, and an entry whose layer was deleted is taken out — with its address in `removed`. An entry is the
 * scene's by its place among the entries of its address (the k-th entry is the k-th layer of that address), so an
 * entry over that count is never taken for one of the scene's.
 *
 * **A clip that already carries a section is written from that section** (`previousSection`): the write that made the
 * section moved the scene's entries into it, so no entry of the clip's list is one of the scene's layers any more — an
 * entry made by hand at an address the scene holds is not swallowed by the next write. Every entry of the list is kept,
 * and each is painted where the section painted it (the layer it stood before is told by its id, so reordering the
 * layers keeps the entry with its layer). A list that was changed by hand since the section was written stops the
 * write: the write cannot say where its entries are painted, and refuses rather than paint another entry in their place.
 */
export function writeScene(
  scene: GraphicScene,
  current: readonly OldOverride[] = [],
  options: WriteSceneOptions = {},
): WriteScene {
  const { boxes, previous, previousSection } = options;
  const { pictures, missing } = scenePictures(scene, boxes);
  const refusals: SceneRefusal[] = missing.map((name) => refusal(
    `layer “${name}”`, 'picture', 'no address', 'a CSS selector of the element it is drawn as',
    'the layer needs the element it is drawn as, or it is taken off the scene',
  ));

  /* a clip that already carries a section: its list holds what the write that made the section left behind, and no entry
     of it is one of the scene's layers any more — each keeps the place the section's own order gave it */
  const carried = typeof previousSection === 'string' && previousSection.trim()
    ? carriedOrderOf(previousSection, scene, current)
    : null;
  if (carried && !carried.read) refusals.push(carried.refusal);

  /** the entries of the clip's list that stay, in the order the clip held them */
  let overrides: OldOverride[] = [...current];
  /** the order the clip's entries are painted in, as written */
  const paint: PaintItem[] = [];
  /** how many of the clip's entries the scene holds */
  let modelled = 0;
  /** the addresses of the entries that were taken out because the scene no longer holds their layer */
  const removed: string[] = [];

  if (carried && carried.read) {
    /* the scene's layers come from the section the clip carries: no entry of the list is taken for one of them, and
       none is taken out — every entry stays where the clip held it, and is painted where the section painted it */
    modelled = scene.layers.length;
    const before = new Map<number, PaintItem[]>();
    const after: PaintItem[] = [];
    current.forEach((entry, at) => {
      /* the clip's own entry (its fades) paints nothing: it needs no place in the order */
      if (isOwn(entry)) return;
      const item: PaintItem = { keep: at };
      const anchor = carried.anchorOfKept.get(at) ?? null;
      if (anchor == null) after.push(item);
      else before.set(anchor, [...(before.get(anchor) ?? []), item]);
    });
    scene.layers.forEach((_, index) => {
      for (const item of before.get(index) ?? []) paint.push(item);
      paint.push({ layer: index });
    });
    for (const item of after) paint.push(item);
  } else if (!carried) {
    const keyOfLayer = (layer: GraphicLayer): string => targetKey(layer.target?.at ?? layer.id, layer.target?.n);
    /* the layers that share one address, in the scene's order: the k-th entry of the list with that address is the k-th
       of them (two layers on one element are told apart by nothing but their place in the scene) */
    const layerIndexesOfKey = new Map<string, number[]>();
    scene.layers.forEach((layer, index) => {
      const key = keyOfLayer(layer);
      const indexes = layerIndexesOfKey.get(key);
      if (indexes) indexes.push(index);
      else layerIndexesOfKey.set(key, [index]);
    });
    /* how many layers the scene before this one held on each address: an entry whose place is under that count is the
       entry of a layer that was deleted, and is taken out and said; an entry over it is one no scene ever held */
    const countBeforeOfKey = new Map<string, number>();
    for (const layer of previous?.layers ?? []) {
      const key = keyOfLayer(layer);
      countBeforeOfKey.set(key, (countBeforeOfKey.get(key) ?? 0) + 1);
    }
    /* which of them each entry of the list is: its place among the entries of the list that hold that address */
    const placeOfEntry = new Map<number, number>();
    const seenOfKey = new Map<string, number>();
    current.forEach((entry, at) => {
      if (isOwn(entry)) return;
      const key = targetKey(entry.at, entry.n);
      const place = seenOfKey.get(key) ?? 0;
      placeOfEntry.set(at, place);
      seenOfKey.set(key, place + 1);
    });

    /* the entries of the clip's list that stay, in the order the clip held them */
    const kept: { entry: OldOverride; at: number }[] = [];
    current.forEach((entry, at) => {
      if (isOwn(entry)) { kept.push({ entry, at }); return; }
      const key = targetKey(entry.at, entry.n);
      const place = placeOfEntry.get(at)!;
      if ((layerIndexesOfKey.get(key)?.length ?? 0) > place) { modelled += 1; return; }
      if ((countBeforeOfKey.get(key) ?? 0) > place) { removed.push(entry.at); return; }
      kept.push({ entry, at });
    });

    /* where each kept entry stood: right before the layer of the first entry after it that the scene holds now */
    const anchorOfKept = new Map<number, number | null>();
    let nextHeld: { key: string; place: number } | null = null;
    for (let at = current.length - 1; at >= 0; at -= 1) {
      const entry = current[at]!;
      if (isOwn(entry)) continue;
      const key = targetKey(entry.at, entry.n);
      const place = placeOfEntry.get(at)!;
      if ((layerIndexesOfKey.get(key)?.length ?? 0) > place) { nextHeld = { key, place }; continue; }
      if ((countBeforeOfKey.get(key) ?? 0) > place) continue;
      anchorOfKept.set(at, nextHeld == null ? null : layerIndexesOfKey.get(nextHeld.key)?.[nextHeld.place] ?? null);
    }

    overrides = kept.map((one) => one.entry);
    const keptIndexOf = new Map<number, number>();
    kept.forEach((one, index) => keptIndexOf.set(one.at, index));
    const before = new Map<number, PaintItem[]>();
    const after: PaintItem[] = [];
    for (const one of kept) {
      /* the clip's own entry (its fades) paints nothing: it needs no place in the order */
      if (isOwn(one.entry)) continue;
      const item: PaintItem = { keep: keptIndexOf.get(one.at)! };
      const anchor = anchorOfKept.get(one.at);
      if (anchor == null) after.push(item);
      else before.set(anchor, [...(before.get(anchor) ?? []), item]);
    }
    scene.layers.forEach((_, index) => {
      for (const item of before.get(index) ?? []) paint.push(item);
      paint.push({ layer: index });
    });
    for (const item of after) paint.push(item);
  }

  const notes = refusals.length ? [] : sceneNotes(scene, boxes, overrides, removed);

  if (refusals.length) {
    return { written: false, overrides: [...current], section: '', attrs: {}, paint, refusals, notes, modelled, removed };
  }
  const section = serializeSceneSection(scene, pictures, paint);
  const channel = sceneRefusals(section, overrides);
  if (channel.length) {
    return { written: false, overrides: [...current], section: '', attrs: {}, paint, refusals: channel, notes: [], modelled, removed };
  }
  return {
    written: true, overrides, section, attrs: { [GRAPHIC_SCENE_ATTR]: section }, paint, refusals: [], notes, modelled, removed,
  };
}

/**
 * What stopped a write, in words a panel can show: one line per refusal (where it is, how big it is, what the channel
 * takes, and what to do about it).
 */
export function writeSceneRefusalText(result: WriteScene): string[] {
  return result.refusals.map(refusalText);
}

/**
 * What a person should know about the picture that was written — the things that are not refusals (nothing was
 * dropped from the document for any of them), but that change what is drawn.
 */
function sceneNotes(
  scene: GraphicScene,
  boxes: Readonly<Record<string, MaskBox>> | undefined,
  overrides: readonly OldOverride[],
  removed: readonly string[],
): string[] {
  const notes: string[] = [];
  /* the picture is compiled without a capacity of its own (nothing is left out to fit), so what is said about it is
     compiled the same way: a note about something "not drawn" would be a lie about a picture that was written whole */
  const whole = Number.POSITIVE_INFINITY;
  for (const note of maskNotes(scene, boxes ?? {}, whole)) notes.push(note);
  for (const layer of scene.layers) {
    if (layer.name && layer.name !== layer.id && !attrValueOf(layer.name)) {
      notes.push(`The name of the layer “${layer.id}” is not written onto its element (the document would refuse it): the layer keeps its name all the same.`);
    }
    if (layer.styleRef && !attrValueOf(layer.styleRef)) {
      notes.push(`The name of the look the layer “${layer.id}” wears is not written onto its element (the document would refuse it): the layer keeps it all the same.`);
    }
    for (const note of appearanceNotes(layer.appearance, kindOf(layer), { value: whole })) {
      notes.push(`“${layer.name}”: ${note}`);
    }
  }
  const kept = overrides.filter((entry) => !isOwn(entry)).length;
  if (kept) {
    notes.push(`The clip holds ${kept} entries the scene does not model: they are kept as they were, and painted where they stood.`);
  }
  if (removed.length) {
    notes.push(`${removed.length} entries of the clip's list are taken out, their layers being gone from the scene: ${removed.map((at) => `“${at}”`).join(', ')}.`);
  }
  return notes;
}

/**
 * The scene a clip carries, read back from the clip's `data-graphic-scene` text; null when the text is not a scene.
 *
 * **The model comes back as it was written** — the layer's own animation and attributes included — and each layer's
 * `picture` (what the runtime paints) is left to the runtime: it is not part of the model.
 */
export function readSceneSection(text: string): GraphicScene | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as { modelVersion?: unknown; templateId?: unknown; layers?: unknown };
  if (!Array.isArray(record.layers)) return null;
  const layers = record.layers.map(readLayer).filter((layer): layer is GraphicLayer => layer != null);
  const version = typeof record.modelVersion === 'number' && Number.isFinite(record.modelVersion) ? record.modelVersion : SCENE_VERSION;
  return {
    version,
    ...(typeof record.templateId === 'string' && record.templateId ? { templateId: record.templateId } : {}),
    layers,
  };
}

/**
 * The scene of a clip: **the one it carries** (M5), or the one its old entries make (M4).
 *
 * A clip without a section is read exactly as it was; a clip whose section cannot be read falls back to its own
 * entries, so a project still opens (the gate has already said what is wrong with the section).
 */
export function sceneOfClip(overrides: readonly OldOverride[], section?: string): GraphicScene {
  if (typeof section === 'string' && section.trim()) {
    const carried = readSceneSection(section);
    if (carried) return carried;
  }
  return upgradeScene(overrides);
}

/* ── M5-1: an old project's graphics, migrated explicitly ───────────────────────── */

/**
 * The version of a clip's graphics this build writes: the **channel's** version (`src/graphic-scene.mjs`).
 *
 * It is not the model's version (`SCENE_VERSION`): the channel says what a section is, the model says what a scene is.
 * A migration is spoken of in the channel's versions, because that is what a clip carries.
 */
export const CLIP_GRAPHICS_VERSION = GRAPHIC_SCENE_VERSION;

/**
 * A clip's graphics, as one version of an old project wrote them.
 *
 * The versions the migration reads (`migrateClipGraphics`):
 *   - **0** — the old project: the clip's layers are its `overrides`, the flat selector-addressed list the old channel
 *     wrote. There is no scene anywhere.
 *   - **1** — the M4 scene file: `serializeScene`'s text, the model before a clip carried its pictures and paint order.
 *   - **2** (`CLIP_GRAPHICS_VERSION`) — the M5 clip: the section the clip carries. Reading it is not a migration: a clip
 *     at this version is returned as it is.
 */
export interface OldClipGraphics {
  /** The clip's `overrides` — the channel the versions 0 and 1 wrote their layers in. */
  overrides?: readonly OldOverride[];
  /** A scene file's text (`serializeScene`): the version 1 wrote the model in. */
  scene?: string;
  /** The section the clip carries (`data-graphic-scene`): the version this build writes. */
  section?: string;
}

/** What a migration writes: the clip's graphics at `CLIP_GRAPHICS_VERSION`. */
export interface MigratedClipGraphics {
  /** The version the clip's graphics were read at. */
  from: number;
  /** The version they are written at (`CLIP_GRAPHICS_VERSION`). */
  to: number;
  /** The scene, at `to`. */
  scene: GraphicScene;
  /** The clip's `overrides` after the migration: the entries the scene took over are gone, the others stay. */
  overrides: OldOverride[];
  /** The section the clip carries at `to`; empty when the write was refused. */
  section: string;
  /** The attribute the section is carried by; empty when the write was refused. */
  attrs: Record<string, string>;
  /** Whether the write went through whole (`false`: nothing is written, and `refusals` says why). */
  written: boolean;
  /** What stopped the write, when it did not go through. */
  refusals: SceneRefusal[];
  /** What a person should know about the picture that was written. */
  notes: string[];
}

/** A scene file read whole; null when the text is not one. */
function readSceneFile(text: string): GraphicScene | null {
  if (!text.trim()) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!Array.isArray((raw as { layers?: unknown }).layers)) return null;
  return readScene(text);
}

/** A migration that writes nothing, with the reason it could not read what it was given. */
function refusedMigration(from: number, clip: OldClipGraphics, why: string): MigratedClipGraphics {
  return {
    from,
    to: CLIP_GRAPHICS_VERSION,
    scene: { version: SCENE_VERSION, layers: [] },
    overrides: [...(clip.overrides ?? [])],
    section: '',
    attrs: {},
    written: false,
    refusals: [refusal(
      'the clip’s graphics', 'scene', why, 'a scene this build reads',
      'migrate the clip at the version it was written with, or open it in the build that wrote it',
    )],
    notes: [],
  };
}

/**
 * One old project's graphics, migrated into the channel this build writes — **explicitly, and only when called**.
 *
 * **The version is the caller's word**: 0 (the old project: the layers are the clip's `overrides`), 1 (an M4 scene
 * file), or `CLIP_GRAPHICS_VERSION` (a clip that already carries its section, which comes back as it is). A version
 * this build does not know is not guessed at: it throws.
 *
 * **Nothing calls this on its own.** Opening a clip does not migrate it (`sceneOfClip` still reads an old clip exactly
 * as it was), no production path writes the result, and the clip that was given is not changed: a caller decides to
 * migrate, calls this once, and gets a new list and a section back.
 *
 * **The same input gives the same output, and the output migrated again gives itself back**: the section is written by
 * the channel's one writer (`writeScene`), and a clip at the channel's version is returned unchanged.
 */
export function migrateClipGraphics(clip: OldClipGraphics, fromVersion: number): MigratedClipGraphics {
  if (fromVersion === CLIP_GRAPHICS_VERSION) {
    const section = typeof clip.section === 'string' ? clip.section : '';
    if (!section.trim()) return refusedMigration(fromVersion, clip, `no scene of channel version ${CLIP_GRAPHICS_VERSION}`);
    const scene = readSceneSection(section);
    if (!scene) return refusedMigration(fromVersion, clip, 'not a scene this build reads');
    return {
      from: fromVersion,
      to: fromVersion,
      scene,
      overrides: [...(clip.overrides ?? [])],
      section,
      attrs: { [GRAPHIC_SCENE_ATTR]: section },
      written: true,
      refusals: [],
      notes: [],
    };
  }

  let scene: GraphicScene;
  if (fromVersion === 0) {
    scene = upgradeScene(clip.overrides ?? []);
  } else if (fromVersion === 1) {
    const read = readSceneFile(typeof clip.scene === 'string' ? clip.scene : '');
    if (!read) return refusedMigration(fromVersion, clip, 'no scene file this build reads');
    if (read.version !== SCENE_VERSION) {
      const age = read.version > SCENE_VERSION ? 'newer' : 'older';
      return refusedMigration(fromVersion, clip, `a scene of model version ${read.version}, ${age} than this build’s ${SCENE_VERSION}`);
    }
    scene = read;
  } else {
    throw new Error(`no migration from graphics version ${fromVersion}: this build reads 0, 1 and ${CLIP_GRAPHICS_VERSION}`);
  }

  const write = writeScene(scene, clip.overrides ?? []);
  return {
    from: fromVersion,
    to: CLIP_GRAPHICS_VERSION,
    scene,
    overrides: write.overrides,
    section: write.section,
    attrs: write.attrs,
    written: write.written,
    refusals: write.refusals,
    notes: write.notes,
  };
}
