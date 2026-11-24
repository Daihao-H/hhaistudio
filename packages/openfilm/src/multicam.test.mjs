// @ts-check
/**
 * 多机位：三路素材的同步（时间码优先、没有时间码走波形）、切角得到的连续片段、切点移动后再切、
 * 序列化往返、坏数据拒绝，以及所有函数都不改入参。
 *
 * 波形不读外部文件：合成两三个不成谐波关系的正弦叠加，再按需要的延迟平移，互相关只有一个尖峰。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createGroup,
  cutAt,
  deserializeGroup,
  estimateWaveformLag,
  groupDurationMs,
  moveCut,
  removeCut,
  resampleWaveform,
  segmentsOf,
  segmentsToClips,
  serializeGroup,
  setManualOffset,
  splitAt,
  syncAngles,
  WAVEFORM_STEP_MS,
} from './multicam.mjs';

/** 合成信号：三个不成谐波关系的正弦，包络有起伏，延迟后互相关不会因为周期而认错。 */
function signalAt(ms) {
  const t = ms / 1000;
  return 0.62 * Math.sin(2 * Math.PI * 0.83 * t)
    + 0.31 * Math.sin(2 * Math.PI * 1.97 * t + 0.7)
    + 0.2 * Math.sin(2 * Math.PI * 0.29 * t + 2.1);
}

/**
 * 一段波形：从素材起点开始，每 WAVEFORM_STEP_MS 一个值。
 * `shiftMs` 是这段素材比参考晚开始的毫秒数（它的第 0 个采样对应参考的 shiftMs）。
 */
function waveOf({ seconds = 10, shiftMs = 0, gain = 1 } = {}) {
  const count = Math.round((seconds * 1000) / WAVEFORM_STEP_MS);
  const out = [];
  for (let i = 0; i < count; i++) out.push(gain * signalAt(i * WAVEFORM_STEP_MS + shiftMs));
  return out;
}

/** 三个 10 秒的机位，波形相对参考分别晚 0 / 300 / 740 毫秒。 */
function threeAngles({ timecodes = false } = {}) {
  return createGroup({
    id: 'scene-1',
    name: '两人对白',
    angles: [
      {
        id: 'a', name: 'A 机', src: 'a.mp4', durationMs: 10_000,
        ...(timecodes ? { timecodeMs: 3_600_000 } : {}),
        waveform: waveOf({ shiftMs: 0 }),
      },
      {
        id: 'b', name: 'B 机', src: 'b.mp4', durationMs: 10_000,
        ...(timecodes ? { timecodeMs: 3_600_250 } : {}),
        waveform: waveOf({ shiftMs: 300, gain: 0.7 }),
      },
      {
        /* 这一路没有时间码：同步只能靠波形 */
        id: 'c', name: 'C 机', src: 'c.mp4', durationMs: 10_000,
        waveform: waveOf({ shiftMs: 740, gain: 1.3 }),
      },
    ],
  });
}

/** 片段必须有序、无重叠、从 0 铺到组的末尾。 */
function assertCoverage(group, segments) {
  assert.ok(segments.length > 0, '至少有片段');
  assert.equal(segments[0].startMs, 0, '从 0 开始');
  assert.equal(segments.at(-1).endMs, groupDurationMs(group), '铺到组的末尾');
  for (let i = 1; i < segments.length; i++) {
    assert.equal(segments[i].startMs, segments[i - 1].endMs, `第 ${i} 段接在第 ${i - 1} 段后面`);
    assert.ok(segments[i].endMs > segments[i].startMs, '每段都有长度');
  }
}

test('三路素材同步：有时间码的按时间码，没有时间码的那一路走波形', () => {
  const group = threeAngles({ timecodes: true });
  const synced = syncAngles(group);
  const [a, b, c] = synced.angles;
  assert.equal(a.offsetMs, 0);
  assert.equal(a.offsetSource, 'timecode');
  assert.equal(b.offsetMs, 250, '时间码差 250ms');
  assert.equal(b.offsetSource, 'timecode');
  assert.ok(Math.abs(c.offsetMs - 740) <= WAVEFORM_STEP_MS, `C 机波形对齐到 740ms 附近，实际 ${c.offsetMs}`);
  assert.equal(c.offsetSource, 'waveform');
  /* 入参没被改 */
  assert.equal(group.angles[1].offsetMs, 0);
  assert.equal(group.angles[1].offsetSource, 'none');
});

