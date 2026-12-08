/**
 * M4-4: a layer's look as an ordered list — its strokes and its shadows, each with its own switch.
 *
 * The old structure wrote **one** stroke and **one** shadow into a layer's CSS (`outline`, `text-shadow`): a layer
 * with two strokes had nowhere to put the second one. Here the look is a list. The order is the order the entries
 * are drawn: the first stroke is the one on the glyph, the later ones outside it; the first shadow is the outermost,
 * because CSS draws a filter chain from left to right.
 *
 * One list compiles to two things, and they are compiled **from the same plan**, so they cannot disagree:
 *   - the **preview**: the declarations the painter puts on the element;
 *   - the **export**: the steps the export writes into the page (the export of a page clip is the page rendered by
 *     a browser, so what the preview writes is what the export draws — in the same order).
 *
 * Pure: no DOM, no React.
 */
import { PLACED_STROKE_DEFAULT, SHADOW_DEFAULT, placedStrokeOf } from '../clip-look.ts';
import { STYLE_VALUE_MAX } from './layers.ts';
import type { GraphicAppearance, GraphicShadow, GraphicStroke } from './scene.ts';

/** What kind of element a layer is: the CSS that draws a stroke differs between words and a shape. */
export type AppearanceKind = 'text' | 'shape';

/**
 * The capacity a look is compiled for (M5).
 *
 * **How long a style value may be** is the document's own limit, and it is not the same in every channel: the old
 * `overrides` channel takes 2000 characters, the scene channel (M5) takes 16384 — a text mask is an SVG of the words
 * as a data URL, and 2000 characters of it is about 1500 characters of words.
 *
 * The capacity is a parameter, not a constant, so the preview, the export and the write-back all compile the same look
 * **for the channel it is written into**.
 */
export interface AppearanceLimits {
  /** The longest a style value may be. */
  value: number;
}

/** The old channel's capacity: a style's value may be at most 2000 characters (`film-doc.mjs`). */
export const LEGACY_APPEARANCE_LIMITS: AppearanceLimits = Object.freeze({ value: STYLE_VALUE_MAX });

/** One entry of the look, as it is drawn: which entry it is, and the CSS it draws. */
export interface AppearanceStep {
  /** Which array of the look the step draws. */
  kind: 'stroke' | 'shadow';
  /** Its place in that array. */
  index: number;
  /** The CSS the step draws: a declaration for a stroke, a filter function for a shadow. */
  css: string;
}

/** A declaration the painter puts on the element. */
export interface AppearanceDeclaration {
  prop: string;
  value: string;
}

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

/** The top-level words of a value (a colour's own brackets kept whole). */
function words(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** A style record's own reader: the property as CSS writes it, the record's own key as the overrides write it. */
export function styleReader(style: Record<string, string | number> | undefined): (prop: string) => string | undefined {
  const record = style ?? {};
  return (prop: string) => {
    const camel = prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    const value = record[prop] ?? record[camel] ?? record[camel.charAt(0).toUpperCase() + camel.slice(1)];
    return value == null ? undefined : String(value);
  };
}

/** One `drop-shadow()`'s arguments read (lengths in px, the colour before or after them); null when not readable. */
function shadowArgs(args: string): GraphicShadow | null {
  const lengths: number[] = [];
  const color: string[] = [];
  for (const w of words(args)) {
    const n = pxOf(w);
    if (n != null) lengths.push(n);
    else color.push(w);
  }
  if (lengths.length < 2 || lengths.length > 3 || color.length > 1) return null;
  return { x: lengths[0]!, y: lengths[1]!, blur: lengths[2] ?? 0, color: color[0] ?? 'currentcolor' };
}

/** The `drop-shadow()`s of a filter chain, in order. */
export function shadowsOfFilter(filter: string | undefined): GraphicShadow[] {
  const s = (filter ?? '').trim();
  if (!s || s === 'none') return [];
  const out: GraphicShadow[] = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i]!)) i += 1;
    if (i >= s.length) break;
    const m = /^([a-z-]+)\(/i.exec(s.slice(i));
    if (!m) break;
    let depth = 0;
    let j = i + m[1]!.length;
    for (; j < s.length; j += 1) {
      if (s[j] === '(') depth += 1;
      else if (s[j] === ')') { depth -= 1; if (depth === 0) break; }
    }
    if (depth !== 0) break;
    if (m[1]!.toLowerCase() === 'drop-shadow') {
      const shadow = shadowArgs(s.slice(i + m[1]!.length + 1, j).trim());
      if (shadow) out.push(shadow);
    }
    i = j + 1;
  }
  return out;
}

