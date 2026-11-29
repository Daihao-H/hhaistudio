import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectShots, frameSignature, signatureDistance } from './shot-detect.mjs';

/** A frame of one grey level. */
const solid = (value, width = 8, height = 8) => ({ width, height, data: new Uint8Array(width * height).fill(value) });
const signature = (value) => frameSignature(solid(value));
/** A signature partway from black to white: `alpha` of the picture in the white bin. */
const blend = (alpha) => {
  const bins = new Float64Array(16);
  bins[0] = 1 - alpha;
  bins[15] = alpha;
  return { bins, mean: alpha * 255 };
};

test('a signature is the frame grey-level histogram, normalized', () => {
  assert.equal(frameSignature(solid(0)).bins[0], 1);
  assert.equal(frameSignature(solid(0)).mean, 0);
  assert.equal(frameSignature(solid(255)).bins[15], 1);
  assert.equal(frameSignature(solid(255)).mean, 255);

  const half = { width: 4, height: 2, data: new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255]) };
  const mixed = frameSignature(half);
  assert.equal(mixed.bins[0], 0.5);
  assert.equal(mixed.bins[15], 0.5);
  assert.equal(mixed.mean, 127.5);

  assert.throws(() => frameSignature({ width: 2, height: 2, data: new Uint8Array(3) }), /width × height/);
});

test('the distance of two signatures is their total variation, 0 to 1', () => {
  assert.equal(signatureDistance(signature(0), signature(0)), 0);
  assert.equal(signatureDistance(signature(0), signature(255)), 1);
  assert.equal(signatureDistance(blend(0.5), blend(0.5)), 0);
  assert.equal(signatureDistance(blend(0), blend(0.25)), 0.25);
});

test('a hard cut between two pictures is found once, at the new shot’s first frame', () => {
  const black = signature(0);
  const white = signature(255);
  const result = detectShots([...Array(12).fill(black), ...Array(12).fill(white)], { fps: 12 });
  assert.equal(result.frames, 24);
  assert.equal(result.fps, 12);
  assert.deepEqual(result.cuts, [{ frame: 12, at: 1, score: 1, kind: 'cut' }]);
  assert.deepEqual(result.shots.map((shot) => [shot.from, shot.to]), [[0, 12], [12, 24]]);
  assert.deepEqual(result.shots.map((shot) => [shot.start, shot.end]), [[0, 1], [1, 2]]);
});

test('a flash — one frame the picture comes back from — is not a cut', () => {
  const black = signature(0);
  const white = signature(255);
  const result = detectShots([...Array(10).fill(black), white, ...Array(10).fill(black)], { fps: 12 });
  assert.equal(result.cuts.length, 0);
  assert.equal(result.shots.length, 1);
});

test('a dissolve over several frames is one gradual change, not a cut', () => {
  const black = signature(0);
  const white = signature(255);
  const frames = [...Array(10).fill(black), ...Array.from({ length: 8 }, (_, index) => blend((index + 1) / 8)), ...Array(10).fill(white)];
  const result = detectShots(frames, { fps: 12 });
  assert.equal(result.cuts.length, 1);
  assert.equal(result.cuts[0].kind, 'dissolve');
  assert.ok(result.cuts[0].frame >= 10 && result.cuts[0].frame <= 18, String(result.cuts[0].frame));
  assert.deepEqual(result.shots.map((shot) => [shot.from, shot.to]), [[0, result.cuts[0].frame], [result.cuts[0].frame, 28]]);
});

test('a camera move that doubles back is not a dissolve', () => {
  const low = blend(0.2);
  const high = blend(0.8);
  const result = detectShots(Array.from({ length: 20 }, (_, index) => (index % 2 ? high : low)), { fps: 12 });
  assert.equal(result.cuts.length, 0);
});

test('two changes nearer than the shortest shot are one, the stronger', () => {
  const black = signature(0);
  const white = signature(255);
  const mid = signature(128);
  /* cuts at frame 12 and 18: six frames apart, under 0.6 s at 12 fps */
  const result = detectShots([...Array(12).fill(black), ...Array(6).fill(white), ...Array(6).fill(mid)], { fps: 12 });
  assert.deepEqual(result.cuts.map((cut) => cut.frame), [12]);
  assert.deepEqual(result.shots.map((shot) => [shot.from, shot.to]), [[0, 12], [12, 24]]);
});

