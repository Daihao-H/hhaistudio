/*
 * M5-7: the model's reserved extension points for a track's volume/opacity control lines and for a clip's spatial
 * motion path. The point of this file is twofold: the reservation is honest (the readers are empty, the writers
 * refuse, and the support matrix says why), and it changes nothing about the clip-level channels that already work.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelsOf, volumeChannelOf, withChannel, type ChannelClip, type KeyframeChannel } from '../keyframe-model.ts';
import {
  ANIMATION_FEATURE_SUPPORT, TRACK_CHANNEL_CLOCK, TRACK_CHANNEL_RANGE,
  motionPathOf, trackChannelsOf, withMotionPath, withTrackChannel,
  type MotionPathChannel, type TrackChannel,
} from './track-channels.ts';
import { LINEAR_EASING } from './types.ts';

const channel = (channels: readonly KeyframeChannel[], key: string): KeyframeChannel => {
  const found = channels.find((each) => each.key === key);
  assert.ok(found, `no channel ${key}`);
  return found;
};

/* 4 s of source from its 2nd second at 2x, starting 10 s into the film, moving and fading */
const clip = (extra: Partial<ChannelClip> = {}): ChannelClip => ({
  id: 'open', at: 10, time: [2, 6], speed: 2,
  style: 'animation: open--scale 2s linear both, open--translate 2s linear both',
  ...extra,
});

const keyframes = {
  'open--scale': '0% { scale: 1 } 100% { scale: 1.2 }',
  'open--translate': '0% { translate: 0px 0px } 50% { translate: 10px 20px } 100% { translate: -4px 4px }',
};

test('track control lines and spatial paths are reserved, and the support matrix says they are not implemented', () => {
  assert.deepEqual(
    Object.keys(ANIMATION_FEATURE_SUPPORT).sort(),
    ['spatial-motion-path', 'track-opacity', 'track-volume'],
  );
  for (const [feature, support] of Object.entries(ANIMATION_FEATURE_SUPPORT)) {
    assert.equal(support.implemented, false, `${feature} must not claim to be implemented`);
    assert.ok(support.reason.length > 40, `${feature} needs a reason the docs can repeat`);
  }
  assert.match(ANIMATION_FEATURE_SUPPORT['spatial-motion-path'].reason, /translate\.x/);
  assert.match(ANIMATION_FEATURE_SUPPORT['track-volume'].reason, /per clip/);
});

test('a track control line is on the film clock and keeps the per-clip channel\'s range', () => {
  assert.equal(TRACK_CHANNEL_CLOCK, 'film');
  assert.deepEqual(TRACK_CHANNEL_RANGE.volume, { min: -60, max: 12, unit: 'dB' });
  assert.deepEqual(TRACK_CHANNEL_RANGE.opacity, { min: 0, max: 1, unit: '' });
  /* the future track line and the existing clip curve must keep the same bounds, or one of them drifts silently */
  const volume = volumeChannelOf(clip({ volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3, gainDb: -6 }] }));
  assert.ok(volume);
  assert.deepEqual(
    { min: volume.min, max: volume.max, unit: volume.unit },
    TRACK_CHANNEL_RANGE.volume,
  );
});

test('no stored model holds a track line: the reader is empty and the writer refuses', () => {
  assert.deepEqual(trackChannelsOf([]), []);
  assert.deepEqual(trackChannelsOf([{ id: 'top' }, { id: 'bed' }, { hidden: true }]), []);
  const line: TrackChannel = {
    trackId: 'top', prop: 'opacity', enabled: true, clock: 'film', ...TRACK_CHANNEL_RANGE.opacity,
    points: [{ t: 0, value: 1, easing: LINEAR_EASING }, { t: 2, value: 0, easing: LINEAR_EASING }],
    valueAt: (t) => 1 - t / 2,
  };
  assert.equal(line.valueAt(1), 0.5);
  assert.equal(withTrackChannel({ id: 'top' }, line), null, 'no film.html field can carry a track line yet');
});

test('a spatial path is not read, and translate keeps interpolating as two independent scalar channels', () => {
  const path: MotionPathChannel = {
    clipId: 'open', enabled: true,
    points: [
      { t: 0, value: { x: 0, y: 0 }, easing: LINEAR_EASING, out: { dx: 1, dy: 0 } },
      { t: 2, value: { x: 40, y: 20 }, easing: LINEAR_EASING },
    ],
    positionAt: (t) => ({ x: 20 * t, y: 10 * t }),
  };
  assert.deepEqual(path.positionAt(1), { x: 20, y: 10 });
  assert.equal(motionPathOf(clip()), null, 'nothing stores a path today');
  assert.equal(withMotionPath(clip(), path), null, 'the format has no field for one');

  const channels = channelsOf(clip(), keyframes);
  assert.deepEqual(channels.map((each) => each.key), ['translate.x', 'translate.y', 'scale']);
  assert.deepEqual(channel(channels, 'translate.x').points.map((point) => point.value), [0, 10, -4]);
  /* each axis mixes on its own: the x edit below cannot move y, which is what a path would replace */
  const x = channel(channels, 'translate.x');
  const shifted: KeyframeChannel = { ...x, points: x.points.map((point) => ({ ...point, value: point.value + 5 })) };
  const written = withChannel(clip(), keyframes, shifted);
  assert.ok(written);
  const after = channelsOf({ ...clip(), ...written.clip }, { ...keyframes, ...(written.keyframes ?? {}) });
  assert.deepEqual(channel(after, 'translate.x').points.map((point) => point.value), [5, 15, 1]);
  assert.deepEqual(channel(after, 'translate.y').points.map((point) => point.value), [0, 20, 4]);
});

test('the extension points change nothing a clip already reads', () => {
  const rich = clip({
    volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3, gainDb: -6 }],
    panner: { balance: -0.5 },
    fx: {
      effects: [{
        id: 'f1', effectId: 'color.brightness', enabled: true, params: {},
        keyframes: { amount: [{ t: 0, value: 10 }, { t: 2, value: 20 }] },
      }],
    },
  });
  const channels = channelsOf(rich, keyframes);
  assert.deepEqual(channels.map((each) => each.key), [
    'translate.x', 'translate.y', 'scale', 'gainDb', 'balance', 'effect.f1.amount',
  ]);
  /* every channel is still a clip channel: the reserved track/path kinds are not mixed into the list */
  for (const each of channels) {
    assert.ok(['transform', 'speed', 'volume', 'pan', 'effect'].includes(each.kind), each.kind);
    assert.equal(each.clipId, 'open');
  }
  /* and a clip channel still round-trips through its own model */
  const volume = channel(channels, 'gainDb');
  const lowered: KeyframeChannel = { ...volume, points: volume.points.map((point) => ({ ...point, value: point.value - 3 })) };
  const written = withChannel(rich, keyframes, lowered);
  assert.ok(written);
  const after = channelsOf({ ...rich, ...written.clip }, keyframes);
  assert.deepEqual(channel(after, 'gainDb').points.map((point) => point.value), [-3, -9]);
});