/** The shadows of a `text-shadow` / `box-shadow` list, in order (an inset shadow is not a drop shadow). */
export function shadowsOfList(list: string | undefined): GraphicShadow[] {
  const s = (list ?? '').trim();
  if (!s || s === 'none') return [];
  const out: GraphicShadow[] = [];
  for (const part of s.split(',')) {
    const one = part.trim();
    if (!one || /\binset\b/i.test(one)) continue;
    const shadow = shadowArgs(one);
    if (shadow) out.push(shadow);
  }
  return out;
}

/**
 * The stroke of a text element (`-webkit-text-stroke`), read as a stroke of the look.
 *
 * **This property has no line type of its own** — its syntax is a width and a colour (`<length> || <colour>`), so it
 * is read by that syntax and not by the border shorthand's reader (`clip-look.ts`'s `strokeOf`, which wants the style
 * keyword a border carries). A value that does not fit the syntax is not read at all: the property then stays where
 * it was, in the layer's own CSS.
 */
function textStrokeOf(read: (prop: string) => string | undefined): GraphicStroke | null {
  const raw = read('-webkit-text-stroke');
  if (!raw) return null;
  const lengths: number[] = [];
  const color: string[] = [];
  for (const w of words(raw)) {
    const n = pxOf(w);
    if (n != null) lengths.push(n);
    else color.push(w);
  }
  if (!lengths.length || color.length > 1) return null;
  return { width: lengths[0]!, style: 'solid', color: color[0] ?? 'currentcolor', position: 'center' };
}

/**
 * The look the old structure holds: the strokes and the shadows a layer's own CSS says.
 *
 * The old CSS had room for one stroke of its own (`outline`, `border`, or a text stroke) and for shadows in a
 * filter chain or a shadow list — so a layer read here has at most one stroke, and as many shadows as its CSS
 * lists. A layer with more strokes than that is one this repository has never written.
 *
 * **The stroke is read the house way** (`clip-look.ts`'s `placedStrokeOf`): the line type is kept (`dashed`,
 * `dotted`), and a stroke that came from a `border` says so (`border: true`) — the house writes a changed border as
 * an outline (see `placedStrokeCss`), and this model does the same: the border's stroke is drawn in the channel this
 * model's own strokes are drawn in (an outline on a shape, a stroke on the glyph of a text).
 *
 * **Which properties were read** comes back as well (`took`): a property the look did not take is not the model's
 * business — it is kept as it was (the layer's `extra`), so reading a layer and writing it back does not lose it.
 */
