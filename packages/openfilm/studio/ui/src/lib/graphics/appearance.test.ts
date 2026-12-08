/**
 * M4-4: a layer's look as an ordered list — its strokes and its shadows.
 *
 * What this file pins (TR-M4-4.1):
 *   - the list can be **added to, taken from and put in order**, and it is written down in that order;
 *   - **each entry has its own switch**: a stroke that is off is kept, and drawn as nothing;
 *   - the **preview's instructions and the export's steps are in the same order** — at least two strokes and two
 *     shadows, so the order can really be seen.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addShadow, addStroke, appearanceCss, appearanceNotes, appearanceOf, appearancePlan, exportSteps, moveShadow, moveStroke,
  newShadow, newStroke, removeShadow, removeStroke, shadowsOfFilter, toggleShadow, toggleStroke,
} from './appearance.ts';
import type { GraphicAppearance } from './scene.ts';

const twoStrokesTwoShadows: GraphicAppearance = {
  strokes: [
    { width: 2, style: 'solid', color: '#ffffff', position: 'center' },
    { width: 6, style: 'solid', color: '#ff0000', position: 'outside' },
  ],
  shadows: [
    { x: 0, y: 8, blur: 24, color: '#00000073' },
    { x: 2, y: 2, blur: 4, color: '#00000033' },
  ],
};

test('the old CSS is read into the list: the strokes it had, and the shadows it had', () => {
  const { strokes, shadows } = appearanceOf({
    outline: '3px solid #00ff00',
    'outline-offset': '-3px',
    filter: 'drop-shadow(0 4px 8px #00000080) drop-shadow(1px 1px 2px #00000040)',
  });
  assert.equal(strokes.length, 1);
  assert.equal(strokes[0]!.width, 3);
  assert.equal(strokes[0]!.color, '#00ff00');
  assert.equal(strokes[0]!.position, 'inside');
  assert.equal(strokes[0]!.channel, 'outline', 'M5: the stroke remembers the channel it was read from');
  assert.equal(shadows.length, 2, 'both shadows of the filter are read, in order');
  assert.deepEqual(shadows[0], { x: 0, y: 4, blur: 8, color: '#00000080', channel: 'filter' });
  assert.deepEqual(shadows[1], { x: 1, y: 1, blur: 2, color: '#00000040', channel: 'filter' });
});

test('the shadows of a filter chain are read in order', () => {
  assert.deepEqual(shadowsOfFilter('drop-shadow(0 0 0 #fff)'), [{ x: 0, y: 0, blur: 0, color: '#fff' }]);
  assert.deepEqual(shadowsOfFilter('brightness(1.2)'), [], 'a filter that is not a shadow has no shadows');
  assert.deepEqual(shadowsOfFilter(undefined), []);
});

test('the list is added to, taken from and put in order', () => {
  let look: GraphicAppearance = { strokes: [], shadows: [] };
  look = addStroke(look, newStroke({ width: 2, color: '#111111' }));
  look = addStroke(look, newStroke({ width: 4, color: '#222222' }));
  look = addShadow(look, newShadow({ x: 1, y: 1, blur: 2, color: '#333333' }));
  assert.equal(look.strokes.length, 2);
  assert.equal(look.shadows.length, 1);

  look = moveStroke(look, 1, 0);
  assert.equal(look.strokes[0]!.color, '#222222', 'the stroke that was second is now first');
  look = moveShadow(look, 0, 5);
  assert.equal(look.shadows.length, 1, 'a move out of the list changes nothing');
  look = removeStroke(look, 0);
  assert.equal(look.strokes.length, 1);
  look = removeShadow(look, 9);
  assert.equal(look.shadows.length, 1, 'taking away a shadow that is not there changes nothing');
  look = removeShadow(look, 0);
  assert.equal(look.shadows.length, 0);
});

test('each entry has its own switch: one that is off is kept, and drawn as nothing', () => {
  let look = addStroke({ strokes: [], shadows: [] }, newStroke({ color: '#111111' }));
  look = addShadow(look, newShadow());
  look = toggleStroke(look, 0);
  assert.equal(look.strokes[0]!.enabled, false);
  assert.equal(look.strokes.length, 1, 'the stroke is still in the list');
  assert.equal(appearancePlan(look).some((step) => step.kind === 'stroke'), false, 'and it is not drawn');
  look = toggleStroke(look, 0, true);
  assert.equal(look.strokes[0]!.enabled, true);
  assert.equal(appearancePlan(look).some((step) => step.kind === 'stroke'), true, 'and it is drawn again');
  /* the shadows have their own switch */
  look = toggleShadow(look, 0);
  assert.equal(appearancePlan(look).some((step) => step.kind === 'shadow'), false);
});

