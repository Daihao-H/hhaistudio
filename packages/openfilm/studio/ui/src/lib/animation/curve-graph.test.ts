/** The value/rate graph's arithmetic: the same points, read as a curve and written back from a drag. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dragGraphPoint, graphPath, graphPoints, graphRangeOf, graphSamples, graphX, graphY, rateAt,
} from './curve-graph.ts';
import type { KeyframeChannel } from '../keyframe-model.ts';

const channel = (points: KeyframeChannel['points'], extra: Partial<KeyframeChannel> = {}): KeyframeChannel => ({
  clipId: 'open', kind: 'transform', key: 'scale', label: 'scale', min: 0, max: 10, unit: '', clock: 'clip', points, ...extra,
});

const near = (actual: number, expected: number, message?: string): void =>
  assert.ok(Math.abs(actual - expected) < 1e-3, message ?? `${actual} is not ${expected}`);

test('a value graph draws the curve the channel evaluates, at the graph’s own pixels', () => {
  const scale = channel([{ at: 0, value: 1 }, { at: 2, value: 3 }]);
  const range = graphRangeOf(scale, 'value');
  assert.equal(range.from, 0);
  assert.ok(range.to >= 2);
  assert.ok(range.min < 1 && range.max > 3, 'the window holds the values with room around them');
  const samples = graphSamples(scale, 'value', range, 200, 100, 20);
  assert.equal(samples.length, 21);
  assert.equal(samples[0]!.x, 0);
  assert.equal(samples.at(-1)!.x, 200);
  for (const sample of samples) {
    near(sample.value, scale.points[0]!.value + (sample.at / 2) * 2, 'the sample is the channel value at its second');
    assert.ok(sample.y >= 0 && sample.y <= 100);
  }
  /* the second frame sits at the right edge, its value above the first's */
  const points = graphPoints(scale, 'value', range, 200, 100);
  assert.equal(points[0]!.x, 0);
  near(points[1]!.x, 200);
  assert.ok(points[1]!.y < points[0]!.y, 'a larger value is higher on the graph');
  assert.match(graphPath(samples), /^M0\.00,\d+\.\d{2}( L\d+\.\d{2},\d+\.\d{2})+$/);
});

test('a rate graph reads the slope of the segment, and reads zero across a hold', () => {
  const rising = channel([{ at: 0, value: 0 }, { at: 2, value: 4 }]);
  near(rateAt(rising, 1), 2, 'four units over two seconds');
  near(rateAt(rising, 0), 2, 'the first second reads the side it has');
  const flat = channel([{ at: 0, value: 5 }, { at: 2, value: 5 }]);
  near(rateAt(flat, 1), 0);
  const held = channel([{ at: 0, value: 1, ease: 'hold' }, { at: 2, value: 3 }]);
  near(rateAt(held, 1), 0, 'a hold does not move between its frames');
  assert.equal(rateAt(channel([]), 1), 0, 'a channel with no span has no rate');
});

test('a graph window of one value still has height, so a flat curve draws on a line', () => {
  const flat = channel([{ at: 0, value: 2 }, { at: 1, value: 2 }]);
  const range = graphRangeOf(flat, 'value');
  assert.ok(range.max > range.min);
  near(graphY(range, 2, 100), 50, 'a value at the middle of the window draws at the middle');
  const rate = graphRangeOf(flat, 'rate');
  assert.ok(rate.max > rate.min);
  /* a span far smaller than the numbers it sits between is noise: read against them, not against an absolute epsilon */
  const noisy = channel([{ at: 0, value: 0.4999878 }, { at: 2, value: 0.5000158 }]);
  const window = graphRangeOf(noisy, 'value');
  assert.ok(window.max - window.min > 0.5, 'a noisy flat curve still opens a window to draw in');
});

test('a rate graph draws each frame at its slope, inside the canvas', () => {
  const rising = channel([{ at: 0, value: 0 }, { at: 1, value: 2 }, { at: 2, value: 4 }]);
  const range = graphRangeOf(rising, 'rate');
  for (const point of graphPoints(rising, 'rate', range, 200, 100)) {
    assert.ok(point.y >= 0 && point.y <= 100, `a rate point stays on the canvas: ${point.y}`);
  }
  /* a rate graph's vertical axis is a derivative: a vertical drag writes no value, a sideways drag moves the frame */
  const still = dragGraphPoint(rising, 1, 0, -40, range, 200, 100, { mode: 'rate' });
  assert.equal(still, rising);
  const sideways = dragGraphPoint(rising, 1, 25, 0, range, 200, 100, { mode: 'rate' });
  near(sideways.points[1]!.at, 1.25);
  assert.equal(sideways.points[1]!.value, 2);
  assert.equal(dragGraphPoint(rising, 1, 0, 0, range, 200, 100), rising, 'a press without a move is not an edit');
});

test('a drag moves one frame in time and value, keeping it between its neighbours and inside the channel', () => {
  const scale = channel([{ at: 0, value: 1 }, { at: 1, value: 2 }, { at: 2, value: 3 }]);
  const range = { from: 0, to: 2, min: 0, max: 4 };
  /* half the width is one second, a quarter of the height is one unit */
  const moved = dragGraphPoint(scale, 1, 50, -25, range, 200, 100);
  near(moved.points[1]!.at, 1.5);
  near(moved.points[1]!.value, 3);
  assert.deepEqual(moved.points[0], scale.points[0], 'the other frames are untouched');
  /* a frame cannot pass its neighbours */
  const squashed = dragGraphPoint(scale, 1, 400, 0, range, 200, 100);
  assert.ok(squashed.points[1]!.at <= 2 - 0.001);
  const back = dragGraphPoint(scale, 1, -400, 0, range, 200, 100);
  assert.ok(back.points[1]!.at >= 0.001);
  /* the value stays inside the channel's own range */
  const low = dragGraphPoint(scale, 1, 0, 1000, range, 200, 100);
  assert.equal(low.points[1]!.value, 0);
  /* a caller's bounds are respected: the first frame cannot go before the clip */
  const bounded = dragGraphPoint(scale, 0, -200, 0, range, 200, 100, { minAt: 0.5, maxAt: 2 });
  near(bounded.points[0]!.at, 0.5);
  /* an index that is not there is the channel it was */
  assert.equal(dragGraphPoint(scale, 9, 10, 10, range, 200, 100), scale);
});

test('graph coordinates are the inverse of each other', () => {
  const range = { from: 1, to: 5, min: -2, max: 6 };
  near(graphX(range, 3, 400), 200);
  near(graphY(range, 2, 100), 50);
  assert.equal(graphX(range, range.from, 400), 0);
  assert.equal(graphX(range, range.to, 400), 400);
  assert.equal(graphY(range, range.max, 100), 0);
  assert.equal(graphY(range, range.min, 100), 100);
});
