/**
 * M5-1: an old project's graphics migrated into the scene channel — explicitly, idempotently, and pinned by snapshots.
 *
 * What this file pins (TR-M5-1.1):
 *   - **every old version can be upgraded**: a page clip whose layers are its `overrides` (version 0), and an M4 scene
 *     file (version 1) — each becomes the same scene, and a document the gate reads;
 *   - **migrating again gives the same result**: a clip at the channel's version comes back unchanged, and the same
 *     input migrated twice gives the same output;
 *   - **the snapshots hold**: the defaults, the keyframes, the layers, and the clip's own entry (its fades — the
 *     transition between it and its neighbours) all come across as they were;
 *   - **migration is not run on its own**: opening a clip reads it and writes nothing, and the clip given to the
 *     migration is left as it was.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoCrossfadeFades, readFilm } from '../../../../../src/film-doc.mjs';
import { GRAPHIC_SCENE_ATTR, GRAPHIC_SCENE_VERSION, readGraphicScene } from '../../../../../src/graphic-scene.mjs';
import { legacyAutoCrossfadeTrack, legacyClipV0, legacyClipV1 } from '../testing/fixtures.ts';
import type { GraphicScene } from './scene.ts';
import {
  CLIP_GRAPHICS_VERSION, migrateClipGraphics, readSceneSection, sceneOfClip, serializeScene, type OldClipGraphics,
} from './upgrade.ts';

/** The layers of a scene, as a snapshot: everything the migration has to carry across, with no reader in the way. */
const snapshotOf = (scene: GraphicScene) => scene.layers.map((layer) => ({
  id: layer.id,
  type: layer.type,
  name: layer.name,
  visible: layer.visible,
  locked: layer.locked,
  transform: layer.transform,
  appearance: layer.appearance,
  text: layer.text,
  resource: layer.resource,
  extra: layer.extra,
  anim: layer.anim,
  attrs: layer.attrs,
}));

/** The identity transform, as the snapshots below spell it. */
const identity = {
  x: 0, y: 0, scaleX: 1, scaleY: 1, uniformScale: true, rotation: 0, anchorX: 0.5, anchorY: 0.5, opacity: 1,
};

/** A clip at the channel's version, as the migration leaves it: the section and the entries the scene did not take. */
const clipOf = (migrated: { section: string; overrides: readonly unknown[] }): OldClipGraphics =>
  ({ section: migrated.section, overrides: migrated.overrides as OldClipGraphics['overrides'] });

test('every old version can be upgraded, and both give the same scene', () => {
  const v0 = migrateClipGraphics(legacyClipV0(), 0);
  const v1 = migrateClipGraphics(legacyClipV1(), 1);
  for (const one of [v0, v1]) {
    assert.equal(one.written, true, one.refusals.map((refusal) => refusal.where).join('; '));
    assert.deepEqual(one.refusals, []);
    assert.equal(one.to, CLIP_GRAPHICS_VERSION);
    assert.equal(one.to, GRAPHIC_SCENE_VERSION);
    assert.equal(one.section, one.attrs[GRAPHIC_SCENE_ATTR], 'the section is carried by the channel’s attribute');
    assert.deepEqual(readSceneSection(one.section), one.scene, 'the section reads back as the model that was written');
  }
  assert.equal(v0.from, 0);
  assert.equal(v1.from, 1);
  assert.deepEqual(v0.scene, v1.scene, 'the two old versions are one scene');
  assert.equal(v0.section, v1.section, 'and one section');

  /* the section a migration writes is a document the gate reads */
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'scenes/page.html', overrides: v0.overrides, attrs: v0.attrs }] }],
  };
  assert.deepEqual(readFilm(film).problems, []);
  assert.deepEqual(readGraphicScene(v0.section).layers.map((layer) => layer.id),
    ['#title', '#card', '.logo', 'body > p#2']);
});

test('migrating again gives the same result', () => {
  for (const [clip, from] of [[legacyClipV0(), 0], [legacyClipV1(), 1]] as const) {
    const once = migrateClipGraphics(clip, from);
    const again = migrateClipGraphics(clipOf(once), CLIP_GRAPHICS_VERSION);
    assert.equal(again.written, true);
    assert.equal(again.section, once.section, 'the section is written the same way again');
    assert.deepEqual(again.overrides, once.overrides, 'the list the scene did not take is the same');
    assert.deepEqual(again.scene, once.scene, 'the scene that comes back is the scene that was written');
    /* the same input migrated twice is the same output: nothing here reads a clock, a random or a document */
    assert.deepEqual(migrateClipGraphics(clip, from), once);
  }
});

