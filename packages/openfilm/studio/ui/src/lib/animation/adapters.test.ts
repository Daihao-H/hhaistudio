/*
 * M1-2: the editable channel and the stored models must not disagree. These tests run the old readers (`clip-motion`
 * and `effects/keyframes`) beside `adaptChannel` on the same old-style clip, and check that a commit through the
 * adapter is read back by those same readers unchanged.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  effectChannels, motionChannels, type ChannelClip, type KeyframeChannel,
} from '../keyframe-model.ts';
import { valueAt as fxValueAt } from '../effects/keyframes.ts';
import { readMotion, valueAt as motionValueAt } from '../../../../../src/clip-motion.mjs';
import { adaptChannel, adaptChannels } from './adapters.ts';

const clip = (): ChannelClip => ({
  id: 'intro', at: 10, time: [0, 2], speed: 1, gainDb: 0,
  style: 'animation: intro--translate 2s linear both, intro--scale 2s linear both, intro--opacity 2s linear both',
  fx: {
    effects: [{
      id: 'e1', effectId: 'adjust.brightness', enabled: true, params: { amount: 0 },
      keyframes: { amount: [{ t: 0, value: 0.1, ease: 'ease-in' }, { t: 1, value: 0.5, ease: 'ease-out' }, { t: 2, value: 0.9 }] },
    }],
  },
});

/* an old film's own serialization: percentages, named eases and one hand-shaped curve */
const keyframes = {
  'intro--translate': '0% { translate: 0px 0px; animation-timing-function: ease-in } 50% { translate: 10px 20px } 100% { translate: 20px 0px }',
  'intro--scale': '0% { scale: 1; animation-timing-function: cubic-bezier(0.2, 0, 0.8, 1) } 100% { scale: 3 }',
  'intro--opacity': '0% { opacity: 1; animation-timing-function: hold } 100% { opacity: 0.2 }',
};

const SAMPLES = [0, 0.125, 0.5, 0.75, 1, 1.5, 2, 2.5];

const near = (actual: number, expected: number, tolerance: number, message?: string): void =>
  assert.ok(Math.abs(actual - expected) <= tolerance, message ?? `${actual} is not ${expected} (${tolerance})`);

const channelOf = (channels: readonly KeyframeChannel[], key: string): KeyframeChannel => {
  const found = channels.find((channel) => channel.key === key);
  assert.ok(found, `no channel ${key}`);
  return found;
};

test('every motion channel agrees with clip-motion\'s valueAt on the same clip', () => {
  const motion = readMotion({ id: 'intro', style: clip().style }, keyframes);
  const channels = motionChannels(clip(), keyframes);
  assert.deepEqual(channels.map((channel) => channel.key), ['translate.x', 'translate.y', 'scale', 'opacity']);
  for (const channel of channels) {
    const adapted = adaptChannel(channel, clip());
    const prop = channel.key.startsWith('translate') ? 'translate' : channel.key;
    for (const t of SAMPLES) {
      const old = motionValueAt(prop as 'translate' | 'scale' | 'opacity', motion[prop as 'translate' | 'scale' | 'opacity'], t);
      const expected = channel.key.startsWith('translate')
        ? (Array.isArray(old) ? old[channel.key === 'translate.x' ? 0 : 1]! : Number.NaN)
        : old as number;
      near(adapted.editable.valueAt(t), expected, 1e-4, `${channel.key} at ${t}`);
    }
  }
});

test('an FX channel agrees with the effect model\'s valueAt, curves included', () => {
  const inst = clip().fx!.effects[0]!;
  const channel = channelOf(effectChannels(clip()), 'effect.e1.amount');
  const adapted = adaptChannel(channel, clip());
  for (const t of SAMPLES) {
    near(adapted.editable.valueAt(t), fxValueAt(inst, 'amount', t), 1e-4, `amount at ${t}`);
  }
  /* the curve shapes the segment in both readings: an ease-in midpoint sits below a straight line */
  assert.ok(adapted.editable.valueAt(0.5) < 0.3);
});