test('the list is written down in its order, and read back the same', () => {
  const text = JSON.stringify(twoStrokesTwoShadows);
  const back = JSON.parse(text) as GraphicAppearance;
  assert.deepEqual(back, twoStrokesTwoShadows);
  assert.deepEqual(back.strokes.map((s) => s.color), ['#ffffff', '#ff0000']);
  assert.deepEqual(back.shadows.map((s) => s.blur), [24, 4]);
});

test('the preview’s instructions and the export’s steps are in the same order', () => {
  const plan = appearancePlan(twoStrokesTwoShadows, 'text');
  assert.equal(plan.length, 4, 'two strokes and two shadows');
  assert.deepEqual(plan.map((step) => `${step.kind}${step.index}`), ['stroke0', 'stroke1', 'shadow0', 'shadow1']);

  /* the export takes the same plan — the order cannot drift apart */
  const exported = exportSteps(twoStrokesTwoShadows, 'text');
  assert.deepEqual(exported, plan);

  /* and the preview's CSS draws them in that order: the strokes, then the shadows as one filter chain */
  const css = appearanceCss(twoStrokesTwoShadows, 'text');
  const props = css.map((d) => d.prop);
  assert.deepEqual(props, ['WebkitTextStroke', 'paintOrder', 'textShadow', 'filter']);
  const filter = css.find((d) => d.prop === 'filter')!;
  assert.ok(filter.value.indexOf('drop-shadow(0px 8px 24px #00000073)') < filter.value.indexOf('drop-shadow(2px 2px 4px #00000033)'),
    'the first shadow in the list is the first in the chain — the outermost one');
});

test('the CSS is written the way the document gate accepts it: camelCase, no hyphen in a key', () => {
  /* the gate only accepts a property in camelCase or a custom property (`film-doc.mjs`'s `STYLE_KEY`), so a key with
     a hyphen in it would make the whole film.html unreadable */
  for (const kind of ['text', 'shape'] as const) {
    for (const declaration of appearanceCss(twoStrokesTwoShadows, kind)) {
      assert.match(declaration.prop, /^(?:[a-zA-Z]{1,40}|--[A-Za-z0-9_-]{1,60})$/, `the key ${declaration.prop} is one the gate takes`);
    }
  }
});

test('a stroke that is switched off does not take the place of the one drawn on the glyph', () => {
  /* the first stroke that is *drawn* is the one on the glyph — not the one at the head of the list */
  const look: GraphicAppearance = {
    strokes: [
      { width: 2, style: 'solid', color: '#111111', position: 'center', enabled: false },
      { width: 6, style: 'solid', color: '#ff0000', position: 'outside' },
    ],
    shadows: [],
  };
  const css = appearanceCss(look, 'text');
  assert.deepEqual(css.map((d) => d.prop), ['WebkitTextStroke', 'paintOrder'],
    'the stroke that is drawn is the one on the glyph, even though the other one is first in the list');
  assert.equal(css[0]!.value, '6px #ff0000');
});

test('a shape’s strokes are drawn on the shape, the later ones around it', () => {
  const plan = appearancePlan(twoStrokesTwoShadows, 'shape');
  assert.ok(plan[0]!.css.startsWith('outline:'), 'the first stroke is the shape’s own outline');
  assert.ok(plan[1]!.css.startsWith('boxShadow:'), 'the second stroke is a ring around it');
  const css = appearanceCss(twoStrokesTwoShadows, 'shape');
  assert.deepEqual(css.map((d) => d.prop), ['outline', 'outlineOffset', 'boxShadow', 'filter']);
});

