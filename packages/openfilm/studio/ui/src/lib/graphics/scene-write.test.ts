/**
 * M5: the scene written into the clip's own channel — the model whole, the picture whole, and the order everything is
 * painted in.
 *
 * What this file pins:
 *   - **nothing is lost**: the model read back from the section is the model that was written (motion and attributes
 *     included), and an entry the scene holds is in the section while an entry no scene holds stays in the clip's list;
 *   - **the order is kept**: a scene read from a clip and written straight back is painted in the order it was painted
 *     in, kept entries included;
 *   - **a write is whole or nothing**: one thing that does not fit the channel stops the write and is said by name;
 *   - **the capacity is the channel's**: a text mask the old channel could not hold is written here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GRAPHIC_SCENE_ATTR, GRAPHIC_SCENE_LIMITS, GRAPHIC_SCENE_VERSION, graphicSceneList, readGraphicScene, sceneRefusals,
} from '../../../../../src/graphic-scene.mjs';
import { readFilm } from '../../../../../src/film-doc.mjs';
import type { GraphicScene } from './scene.ts';
import {
  readSceneSection, sceneOfClip, upgradeScene, writeScene, writeSceneRefusalText,
  type OldOverride, type OldWebLayer,
} from './upgrade.ts';

/** The address of an entry, as the runtime paints it. */
const keyOf = (entry: { at?: string; n?: number }): string => JSON.stringify([entry.at ?? null, entry.n ?? null]);

/** The list the runtime paints for a written clip: the section's order, over the list the write left behind. */
const painted = (section: string, overrides: readonly OldOverride[]) => graphicSceneList(readGraphicScene(section), overrides);

/** A page clip's list, as the document holds it — with the section it carries, when it has one. */
const clip = (overrides: OldOverride[], section?: string) => ({
  id: 'edit', src: 'scenes/a.html', at: 1, time: [0, 4], overrides,
  ...(section ? { attrs: { [GRAPHIC_SCENE_ATTR]: section } } : {}),
});

const olds: OldWebLayer[] = [
  {
    at: '#title', text: 'Hello there',
    style: { fontSize: '64px', color: '#ffffff', letterSpacing: '2px', boxShadow: '0 2px 4px #000000' },
    t: [12, -8], s: 1.5, r: 15,
    attrs: { 'data-layer-name': 'Main title', 'data-note': 'a note', class: null },
    anim: { opacity: { keys: [[0, 0], [1, 1]], easing: 'easeInOut' } },
  },
  { at: 'body > p', n: 2, text: 'Second one', style: { opacity: 0.4 } },
  { at: '.logo', src: 'assets/logo.png', style: { borderRadius: '8px' } },
  { at: '#card', style: { backgroundColor: '#101010', visibility: 'hidden' }, lock: true },
];

