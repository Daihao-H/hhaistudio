import { test } from 'node:test';
import assert from 'node:assert/strict';
import { override, paintList, restore, standsInFor } from './overrides.mjs';
import { GRAPHIC_SCENE_ATTR } from './graphic-scene.mjs';

/**
 * The runtime painting a clip's page by its scene (M5): a clip that carries one is painted in the order the scene
 * says, a clip that carries none is painted exactly as it was.
 */

/** An element as the runtime uses it: its inline style, set and read back by name. */
function element(localName = 'div') {
  const props = new Map();
  const attrs = new Map();
  return {
    localName, childNodes: [], children: [],
    style: {
      setProperty: (name, value, priority = '') => props.set(name, [value, priority]),
      removeProperty: (name) => props.delete(name),
      getPropertyValue: (name) => props.get(name)?.[0] ?? '',
      getPropertyPriority: (name) => props.get(name)?.[1] ?? '',
    },
    props, attrs,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
  };
}

/** A page as the runtime reads it: its elements, found by their selector. */
const winWith = (dom) => ({ document: { querySelectorAll: (at) => dom[at] ?? [] } });

/** A clip as the timeline keeps it, with the attributes the scene is written in. */
const clip = (win, { attrs, overrides, row } = {}) => ({
  win, touched: new Map(), found: [], ...(attrs ? { attrs } : {}), ...(overrides ? { overrides } : {}), ...(row ? { row } : {}),
});

/** The scene as the document writes it: its layers (with their pictures) and the order they are painted in. */
const sceneOf = (layers, paint) => JSON.stringify({ version: 2, layers, paint });

test('a clip without a scene is painted exactly as it was: its own list, in its order', () => {
  const title = element();
  const win = winWith({ '#title': [title] });
  const own = [{ at: '#title', style: { color: 'red' } }];
  const c = clip(win, { overrides: own });

  const painted = paintList(c);

  assert.deepEqual(painted, own, 'the list that was painted is the clip\'s own list');
  assert.deepEqual(title.props.get('color'), ['red', 'important'], 'the element is painted');
  assert.equal(c.found[0], true, 'the entry found its element');
  assert.equal(c.painted, undefined, 'a clip without a scene keeps no other list: what is said about it is its own');
});

test('override() is unchanged: the list is painted in its order, the later one wins, and the clip\'s own entry paints nothing', () => {
  const title = element();
  const win = winWith({ '#title': [title] });
  const c = clip(win);
  const list = [
    { fade: [0, 0] },
    { at: '#title', style: { color: 'red' } },
    { at: '#title', style: { color: 'blue' } },
  ];

  override(c, list);

  assert.deepEqual(title.props.get('color'), ['blue', 'important'], 'the later entry wins on the element they share');
  assert.equal(c.found[0], undefined, 'the clip\'s own entry (its fades) is not an element\'s: it finds nothing');
  assert.equal(c.found[1], true);
  assert.equal(c.found[2], true);

  restore(c);
  assert.equal(title.props.size, 0, 'taken away, nothing left behind');
  assert.equal(c.found.length, 0);
});

test('a clip with a scene is painted in the scene\'s order: its layers and the entries it keeps, interleaved', () => {
  const title = element();
  const box = element();
  const win = winWith({ '#title': [title], '#box': [box] });
  const picture = { at: '#title', style: { color: 'blue' } };
  const kept = { at: '#title', style: { color: 'orange', opacity: 0.5 } };
  /* the clip's own list as the document holds it: its own entry (its fades) first, then the entry the scene keeps */
  const own = [{ fade: [0, 0] }, kept];
  const c = clip(win, {
    overrides: own,
    attrs: { [GRAPHIC_SCENE_ATTR]: sceneOf([{ id: 'title', picture }, { id: 'box', picture: { at: '#box', style: { width: 10 } } }], [{ layer: 0 }, { keep: 1 }, { layer: 1 }]) },
  });

  const painted = paintList(c, c.overrides, own);

  assert.deepEqual(painted, [picture, kept, { at: '#box', style: { width: 10 } }], 'the scene\'s order: a layer, the entry it keeps, a layer');
  assert.deepEqual(title.props.get('color'), ['orange', 'important'], 'the entry painted later wins on the element they share');
  assert.deepEqual(title.props.get('opacity'), ['0.5', 'important']);
  assert.deepEqual(box.props.get('width'), ['10px', 'important'], 'the scene\'s own layer is painted too');
  assert.deepEqual(c.found, [true, true, true], 'each painted entry found its element');
  assert.equal(c.painted, painted, 'the list that was painted is kept on the clip');
});