export function appearanceOf(style: Record<string, string | number> | undefined): {
  strokes: GraphicStroke[];
  shadows: GraphicShadow[];
  took: string[];
} {
  const read = styleReader(style);
  const took: string[] = [];
  const strokes: GraphicStroke[] = [];
  const text = textStrokeOf(read);
  if (text) {
    strokes.push({ ...text, channel: 'text' });
    took.push('WebkitTextStroke');
  }
  const placed = placedStrokeOf(read);
  if (placed) {
    /* the channel the stroke was read from is remembered (M5, Q-M4-①): a border is drawn as a border again, an outline
       as an outline — swapping them changes the picture (a border is part of the box, an outline is not) */
    strokes.push({ ...placed, channel: placed.border ? 'border' : 'outline' });
    took.push(placed.border ? 'border' : 'outline');
  }
  const filter = shadowsOfFilter(read('filter'));
  const textShadow = shadowsOfList(read('text-shadow'));
  const boxShadow = shadowsOfList(read('box-shadow'));
  if (filter.length) took.push('filter');
  if (textShadow.length) took.push('textShadow');
  if (boxShadow.length) took.push('boxShadow');
  /* the channel each shadow was read from is remembered too: a shadow of a filter chain is drawn after the alpha, a
     shadow of a `text-shadow` per glyph, a shadow of a `box-shadow` behind the box */
  const shadows = [
    ...filter.map((shadow) => ({ ...shadow, channel: 'filter' as const })),
    ...textShadow.map((shadow) => ({ ...shadow, channel: 'textShadow' as const })),
    ...boxShadow.map((shadow) => ({ ...shadow, channel: 'boxShadow' as const })),
  ];
  return { strokes, shadows, took };
}

/** The look of a layer with nothing in it: no fill, no stroke, no shadow. */
export const EMPTY_APPEARANCE: GraphicAppearance = { strokes: [], shadows: [] };

/** A new stroke, with the defaults of the old one. */
export const newStroke = (overrides: Partial<GraphicStroke> = {}): GraphicStroke => ({ ...PLACED_STROKE_DEFAULT, ...overrides });

/** A new shadow, with the defaults of the old one. */
export const newShadow = (overrides: Partial<GraphicShadow> = {}): GraphicShadow => ({ ...SHADOW_DEFAULT, ...overrides });

/** The list with one more stroke at the end. */
export function addStroke(appearance: GraphicAppearance, stroke: GraphicStroke): GraphicAppearance {
  return { ...appearance, strokes: [...appearance.strokes, stroke] };
}

/** The list with one more shadow at the end. */
export function addShadow(appearance: GraphicAppearance, shadow: GraphicShadow): GraphicAppearance {
  return { ...appearance, shadows: [...appearance.shadows, shadow] };
}

/** The list without that stroke (an index out of the list changes nothing). */
export function removeStroke(appearance: GraphicAppearance, index: number): GraphicAppearance {
  if (index < 0 || index >= appearance.strokes.length) return appearance;
  return { ...appearance, strokes: appearance.strokes.filter((_, i) => i !== index) };
}

/** The list without that shadow (an index out of the list changes nothing). */
export function removeShadow(appearance: GraphicAppearance, index: number): GraphicAppearance {
  if (index < 0 || index >= appearance.shadows.length) return appearance;
  return { ...appearance, shadows: appearance.shadows.filter((_, i) => i !== index) };
}

/** The list with that stroke moved (an index out of the list changes nothing). */
export function moveStroke(appearance: GraphicAppearance, from: number, to: number): GraphicAppearance {
  const strokes = appearance.strokes;
  if (from < 0 || from >= strokes.length) return appearance;
  const at = Math.max(0, Math.min(strokes.length - 1, to));
  const rest = strokes.filter((_, i) => i !== from);
  rest.splice(at, 0, strokes[from]!);
  return { ...appearance, strokes: rest };
}

/** The list with that shadow moved (an index out of the list changes nothing). */
export function moveShadow(appearance: GraphicAppearance, from: number, to: number): GraphicAppearance {
  const shadows = appearance.shadows;
  if (from < 0 || from >= shadows.length) return appearance;
  const at = Math.max(0, Math.min(shadows.length - 1, to));
  const rest = shadows.filter((_, i) => i !== from);
  rest.splice(at, 0, shadows[from]!);
  return { ...appearance, shadows: rest };
}

