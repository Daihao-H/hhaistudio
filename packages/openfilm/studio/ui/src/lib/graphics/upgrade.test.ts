/**
 * M4-1: the old web layers read into the graphic scene — and the scene written back.
 *
 * What this file pins (TR-M4-1.1):
 *   - an old layer's **words, its transform and its picture** are not lost when it is read into the scene;
 *   - the scene is **written down and read back**, and reading it again gives the same thing;
 *   - the old structure comes back out of the scene, so the two are one another's inverse.
 *
 * The old structure here is the **real** one: one entry of a page clip's `overrides` (the shape the runtime reads
 * and the document gate checks), not a shape made up for the model.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFilm } from '../../../../../src/film-doc.mjs';
import {
  SCENE_VERSION, layerIdOf, readScene, sceneToOld, serializeScene, upgradeLayer, upgradeScene, writeBack, writeNotesOf,
  type OldOverride, type OldWebLayer,
} from './upgrade.ts';
import type { GraphicScene } from './scene.ts';

/** The old structure, as a page clip holds it: a page's own elements and what a person changed in them. */
const olds: OldWebLayer[] = [
  {
    at: '#title', text: 'Hello there',
    style: { fontSize: '64px', color: '#ffffff', letterSpacing: '2px' },
    t: [12, -8], s: 1.5, r: 15,
    attrs: { 'data-layer-name': 'Main title' },
  },
  { at: 'body > p', n: 2, text: 'Second one', style: { opacity: 0.4 } },
  { at: '.logo', src: 'assets/logo.png', style: { borderRadius: '8px' } },
  { at: '#card', style: { backgroundColor: '#101010', visibility: 'hidden' }, lock: true },
];

