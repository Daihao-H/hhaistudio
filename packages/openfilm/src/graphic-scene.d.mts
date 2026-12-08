/**
 * The graphic scene channel of the film document (M5): the version, the capacity, and what a scene may hold.
 * The module itself is `src/graphic-scene.mjs`; this file is its shape, for the TypeScript side.
 */

/** The version of the scene channel. */
export const GRAPHIC_SCENE_VERSION: number;

/** The attribute a page clip carries its scene by. */
export const GRAPHIC_SCENE_ATTR: string;

/** The capacity of the scene channel: the limits M5 lifts. */
export const GRAPHIC_SCENE_LIMITS: Readonly<{
  layers: number;
  styleProps: number;
  styleValue: number;
  text: number;
  attrs: number;
  attrValue: number;
  animChannels: number;
  animKeys: number;
  bytes: number;
}>;

/** The animation channels a picture entry may carry. */
export const GRAPHIC_SCENE_ANIM_CHANNELS: readonly string[];

/** The easings a channel may name. */
export const GRAPHIC_SCENE_ANIM_EASINGS: readonly string[];

/** A key the document takes in a style. */
export const GRAPHIC_SCENE_STYLE_KEY: RegExp;

/** An attribute the document lets a picture write on an element. */
export const GRAPHIC_SCENE_ATTR_KEY: RegExp;

/** One thing that does not fit into the channel, said so that a person can act on it. */
export interface SceneRefusal {
  /** Where it is: the layer and the property. */
  where: string;
  /** The property's name. */
  property: string;
  /** What it measures now. */
  size: number | string;
  /** What the channel takes. */
  limit: number | string;
  /** What to do about it. */
  fix: string;
  /** What the two are counted in, when it is not characters (bytes, for the whole scene). */
  unit?: string;
}

/** One layer of a scene, as the runtime reads it: its address and what it is drawn as. */
export interface GraphicSceneLayer {
  /** The layer's own address in the scene. */
  id: string;
  /** The place the layer has in the scene, as written. */
  index: number;
  /** The layer's picture: one entry of the runtime's own shape. */
  picture: Record<string, unknown>;
}

/** A scene, as the runtime reads it. */
export interface GraphicSceneRead {
  version: number;
  layers: GraphicSceneLayer[];
  /** The order the clip's entries are painted in, as written; null when the scene does not say (the gate refuses that). */
  paint: Record<string, unknown>[] | null;
  /** Whether every layer of the scene was read (the paint order counts in the layers as they are written). */
  whole: boolean;
  problems: string[];
  refusals: SceneRefusal[];
}

/** A refusal, made. */
export function refusal(
  where: string,
  property: string,
  size: number | string,
  limit: number | string,
  fix: string,
  unit?: string,
): SceneRefusal;

/** What a refusal says, in one line. */
export function refusalText(one: SceneRefusal): string;

/** The scene read from its text: only the version and each layer's picture. */
export function readGraphicScene(text: string): GraphicSceneRead;

/** The picture of a scene, as the runtime paints it. */
export function graphicScenePicture(scene: GraphicSceneRead | null | undefined): Record<string, unknown>[];

/**
 * Everything in a scene that does not fit into the channel — and, when `own` (the clip's own `overrides` list) is
 * given, everything in its paint order that does not account for that list.
 */
export function sceneRefusals(text: string, own?: unknown[]): SceneRefusal[];

/**
 * The list the runtime paints: the clip's own entries and the scene's pictures, in the order the scene says
 * (`{ layer: i }` is the picture of layer i, `{ keep: k }` the k-th entry of the clip's own list).
 */
export function graphicSceneList(
  scene: GraphicSceneRead | null | undefined,
  own?: unknown[],
): Record<string, unknown>[];

/** The scene of a clip, from the clip's attributes. */
export function readGraphicSceneAttr(
  attrs: Record<string, unknown> | undefined,
): { scene: GraphicSceneRead | null; problems: string[] };

/** The attributes a clip carries its scene by. */
export function graphicSceneAttr(text: string): Record<string, string>;