/** The list with that stroke switched on or off (it stays in the list, drawn as nothing when it is off). */
export function toggleStroke(appearance: GraphicAppearance, index: number, on?: boolean): GraphicAppearance {
  if (index < 0 || index >= appearance.strokes.length) return appearance;
  const strokes = appearance.strokes.map((s, i) => (i === index ? { ...s, enabled: on ?? !drawn(s) } : s));
  return { ...appearance, strokes };
}

/** The list with that shadow switched on or off (it stays in the list, drawn as nothing when it is off). */
export function toggleShadow(appearance: GraphicAppearance, index: number, on?: boolean): GraphicAppearance {
  if (index < 0 || index >= appearance.shadows.length) return appearance;
  const shadows = appearance.shadows.map((s, i) => (i === index ? { ...s, enabled: on ?? !drawn(s) } : s));
  return { ...appearance, shadows };
}

/** A stroke that is drawn (a stroke that is switched off is kept, not drawn). */
function drawn<T extends { enabled?: boolean }>(entry: T): boolean {
  return entry.enabled !== false;
}

/**
 * A colour that may be written into a declaration.
 *
 * The look's colours go into the CSS as they are (`outline: 2px solid #ff0000`), and the CSS is read back by splitting
 * it on `; ` — so a colour that carries a `;` would split the declaration and put a property of its own into the
 * document (a `background: url(…)` the page would load). A colour that is not text at all would write the word
 * `undefined` into the document.
 *
 * The colours the house uses are text (`#rrggbb`, `#rrggbbaa`, `rgb(…)`, a named colour, `currentcolor`, `var(…)`), so
 * only the characters that could end the declaration or start another one are refused.
 */
function colourOk(colour: unknown): colour is string {
  return typeof colour === 'string' && colour.length > 0 && !/[;{}<>\r\n]|\/\*|\*\//.test(colour);
}

/**
 * The CSS a stroke draws: the first stroke that is **drawn** is the element's own, the later ones are rings around it.
 *
 * The keys are the ones the runtime writes them as: **camelCase**, because the document gate only accepts a property
 * in camelCase or a custom property (`film-doc.mjs`'s `STYLE_KEY`) — a key with a hyphen in it (`paint-order`) would
 * make the whole `film.html` unreadable. The runtime turns camelCase back into the CSS spelling when it paints
 * (`src/overrides.mjs`), so the picture is the same either way.
 *
 * **A stroke is drawn in the channel it was read from** (M5, Q-M4-①): a `border` as a border, an `outline` as an
 * outline, the stroke of the words as `-webkit-text-stroke`. Only a stroke the model made itself (no channel) follows
 * the rule of the first one drawn — the layer's own stroke, the later ones rings around it.
 *
 * **A stroke whose colour cannot be written draws nothing**: an empty CSS, which the plan leaves out.
 */
function strokeCss(stroke: GraphicStroke, kind: AppearanceKind, first: boolean): string {
  if (!colourOk(stroke.color)) return '';
  const w = round(Math.max(0, stroke.width), 1);
  const style = stroke.style ?? 'solid';
  /* the channel it was read from: the stroke is drawn there again, so the picture does not change */
  if (stroke.channel === 'text') return `WebkitTextStroke: ${w}px ${stroke.color}; paintOrder: stroke fill`;
  if (stroke.channel === 'border') return `border: ${w}px ${style} ${stroke.color}`;
  if (stroke.channel === 'outline') return outlineCss(stroke, w, style);
  if (kind === 'text') {
    if (first) return `WebkitTextStroke: ${w}px ${stroke.color}; paintOrder: stroke fill`;
    /* a ring around the words: the same words drawn eight ways, the fill on top.
       **Every shadow carries the colour of the ring**: a shadow in a list is one shadow of its own, and a shadow
       without a colour is drawn in the text's own colour (`currentcolor`) — so a colour written only at the end of the
       list would draw seven of the eight shadows in the fill's colour instead of the ring's. */
    const r = round(w, 1);
    const ring = [
      `${r}px 0`, `-${r}px 0`, `0 ${r}px`, `0 -${r}px`,
      `${r}px ${r}px`, `-${r}px ${r}px`, `${r}px -${r}px`, `-${r}px -${r}px`,
    ].map((offset) => `${offset} ${stroke.color}`).join(', ');
    return `textShadow: ${ring}`;
  }
  if (first) return outlineCss(stroke, w, style);
  return `boxShadow: 0 0 0 ${w}px ${stroke.color}`;
}

