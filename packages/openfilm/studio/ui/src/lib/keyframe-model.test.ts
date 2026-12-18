/*
 * The keyframe model is an adapter: every channel it reads comes from a model that is already in film.html, and writing
 * a channel back into that model and reading it again gives the same channel (the round trip a curve editor relies on).
 * The clocks are checked with a clip that is sped up, trimmed and moved, where the three clocks disagree.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  channelSecondsOf, channelValueAt, channelsOf, keyframeTimes, filmSecondsOf, pointsOnFilm, timeRemapSpeedChannelOf, withChannel,
  TIME_REMAP_SPEED_KEY, type ChannelClip, type KeyframeChannel, type KeyframePoint,
} from './keyframe-model.ts';

/* 4 s of source, from its 2nd second, at 2x, starting 10 s into the film: source 2 s = clip 0 s = film 10 s */
const clip = (extra: Partial<ChannelClip> = {}): ChannelClip => ({
  id: 'open', at: 10, time: [2, 6], speed: 2,
  style: 'animation: open--scale 2s linear both, motion-in 0.5s ease-out backwards',
  ...extra,
});

const keyframes = {
  'open--scale': '0% { scale: 1 } 100% { scale: 1.2 }',
  'open--translate': '0% { translate: 0px 0px } 50% { translate: 10px 20px } 100% { translate: -4px 4px }',
};
const withMotion = (extra: Partial<ChannelClip> = {}): ChannelClip => clip({
  style: 'animation: open--scale 2s linear both, open--translate 2s linear both',
  ...extra,
});

const channel = (channels: readonly KeyframeChannel[], key: string): KeyframeChannel => {
  const found = channels.find((each) => each.key === key);
  assert.ok(found, `no channel ${key}`);
  return found;
};

/** The channel after its points are written into the clip and read back: the round trip. */
function roundTrip(clipIn: ChannelClip, channelIn: KeyframeChannel, keyframesIn: Record<string, string> = keyframes): KeyframeChannel {
  const written = withChannel(clipIn, keyframesIn, channelIn);
  assert.ok(written, `nothing written for ${channelIn.key}`);
  const next: ChannelClip = { ...clipIn, ...written.clip };
  const read = channelsOf(next, { ...keyframesIn, ...(written.keyframes ?? {}) } as Record<string, string>);
  return channel(read, channelIn.key);
}

/* ── the three clocks ── */

test('a source second reaches the film through the trim and the speed', () => {
  assert.equal(filmSecondsOf(clip(), 'source', 2), 10, 'the in point is the clip\'s first frame');
  assert.equal(filmSecondsOf(clip(), 'source', 4), 11, '2 s of source at 2x is 1 s of film');
  assert.equal(filmSecondsOf(clip(), 'source', 1), 10, 'before the in point the clip\'s first frame shows');
  assert.equal(channelSecondsOf(clip(), 'source', 10), 2);
  assert.equal(channelSecondsOf(clip(), 'source', 11), 4);
});

test('a clip second is a second from the clip\'s start, whatever its trim and speed', () => {
  assert.equal(filmSecondsOf(clip(), 'clip', 0), 10);
  assert.equal(filmSecondsOf(clip(), 'clip', 0.5), 10.5);
  assert.equal(channelSecondsOf(clip(), 'clip', 10.5), 0.5);
  /* the same clip without a trim or a speed: the two clocks part company there, which is why they are named */
  const plain: ChannelClip = { id: 'plain', at: 3, time: [0, 4], speed: 1 };
  assert.equal(filmSecondsOf(plain, 'source', 1), 4);
  assert.equal(filmSecondsOf(plain, 'clip', 1), 4);
  assert.equal(filmSecondsOf({ ...plain, speed: 0.5 }, 'source', 1), 5);
  assert.equal(filmSecondsOf({ ...plain, speed: 0.5 }, 'clip', 1), 4);
});

