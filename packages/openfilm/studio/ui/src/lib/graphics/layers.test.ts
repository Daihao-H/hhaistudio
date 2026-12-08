/**
 * M4-7: a layer's own name, the looks several layers share, and the text that masks what is under it.
 *
 * What this file pins (TR-M4-7.1):
 *   - the **name is kept on the element**, so it survives a save and an export;
 *   - the **style a layer wears is a reference**, written down and resolved — one style, several layers;
 *   - the **text mask** shows only what is under the words, and the export takes the same mask as the preview.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphicLayer, graphicScene } from '../testing/fixtures.ts';
import {
  NAME_ATTR, STYLE_ATTR, maskCssFor, maskNotes, maskedLayers, nameOf, renamePatch, resolveStyles, stylePatch,
  styleRefOf, textMaskCss, textMaskSvg,
} from './layers.ts';
import { nextOverrides } from '../film-overrides.ts';
import { domInstructions } from './dom.ts';

test('the name is kept on the element, so it is there for the next time the project is opened', () => {
  const patch = renamePatch('Main title');
  assert.deepEqual(patch.attrs, { [NAME_ATTR]: 'Main title' });
  /* and it is written into the clip's overrides the way every other change is */
  const overrides = nextOverrides([], { at: '#title' }, patch);
  assert.deepEqual(overrides?.[0]?.attrs, { [NAME_ATTR]: 'Main title' });
  assert.equal(nameOf(overrides?.[0]?.attrs), 'Main title');
  assert.equal(nameOf(undefined), undefined);
  assert.equal(nameOf({ [NAME_ATTR]: '' }), undefined, 'an empty name is no name');
});

test('the style a layer wears is kept by name, and read back', () => {
  const patch = stylePatch('brand');
  assert.deepEqual(patch.attrs, { [STYLE_ATTR]: 'brand' });
  const overrides = nextOverrides([], { at: '#title' }, patch);
  assert.equal(styleRefOf(overrides?.[0]?.attrs), 'brand');
});

test('one style, several layers: the reference is kept and the look is resolved when the scene is written', () => {
  const scene = graphicScene([
    graphicLayer('a', { styleRef: 'brand' }),
    graphicLayer('b', { styleRef: 'brand' }),
    graphicLayer('c'),
  ]);
  const styles = {
    brand: {
      strokes: [{ width: 4, style: 'solid' as const, color: '#00ff00', position: 'center' as const }],
      shadows: [{ x: 0, y: 4, blur: 8, color: '#00000080' }],
    },
  };
  const resolved = resolveStyles(scene, styles);
  assert.equal(resolved.layers[0]!.appearance.strokes[0]!.color, '#00ff00');
  assert.equal(resolved.layers[1]!.appearance.strokes[0]!.color, '#00ff00', 'the second layer wears it too');
  assert.equal(resolved.layers[2]!.appearance.strokes.length, 0, 'a layer without a style keeps its own look');
  /* the layers still name the style: the style can still be changed for all of them */
  assert.equal(resolved.layers[0]!.styleRef, 'brand');
  /* and the scene is written down with the reference in it */
  const text = JSON.stringify(resolved);
  assert.ok(text.includes('"styleRef":"brand"'));
});

test('a layer that wears a style nobody has keeps its own look', () => {
  const scene = graphicScene([graphicLayer('a', { styleRef: 'gone' })]);
  const resolved = resolveStyles(scene, {});
  assert.equal(resolved.layers[0]!.appearance.strokes.length, 0);
});

test('the text mask shows only what is under the words', () => {
  const scene = graphicScene([
    graphicLayer('photo', { type: 'image' }),
    graphicLayer('title', { type: 'text', text: { content: 'Hello' } }),
  ]);
  assert.deepEqual(maskedLayers(scene, 'title').map((l) => l.id), ['photo'], 'the layer under the text is covered');
  /* the boxes: the words' own place on the stage, and the layer that is cut */
  const boxes = { title: { x: 300, y: 120, w: 200, h: 60 }, photo: { x: 280, y: 100, w: 400, h: 120 } };
  const css = maskCssFor(scene, 'title', boxes);
  assert.ok(css.photo, 'the layer under the text is given the mask');
  assert.equal(css.photo![0]!.prop, 'maskImage');
  assert.ok(css.photo![0]!.value.startsWith('url("data:image/svg+xml,'));
  /* the mask is the words themselves */
  const svg = textMaskSvg({ content: 'Hello', fontSize: 40 }, boxes.photo, boxes.title);
  assert.ok(svg.includes('Hello'));
  assert.ok(svg.includes('font-size='));
  /* a mask with no words masks nothing */
  const empty = graphicScene([graphicLayer('photo'), graphicLayer('title', { type: 'text', text: { content: '' } })]);
  assert.deepEqual(maskCssFor(empty, 'title', boxes), {});
});