/** The CSS an element's own stroke is drawn as: an outline, and where it lies against the edge. */
function outlineCss(stroke: GraphicStroke, w: number, style: string): string {
  const off = stroke.position === 'inside' ? -w : stroke.position === 'center' ? -w / 2 : 0;
  return `outline: ${w}px ${style} ${stroke.color}; outlineOffset: ${round(off, 1)}px`;
}

/**
 * The CSS a shadow draws, and the property it is drawn in.
 *
 * **A shadow is drawn in the channel it was read from** (M5, Q-M4-①): a shadow of a filter chain as a
 * `drop-shadow(…)` of the chain, a shadow of a `text-shadow` as an item of that list, a shadow of a `box-shadow` as an
 * item of that list. A shadow the model made itself (no channel) is drawn as a shadow of a filter chain.
 *
 * **A shadow whose colour cannot be written draws nothing**: no CSS, which the plan leaves out.
 */
function shadowCss(shadow: GraphicShadow): { prop: string; value: string } | null {
  if (!colourOk(shadow.color)) return null;
  const x = round(shadow.x, 1);
  const y = round(shadow.y, 1);
  const blur = round(Math.max(0, shadow.blur), 1);
  const channel = shadow.channel ?? 'filter';
  if (channel === 'textShadow') return { prop: 'textShadow', value: `${x}px ${y}px ${blur}px ${shadow.color}` };
  if (channel === 'boxShadow') return { prop: 'boxShadow', value: `${x}px ${y}px ${blur}px ${shadow.color}` };
  return { prop: 'filter', value: `drop-shadow(${x}px ${y}px ${blur}px ${shadow.color})` };
}

/**
 * The plan: the entries of the look in the order they are drawn, each with the CSS it draws.
 *
 * Both the preview and the export are compiled from this one plan, so their order cannot drift apart.
 *
 * **The first stroke that is drawn is the one on the glyph** — not the one at the head of the array: a stroke that is
 * switched off stays in the list (it can be switched on again) but is drawn as nothing, so the stroke drawn after it
 * is the one on the glyph.
 *
 * **A plan holds only what the document can hold**: the rings of a look share one property, and a style's value may
 * be at most `STYLE_VALUE_MAX` characters (`film-doc.mjs`'s own limit), so an entry that does not fit is not in the
 * plan. The preview, the export and the write-back are compiled from the same plan, so they draw the same rings — and
 * none of them writes a value the document would refuse.
 */
export function appearancePlan(appearance: GraphicAppearance, kind: AppearanceKind = 'shape', limits: AppearanceLimits = LEGACY_APPEARANCE_LIMITS): AppearanceStep[] {
  return compile(appearance, kind, limits).steps;
}

/**
 * The declarations the painter puts on the element: the strokes in order, and the shadows as one filter chain
 * (CSS draws a filter chain from left to right, so the first shadow in the array is the outermost).
 *
 * **Two entries of the look can draw the same property** — every ring around a shape is a `box-shadow`, every ring
 * around words is a `text-shadow` — and a CSS property holds **one** value, so the entries are **joined into one
 * list** in the plan's order instead of the later one replacing the earlier one (which would silently lose every
 * ring between the first and the last). CSS paints the **first** item of a shadow list on top, and the rings are
 * concentric, so the earlier (inner) ring stays visible under the later (outer) one. A shadow that was read from
 * that channel is in the same list (M5, Q-M4-①): the ring and the shadow are both drawn, the ring on top.
 */