test('the old layers are read into the scene: the words, the transform and the picture are not lost', () => {
  const scene = upgradeScene(olds);
  assert.equal(scene.version, SCENE_VERSION);
  assert.equal(scene.layers.length, 4);

  const title = scene.layers[0]!;
  assert.equal(title.id, '#title');
  assert.equal(title.target?.at, '#title');
  assert.equal(title.type, 'text');
  assert.equal(title.name, 'Main title', 'the name the page keeps on the element is the layer’s name');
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

test('the CSS the model does not own is kept as it was', () => {
  const scene = upgradeScene(olds);
  /* a rounded corner is not the model's business — but it may not be lost either */
  assert.deepEqual(scene.layers[2]!.extra, { borderRadius: '8px' });
  assert.equal(scene.layers[0]!.extra, undefined, 'a layer whose CSS is all the model’s own has nothing else');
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

test('a scene with rules and bindings is read back the same way', () => {
  /* the two things the model holds that the old structure has no place for: the responsive rules (with the layer's
     own place in the clip's time) and the template bindings. Both are written down and read back. */
  const scene: GraphicScene = {
    ...upgradeScene(olds),
    layers: [
      {
        ...upgradeScene(olds).layers[0]!,
        responsive: { pinToLayerId: '#card', pinEdges: ['left', 'top'], pinToClipTime: true, clipTimeMs: 1500 },
        templateBindings: [],
      },
      ...upgradeScene(olds).layers.slice(1),
    ],
  };
  const back = readScene(serializeScene(scene));
  assert.deepEqual(back, scene, 'the rules and the bindings come back as they were written');
  assert.equal(back.layers[0]!.responsive?.clipTimeMs, 1500, 'the layer’s own place in the clip’s time is kept');
  assert.deepEqual(back.layers[0]!.templateBindings, [], 'a layer written with no binding is read back with no binding');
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
  assert.equal(back[0]!.attrs?.['data-layer-name'], 'Main title', 'the name is on the element, as it was');
  assert.equal(back[1]!.n, 2);
  assert.equal(back[2]!.src, 'assets/logo.png');
  assert.equal(back[2]!.style?.borderRadius, '8px', 'the CSS the model does not own is written back as it was');
  assert.equal(back[3]!.lock, true);
  assert.equal(back[3]!.style?.visibility, 'hidden');
  /* what is written back is the shape the runtime reads — nothing else */
  for (const entry of back) {
    for (const key of Object.keys(entry)) {
      assert.ok(['at', 'n', 't', 's', 'r', 'style', 'text', 'src', 'lock', 'attrs'].includes(key),
        `${key} is one the runtime reads`);
    }
  }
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
  const layer = upgradeLayer({ at: '#x', style: { outline: '2px solid #ff0000' } });
  assert.equal(layer.id, '#x');
  assert.equal(layer.appearance.strokes.length, 1);
  assert.equal(layer.appearance.strokes[0]!.color, '#ff0000');
  assert.equal(layer.appearance.strokes[0]!.width, 2);
});

test('the clip’s own entry is not a layer, and the write-back keeps it', () => {
  /* the entry without an address is the clip's own (its fades): it says nothing about an element, so it is not a
     layer — and it is kept by the write-back, because it belongs to the clip */
  const current: OldOverride[] = [{ fade: [0.5, 0.25] }, { at: '#a', text: 'Hi' }];
  const scene = upgradeScene(current);
  assert.equal(scene.layers.length, 1, 'the clip’s own entry is not a layer');
  assert.equal(scene.layers[0]!.id, '#a');

  const back = writeBack(scene, current);
  assert.equal(back.length, 2, 'the list keeps its own entry and the layer');
  assert.deepEqual(back[0], { fade: [0.5, 0.25] }, 'the clip’s fades are kept as they were');
  assert.equal((back[1] as OldWebLayer).at, '#a');
});

test('the write-back keeps the entries the scene does not model', () => {
  /* an override a person made by hand for an element the scene does not hold stays where it was — the way the
     repository writes an edit into a clip (`film-overrides.ts` keeps the other entries) */
  const current: OldOverride[] = [
    { fade: [0.5, 0.25] },
    { at: '#a', text: 'Hi' },
    { at: '#hand-made', attrs: { class: 'x' } },
  ];
  /* the scene holds one layer of the three entries: the hand-made one is not in it */
  const scene = upgradeScene([{ at: '#a', text: 'Hi' }]);
  const back = writeBack(scene, current);
  assert.equal(back.length, 3);
  assert.deepEqual(back[2], { at: '#hand-made', attrs: { class: 'x' } }, 'the entry the scene does not model is kept');
});

test('the write-back keeps the list in its order — the runtime applies the entries in order', () => {
  /* the runtime paints the entries in the order they stand in, and the later one wins on an element two of them name
     (`src/overrides.mjs`): moving an entry would change the picture, so the list is rebuilt in place */
  const current: OldOverride[] = [
    { at: '.logo', style: { color: '#aaaaaa' } },
    { at: 'img.logo', style: { color: '#bbbbbb' } },
    { fade: [0.5, 0.25] },
  ];
  const scene = upgradeScene([{ at: 'img.logo', style: { color: '#bbbbbb' } }]);
  const back = writeBack(scene, current);
  assert.deepEqual(back.map((one) => (one as OldWebLayer).at ?? '(own)'), ['.logo', 'img.logo', '(own)'],
    'the entries keep their places');
  assert.deepEqual(back[1], { at: 'img.logo', style: { color: '#bbbbbb' } }, 'and the one the scene models is written in place');
});

test('the write-back keeps the list in its order, and the picture does not change', () => {
  /* the same element named by two selectors: the later entry wins, so a write-back that moved one of them would
     change the colour that is painted */
  const current: OldOverride[] = [
    { at: '.logo', style: { color: '#aaaaaa' } },
    { at: 'img.logo', style: { color: '#bbbbbb' } },
  ];
  const scene = upgradeScene([{ at: 'img.logo', style: { color: '#bbbbbb' } }]);
  const back = writeBack(scene, current);
  assert.deepEqual(back.map((one) => (one as OldWebLayer).at), ['.logo', 'img.logo']);
  const paint = (list: readonly OldOverride[]): string | undefined => {
    let color: string | undefined;
    for (const entry of list) {
      const value = (entry as OldWebLayer).style?.color;
      if (value != null) color = String(value);
    }
    return color;
  };
  assert.equal(paint(back), paint(current), 'the colour that is painted does not change');
});

test('the list stays within what the document takes, and the film still opens', () => {
  /* the document takes at most 200 overrides in one clip, and the clip’s own entry is one of them: the layers that do
     not fit are the last ones, and the list the write-back returns is one the document accepts */
  const current: OldOverride[] = [
    { fade: [0.5, 0.25] },
    ...Array.from({ length: 240 }, (_, i) => ({ at: `#L${i}` })),
  ];
  const scene = upgradeScene(current);
  const back = writeBack(scene, current);
  assert.equal(back.length, 200, 'the list holds at most what the document takes');
  assert.deepEqual(back[0], { fade: [0.5, 0.25] }, 'the clip’s own entry is kept');
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: back }] }],
  };
  assert.deepEqual(readFilm(film).problems, [], 'the film still opens');
  assert.ok(writeNotesOf(scene, current).some((note) => /at most 200 overrides/.test(note)),
    'and the reason the rest is not written is said');
});