test('a film second is what it is, and the inverse of each of the others', () => {
  assert.equal(filmSecondsOf(clip(), 'film', 7), 7);
  assert.equal(channelSecondsOf(clip(), 'film', 7), 7);
  /* inside the clip: a source second before its in point is its first frame (the trim has no such second to name) */
  for (const clock of ['source', 'clip', 'film'] as const) {
    for (const at of clock === 'source' ? [2, 2.5, 4, 6] : [0, 0.5, 1, 3]) {
      const film = filmSecondsOf(clip(), clock, at);
      assert.ok(Math.abs(channelSecondsOf(clip(), clock, film) - at) < 0.001, `${clock} at ${at}`);
    }
  }
});

test('a channel\'s points on the film\'s clock are where the timeline draws them', () => {
  const volume = channel(channelsOf(clip({ volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3, gainDb: -6 }] })), 'gainDb');
  assert.deepEqual(pointsOnFilm(clip(), volume).map((point) => point.at), [10, 11.5]);
  assert.equal(volume.clock, 'source-local');
});

test('clip-local source seconds map through the trim and speed without moving the origin', () => {
  const volume = channel(channelsOf(clip({ volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3, gainDb: -6 }] })), 'gainDb');
  assert.equal(filmSecondsOf(clip(), 'source-local', 0), 10);
  assert.equal(filmSecondsOf(clip(), 'source-local', 3), 11.5);
  assert.equal(channelSecondsOf(clip(), 'source-local', 10), 0);
  assert.equal(channelSecondsOf(clip(), 'source-local', 11.5), 3);
});

test('a channel value follows hold, named eases and hand-shaped curves', () => {
  const base: KeyframeChannel = { clipId: 'open', kind: 'volume', key: 'gainDb', label: 'volume', min: -60, max: 12, unit: 'dB', clock: 'source-local', points: [] };
  assert.equal(channelValueAt({ ...base, points: [{ at: 0, value: 0, ease: 'hold' }, { at: 2, value: 10 }] }, 1), 0);
  assert.equal(channelValueAt({ ...base, points: [{ at: 0, value: 0, ease: 'hold' }, { at: 2, value: 10 }] }, 2), 10);
  assert.equal(channelValueAt({ ...base, points: [{ at: 0, value: 0, ease: 'ease-in' }, { at: 2, value: 10 }] }, 1), 2.5, 'volume uses the runtime quadratic ease');
  assert.equal(channelValueAt({ ...base, kind: 'effect', points: [{ at: 0, value: 0, ease: 'ease-in' }, { at: 2, value: 10 }] }, 1), 3.1535681250589302, 'effects keep CSS cubic-bezier easing');
  assert.equal(channelValueAt({ ...base, kind: 'effect', points: [{ at: 0, value: 0, ease: 'cubic-bezier(0, 0, 1, 1)' }, { at: 2, value: 10 }] }, 1), 5);
});

/* ── the adapters ── */

test('motion is read as transform channels on the clip\'s own clock', () => {
  const channels = channelsOf(withMotion(), keyframes);
  const scale = channel(channels, 'scale');
  assert.equal(scale.kind, 'transform');
  assert.equal(scale.clock, 'clip');
  assert.deepEqual(scale.points, [{ at: 0, value: 1 }, { at: 2, value: 1.2 }]);
  /* the two axes of one animation are two channels, so a value stays a number */
  assert.deepEqual(channel(channels, 'translate.x').points, [{ at: 0, value: 0 }, { at: 1, value: 10 }, { at: 2, value: -4 }]);
  assert.deepEqual(channel(channels, 'translate.y').points, [{ at: 0, value: 0 }, { at: 1, value: 20 }, { at: 2, value: 4 }]);
  assert.equal(channel(channels, 'translate.x').unit, 'px');
});

