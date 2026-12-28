import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorTime, decodes, EASE_STEP, LONG_SOUND, easedLead, fadeSteps, fileTime, joinAt, JUMP, shouldSyncLead, panOf, panSteps, SEEK_FADE, seekPlan, sideGainsOf, soundsDue, stretchRate, volumeSteps } from './player.ts';
import { easeFraction } from '../../../../src/volume-curve.mjs';
import { fadeKnots, mediaPlays } from '../../../../src/film-doc.mjs';
import { volumeKnotsOf, volumeStageOf } from '../../../../src/shared.mjs';
import * as player from './player.ts';

test('a sound\'s fades as ramps: where it is now, then each corner after it', () => {
  /* 4 s long, 1 s in, 2 s out */
  assert.deepEqual(fadeSteps(0, 4, [1, 2]), [[0, 0], [1, 1], [2, 1], [4, 0]]);
  assert.deepEqual(fadeSteps(0.5, 4, [1, 2]), [[0.5, 0.5], [1, 1], [2, 1], [4, 0]]);
  /* played from inside the fade out */
  assert.deepEqual(fadeSteps(3, 4, [1, 2]), [[3, 0.5], [4, 0]]);
  assert.deepEqual(fadeSteps(1, 4, undefined), [[1, 1]]);
  /* only a fade out: full until it starts */
  assert.deepEqual(fadeSteps(0, 2, [0, 0.5]), [[0, 1], [1.5, 1], [2, 0]]);
});

test('fades longer together than the clip are shortened alike to fit, exactly as the picture draws them', () => {
  /* 2 s clip, 1.5 s in and 1.5 s out: fitted to 1 s each, so the middle is full and the two ramps meet */
  assert.deepEqual(fadeSteps(0, 2, [1.5, 1.5]), [[0, 0], [1, 1], [2, 0]]);
  /* played from inside the fitted fade out: no corner before where it starts, the gain the sampler gives */
  assert.deepEqual(fadeSteps(1.25, 2, [1.5, 1.5]), [[1.25, 0.75], [2, 0]]);
  /* the player's knots and film-doc's fadeKnots are the same sampler, sample for sample */
  for (const [local, length, fade] of [
    [0, 4, [1, 2]], [0.5, 4, [1, 2]], [3, 4, [1, 2]], [0, 2, [0, 0.5]], [0, 2, [0, 0]], [0, 2, [1.5, 1.5]],
  ] as const) {
    assert.deepEqual(fadeSteps(local, length, fade), fadeKnots(local, length, fade), `at ${local} of ${length}`);
  }
});

test('a seek while playing hands the sound over: the film second heard a lead from now, the line following it', () => {
  const plan = seekPlan(12.5, 20, 1, 0.3, 1000);
  assert.equal(plan.heardLine.t, 12.5, 'the sound of the new place starts there');
  assert.equal(plan.at, 1000 + 0.03, 'one lead from now, where the old sound reaches silence');
  assert.equal(plan.line.t, 12.5);
  assert.equal(plan.line.at, (1000.03 - 0.3) * 1000, 'the picture is at t when that is heard');
  assert.ok(plan.at - 1000 < 0.1, 'the new sound starts well inside 100 ms');
  assert.ok(SEEK_FADE <= 0.03, 'the old sound falls silent by the time the new one starts');
  /* clamped to the film, either end */
  assert.equal(seekPlan(99, 20, 2, 0, 0).heardLine.t, 20);
  assert.equal(seekPlan(-3, 20, 2, 0, 0).heardLine.t, 0);
  /* at another speed the line moves on twice as fast, from the same second */
  assert.equal(seekPlan(4, 20, 2, 0, 0).line.rate, 2);
});

