import type { FxFilterPart } from './model.ts';
import { snapWeight } from './hsl-select.ts';

type Rgb = readonly [number, number, number];

export type ColorKeyFilter = {
  key: Rgb;
  matrix: number[];
  alphaTable: readonly [number, number];
};

const NAMED_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
  `aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000
  blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00
  chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b
  darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgrey:a9a9a9 darkgreen:006400 darkkhaki:bdb76b
  darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a
  darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1
  darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff
  firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700
  goldenrod:daa520 gray:808080 grey:808080 green:008000 greenyellow:adff2f honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c
  indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd
  lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgrey:d3d3d3
  lightgreen:90ee90 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899
  lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff
  maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371
  mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970
  mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000
  olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98
  paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd
  powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513
  salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb
  slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c
  teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5
  yellow:ffff00 yellowgreen:9acd32 transparent:000000`.split(/\s+/).map((entry) => {
    const [name, hex] = entry.split(':');
    return [name, `#${hex}`];
  }),
);

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const percent = (value: number, fallback: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.min(100, value)) / 100 : fallback;
const CSS_NUMBER = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?';
const NUMBER_RE = new RegExp(`^(${CSS_NUMBER})(%)?$`, 'i');
const HUE_RE = new RegExp(`^(${CSS_NUMBER})(deg|grad|rad|turn)?$`, 'i');

type CssNumber = { value: number; percent: boolean };

function cssNumber(token: string): CssNumber | null {
  const match = NUMBER_RE.exec(token);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? { value, percent: Boolean(match[2]) } : null;
}

function cssChannel(token: string, scale: number): number | null {
  const number = cssNumber(token);
  return number ? clamp01(number.value / (number.percent ? 100 : scale)) : null;
}

function cssPercent(token: string): number | null {
  const number = cssNumber(token);
  return number?.percent ? clamp01(number.value / 100) : null;
}

function cssPercentOrNumber(token: string): number | null {
  const number = cssNumber(token);
  return number ? clamp01(number.value / 100) : null;
}

function cssLegacyRgb(tokens: string[]): Rgb | null {
  const numbers = tokens.map(cssNumber);
  if (numbers.some((number) => !number) || new Set(numbers.map((number) => number!.percent)).size !== 1) return null;
  const channels = tokens.map((token) => cssChannel(token, 255));
  return channels.every((channel) => channel !== null) ? channels as unknown as Rgb : null;
}

function cssAlpha(token: string): boolean {
  return cssChannel(token, 1) !== null;
}

function cssHue(token: string): number | null {
  const match = HUE_RE.exec(token);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const unit = (match[2] ?? 'deg').toLowerCase();
  const degrees = unit === 'deg' ? value : unit === 'grad' ? value * 0.9 : unit === 'rad' ? value * 180 / Math.PI : value * 360;
  return ((degrees % 360) + 360) % 360;
}

function hexRgb(text: string): Rgb | null {
  const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}(?:[0-9a-f]{2})?)$/i.exec(text);
  if (!match) return null;
  const digits = match[1]!;
  const full = digits.length <= 4
    ? [...digits.slice(0, 3)].map((digit) => digit + digit).join('')
    : digits.slice(0, 6);
  return [
    parseInt(full.slice(0, 2), 16) / 255,
    parseInt(full.slice(2, 4), 16) / 255,
    parseInt(full.slice(4, 6), 16) / 255,
  ];
}

function hslRgb(hue: number, saturation: number, lightness: number): Rgb {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = hue / 60;
  const secondary = chroma * (1 - Math.abs(sector % 2 - 1));
  const offset = lightness - chroma / 2;
  const rgb: Rgb = sector < 1 ? [chroma, secondary, 0]
    : sector < 2 ? [secondary, chroma, 0]
      : sector < 3 ? [0, chroma, secondary]
        : sector < 4 ? [0, secondary, chroma]
          : sector < 5 ? [secondary, 0, chroma]
            : [chroma, 0, secondary];
  return rgb.map((value) => clamp01(value + offset)) as unknown as Rgb;
}

function functionArgs(body: string): { tokens: string[]; alpha?: string } | null {
  const slash = body.split('/');
  if (slash.length > 2 || slash.some((part) => !part.trim())) return null;
  const head = slash[0]!.trim();
  const comma = head.includes(',');
  if (comma && slash.length === 2) return null;
  const tokens = (comma ? head.split(',') : head.split(/\s+/)).map((token) => token.trim());
  if (!tokens[0] || tokens.some((token) => !token)) return null;
  return { tokens, ...(slash[1] ? { alpha: slash[1]!.trim() } : {}) };
}