test('the scene read from a clip is written whole, and read back as the same model', () => {
  const scene = upgradeScene(olds);
  const write = writeScene(scene, olds);
  assert.equal(write.written, true, write.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.deepEqual(write.refusals, []);
  /* the model comes back as it was written — the animation and the element's own attributes included */
  assert.deepEqual(readSceneSection(write.section), scene);
  /* the words, the transform and the picture are in the picture too */
  const list = painted(write.section, write.overrides);
  assert.equal(list[0]!.text, 'Hello there');
  assert.deepEqual(list[0]!.t, [12, -8]);
  assert.equal(list[2]!.src, 'assets/logo.png');
  assert.deepEqual(list[0]!.anim, olds[0]!.anim);
  assert.equal((list[0]!.attrs as Record<string, unknown>)['data-note'], 'a note');
  assert.equal((list[0]!.attrs as Record<string, unknown>).class, null);
  /* a shadow read from a box-shadow is drawn as a box-shadow again (Q-M4-①) */
  assert.match(String((list[0]!.style as Record<string, unknown>).boxShadow), /0px 2px 4px/);
  assert.equal((list[0]!.style as Record<string, unknown>).filter, undefined);
});

test('a scene written straight back is painted in the order it was painted in', () => {
  const scene = upgradeScene(olds);
  const write = writeScene(scene, olds);
  assert.deepEqual(painted(write.section, write.overrides).map(keyOf), olds.map(keyOf));
  /* the clip's list holds nothing the scene took over, and nothing else was added to it */
  assert.deepEqual(write.overrides, []);
  assert.equal(write.modelled, olds.length);
  assert.deepEqual(write.removed, []);
});

test('an entry no scene holds is kept in the clip\'s list, and painted where it stood', () => {
  const kept: OldWebLayer = { at: '#hand', text: 'made by hand' };
  const current: OldOverride[] = [olds[0]!, kept, olds[1]!, { fade: [0.2, 0.2] }];
  const scene = upgradeScene([olds[0]!, olds[1]!]);
  const write = writeScene(scene, current);
  assert.equal(write.written, true, write.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.deepEqual(write.overrides, [kept, { fade: [0.2, 0.2] }]);
  assert.deepEqual(write.paint, [{ layer: 0 }, { keep: 0 }, { layer: 1 }]);
  /* the clip's own entry (its fades) paints nothing, so it is not in the order the runtime paints */
  assert.deepEqual(painted(write.section, write.overrides).map(keyOf), current.filter((one) => one.at !== undefined).map(keyOf));
  assert.ok(write.notes.some((note) => /1 entries the scene does not model/.test(note)));
});

test('a layer the scene no longer holds has its entry taken out of the clip\'s list', () => {
  const current: OldOverride[] = [...olds, { fade: [0, 0] }];
  const previous = upgradeScene(olds);
  const scene = upgradeScene(olds.slice(0, 2));
  const write = writeScene(scene, current, { previous });
  assert.equal(write.written, true);
  assert.deepEqual(write.removed, ['.logo', '#card']);
  assert.deepEqual(write.overrides, [{ fade: [0, 0] }]);
  assert.deepEqual(painted(write.section, write.overrides).map(keyOf), [olds[0], olds[1]].map(keyOf));
  /* without the scene the clip carried before, an entry no scene holds is kept: nothing is taken out on a guess */
  const blind = writeScene(scene, current);
  assert.deepEqual(blind.removed, []);
  assert.deepEqual(blind.overrides, [olds[2], olds[3], { fade: [0, 0] }]);
});

test('two entries of the same address are two layers: neither is dropped', () => {
  const first: OldWebLayer = { at: '#twin', text: 'first' };
  const second: OldWebLayer = { at: '#twin', style: { color: '#ff0000' } };
  const scene = upgradeScene([first, second]);
  const write = writeScene(scene, [first, second]);
  assert.equal(write.written, true, write.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.equal(write.modelled, 2);
  assert.deepEqual(write.overrides, []);
  const list = painted(write.section, write.overrides);
  assert.equal(list.length, 2);
  assert.equal(list[0]!.text, 'first');
  assert.equal((list[1]!.style as Record<string, unknown>).color, '#ff0000');
});

test('an entry between two layers of one address is painted between them, not before both', () => {
  /* the list: the first twin, an entry no scene holds, the second twin. The two layers on one address are told apart
     by nothing but their place, so the k-th entry of the list with that address is the k-th of them — and the entry
     that stood between the twins is painted between them, as it stood */
  const first: OldWebLayer = { at: '#twin', text: 'first' };
  const second: OldWebLayer = { at: '#twin', style: { color: '#ff0000' } };
  const kept: OldWebLayer = { at: '#hand', text: 'made by hand' };
  const scene = upgradeScene([first, second]);
  for (const current of [[first, kept, second], [kept, first, second], [first, second, kept]] as OldOverride[][]) {
    const write = writeScene(scene, current);
    assert.equal(write.written, true, write.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
    assert.deepEqual(write.overrides, [kept]);
    const list = painted(write.section, write.overrides);
    assert.deepEqual(list.map(keyOf), current.map(keyOf), 'the order of the list is the order it is painted in');
    assert.equal(list[current.indexOf(kept)]!.text, 'made by hand');
  }
});

test('two entries of one address and one layer gone from the scene: the entry that is left is kept, or taken out and said', () => {
  /* the k-th entry of the list with an address is the k-th layer of that address: the scene holds one layer now, so the
     second entry is not the scene's — it is the entry of a layer that was deleted (said by name, never dropped in the
     silence), or, with no scene before this one to say so, an entry no scene ever held (kept as it was) */
  const first: OldWebLayer = { at: '#twin', text: 'first' };
  const second: OldWebLayer = { at: '#twin', style: { color: '#ff0000' } };
  const fade = { fade: [0.2, 0.2] };
  const current: OldOverride[] = [first, second, fade];
  const gone = writeScene(upgradeScene([first]), current, { previous: upgradeScene([first, second]) });
  assert.equal(gone.written, true, gone.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.equal(gone.modelled, 1, 'the scene holds one entry of the list, not two');
  assert.deepEqual(gone.removed, ['#twin'], 'the entry whose layer is gone is named');
  assert.deepEqual(gone.overrides, [fade]);
  assert.ok(gone.notes.some((note) => /taken out/.test(note)), 'and what was taken out is said');
  assert.deepEqual(painted(gone.section, gone.overrides).map(keyOf), [first].map(keyOf));
  const blind = writeScene(upgradeScene([first]), current);
  assert.equal(blind.written, true, blind.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.equal(blind.modelled, 1, 'the scene holds one entry of the list, not two');
  assert.deepEqual(blind.removed, [], 'nothing is taken out on a guess');
  assert.deepEqual(blind.overrides, [second, fade], 'the second entry is kept as it was');
  const list = painted(blind.section, blind.overrides);
  assert.deepEqual(list.map(keyOf), [first, second].map(keyOf), 'painted where it stood: after the layer that stayed');
  assert.equal(list[0]!.text, 'first', 'the layer keeps the first entry\'s own words');
  assert.equal((list[1]!.style as Record<string, unknown>).color, '#ff0000', 'and the second entry is the second one');
});

test('a thing that does not fit the channel stops the whole write, and is said by name', () => {
  const words = 'w'.repeat(GRAPHIC_SCENE_LIMITS.text + 1);
  const scene = upgradeScene([{ at: '#long', text: words }]);
  const current: OldOverride[] = [{ at: '#long', text: words }];
  const write = writeScene(scene, current);
  assert.equal(write.written, false);
  assert.equal(write.section, '');
  assert.deepEqual(write.overrides, current, 'the clip\'s list is left as it was');
  assert.equal(write.refusals.length, 1);
  assert.equal(write.refusals[0]!.property, 'picture.text');
  assert.equal(write.refusals[0]!.size, GRAPHIC_SCENE_LIMITS.text + 1);
  assert.equal(write.refusals[0]!.limit, GRAPHIC_SCENE_LIMITS.text);
  assert.match(writeSceneRefusalText(write)[0]!, /#long/);
  assert.match(writeSceneRefusalText(write)[0]!, /shorten/);
});

test('a layer with no address stops the write: it is not quietly left out of the scene', () => {
  const scene = upgradeScene([{ at: '#a', text: 'A' }]);
  scene.layers.push({ ...scene.layers[0]!, id: '', target: undefined, name: 'Nowhere' });
  const write = writeScene(scene, [{ at: '#a', text: 'A' }]);
  assert.equal(write.written, false);
  assert.equal(write.refusals.length, 1);
  assert.match(write.refusals[0]!.where, /Nowhere/);
  assert.match(writeSceneRefusalText(write)[0]!, /address/);
});

test('the channel\'s own capacity is what a write is checked against: more properties than it takes is refused', () => {
  const style = Object.fromEntries(Array.from({ length: GRAPHIC_SCENE_LIMITS.styleProps + 1 }, (_, i) => [`--p${i}`, '1px']));
  const scene = upgradeScene([{ at: '#a', style }]);
  const write = writeScene(scene, [{ at: '#a', style }]);
  assert.equal(write.written, false);
  assert.equal(write.refusals[0]!.property, 'picture.style');
  assert.equal(write.refusals[0]!.limit, GRAPHIC_SCENE_LIMITS.styleProps);
});

test('a text mask the old channel could not hold is written here (the capacity M5 lifts)', () => {
  /* a mask is an SVG of the words as a data URL: the old channel took 2000 characters of it */
  const words = 'A title long enough that its mask is far over two thousand characters '.repeat(40);
  const mask: OldWebLayer = { at: '#mask', text: words, style: { fontSize: '48px' } };
  const under: OldWebLayer = { at: '#under', style: { backgroundColor: '#101010' } };
  const scene = upgradeScene([under, mask]);
  scene.layers[1]!.appearance.textMask = true;
  const boxes = {
    '#mask': { x: 0, y: 0, w: 800, h: 120 },
    '#under': { x: 0, y: 0, w: 800, h: 400 },
  };
  const write = writeScene(scene, [under, mask], { boxes });
  assert.equal(write.written, true, write.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  const list = painted(write.section, write.overrides);
  const cut = String((list[0]!.style as Record<string, unknown>).maskImage ?? '');
  assert.ok(cut.length > 2000, `the mask is longer than the old channel took (${cut.length} characters)`);
  assert.ok(cut.length <= GRAPHIC_SCENE_LIMITS.styleValue);
  assert.deepEqual(write.notes.filter((note) => /too long to be written/.test(note)), []);
});

test('a text mask the channel cannot hold stops the write: it is not dropped with a note', () => {
  /* words just under the channel's own limit for text: the mask is the whole SVG as a data URL, so it is over the
     limit for a style value — the write stops and says which property, instead of writing a layer that is not cut */
  const words = 'word '.repeat(3256);
  const mask: OldWebLayer = { at: '#mask', text: words, style: { fontSize: '48px' } };
  const under: OldWebLayer = { at: '#under', style: { backgroundColor: '#101010' } };
  const scene = upgradeScene([under, mask]);
  scene.layers[1]!.appearance.textMask = true;
  const boxes = {
    '#mask': { x: 0, y: 0, w: 800, h: 120 },
    '#under': { x: 0, y: 0, w: 800, h: 400 },
  };
  const write = writeScene(scene, [under, mask], { boxes });
  assert.equal(write.written, false);
  assert.equal(write.section, '');
  assert.deepEqual(write.overrides, [under, mask], 'the clip\'s list is left as it was');
  assert.deepEqual(write.notes, [], 'nothing is said to have been dropped: the write was refused');
  const said = writeSceneRefusalText(write).join('\n');
  assert.match(said, /maskImage/, 'the property that does not fit is named');
  assert.match(said, new RegExp(`${GRAPHIC_SCENE_LIMITS.styleValue} characters`), 'and what the channel takes');
});

test('a look whose colour cannot be written is drawn without it, and said', () => {
  const scene = upgradeScene([{ at: '#a', style: { color: '#fff' } }]);
  scene.layers[0]!.appearance.strokes.push({ width: 2, style: 'solid', color: 'red; background: url(x)', position: 'center' });
  const write = writeScene(scene, [{ at: '#a', style: { color: '#fff' } }]);
  assert.equal(write.written, true);
  assert.ok(write.notes.some((note) => /colour cannot be written/.test(note)));
  /* the model keeps the stroke: nothing is lost from the document */
  assert.equal(readSceneSection(write.section)!.layers[0]!.appearance.strokes.length, 1);
});

test('the clip a write leaves behind is a document the gate reads', () => {
  const scene = upgradeScene(olds);
  const write = writeScene(scene, [...olds, { fade: [0.5, 0.25] }]);
  assert.equal(write.written, true);
  assert.deepEqual(sceneRefusals(write.section, write.overrides), []);
  const film = (clips: unknown[]) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips }] });
  assert.deepEqual(readFilm(film([clip(write.overrides)])).problems, []);
  /* and with the section it carries — the gate's own check of the section is what says a section that does not fit */
  assert.deepEqual(readFilm(film([clip(write.overrides, write.section)])).problems, [],
    'the section the write leaves behind is one the gate takes');
  const tooLong = JSON.stringify({
    version: 2, modelVersion: 1,
    layers: [{ id: '#a', picture: { at: '#a', text: 'w'.repeat(GRAPHIC_SCENE_LIMITS.text + 1) } }],
    paint: [{ layer: 0 }],
  });
  assert.ok(readFilm(film([clip(write.overrides, tooLong)])).problems.some((problem) => problem.includes(GRAPHIC_SCENE_ATTR)),
    'a section that does not fit is said by the gate');
});

test('the scene of a clip is the one it carries, or the one its entries make', () => {
  const scene = upgradeScene(olds);
  const write = writeScene(scene, olds);
  assert.deepEqual(sceneOfClip(write.overrides, write.section), scene);
  assert.deepEqual(sceneOfClip(olds), scene, 'a clip without a section is read as it always was');
  assert.deepEqual(sceneOfClip(olds, 'not a scene'), scene, 'a section that cannot be read falls back to the entries');
});

test('writing the same scene twice writes the same text', () => {
  const scene: GraphicScene = upgradeScene(olds);
  const once = writeScene(scene, olds);
  const twice = writeScene(scene, olds);
  assert.equal(once.section, twice.section);
  assert.deepEqual(once.overrides, twice.overrides);
  /* and reading the written scene and writing it again changes nothing */
  const again = writeScene(readSceneSection(once.section)!, once.overrides);
  assert.equal(again.section, once.section);
});

test('a clip that already carries a section keeps every entry of its list, and paints each where the section had it', () => {
  /* the write that made the section moved the scene's entries into it: what is left in the list is what that write left
     behind, and no entry of it is one of the scene's layers any more — an entry made by hand at an address the scene
     holds is not swallowed by the next write */
  const first: OldWebLayer = { at: '#twin', text: 'first' };
  const second: OldWebLayer = { at: '#twin', text: 'second' };
  const fade = { fade: [0.2, 0.2] };
  const once = writeScene(upgradeScene([first]), [first, second, fade]);
  assert.equal(once.written, true, once.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.deepEqual(once.overrides, [second, fade]);
  const carried = readSceneSection(once.section)!;
  const twice = writeScene(carried, once.overrides, { previousSection: once.section });
  assert.equal(twice.written, true, twice.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.deepEqual(twice.overrides, [second, fade], 'the entry made by hand is still in the list');
  assert.equal(twice.section, once.section, 'the same scene written again is the same text');
  assert.deepEqual(twice.removed, [], 'nothing is taken out: the list holds no entry of the scene');
  assert.equal(twice.modelled, 1, 'the scene holds the layer its section carries');
  assert.ok(twice.notes.some((note) => /1 entries the scene does not model/.test(note)), 'and the entry that stays is still said');
  assert.deepEqual(painted(twice.section, twice.overrides).map((one) => one.text), ['first', 'second']);
  /* and again: a re-write is idempotent */
  const thrice = writeScene(readSceneSection(twice.section)!, twice.overrides, { previousSection: twice.section });
  assert.equal(thrice.section, twice.section);
  assert.deepEqual(thrice.overrides, twice.overrides);
});

test('an entry made by hand between two layers stays between them when the section is written again', () => {
  const a: OldWebLayer = { at: '#a', text: 'A' };
  const b: OldWebLayer = { at: '#b', text: 'B' };
  const hand: OldWebLayer = { at: '#hand', text: 'made by hand' };
  const once = writeScene(upgradeScene([a, b]), [a, hand, b]);
  assert.deepEqual(once.paint, [{ layer: 0 }, { keep: 0 }, { layer: 1 }]);
  const twice = writeScene(readSceneSection(once.section)!, once.overrides, { previousSection: once.section });
  assert.equal(twice.written, true, twice.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.deepEqual(twice.overrides, [hand]);
  assert.deepEqual(twice.paint, once.paint);
  assert.deepEqual(painted(twice.section, twice.overrides).map((one) => one.text), ['A', 'made by hand', 'B']);
});

test('when the layers are reordered, an entry made by hand stays with the layer it stood before', () => {
  /* the section's order says the entry stands before the layer of #b; the panel turns the two layers round, and the
     entry is still painted before the layer of #b — told by its id, not by the place it had */
  const a: OldWebLayer = { at: '#a', text: 'A' };
  const b: OldWebLayer = { at: '#b', text: 'B' };
  const hand: OldWebLayer = { at: '#hand', text: 'made by hand' };
  const once = writeScene(upgradeScene([a, b]), [a, hand, b]);
  const read = readSceneSection(once.section)!;
  const reordered: GraphicScene = { ...read, layers: [read.layers[1]!, read.layers[0]!] };
  const twice = writeScene(reordered, once.overrides, { previousSection: once.section });
  assert.equal(twice.written, true, twice.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.deepEqual(twice.paint, [{ keep: 0 }, { layer: 0 }, { layer: 1 }]);
  assert.deepEqual(painted(twice.section, twice.overrides).map((one) => one.text), ['made by hand', 'B', 'A']);
});

test('when the layer an entry stood before is gone from the scene, the entry stands before the next layer that is left', () => {
  const a: OldWebLayer = { at: '#a', text: 'A' };
  const b: OldWebLayer = { at: '#b', text: 'B' };
  const c: OldWebLayer = { at: '#c', text: 'C' };
  const hand: OldWebLayer = { at: '#hand', text: 'made by hand' };
  const once = writeScene(upgradeScene([a, b, c]), [a, hand, b, c]);
  assert.deepEqual(once.paint, [{ layer: 0 }, { keep: 0 }, { layer: 1 }, { layer: 2 }]);
  const read = readSceneSection(once.section)!;
  const withoutB: GraphicScene = { ...read, layers: read.layers.filter((layer) => layer.id !== '#b') };
  const twice = writeScene(withoutB, once.overrides, { previousSection: once.section });
  assert.equal(twice.written, true, twice.refusals.map((one) => `${one.where}: ${one.property}`).join('; '));
  assert.deepEqual(twice.paint, [{ layer: 0 }, { keep: 0 }, { layer: 1 }]);
  assert.deepEqual(painted(twice.section, twice.overrides).map((one) => one.text), ['A', 'made by hand', 'C']);
});

test('a list that was changed by hand since its section was written stops the write: nothing is painted in its place', () => {
  const first: OldWebLayer = { at: '#twin', text: 'first' };
  const second: OldWebLayer = { at: '#twin', text: 'second' };
  const fade = { fade: [0.2, 0.2] };
  const once = writeScene(upgradeScene([first]), [first, second, fade]);
  const carried = readSceneSection(once.section)!;
  /* an entry added by hand: the section's order says nothing of it */
  const added: OldOverride[] = [second, { at: '#new', text: 'added by hand' }, fade];
  const refused = writeScene(carried, added, { previousSection: once.section });
  assert.equal(refused.written, false);
  assert.equal(refused.section, '');
  assert.deepEqual(refused.overrides, added, 'the clip\'s list is left as it was');
  assert.equal(refused.refusals.length, 1);
  assert.match(writeSceneRefusalText(refused)[0]!, /section the clip carries/);
  /* an entry taken out of the list: the order counts an entry the list no longer holds */
  const taken = writeScene(carried, [fade], { previousSection: once.section });
  assert.equal(taken.written, false);
  assert.deepEqual(taken.overrides, [fade]);
  /* and a section that is not a scene at all stops the write too: it cannot say where anything is painted */
  const broken = writeScene(carried, once.overrides, { previousSection: 'not a scene' });
  assert.equal(broken.written, false);
  assert.deepEqual(broken.overrides, once.overrides);
});

test('a section the gate takes is one the editor reads back whole', () => {
  /* the editor reads a layer back field by field (upgrade.ts readLayer). What it would drop or rewrite is refused by
     the channel (src/graphic-scene.mjs), so that a section the gate takes comes back with every field that was written
     still in it — the model's own fields, the ones M5 added included */
  const textOf = (layer: Record<string, unknown>) => JSON.stringify({
    version: GRAPHIC_SCENE_VERSION, modelVersion: 1,
    layers: [{ ...layer, picture: { at: '#a' } }],
    paint: [{ layer: 0 }],
  });
  const keeps = (written: unknown, read: unknown): boolean => {
    if (Array.isArray(written)) {
      return Array.isArray(read) && written.length === read.length && written.every((one, at) => keeps(one, (read as unknown[])[at]));
    }
    if (written !== null && typeof written === 'object') {
      return read !== null && typeof read === 'object'
        && Object.keys(written).every((key) => keeps((written as Record<string, unknown>)[key], (read as Record<string, unknown>)[key]));
    }
    return Object.is(written, read);
  };
  const readsWhole = (layer: Record<string, unknown>) => {
    const back = readSceneSection(textOf(layer));
    return !!back && back.layers.length === 1 && keeps(layer, back.layers[0] as unknown as Record<string, unknown>);
  };

  const dropped = {
    'a fill without a colour': { appearance: { fill: { opacity: 0.5 } } },
    'words without content': { text: { fontSize: 12 } },
    'a stroke that is not an object': { appearance: { strokes: [42] } },
    'a field the editor does not read': { colour: 'red' },
    'a type it does not know': { type: 'sticker' },
    'an empty name': { name: '' },
    'text of a kind it does not hold': { text: { content: 'x', fontSize: '12px' } },
    'a pin edge it does not know': { responsive: { pinEdges: ['top', 'diagonal'], pinToClipTime: false } },
    'a binding without a parameter': { templateBindings: [{ value: 'x' }] },
    'a text mask that is not true': { appearance: { textMask: false } },
  };
  for (const [name, more] of Object.entries(dropped)) {
    assert.ok(sceneRefusals(textOf({ id: '#a', ...more }), []).length > 0, `${name}: the gate takes what the editor would drop`);
  }

  const whole: Record<string, unknown> = {
    id: '#a', target: { at: '#a', n: 2 }, type: 'text', name: 'Title', visible: false, locked: true,
    transform: { x: 1 },
    appearance: { fill: { color: '#ff0000', opacity: 0.5 }, strokes: [{ width: 2 }], shadows: [], background: { color: '#ffffff' }, textMask: true },
    text: { content: 'Hi', fontSize: 12, align: 'center', vertical: false, wrap: 'point' },
    resource: 'assets/a.png', extra: {}, styleRef: 'brand',
    responsive: { pinToLayerId: '#b', pinEdges: ['top', 'center'], pinToClipTime: true, clipTimeMs: 120 },
    templateBindings: [{ param: 'p', value: [1, 2] }],
    anim: { opacity: { keys: [[0, 0]] } }, attrs: { 'data-x': 'y', class: null },
  };
  assert.deepEqual(sceneRefusals(textOf(whole), []), [], 'a section the editor reads back whole is taken');
  assert.ok(readsWhole(whole), 'every field that was written comes back');
});