test('the film plays on a line: held at its second until its moment comes, then on at its rate', () => {
  const a = { t: 10, at: 1000, rate: 1 };
  assert.equal(anchorTime(a, 900), 10, 'before the sound is heard the picture waits where it starts');
  assert.equal(anchorTime(a, 1000), 10);
  assert.equal(anchorTime(a, 1500), 10.5);
  assert.equal(anchorTime({ ...a, rate: 2 }, 1500), 11);
});

test('the sound\'s lead over the page\'s clock is eased in a little at a time, taken at once when far off or new', () => {
  assert.equal(easedLead(null, 3.25), 3.25, 'the first one is taken as it is');
  assert.equal(easedLead(3.25, 3.2502), 3.2502, 'within a step: taken');
  assert.equal(easedLead(3.25, 3.26), 3.25 + EASE_STEP, 'further: one step toward it');
  assert.equal(easedLead(3.25, 3.24), 3.25 - EASE_STEP);
  assert.equal(easedLead(3.25, 3.25 + JUMP + 0.01), 3.25 + JUMP + 0.01, 'far off: another device, taken at once');
});

test('sounds are started a few seconds ahead of the film, each once, solo leaving the others out', () => {
  const s = (at: number, length: number, clip: string) => ({ src: `${clip}.wav`, at, from: 0, to: length, volume: 1, speed: 1, clip });
  const sounds = [s(0, 2, 'a'), s(1, 20, 'b'), s(9, 1, 'c'), s(30, 1, 'd')];
  assert.deepEqual(soundsDue(sounds, 1.5, 9.5, new Set(), null), [0, 1, 2], 'playing at 1.5, or starting before 9.5');
  assert.deepEqual(soundsDue(sounds, 1.5, 9.5, new Set([0, 2]), null), [1], 'not started twice');
  assert.deepEqual(soundsDue(sounds, 2.5, 9.5, new Set(), null), [1, 2], 'one that ended before is not');
  assert.deepEqual(soundsDue(sounds, 1.5, 9.5, new Set(), new Set(['b'])), [1], 'solo: only the clips heard');
  /* a sound of a faster clip lasts less on the film */
  assert.deepEqual(soundsDue([{ ...s(0, 4, 'e'), speed: 2 }], 2.5, 3, new Set(), null), []);
});

test('a sound heard at another speed is played by a media element at its rate, pitch kept; at 1× it is decoded', () => {
  /* its clip's speed by the viewer's */
  assert.equal(stretchRate(2, 1), 2);
  assert.equal(stretchRate(2, 0.75), 1.5);
  assert.equal(stretchRate(1, 0.25), 0.25);
  assert.equal(stretchRate(1, 1 / 3), 0.3333);
  /* at 1× (by any pair), the decoded sound plays */
  assert.equal(stretchRate(1, 1), null);
  assert.equal(stretchRate(2, 0.5), null);
  /* within what a browser plays */
  assert.equal(stretchRate(64, 2), 16);
  assert.equal(stretchRate(0.1, 0.25), 1 / 16);
});

test('a sound is heard here only at a rate a browser plays: past 16× or under 1/16×, the picture goes on alone', () => {
  /* a clip's speed by the viewer's */
  assert.equal(mediaPlays(16 * 1), true);
  assert.equal(mediaPlays(4 * 4), true);
  assert.equal(mediaPlays(0.25 * 0.25), true);
  assert.equal(mediaPlays(0.1 * 1), true);
  assert.equal(mediaPlays(100 * 1), false);
  assert.equal(mediaPlays(16 * 1.5), false);
  assert.equal(mediaPlays(0.1 * 0.25), false);
});

test('where in its file a sound is at a film second', () => {
  /* a clip at 2× of the file's seconds 10–20, at film second 4 */
  const s = { src: 'a.wav', at: 4, from: 10, to: 20, volume: 1, speed: 2 };
  assert.equal(fileTime(s, 4), 10);
  assert.equal(fileTime(s, 5), 12);
  assert.equal(fileTime({ ...s, speed: 1 }, 6.5), 12.5);
});

