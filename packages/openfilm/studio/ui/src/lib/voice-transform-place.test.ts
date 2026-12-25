import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newTrackInserts, replaceEdits, type VoicePlacePair } from './voice-transform-place.ts';

/** 一条目标：时间轴上第 2 轨、从 1 秒起、3 秒长，源文件里从 2 秒开始。 */
const target = (over: Partial<VoicePlacePair['target']> = {}): VoicePlacePair['target'] => ({
  clipId: 'c1', track: 1, startMs: 1000, endMs: 4000, inMs: 2000,
  segment: { in: 2, len: 3 },
  ...over,
});

const pair = (over: Partial<VoicePlacePair['target']> = {}, rel = 'assets/audio/a 2.wav', duration = 3): VoicePlacePair => ({
  target: target(over),
  file: { rel, duration },
});

test('原地替换：换掉源文件；换音色那一档连裁剪一起换（新文件正好是这一段）', () => {
  const edits = replaceEdits([pair()], 'voice');
  assert.deepEqual(edits, [
    { clip: 'c1', prop: 'src', value: 'assets/audio/a 2.wav' },
    { clip: 'c1', prop: 'start', value: 0 },
    { clip: 'c1', prop: 'end', value: 3 },
    /* 新声音已经按屏幕上的长度配好了：片段自己的变速要去掉（不然会再变速一次） */
    { clip: 'c1', prop: 'speed', value: 1 },
  ]);
});

test('原地替换：变声跟换音色一样，做的也是这一段', () => {
  const edits = replaceEdits([pair()], 'convert');
  assert.deepEqual(edits, [
    { clip: 'c1', prop: 'src', value: 'assets/audio/a 2.wav' },
    { clip: 'c1', prop: 'start', value: 0 },
    { clip: 'c1', prop: 'end', value: 3 },
    { clip: 'c1', prop: 'speed', value: 1 },
  ]);
});

test('原地替换：别的档做出来的是整段源文件，裁剪不动', () => {
  const edits = replaceEdits([pair()], 'pitch');
  assert.deepEqual(edits, [{ clip: 'c1', prop: 'src', value: 'assets/audio/a 2.wav' }]);
});

test('原地替换：好几条一起换，一个 clip 一组编辑', () => {
  const edits = replaceEdits([
    pair({ clipId: 'c1' }),
    pair({ clipId: 'c2' }, 'assets/audio/b.wav'),
  ], 'voice');
  assert.equal(edits.filter((one) => one.prop === 'src').length, 2);
  assert.deepEqual(edits.filter((one) => one.prop === 'src').map((one) => one.clip), ['c1', 'c2']);
});

test('新增一轨：换音色做出来的是这一段，整段放上去（不再按旧入点裁）', () => {
  const inserts = newTrackInserts([pair()], 'voice');
  assert.equal(inserts.length, 1);
  assert.deepEqual(inserts[0].clip, { src: 'assets/audio/a 2.wav', at: 1 });
  assert.equal(inserts[0].clip.time, undefined);
  assert.deepEqual(inserts[0].track, { insert: 2 });
});

test('新增一轨：别的档还是整段源文件，按它原来的入点与长度裁一段', () => {
  /* 这一档的结果是整段源文件（它比片段长） */
  const inserts = newTrackInserts([pair({}, 'assets/audio/a 2.wav', 10)], 'pitch');
  assert.deepEqual(inserts[0].clip.time, [2, 5]);
  /* 文件比那一段还短时，裁到文件末尾（不能裁到文件外面去） */
  const short = newTrackInserts([pair({}, 'assets/audio/a 2.wav', 3)], 'pitch');
  assert.deepEqual(short[0].clip.time, [2, 3]);
});

test('新增一轨：同一轨上的两条各得一条轨，第二条在第一条下面', () => {
  const inserts = newTrackInserts([
    pair({ clipId: 'c1' }),
    pair({ clipId: 'c2' }, 'assets/audio/b.wav'),
  ], 'voice');
  assert.equal(inserts.length, 2);
  assert.deepEqual(inserts.map((one) => one.track.insert), [2, 3]);
});