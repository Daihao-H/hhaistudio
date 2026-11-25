import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marksOf, NO_MARKS, rangeOfMarks, setMarksOf } from './source-marks.ts';

test('一条没标记过的素材是空的', () => {
  assert.deepEqual(marksOf('assets/none.mp4'), NO_MARKS);
});

test('标记按路径各记各的', () => {
  setMarksOf('assets/a.mp4', { inMs: 1000, outMs: 4000 });
  setMarksOf('assets/b.mp4', { inMs: null, outMs: 2500 });
  assert.deepEqual(marksOf('assets/a.mp4'), { inMs: 1000, outMs: 4000 });
  assert.deepEqual(marksOf('assets/b.mp4'), { inMs: null, outMs: 2500 });
});

test('两端都空：整条，没有区间', () => {
  assert.equal(rangeOfMarks(NO_MARKS, 9000), null);
});

test('只标了入点 / 只标了出点：另一端取 0 / 长度', () => {
  assert.deepEqual(rangeOfMarks({ inMs: 2000, outMs: null }, 9000), { inMs: 2000, outMs: 9000 });
  assert.deepEqual(rangeOfMarks({ inMs: null, outMs: 5000 }, 9000), { inMs: 0, outMs: 5000 });
});

test('区间不成立（out <= in）时为 null', () => {
  assert.equal(rangeOfMarks({ inMs: 5000, outMs: 5000 }, 9000), null);
  assert.equal(rangeOfMarks({ inMs: 6000, outMs: 5000 }, 9000), null);
});

test('记下的是副本，外面改了不影响已存的', () => {
  const marks = { inMs: 1000, outMs: 3000 };
  setMarksOf('assets/c.mp4', marks);
  marks.outMs = 8000;
  assert.deepEqual(marksOf('assets/c.mp4'), { inMs: 1000, outMs: 3000 });
});
