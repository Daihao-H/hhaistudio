/**
 * M4-5: the words of a layer — its typeface, its spacing, its direction, and how it is set.
 *
 * A layer's text in the old structure was whatever the page's own CSS said of it: the words, and a handful of
 * declarations the person had changed. The scene model holds them as **the layer's own properties** — the type, the
 * spacing, the baseline, the direction, and whether the words are set as points (each line on its own, the text
 * does not reflow) or as a paragraph (it reflows in the layer's box).
 *
 * **A property that is not stated stays unstated.** The page's own CSS still draws the layer, so an old text layer
 * that said nothing about its spacing keeps the page's spacing — reading a scene never invents a value, and writing
 * one back only writes what is there.
 *
 * Pure: no DOM, no React.
 */
import type { TextAlign, TextProps } from './scene.ts';
import { styleReader } from './appearance.ts';

const round = (n: number, digits = 2) => {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
};

/** A length in px from a CSS value (`24px`, `0`, a bare number), or undefined. */
const pxOf = (v: string | number | undefined): number | undefined => {
  if (v == null) return undefined;
  const m = /^(-?\d+(?:\.\d+)?|-?\.\d+)(px)?$/.exec(String(v).trim());
  return m ? Number(m[1]) : undefined;
};

/** A number from a CSS value (`1.5`, `150%` → 1.5, `normal` → undefined). */
const numberOf = (v: string | undefined): number | undefined => {
  if (v == null) return undefined;
  const s = v.trim();
  if (s === 'normal' || s === 'auto' || !s) return undefined;
  const m = /^(-?\d+(?:\.\d+)?|-?\.\d+)(px|%)?$/.exec(s);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return undefined;
  return m[2] === '%' ? n / 100 : n;
};

const ALIGNMENTS: readonly TextAlign[] = ['left', 'center', 'right'];

/** The alignments a layer's words can take. */
export const TEXT_ALIGNS: readonly TextAlign[] = ALIGNMENTS;

/**
 * What a text layer gets when it says nothing: the defaults of the old structure. They are written only when a
 * value is actually changed — an untouched layer keeps the page's own look.
 */
export const TEXT_DEFAULTS: Readonly<Required<Pick<TextProps, 'align' | 'wrap' | 'vertical'>>> = Object.freeze({
  align: 'left' as TextAlign,
  wrap: 'paragraph' as 'point' | 'paragraph',
  vertical: false,
});

/**
 * The style properties the words own — the ones the text is read out of. A style property that is not in this list is
 * not the model's business: it is kept as it was (the layer's `extra`), so reading a layer and writing it back does
 * not lose it.
 */
export const TEXT_KEYS: readonly string[] = [
  'fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight', 'verticalAlign', 'textAlign',
  'whiteSpace', 'writingMode', 'color',
];

/**
 * The words of a layer, read from the CSS it holds: the text itself, and only the properties that are stated.
 *
 * `content` is what the words are — the page's own, or the ones a person wrote over them.
 */
export function textPropsOf(
  style: Record<string, string | number> | undefined,
  content: string,
): TextProps {
  const read = styleReader(style);
  const props: TextProps = { content };
  const fontFamily = read('font-family');
  if (fontFamily) props.fontFamily = fontFamily;
  const fontSize = pxOf(read('font-size'));
  if (fontSize != null) props.fontSize = fontSize;
  const fontWeight = numberOf(read('font-weight'));
  if (fontWeight != null) props.fontWeight = fontWeight;
  const letterSpacing = pxOf(read('letter-spacing'));
  if (letterSpacing != null) props.letterSpacing = letterSpacing;
  const lineHeight = numberOf(read('line-height'));
  if (lineHeight != null) props.lineHeight = lineHeight;
  const baselineShift = pxOf(read('vertical-align'));
  if (baselineShift != null) props.baselineShift = baselineShift;
  const align = read('text-align');
  if (align && ALIGNMENTS.includes(align as TextAlign)) props.align = align as TextAlign;
  const whiteSpace = read('white-space');
  if (whiteSpace === 'pre') props.wrap = 'point';
  else if (whiteSpace === 'pre-wrap' || whiteSpace === 'pre-line') props.wrap = 'paragraph';
  const writingMode = read('writing-mode');
  if (writingMode && writingMode.startsWith('vertical')) props.vertical = true;
  const color = read('color');
  if (color) props.color = color;
  return props;
}

/** The CSS of a text property, as a declaration; null when the property is not stated. */
function declaration(prop: string, value: string): { prop: string; value: string } {
  return { prop, value };
}

/**
 * The CSS a layer's words draw: only what the text says, in a fixed order, so a layer read and written back is
 * the same layer.
 */
export function textCss(props: TextProps): { prop: string; value: string }[] {
  const out: { prop: string; value: string }[] = [];
  if (props.fontFamily) out.push(declaration('fontFamily', props.fontFamily));
  if (props.fontSize != null) out.push(declaration('fontSize', `${round(props.fontSize, 2)}px`));
  if (props.fontWeight != null) out.push(declaration('fontWeight', String(round(props.fontWeight, 2))));
  if (props.letterSpacing != null) out.push(declaration('letterSpacing', `${round(props.letterSpacing, 2)}px`));
  if (props.lineHeight != null) out.push(declaration('lineHeight', String(round(props.lineHeight, 3))));
  if (props.baselineShift != null) out.push(declaration('verticalAlign', `${round(props.baselineShift, 2)}px`));
  if (props.align) out.push(declaration('textAlign', props.align));
  if (props.wrap) out.push(declaration('whiteSpace', props.wrap === 'point' ? 'pre' : 'pre-wrap'));
  if (props.vertical) out.push(declaration('writingMode', 'vertical-rl'));
  if (props.color) out.push(declaration('color', props.color));
  return out;
}

/** The CSS of the words as a style record the overrides write (camelCase keys, as the runtime expects). */
export function textStyle(props: TextProps): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of textCss(props)) out[d.prop] = d.value;
  return out;
}

/**
 * The old structure's text, read into the scene model: the words, and the properties the layer's own CSS stated.
 * **Nothing is invented** — a layer that said nothing about its spacing keeps nothing about it, so the page's own
 * spacing still draws it.
 */
export function upgradeText(old: { text?: string; style?: Record<string, string | number> }): TextProps | undefined {
  const content = typeof old.text === 'string' ? old.text : '';
  if (!content && !old.style) return undefined;
  return textPropsOf(old.style, content);
}

/**
 * The text of a layer with the old structure's defaults filled in: what the page says stays, and what it does not
 * say takes the default the old structure used — so a layer that was read and written back is not quietly changed.
 */
export function withTextDefaults(props: TextProps): TextProps {
  return {
    ...props,
    align: props.align ?? TEXT_DEFAULTS.align,
    wrap: props.wrap ?? TEXT_DEFAULTS.wrap,
    vertical: props.vertical ?? TEXT_DEFAULTS.vertical,
  };
}