test('a motion channel written back leaves the clip\'s other animations alone, and reads the same', () => {
  const before = withMotion({ style: 'animation: open--scale 2s linear both, open--translate 2s linear both, motion-in 0.5s ease-out backwards' });
  const moved: KeyframeChannel = { ...channel(channelsOf(before, keyframes), 'scale'), points: [{ at: 0, value: 1 }, { at: 1.5, value: 2 }] };
  const written = withChannel(before, keyframes, moved);
  assert.ok(written);
  assert.match(written.clip.style ?? '', /motion-in 0\.5s ease-out backwards/, 'a preset animation is not Studio\'s to rewrite');
  assert.equal(written.keyframes?.['open--scale'], '0% { scale: 1 } 100% { scale: 2 }');
  assert.deepEqual(roundTrip(before, moved).points, [{ at: 0, value: 1 }, { at: 1.5, value: 2 }]);
  /* moving one axis keeps the other where it was: a pair of channels round-trips together */
  const x = channel(channelsOf(before, keyframes), 'translate.x');
  const shifted: KeyframeChannel = { ...x, points: x.points.map((point) => ({ ...point, value: point.value + 5 })) };
  const after = roundTrip(before, shifted);
  assert.deepEqual(after.points.map((point) => point.value), [5, 15, 1]);
  assert.deepEqual(channel(channelsOf({ ...before, ...withChannel(before, keyframes, shifted)!.clip }, keyframes), 'translate.y').points.map((point) => point.value), [0, 20, 4]);
});

test('the volume curve is read on the source\'s clock, its segment rules kept', () => {
  /* a curve as the file writes it: its first point is the clip's in point, and its seconds stay inside the trim (4 s) */
  const curve = [{ at: 0, gainDb: 0, interp: 'hold' as const }, { at: 2, gainDb: -6, interp: 'easeOut' as const }, { at: 3.999, gainDb: 3 }];
  const volume = channel(channelsOf(clip({ volumeCurve: curve })), 'gainDb');
  assert.equal(volume.clock, 'source-local');
  assert.equal(volume.unit, 'dB');
  assert.deepEqual(volume.points, [
    { at: 0, value: 0, ease: 'hold' },
    { at: 2, value: -6, ease: 'ease-out' },
    { at: 3.999, value: 3 },
  ]);
  assert.deepEqual(roundTrip(clip({ volumeCurve: curve }), volume).points, volume.points);
  /* the file's own names come back, not the channel's: the write is the format's */
  const written = withChannel(clip({ volumeCurve: curve }), undefined, volume);
  assert.deepEqual(written?.clip.volumeCurve, curve);
});

test('a volume channel written back is a curve the format takes: from 0, in range, a millisecond apart', () => {
  const points: KeyframePoint[] = [{ at: 1.5, value: 40 }, { at: 1.5004, value: 0 }, { at: 0.4, value: -80 }];
  const volume: KeyframeChannel = { clipId: 'open', kind: 'volume', key: 'gainDb', label: 'volume', min: -60, max: 12, unit: 'dB', clock: 'source', points };
  const written = withChannel(clip(), undefined, volume);
  /* clamped to the mixer's own range, the two points a fraction of a millisecond apart made one, the first at 0 */
  assert.deepEqual(written?.clip.volumeCurve, [{ at: 0, gainDb: -60 }, { at: 1.5, gainDb: 12 }]);
  /* one point is not a curve: nothing is written and the clip keeps what it has */
  assert.equal(withChannel(clip(), undefined, { ...volume, points: [{ at: 0, value: 0 }] }), null);
});

