/**
 * Q-M3 I-1: the CSS-baked preview and the mask diagram must read the selection the way the **arithmetic selector**
 * does at *every* hue — not only at the six primary hues, where the raw cosine projection happens to be exact.
 *
 * The projection row both `hslPart` and `hslMaskPart` write is `alpha = cos(h)·R + cos(h−120°)·G + cos(h−240°)·B`.
 * That direction is not normalised: `d(h)·hueColor(h)` is 1 only at h ∈ {0,60,120,180,240,300} and falls to 0.8660 in
 * between (0.8818 at h=200). The ramp sample `t` therefore projected to `f(h)·t`, so the 17-point table was read at the
 * wrong place: at 258 of the 360 hues the `satMax` ceiling fell off the end of the ramp and the preview moved a colour
 * above it, and the mask image disagreed with its own table.
 *
 * These are **pixel** assertions, on the artifacts the product ships (the mask data URL and the baked preview
 * filter), inside a real Chromium. Nothing here is derived from the projection row under test: the expected values
 * come from `maskTableOf` / `secondaryWeightOf`, i.e. from the arithmetic side of the triangle, so a wrong direction
 * cannot make the test agree with itself. A sweep over all 360 hues is the point — the six primary hues never
 * regressed and never would have caught this.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright-core';
import { hslPart } from './color-filter.ts';
import { MASK_SAMPLES, hslMaskPart, maskTableOf } from './hsl-mask.ts';
import { hslSecondaryFrom, rampColorOf, secondaryWeightOf, type HslSecondary, type Rgb } from './hsl-select.ts';

/** Every hue, one degree at a time: the defect lived in the 354 hues between the six primaries. */
const HUES = Array.from({ length: 360 }, (_, hue) => hue);

/**
 * A selection whose band both opens and closes inside the ramp, with no knot sitting exactly on the 0.5 mask
 * threshold: `satMin 32 / satMax 80 / satSoft 10` puts the floor ramp on 0.22–0.32 and the ceiling on 0.80–0.90, so
 * the profile is 0, 0.3, 0.925, 1×8, 0.875, 0.25, 0, 0 and every decision is unambiguous. The L band is wide open so
 * the chroma dimension is the only one under test.
 */
const SELECTION: Record<string, number> = {
  hueWidth: 30, hueSoft: 8, satMin: 32, satMax: 80, satSoft: 10,
  strength: 100, lMin: 0, lMax: 100, lSoft: 0,
};
const selectionOf = (hue: number): HslSecondary => hslSecondaryFrom((key) => (
  key === 'hueCenter' ? hue : SELECTION[key] ?? Number.NaN
));

/** 256 px wide: sixteen pixels per table step, so a sample knot is never more than half a pixel away. */
const WIDTH = 256;
const ROW = 8;
const SWATCH = 8;

/** `rampColorOf` as the eight bits a browser actually paints. */
const to8 = (rgb: Rgb): [number, number, number] => [0, 1, 2].map((i) => (
  Math.round(Math.min(1, Math.max(0, rgb[i]!)) * 255)
)) as [number, number, number];

/** `feColorMatrix type='saturate' values='0'` — the standard row 0.213 / 0.715 / 0.072, on the painted 8-bit colour. */
const desaturated = (rgb: readonly [number, number, number]): number => 0.213 * rgb[0] + 0.715 * rgb[1] + 0.072 * rgb[2];

/** The `feFuncA type='table'` a browser reads at `x ∈ [0,1]`: piecewise linear between the samples. */
const tableAt = (table: readonly number[], x: number): number => {
  const scaled = Math.min(1, Math.max(0, x)) * (table.length - 1);
  const low = Math.floor(scaled);
  if (low >= table.length - 1) return table[table.length - 1]!;
  return table[low]! + (table[low + 1]! - table[low]!) * (scaled - low);
};

let browser: Browser | undefined;
let page: Page | undefined;

before(async () => {
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 800, height: 600 }, reducedMotion: 'reduce' });
  page = await context.newPage();
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
});