test('三路都没有时间码时全走波形；长度不同的素材也能对齐', () => {
  const group = createGroup({
    id: 'scene-2',
    angles: [
      { id: 'a', src: 'a.mp4', durationMs: 10_000, waveform: waveOf({ shiftMs: 0 }) },
      { id: 'b', src: 'b.mp4', durationMs: 6_000, waveform: waveOf({ seconds: 6, shiftMs: 300 }) },
      { id: 'c', src: 'c.mp4', durationMs: 8_000, waveform: waveOf({ seconds: 8, shiftMs: 740 }) },
    ],
  });
  const synced = syncAngles(group);
  assert.equal(synced.angles[0].offsetSource, 'none', '参考机位没有可对的来源');
  assert.equal(synced.angles[1].offsetSource, 'waveform');
  assert.equal(synced.angles[2].offsetSource, 'waveform');
  assert.ok(Math.abs(synced.angles[1].offsetMs - 300) <= WAVEFORM_STEP_MS, `B 机偏移 ${synced.angles[1].offsetMs}`);
  assert.ok(Math.abs(synced.angles[2].offsetMs - 740) <= WAVEFORM_STEP_MS, `C 机偏移 ${synced.angles[2].offsetMs}`);
  /* 互相关的直接结果：15 个采样 = 300ms */
  assert.equal(estimateWaveformLag(waveOf({ shiftMs: 0 }), waveOf({ shiftMs: 300 }), 100), 15);
});

test('人工偏移不会被同步覆盖', () => {
  const group = setManualOffset(threeAngles(), 'b', 123);
  const synced = syncAngles(group);
  assert.equal(synced.angles[1].offsetMs, 123);
  assert.equal(synced.angles[1].offsetSource, 'manual');
});

test('切角：片段连续、无重叠、覆盖完整，并且能落成普通 clip', () => {
  const base = threeAngles();
  let group = cutAt(base, 4_000, 'b');
  group = cutAt(group, 8_000, 'c');
  const segments = segmentsOf(group);
  assert.deepEqual(segments.map((s) => [s.startMs, s.endMs, s.angleId, s.inMs]), [
    [0, 4_000, 'a', 0],
    [4_000, 8_000, 'b', 4_000],
    [8_000, 10_000, 'c', 8_000],
  ]);
  assertCoverage(group, segments);
  assert.deepEqual(segments.map((s) => s.src), ['a.mp4', 'b.mp4', 'c.mp4']);

  const clips = segmentsToClips(group, segments);
  assert.deepEqual(clips.map((c) => [c.startMs, c.endMs, c.inMs, c.speed, c.sourceMs]), [
    [0, 4_000, 0, 1, 10_000],
    [4_000, 8_000, 4_000, 1, 10_000],
    [8_000, 10_000, 8_000, 1, 10_000],
  ]);
  assert.deepEqual(clips.map((c) => c.src), ['a.mp4', 'b.mp4', 'c.mp4']);
  assert.equal(new Set(clips.map((c) => c.id)).size, 3, '每段一个唯一的 id');
});

test('切到比组短的机位时，超出的部分由别的机位接上，仍然覆盖完整', () => {
  const group = createGroup({
    id: 'short',
    angles: [
      { id: 'long', src: 'long.mp4', durationMs: 10_000 },
      { id: 'short', src: 'short.mp4', durationMs: 6_000 },
    ],
  });
  const cut = cutAt(group, 0, 'short');
  const segments = segmentsOf(cut);
  assert.deepEqual(segments.map((s) => [s.startMs, s.endMs, s.angleId, s.inMs]), [
    [0, 6_000, 'short', 0],
    [6_000, 10_000, 'long', 6_000],
  ]);
  assertCoverage(cut, segments);
});

