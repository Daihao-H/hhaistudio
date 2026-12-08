/**
 * M4-1: the scene written back as the DOM and CSS the runtime honours.
 *
 * The adaptation is checked against **the runtime's own code** (`src/overrides.mjs`), not against a stand-in: the
 * instructions the scene compiles to are put on a fake element by the very function the player uses, and what the
 * element ends up carrying is read back. So the test says what the browser will do, not what a copy of it would do.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { override } from '../../../../../src/overrides.mjs';
import { domInstructions, layerInstruction, layerStyle } from './dom.ts';
import { upgradeScene, type OldWebLayer } from './upgrade.ts';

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
    { at: '#title', kind: 'text', text: 'Hello there', style: { color: '#ffffff', fontSize: '64px' }, t: [10, 20], s: 2, r: 30 },
    { at: '.logo', kind: 'image', resource: 'assets/logo.png' },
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
    { at: '#title', kind: 'text', text: 'Hello there', style: { color: '#ffffff', fontSize: '64px' }, t: [10, 20], s: 2, r: 30 },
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
  const scene = upgradeScene([{ at: '#plain', kind: 'shape' }]);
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
    { at: '#title', kind: 'text', text: 'Hi', style: { color: '#ff0000', fontSize: '40px', letterSpacing: '2px', lineHeight: '1.5' } },
  ]);
  const style = layerStyle(scene.layers[0]!);
  assert.equal(style.color, '#ff0000');
  assert.equal(style.fontSize, '40px');
  assert.equal(style.letterSpacing, '2px');
  assert.equal(style.lineHeight, '1.5');
  assert.equal(style.whiteSpace, undefined, 'what the page says about the wrapping stays the page’s own');
});

test('a hidden layer is hidden the way the old structure hides one: with visibility', () => {
  const scene = upgradeScene([{ at: '#gone', kind: 'shape', hidden: true }]);
  const { element, props } = fakeElement('div');
  const clip = fakeClip({ '#gone': [element] });
  override(clip as never, domInstructions(scene) as never);
  assert.equal(props.size, 1);
  assert.equal(props.get('visibility')?.value, 'hidden');
});
