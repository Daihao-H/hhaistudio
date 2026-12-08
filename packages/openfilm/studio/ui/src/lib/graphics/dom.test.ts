/**
 * M4-1: the scene written back as the DOM and CSS the runtime honours.
 *
 * The adaptation is checked against **the runtime's own code** (`src/overrides.mjs`), not against a stand-in: the
 * instructions the scene compiles to are put on a fake element by the very function the player uses, and what the
 * element ends up carrying is read back. So the test says what the browser will do, not what a copy of it would do.
 *
 * And it is checked against **the document's own gate** (`src/film-doc.mjs`): what the scene writes back has to be a
 * `film.html` the project can open again — a property name the gate does not take would make the whole file
 * unreadable.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { override } from '../../../../../src/overrides.mjs';
import { readFilm } from '../../../../../src/film-doc.mjs';
import { domInstructions, layerInstruction, layerStyle, maskNotesOf, writeNotesOf } from './dom.ts';
import { upgradeScene, type OldWebLayer } from './upgrade.ts';
import { appearanceCss } from './appearance.ts';

/** An element that records what is put on it, the way a DOM element would. */
const fakeElement = (localName: string, words = 'Hello') => {
  const props = new Map<string, { value: string; priority: string }>();
  const attrs = new Map<string, string | null>();
  const element = {
    localName,
    style: {
      getPropertyValue: (prop: string) => props.get(prop)?.value ?? '',
      getPropertyPriority: (prop: string) => props.get(prop)?.priority ?? '',
      setProperty: (prop: string, value: string, priority = '') => { props.set(prop, { value, priority }); },
      removeProperty: (prop: string) => { props.delete(prop); },
    },
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => { attrs.set(name, value); },
    removeAttribute: (name: string) => { attrs.set(name, null); },
    childNodes: [{ nodeType: 3, data: words }] as unknown[],
    children: [] as unknown[],
    ownerDocument: null as unknown,
    replaceChildren: (...nodes: unknown[]) => { element.childNodes = nodes; },
  };
  element.ownerDocument = {
    createElement: () => fakeElement('br'),
    createTextNode: (data: string) => ({ nodeType: 3, data }),
  };
  return { element, props, attrs };
};

/** The clip the runtime paints: a page's window with the elements in it. */
const fakeClip = (elements: Record<string, unknown[]>) => ({
  win: { document: { querySelectorAll: (selectors: string) => elements[selectors] ?? [] } },
  touched: new Map(),
  found: [] as unknown[],
});

test('a scene is compiled into the instructions the runtime reads', () => {
  const olds: OldWebLayer[] = [
    { at: '#title', text: 'Hello there', style: { color: '#ffffff', fontSize: '64px' }, t: [10, 20], s: 2, r: 30 },
    { at: '.logo', src: 'assets/logo.png' },
  ];
  const scene = upgradeScene(olds);
  const instructions = domInstructions(scene);
  assert.equal(instructions.length, 2);
  assert.deepEqual(instructions[0]!.t, [10, 20]);
  assert.equal(instructions[0]!.s, 2);
  assert.equal(instructions[0]!.r, 30);
  assert.equal(instructions[0]!.text, 'Hello there');
  assert.equal(instructions[0]!.style?.color, '#ffffff');
  assert.equal(instructions[0]!.style?.fontSize, '64px');
  assert.equal(instructions[1]!.src, 'assets/logo.png');
});

test('the instructions put the layer on the element, the way the player does it', () => {
  const scene = upgradeScene([
    { at: '#title', text: 'Hello there', style: { color: '#ffffff', fontSize: '64px' }, t: [10, 20], s: 2, r: 30 },
  ]);
  const { element, props } = fakeElement('h1', 'Old words');
  const clip = fakeClip({ '#title': [element] });
  override(clip as never, domInstructions(scene) as never);
  assert.equal(props.get('translate')?.value, '10px 20px');
  assert.equal(props.get('scale')?.value, '2');
  assert.equal(props.get('rotate')?.value, '30deg');
  assert.equal(props.get('color')?.value, '#ffffff');
  assert.equal(props.get('font-size')?.value, '64px');
  /* the words are the ones the scene holds */
  assert.equal((element.childNodes[0] as { data: string }).data, 'Hello there');
});

test('the element keeps what the scene did not say: a layer with nothing to say is not painted at all', () => {
  const scene = upgradeScene([{ at: '#plain' }]);
  const { element, props } = fakeElement('div');
  const clip = fakeClip({ '#plain': [element] });
  override(clip as never, domInstructions(scene) as never);
  assert.equal(props.size, 0, 'nothing is written on the element');
  const instruction = layerInstruction(scene.layers[0]!);
  assert.equal(instruction?.at, '#plain');
  assert.equal(instruction?.t, undefined);
  assert.equal(instruction?.style, undefined);
});