test('a curved sound uses the shared source-time mapping and integrated duration', () => {
  const s = { src: 'a.wav', at: 4, from: 2, to: 6, volume: 1, speed: 9,
    speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 3 }] };
  assert.equal(fileTime(s, 4), 2);
  assert.ok(Math.abs(fileTime(s, 4 + Math.log(2)) - 3) < 1e-12);
  assert.equal(joinAt(s, { t: 0, at: 0 }, 4 + Math.log(3) + 2 / 3 + 0.01, 1, 4), null);
});

test('curved audio is continuously resampled at its integrated duration without changing pitch', async () => {
  const render = (player as unknown as { curveAudio?: (sound: Parameters<typeof player.fileTime>[0], input: { sampleRate: number; duration: number; numberOfChannels: number; getChannelData: (channel: number) => Float32Array }) => { sampleRate: number; length: number; channels: Float32Array[] } }).curveAudio;
  assert.equal(typeof render, 'function');
  const sampleRate = 8000;
  const source = new Float32Array(Math.round(sampleRate * 0.8));
  for (let i = 0; i < source.length; i += 1) source[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.2;
  const input = { sampleRate, duration: 0.8, numberOfChannels: 1, getChannelData: () => source };
  const sound = { src: 'a.wav', at: 0, from: 0, to: 0.8, volume: 1, speed: 1, speedCurve: [{ at: 0, speed: 1 }, { at: 0.799, speed: 3 }] };
  const output = render!(sound, input);
  const span = { from: 0, to: 0.8, speedCurve: sound.speedCurve };
  const expected = (await import('../../../../src/film-doc.mjs')).speedCurvePlayback(span).reduce((total, part) => total + part.length, 0);
  assert.ok(Math.abs(output.length / sampleRate - expected) < 1 / sampleRate);
  let crossings = 0;
  for (let i = 1; i < output.length; i += 1) if (output.channels[0][i - 1] <= 0 && output.channels[0][i] > 0) crossings += 1;
  const frequency = crossings / (output.length / sampleRate);
  assert.ok(frequency > 410 && frequency < 470, `pitch moved to ${frequency} Hz`);
});

test('a time-remapped sound samples and lasts through the shared output-to-source curve', () => {
  const s = { src: 'a.wav', at: 4, from: 2, to: 6, volume: 1, speed: 9,
    timeRemap: { clipId: 'a', enable: true, interpMode: 'nearest' as const, reverse: true, audioFollow: true,
      keyframes: [
        { id: 'start', outTime: 0, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
        { id: 'end', outTime: 2, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
      ] } };
  /* the curve is solved by Bezier root-finding: its linear segments land within a millionth of a second */
  const near = (got: number, want: number) => assert.ok(Math.abs(got - want) < 1e-6, `${got} !== ${want}`);
  near(fileTime(s, 4), 6);
  near(fileTime(s, 5), 4);
  near(fileTime(s, 6), 2);
  assert.equal(joinAt(s, { t: 0, at: 0 }, 6.01, 1, 4), null);
  /* A nested film crops both ends on the output clock, not by reversing the source trim. */
  const cropped = { ...s, timeRemapOffset: 0.5, timeRemapLength: 1 };
  near(fileTime(cropped, 4), 5);
  near(fileTime(cropped, 5), 3);
  assert.equal(joinAt(cropped, { t: 0, at: 0 }, 5.01, 1, 4), null);
});

test('a remap with audioFollow absent or false keeps legacy sound timing', () => {
  const timeRemap = { clipId: 'a', enable: true, interpMode: 'nearest' as const, reverse: false, audioFollow: false,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
      { id: 'end', outTime: 1, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
    ] };
  const s = { src: 'a.wav', at: 0, from: 0, to: 4, volume: 1, speed: 2, timeRemap };
  assert.equal(fileTime(s, 1), 2);
  assert.equal(joinAt(s, { t: 0, at: 0 }, 2.01, 1, 0), null);
});

test('time-remapped preview audio renders the remap duration and keeps reverse and frozen samples finite', async () => {
  const render = (player as unknown as { curveAudio?: (sound: Parameters<typeof player.fileTime>[0], input: { sampleRate: number; duration: number; numberOfChannels: number; getChannelData: (channel: number) => Float32Array }) => { sampleRate: number; length: number; channels: Float32Array[] } }).curveAudio;
  assert.equal(typeof render, 'function');
  const sampleRate = 8000;
  const source = Float32Array.from({ length: sampleRate }, (_, i) => Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.2);
  const sound = { src: 'a.wav', at: 0, from: 0, to: 1, volume: 1, speed: 9,
    timeRemap: { clipId: 'a', enable: true, interpMode: 'nearest' as const, reverse: true, audioFollow: true,
      keyframes: [
        { id: 'start', outTime: 0, srcTime: 1, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
        { id: 'hold', outTime: 1, srcTime: 1, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
        { id: 'end', outTime: 2, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
      ] } };
  const output = render!(sound, { sampleRate, duration: 1, numberOfChannels: 1, getChannelData: () => source });
  assert.equal(output.length, 2 * sampleRate);
  assert.ok(output.channels[0].every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 0.21));
  assert.ok(output.channels[0].slice(8000, 12000).some((sample) => Math.abs(sample) > 0.1), 'the frozen span is audible');
});

test('a sound whose file is ready only late joins where the film is then, not where loading began; ended, not at all', () => {
  /* 4 s long from film second 2, at 2×; the line: film second 1 heard at audio time 10, the film at the viewer's 1× */
  const s = { src: 'a.wav', at: 2, from: 10, to: 18, volume: 1, speed: 2, clip: 'a' };
  const heard = { t: 1, at: 10 };
  /* due at film second 2 (audio 11), ready at audio 12.5: film second 3.5, its file 13 s in */
  assert.equal(joinAt(s, heard, 12.5, 1, 2), 3.5);
  assert.equal(fileTime(s, 3.5), 13);
  /* ready on time: from its start */
  assert.equal(joinAt(s, heard, 10.5, 1, 2), 2);
  /* the viewer at 2×: twice as far on */
  assert.equal(joinAt(s, heard, 12, 2, 2), 5);
  /* ready after it ended (film second 6) */
  assert.equal(joinAt(s, heard, 15.5, 1, 2), null);
});

test('a sound longer than LONG_SOUND is streamed by a media element, not decoded whole; one of unknown length is decoded', () => {
  assert.equal(decodes(3), true);
  assert.equal(decodes(LONG_SOUND), true);
  assert.equal(decodes(LONG_SOUND + 1), false);
  assert.equal(decodes(20 * 60), true, 'a 20-minute talking head is still decoded, sample for sample in sync');
  assert.equal(decodes(13436), false, 'a 3 h 43 min recording: some 5 GB decoded');
  assert.equal(decodes(null), true, 'not told: decoded, as before');
  assert.equal(decodes(Number.NaN), true);
});

test('a channel level scales one side only; the untouched side stays as it was (E-09)', () => {
  const sound = { src: 'a.wav', at: 0, from: 0, to: 4, volume: 1, speed: 1 };
  assert.deepEqual(sideGainsOf(sound), [1, 1], 'nothing set: no node is inserted at all');
  assert.deepEqual(sideGainsOf({ ...sound, channelVolume: { left: 0.5 } }), [0.5, 1]);
  assert.deepEqual(sideGainsOf({ ...sound, channelVolume: { left: 0.5, right: 0.25 } }), [0.5, 0.25]);
  /* the volume field's ceiling, and a negative value that film-doc would let through, read as untouched */
  assert.deepEqual(sideGainsOf({ ...sound, channelVolume: { left: 9, right: -2 } }), [5, 1]);
  assert.deepEqual(sideGainsOf({ ...sound, channelVolume: { left: 2, right: 1 } }), [2, 1], '+6 dB is twice the level');
});

test('a balance panner fades the far side; a pan panner moves the image instead', () => {
  const sound = { src: 'a.wav', at: 0, from: 0, to: 4, volume: 1, speed: 1 };
  /* balance right: the left side goes, the right one is left alone (a desk's balance, not a pan) */
  assert.deepEqual(sideGainsOf({ ...sound, panner: { balance: 0.5, mode: 'balance' } }), [0.5, 1]);
  assert.equal(panOf({ ...sound, panner: { balance: 0.5, mode: 'balance' } }), 0);
  /* pan right: no side gain, the stereo panner carries the position */
  assert.deepEqual(sideGainsOf({ ...sound, panner: { balance: 0.5, mode: 'pan' } }), [1, 1]);
  assert.equal(panOf({ ...sound, panner: { balance: 0.5, mode: 'pan' } }), 0.5);
  /* both at once: the levels and the balance fold together, the pan stays apart */
  assert.deepEqual(sideGainsOf({ ...sound, channelVolume: { left: 2, right: 0.5 }, panner: { balance: -0.5, mode: 'balance' } }),
    [2, 0.25]);
  assert.deepEqual(sideGainsOf({ ...sound, panner: { balance: 4 } }), [0, 1], 'a balance beyond the range is full right');
  assert.equal(panOf({ ...sound, panner: { balance: -4, mode: 'pan' } }), -1);
});

test('a panCurve drives the panner: the mix\'s own clock, and the constant panner stands aside', () => {
  const sound = { src: 'a.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1 };
  const curve = [{ at: 0, value: -1 }, { at: 4, value: 1 }];
  const steps = panSteps({ ...sound, panCurve: curve }, 0);
  assert.deepEqual(steps.map(([at]) => at), [0, 4], 'the points, where the film reaches their source seconds');
  assert.equal(steps[0][1], -1, 'hard left at the first point');
  assert.equal(steps[1][1], 1, 'hard right at the second');
  const inside = panSteps({ ...sound, panCurve: curve }, 2);
  assert.deepEqual(inside.map(([at]) => at), [2, 4], 'the point behind where it starts is not scheduled');
  assert.equal(inside[0][1], 0, 'read where it starts: the centre at 2 s');
  const fast = panSteps({ ...sound, speed: 2, panCurve: curve }, 0);
  assert.deepEqual(fast.map(([at]) => at), [0, 2], 'at 2× the film reaches source 4 s at 2 s');
  assert.equal((fast[1] as [number, number, string])[2], undefined, 'a linear segment carries no marker');
  const hold = panSteps({ ...sound, panCurve: [{ at: 0, value: -1, interp: 'hold' as const }, { at: 4, value: 1 }] }, 0);
  assert.equal((hold[1] as [number, number, string])[2], 'hold', 'a step keeps its marker');
  assert.deepEqual(panSteps(sound, 0), [], 'no curve: nothing to schedule (the constant panner is all there is)');
  /* the curve stands in for the panner: a static balance beside it is not also applied */
  assert.deepEqual(sideGainsOf({ ...sound, panner: { balance: 0.5, mode: 'balance' }, panCurve: curve }), [1, 1]);
});

test('a sound\'s volumeCurve is gain ramps on the film\'s clock, by the same reading the mix uses', () => {
  const sound = { src: 'a.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1 };
  const curve = [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -6 }];
  const steps = volumeSteps({ ...sound, volumeCurve: curve }, 0);
  assert.deepEqual(steps.map(([at]) => at), [0, 4], 'the points, where the film reaches their source seconds');
  assert.equal(steps[0][1], 1, '0 dB at the first point');
  assert.ok(Math.abs(steps[1][1] - 10 ** (-6 / 20)) < 1e-9, '−6 dB at the second');
  /* played from inside: the first step is the curve read there, −3 dB at 2 s, and the point behind it (0 s) is not
     taken — a ramp may not run backwards, so only points after where it starts are scheduled */
  const inside = volumeSteps({ ...sound, volumeCurve: curve }, 2);
  assert.deepEqual(inside.map(([at]) => at), [2, 4], 'the point at 0 s is behind where it starts: no ramp for it');
  assert.ok(Math.abs(inside[0][1] - 10 ** (-3 / 20)) < 1e-9);
  /* at 2× the film reaches source 4 s at 2 s */
  const fast = volumeSteps({ ...sound, speed: 2, volumeCurve: curve }, 0);
  assert.deepEqual(fast.map(([at]) => at), [0, 2]);
  /* no curve: nothing to ramp (the constant `volume` is all there is) */
  assert.deepEqual(volumeSteps(sound, 0), []);
});

test('a hold step is marked in the preview exactly where the mix makes it a constant', () => {
  const sound = { src: 'a.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1 };
  const curve = [
    { at: 0, gainDb: 0, interp: 'hold' as const },
    { at: 4, gainDb: -12, interp: 'hold' as const },
    { at: 8, gainDb: 3 },
  ];
  const steps = volumeSteps({ ...sound, volumeCurve: curve }, 0);
  assert.deepEqual(steps.map(([at, , interp]) => [at, interp ?? 'linear']), [[0, 'linear'], [4, 'hold'], [8, 'hold']],
    'the marker is read from the segment LEAVING the previous point');
  /* same on the mix side: the first two knots carry hold, the last segment is a linear slide */
  const mix = volumeKnotsOf({ ...sound, volumeCurve: curve });
  assert.deepEqual(mix.map((k) => [k.at, k.interp === 'hold']), [[0, true], [4, true], [8, false]]);
  /* played from inside a hold: the first reading is the held gain, and the next point still jumps */
  const inside = volumeSteps({ ...sound, volumeCurve: curve }, 2);
  assert.deepEqual(inside.map(([at, , interp]) => [at, interp ?? 'linear']), [[2, 'linear'], [4, 'hold'], [8, 'hold']]);
  assert.ok(Math.abs(inside[0][1] - 1) < 1e-9, 'inside the first hold the gain is still 0 dB');
  /* without any hold marker, nothing is marked: the old path is untouched */
  const linear = volumeSteps({ ...sound, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -12 }] }, 0);
  assert.deepEqual(linear.map(([, , interp]) => interp ?? 'linear'), ['linear', 'linear']);
});

test('a sound with no volumeCurve takes the old path: no curve ramps, the constant volume on the fade node', () => {
  const s = { src: 'a.wav', at: 0, from: 0, to: 4, volume: 0.8, speed: 1, fade: [1, 2] as [number, number] };
  /* no curve: volumeSteps says nothing, so fades() keeps `s.volume * fadeSteps()` exactly as before */
  assert.deepEqual(volumeSteps(s, 0), []);
  assert.deepEqual(fadeSteps(0, 4, s.fade), [[0, 0], [1, 1], [2, 1], [4, 0]]);
});

test('a timeRemap sound: the curve lands on the same moment and gain in the preview and in the mix', () => {
  /* two linear keys, output 0..4 s ↔ source 0..8 s: the clip plays at half speed, so a curve point at a source
     second is at half that on the film (source seconds are not output seconds — source 8 s is output 4 s) */
  const key = (id: string, outTime: number, srcTime: number) => ({
    id, outTime, srcTime, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear',
  });
  const timeRemap = {
    clipId: 's', enable: true, interpMode: 'nearest', reverse: false, audioFollow: true,
    keyframes: [key('a', 0, 0), key('b', 4, 8)],
  };
  const curve = [{ at: 0, gainDb: 0 }, { at: 8, gainDb: -12 }];
  const s = { src: 'a.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1, timeRemap, volumeCurve: curve };

  const preview = volumeSteps(s, 0);
  const mix = volumeKnotsOf(s);
  /* the same moments: source 0 s → output 0 s, source 8 s → output 4 s (the remap's own arithmetic is to the
     microsecond, so the second knot lands a hair under 4) */
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  assert.equal(preview.length, 2);
  assert.equal(mix.length, 2);
  assert.ok(near(preview[0][0], 0) && near(mix[0].at, 0));
  assert.ok(preview[1][0] < 4 && near(preview[1][0], 4), `the preview's second knot at ${preview[1][0]} s`);
  assert.ok(mix[1].at < 4 && near(mix[1].at, 4), `the mix's second knot at ${mix[1].at} s`);
  /* and the same gains, which is `volumeAt` at the source second both sides name */
  for (const [i, [, gain]] of preview.entries()) {
    assert.ok(Math.abs(gain - 10 ** (mix[i].gainDb / 20)) < 1e-9, `knot ${i}: same gain in both`);
  }
  /* the exported expression is on that same output clock: the second point at 4 s, not 8 */
  const filter = volumeStageOf({ ...s, file: 'a.wav', channels: 2, volume: 1 });
  assert.match(filter, /lt\(t,4\)/);
});

test('a nested film\'s part of a timeRemap (timeRemapOffset > 0): both sides crop by the same seconds', () => {
  /* the same fixture as above, but the sound keeps only the part of the remap from output 1 s on — what a nested film
     does (it takes a section of its own film's mapping). The cropping amount must be the same sign and the same
     seconds on both sides: the preview takes `remapOffset(s)` = max(0, timeRemapOffset), the mix takes
     `timeRemapOffset ?? 0`. A knot of the curve at source 8 s is output 4 s in the remap, and 3 s once the first
     second is cropped; a side that forgot to crop would put it at 4 s and the two would disagree by 1 s. */
  const key = (id: string, outTime: number, srcTime: number) => ({
    id, outTime, srcTime, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear',
  });
  const timeRemap = {
    clipId: 's', enable: true, interpMode: 'nearest', reverse: false, audioFollow: true,
    keyframes: [key('a', 0, 0), key('b', 4, 8)],
  };
  const curve = [{ at: 0, gainDb: 0 }, { at: 8, gainDb: -12 }];
  const s = {
    src: 'a.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1, timeRemap, timeRemapOffset: 1, timeRemapLength: 3,
    volumeCurve: curve,
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const preview = volumeSteps(s, 0);
  const mix = volumeKnotsOf(s);
  /* the crop is applied by both: the curve's second point is at output 3 s, not 4 */
  assert.ok(near(preview[1][0], 3), `the preview's second knot at ${preview[1][0]} s`);
  assert.ok(near(mix[1].at, 3), `the mix's second knot at ${mix[1].at} s`);
  /* the first kept knot sits 1 s before the stream starts (held there, the curve's first gain): the mix names it,
     the preview starts at 0 and reads the curve there instead — both say the same gain at the same moment */
  assert.ok(mix[0].at < 0 && near(mix[0].at, -1), `the mix holds a knot at ${mix[0].at} s`);
  assert.equal(preview[0][0], 0);
  assert.ok(Math.abs(preview[1][1] - 10 ** (mix[1].gainDb / 20)) < 1e-9, 'same gain at the cropped second');
  /* output 0 s is source 2 s in the remap (half speed), cropped at 1 s: 0 dB → −3 dB → the gain the preview starts at */
  assert.ok(Math.abs(preview[0][1] - 10 ** (-3 / 20)) < 1e-9, `the preview starts at ${preview[0][1]}`);
  assert.match(volumeStageOf({ ...s, file: 'a.wav', channels: 2, volume: 1 }), /lt\(t,3\)/);
});

test('a negative timeRemapOffset is clamped by both sides, not applied backwards', () => {
  /* no producer in the tree makes one (timeline writes 0, audioClips a skip ≥ 0, render-ranges a Math.max, audio-mix
     refuses negatives); a sounds list written by hand could. The preview clamps (remapOffset = max(0, …)), so the mix
     must clamp too — else the curve shifts by the negative second and preview and export disagree. */
  const key = (id: string, outTime: number, srcTime: number) => ({
    id, outTime, srcTime, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear',
  });
  const timeRemap = {
    clipId: 's', enable: true, interpMode: 'nearest', reverse: false, audioFollow: true,
    keyframes: [key('a', 0, 0), key('b', 4, 8)],
  };
  const s = {
    src: 'a.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1, timeRemap, timeRemapOffset: -1, timeRemapLength: 4,
    volumeCurve: [{ at: 0, gainDb: 0 }, { at: 8, gainDb: -12 }],
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const preview = volumeSteps(s, 0);
  const mix = volumeKnotsOf(s);
  /* clamped: 0, not −1 and not +1 — the same two moments the 0 offset gives, on both sides */
  assert.ok(near(mix[0].at, 0), `the mix's first knot at ${mix[0].at} s`);
  assert.ok(near(mix[1].at, 4), `the mix's second knot at ${mix[1].at} s`);
  assert.ok(near(preview[0][0], 0) && near(preview[1][0], 4), 'the preview at the same two moments');
  assert.ok(Math.abs(preview[1][1] - 10 ** (mix[1].gainDb / 20)) < 1e-9, 'and the same gain');
});

test('an eased segment is sampled into chords that follow the same curve as the mix', () => {
  const sound = { src: 'a.wav', at: 0, from: 0, to: 10, volume: 1, speed: 1 };
  const curve = [
    { at: 0, gainDb: 0, interp: 'easeIn' as const },
    { at: 4, gainDb: -18, interp: 'easeOut' as const },
    { at: 8, gainDb: 6, interp: 'easeInOut' as const },
    { at: 10, gainDb: -6 },
  ];
  const steps = volumeSteps({ ...sound, volumeCurve: curve }, 0);
  assert.deepEqual(steps.map(([, , interp]) => interp ?? 'linear'), ['linear', 'easeIn', 'easeOut', 'easeInOut'],
    'each step carries the rule of the segment that arrives there; the last point has no segment to rule');
  /* Web Audio draws straight dB lines between the 24 sample points: check the biggest gap, at each chord's midpoint */
  const db0 = 0, db1 = -18;
  let worst = 0;
  for (let k = 0; k < 24; k += 1) {
    const mid = (k + 0.5) / 24;
    const exact = easeFraction('easeIn', mid);
    const chord = (easeFraction('easeIn', k / 24) + easeFraction('easeIn', (k + 1) / 24)) / 2;
    worst = Math.max(worst, Math.abs((db0 + (db1 - db0) * exact) - (db0 + (db1 - db0) * chord)));
  }
  assert.ok(worst < 0.01, `the biggest dB gap is ${worst.toFixed(5)} dB, under a hundredth`);
  /* the endpoints are exact: the first sample is the starting gain, the last the point's own gain */
  assert.ok(Math.abs(steps[0][1] - 1) < 1e-9);
  assert.ok(Math.abs(steps[1][1] - 10 ** (-18 / 20)) < 1e-9);
  assert.ok(Math.abs(steps[2][1] - 10 ** (6 / 20)) < 1e-9);
});

test('PCM admission scales with available device memory and caps the estimate', () => {
  assert.equal(player.decodeBudget(1),256*1024**2);
  assert.equal(player.decodeBudget(),512*1024**2);
  assert.equal(player.decodeBudget(64),1024**3);
});


test('picture line is not re-broadcast for sub-4ms audio timestamp jitter', () => {
  assert.equal(shouldSyncLead(null, 0.03), false);
  assert.equal(shouldSyncLead(3.25, 3.25 + EASE_STEP), false);
  assert.equal(shouldSyncLead(3.25, 3.2539), false);
  assert.equal(shouldSyncLead(3.25, 3.254), true);
  assert.equal(shouldSyncLead(3.25, null), false);
});