test('a scene that does not read is not painted: the clip\'s own list is, and nothing is thrown', () => {
  const title = element();
  const win = winWith({ '#title': [title] });
  const own = [{ at: '#title', style: { color: 'red' } }];
  for (const scene of ['{ not json at all', JSON.stringify({ version: 1, layers: [{ id: 'a', picture: { at: '#title' } }], paint: [{ layer: 0 }] }), JSON.stringify({ version: 2, layers: [], paint: [] })]) {
    const c = clip(win, { overrides: own, attrs: { [GRAPHIC_SCENE_ATTR]: scene } });
    const painted = paintList(c, c.overrides, own);
    assert.deepEqual(painted, own, `the clip's own list is painted: ${scene.slice(0, 24)}`);
    assert.equal(c.painted, undefined, 'a scene that does not read is no scene');
  }
  assert.deepEqual(title.props.get('color'), ['red', 'important'], 'the clip\'s own entry is painted as it was');
});

test('a preview that holds the clip\'s entries in the same places replaces the entries the scene keeps', () => {
  const title = element();
  const win = winWith({ '#title': [title] });
  const picture = { at: '#title', style: { color: 'blue' } };
  const own = [{ fade: [0, 0] }, { at: '#title', style: { color: 'orange' } }];
  /* what the Properties panel previews: the clip's own list, its entries changed where they stand */
  const preview = [{ fade: [0, 0] }, { at: '#title', style: { color: 'green' } }];
  const c = clip(win, {
    overrides: own,
    attrs: { [GRAPHIC_SCENE_ATTR]: sceneOf([{ id: 'title', picture }], [{ layer: 0 }, { keep: 1 }]) },
  });

  assert.equal(standsInFor(preview, own), true, 'the preview stands in for the clip\'s own list');
  const painted = paintList(c, preview, preview);

  assert.deepEqual(painted, [picture, preview[1]], 'the preview stands in for the entries the scene keeps');
  assert.deepEqual(title.props.get('color'), ['green', 'important'], 'the preview\'s entry is painted over the scene\'s layer');
  assert.equal(title.props.get('opacity'), undefined, 'the clip\'s own entry is not painted: it paints nothing');
});

test('a preview that does not hold the clip\'s entries in the same places is not painted by the scene\'s order', () => {
  /* a list with an entry more, or one that is not the clip's own: the scene's `keep` items count in the document's
     list, so they are painted from it — the scene as the document wrote it, never another entry in their place */
  const title = element();
  const win = winWith({ '#title': [title] });
  const picture = { at: '#title', style: { color: 'blue' } };
  const own = [{ fade: [0, 0] }, { at: '#title', style: { color: 'orange' } }];
  const scene = sceneOf([{ id: 'title', picture }], [{ layer: 0 }, { keep: 1 }]);
  const longer = [{ fade: [0, 0] }, { at: '#title', style: { color: 'green' } }, { at: '#title', style: { color: 'red' } }];
  const other = [{ at: '#title', style: { color: 'red' } }, { at: '#title', style: { color: 'green' } }];

  assert.equal(standsInFor(longer, own), false, 'an entry more does not stand in');
  assert.equal(standsInFor(other, own), false, 'nor does a list whose entries are not the clip\'s own');

  for (const preview of [longer, other]) {
    const c = clip(win, { overrides: own, attrs: { [GRAPHIC_SCENE_ATTR]: scene } });
    const painted = paintList(c, preview, standsInFor(preview, own) ? preview : own);
    assert.deepEqual(painted, [picture, own[1]], 'the scene is painted as the document wrote it');
    assert.deepEqual(title.props.get('color'), ['orange', 'important']);
  }
});