test('切点边界移动后还能再切，也能合并回去', () => {
  let group = cutAt(cutAt(threeAngles(), 4_000, 'b'), 8_000, 'c');
  group = moveCut(group, 4_000, 6_000);
  assert.deepEqual(segmentsOf(group).map((s) => [s.startMs, s.endMs, s.angleId, s.inMs]), [
    [0, 6_000, 'a', 0],
    [6_000, 8_000, 'b', 6_000],
    [8_000, 10_000, 'c', 8_000],
  ]);
  assertCoverage(group, segmentsOf(group));

  /* 在移动后的边界旁再切一刀：B 被夹在 6000..7000 之间，7000 之后回到 A */
  const again = cutAt(group, 7_000, 'a');
  assert.deepEqual(segmentsOf(again).map((s) => [s.startMs, s.endMs, s.angleId]), [
    [0, 6_000, 'a'],
    [6_000, 7_000, 'b'],
    [7_000, 8_000, 'a'],
    [8_000, 10_000, 'c'],
  ]);
  assertCoverage(again, segmentsOf(again));

  /* 合并切点：7000 去掉，B 重新占 6000..8000 */
  const merged = removeCut(again, 7_000);
  assert.deepEqual(segmentsOf(merged).map((s) => [s.startMs, s.endMs, s.angleId]), [
    [0, 6_000, 'a'],
    [6_000, 8_000, 'b'],
    [8_000, 10_000, 'c'],
  ]);

  /* 不换机位的干净一刀，再把它改成别的机位 */
  const split = splitAt(merged, 2_000);
  assert.equal(split.cuts.length, merged.cuts.length + 1);
  assert.deepEqual(segmentsOf(split).map((s) => [s.startMs, s.endMs, s.angleId]), [
    [0, 6_000, 'a'],
    [6_000, 8_000, 'b'],
    [8_000, 10_000, 'c'],
  ]);
  const switched = cutAt(split, 2_000, 'c');
  assert.deepEqual(segmentsOf(switched).map((s) => [s.startMs, s.endMs, s.angleId]), [
    [0, 2_000, 'a'],
    [2_000, 6_000, 'c'],
    [6_000, 8_000, 'b'],
    [8_000, 10_000, 'c'],
  ]);

  /* 切点越不过邻居 */
  const clamped = moveCut(merged, 6_000, 99_999);
  assert.equal(clamped.cuts.find((c) => c.angleId === 'b').atMs, 7_999);
  assertCoverage(clamped, segmentsOf(clamped));

  /* 0 处的切点是组的开头，移不动：不会在开头留黑洞 */
  const pinned = moveCut(merged, 0, 5_000);
  assert.equal(pinned.cuts[0].atMs, 0);
  assertCoverage(pinned, segmentsOf(pinned));
});

test('序列化往返：机位、偏移、波形与每一个切点都原样回来', () => {
  const synced = syncAngles(threeAngles({ timecodes: true }));
  const edited = cutAt(cutAt(synced, 4_000, 'b'), 8_000, 'c');
  const text = serializeGroup(edited);
  const back = deserializeGroup(text);
  assert.deepEqual(back, edited);
  assert.deepEqual(back.angles[2].waveform, edited.angles[2].waveform);
  assert.deepEqual(segmentsOf(back), segmentsOf(edited));
  /* 读回来的对象与文本不共享引用 */
  assert.notEqual(back.angles[2].waveform, edited.angles[2].waveform);
});