test('volume and speed writers enforce the source end, point cap and supported easing', () => {
  const many: KeyframePoint[] = Array.from({ length: 129 }, (_, i) => ({ at: i * 0.02, value: 0 }));
  const volume: KeyframeChannel = { clipId: 'open', kind: 'volume', key: 'gainDb', label: 'volume', min: -60, max: 12, unit: 'dB', clock: 'source-local', points: many };
  const written = withChannel(clip(), undefined, volume);
  assert.equal(written?.clip.volumeCurve?.length, 128);
  assert.equal(withChannel(clip(), undefined, { ...volume, points: [{ at: 0, value: 0 }, { at: 4, value: 0 }] }), null);
  assert.equal(withChannel(clip(), undefined, { ...volume, points: [{ at: 0, value: 0, ease: 'cubic-bezier(0, 0, 1, 1)' }, { at: 1, value: 0 }] }), null);
  const speed: KeyframeChannel = { clipId: 'open', kind: 'speed', key: 'speed', label: 'speed', min: 0.01, max: 100, unit: '×', clock: 'source-local', points: [{ at: 0, value: 1 }, { at: 1, value: 1 }] };
  assert.equal(withChannel(clip(), undefined, { ...speed, points: [{ at: 0, value: 1, ease: 'ease-in' }, { at: 1, value: 1 }] }), null);
});

test('a speed curve is a channel of the source too, and a time remap one of the clip', () => {
  const curve = [{ at: 0, speed: 1 }, { at: 3.999, speed: 3 }];
  const speed = channel(channelsOf(clip({ speedCurve: curve })), 'speed');
  assert.equal(speed.kind, 'speed');
  assert.equal(speed.clock, 'source-local');
  assert.equal(speed.unit, '\u00d7');
  assert.deepEqual(speed.points, [{ at: 0, value: 1 }, { at: 3.999, value: 3 }]);
  assert.deepEqual(roundTrip(clip({ speedCurve: curve }), speed).points, speed.points);

  const remap = {
    clipId: 'open', enable: true, interpMode: 'nearest' as const, reverse: false, audioFollow: false,
    keyframes: [
      { id: 'a', outTime: 0, srcTime: 2, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 3, dy: 1 }, inType: 'bezier' as const, outType: 'linear' as const },
      { id: 'b', outTime: 2, srcTime: 6, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
    ],
  };
  const remapChannel = channel(channelsOf(clip({ timeRemap: remap })), 'timeRemap');
  assert.equal(remapChannel.clock, 'clip');
  assert.deepEqual(remapChannel.points, [{ at: 0, value: 2 }, { at: 2, value: 6 }]);
  assert.deepEqual(roundTrip(clip({ timeRemap: remap }), remapChannel).points, remapChannel.points);
  /* a key that is already there keeps its handles: they say how the curve travels, which a point does not */
  const steep: KeyframeChannel = { ...remapChannel, points: [{ at: 0, value: 2 }, { at: 2, value: 4 }] };
  const written = withChannel(clip({ timeRemap: remap }), undefined, steep);
  assert.deepEqual(written?.clip.timeRemap?.keyframes[0]?.outHandle, { dx: 3, dy: 1 });
  assert.equal(written?.clip.timeRemap?.keyframes[1]?.srcTime, 4);
});

test('effect keyframes are channels of the source, and write back into their own parameter', () => {
  const fx = {
    effects: [
      {
        id: 'e1', effectId: 'fixed.brightness', enabled: true, params: { amount: 0.2 },
        keyframes: { amount: [{ t: 2, value: 0.1 }, { t: 3, value: 0.6, ease: 'ease-out' as const }] },
      },
      { id: 'e2', effectId: 'fixed.saturation', enabled: true, params: { amount: 1 } },
    ],
  };
  const brightness = channel(channelsOf(clip({ fx })), 'effect.e1.amount');
  assert.equal(brightness.kind, 'effect');
  assert.equal(brightness.clock, 'source');
  assert.deepEqual(brightness.points, [{ at: 2, value: 0.1 }, { at: 3, value: 0.6, ease: 'ease-out' }]);
  assert.deepEqual(roundTrip(clip({ fx }), brightness).points, brightness.points);
  /* a curve of four numbers is kept as a curve, and the rule the channel does not name is linear */
  const curved: KeyframeChannel = { ...brightness, points: [{ at: 2, value: 0.1, ease: 'cubic-bezier(0.42, 0, 0.58, 1)' }, { at: 3, value: 0.6 }] };
  const written = withChannel(clip({ fx }), undefined, curved);
  assert.deepEqual(written?.clip.fx?.effects[0]?.keyframes?.amount, [
    { t: 2, value: 0.1, curve: [0.42, 0, 0.58, 1] },
    { t: 3, value: 0.6, ease: 'linear' },
  ]);
  /* the other instance is untouched */
  assert.equal(written?.clip.fx?.effects[1], fx.effects[1]);
});

