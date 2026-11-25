import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './index.ts';
import { badgeInfoOf, badgeStateOf, enabledEffectCount, hasSourceEffect } from './badge-state.ts';
import { effectDefOf } from './registry.ts';
import type { EffectChain } from './model.ts';

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

const video = { src: 'a.mp4', id: 'a' };
const audio = { src: 'bed.mp3', id: 'b' };
const chain = (): EffectChain => ({
  effects: [
    { id: 'x', effectId: 'adjust.brightness', params: { amount: 10 }, enabled: true },
    { id: 'y', effectId: 'blur.gaussian', params: { amount: 2 }, enabled: false },
    { id: 'z', effectId: 'unknown.vendor', params: {}, enabled: true },
  ],
});

test('P0 has no source effects; the three states come from enabled standard effects', () => {
  assert.equal(hasSourceEffect(), false);
  assert.equal(badgeStateOf({ effects: [] }), 'none');
  assert.equal(badgeStateOf(chain()), 'active');
  assert.equal(badgeStateOf({ effects: [{ id: 'x', effectId: 'adjust.brightness', params: {}, enabled: false }] }), 'none');
  assert.equal(badgeStateOf({ effects: [] }, { hasSourceEffect: true }), 'source');
  assert.equal(badgeStateOf(chain(), { hasSourceEffect: true }), 'source');
  assert.equal(enabledEffectCount(chain()), 2);
});

test('the popover always has five groups, in order, with chain-ordered standard items', () => {
  const info = badgeInfoOf(video, chain());
  assert.deepEqual(info.groups.map((g) => g.section), ['video-fixed', 'video-standard', 'audio-fixed', 'audio-standard', 'source']);
  assert.deepEqual(info.groups[1]!.items.map((i) => i.id), ['x', 'y', 'z']);
  assert.deepEqual(info.groups[1]!.items.map((i) => i.enabled), [true, false, true]);
  assert.equal(info.groups[1]!.items[0]!.labelKey, effectDefOf('adjust.brightness')!.title);
  assert.equal(info.groups[1]!.items[0]!.sectionId, 'fx-chain');
  assert.equal(info.groups[1]!.items[0]!.tab, 'effects');
  assert.equal(info.state, 'active');
  assert.equal(info.enabledCount, 2);
});

test('fixed items appear only when non-default, in the right video/audio group', () => {
  const plain = badgeInfoOf({ src: 'a.mp4', id: 'a' }, { effects: [] });
  assert.deepEqual(plain.groups[0]!.items, []);
  assert.deepEqual(plain.groups[2]!.items, []);
  const changed = badgeInfoOf({ ...audio, volume: 0 }, { effects: [] });
  assert.deepEqual(changed.groups[0]!.items, []);
  assert.deepEqual(changed.groups[2]!.items.map((i) => i.effectId), ['fixed.volume']);
  assert.equal(changed.groups[2]!.items[0]!.sectionId, 'fx-sound');
  const moved = badgeInfoOf({ ...video, box: { x: 40, y: 0 } }, { effects: [] });
  assert.deepEqual(moved.groups[0]!.items.map((i) => i.effectId), ['fixed.motion']);
  assert.equal(moved.groups[0]!.items[0]!.sectionId, 'fx-motion');
  assert.equal(badgeStateOf({ effects: [] }), 'none', 'fixed non-defaults do not light the badge');
});

test('audio clips put standard and fixed items in the sound groups; source group is injectable', () => {
  const info = badgeInfoOf({ ...audio, volume: 0 }, chain(), { hasSourceEffect: true });
  assert.deepEqual(info.groups[2]!.items.map((i) => i.effectId), ['fixed.volume']);
  assert.deepEqual(info.groups[3]!.items.map((i) => i.id), ['x', 'y', 'z']);
  assert.equal(info.groups[3]!.items[0]!.tab, 'sound');
  assert.equal(info.groups[4]!.items.length, 1);
  assert.equal(info.groups[4]!.items[0]!.labelKey, 'effects.source.title');
  assert.equal(info.state, 'source');
});

test('channel volume and panner are audio fixed items, and never shown for a picture', () => {
  const sound = { ...audio, channelVolume: { left: 0.501 }, panner: { balance: -0.3, mode: 'pan' } };
  const info = badgeInfoOf(sound, { effects: [] });
  assert.deepEqual(info.groups[2]!.items.map((i) => i.effectId), ['fixed.channelVolume', 'fixed.panner']);
  assert.deepEqual(info.groups[2]!.items.map((i) => i.sectionId), ['fx-sound', 'fx-sound']);
  assert.deepEqual(info.groups[2]!.items.map((i) => i.tab), ['sound', 'sound']);
  /* a video has a sound of its own; a page has none, so its audio group stays empty even with the field set.
     (Studio folds pictures into the video kind; film-doc refuses channelVolume on a still, so this is the real case.) */
  assert.deepEqual(badgeInfoOf({ src: 'a.mp4', id: 'v', channelVolume: { right: 0.5 } }, { effects: [] })
    .groups[2]!.items.map((i) => i.effectId), ['fixed.channelVolume']);
  assert.deepEqual(badgeInfoOf({ src: 'card.html', id: 'p', panner: { balance: 0.5 } }, { effects: [] }).groups[2]!.items, []);
});

test('a left click opens the effect controls; hovering stays a preview (E-05)', () => {
  const badge = source('../../components/effects/FxBadge.tsx');
  assert.match(badge, /onPointerEnter=\{\(\) => \{ if \(!suppressed\) \{ cancelClose\(\); setOpen\(true\); \} \}\}/,
    'the pointer only previews the five groups');
  assert.match(badge, /setOpen\(false\);\s*\n\s*onOpenControls\?\.\(\)/,
    'a click closes the card and goes straight to the controls');
  const view = source('../../components/ProjectView.tsx');
  assert.match(view, /onOpenControls=\{\(\) => \{/);
  assert.match(view, /filmClipKind\(typeof clip\.src === 'string' \? clip\.src : ''\) === 'audio' \? 'fx-sound' : 'fx-chain'/,
    'a sound reveals its sound card, anything else the effect chain');
});

test('unknown effect ids never throw and keep their registry fallback label', () => {
  const info = badgeInfoOf(video, { effects: [{ id: 'u', effectId: 'vendor.thing', params: {}, enabled: true }] });
  assert.equal(info.groups[1]!.items[0]!.labelKey, 'effects.unknown.title');
  assert.equal(info.state, 'active');
});