test('the mask is drawn in the layer it cuts, so the words are inside it', () => {
  /* the words sit on the stage at (300,120); the layer under them is at (280,100) — the SVG has to be drawn in the
     layer's own box, or the glyphs fall outside it and the mask cuts everything away */
  const words = { x: 300, y: 120, w: 200, h: 60 };
  const layer = { x: 280, y: 100, w: 400, h: 120 };
  const svg = textMaskSvg({ content: 'Hello', fontSize: 40 }, layer, words);
  assert.ok(svg.includes("viewBox='0 0 400 120'"), 'the viewBox is the layer that is cut');
  assert.ok(svg.includes("x='20'"), 'the words are placed relative to that layer');
  assert.ok(svg.includes("y='80'"), 'their baseline is the bottom of their own box');
  /* and the mask is scaled to the layer it is painted on */
  const css = textMaskCss({ content: 'Hello', fontSize: 40 }, layer, words);
  assert.equal(css[1]!.prop, 'maskSize');
  assert.equal(css[1]!.value, '100% 100%');

  /* the words hang from the edge their own alignment says: centred words hang from the middle of their box */
  const centred = textMaskSvg({ content: 'Hello', fontSize: 40, align: 'center' }, layer, words);
  assert.ok(centred.includes("x='120'"), 'the middle of their own box, relative to the layer');
  assert.ok(centred.includes("text-anchor='middle'"));
  const right = textMaskSvg({ content: 'Hello', fontSize: 40, align: 'right' }, layer, words);
  assert.ok(right.includes("x='220'"), 'the right edge of their own box, relative to the layer');
  assert.ok(right.includes("text-anchor='end'"));
});

test('a mask that is too long to be written down is not applied, and the reason is said', () => {
  /* a style's value may be at most 2000 characters (the document gate's own limit) and the mask's value is the whole
     SVG as a data URL — so long words make a mask that cannot be written down */
  const scene = graphicScene([
    graphicLayer('photo', { type: 'image' }),
    graphicLayer('title', {
      type: 'text',
      text: { content: 'x'.repeat(2000) },
      appearance: { strokes: [], shadows: [], textMask: true },
    }),
  ]);
  const boxes = { title: { x: 0, y: 0, w: 200, h: 60 }, photo: { x: 0, y: 0, w: 400, h: 120 } };
  assert.deepEqual(maskCssFor(scene, 'title', boxes), {}, 'the layer is not cut');
  const notes = maskNotes(scene, boxes);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /too long/);
  /* and a mask whose place is not known is not applied either */
  const unknown = maskNotes(scene, { title: boxes.title });
  assert.match(unknown[0]!, /not known/);
});

test('the mask is in the instructions: the preview and the export are the same declarations', () => {
  /* the export of a page clip is the page rendered by a browser: the same declarations are what it draws — so the
     mask has to be in the instructions the runtime paints, not only in a function nobody calls */
  const scene = graphicScene([
    graphicLayer('photo', { type: 'image' }),
    graphicLayer('title', { type: 'text', text: { content: 'Hello' }, appearance: { strokes: [], shadows: [], textMask: true } }),
  ]);
  const boxes = { title: { x: 300, y: 120, w: 200, h: 60 }, photo: { x: 280, y: 100, w: 400, h: 120 } };
  const instructions = domInstructions(scene, boxes);
  assert.equal(instructions.length, 2);
  const photo = instructions[0]!;
  assert.equal(photo.at, 'photo');
  /* the layer under the words is cut by them */
  assert.ok(photo.style?.maskImage, 'the layer under the text is given the mask');
  assert.equal(photo.style?.maskImage, maskCssFor(scene, 'title', boxes).photo![0]!.value,
    'the mask in the instructions is the mask the scene holds');
  assert.equal(photo.style?.maskSize, '100% 100%');
  assert.equal(photo.style?.maskRepeat, 'no-repeat');
  /* the mask layer itself is not cut */
  assert.equal(instructions[1]!.style?.maskImage, undefined);
});