test('the CSS of a layer is the look and the words, and nothing else', () => {
  const scene = upgradeScene([
    { at: '#title', text: 'Hi', style: { color: '#ff0000', fontSize: '40px', letterSpacing: '2px', lineHeight: '1.5' } },
  ]);
  const style = layerStyle(scene.layers[0]!);
  assert.equal(style.color, '#ff0000');
  assert.equal(style.fontSize, '40px');
  assert.equal(style.letterSpacing, '2px');
  assert.equal(style.lineHeight, '1.5');
  assert.equal(style.whiteSpace, undefined, 'what the page says about the wrapping stays the page’s own');
});

test('a hidden layer is hidden the way the old structure hides one: with visibility', () => {
  const scene = upgradeScene([{ at: '#gone', style: { visibility: 'hidden' } }]);
  const { element, props } = fakeElement('div');
  const clip = fakeClip({ '#gone': [element] });
  override(clip as never, domInstructions(scene) as never);
  assert.equal(props.size, 1);
  assert.equal(props.get('visibility')?.value, 'hidden');
});

test('what the scene writes back is a film.html the document gate accepts', () => {
  /* the gate only takes a property in camelCase or a custom property, and only the fields the runtime reads: a
     property name with a hyphen in it would make the whole project unreadable */
  const scene = upgradeScene([
    {
      at: '#title', text: 'Hello there',
      style: { color: '#ffffff', fontSize: '64px', outline: '2px solid #ff0000', outlineOffset: '-2px' },
      t: [10, 20], s: 2, r: 30,
      attrs: { 'data-layer-name': 'Main title' },
      lock: true,
    },
    { at: '.logo', src: 'assets/logo.png', style: { borderRadius: '8px' } },
  ]);
  const instructions = domInstructions(scene);
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: instructions }] }],
  };
  const { problems } = readFilm(film);
  assert.deepEqual(problems, [], 'the scene written back opens as a film.html again');
});

test('a text mask cuts the layers under it: the mask is in the instructions', () => {
  /* the mask is drawn in the box of the layer it cuts, and the words are placed relative to that box */
  const scene = upgradeScene([
    { at: '.photo', style: { backgroundColor: '#333333' } },
    { at: '#title', text: 'Hello there', style: { fontSize: '64px' } },
  ]);
  scene.layers[1]!.appearance.textMask = true;
  const boxes = { '#title': { x: 300, y: 120, w: 200, h: 60 }, '.photo': { x: 280, y: 100, w: 400, h: 120 } };
  const instructions = domInstructions(scene, boxes);
  const photo = instructions.find((one) => one.at === '.photo')!;
  assert.ok(photo.style?.maskImage, 'the layer under the mask is cut by the words');
  assert.match(String(photo.style?.maskImage), /^url\("data:image\/svg\+xml,/);
  assert.equal(photo.style?.maskSize, '100% 100%');
  assert.equal(photo.style?.maskRepeat, 'no-repeat');
  /* the mask layer itself is not cut */
  const title = instructions.find((one) => one.at === '#title')!;
  assert.equal(title.style?.maskImage, undefined);

  /* without the boxes there is no shape to cut with: nothing is cut */
  const without = domInstructions(scene);
  assert.equal(without.find((one) => one.at === '.photo')!.style?.maskImage, undefined);
});

test('what the scene writes back is a film.html the document gate accepts — the mask and all', () => {
  /* the gate takes a style's value only when it is at most 2000 characters: a mask that is longer is not written */
  const scene = upgradeScene([
    { at: '.photo', style: { backgroundColor: '#333333' } },
    { at: '#title', text: 'Hello there', style: { fontSize: '64px' } },
  ]);
  scene.layers[1]!.appearance.textMask = true;
  const boxes = { '#title': { x: 300, y: 120, w: 200, h: 60 }, '.photo': { x: 280, y: 100, w: 400, h: 120 } };
  const withMask = domInstructions(scene, boxes);
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: withMask }] }],
  };
  const { problems } = readFilm(film);
  assert.deepEqual(problems, [], 'the mask does not break the document');
});

