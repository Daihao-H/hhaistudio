/**
 * The graphic scene model (plan §4.5): layers, their appearance arrays and responsive constraints. Old web layers
 * are read into this shape by an adapter in M4; nothing here replaces or re-serializes the document format yet.
 *
 * Pure data and types: no DOM, no React.
 */
import type { Transform } from '../animation/types.ts';
import type { PlacedStroke, Shadow } from '../clip-look.ts';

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

/** One layer's look: one fill, any number of strokes and shadows, painted in array order. */
export interface GraphicAppearance {
  fill?: Fill;
  strokes: PlacedStroke[];
  shadows: Shadow[];
  background?: Background;
  textMask?: boolean;
}

export type PinEdge = 'top' | 'right' | 'bottom' | 'left' | 'center';

export interface GraphicResponsive {
  pinToLayerId?: string;
  pinEdges: PinEdge[];
  pinToClipTime: boolean;
}

/** A template parameter override on one instance; the template itself is never changed. */
export interface TemplateParamBinding {
  param: string;
  value: string | number | boolean;
}

export interface GraphicLayer {
  id: string;
  type: GraphicLayerType;
  name: string;
  visible: boolean;
  locked: boolean;
  transform: Transform;
  appearance: GraphicAppearance;
  text?: TextProps;
  responsive?: GraphicResponsive;
  templateBindings?: TemplateParamBinding[];
}

export interface GraphicScene {
  layers: GraphicLayer[];
}
