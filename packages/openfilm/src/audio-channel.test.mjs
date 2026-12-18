import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { channelGainsOf, channelStagesOf, panPositionOf } from './audio-channel.mjs';
import { audioClips, mixGraph } from './shared.mjs';
import { buildMixGraph, createMixChain } from './audio-mix.mjs';

const here = dirname(fileURLToPath(import.meta.url));

test('channelGainsOf: the player\'s sides, each channel 1 by default, 5× at most, with the balance on the far side', () => {
  assert.deepEqual(channelGainsOf(undefined), [1, 1]);
  assert.deepEqual(channelGainsOf({}), [1, 1]);
  assert.deepEqual(channelGainsOf({ channelVolume: { left: 0, right: 1 } }), [0, 1]);
  assert.deepEqual(channelGainsOf({ channelVolume: { left: 2.5, right: 0.25 } }), [2.5, 0.25]);
  /* as the player clamps them: negative and non-numbers are untouched, past 5× is 5× */
  assert.deepEqual(channelGainsOf({ channelVolume: { left: -1, right: 9 } }), [1, 5]);
  assert.deepEqual(channelGainsOf({ channelVolume: { left: Number.NaN, right: Number.POSITIVE_INFINITY } }), [1, 1]);
  /* a balance fades one side only (a positive one the left, as player.ts has it); the other keeps its level */
  assert.deepEqual(channelGainsOf({ panner: { mode: 'balance', balance: 0.4 } }), [0.6, 1]);
  assert.deepEqual(channelGainsOf({ panner: { balance: -0.25 } }), [1, 0.75]);
  assert.deepEqual(channelGainsOf({ panner: { balance: 2 } }), [0, 1]);
  assert.deepEqual(channelGainsOf({ panner: { balance: -5 } }), [1, 0]);
  /* a pan is applied apart: the sides themselves are only the channel gains */
  assert.deepEqual(channelGainsOf({ channelVolume: { left: 2, right: 0.5 }, panner: { mode: 'pan', balance: 0.5 } }), [2, 0.5]);
});

test('panPositionOf: only a `pan` panner has a position; a balance is not a pan', () => {
  assert.equal(panPositionOf(undefined), 0);
  assert.equal(panPositionOf({ panner: { mode: 'balance', balance: 0.5 } }), 0);
  assert.equal(panPositionOf({ panner: { balance: 0.5 } }), 0);
  assert.equal(panPositionOf({ panner: { mode: 'pan', balance: -0.75 } }), -0.75);
  assert.equal(panPositionOf({ panner: { mode: 'pan', balance: 7 } }), 1);
  assert.equal(panPositionOf({ panner: { mode: 'pan' } }), 0);
});

test('channelStagesOf: neutral adds nothing; a balance fades the far side; a pan is equal power', () => {
  assert.deepEqual(channelStagesOf(undefined), []);
  assert.deepEqual(channelStagesOf({}), []);
  assert.deepEqual(channelStagesOf({ channelVolume: { left: 1, right: 1 }, panner: { balance: 0 } }), []);
  assert.deepEqual(channelStagesOf({ channelVolume: { left: 0, right: 1 } }), ['pan=stereo|c0=0*c0|c1=1*c1']);
  assert.deepEqual(channelStagesOf({ channelVolume: { left: 2, right: 2 } }), ['pan=stereo|c0=2*c0|c1=2*c1']);
  assert.deepEqual(channelStagesOf({ panner: { mode: 'balance', balance: 0.5 } }), ['pan=stereo|c0=0.5*c0|c1=1*c1']);
  /* equal power: −1 is all left, +1 all right, and the sides' squares sum to 1 on the way */
  assert.deepEqual(channelStagesOf({ panner: { mode: 'pan', balance: -1 } }), ['pan=stereo|c0=1*c0|c1=0*c1']);
  assert.deepEqual(channelStagesOf({ panner: { mode: 'pan', balance: 1 } }), ['pan=stereo|c0=0*c0|c1=1*c1']);
  assert.deepEqual(channelStagesOf({ panner: { mode: 'pan', balance: 0.5 } }), ['pan=stereo|c0=0.382683*c0|c1=0.92388*c1']);
  /* at the centre the player inserts no panner, so neither does the mix */
  assert.deepEqual(channelStagesOf({ panner: { mode: 'pan', balance: 0 } }), []);
});

