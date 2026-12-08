/**
 * The AI page's deliveries (方案二 §2.5): what a made thing can be delivered to, and the shape each delivery takes.
 *
 * These are checked without a browser: a voice is never put on the canvas, a sound lands on a sound track, a thing
 * made in another project is brought in before it is used, and the canvas node a delivery leaves behind is the shape
 * the canvas keeps (one id, a place, what it made, the words it was asked with).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  AI_DELIVER_TARGETS,
  aiDeliverCanvasNode,
  aiDeliverClipKind,
  aiDeliverClipKindOfSrc,
  aiDeliverFileName,
  aiDeliverKindOf,
  aiDeliverNeedsBring,
  aiDeliverPlacement,
  aiDeliverTargets,
  aiDeliverTimelineSpot,
  type AiCanvasNode,
} from './ai-deliver.ts';

const made = (over: Partial<{ make: 'image' | 'video' | 'sfx' | 'music' | 'tts'; project: string; prompt: string; model: string }> = {}) => ({
  path: 'assets/image/a.png',
  make: over.make ?? 'image',
  at: 0,
  ...(over.project ? { project: over.project } : {}),
  ...(over.prompt ? { prompt: over.prompt } : {}),
  ...(over.model ? { model: over.model } : {}),
});

test('every kind of made thing can be delivered to the three places, except a voice', () => {
  assert.deepEqual([...AI_DELIVER_TARGETS], ['canvas', 'timeline', 'library']);
  for (const make of ['image', 'video', 'sfx', 'music'] as const) {
    assert.deepEqual([...aiDeliverTargets(make)], ['canvas', 'timeline', 'library'], make);
  }
  /* a voice is heard, not seen: it goes to the timeline and to the library, never to the canvas (方案二 D-V2) */
  assert.deepEqual([...aiDeliverTargets('tts')], ['timeline', 'library']);
});

test('what a made thing becomes on the timeline: a sound is heard, the rest is seen', () => {
  assert.equal(aiDeliverClipKind('sfx'), 'audio');
  assert.equal(aiDeliverClipKind('music'), 'audio');
  assert.equal(aiDeliverClipKind('tts'), 'audio');
  assert.equal(aiDeliverClipKind('image'), 'video');
  assert.equal(aiDeliverClipKind('video'), 'video');
  /* a picture on the timeline is a clip of a picture, and its ending is a length of its own */
  assert.equal(aiDeliverClipKindOfSrc('assets/image/a.png'), 'video');
  assert.equal(aiDeliverClipKindOfSrc('assets/clips/b.mp4'), 'video');
  assert.equal(aiDeliverClipKindOfSrc('assets/audio/c.mp3'), 'audio');
  assert.equal(aiDeliverClipKindOfSrc('assets/other/d.txt'), 'other');
});

test('a file is told apart by what it is, not by where it is', () => {
  assert.equal(aiDeliverKindOf('assets/image/a.png'), 'image');
  assert.equal(aiDeliverKindOf('assets/image/A.PNG'), 'image');
  assert.equal(aiDeliverKindOf('assets/clips/b.mp4'), 'video');
  assert.equal(aiDeliverKindOf('assets/audio/c.mp3'), 'audio');
  assert.equal(aiDeliverKindOf('assets/audio/d.wav'), 'audio');
  assert.equal(aiDeliverKindOf('assets/other/e.txt'), 'other');
  assert.equal(aiDeliverFileName('assets/image/a.png'), 'a.png');
  assert.equal(aiDeliverFileName('a.png'), 'a.png');
});

test('a thing made in another project is brought in before it is used; one made here is already here', () => {
  assert.equal(aiDeliverNeedsBring(made(), 'p1'), false);
  assert.equal(aiDeliverNeedsBring(made({ project: 'p1' }), 'p1'), false);
  assert.equal(aiDeliverNeedsBring(made({ project: 'p2' }), 'p1'), true);
});

test('where a thing goes on the timeline is said in the library drawer\'s own shape', () => {
  assert.deepEqual(aiDeliverPlacement(1500, 2), { atMs: 1500, track: 2 });
  assert.deepEqual(aiDeliverPlacement(1500), { atMs: 1500 });
  assert.deepEqual(aiDeliverPlacement(undefined, 3), { track: 3 });
  assert.deepEqual(aiDeliverPlacement(), {});
  /* a number that is not a number is not a place */
  assert.deepEqual(aiDeliverPlacement(Number.NaN, Number.NaN), {});
});

test('a sound lands after the sounds already there, on the track that has them', () => {
  const film = {
    tracks: [
      { clips: [{ src: 'assets/clips/a.mp4', at: 0, time: [0, 2] }] },
      { clips: [{ src: 'assets/audio/c.mp3', at: 1, time: [0, 3] }] },
    ],
  };
  assert.deepEqual(aiDeliverTimelineSpot(film, 'audio'), { atMs: 4000, track: 1 });
  /* the picture track is the one that shows pictures, and a picture there counts as a clip of a picture */
  assert.deepEqual(aiDeliverTimelineSpot(film, 'video'), { atMs: 2000, track: 0 });
  /* a track of sounds after the last one of them is the one a second sound goes on */
  const two = {
    tracks: [
      { clips: [{ src: 'assets/audio/c.mp3', at: 0, time: [0, 2] }] },
      { clips: [{ src: 'assets/audio/d.mp3', at: 5, time: [0, 2] }] },
    ],
  };
  assert.deepEqual(aiDeliverTimelineSpot(two, 'audio'), { atMs: 7000, track: 1 });
});

test('a film with no track of that kind leaves the place to the server, which opens one', () => {
  assert.deepEqual(aiDeliverTimelineSpot({ tracks: [] }, 'audio'), {});
  assert.deepEqual(aiDeliverTimelineSpot(null, 'audio'), {});
  assert.deepEqual(aiDeliverTimelineSpot({ tracks: [{ clips: [] }] }, 'audio'), {});
});

test('the canvas node a delivery leaves is the shape the canvas keeps', () => {
  const node = aiDeliverCanvasNode(made({ prompt: 'a fox at dawn', model: 'krea2' }), 'assets/image/a.png', [], 1000);
  assert.equal(node.make, 'image');
  assert.deepEqual(node.versions, ['assets/image/a.png']);
  assert.equal(node.prompt, 'a fox at dawn');
  assert.equal(node.model, 'krea2');
  assert.ok(node.id.length > 0 && node.id.length <= 64);
  assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
  /* an empty board: the node is put at the origin */
  assert.deepEqual([node.x, node.y], [0, 0]);
});

test('a canvas node joins the board without sitting on another node', () => {
  const nodes = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 40, y: 900 }];
  const node = aiDeliverCanvasNode(made(), 'assets/image/a.png', nodes, 1000);
  assert.ok(node.y > 900, 'the new node is below the ones there are');
  /* the id is not one that is taken */
  const again = aiDeliverCanvasNode(made(), 'assets/image/a.png', [...nodes, node], 1000);
  assert.notEqual(again.id, node.id);
  assert.ok(!nodes.some((one) => one.id === again.id));
});

test('a canvas node says nothing it does not know', () => {
  const node = aiDeliverCanvasNode(made(), 'assets/image/a.png', [], 1000);
  assert.equal(node.prompt, undefined);
  assert.equal(node.model, undefined);
  const typed: AiCanvasNode = node;
  assert.equal(typed.make, 'image');
});