test('a committed motion channel is read back by clip-motion and by a fresh channel', () => {
  const before = clip();
  const source = channelOf(motionChannels(before, keyframes), 'scale');
  const adapted = adaptChannel(source, before);
  adapted.editable.keyframes[1]!.value = 4;
  const written = adapted.commit(before, keyframes);
  assert.ok(written);
  const after: ChannelClip = { ...before, ...written.clip };
  const afterKeyframes = { ...keyframes, ...(written.keyframes ?? {}) } as Record<string, string>;
  const motion = readMotion({ id: 'intro', style: after.style }, afterKeyframes);
  near(motionValueAt('scale', motion.scale, 2) as number, 4, 1e-3, 'the old reader sees the committed value');
  const reread = adaptChannel(channelOf(motionChannels(after, afterKeyframes), 'scale'), after);
  near(reread.editable.valueAt(2), 4, 1e-3);
});

test('a committed FX channel is read back by the effect model', () => {
  const before = clip();
  const source = channelOf(effectChannels(before), 'effect.e1.amount');
  const adapted = adaptChannel(source, before);
  adapted.editable.keyframes[1]!.value = 0.7;
  const written = adapted.commit(before);
  assert.ok(written?.clip.fx);
  const inst = written.clip.fx.effects[0]!;
  near(fxValueAt(inst, 'amount', 1), 0.7, 1e-9);
  near(fxValueAt(inst, 'amount', 2), 0.9, 1e-9, 'the other points are carried over');
});

test('the stored easing names survive a commit, and every channel adapts', () => {
  const before = clip();
  const adapted = adaptChannels([...motionChannels(before, keyframes), ...effectChannels(before)], before);
  assert.equal(adapted.length, 5);
  const byKey = new Map(adapted.map((each) => [each.source.key, each]));
  const scaleWrite = byKey.get('scale')!.commit(before, keyframes);
  assert.ok(scaleWrite);
  assert.match(scaleWrite.keyframes?.['intro--scale'] ?? '', /cubic-bezier\(0\.2, 0, 0\.8, 1\)/);
  const opacityWrite = byKey.get('opacity')!.commit(before, keyframes);
  assert.match(opacityWrite?.keyframes?.['intro--opacity'] ?? '', /animation-timing-function: steps\(1, end\)/);
  const translateWrite = byKey.get('translate.x')!.commit(before, keyframes);
  assert.match(translateWrite?.keyframes?.['intro--translate'] ?? '', /animation-timing-function: cubic-bezier\(0\.42, 0, 1, 1\)/);
  const amountWrite = byKey.get('effect.e1.amount')!.commit(before);
  assert.deepEqual(amountWrite?.clip.fx?.effects[0]?.keyframes?.['amount'], [
    { t: 0, value: 0.1, ease: 'ease-in' },
    { t: 1, value: 0.5, ease: 'ease-out' },
    { t: 2, value: 0.9, ease: 'linear' },
  ]);
});

test('the animation switch adapts: off keeps the points and commits as off, on commits as an animation', () => {
  /* a clip whose scale animation is switched off, as the producer writes it */
  const offClip: ChannelClip = {
    ...clip(),
    style: 'animation: intro--translate 2s linear both, intro--opacity 2s linear both; --kf-off-scale: intro--scale 2s linear both',
  };
  const off = adaptChannel(channelOf(motionChannels(offClip, keyframes), 'scale'), offClip);
  assert.equal(off.editable.enabled, false);
  assert.deepEqual(off.editable.keyframes.map((point) => point.t), [0, 2], 'the frames read as they always did');
  const kept = off.commit(offClip, keyframes);
  assert.ok(kept);
  assert.match(kept.clip.style ?? '', /--kf-off-scale: intro--scale 2s linear both/);
  assert.deepEqual(kept.keyframes?.['intro--scale'], keyframes['intro--scale']);

  /* switching it on through the channel writes the animation again */
  off.editable.setEnabled(true);
  const on = off.commit(offClip, keyframes);
  assert.ok(on);
  assert.doesNotMatch(on.clip.style ?? '', /--kf-off-scale/);
  assert.match(on.clip.style ?? '', /animation: [^;]*intro--scale 2s linear both/);
  const reread = adaptChannel(channelOf(motionChannels({ ...offClip, ...on.clip }, { ...keyframes, ...on.keyframes }), 'scale'), offClip);
  assert.equal(reread.editable.enabled, true);
});