test('audioClips: a sound keeps its channel treatment for the mix, and one without it carries neither field', { timeout: 30_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-channel-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5:sample_rate=48000', tone]);
    const sound = { clip: 'bed', src: 'tone.wav', at: 1, from: 0, to: 0.5, volume: 0.8, speed: 1, channelVolume: { left: 0.5, right: 2 }, panner: { mode: 'balance', balance: -0.25 } };
    const [clip] = audioClips(dir, 'film.html', [sound]);
    assert.deepEqual(clip.channelVolume, { left: 0.5, right: 2 });
    assert.deepEqual(clip.panner, { mode: 'balance', balance: -0.25 });
    const [plain] = audioClips(dir, 'film.html', [{ ...sound, channelVolume: undefined, panner: undefined }]);
    assert.deepEqual(Object.keys(plain).sort(), ['at', 'file', 'from', 'speed', 'to', 'volume']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mixGraph: a treatment is a stage of its own after the stereo layout; a neutral one leaves the graph as it was', () => {
  const base = { file: '/nowhere/a.wav', at: 0, from: 0, volume: 1, speed: 1, channels: 2 };
  const plain = mixGraph([base], 1).filter;
  assert.ok(!plain.includes('pan=stereo|c0='), plain);
  assert.equal(mixGraph([{ ...base, channelVolume: { left: 1, right: 1 }, panner: { balance: 0 } }], 1).filter, plain);
  assert.match(mixGraph([{ ...base, channelVolume: { left: 0.25, right: 0.75 }, panner: { balance: 0.5 } }], 1).filter,
    /aformat=channel_layouts=stereo,pan=stereo\|c0=0\.125\*c0\|c1=0\.75\*c1\[a0\]/);
  assert.match(mixGraph([{ ...base, panner: { mode: 'pan', balance: -1 } }], 1).filter,
    /pan=stereo\|c0=1\*c0\|c1=0\*c1\[a0\]/);
  /* a mono file is on both sides first, then treated */
  assert.match(mixGraph([{ ...base, channels: 1, channelVolume: { left: 0.5 } }], 1).filter,
    /pan=stereo\|c0=c0\|c1=c0,aresample=48000,aformat=channel_layouts=stereo,pan=stereo\|c0=0\.5\*c0\|c1=1\*c1\[a0\]/);
});

test('buildMixGraph: the chain path hears the same treatment as the plain mix', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const input = { trackId: 'a', file: 'a.wav' };
  assert.ok(!buildMixGraph(chain, [input]).filter.includes('pan=stereo|c0='), 'a neutral input adds no stage');
  const graph = buildMixGraph(chain, [{ ...input, channelVolume: { left: 0.25 }, panner: { mode: 'balance', balance: 0.5 } }]).filter;
  assert.match(graph, /aformat=sample_fmts=fltp:channel_layouts=stereo,pan=stereo\|c0=0\.125\*c0\|c1=1\*c1/);
  const panned = buildMixGraph(chain, [{ ...input, panner: { mode: 'pan', balance: 1 } }]).filter;
  assert.match(panned, /pan=stereo\|c0=0\*c0\|c1=1\*c1/);
});

test('a real mix: a side at 0 goes silent, the other keeps its level; a balance or pan moves the weight', { timeout: 60_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-channel-mix-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5:sample_rate=48000', '-ac', '2', tone]);
    const base = { file: tone, at: 0, from: 0, volume: 1, speed: 1, channels: 2 };
    /** The mixed side levels, as RMS, straight from ffmpeg. */
    const levels = (clips) => {
      const graph = mixGraph(clips, 0.3);
      const out = spawnSync('ffmpeg', ['-v', 'error', ...graph.inputs, '-filter_complex', graph.filter, '-map', '[out]', '-f', 'f32le', '-acodec', 'pcm_f32le', '-'], { maxBuffer: 1 << 26 });
      assert.equal(out.status, 0, String(out.stderr));
      let left = 0, right = 0, n = 0;
      for (let i = 0; i + 4 <= out.stdout.length; i += 8) {
        left += out.stdout.readFloatLE(i) ** 2; right += out.stdout.readFloatLE(i + 4) ** 2; n++;
      }
      return [Math.sqrt(left / n), Math.sqrt(right / n)];
    };
    const [plainLeft, plainRight] = levels([base]);
    assert.ok(plainLeft > 0.01 && Math.abs(plainLeft - plainRight) < 0.01, `the tone is on both sides: ${plainLeft}, ${plainRight}`);
    const [left0, right0] = levels([{ ...base, channelVolume: { left: 0 } }]);
    assert.ok(left0 < 1e-6, `left silent, got ${left0}`);
    assert.ok(Math.abs(right0 - plainRight) < plainRight * 0.01, `right unchanged: ${right0} vs ${plainRight}`);
    const [balanceLeft, balanceRight] = levels([{ ...base, panner: { mode: 'balance', balance: 0.5 } }]);
    assert.ok(Math.abs(balanceLeft - plainLeft * 0.5) < plainLeft * 0.01, `balance halves the left: ${balanceLeft}`);
    assert.ok(Math.abs(balanceRight - plainRight) < plainRight * 0.01, `balance leaves the right: ${balanceRight}`);
    const [panLeft, panRight] = levels([{ ...base, panner: { mode: 'pan', balance: 1 } }]);
    assert.ok(panLeft < 1e-6 && Math.abs(panRight - plainRight) < plainRight * 0.01, `pan 1 is all right: ${panLeft}, ${panRight}`);
    /* a neutral treatment is not a stage: the same output as before it existed */
    assert.deepEqual(levels([{ ...base, channelVolume: { left: 1, right: 1 }, panner: { balance: 0 } }]), levels([base]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('wiring: channelOf reaches both mix paths, and the export passes it into the chain', () => {
  /* comments go first, so a commented-out pass-through cannot count as one */
  const read = (name) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.match(read('timeline.mjs'), /\.\.\.channelOf\(c\.row\)/, 'the timeline puts the treatment on the sound');
  const shared = read('shared.mjs');
  assert.match(shared, /\.\.\.\(c\.channelVolume \? \{ channelVolume: c\.channelVolume \}/, 'audioClips passes the sides on');
  assert.match(shared, /\.\.\.\(c\.panner \? \{ panner: c\.panner \}/, 'audioClips passes the panner on');
  assert.match(shared, /const channel = channelStagesOf\(pan \? \{ channelVolume: c\.channelVolume \} : c\)/, 'the plain mix turns it into stages: both fields, or the sides alone when a pan curve takes the panner place');
  assert.match(read('audio-mix.mjs'), /steps\.push\(\.\.\.channelStagesOf\(pan \? \{ channelVolume: item\.channelVolume \} : item\)\)/, 'the chain path turns it into stages, the sides alone when a pan curve is there');
  const exportsSource = readFileSync(join(here, '..', 'studio', 'server', 'exports.mjs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.match(exportsSource, /channelVolume: c\.channelVolume/, 'the export passes the sides into the chain inputs');
  assert.match(exportsSource, /panner: c\.panner/, 'the export passes the panner into the chain inputs');
});