test('a named style is a look, not a flag: the layer keeps its own fill and its mask mark', () => {
  const scene = graphicScene([
    graphicLayer('title', {
      styleRef: 'brand',
      appearance: { fill: { color: '#111111' }, strokes: [], shadows: [], textMask: true },
    }),
  ]);
  const resolved = resolveStyles(scene, { brand: { strokes: [{ width: 4, style: 'solid', color: '#00ff00', position: 'center' }], shadows: [] } });
  assert.equal(resolved.layers[0]!.appearance.textMask, true, 'the mask mark is not a look: it stays');
  assert.equal(resolved.layers[0]!.appearance.fill?.color, '#111111', 'the layer keeps its own colour');
  assert.equal(resolved.layers[0]!.appearance.strokes[0]!.color, '#00ff00', 'and wears the style’s stroke');
});

test('the name is cleaned before it is written: the document gate takes no leading space', () => {
  assert.deepEqual(renamePatch('  Main title  ').attrs, { [NAME_ATTR]: 'Main title' });
  assert.deepEqual(renamePatch('Ti\ttle').attrs, { [NAME_ATTR]: 'Title' });
  assert.deepEqual(renamePatch('   ').attrs, undefined, 'a name that is nothing writes nothing');
});

test('the name of a look is cleaned the same way: a patch the gate refuses is not written at all', () => {
  /* the style reference goes into the clip's `overrides` as an attribute, exactly as a layer's name does — an
     attribute value with an edge space, a control character, too many characters or a protocol is refused by the
     document gate, and one refused override makes the whole film.html unreadable */
  assert.deepEqual(stylePatch('brand'), { attrs: { [STYLE_ATTR]: 'brand' } });
  assert.deepEqual(stylePatch(' brand\t'), { attrs: { [STYLE_ATTR]: 'brand' } }, 'trimmed and stripped, as a name is');
  assert.deepEqual(stylePatch('   '), {}, 'a reference that is nothing writes nothing');
  assert.deepEqual(stylePatch('x'.repeat(5000)), {}, 'and neither does one the gate would refuse for its length');
  assert.deepEqual(stylePatch('javascript:alert(1)'), {}, 'nor a protocol');
  /* and what is written is an override the gate takes */
  const overrides = nextOverrides([], { at: '#title' }, stylePatch(' brand\t'));
  assert.deepEqual(overrides?.[0]?.attrs, { [STYLE_ATTR]: 'brand' });
  assert.equal(styleRefOf(overrides?.[0]?.attrs), 'brand');
});

test('a layer that carries a mask of its own keeps it: the text mask does not take it away', () => {
  const scene = graphicScene([
    graphicLayer('photo', { type: 'image', extra: { maskImage: 'url("data:image/svg+xml,own")' } }),
    graphicLayer('title', {
      type: 'text',
      text: { content: 'Hello' },
      appearance: { strokes: [], shadows: [], textMask: true },
    }),
  ]);
  const boxes = { title: { x: 300, y: 120, w: 200, h: 60 }, photo: { x: 280, y: 100, w: 400, h: 120 } };
  assert.deepEqual(maskCssFor(scene, 'title', boxes), {}, 'the layer keeps the mask it has');
  const notes = maskNotes(scene, boxes);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /mask of its own/);
  /* and the picture is written back with the mask it had */
  const photo = domInstructions(scene, boxes)[0]!;
  assert.equal(photo.style?.maskImage, 'url("data:image/svg+xml,own")');
});

test('a layer under two text masks is cut by the upper one, and the lower one says so', () => {
  const scene = graphicScene([
    graphicLayer('photo', { type: 'image' }),
    graphicLayer('lower', {
      type: 'text',
      text: { content: 'Lower' },
      appearance: { strokes: [], shadows: [], textMask: true },
    }),
    graphicLayer('upper', {
      type: 'text',
      text: { content: 'Upper' },
      appearance: { strokes: [], shadows: [], textMask: true },
    }),
  ]);
  const boxes = {
    lower: { x: 300, y: 120, w: 200, h: 60 },
    upper: { x: 300, y: 40, w: 200, h: 60 },
    photo: { x: 280, y: 100, w: 400, h: 120 },
  };
  const photo = domInstructions(scene, boxes)[0]!;
  assert.equal(photo.style?.maskImage, maskCssFor(scene, 'upper', boxes).photo![0]!.value,
    'the mask that is drawn on top is the one whose shape is seen through it');
  const notes = maskNotes(scene, boxes);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /upper text mask/);
});