test('the snapshot holds: the defaults, the keyframes, the layers and the clip’s own entry', () => {
  const migrated = migrateClipGraphics(legacyClipV0(), 0);
  assert.deepEqual(snapshotOf(migrated.scene), [
    {
      id: '#title', type: 'text', name: 'Main title', visible: true, locked: false,
      transform: {
        x: 12, y: -8, scaleX: 1.5, scaleY: 1.5, uniformScale: true, rotation: 15,
        anchorX: 0.5, anchorY: 0.5, opacity: 0.9,
      },
      appearance: { fill: { color: '#ffffff' }, strokes: [], shadows: [] },
      text: { content: 'Hello there', fontSize: 64, letterSpacing: 2, color: '#ffffff' },
      resource: undefined,
      extra: undefined,
      anim: { opacity: { keys: [[0, 0], [1, 1]], easing: 'easeInOut' } },
      attrs: undefined,
    },
    {
      /* a layer nothing was set on: the defaults, nothing invented */
      id: '#card', type: 'shape', name: '#card', visible: true, locked: false,
      transform: identity,
      appearance: { strokes: [], shadows: [] },
      text: undefined, resource: undefined, extra: undefined, anim: undefined, attrs: undefined,
    },
    {
      id: '.logo', type: 'image', name: '.logo', visible: true, locked: false,
      transform: identity,
      appearance: { strokes: [], shadows: [] },
      text: { content: '' },
      resource: 'assets/logo.png',
      extra: { borderRadius: '8px' },
      anim: undefined,
      attrs: undefined,
    },
    {
      id: 'body > p#2', type: 'text', name: 'body > p#2', visible: true, locked: false,
      transform: identity,
      appearance: { strokes: [], shadows: [] },
      text: { content: 'Second one', fontSize: 24 },
      resource: undefined, extra: undefined, anim: undefined, attrs: undefined,
    },
  ]);
  /* the clip's own entry — its fades, the transition between it and its neighbours — is not a layer, and is kept */
  assert.deepEqual(migrated.overrides, [{ fade: [0.5, 0.25] }]);
  assert.equal(migrated.scene.layers.length, 4, 'the clip’s own entry is not a layer');
});

test('the old film’s automatic crossfade is read the same; nothing writes it', () => {
  /* an older film's bare overlap is faded by the runtime itself, from the places alone (`autoCrossfadeFades`) */
  assert.deepEqual(autoCrossfadeFades(legacyAutoCrossfadeTrack()), [[0, 0.5], [0.5, 0]]);
  migrateClipGraphics(legacyClipV0(), 0);
  assert.deepEqual(autoCrossfadeFades(legacyAutoCrossfadeTrack()), [[0, 0.5], [0.5, 0]],
    'the transition is still read from the places: the migration writes no film');
});

test('migration is not run when a clip is opened, and it leaves the clip it was given as it was', () => {
  const clip = legacyClipV0();
  const before = structuredClone(clip);
  /* opening reads the clip: the scene its entries make, and no section written anywhere */
  const scene = sceneOfClip(clip.overrides!, clip.section);
  assert.equal(scene.layers.length, 4);
  assert.deepEqual(clip, before, 'opening a clip writes nothing into it');

  migrateClipGraphics(clip, 0);
  assert.deepEqual(clip, before, 'the migration returns new values; the clip it was given is not changed');
});

test('a version this build does not know is not guessed at; a newer scene is refused', () => {
  assert.throws(() => migrateClipGraphics(legacyClipV0(), 3), /no migration from graphics version 3/);
  const newer = migrateClipGraphics({ scene: JSON.stringify({ version: 2, layers: [] }) }, 1);
  assert.equal(newer.written, false);
  assert.match(String(newer.refusals[0]!.size), /newer than this build/);
  /* a clip at the channel's version with no section has nothing to migrate, and says so */
  const none = migrateClipGraphics({ overrides: [] }, CLIP_GRAPHICS_VERSION);
  assert.equal(none.written, false);
  assert.equal(none.section, '');
});

test('the scene a version-0 clip gives is also the one its text writes', () => {
  /* the model is the same whichever old version it is read from: the scene file is the overrides' scene, written down */
  const v0 = migrateClipGraphics(legacyClipV0(), 0);
  assert.equal(serializeScene(v0.scene), legacyClipV1().scene);
});