test('nothing to look through answers with no shots', () => {
  assert.deepEqual(detectShots([]), { frames: 0, fps: 12, cuts: [], shots: [] });
  const one = detectShots([signature(0)]);
  assert.equal(one.frames, 1);
  assert.equal(one.cuts.length, 0);
  assert.deepEqual(one.shots.map((shot) => [shot.from, shot.to]), [[0, 1]]);
});

test('the histogram can be coarser, and 255 stays in the last bin', () => {
  const frame = { width: 5, height: 1, data: new Uint8Array([0, 64, 128, 192, 255]) };
  const four = frameSignature(frame, 4);
  assert.deepEqual([...four.bins], [0.2, 0.2, 0.2, 0.4]);
  assert.equal(four.mean, 127.8);
});

test('a distance between signatures of different lengths reads the common bins', () => {
  assert.equal(signatureDistance({ bins: Float64Array.from([1]) }, { bins: Float64Array.from([0, 1]) }), 0.5);
  assert.equal(signatureDistance({ bins: new Float64Array(0) }, { bins: Float64Array.from([1]) }), 0);
});

test('three shots are two cuts, each at the new shot’s first frame', () => {
  const black = signature(0);
  const white = signature(255);
  const mid = signature(128);
  const result = detectShots([...Array(10).fill(black), ...Array(10).fill(white), ...Array(10).fill(mid)], { fps: 10 });
  assert.deepEqual(result.cuts.map((cut) => [cut.frame, cut.at]), [[10, 1], [20, 2]]);
  assert.deepEqual(result.shots.map((shot) => [shot.from, shot.to]), [[0, 10], [10, 20], [20, 30]]);
});

test('a change on the very last frame is the clip’s edge, not a shot', () => {
  const black = signature(0);
  const result = detectShots([...Array(10).fill(black), signature(255)], { fps: 12 });
  assert.equal(result.cuts.length, 0);
  assert.equal(result.shots.length, 1);
});

test('the cut threshold is the caller’s to set', () => {
  const frames = [...Array(8).fill(blend(0.3)), ...Array(8).fill(blend(0.4))];
  assert.equal(detectShots(frames, { fps: 12 }).cuts.length, 0, 'a tenth of the picture is not a cut by default');
  const sensitive = detectShots(frames, { fps: 12, hardCut: 0.05 });
  assert.deepEqual(sensitive.cuts.map((cut) => [cut.frame, cut.kind]), [[8, 'cut']]);
});

test('a shorter shortest-shot keeps changes nearer together', () => {
  const black = signature(0);
  const white = signature(255);
  const mid = signature(128);
  const frames = [...Array(12).fill(black), ...Array(6).fill(white), ...Array(6).fill(mid)];
  assert.deepEqual(detectShots(frames, { fps: 12 }).cuts.map((cut) => cut.frame), [12]);
  assert.deepEqual(detectShots(frames, { fps: 12, minShot: 0.1 }).cuts.map((cut) => cut.frame), [12, 18]);
});

test('a dissolve needs a window of picture before it, so one at the clip’s start is not read', () => {
  const frames = [
    ...Array.from({ length: 8 }, (_, index) => blend((index + 1) / 8)),
    ...Array(8).fill(blend(1)),
  ];
  const result = detectShots(frames, { fps: 12 });
  assert.equal(result.cuts.length, 0);
  assert.equal(result.shots.length, 1);
});

test('a dissolve found once does not repeat through its own windows', () => {
  const black = signature(0);
  const white = signature(255);
  /* a long, slow crossfade: sixteen frames, one change */
  const frames = [
    ...Array(10).fill(black),
    ...Array.from({ length: 16 }, (_, index) => blend((index + 1) / 16)),
    ...Array(10).fill(white),
  ];
  const result = detectShots(frames, { fps: 12 });
  assert.equal(result.cuts.length, 1, JSON.stringify(result.cuts));
  assert.equal(result.shots.length, 2);
});
