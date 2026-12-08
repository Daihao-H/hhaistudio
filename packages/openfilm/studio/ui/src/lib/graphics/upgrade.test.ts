/**
 * M4-1: the old web layers read into the graphic scene — and the scene written back.
 *
 * What this file pins (TR-M4-1.1):
 *   - an old layer's **words, its transform and its picture** are not lost when it is read into the scene;
 *   - the scene is **written down and read back**, and reading it again gives the same thing;
 *   - the old structure comes back out of the scene, so the two are one another's inverse.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENE_VERSION, layerIdOf, readScene, sceneToOld, serializeScene, upgradeLayer, upgradeScene, type OldWebLayer,
} from './upgrade.ts';

/** The old structure, as a page clip holds it: a page's own elements and what a person changed in them. */
const olds: OldWebLayer[] = [
  {
    at: '#title', kind: 'text', label: 'Main title', text: 'Hello there',
    style: { fontSize: '64px', color: '#ffffff', letterSpacing: '2px' },
    t: [12, -8], s: 1.5, r: 15,
  },
  { at: 'body > p', n: 2, kind: 'text', text: 'Second one', style: { opacity: 0.4 } },
  { at: '.logo', kind: 'image', resource: 'assets/logo.png', style: { borderRadius: '8px' } },
  { at: '#card', kind: 'box', hidden: true, locked: true, style: { backgroundColor: '#101010' } },
];

test('the old layers are read into the scene: the words, the transform and the picture are not lost', () => {
  const scene = upgradeScene(olds);
  assert.equal(scene.version, SCENE_VERSION);
  assert.equal(scene.layers.length, 4);

  const title = scene.layers[0]!;
  assert.equal(title.id, '#title');
  assert.equal(title.target?.at, '#title');
  assert.equal(title.type, 'text');
  assert.equal(title.name, 'Main title');
  assert.equal(title.text?.content, 'Hello there');
  assert.equal(title.text?.fontSize, 64);
  assert.equal(title.text?.letterSpacing, 2);
  assert.equal(title.transform.x, 12);
  assert.equal(title.transform.y, -8);
  assert.equal(title.transform.scaleX, 1.5);
  assert.equal(title.transform.scaleY, 1.5);
  assert.equal(title.transform.uniformScale, true);
  assert.equal(title.transform.rotation, 15);
  assert.equal(title.transform.opacity, 1);

  /* the second one is the second match of its selector: its address says so */
  const second = scene.layers[1]!;
  assert.equal(second.id, 'body > p#2');
  assert.equal(second.target?.n, 2);
  assert.equal(second.transform.opacity, 0.4, 'the opacity the person set is the layer’s own');

  /* the picture it draws is kept */
  assert.equal(scene.layers[2]!.resource, 'assets/logo.png');
  assert.equal(scene.layers[2]!.type, 'image');

  /* a hidden, locked layer says so */
  assert.equal(scene.layers[3]!.visible, false);
  assert.equal(scene.layers[3]!.locked, true);
  assert.equal(scene.layers[3]!.type, 'shape');
});

test('the scene is written down and read back, and reading it again gives the same thing', () => {
  const scene = upgradeScene(olds);
  const text = serializeScene(scene);
  const back = readScene(text);
  assert.deepEqual(back, scene, 'the scene that comes back is the scene that was written');
  /* reading is idempotent: the text of the text is the same text */
  assert.equal(serializeScene(back), text);
  assert.deepEqual(readScene(serializeScene(back)), back);
});

test('the scene is written down in one order, so the same scene always writes the same text', () => {
  const scene = upgradeScene(olds);
  assert.equal(serializeScene(scene), serializeScene(upgradeScene(olds)));
  /* the address of a layer is its selector, with its match number */
  assert.equal(layerIdOf({ at: '#a' }), '#a');
  assert.equal(layerIdOf({ at: '#a', n: 3 }), '#a#3');
});

test('the old structure comes back out of the scene: what the model holds is what the old structure had', () => {
  const scene = upgradeScene(olds);
  const back = sceneToOld(scene);
  assert.equal(back.length, 4);
  assert.equal(back[0]!.at, '#title');
  assert.equal(back[0]!.text, 'Hello there');
  assert.deepEqual(back[0]!.t, [12, -8]);
  assert.equal(back[0]!.s, 1.5);
  assert.equal(back[0]!.r, 15);
  assert.equal(back[1]!.n, 2);
  assert.equal(back[2]!.resource, 'assets/logo.png');
  assert.equal(back[3]!.hidden, true);
  assert.equal(back[3]!.locked, true);
});

test('a file that is not a scene is no scene, and nothing is thrown at the reader', () => {
  assert.deepEqual(readScene('not json at all'), { version: SCENE_VERSION, layers: [] });
  assert.deepEqual(readScene('[]'), { version: SCENE_VERSION, layers: [] });
  assert.deepEqual(readScene('{"version":2,"layers":"nope"}'), { version: 2, layers: [] });
  /* a layer that is not a layer is left out; the rest of the scene is still read */
  const one = readScene('{"version":1,"layers":[{"nope":true},{"id":"a","type":"text","name":"a","visible":true,"locked":false,"transform":{},"appearance":{}}]}');
  assert.equal(one.layers.length, 1);
  assert.equal(one.layers[0]!.id, 'a');
});

test('one old layer is read on its own, and the model holds what it said', () => {
  const layer = upgradeLayer({ at: '#x', kind: 'shape', style: { outline: '2px solid #ff0000' } });
  assert.equal(layer.id, '#x');
  assert.equal(layer.appearance.strokes.length, 1);
  assert.equal(layer.appearance.strokes[0]!.color, '#ff0000');
  assert.equal(layer.appearance.strokes[0]!.width, 2);
});