function parseColor(value: string): Rgb | null {
  const text = value.trim().toLowerCase();
  const hex = hexRgb(text);
  if (hex) return hex;
  const named = NAMED_KEYS[text];
  if (named) return hexRgb(named);
  const fn = /^([a-z]+)\(([\s\S]*)\)$/.exec(text);
  if (!fn) return null;
  const name = fn[1]!;
  const args = functionArgs(fn[2]!);
  if (!args) return null;
  const { tokens, alpha } = args;
  if (alpha !== undefined && !cssAlpha(alpha)) return null;

  if (name === 'rgb' || name === 'rgba') {
    const legacyAlpha = tokens.length === 4 && fn[2]!.includes(',') ? tokens.pop() : undefined;
    const legacy = fn[2]!.includes(',');
    if ((legacyAlpha !== undefined && !cssAlpha(legacyAlpha)) || tokens.length !== 3) return null;
    if (legacy) return cssLegacyRgb(tokens);
    const [red, green, blue] = [cssChannel(tokens[0]!, 255), cssChannel(tokens[1]!, 255), cssChannel(tokens[2]!, 255)] as const;
    return red === null || green === null || blue === null ? null : [red, green, blue];
  }
  if (name === 'color' && tokens[0]?.toLowerCase() === 'srgb') {
    if (fn[2]!.includes(',') || tokens.length !== 4) return null;
    const [red, green, blue] = [cssChannel(tokens[1]!, 1), cssChannel(tokens[2]!, 1), cssChannel(tokens[3]!, 1)] as const;
    return red === null || green === null || blue === null ? null : [red, green, blue];
  }
  if (name === 'hsl' || name === 'hsla' || name === 'hwb') {
    if (name === 'hwb' && fn[2]!.includes(',')) return null;
    const legacyAlpha = tokens.length === 4 && fn[2]!.includes(',') ? tokens.pop() : undefined;
    if ((legacyAlpha !== undefined && !cssAlpha(legacyAlpha)) || tokens.length !== 3) return null;
    const hue = cssHue(tokens[0]!);
    const comma = fn[2]!.includes(',');
    const second = comma ? cssPercent(tokens[1]!) : cssPercentOrNumber(tokens[1]!);
    const third = comma ? cssPercent(tokens[2]!) : cssPercentOrNumber(tokens[2]!);
    if (hue === null || second === null || third === null) return null;
    if (name === 'hwb') {
      const sum = second + third;
      const white = sum > 1 ? second / sum : second;
      const black = sum > 1 ? third / sum : third;
      const base = hslRgb(hue, 1, 0.5);
      return base.map((channel) => channel * (1 - white - black) + white) as unknown as Rgb;
    }
    return hslRgb(hue, second, third);
  }
  return null;
}

function keyHex(key: Rgb): string {
  return `#${key.map((value) => Math.round(clamp01(value) * 255).toString(16).padStart(2, '0')).join('')}`;
}

export function isColorKeyColor(value: string): boolean {
  return colorKeyFilter(value) !== null;
}

export function colorKeyFilter(
  keyColor: string,
  tolerance = 40,
  softness = 10,
  spill = 50,
): ColorKeyFilter | null {
  const key = parseColor(keyColor);
  if (!key) return null;
  const amount = percent(spill, 0.5);
  const norm = Math.hypot(...key);
  const matrix = [
    1 - amount * key[0], 0, 0, 0, 0,
    0, 1 - amount * key[1], 0, 0, 0,
    0, 0, 1 - amount * key[2], 0, 0,
  ];
  if (norm < 1e-6) {
    const width = Math.max(percent(softness, 0.1), 0.0001);
    const threshold = Math.min(percent(tolerance, 0.4), 1 - width);
    matrix.push(0.2126 / width, 0.7152 / width, 0.0722 / width, 0, -threshold / width);
    return { key, matrix, alphaTable: [0, 1] };
  }
  const toleranceDistance = norm * percent(tolerance, 0.4);
  const softDistance = norm * percent(softness, 0.1);
  const width = Math.max(softDistance, 0.0001);
  const threshold = Math.max(0, norm - toleranceDistance - softDistance - (softDistance < 1e-6 ? width : 0));
  matrix.push(key[0] / norm / width, key[1] / norm / width, key[2] / norm / width, 0, -threshold / width);
  return { key, matrix, alphaTable: [1, 0] };
}

export function keyedAlpha(filter: ColorKeyFilter, rgb: Rgb): number {
  const m = filter.matrix;
  const match = clamp01(m[15]! * rgb[0] + m[16]! * rgb[1] + m[17]! * rgb[2] + m[19]!);
  const alpha = clamp01(filter.alphaTable[0]! + (filter.alphaTable[1]! - filter.alphaTable[0]!) * match);
  return snapWeight(alpha);
}

export function colorKeyPart(
  keyColor: string,
  tolerance = 40,
  softness = 10,
  spill = 50,
): FxFilterPart | null {
  const filter = colorKeyFilter(keyColor, tolerance, softness, spill);
  if (!filter) return null;
  const matchMatrix = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, ...filter.matrix.slice(15)];
  const spillMatrix = [...filter.matrix.slice(0, 15), 0, 0, 0, 1, 0];
  const inner = `<feColorMatrix in='SourceGraphic' type='matrix' values='${matchMatrix.join(' ')}' result='match'/>`
    + `<feComponentTransfer in='match' result='mask'><feFuncA type='table' tableValues='${filter.alphaTable.join(' ')}'/></feComponentTransfer>`
    /* The inverted mask has black RGB after premultiplication; source compositing restores the foreground colour. */
    + `<feComposite in='SourceGraphic' in2='mask' operator='in' result='keyed'/>`
    + `<feColorMatrix in='keyed' type='matrix' values='${spillMatrix.join(' ')}'/>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' data-key-color='${keyHex(filter.key)}'>`
    + `<filter id='openfilm-fx-color-key' x='0' y='0' width='1' height='1' color-interpolation-filters='sRGB'>${inner}</filter></svg>`;
  const data = svg.replace(/[%#<>"]/g, (character) => encodeURIComponent(character));
  return { name: 'url', args: `"data:image/svg+xml,${data}#openfilm-fx-color-key"` };
}