test('a pan: its panCurve as a source-clocked channel, or one balance written as a static pan', () => {
  const pan = channel(channelsOf(clip({ panner: { balance: -0.4, mode: 'pan' } })), 'balance');
  assert.equal(pan.clock, 'clip');
  assert.deepEqual(pan.points, [{ at: 0, value: -0.4 }]);
  /* one flat value is the constant panner: written as `pan` mode, so it sounds as the curve's flat line does */
  assert.deepEqual(withChannel(clip({ panner: { balance: -0.4, mode: 'pan' } }), undefined, { ...pan, points: [{ at: 0, value: 0.25 }, { at: 3.999, value: 0.25 }] })?.clip,
    { id: 'open', panCurve: null, panner: { balance: 0.25, mode: 'pan' } });
  /* a centred clip has no pan channel: nothing to draw and nothing to write */
  assert.deepEqual(channelsOf(clip({ panner: { balance: 0 } })), []);
  /* a panCurve is a curve on the source clock, read and written as one */
  const curved = channel(channelsOf(clip({ panCurve: [{ at: 0, value: -1 }, { at: 2, value: 1, interp: 'hold' }] })), 'balance');
  assert.equal(curved.clock, 'source-local');
  assert.deepEqual(curved.points, [{ at: 0, value: -1 }, { at: 2, value: 1, ease: 'hold' }]);
  const written = withChannel(clip(), undefined, { ...curved, points: [{ at: 0, value: -0.5 }, { at: 1.5, value: 0.5, ease: 'ease-in' }, { at: 3, value: 0 }] });
  assert.deepEqual(written?.clip.panCurve, [{ at: 0, value: -0.5 }, { at: 1.5, value: 0.5, interp: 'easeIn' }, { at: 3, value: 0 }]);
  assert.equal(written?.clip.panner, undefined, 'a curve writes no constant beside it');
});

test('a clip with nothing keyed has no channels, and an unknown channel writes nothing', () => {  assert.deepEqual(channelsOf({ ...clip(), style: undefined }), []);
  const none: KeyframeChannel = { clipId: 'open', kind: 'volume', key: 'gainDb', label: 'volume', min: -60, max: 12, unit: 'dB', clock: 'source', points: [] };
  assert.equal(withChannel(clip(), undefined, none), null);
  /* an effect channel whose instance has gone writes nothing rather than a chain without it */
  const orphan: KeyframeChannel = { clipId: 'open', kind: 'effect', key: 'effect.gone.amount', label: 'x', min: 0, max: 1, unit: '', clock: 'source', points: [{ at: 0, value: 1 }] };
  assert.equal(withChannel(clip(), undefined, orphan), null);
});