test('what the write-back leaves out is said', () => {
  /* a layer with no address the document takes is not painted, and the words that are not written are said too */
  const scene = upgradeScene([{ at: '#ok' }]);
  scene.layers[0]!.target = { at: '' };
  scene.layers.push({ ...scene.layers[0]!, id: '#words', target: { at: '#words' } });
  scene.layers[1]!.text = { content: 'W'.repeat(2100) };
  const notes = writeNotesOf(scene);
  assert.ok(notes.some((note) => /has no address/.test(note)), 'the layer that is not painted is said');
  assert.ok(notes.some((note) => /words of/.test(note)), 'the words that are not written are said');
});

test('the notes do not say a layer lost its words when it never had any', () => {
  /* a layer that is read with a style of its own gets an empty text (`upgradeText`), and the page keeps its own words
     either way: saying the words were left out would be a lie */
  const scene = upgradeScene([{ at: '#box', style: { backgroundColor: '#101010' } }]);
  assert.deepEqual(writeNotesOf(scene), [], 'a shape with a style of its own has nothing to say');
});

test('a name the document would refuse is said', () => {
  /* the name of a layer, and the name of the look it wears, are written on the element: a name the document refuses
     is not written, and the page keeps its own */
  const scene = upgradeScene([{ at: '#a' }]);
  scene.layers[0]!.name = 'N'.repeat(5000);
  scene.layers[0]!.styleRef = 'javascript:alert(1)';
  const notes = writeNotesOf(scene);
  assert.ok(notes.some((note) => /name of the layer/.test(note)), 'the name that is not written is said');
  assert.ok(notes.some((note) => /name of the look/.test(note)), 'the name of the look is said');
});

test('the scene’s layers leave room for the clip’s own entry', () => {
  /* `sceneToOld` writes the scene’s layers, not the clip’s whole list: the caller says how much room is left */
  const scene = upgradeScene(Array.from({ length: 250 }, (_, i) => ({ at: `#L${i}` })));
  assert.equal(sceneToOld(scene).length, 200, 'the layers are written as far as the room allows');
  assert.equal(sceneToOld(scene, 199).length, 199, 'and the room the caller gives is the room the layers get');
  assert.equal(sceneToOld(scene, 0).length, 0);
});

test('the write-back writes the scene’s layers in the model’s order', () => {
  /* the panel’s order is the one way a person can say which layer lies on top, and the runtime paints the entries in
     the order they stand in — so the list the scene writes has to be the list the panel shows */
  const current: OldOverride[] = [{ at: '.shared', style: { fontSize: '40px', color: '#222222' } }];
  const scene = upgradeScene(current);
  const shared = scene.layers[0]!;
  /* the panel puts another layer under it */
  scene.layers = [{ ...shared, id: '#a', target: { at: '#a' } }, shared];
  const back = writeBack(scene, current);
  assert.deepEqual(back.map((one) => (one as OldWebLayer).at), ['#a', '.shared'],
    'the layers are written in the order the panel shows');
});

test('the entry the clip holds is merged into the model’s entry', () => {
  /* the model does not hold the animation channels of an entry, nor the attributes of the element that are not its
     name — they are kept, the way the repository writes an edit into a clip (`film-overrides.ts`) */
  const current: OldOverride[] = [{
    at: '#a',
    style: { color: '#ff0000' },
    anim: { opacity: { keys: [[0, 0], [1, 1]] } },
    attrs: { class: 'hero', title: 'ti' },
  }];
  const scene = upgradeScene(current);
  const back = writeBack(scene, current);
  assert.deepEqual((back[0] as OldWebLayer).anim, (current[0] as OldWebLayer).anim, 'the animation channels are kept');
  assert.deepEqual((back[0] as OldWebLayer).attrs, { class: 'hero', title: 'ti' }, 'the attributes are kept');
});

test('a layer whose words were cleared keeps them cleared', () => {
  /* the model holds no words for it, but the clip says the words are empty — the write-back keeps them empty, or the
     page’s own words would come back */
  const current: OldOverride[] = [{ at: '#a', text: '' }];
  const scene = upgradeScene(current);
  const back = writeBack(scene, current);
  assert.equal((back[0] as OldWebLayer).text, '', 'the cleared words are kept');
});

test('the properties that do not fit into the style are said', () => {
  /* the document takes at most 24 properties in an override’s style, and the model’s own declarations come first */
  const scene = upgradeScene([{ at: '#a', style: { backgroundColor: '#333333' } }]);
  const own: Record<string, string> = {};
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') own[`gap${letter}`] = '1px';
  scene.layers[0]!.extra = own;
  const notes = writeNotesOf(scene);
  assert.ok(notes.some((note) => /do not fit into the style/.test(note)), 'the properties that did not fit are said');
});