/** Decode a screenshot and return one row of red-channel samples per mask strip, in DOM order. */
const maskRowsOf = async (png: Buffer): Promise<number[][]> => page!.evaluate(async ([base64, width, row, count]) => {
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const rows: number[][] = [];
  for (let r = 0; r < count; r += 1) {
    const y = r * row + Math.floor(row / 2);
    const line: number[] = [];
    for (let x = 0; x < width; x += 1) line.push(data[(y * canvas.width + x) * 4]!);
    rows.push(line);
  }
  return rows;
}, [png.toString('base64'), WIDTH, ROW, HUES.length] as [string, number, number, number]);

/** Decode a screenshot and return the centre pixel of every swatch, row by row. */
const swatchPixelsOf = async (png: Buffer): Promise<number[][][]> => page!.evaluate(async ([base64, swatch, count]) => {
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const rows: number[][][] = [];
  for (let r = 0; r < count; r += 1) {
    const y = r * swatch + Math.floor(swatch / 2);
    const line: number[][] = [];
    for (let s = 0; s * swatch < canvas.width; s += 1) {
      const at = (y * canvas.width + s * swatch + Math.floor(swatch / 2)) * 4;
      line.push([data[at]!, data[at + 1]!, data[at + 2]!]);
    }
    rows.push(line);
  }
  return rows;
}, [png.toString('base64'), SWATCH, HUES.length] as [string, number, number]);

test('Q-M3 I-1: the mask diagram is its own table, pixel for pixel, at all 360 hues', { timeout: 300_000 }, async (t) => {
  const urls = HUES.map((hue) => {
    const part = hslMaskPart(selectionOf(hue));
    assert.ok(part, `hue ${hue} writes a mask`);
    return part.args;
  });
  await page!.setContent('<div id="grid"></div>');
  await page!.evaluate(([list, width, row]) => {
    document.body.style.margin = '0';
    const grid = document.getElementById('grid')!;
    grid.style.width = `${width}px`;
    for (const url of list) {
      const strip = document.createElement('div');
      strip.style.width = `${width}px`;
      strip.style.height = `${row}px`;
      /* exactly how HslSecondaryEditor paints it: a quoted data URL, stretched over the box */
      strip.style.backgroundImage = `url(${url})`;
      strip.style.backgroundSize = '100% 100%';
      grid.appendChild(strip);
    }
  }, [urls, WIDTH, ROW] as [string[], number, number]);
  const rows = await maskRowsOf(await page!.locator('#grid').screenshot());

  const violations: string[] = [];
  let worst = 0;
  for (const hue of HUES) {
    const table = maskTableOf(selectionOf(hue));
    const line = rows[hue]!;
    if (!table.includes(0) || !table.includes(1)) violations.push(`hue ${hue}: the table is constant, so this hue proves nothing`);
    for (let x = 0; x < WIDTH; x += 1) {
      const expected = tableAt(table, (x + 0.5) / WIDTH) * 255;
      const drift = Math.abs(line[x]! - expected);
      if (drift > worst) worst = drift;
      /* 20/255 is a quarter of the steepest 0→1 step over sixteen pixels: an eight-bit painted ramp can only ever put
         the lookup about a pixel away from the sample, while a compressed projection moves it by tens of pixels */
      if (drift > 20) violations.push(`hue ${hue} x=${x}: image ${line[x]} but the table says ${expected.toFixed(1)}`);
    }
    for (let i = 0; i < MASK_SAMPLES; i += 1) {
      const x = Math.min(WIDTH - 1, Math.max(0, Math.round((i / (MASK_SAMPLES - 1)) * WIDTH - 0.5)));
      const white = line[x]! >= 128;
      if (white !== (table[i] === 1)) {
        violations.push(`hue ${hue} sample ${i}: the image reads ${line[x]} but the mask table says ${table[i]}`);
      }
    }
  }
  t.diagnostic(`mask: ${HUES.length} hues x ${WIDTH} columns, worst image-vs-table drift ${worst.toFixed(1)}/255 (tolerance 20)`);
  assert.equal(violations.length, 0, `${violations.length} disagreements, e.g.\n${violations.slice(0, 10).join('\n')}`);
});