test('the write-back writes only what the gate takes: a film that cannot be read is worse than a lost property', () => {
  /* a name is cleaned; a name or a style reference that would still be refused is not written at all */
  const scene = upgradeScene([
    { at: '#a', attrs: { 'data-layer-name': ' Title ', 'data-layer-style': 'brand\t' } },
    { at: '#b', text: 'W'.repeat(2100) },
    { at: '#c', src: '/outside.png', style: { 'bad-key': '1px', borderRadius: 'x'.repeat(2100) } },
  ]);
  scene.layers[2]!.transform.scaleX = 0;
  scene.layers[2]!.transform.scaleY = 0;
  scene.layers[2]!.transform.uniformScale = true;
  const instructions = domInstructions(scene);
  assert.deepEqual(instructions[0]!.attrs, { 'data-layer-name': 'Title', 'data-layer-style': 'brand' },
    'the name and the style reference are cleaned the way the gate takes them');
  assert.equal(instructions[1]!.text, undefined, 'words the gate would refuse are not written');
  assert.equal(instructions[2]!.src, undefined, 'a picture outside the project is not written');
  assert.equal(instructions[2]!.s, undefined, 'a scale the gate would refuse is not written');
  assert.equal(instructions[2]!.style?.['bad-key'], undefined, 'a key the gate would refuse is not written');
  assert.equal(instructions[2]!.style?.borderRadius, undefined, 'a value the gate would refuse is not written');
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: instructions }] }],
  };
  assert.deepEqual(readFilm(film).problems, [], 'the film still opens');

  /* and a layer that already fills the document's own limit of properties is not cut by a mask */
  const own: Record<string, string> = { backgroundColor: '#333333' };
  for (const letter of 'abcdefghijklmnopqrstuvw') own[`gap${letter}`] = '1px';
  const full = upgradeScene([
    { at: '.photo', style: own },
    { at: '#title', text: 'Hello there' },
  ]);
  full.layers[1]!.appearance.textMask = true;
  const boxes = { '#title': { x: 300, y: 120, w: 200, h: 60 }, '.photo': { x: 280, y: 100, w: 400, h: 120 } };
  const cut = domInstructions(full, boxes);
  assert.equal(Object.keys(cut[0]!.style ?? {}).length, 24, 'the layer keeps the properties the document takes');
  assert.equal(cut[0]!.style?.maskImage, undefined, 'the mask does not fit: it is not applied');
  const fullFilm = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: cut }] }],
  };
  assert.deepEqual(readFilm(fullFilm).problems, [], 'and the film still opens');
  assert.ok(maskNotesOf(full, boxes).some((note) => /would not fit into the style/.test(note)),
    'and the reason is said');
});

test('the gate takes words only as text, and a property of the layer’s own may be called toString', () => {
  const scene = upgradeScene([
    { at: '#a', style: { toString: '1px', borderRadius: '8px' } },
    { at: '#b', text: 'Hi' },
  ]);
  /* a layer's own CSS may carry a name that Object.prototype also has: it is the layer's own property, and it is
     written — `key in out` would have taken it for one the model had already written */
  assert.equal(layerStyle(scene.layers[0]!)['toString'], '1px');
  assert.equal(layerStyle(scene.layers[0]!).borderRadius, '8px');

  /* an array and a String object have a length too, and the gate takes words only as text */
  (scene.layers[1]!.text as { content: unknown }).content = ['a', 'b'];
  const instructions = domInstructions(scene);
  assert.equal(instructions[1]!.text, undefined, 'words that are not text are not written');
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: instructions }] }],
  };
  assert.deepEqual(readFilm(film).problems, [], 'the film still opens');
});

test('a look with more rings than the document can hold is written back as far as it fits', () => {
  /* the rings of a look share one property, and a style's value may be at most 2000 characters: the rings that do
     not fit are not written — but the ones that do fit are, and the preview and the write-back draw the same rings */
  const scene = upgradeScene([{ at: '#ring' }]);
  scene.layers[0]!.appearance.strokes = Array.from({ length: 200 }, (_, i) => ({
    width: 2 + i, style: 'solid' as const, color: '#ff0000', position: 'outside' as const,
  }));
  const instructions = domInstructions(scene);
  const written = String(instructions[0]!.style?.boxShadow ?? '');
  assert.ok(written.length > 0, 'the rings are written, not dropped');
  assert.ok(written.length <= 2000, 'and what is written fits into the document');
  const preview = appearanceCss(scene.layers[0]!.appearance, 'shape').find((d) => d.prop === 'boxShadow');
  assert.equal(preview?.value, written, 'the preview and the write-back draw the same rings');
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: instructions }] }],
  };
  assert.deepEqual(readFilm(film).problems, [], 'the film still opens');
});

test('a scene with more layers than the document takes is written back as far as it fits', () => {
  /* the document takes at most 200 overrides in one clip, and one layer is one override: a scene with more layers
     than that cannot be written whole — and a film that cannot be read is worse than a scene that lost some layers */
  const olds: OldWebLayer[] = Array.from({ length: 260 }, (_, i) => ({ at: `#l${i}` }));
  const scene = upgradeScene(olds);
  const instructions = domInstructions(scene);
  assert.equal(instructions.length, 200, 'the document takes at most 200 overrides in one clip');
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: instructions }] }],
  };
  assert.deepEqual(readFilm(film).problems, [], 'the film still opens');
  assert.ok(writeNotesOf(scene).some((note) => /at most 200 overrides/.test(note)),
    'and the reason the rest is not written is said');
});