test('a time remap read as a speed band is a flat line at the speed the clip plays at', () => {
  /* the clip is 4 s of source at 2x: 2 s of film, and it plays at 200% */
  const flat = timeRemapSpeedChannelOf(clip());
  assert.ok(flat);
  assert.equal(flat.kind, 'speed');
  assert.equal(flat.key, TIME_REMAP_SPEED_KEY);
  assert.equal(flat.unit, '%');
  assert.equal(flat.clock, 'clip');
  assert.deepEqual(flat.points, [{ at: 0, value: 200 }, { at: 2, value: 200 }]);
  /* the view is not a channel of its own: the inspector's list still has the one `timeRemap` channel */
  const remap = {
    clipId: 'open', enable: true, interpMode: 'nearest' as const, reverse: false, audioFollow: false,
    keyframes: [
      { id: 'a', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
      { id: 'b', outTime: 2, srcTime: 6, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
    ],
  };
  assert.equal(channelsOf(clip({ timeRemap: remap })).some((each) => each.key === TIME_REMAP_SPEED_KEY), false);
  /* 6 s of source over 2 s of film: one flat line at 300% */
  const fast = timeRemapSpeedChannelOf({ ...clip(), time: [0, 6], timeRemap: remap });
  assert.ok(fast);
  assert.deepEqual(fast.points.map((point) => point.at), [0, 2]);
  fast.points.forEach((point) => assert.ok(Math.abs(point.value - 300) < 0.1, `${point.value}`));
});

test('writing the speed band writes one time remap whose curve plays at those speeds', () => {
  const long: ChannelClip = { id: 'open', at: 0, time: [0, 8], speed: 1 };
  const band = timeRemapSpeedChannelOf(long);
  assert.ok(band);
  assert.deepEqual(band.points, [{ at: 0, value: 100 }, { at: 8, value: 100 }]);
  const ramp: KeyframeChannel = { ...band, points: [{ at: 0, value: 80 }, { at: 4, value: 100 }, { at: 8, value: 80 }] };
  const written = withChannel(long, undefined, ramp);
  const timeRemap = written?.clip.timeRemap;
  assert.ok(timeRemap);
  assert.equal(timeRemap.keyframes.length, 3);
  /* the source travels the trapezoid of the two speeds: 0.9 x 4 s either side */
  assert.equal(timeRemap.keyframes[1]!.srcTime, 3.6);
  assert.equal(timeRemap.keyframes[2]!.srcTime, 7.2);
  assert.equal(timeRemap.keyframes[1]!.outType, 'bezier');
  /* one patch of the clip's own field and nothing else: no second store */
  assert.deepEqual(Object.keys(written!.clip).sort(), ['id', 'timeRemap']);
  /* and the band reads the speeds it was given back */
  const again = timeRemapSpeedChannelOf({ ...long, ...written!.clip });
  assert.ok(again);
  [80, 100, 80].forEach((speed, index) => assert.ok(Math.abs(again.points[index]!.value - speed) < 0.5, `key ${index}`));
  /* one point is not a curve, exactly as for the other writers */
  assert.equal(withChannel(long, undefined, { ...band, points: [{ at: 0, value: 100 }] }), null);
});

/* ── the animation switch (plan M1-4) ── */

test('a switched-off motion channel reads as off, keeps its points, and switching it on writes the animation again', () => {
  const before = withMotion();
  const scale = channel(channelsOf(before, keyframes), 'scale');
  const written = withChannel(before, keyframes, { ...scale, enabled: false });
  assert.ok(written);
  assert.match(written.clip.style ?? '', /--kf-off-scale: open--scale 2s linear both/);
  assert.doesNotMatch(written.clip.style ?? '', /animation: [^;]*open--scale/);
  const readKeys = { ...keyframes, ...written.keyframes } as unknown as Record<string, string>;
  const after: ChannelClip = { ...before, ...written.clip };
  const off = channel(channelsOf(after, readKeys), 'scale');
  assert.equal(off.enabled, false, 'the channel is drawn, its animation switched off');
  assert.deepEqual(off.points, scale.points, 'every frame is still there');

  /* switching it back on writes the animation it was, with the same frames and the same seconds */
  const on = withChannel(after, readKeys, { ...off, enabled: true });
  assert.ok(on);
  assert.doesNotMatch(on.clip.style ?? '', /--kf-off-scale/);
  const onKeys = { ...readKeys, ...on.keyframes } as unknown as Record<string, string>;
  const back = channel(channelsOf({ ...after, ...on.clip }, onKeys), 'scale');
  assert.equal(back.enabled, true);
  assert.deepEqual(back.points, scale.points);
});

test('clearing a motion channel takes its animation and its off entry away in one write', () => {
  const before = withMotion();
  const scale = channel(channelsOf(before, keyframes), 'scale');
  const off = withChannel(before, keyframes, { ...scale, enabled: false });
  assert.ok(off);
  const readKeys = { ...keyframes, ...off.keyframes } as unknown as Record<string, string>;
  const after: ChannelClip = { ...before, ...off.clip };
  const cleared = withChannel(after, readKeys, { ...channel(channelsOf(after, readKeys), 'scale'), points: [] });
  assert.ok(cleared);
  assert.equal(cleared.keyframes?.['open--scale'], null);
  assert.doesNotMatch(cleared.clip.style ?? '', /--kf-off-scale|animation: [^;]*open--scale/);
  /* the other channel stays, its frames and its animation */
  assert.match(cleared.clip.style ?? '', /open--translate 2s linear both/);
});

test('an effect parameter switched off keeps its frames and only stops driving the value', () => {
  const fx = {
    effects: [{
      id: 'e1', effectId: 'fixed.brightness', enabled: true, params: { amount: 0.2 },
      keyframes: { amount: [{ t: 2, value: 0.1 }, { t: 3, value: 0.6 }] },
      keyframesOff: ['amount'],
    }],
  };
  const off = channel(channelsOf(clip({ fx })), 'effect.e1.amount');
  assert.equal(off.enabled, false);
  assert.deepEqual(off.points.map(({ at, value }) => ({ at, value })), [{ at: 2, value: 0.1 }, { at: 3, value: 0.6 }], 'the frames stay');
  /* switching it on drops only the off list; the frames are the same */
  const bare = (keys: { t: number; value: unknown }[] | undefined) => keys?.map(({ t, value }) => ({ t, value }));
  const written = withChannel(clip({ fx }), undefined, { ...off, enabled: true });
  assert.deepEqual(bare(written?.clip.fx?.effects[0]?.keyframes?.amount), bare(fx.effects[0]!.keyframes.amount));
  assert.equal(written?.clip.fx?.effects[0]?.keyframesOff, undefined);
  /* switching it off writes the switch beside the frames it keeps */
  const again = withChannel(clip({ fx: { effects: [{ ...fx.effects[0]!, keyframesOff: undefined }] } }), undefined, { ...off, enabled: false });
  assert.deepEqual(again?.clip.fx?.effects[0]?.keyframesOff, ['amount']);
  assert.deepEqual(bare(again?.clip.fx?.effects[0]?.keyframes?.amount), bare(fx.effects[0]!.keyframes.amount));
});

test('a cleared effect channel removes its parameter frames — the one undoable clear', () => {
  const fx = {
    effects: [{
      id: 'e1', effectId: 'fixed.brightness', enabled: true, params: { amount: 0.2 },
      keyframes: { amount: [{ t: 2, value: 0.1 }, { t: 3, value: 0.6 }] },
    }],
  };
  const amount = channel(channelsOf(clip({ fx })), 'effect.e1.amount');
  const written = withChannel(clip({ fx }), undefined, { ...amount, points: [] });
  assert.equal(written?.clip.fx?.effects[0]?.keyframes, undefined);
  assert.equal(written?.clip.fx?.effects[0]?.keyframesOff, undefined);
});
test('navigation merges coincident keys in film time and excludes trimmed points', () => {
  assert.deepEqual(keyframeTimes(withMotion(), 10000, 12000, keyframes), [10000, 11000, 12000]);
  assert.deepEqual(keyframeTimes(withMotion(), 10001, 11999, keyframes), [11000]);
  assert.deepEqual(keyframeTimes(clip({ style: '' }), 10000, 12000), []);
});