test('Q-M3 I-1: the baked preview paints the arithmetic weight at every ramp colour, at all 360 hues', { timeout: 300_000 }, async (t) => {
  const rows = HUES.map((hue) => {
    const sel = selectionOf(hue);
    const part = hslPart({
      hueCenter: hue, hueWidth: 30, hueSoft: 8, satMin: 32, satMax: 80, satSoft: 10,
      strength: 100, shiftHue: 0, shiftSat: -100, lMin: 0, lMax: 100, lSoft: 0,
    });
    assert.ok(part, `hue ${hue} writes a preview part`);
    return {
      filter: `url(${part.args})`,
      swatches: Array.from({ length: MASK_SAMPLES }, (_, i) => to8(rampColorOf(i / (MASK_SAMPLES - 1), sel))),
    };
  });
  await page!.setContent('<div id="grid"></div>');
  await page!.evaluate(([list, swatch]) => {
    document.body.style.margin = '0';
    const grid = document.getElementById('grid')!;
    for (const row of list) {
      const strip = document.createElement('div');
      strip.style.display = 'flex';
      strip.style.width = `${swatch * row.swatches.length}px`;
      strip.style.height = `${swatch}px`;
      for (const rgb of row.swatches) {
        const cell = document.createElement('div');
        cell.style.width = `${swatch}px`;
        cell.style.height = `${swatch}px`;
        cell.style.background = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
        strip.appendChild(cell);
      }
      /* the filter goes in through the CSSOM: a data URL carries quotes an HTML attribute would end at */
      strip.style.setProperty('filter', row.filter);
      grid.appendChild(strip);
    }
  }, [rows, SWATCH] as [typeof rows, number]);
  const pixels = await swatchPixelsOf(await page!.locator('#grid').screenshot());

  const violations: string[] = [];
  let worst = 0;
  let worstUnselected = 0;
  for (const hue of HUES) {
    const sel = selectionOf(hue);
    const table = maskTableOf(sel);
    for (let i = 0; i < MASK_SAMPLES; i += 1) {
      const source = rows[hue]!.swatches[i]!;
      const painted = pixels[hue]![i]!;
      const weight = secondaryWeightOf(source.map((v) => v / 255) as Rgb, sel);
      const grey = desaturated(source);
      const reach = [0, 1, 2].map((c) => grey - source[c]!);
      const best = reach.reduce((m, v, c) => (Math.abs(v) > Math.abs(reach[m]!) ? c : m), 0);
      const moved = painted[0] !== source[0] || painted[1] !== source[1] || painted[2] !== source[2];
      if (Math.abs(reach[best]!) < 20) {
        /* too close to grey to divide by: the arithmetic must say "not selected" here, and the pixel must not move */
        if (weight !== 0) violations.push(`hue ${hue} sample ${i}: weight ${weight} at a colour too grey to measure`);
        if (moved) violations.push(`hue ${hue} sample ${i}: an unselected grey moved to ${painted} from ${source}`);
        continue;
      }
      const measured = (painted[best]! - source[best]!) / reach[best]!;
      if (weight === 0) {
        /* an unselected colour is blended by nothing: the filter may only leave the 8-bit rounding of the ramp's own
           projection, which the 17-point table spreads over the neighbouring knot — never a visible shift */
        const drift = Math.max(...[0, 1, 2].map((c) => Math.abs(painted[c]! - source[c]!)));
        if (drift > worstUnselected) worstUnselected = drift;
        if (drift > 5) violations.push(`hue ${hue} sample ${i}: weight 0 but the preview moved ${source} to ${painted}`);
      } else {
        for (let c = 0; c < 3; c += 1) {
          const expected = source[c]! + weight * (grey - source[c]!);
          const drift = Math.abs(painted[c]! - expected);
          if (drift > worst) worst = drift;
          if (drift > 6) {
            violations.push(`hue ${hue} sample ${i} channel ${c}: painted ${painted[c]} but weight ${weight} predicts ${expected.toFixed(1)}`);
          }
        }
      }
      /* the mask table and the picture are one selection: where the table is white the picture is moved by at least
         half of the shift, and where it is black the picture stays put */
      if ((measured >= 0.5) !== (table[i] === 1)) {
        violations.push(`hue ${hue} sample ${i}: the picture is moved by ${measured.toFixed(3)} but the mask table says ${table[i]}`);
      }
    }
  }
  t.diagnostic(`preview: ${HUES.length} hues x ${MASK_SAMPLES} ramp colours; worst painted-vs-predicted drift ${worst.toFixed(1)}/255 (tolerance 6), worst unselected drift ${worstUnselected}/255 (tolerance 5)`);
  assert.equal(violations.length, 0, `${violations.length} disagreements, e.g.\n${violations.slice(0, 10).join('\n')}`);
});