export function appearanceCss(appearance: GraphicAppearance, kind: AppearanceKind = 'shape', limits: AppearanceLimits = LEGACY_APPEARANCE_LIMITS): AppearanceDeclaration[] {
  return compile(appearance, kind, limits).declarations;
}

/** The separator between the entries that share one property (a CSS property holds one value). */
const JOIN = ', ';

/**
 * The compiled look: the steps that are drawn, and the declarations they draw.
 *
 * **The preview, the export and the write-back are all compiled from this**, so they cannot disagree — neither about
 * the order of the entries nor about how many of them are drawn.
 *
 * **The entries that share a property are joined into one value** (the rings of a shape are one `box-shadow`, the
 * rings of words one `text-shadow`, the shadows of a filter chain one chain), and the joined value has to fit into the
 * document: a style's value may be at most `limits.value` characters. The entries are joined **as far as they fit**: an
 * entry that does not fit is not drawn — and it does not take the entries after it with it, a shorter one may still
 * fit — so the picture is the same in the preview, in the export and in the written document, and the written document
 * always opens.
 *
 * **A shadow is drawn in its own channel** (M5, Q-M4-①): the shadows of a filter chain are one `filter`, the shadows
 * of a `text-shadow` one `text-shadow`, the shadows of a `box-shadow` one `box-shadow` — each list joined with a comma,
 * the filter chain with a space.
 */
function compile(appearance: GraphicAppearance, kind: AppearanceKind, limits: AppearanceLimits): {
  steps: AppearanceStep[];
  declarations: AppearanceDeclaration[];
  /** the strokes and the shadows that were not drawn because they did not fit into the document */
  left: { strokes: number; shadows: number };
  /** the strokes and the shadows that were not drawn because their colour cannot be written */
  badColour: number;
} {
  const steps: AppearanceStep[] = [];
  /* the value each property holds at the moment, and how long it is */
  const values = new Map<string, { value: string; length: number }>();
  /* the separator between the entries that share one property: a filter chain is joined by a space, a shadow list by a comma */
  const separatorOf = (prop: string) => (prop === 'filter' ? ' ' : JOIN);
  const join = (prop: string, value: string) => {
    const at = values.get(prop);
    if (!at) return { value, length: value.length };
    const separator = separatorOf(prop);
    return { value: `${at.value}${separator}${value}`, length: at.length + separator.length + value.length };
  };
  let drawnStrokes = 0;
  let leftStrokes = 0;
  let leftShadows = 0;
  let badColour = 0;

  for (let index = 0; index < appearance.strokes.length; index += 1) {
    const stroke = appearance.strokes[index]!;
    if (!drawn(stroke)) continue;
    const first = drawnStrokes === 0;
    const css = strokeCss(stroke, kind, first);
    /* a stroke whose colour cannot be written draws nothing */
    if (!css) { badColour += 1; continue; }
    const parts = declarationsOf(css);
    /* the stroke is drawn only if every property it writes fits into the document */
    let fits = true;
    for (const part of parts) {
      if (join(part.prop, part.value).length > limits.value) { fits = false; break; }
    }
    /* a stroke that does not fit is not drawn — and it does not take the ones after it with it: the next stroke may
       be shorter, and it is drawn when it fits. The first stroke that is drawn is the element's own, so a stroke that
       does not fit in that place lets the next one take it */
    if (!fits) { leftStrokes += 1; continue; }
    for (const part of parts) values.set(part.prop, join(part.prop, part.value));
    steps.push({ kind: 'stroke', index, css });
    drawnStrokes += 1;
  }

  for (let index = 0; index < appearance.shadows.length; index += 1) {
    const shadow = appearance.shadows[index]!;
    if (!drawn(shadow)) continue;
    const css = shadowCss(shadow);
    /* a shadow whose colour cannot be written draws nothing */
    if (!css) { badColour += 1; continue; }
    const joined = join(css.prop, css.value);
    /* a shadow that does not fit is not drawn, and it does not take the ones after it with it */
    if (joined.length > limits.value) { leftShadows += 1; continue; }
    values.set(css.prop, joined);
    steps.push({ kind: 'shadow', index, css: `${css.prop}: ${css.value}` });
  }

  /* the declarations: every property the look writes, in the order it was first written — and each holds the value the
     entries that share it were joined into. A ring and a shadow of one channel share the property (a `box-shadow` ring
     around a shape and the shape's own `box-shadow` shadow), and both are in the value: what the model holds is what
     the element is given, and nothing the model holds is left out because another entry wrote the same property. */
  const declarations: AppearanceDeclaration[] = [...values].map(([prop, value]) => ({ prop, value: value.value }));
  return { steps, declarations, left: { strokes: leftStrokes, shadows: leftShadows }, badColour };
}

