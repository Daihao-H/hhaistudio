/**
 * The graphic scene model (plan §4.5): layers, their appearance arrays and responsive constraints.
 *
 * A scene is **not** a new document format: it is what a page clip's layers look like when they are read into one
 * shape (M4-1, `graphics/upgrade.ts`), and it is written back as the CSS the runtime already honours
 * (`graphics/dom.ts`). The old structure — a page's own elements and the `overrides` a person made to them — stays
 * what it is on disk, so an old project opens exactly as it did, and what an agent writes in the old shape still
 * reads.
 *
 * Pure data and types: no DOM, no React.
 */
import type { Transform } from '../animation/types.ts';
import type { PlacedStroke, Shadow } from '../clip-look.ts';
import type { OverrideAnim } from '../film-overrides.ts';

export type GraphicLayerType = 'text' | 'shape' | 'image' | 'group';

export interface Fill {
  color: string;
  opacity?: number;
}

export interface Background {
  color: string;
  opacity?: number;
}

export type TextAlign = 'left' | 'center' | 'right';

export interface TextProps {
  content: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  letterSpacing?: number;
  lineHeight?: number;
  baselineShift?: number;
  align?: TextAlign;
  vertical?: boolean;
  wrap?: 'point' | 'paragraph';
  color?: string;
}

/** Where a layer lives in its page: the CSS selector of the element, and which match of it. */
export interface GraphicTarget {
  /** The CSS selector of the element in the page. */
  at: string;
  /** Which match of the selector, from 1; absent = every match. */
  n?: number;
}

/** One stroke of a layer's look: the stroke itself, and whether it is drawn. */
export interface GraphicStroke extends PlacedStroke {
  /** A stroke that is switched off is kept in the array but drawn as nothing (so it can be switched on again). */
  enabled?: boolean;
  /**
   * The channel the stroke was read from — the CSS it is drawn in (M5, Q-M4-①).
   *
   * **A stroke is drawn in the channel it came from.** A stroke read from a `border` is drawn as a `border` again (a
   * border is part of the box and an outline is not — swapping them changes the picture), a stroke read from an
   * `outline` is drawn as an outline, and the stroke of the words themselves (`-webkit-text-stroke`) as that.
   *
   * A stroke the model made itself has no channel: it is drawn as the layer's own stroke when it is the first one
   * drawn, and as a ring around it after that.
   */
  channel?: 'text' | 'outline' | 'border';
}

/** One shadow of a layer's look: the shadow itself, and whether it is drawn. */
export interface GraphicShadow extends Shadow {
  /** A shadow that is switched off is kept in the array but drawn as nothing. */
  enabled?: boolean;
  /**
   * The channel the shadow was read from — the CSS it is drawn in (M5, Q-M4-①).
   *
   * A shadow of a filter chain (`drop-shadow(…)`) is drawn as a filter again, a shadow of a `text-shadow` as a
   * `text-shadow`, a shadow of a `box-shadow` as a `box-shadow`: the three are drawn in different places (the first
   * after the alpha, the second per glyph, the third behind the box), so swapping them changes the picture.
   *
   * A shadow the model made itself has no channel: it is drawn as a shadow of a filter chain.
   */
  channel?: 'filter' | 'textShadow' | 'boxShadow';
}

/** One layer's look: one fill, any number of strokes and shadows, painted in array order. */
export interface GraphicAppearance {
  fill?: Fill;
  strokes: GraphicStroke[];
  shadows: GraphicShadow[];
  background?: Background;
  textMask?: boolean;
}

export type PinEdge = 'top' | 'right' | 'bottom' | 'left' | 'center';

export interface GraphicResponsive {
  pinToLayerId?: string;
  pinEdges: PinEdge[];
  pinToClipTime: boolean;
  /** The layer's own place in the clip's timeline (film ms from the clip's in-point); kept when the clip is trimmed. */
  clipTimeMs?: number;
}

/** A template parameter override on one instance; the template itself is never changed. */
export interface TemplateParamBinding {
  param: string;
  /** The value put in: words, a colour, a number, a pair (a place), or a switch. */
  value: string | number | boolean | readonly number[];
}

export interface GraphicLayer {
  /** The layer's own address in the scene: the page element's selector, with its match number. */
  id: string;
  /** Where the layer lives in its page — what a change is written to. */
  target?: GraphicTarget;
  type: GraphicLayerType;
  name: string;
  visible: boolean;
  locked: boolean;
  transform: Transform;
  appearance: GraphicAppearance;
  text?: TextProps;
  /** The picture the layer draws (the file put in its place), when it draws one. */
  resource?: string;
  /**
   * The CSS the layer carried that **the model does not own** — the properties it says nothing about (a rounded
   * corner, a letter spacing the words do not set). They are kept as they were, so a layer that is read and written
   * back is the same layer; the model's own properties are written over them.
   */
  extra?: Record<string, string | number>;
  /** A named style this layer borrows (M4-7): several layers can share one look by name. */
  styleRef?: string;
  responsive?: GraphicResponsive;
  templateBindings?: TemplateParamBinding[];
  /**
   * The animation of the element itself (M5, Q-M4-⑨): the channels it moves by, and the keys of each.
   *
   * **The model holds it now**, so a layer that is read and written back keeps its motion: before, the animation
   * lived only in the document's entry for the layer and the model did not know of it, so a layer that was read,
   * changed and written back lost its movement.
   */
  anim?: OverrideAnim;
  /**
   * The attributes of the element itself (M5, Q-M4-⑨): the ones that describe it (`class`, `aria-label`, `title`, a
   * `data-*` of its own), `null` meaning the attribute is taken off.
   *
   * **The name of the layer and the name of the look it wears are not here** — the model owns those two (`name` and
   * `styleRef`), and they are written onto the element as their own attributes.
   */
  attrs?: Record<string, string | null>;
}

export interface GraphicScene {
  /** The version of the shape the scene is written in (M4-1): what a file says it is. */
  version: number;
  /** The template this scene is an instance of, when it is one (M4-6). */
  templateId?: string;
  layers: GraphicLayer[];
}
