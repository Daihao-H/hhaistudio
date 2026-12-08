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
  NAME_ATTR, STYLE_ATTR, maskCssFor, maskedLayers, nameOf, renamePatch, resolveStyles, stylePatch, styleRefOf,
  textMaskSvg,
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
  const css = maskCssFor(scene, 'title', { x: 0, y: 0, w: 400, h: 200 });
  assert.ok(css.photo, 'the layer under the text is given the mask');
  assert.equal(css.photo![0]!.prop, 'maskImage');
  assert.ok(css.photo![0]!.value.startsWith('url("data:image/svg+xml,'));
  /* the mask is the words themselves */
  const svg = textMaskSvg({ content: 'Hello', fontSize: 40 }, { x: 0, y: 0, w: 400, h: 200 });
  assert.ok(svg.includes('Hello'));
  assert.ok(svg.includes('font-size='));
  /* a mask with no words masks nothing */
  const empty = graphicScene([graphicLayer('photo'), graphicLayer('title', { type: 'text', text: { content: '' } })]);
  assert.deepEqual(maskCssFor(empty, 'title', { x: 0, y: 0, w: 400, h: 200 }), {});
});

test('the mask is in the instructions: the preview and the export are the same declarations', () => {
  /* the export of a page clip is the page rendered by a browser: the same declarations are what it draws — so the
     mask has to be in the instructions the runtime paints, not only in a function nobody calls */
  const scene = graphicScene([
    graphicLayer('photo', { type: 'image' }),
    graphicLayer('title', { type: 'text', text: { content: 'Hello' }, appearance: { strokes: [], shadows: [], textMask: true } }),
  ]);
  const box = { x: 0, y: 0, w: 400, h: 200 };
  const instructions = domInstructions(scene, { title: box });
  assert.equal(instructions.length, 2);
  const photo = instructions[0]!;
  assert.equal(photo.at, 'photo');
  /* the layer under the words is cut by them */
  assert.ok(photo.style?.maskImage, 'the layer under the text is given the mask');
  assert.equal(photo.style?.maskImage, maskCssFor(scene, 'title', box).photo![0]!.value,
    'the mask in the instructions is the mask the scene holds');
  assert.equal(photo.style?.maskSize, '100% 100%');
  assert.equal(photo.style?.maskRepeat, 'no-repeat');
  /* the mask layer itself is not cut */
  assert.equal(instructions[1]!.style?.maskImage, undefined);
});
