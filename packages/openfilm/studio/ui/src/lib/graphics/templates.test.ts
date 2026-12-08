/**
 * M4-6: a template of the project, and the instances that use it.
 *
 * What this file pins (TR-M4-6.1):
 *   - **two instances do not see each other**: each is its own copy, with its own values;
 *   - **the template is not changed** by an instance — it is the same before and after;
 *   - the **bindings are written down** and read back;
 *   - **a delete is one change, and the undo puts the template back**.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphicLayer, graphicScene } from '../testing/fixtures.ts';
import {
  bindingsOf, instantiate, paramOf, readTemplate, removeTemplate, restoreTemplate, serializeTemplate, type GraphicTemplate,
} from './templates.ts';

const template: GraphicTemplate = {
  id: 'lower-third',
  name: 'Lower third',
  params: [
    { param: 'title', type: 'text', layerId: 'title' },
    { param: 'accent', type: 'color', layerId: 'title' },
    { param: 'scale', type: 'size', layerId: 'title' },
    { param: 'place', type: 'position', layerId: 'title' },
    { param: 'show', type: 'boolean', layerId: 'title' },
  ],
  slots: [{ layerId: 'logo', label: 'Your picture' }],
  scene: graphicScene([
    graphicLayer('title', { type: 'text', text: { content: 'Title' } }),
    graphicLayer('logo', { type: 'image' }),
  ]),
};

test('an instance is a copy of the template with the values put in', () => {
  const instance = instantiate(template, [
    { param: 'title', value: 'My show' },
    { param: 'accent', value: '#ff0000' },
    { param: 'scale', value: 2 },
    { param: 'place', value: [10, 20] },
    { param: 'show', value: false },
  ]);
  const title = instance.layers[0]!;
  assert.equal(title.text?.content, 'My show');
  assert.equal(title.appearance.fill?.color, '#ff0000');
  assert.equal(title.transform.scaleX, 2);
  assert.deepEqual([title.transform.x, title.transform.y], [10, 20]);
  assert.equal(title.visible, false);
  assert.equal(instance.templateId, 'lower-third');
});

test('two instances do not see each other, and the template is not changed', () => {
  const before = JSON.stringify(template);
  const one = instantiate(template, [{ param: 'title', value: 'One' }]);
  const two = instantiate(template, [{ param: 'title', value: 'Two' }]);
  assert.equal(one.layers[0]!.text?.content, 'One');
  assert.equal(two.layers[0]!.text?.content, 'Two');
  /* changing one instance does not reach the other */
  one.layers[0]!.text!.content = 'Changed';
  assert.equal(two.layers[0]!.text?.content, 'Two');
  assert.equal(template.scene.layers[0]!.text?.content, 'Title', 'the template still says what it said');
  assert.equal(JSON.stringify(template), before, 'the template is byte for byte the same');
});

test('the bindings are written down on the layers, and read back', () => {
  const instance = instantiate(template, [{ param: 'title', value: 'My show' }, { param: 'scale', value: 2 }]);
  assert.deepEqual(bindingsOf(instance), [{ param: 'title', value: 'My show' }, { param: 'scale', value: 2 }]);
  const text = JSON.stringify(instance);
  const back = JSON.parse(text) as typeof instance;
  assert.deepEqual(back.layers[0]!.templateBindings, [{ param: 'title', value: 'My show' }, { param: 'scale', value: 2 }]);
});

test('a binding that names no parameter, or a value of the wrong kind, changes nothing', () => {
  const instance = instantiate(template, [
    { param: 'nope', value: 'x' },
    { param: 'title', value: 42 as unknown as string },
    { param: 'scale', value: -1 },
  ]);
  assert.equal(instance.layers[0]!.text?.content, 'Title', 'the words are as the template says');
  assert.equal(instance.layers[0]!.transform.scaleX, 1);
  assert.deepEqual(bindingsOf(instance), [], 'nothing that was not understood is remembered');
});

test('the template is written down and read back', () => {
  const text = serializeTemplate(template);
  const back = readTemplate(text);
  assert.ok(back);
  assert.equal(back!.id, 'lower-third');
  assert.equal(back!.name, 'Lower third');
  assert.equal(back!.params.length, 5);
  assert.equal(back!.slots?.[0]?.layerId, 'logo');
  assert.equal(back!.scene.layers.length, 2);
  /* a file that is not a template is no template */
  assert.equal(readTemplate('not json'), null);
  assert.equal(readTemplate('{}'), null);
  assert.equal(readTemplate('{"id":"x"}'), null);
});

test('the parameter of a template is found by its name', () => {
  assert.equal(paramOf(template, 'accent')?.type, 'color');
  assert.equal(paramOf(template, 'nope'), null);
});

test('a delete is one change, and the undo puts the template back', () => {
  const list = [template, { ...template, id: 'other', name: 'Other' }];
  const after = removeTemplate(list, 'lower-third');
  assert.deepEqual(after.map((t) => t.id), ['other']);
  /* the undo: the list as it was */
  const back = restoreTemplate(after, template);
  assert.deepEqual(back.map((t) => t.id), ['other', 'lower-third']);
  assert.deepEqual(back.find((t) => t.id === 'lower-third'), template, 'the template itself is the same one');
});