test('坏数据一律拒绝', () => {
  const edited = cutAt(threeAngles(), 4_000, 'b');
  const good = JSON.parse(serializeGroup(edited));
  const cut0 = { atMs: 0, angleId: good.angles[0].id };
  const bad = [
    'not json',
    '',
    'null',
    '[]',
    '{"v":1}',
    JSON.stringify({ ...good, v: 2 }),
    JSON.stringify({ ...good, id: '' }),
    JSON.stringify({ ...good, angles: [] }),
    JSON.stringify({ ...good, angles: [{ ...good.angles[0], durationMs: 0 }] }),
    JSON.stringify({ ...good, angles: [{ ...good.angles[0], offsetSource: 'guess' }] }),
    JSON.stringify({ ...good, angles: [{ ...good.angles[0], waveform: [1, 'x'] }] }),
    JSON.stringify({ ...good, angles: [good.angles[0], { ...good.angles[1], id: good.angles[0].id }] }),
    JSON.stringify({ ...good, angles: [{ ...good.angles[0], timecodeMs: 'noon' }] }),
    JSON.stringify({ ...good, activeAngle: 'nope' }),
    JSON.stringify({ ...good, cuts: [] }),
    JSON.stringify({ ...good, cuts: [{ atMs: 500, angleId: good.angles[0].id }] }),
    JSON.stringify({ ...good, cuts: [{ atMs: 0, angleId: 'nope' }] }),
    JSON.stringify({ ...good, cuts: [cut0, { ...cut0 }] }),
    JSON.stringify({ ...good, cuts: [cut0, { atMs: 0, angleId: good.angles[1].id }] }),
  ];
  for (const text of bad) assert.equal(deserializeGroup(text), null, text.slice(0, 80));
  /* 不是字符串 */
  assert.equal(deserializeGroup(/** @type {any} */ (null)), null);
  assert.equal(deserializeGroup(/** @type {any} */ (42)), null);
});

test('纯函数：不改入参，输出不与入参共享引用', () => {
  const group = deepFreeze(threeAngles());
  const before = JSON.stringify(group);
  const synced = syncAngles(group);
  const cut = cutAt(group, 3_000, 'b');
  const split = splitAt(group, 2_000);
  const moved = moveCut(cut, 3_000, 3_500);
  const removed = removeCut(cut, 3_000);
  const manual = setManualOffset(group, 'b', 42);
  const segments = segmentsOf(group);
  const clips = segmentsToClips(group, segments);
  assert.equal(JSON.stringify(group), before, '入参一个字节都没变');
  assert.equal(moved.cuts.find((c) => c.angleId === 'b').atMs, 3_500);
  assert.equal(removed.cuts.length, cut.cuts.length - 1);
  assert.equal(manual.angles[1].offsetMs, 42);
  assert.equal(clips.length, 1);
  assert.notEqual(synced, group);
  assert.notEqual(synced.angles, group.angles);
  assert.notEqual(synced.angles[0], group.angles[0]);
  assert.notEqual(synced.angles[0].waveform, group.angles[0].waveform);
  assert.notEqual(cut.cuts, group.cuts);
  assert.notEqual(segments, segmentsOf(group));
  /* 改输出的片段不影响组 */
  segments[0].startMs = 999;
  assert.equal(segmentsOf(group)[0].startMs, 0);
  assert.equal(JSON.stringify(group), before);
});

test('把服务器的 40Hz 波形搬到 20ms 网格：刻度对齐、长度按秒算', () => {
  /* 40 格/秒的波形，第 8 格（200ms）有一个尖峰 */
  const peaks = Array.from({ length: 40 }, (_, i) => (i === 8 ? 1 : 0));
  const grid = resampleWaveform(peaks);
  assert.equal(grid.length, 50, '1 秒 → 50 格');
  assert.ok(Math.abs(grid.indexOf(Math.max(...grid)) - 10) <= 1, `尖峰落在 200ms 附近，实际第 ${grid.indexOf(Math.max(...grid))} 格`);
  assert.equal(grid[10], 1, '正好落在网格上时数值不变');
  assert.deepEqual(resampleWaveform([]), [], '空波形还是空');
  assert.deepEqual(resampleWaveform([0.4]), [0.4, 0.4], '单点重复到整条');
  /* 重采样后的包络能被同步算法直接吃：两路相差 300ms 的 40Hz 波形，滞后仍是 15 格（20ms 一格） */
  const at40 = (shiftMs) => Array.from({ length: 400 }, (_, i) => signalAt(i * 25 + shiftMs));
  assert.equal(estimateWaveformLag(resampleWaveform(at40(0)), resampleWaveform(at40(300)), 100), 15);
});

/**
 * 递归冻结：任何函数要是偷偷写入参，严格模式下这里就抛错。
 * @template T @param {T} value @returns {T}
 */
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}