/**
 * Why some of the look was not drawn: the entries that do not fit into the document, and the entries whose colour
 * cannot be written.
 *
 * The rings of a look share one property, and a style's value may be at most `limits.value` characters (the old
 * channel's 2000, the scene channel's 16384), so a look with many rings has more rings than the document can hold: the
 * ones that do not fit are not drawn — in the preview, in the export and in the write-back alike. A colour that cannot
 * be written into a declaration (one that carries a `;`, or one that is not text at all) is not drawn either.
 */
export function appearanceNotes(appearance: GraphicAppearance, kind: AppearanceKind = 'shape', limits: AppearanceLimits = LEGACY_APPEARANCE_LIMITS): string[] {
  const plan = compile(appearance, kind, limits);
  const notes: string[] = [];
  if (plan.left.strokes) {
    notes.push(`The look has strokes that do not fit into the document (a style's value may be at most ${limits.value} characters): ${plan.left.strokes} of them are not drawn.`);
  }
  if (plan.left.shadows) {
    notes.push(`The look has shadows that do not fit into the document (a style's value may be at most ${limits.value} characters): ${plan.left.shadows} of them are not drawn.`);
  }
  if (plan.badColour) {
    notes.push(`The look has ${plan.badColour} entries whose colour cannot be written into the document: they are not drawn.`);
  }
  return notes;
}

/**
 * The declarations one step draws: the property and what it is set to.
 *
 * The step is written as CSS (`prop: value; prop: value`), and what comes back is what the runtime writes into an
 * element's style — the property in the spelling the runtime uses (camelCase), the value as it was written.
 */
function declarationsOf(css: string): { prop: string; value: string }[] {
  const out: { prop: string; value: string }[] = [];
  for (const part of css.split('; ')) {
    const at = part.indexOf(':');
    if (at < 0) continue;
    out.push({ prop: part.slice(0, at).trim(), value: part.slice(at + 1).trim() });
  }
  return out;
}

/**
 * The steps the export writes, in the order they are drawn — the same plan the preview is compiled from.
 *
 * A page clip is exported by rendering the page in a browser, so the export writes the same CSS the preview does;
 * the steps are kept apart so a clip exported by ffmpeg can take the same order as filter steps.
 *
 * **The plan holds only the steps that fit into the document** (the rings of a look share one property, and a
 * style's value may be at most `STYLE_VALUE_MAX` characters), so the export draws the same rings as the preview and
 * as the written document.
 * **A step is the CSS its own entry draws**: steps that write the same property (a ring and a shadow of one channel)
 * are not joined here — the declarations are — so steps put onto one element one after another have to be joined the
 * way `appearanceCss` joins them, or the later step replaces the earlier one.
 */
export function exportSteps(appearance: GraphicAppearance, kind: AppearanceKind = 'shape', limits: AppearanceLimits = LEGACY_APPEARANCE_LIMITS): AppearanceStep[] {
  return appearancePlan(appearance, kind, limits);
}