/**
 * The requirement in one sentence: **`satMax` has to reach the picture.** Chroma 1.0 sits above the ceiling
 * (`satMax 80 + satSoft 10 = 90`), so the arithmetic selector returns exactly 0 and the preview must leave the
 * saturated end of the ramp alone. Before the fix the compressed projection put that same pixel at 0.866, inside the
 * band, and the preview moved it — a weight of 1 against an arithmetic 0.
 */
test('Q-M3 I-1: the satMax ceiling reaches the preview at the hues whose raw projection was compressed', { timeout: 300_000 }, async (t) => {
  const hues = [30, 90, 150, 200, 210, 270, 330];
  const params = (hue: number) => ({
    hueCenter: hue, hueWidth: 30, hueSoft: 8, satMin: 32, satMax: 80, satSoft: 10,
    strength: 100, shiftHue: 0, shiftSat: -100, lMin: 0, lMax: 100, lSoft: 0,
  });
  const rows = hues.map((hue) => {
    const part = hslPart(params(hue));
    assert.ok(part, `hue ${hue} writes a preview part`);
    const sel = selectionOf(hue);
    return {
      filter: `url(${part.args})`,
      swatches: Array.from({ length: MASK_SAMPLES }, (_, i) => to8(rampColorOf(i / (MASK_SAMPLES - 1), sel))),
    };
  });
  await page!.setContent('<div id="grid"></div>');
  await page!.evaluate(([list, swatch]) => {
    document.body.style.margin = '0';
    const grid = document.getElementById('grid')!;
    for (const row of list) {
      const strip = document.createElement('div');
      strip.style.display = 'flex';
      strip.style.width = `${swatch * row.swatches.length}px`;
      strip.style.height = `${swatch}px`;
      for (const rgb of row.swatches) {
        const cell = document.createElement('div');
        cell.style.width = `${swatch}px`;
        cell.style.height = `${swatch}px`;
        cell.style.background = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
        strip.appendChild(cell);
      }
      strip.style.setProperty('filter', row.filter);
      grid.appendChild(strip);
    }
  }, [rows, SWATCH] as [typeof rows, number]);
  const pixels = await page!.evaluate(async ([base64, swatch, count]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const out: number[][][] = [];
    for (let r = 0; r < count; r += 1) {
      const y = r * swatch + Math.floor(swatch / 2);
      const line: number[][] = [];
      for (let s = 0; s * swatch < canvas.width; s += 1) {
        const at = (y * canvas.width + s * swatch + Math.floor(swatch / 2)) * 4;
        line.push([data[at]!, data[at + 1]!, data[at + 2]!]);
      }
      out.push(line);
    }
    return out;
  }, [(await page!.locator('#grid').screenshot()).toString('base64'), SWATCH, hues.length] as [string, number, number]);

  for (const [index, hue] of hues.entries()) {
    const sel = selectionOf(hue);
    const source = rows[index]!.swatches[MASK_SAMPLES - 1]!;
    const painted = pixels[index]![MASK_SAMPLES - 1]!;
    assert.equal(secondaryWeightOf(source.map((v) => v / 255) as Rgb, sel), 0, `hue ${hue}: chroma 1.0 is above the satMax ceiling`);
    assert.deepEqual(painted, [...source], `hue ${hue}: the saturated end of the ramp must not be moved at all`);
    /* and the band below the ceiling still selects, so the assertion above is not a filter that does nothing */
    const inside = rows[index]!.swatches[9]!;
    const moved = pixels[index]![9]!;
    assert.equal(secondaryWeightOf(inside.map((v) => v / 255) as Rgb, sel), 1, `hue ${hue}: chroma 0.5625 is inside the band`);
    assert.notDeepEqual(moved, [...inside], `hue ${hue}: a selected colour is still shifted`);
  }
  t.diagnostic(`satMax ceiling held at hues ${hues.join(', ')}`);
});
