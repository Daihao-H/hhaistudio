import assert from 'node:assert/strict';
import test from 'node:test';
import { curveFilmMs, curveSourceEndMs, curveSourceMs, type CurveBlock } from './curve-timing.ts';

const timeRemap = {
  clipId: 'clip', enable: true, interpMode: 'blend' as const, reverse: false, audioFollow: false,
  keyframes: [
    { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
    { id: 'end', outTime: 2, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
  ],
};

test('UI timing follows the output-to-source time remap', () => {
  const block: CurveBlock = { startMs: 500, endMs: 2500, sourceDurMs: 4000, timeRemap };
  assert.equal(curveSourceMs(block, 500), 0);
  assert.ok(Math.abs(curveSourceMs(block, 1500)! - 2000) < 1e-4);
  assert.equal(curveSourceEndMs(block), 4000);
  assert.ok(Math.abs(curveFilmMs(block, 2000)! - 1500) < 1e-4);
});
