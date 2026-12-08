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
import { appearanceNotes, appearanceOf } from './appearance.ts';
import { domInstructions, kindOf, layerInstruction, styleLeftOut, type DomInstruction } from './dom.ts';
import { nameOf, styleRefOf, attrValueOf, ATTR_COUNT_MAX, OVERRIDES_MAX, STYLE_PROP_MAX, TEXT_VALUE_MAX, type MaskBox } from './layers.ts';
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
  return layer;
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
  const layers = scene.layers.map((layer) => ({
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
  }));
  return JSON.stringify({
    version: scene.version,
    ...(scene.templateId ? { templateId: scene.templateId } : {}),
    layers,
  });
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
  if (raw.vertical === true) text.vertical = true;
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
    if (Object.keys(extra).length) layer.extra = extra;
  }
  if (typeof r.styleRef === 'string' && r.styleRef) layer.styleRef = r.styleRef;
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