test('every ring survives: three strokes are three steps and two rings in one declaration', () => {
  /* a CSS property holds one value, so the rings of the later strokes are joined into one shadow list — writing the
     later ring over the earlier one would silently lose every ring between the first and the last */
  const look: GraphicAppearance = {
    strokes: [
      { width: 2, style: 'solid', color: '#ff0000', position: 'outside' },
      { width: 8, style: 'solid', color: '#00ff00', position: 'outside' },
      { width: 16, style: 'solid', color: '#0000ff', position: 'outside' },
    ],
    shadows: [],
  };
  /* the plan still has one step per entry, in the order they are drawn */
  assert.equal(appearancePlan(look, 'shape').length, 3);
  const css = appearanceCss(look, 'shape');
  assert.deepEqual(css.map((d) => d.prop), ['outline', 'outlineOffset', 'boxShadow'],
    'three strokes are three properties, not four declarations');
  assert.equal(css[2]!.value, '0 0 0 8px #00ff00, 0 0 0 16px #0000ff',
    'both rings are in the one value, the inner one first: CSS paints the first item of a shadow list on top');
  /* and the rings around words are joined the same way */
  const words = appearanceCss(look, 'text').find((d) => d.prop === 'textShadow')!;
  assert.equal(words.value.split(', ').length, 16, 'eight offsets for each of the two rings');
  assert.ok(words.value.indexOf('#00ff00') < words.value.indexOf('#0000ff'), 'the inner ring comes first');
});

test('the line type of a stroke is kept, and the text stroke is read by its own syntax', () => {
  /* an outline carries a line type — it is part of the stroke, not lost on the way in */
  const outline = appearanceOf({ outline: '3px dashed #00ff00' });
  assert.equal(outline.strokes[0]!.style, 'dashed');
  assert.deepEqual(outline.took, ['outline'], 'the outline was read');

  /* a border says where it lies: it is drawn inside the box */
  const border = appearanceOf({ border: '2px dotted #112233' });
  assert.equal(border.strokes[0]!.style, 'dotted');
  assert.equal(border.strokes[0]!.position, 'inside');
  assert.deepEqual(border.took, ['border'], 'the border was read');

  /* the text stroke has no line type of its own — its syntax is a width and a colour */
  const text = appearanceOf({ WebkitTextStroke: '2px #ff0000' });
  assert.equal(text.strokes[0]!.width, 2);
  assert.equal(text.strokes[0]!.color, '#ff0000');
  assert.equal(text.strokes[0]!.position, 'center');
  assert.deepEqual(text.took, ['WebkitTextStroke'], 'the text stroke was read');

  /* and a property the look did not take is not taken: it stays where it was */
  const other = appearanceOf({ borderRadius: '4px' });
  assert.deepEqual(other.took, [], 'nothing was read out of that one');
});

test('a look with more rings than the document can hold is drawn as far as it fits', () => {
  /* a CSS property holds one value, so the rings of a look are joined into one list — and a style's value may be at
     most 2000 characters (`film-doc.mjs`'s own limit): the rings that do not fit are not drawn. The preview, the
     export and the write-back are compiled from the same plan, so they draw the same rings */
  const look: GraphicAppearance = {
    strokes: Array.from({ length: 200 }, (_, i) => ({
      width: 2 + i, style: 'solid' as const, color: '#ff0000', position: 'outside' as const,
    })),
    shadows: [],
  };
  const css = appearanceCss(look, 'shape');
  const rings = css.find((d) => d.prop === 'boxShadow')!;
  assert.ok(rings.value.length <= 2000, 'the joined value fits into the document');
  const kept = rings.value.split(', ').length;
  assert.ok(kept > 10, `the rings that fit are kept, not dropped (${kept} of 199)`);
  const plan = appearancePlan(look, 'shape');
  assert.equal(plan.length, kept + 1, 'the plan holds the outline and the rings that fit');
  assert.deepEqual(exportSteps(look, 'shape'), plan, 'the export is the same plan');
  assert.ok(appearanceNotes(look, 'shape').some((note) => /not drawn/.test(note)),
    'and it is said that the rest is not drawn');
});

