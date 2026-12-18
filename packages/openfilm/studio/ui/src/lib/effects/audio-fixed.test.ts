/**
 * E-09 wiring, as text: the three audio items are drawn by one panel, written to clip fields by one mapping, and heard
 * by one player. Each of those is a place where a signal can lose its other end — the failure this feature's catalogue
 * shipped with (a `+` whose opening was thrown away) — so each is pinned here.
 *
 * Like catalog.test.ts, these read components as *text*: reformatting an arrow or renaming a callback turns them red
 * without anything being wrong. Whoever touches that wiring should adjust these with it rather than delete them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './index.ts';
import { effectDefOf } from './registry.ts';
import { FIXED_IDS } from './model.ts';
import { fixedEditsOf, fixedParamsOf } from './fixed-mapping.ts';
import { filmClipHeard } from '../film.ts';

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the sound panel draws all three audio items, in the order an editor reaches for them', () => {
  const panel = source('../../components/effects/EffectChainPanel.tsx');
  assert.match(panel, /sound: \[FIXED_IDS\.volume, FIXED_IDS\.channelVolume, FIXED_IDS\.panner\]/,
    'one list, besides the motion panel’s, is what the fixed cards are built from');
});

test('both items are registered with the parameters the panel renders', () => {
  const channel = effectDefOf(FIXED_IDS.channelVolume);
  const panner = effectDefOf(FIXED_IDS.panner);
  assert.equal(channel?.fixed, true);
  assert.equal(panner?.fixed, true);
  assert.equal(channel?.category, 'audio');
  assert.equal(panner?.category, 'audio');
  assert.deepEqual(channel?.appliesTo, ['video', 'audio']);
  assert.deepEqual(panner?.appliesTo, ['video', 'audio']);
  assert.deepEqual(panner?.params[1]?.options?.map((o) => o.value), ['balance', 'pan']);
});

test('a neutral channel item writes nothing; a real one writes the field, not the chain', () => {
  const flat = { src: 'a.mp3', id: 'c' };
  assert.deepEqual(fixedParamsOf(flat, FIXED_IDS.channelVolume), { left: 0, right: 0 });
  assert.deepEqual(fixedEditsOf('c', flat, FIXED_IDS.channelVolume, { left: 0, right: 0 }), [],
    'the defaults are not written: an untouched channel leaves no field behind');
  const edit = fixedEditsOf('c', flat, FIXED_IDS.channelVolume, { right: -6 });
  assert.equal(edit[0]?.op, 'props', 'clip fields go through one props op, so undo’s JSON diff covers it');
  assert.ok(!JSON.stringify(edit).includes('fx'), 'the chain is never touched by a fixed item');
});

test('the fields reach the ears: the film’s sound list carries them, the player applies them', () => {
  const film = source('../../../../../src/timeline.mjs');
  assert.match(film, /function channelOf\(row\)/, 'the film reads the treatment off the clip row');
  assert.match(film, /\.\.\.channelOf\(c\.row\)/, 'and puts it on the sound entry the player is given');
  const player = source('../../editor/player.ts');
  assert.equal((player.match(/this\.channelStage\(s, gain, made, \{/g) ?? []).length, 2,
    'both ways a sound is played — decoded buffer and media element — go through it, each with the clock a pan curve needs');
  assert.match(player, /ctx\.createStereoPanner\(\)/, 'a pan moves the image');
  assert.match(player, /channelInterpretation = 'speakers'/, 'and a mono file is upmixed before its sides are split');
});

test('the audio items are offered only where there is a sound to place', () => {
  /* Studio's own kind folds a still picture into "video"; the finer question is whether the file is heard */
  assert.equal(filmClipHeard('a.mp4'), true);
  assert.equal(filmClipHeard('bed.mp3'), true);
  assert.equal(filmClipHeard('a.png'), false);
  assert.equal(filmClipHeard('card.html'), false);
});
