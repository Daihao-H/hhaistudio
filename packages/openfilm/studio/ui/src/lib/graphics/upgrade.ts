/**
 * M4-1: the old web layers a page clip holds, read into the graphic scene model — and the scene written back.
 *
 * **What an old web layer is.** A page clip is a web page; its layers are that page's own elements, and what a
 * person changed in them is kept in the clip's `overrides` (`film.html`). There is no layer list on disk: the layers
 * are the page's DOM, and the changes to them are a flat list of selector-addressed patches. This module reads that
 * pair — the element and its patch — into one `GraphicLayer`, and the whole set into a `GraphicScene`.
 *
 * **Nothing is migrated on disk.** The scene is what the layers look like when they are read (a view), so an old
 * project opens exactly as it did, and what an agent writes in the old shape still reads. Writing a scene back gives
 * the old shape again (`sceneToOld`), so the two are one another's inverse for everything the model holds.
 *
 * Pure: no DOM, no React.
 */
import { defaultTransform } from '../animation/types.ts';
import type { Transform } from '../animation/types.ts';
import { appearanceOf } from './appearance.ts';
import type { GraphicAppearance, GraphicLayer, GraphicLayerType, GraphicScene, GraphicTarget, PinEdge, TextProps } from './scene.ts';
import { upgradeText } from './typography.ts';

/** The version the scene is written in. */
export const SCENE_VERSION = 1;

/**
 * One old web layer, as a page clip holds it: the element's address, what it shows, and the patch a person made
 * to it. This is the old structure the model is read from — the shape an agent writes and an old project holds.
 */
export interface OldWebLayer {
  /** The CSS selector of the element in the page. */
  at: string;
  /** Which match of the selector, from 1; absent = every match. */
  n?: number;
  /** What the layer is: words, a picture, a drawing, a box that paints, a group of them. */
  kind: 'text' | 'image' | 'shape' | 'group' | 'box';
  /** What the person calls it. */
  label?: string;
  /** The words it shows. */
  text?: string;
  /** The picture it draws (the file put in its place). */
  resource?: string;
  /** Its own CSS: the properties the page's own CSS does not hold. */
  style?: Record<string, string | number>;
  /** Its offset in px. */
  t?: [number, number];
  /** Its scale: one factor, or one per axis. */
  s?: number | [number, number];
  /** Its turn in degrees. */
  r?: number;
  /** Hidden by the person. */
  hidden?: boolean;
  /** Locked by the person. */
  locked?: boolean;
}

/** The layer's own address in a scene: its selector, with its match number. */
export const layerIdOf = (target: GraphicTarget): string => (target.n != null ? `${target.at}#${target.n}` : target.at);

/** What kind of layer an old layer becomes. */
const typeOf = (kind: OldWebLayer['kind']): GraphicLayerType => (
  kind === 'text' ? 'text'
    : kind === 'image' ? 'image'
      : kind === 'group' ? 'group'
        : 'shape'
);

/** The scale of an old layer, as one factor per axis. */
const scaleOf = (s: OldWebLayer['s'] | undefined): [number, number] => {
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
  const appearance: GraphicAppearance = { strokes, shadows };
  if (typeof color === 'string') appearance.fill = { color };
  if (typeof background === 'string') appearance.background = { color: background };
  return appearance;
}

/**
 * One old web layer, read into the scene model.
 *
 * **The words, the transform and the picture are not lost**: the words become the layer's text, the offset, the
 * scale and the turn become its transform, and the picture it draws stays its resource.
 */
export function upgradeLayer(old: OldWebLayer): GraphicLayer {
  const target: GraphicTarget = { at: old.at, ...(old.n != null ? { n: old.n } : {}) };
  const id = layerIdOf(target);
  const layer: GraphicLayer = {
    id,
    target,
    type: typeOf(old.kind),
    name: old.label || id,
    visible: old.hidden !== true,
    locked: old.locked === true,
    transform: transformOf(old),
    appearance: appearanceOfLayer(old),
  };
  const text = upgradeText({ ...(old.text != null ? { text: old.text } : {}), ...(old.style ? { style: old.style } : {}) });
  if (text) layer.text = text;
  if (old.resource) layer.resource = old.resource;
  return layer;
}

/** The old web layers of a page clip, read into a scene. */
export function upgradeScene(olds: readonly OldWebLayer[]): GraphicScene {
  return { version: SCENE_VERSION, layers: olds.map(upgradeLayer) };
}

/**
 * A scene written back into the old structure: the layers as the page clip holds them.
 *
 * The scene keeps the parts the old structure has — the address, the words, the transform, the picture — and what
 * the old structure has no place for (a layer's own name, the responsive rules) is left out rather than invented.
 */
export function sceneToOld(scene: GraphicScene): OldWebLayer[] {
  return scene.layers.map((layer) => {
    const { transform, text, resource, target } = layer;
    const style: Record<string, string | number> = {};
    if (layer.appearance.fill?.color) style.color = layer.appearance.fill.color;
    if (layer.appearance.background?.color) style.backgroundColor = layer.appearance.background.color;
    if (transform.opacity !== 1) style.opacity = transform.opacity;
    const old: OldWebLayer = {
      at: target?.at ?? layer.id,
      ...(target?.n != null ? { n: target.n } : {}),
      kind: layer.type === 'group' ? 'group' : layer.type === 'text' ? 'text' : layer.type === 'image' ? 'image' : 'shape',
      ...(layer.name !== layer.id ? { label: layer.name } : {}),
      ...(text ? { text: text.content } : {}),
      ...(resource ? { resource } : {}),
      ...(Object.keys(style).length ? { style } : {}),
      ...(transform.x !== 0 || transform.y !== 0 ? { t: [transform.x, transform.y] as [number, number] } : {}),
      ...(transform.scaleX !== 1 || transform.scaleY !== 1
        ? { s: transform.uniformScale ? transform.scaleX : [transform.scaleX, transform.scaleY] as [number, number] }
        : {}),
      ...(transform.rotation !== 0 ? { r: transform.rotation } : {}),
      ...(layer.visible ? {} : { hidden: true }),
      ...(layer.locked ? { locked: true } : {}),
    };
    return old;
  });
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
  if (typeof r.styleRef === 'string' && r.styleRef) layer.styleRef = r.styleRef;
  if (r.responsive && typeof r.responsive === 'object' && !Array.isArray(r.responsive)) {
    const resp = r.responsive as { pinToLayerId?: unknown; pinEdges?: unknown; pinToClipTime?: unknown };
    const pinEdges = Array.isArray(resp.pinEdges)
      ? resp.pinEdges.filter((e): e is PinEdge => e === 'top' || e === 'right' || e === 'bottom' || e === 'left' || e === 'center')
      : [];
    layer.responsive = {
      ...(typeof resp.pinToLayerId === 'string' ? { pinToLayerId: resp.pinToLayerId } : {}),
      pinEdges,
      pinToClipTime: resp.pinToClipTime === true,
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
    if (bindings.length) layer.templateBindings = bindings;
  }
  return layer;
}