test('every shadow of a ring carries the colour of the ring', () => {
  /* a shadow in a list is one shadow of its own, and a shadow without a colour is drawn in the text's own colour
     (`currentcolor`): a colour written only at the end of the list would draw seven of the eight shadows in the
     fill's colour instead of the ring's */
  const look: GraphicAppearance = {
    strokes: [
      { width: 2, style: 'solid', color: '#ffffff', position: 'center' },
      { width: 8, style: 'solid', color: '#ff0000', position: 'outside' },
    ],
    shadows: [],
  };
  const words = appearanceCss(look, 'text').find((d) => d.prop === 'textShadow')!;
  const items = words.value.split(', ');
  assert.equal(items.length, 8, 'the ring is eight shadows');
  for (const item of items) {
    assert.match(item, /#ff0000$/, `the shadow “${item}” carries the colour of the ring`);
  }
  /* and the shape's ring is one shadow with one colour */
  const shape = appearanceCss(look, 'shape').find((d) => d.prop === 'boxShadow')!;
  assert.equal(shape.value, '0 0 0 8px #ff0000');
});

test('a colour that cannot be written into a declaration draws nothing', () => {
  /* the CSS is read back by splitting it on `; `, so a colour that carries a `;` would split the declaration and put a
     property of its own into the document — and a colour that is not text would write the word `undefined` */
  const look: GraphicAppearance = {
    strokes: [{ width: 2, style: 'solid', color: 'red; background: url(evil.png)', position: 'outside' }],
    shadows: [],
  };
  assert.deepEqual(appearanceCss(look, 'shape'), [], 'the stroke draws nothing');
  assert.ok(appearanceNotes(look, 'shape').some((note) => /colour cannot be written/.test(note)),
    'and it is said that the colour cannot be written');
  const missing = {
    strokes: [{ width: 2, style: 'solid' as const, position: 'outside' as const }],
    shadows: [],
  } as unknown as GraphicAppearance;
  assert.deepEqual(appearanceCss(missing, 'shape'), [], 'a stroke without a colour draws nothing');
});

test('a shadow that does not fit does not take the ones that do with it', () => {
  const look: GraphicAppearance = {
    strokes: [],
    shadows: [
      { x: 0, y: 0, blur: 0, color: `#${'0'.repeat(2100)}` },
      { x: 1, y: 1, blur: 2, color: '#00ff00' },
      { x: 2, y: 2, blur: 2, color: '#0000ff' },
    ],
  };
  const css = appearanceCss(look, 'shape');
  const filter = css.find((d) => d.prop === 'filter')!;
  assert.ok(filter, 'the chain is written');
  assert.ok(filter.value.length <= 2000, 'and it fits into the document');
  assert.ok(filter.value.includes('#00ff00'), 'the shadow that fits is drawn');
  assert.ok(filter.value.includes('#0000ff'), 'and the one after it too');
  assert.ok(!filter.value.includes('#000000000'), 'the one that does not fit is not drawn');
  assert.ok(appearanceNotes(look, 'shape').some((note) => /1 of them are not drawn/.test(note)),
    'and the one that was left out is said');
});

/* ── M5: the channel a look is drawn in (Q-M4-①) and the capacity of the channel ── */

test('a shadow is drawn in the channel it was read from', () => {
  /* a shadow of a filter chain is drawn after the alpha, a shadow of a `text-shadow` per glyph, a shadow of a
     `box-shadow` behind the box: drawing them in another channel changes the picture */
  const look = appearanceOf({
    filter: 'drop-shadow(0 4px 8px #00000080)',
    textShadow: '1px 2px 3px #00ff00',
    boxShadow: '2px 3px 4px #0000ff',
  });
  const css = appearanceCss(look, 'shape');
  const props = css.map((d) => d.prop);
  assert.ok(props.includes('filter'), 'the shadow of the filter chain is a filter again');
  assert.ok(props.includes('textShadow'), 'the shadow of the text-shadow is a text-shadow again');
  assert.ok(props.includes('boxShadow'), 'the shadow of the box-shadow is a box-shadow again');
  assert.equal(css.find((d) => d.prop === 'filter')!.value, 'drop-shadow(0px 4px 8px #00000080)');
  assert.equal(css.find((d) => d.prop === 'textShadow')!.value, '1px 2px 3px #00ff00');
  assert.equal(css.find((d) => d.prop === 'boxShadow')!.value, '2px 3px 4px #0000ff');
});

test('a stroke read from a border is drawn as a border again', () => {
  /* a border is part of the box and an outline is not: drawing the border as an outline changes the picture (the box
     grows) — so the stroke remembers the channel it was read from (M5, Q-M4-①) */
  const look = appearanceOf({ border: '2px dotted #112233' });
  const css = appearanceCss(look, 'shape');
  assert.deepEqual(css.map((d) => d.prop), ['border']);
  assert.equal(css[0]!.value, '2px dotted #112233');
  assert.ok(!css.some((d) => d.prop === 'outline'), 'and not as an outline');
});

test('the stroke of the words is drawn as the stroke of the words again', () => {
  const look = appearanceOf({ WebkitTextStroke: '2px #ff0000' });
  const css = appearanceCss(look, 'text');
  assert.deepEqual(css.map((d) => d.prop), ['WebkitTextStroke', 'paintOrder']);
  assert.equal(css[0]!.value, '2px #ff0000');
});

test('the capacity is the channel\'s: the scene channel takes a value the old one would not', () => {
  /* a text mask is an SVG of the words as a data URL — 2000 characters of it is about 1500 characters of words, so the
     old channel could not write a long title's mask at all (M5 lifts the capacity) */
  const long = 'x'.repeat(3000);
  const look: GraphicAppearance = { strokes: [], shadows: [{ x: 0, y: 0, blur: 0, color: long }] };
  const old = appearanceCss(look, 'shape').find((d) => d.prop === 'filter');
  assert.ok(!old || old.value.length <= 2000, 'the old channel does not take it');
  const scene = appearanceCss(look, 'shape', { value: 16384 }).find((d) => d.prop === 'filter');
  assert.ok(scene, 'the scene channel draws it');
  assert.ok(scene!.value.includes(long), 'the whole value is there');
});

test('a ring and a shadow of one channel are both drawn: one property, both entries', () => {
  /* a shape with a shadow of its own (read from `box-shadow`) and a second stroke, a ring around it: both are drawn in
     `box-shadow`, and the model holds both — neither may be left out because the other wrote the same property */
  const look: GraphicAppearance = {
    strokes: [
      { width: 2, style: 'solid', color: '#ffffff', position: 'center' },
      { width: 3, style: 'solid', color: '#ff0000', position: 'outside' },
    ],
    shadows: [{ x: 0, y: 2, blur: 4, color: '#000000', channel: 'boxShadow' }],
  };
  const shape = appearanceCss(look, 'shape').find((d) => d.prop === 'boxShadow')!;
  assert.equal(shape.value, '0 0 0 3px #ff0000, 0px 2px 4px #000000', 'the ring and the shadow are in the one value');
  /* the words' ring is eight shadows in `text-shadow`, and the shadow read from `text-shadow` is in that list too */
  const words: GraphicAppearance = {
    strokes: [
      { width: 2, style: 'solid', color: '#ffffff', position: 'center' },
      { width: 3, style: 'solid', color: '#ff0000', position: 'outside' },
    ],
    shadows: [{ x: 1, y: 2, blur: 3, color: '#00ff00', channel: 'textShadow' }],
  };
  const text = appearanceCss(words, 'text').find((d) => d.prop === 'textShadow')!;
  assert.equal(text.value.split(', ').length, 9, 'the ring\'s eight and the shadow');
  assert.ok(text.value.endsWith('1px 2px 3px #00ff00'), 'the shadow is drawn, after the ring');
  /* nothing was left out, so nothing is said to be */
  assert.deepEqual(appearanceNotes(look, 'shape'), []);
  assert.deepEqual(appearanceNotes(words, 'text'), []);
});
