import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMixGraph, createMixChain, dbToGain, gainToDb, normalizeChain, panGains, stemPlan, valueAt,
} from './audio-mix.mjs';
import { audioFxFilters } from './audio-fx.mjs';

test('a gate at the lowest threshold keeps its nonzero linear amplitude', () => {
  const filter = audioFxFilters([{ type: 'gate', params: { thresholdDb: -96 } }])[0];
  assert.match(filter, /^agate=threshold=1\.585e-5:attack=10:release=250$/);
});

test('legacy mixer EQ keeps more than the clip limit of six bands', () => {
  const problems = [];
  const eq = Array.from({ length: 8 }, (_, i) => ({ type: 'peaking', freq: 100 * (i + 1), q: 1, gainDb: 0 }));
  const made = normalizeChain({ tracks: [{ id: 'a', eq }] }, problems);
  assert.deepEqual(problems, []);
  assert.deepEqual(made.chain.tracks[0].eq, eq);
});

/** 一条轨道的输入（文件不必真实存在：这里只检查生成的参数）。 */
const input = (trackId) => ({ trackId, file: `${trackId}.wav` });

test('EQ、压缩、噪声门、限制器、音量、声像按通道条顺序出现', () => {
  const chain = createMixChain({
    tracks: [{
      id: 'dialogue',
      gainDb: -3,
      pan: 0.5,
      eq: [
        { type: 'highpass', freq: 80, q: 0.707, gainDb: 0 },
        { type: 'peaking', freq: 2500, q: 1.2, gainDb: 2 },
      ],
      compressor: { thresholdDb: -18, ratio: 4, attackMs: 10, releaseMs: 250, kneeDb: 6, makeupDb: 2 },
      gate: { thresholdDb: -50, attackMs: 5, releaseMs: 120 },
      limiter: { ceilingDb: -1, releaseMs: 60 },
    }],
  });
  const graph = buildMixGraph(chain, [input('dialogue')]);
  const order = ['highpass=', 'equalizer=', 'compand=', 'agate=', 'alimiter=', 'volume=-3dB', 'pan=stereo'];
  const positions = order.map((part) => graph.filter.indexOf(part));
  positions.forEach((position, i) => assert.ok(position >= 0, `${order[i]} 出现在 filter 中：${graph.filter}`));
  for (let i = 1; i < positions.length; i++) {
    assert.ok(positions[i] > positions[i - 1], `${order[i]} 应在 ${order[i - 1]} 之后`);
  }
  assert.match(graph.filter, /compand=attacks=0\.01:decays=0\.25:/);
  assert.match(graph.filter, /soft-knee=6:gain=2/);
  assert.match(graph.filter, /agate=threshold=0\.0032:attack=5:release=120/);
  assert.match(graph.filter, /alimiter=limit=0\.8913/);
  assert.equal(graph.outputs.length, 1);
  assert.deepEqual(graph.outputs, ['[out]']);
  assert.ok(graph.args.includes('-filter_complex'));
});

test('solo 只保留独奏轨，其余轨道静音', () => {
  const chain = createMixChain({
    tracks: [
      { id: 'a', solo: true, gainDb: -2 },
      { id: 'b', gainDb: -2 },
    ],
  });
  const graph = buildMixGraph(chain, [input('a'), input('b')]);
  assert.ok(graph.filter.includes('[in0]volume=-2dB[t0main]'), graph.filter);
  assert.ok(graph.filter.includes('[in1]volume=0[t1main]'), graph.filter);
  assert.ok(!graph.filter.includes('[in0]volume=0'), graph.filter);
});

test('mute 让所有轨道静音', () => {
  const chain = createMixChain({
    tracks: [{ id: 'a', mute: true }, { id: 'b', mute: true }],
  });
  const graph = buildMixGraph(chain, [input('a'), input('b')]);
  assert.equal((graph.filter.match(/volume=0\[/g) ?? []).length, 2, graph.filter);
  assert.ok(graph.filter.includes('[t0main][t1main]amix=inputs=2'), graph.filter);
});

test('bus 发送/返回只加一次：重复发送不会重复增益', () => {
  const chain = createMixChain({
    buses: [{ id: 'verb', gainDb: -4 }],
    tracks: [{
      id: 'a',
      sends: [
        { busId: 'verb', levelDb: -6 },
        { busId: 'verb', levelDb: -3 },
      ],
    }],
  });
  const graph = buildMixGraph(chain, [input('a')]);
  assert.equal((graph.filter.match(/volume=-6dB/g) ?? []).length, 1, graph.filter);
  assert.ok(!graph.filter.includes('volume=-3dB'), graph.filter);
  /* 一条轨道干声 + 一条总线返回，总线返回只进一次 amix */
  assert.ok(graph.filter.includes('amix=inputs=2:normalize=0:dropout_transition=0'), graph.filter);
  assert.equal((graph.filter.match(/volume=-4dB/g) ?? []).length, 1, graph.filter);
});

test('pan 等功率：左右增益平方和恒为 1', () => {
  for (const pan of [-1, -0.5, 0, 0.5, 1]) {
    const [left, right] = panGains(pan);
    assert.ok(Math.abs(left * left + right * right - 1) < 1e-9, `pan ${pan}: ${left}, ${right}`);
  }
  assert.deepEqual(panGains(-1).map((v) => Math.round(v * 1000) / 1000), [1, 0]);
  assert.deepEqual(panGains(0).map((v) => Math.round(v * 1000) / 1000), [0.707, 0.707]);
  assert.deepEqual(panGains(1).map((v) => Math.round(v * 1000) / 1000), [0, 1]);

  const chain = createMixChain({ tracks: [{ id: 'a', pan: -0.5 }] });
  const graph = buildMixGraph(chain, [input('a')]);
  assert.ok(graph.filter.includes('pan=stereo|c0=0.9239*c0|c1=0.3827*c1'), graph.filter);

  assert.ok(Math.abs(gainToDb(dbToGain(-6)) + 6) < 1e-9);
  assert.equal(dbToGain(0), 1);
  assert.equal(gainToDb(0), -Infinity);
});

test('自动化线性插值，端点外保持首末值', () => {
  const points = [{ atMs: 3000, value: 10 }, { atMs: 1000, value: 0 }];
  assert.equal(valueAt(points, 0), 0);
  assert.equal(valueAt(points, 1000), 0);
  assert.equal(valueAt(points, 2000), 5);
  assert.equal(valueAt(points, 3000), 10);
  assert.equal(valueAt(points, 9000), 10);
  assert.equal(valueAt([], 100), 0);
  assert.equal(valueAt([{ atMs: 500, value: -6 }], 0), -6);

  const chain = createMixChain({
    tracks: [{ id: 'a', automation: [{ atMs: 0, value: 0 }, { atMs: 2000, value: -6 }] }],
  });
  const graph = buildMixGraph(chain, [input('a')]);
  assert.ok(graph.filter.includes("asetnsamples=n=1:p=0,volume=eval=frame:volume='pow(10,"), graph.filter);
  assert.ok(graph.filter.includes('if(lt(t,2),'), graph.filter);
});

test('normalizeChain 拒绝非法值，并给出明确的问题路径', () => {
  const { chain, problems } = normalizeChain({
    tracks: [
      {
        id: 'a',
        gainDb: 999,
        pan: 3,
        eq: [
          { type: 'highpass', freq: 1 },
          { type: 'nonsense', freq: 1000 },
        ],
        compressor: { thresholdDb: 'loud', ratio: 4 },
        sends: [{ busId: 'nope', levelDb: 0 }],
      },
      { gainDb: 0 },
    ],
  });
  const paths = problems.map((problem) => problem.path);
  for (const path of [
    'tracks[0].gainDb', 'tracks[0].pan', 'tracks[0].eq[0].freq', 'tracks[0].eq[1].type',
    'tracks[0].compressor.thresholdDb', 'tracks[0].sends[0].busId', 'tracks[1].id',
  ]) {
    assert.ok(paths.includes(path), `${path} 应在 ${JSON.stringify(paths)} 中`);
  }
  assert.equal(chain.tracks[0].gainDb, 0);
  assert.equal(chain.tracks[0].pan, 0);
  assert.deepEqual(chain.tracks[0].eq, []);
  assert.equal(chain.tracks[0].compressor?.thresholdDb, -18);
  assert.deepEqual(chain.tracks[0].sends, []);
  assert.equal(chain.tracks.length, 1, '没有 id 的轨道被拒');
  assert.ok(problems.every((problem) => typeof problem.text === 'string' && problem.text.length > 0));
});

test('normalized mix chains keep an empty master send list valid and reject real sends', () => {
  for (const chain of [createMixChain(), createMixChain({ tracks: [{ id: 'a' }] })]) {
    assert.deepEqual(normalizeChain(chain).problems, []);
    assert.deepEqual(normalizeChain(chain).chain, chain);
  }
  const problems = normalizeChain({ master: { sends: [{ busId: 'fx' }] } }).problems;
  assert.deepEqual(problems, [{ path: 'master.sends', text: 'master 不支持发送' }]);
});

test('mix graph and stem plan retain chain normalization problems', () => {
  const chain = { tracks: [{ id: 'a', gainDb: 999 }] };
  for (const made of [buildMixGraph(chain, [input('a')]), stemPlan(chain, [input('a')])]) {
    assert.equal(made.problems.length, 1);
    assert.equal(made.problems[0].path, 'tracks[0].gainDb');
  }
});

test('规范化后的混音链可以 JSON 往返', () => {
  const chain = createMixChain({
    duration: 12.5,
    tracks: [{
      id: 'a',
      sends: [{ busId: 'fx', levelDb: -6, preFader: true }],
      automation: [{ atMs: 0, value: -6 }, { atMs: 1500, value: 0 }],
    }],
    buses: [{
      id: 'fx',
      compressor: { thresholdDb: -20, ratio: 3 },
      limiter: { ceilingDb: -1, releaseMs: 80 },
    }],
    master: { gainDb: -1, limiter: { ceilingDb: -1, releaseMs: 60 } },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(chain)), chain);
  assert.equal(chain.duration, 12.5);
  assert.equal(chain.tracks[0].sends[0].preFader, true);
});

test('输入的变速与淡入淡出进入滤镜，顺序与 shared.mjs 的 mixGraph 一致', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const graph = buildMixGraph(chain, [{
    trackId: 'a', file: 'a.wav', at: 2, volume: 0.5, channels: 1, speed: 4,
    fade: { in: 0.5, out: 1, length: 3, skip: 0.25 },
  }]);
  const line = graph.filter.split(';').find((part) => part.startsWith('[0:a]'));
  assert.ok(line, graph.filter);
  /* 变速先于淡入淡出：淡入淡出按变速后的影片秒算 */
  const order = [
    'asetpts=PTS-STARTPTS', 'atempo=2,atempo=2', "aeval='val(ch)*clip(",
    'pan=stereo|c0=c0|c1=c0', 'aresample=48000', 'volume=0.5', 'adelay=2000:all=1',
  ];
  const positions = order.map((part) => line.indexOf(part));
  positions.forEach((position, i) => assert.ok(position >= 0, `${order[i]} 出现在 ${line}`));
  for (let i = 1; i < positions.length; i++) {
    assert.ok(positions[i] > positions[i - 1], `${order[i]} 应在 ${order[i - 1]} 之后：${line}`);
  }
  assert.ok(line.includes("min(1,(t+0.25)/0.5)*min(1,(3-(t+0.25))/1)"), line);
  /* 减速同样拆级，1× 与无淡入淡出时不生成多余滤镜 */
  const slow = buildMixGraph(chain, [{ trackId: 'a', file: 'a.wav', speed: 0.25 }]);
  assert.ok(slow.filter.includes('atempo=0.5,atempo=0.5'), slow.filter);
  const plain = buildMixGraph(chain, [input('a')]);
  assert.ok(!plain.filter.includes('atempo'), plain.filter);
  assert.ok(!plain.filter.includes('aeval'), plain.filter);
});

test('速度曲线在一条连续音频流上调度变速，动态效果不跨段重建', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const graph = buildMixGraph(chain, [{
    trackId: 'a', file: 'a.wav', at: 1, from: 2, to: 4, volume: 1,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }],
    audioFx: [{ type: 'gate', params: { thresholdDb: -50 } }],
  }]);
  assert.equal(graph.args.filter((arg) => arg === '-i').length, 1, graph.args.join(' '));
  assert.equal((graph.filter.match(/\[\d+:a\]/g) ?? []).length, 1, graph.filter);
  assert.equal((graph.filter.match(/agate=/g) ?? []).length, 1, graph.filter);
  assert.match(graph.filter, /asplit=2\[curve0s0\]\[curve0s1\]/);
  assert.match(graph.filter, /atrim=end=1,asetpts=PTS-STARTPTS,atempo=1\.820478/);
  assert.match(graph.filter, /atrim=start=1,asetpts=PTS-STARTPTS,atempo=2,atempo=1\.5/);
  assert.match(graph.filter, /concat=n=2:v=0:a=1\[curve0out\]/);
  assert.ok(!graph.filter.includes('asendcmd='), graph.filter);
  assert.ok(graph.filter.indexOf('concat=n=2:v=0:a=1') < graph.filter.indexOf('agate='), graph.filter);
  assert.ok(graph.filter.indexOf('agate=') < graph.filter.indexOf('adelay=1000:all=1'), graph.filter);
});

test('速度曲线各段的淡入淡出沿用整条片段的时间坐标', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const graph = buildMixGraph(chain, [{
    trackId: 'a', file: 'a.wav', at: 1, from: 2, to: 4, volume: 1,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }],
    fade: { in: 0.8, out: 0.4, length: Math.log(3) / 2 + 1 / 3, skip: 0 },
  }]);
  assert.equal(graph.args.filter((arg) => arg === '-i').length, 1, graph.args.join(' '));
  assert.match(graph.filter, /min\(1,t\/0\.8\)/);
  assert.match(graph.filter, /\(0\.882639-t\)\/0\.4/);
});

test('片段音频效果位于变速后、淡入淡出前，音量先于声像，混音与分轨共用', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const processed = {
    trackId: 'a', file: 'a.wav', speed: 2, volume: 0.5,
    panner: { mode: 'pan', balance: 0.5 },
    fade: { in: 0.25, out: 0.5, length: 2, skip: 0 },
    audioFx: [
      { type: 'eq', params: { bands: [{ type: 'peaking', freq: 1000, q: 1, gainDb: 3 }] } },
      { type: 'compressor', params: { thresholdDb: -20, ratio: 4 } },
    ],
  };
  const order = ['asetpts=PTS-STARTPTS', 'atempo=2', 'equalizer=', 'compand=', "aeval='val(ch)", 'volume=0.5', 'pan=stereo|c0=0.382683*c0|c1=0.92388*c1'];
  for (const made of [buildMixGraph(chain, [processed]), stemPlan(chain, [processed])]) {
    assert.deepEqual(made.problems, []);
    const line = made.filter.split(';').find((part) => part.startsWith('[0:a]'));
    assert.ok(line, made.filter);
    const positions = order.map((part) => line.indexOf(part));
    positions.forEach((position, i) => assert.ok(position >= 0, `${order[i]} 出现在 ${line}`));
    for (let i = 1; i < positions.length; i++) assert.ok(positions[i] > positions[i - 1], `${order[i]} 应在 ${order[i - 1]} 之后：${line}`);
  }
});

test('片段音频效果保持数组顺序，非法输入在混音与分轨中报告路径并丢弃', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const base = { trackId: 'a', file: 'a.wav' };
  const limiter = { type: 'limiter', params: { ceilingDb: -2 } };
  const eq = { type: 'eq', params: { bands: [{ type: 'highshelf', freq: 3000, q: 1, gainDb: 6 }] } };
  for (const audioFx of [[limiter, eq], [eq, limiter]]) {
    const graph = buildMixGraph(chain, [{ ...base, audioFx }]);
    assert.deepEqual(graph.problems, []);
    const line = graph.filter.split(';').find((part) => part.startsWith('[0:a]'));
    assert.equal(line.indexOf('alimiter=') < line.indexOf('highshelf='), audioFx[0] === limiter, line);
  }
  const invalid = { ...base, audioFx: [{ type: 'eq', params: { bands: [{ type: 'peaking', freq: 10, q: 1, gainDb: 0 }] } }] };
  for (const made of [buildMixGraph(chain, [invalid]), stemPlan(chain, [invalid])]) {
    assert.equal(made.problems.length, 1);
    assert.equal(made.problems[0].path, 'inputs[0].audioFx[0].params.bands[0].freq');
    assert.deepEqual(made.inputs, []);
  }
});

test('time remap uses output-time sections in the mix chain, including reverse and frozen sound', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const timeRemap = { clipId: 'voice', enable: true, interpMode: 'nearest', reverse: true, audioFollow: true,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 0 }, { id: 'hold', outTime: 1, srcTime: 1 },
      { id: 'hold-end', outTime: 2, srcTime: 1 }, { id: 'end', outTime: 4, srcTime: 0 },
    ] };
  const graph = buildMixGraph(chain, [{ trackId: 'a', file: 'a.wav', from: 0, to: 4, volume: 1, timeRemap,
    audioFx: [{ type: 'gate', params: { thresholdDb: -50 } }] }]);
  assert.deepEqual(graph.problems, [], JSON.stringify(graph.problems));
  assert.equal((graph.filter.match(/agate=/g) ?? []).length, 1);
  assert.match(graph.filter, /asplit=3\[curve0s0\]\[curve0s1\]\[curve0s2\]/);
  assert.match(graph.filter, /aloop=loop=-1:size=1,apad=whole_dur=1,atrim=0:1\[curve0v1\]/);
  assert.match(graph.filter, /atrim=start=0:end=1,areverse,asetpts=PTS-STARTPTS,atempo=0\.5/);
  assert.doesNotMatch(graph.filter, /atempo=(?:0(?:[,\]]|$)|-[0-9]|Infinity|NaN)/i);
  assert.ok(!graph.filter.includes('asendcmd='), graph.filter);
  assert.ok(graph.filter.indexOf('concat=n=3:v=0:a=1') < graph.filter.indexOf('agate='), graph.filter);
});

test('remapped mix-chain inputs keep source-local sections on the complete source clock', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const timeRemap = { clipId: 'voice', enable: true, interpMode: 'nearest', reverse: false, audioFollow: true,
    keyframes: [{ id: 'start', outTime: 0, srcTime: 0 }, { id: 'end', outTime: 4, srcTime: 4 }] };
  for (const made of [buildMixGraph(chain, [{ trackId: 'a', file: 'a.wav', from: 2, to: 6, volume: 1, timeRemap }]),
    stemPlan(chain, [{ trackId: 'a', file: 'a.wav', from: 2, to: 6, volume: 1, timeRemap }])]) {
    assert.deepEqual(made.problems, []);
    assert.deepEqual(made.inputs, ['-vn', '-i', 'a.wav']);
    assert.match(made.filter, /atrim=start=2:end=6,asetpts=PTS-STARTPTS/);
  }
});

test('remapped mix validation needs a source end and rejects simultaneous legacy speed curves', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const timeRemap = { clipId: 'voice', enable: true, interpMode: 'nearest', reverse: false, audioFollow: true,
    keyframes: [{ id: 'start', outTime: 0, srcTime: 0 }, { id: 'end', outTime: 2, srcTime: 2 }] };
  for (const [input, path, message] of [
    [{ trackId: 'a', file: 'a.wav', timeRemap }, 'inputs[0].timeRemap', /源结束时间/],
    [{ trackId: 'a', file: 'a.wav', to: 2, timeRemap, speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 2 }] }, 'inputs[0].timeRemap', /speedCurve/],
  ]) {
    for (const made of [buildMixGraph(chain, [input]), stemPlan(chain, [input])]) {
      assert.equal(made.problems.length, 1, JSON.stringify(made.problems));
      assert.equal(made.problems[0].path, path);
      assert.match(made.problems[0].text, message);
      assert.deepEqual(made.inputs, []);
    }
  }
});

test('非法速度曲线在公开混音图与分轨计划中报告问题路径', () => {
  const chain = createMixChain({ tracks: [{ id: 'a' }] });
  const base = { trackId: 'a', file: 'a.wav', from: 0, to: 2 };
  const cases = [
    [{ ...base, speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 2 }] }, /last point has to be before the clip's source end/],
    [{ trackId: 'a', file: 'a.wav', speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 2 }] }, /source end|源结束时间/],
    [{ ...base, speedCurve: [] }, /at least 2 points/],
    [{ ...base, speedCurve: 'fast' }, /has to be a list/],
    [{ ...base, speedCurve: [{ at: 0, speed: 0 }, { at: 1, speed: 2 }] }, /speeds from/],
  ];
  for (const [invalid, message] of cases) {
    for (const made of [buildMixGraph(chain, [invalid]), stemPlan(chain, [invalid])]) {
      assert.equal(made.problems.length, 1);
      assert.equal(made.problems[0].path, 'inputs[0].speedCurve');
      assert.match(made.problems[0].text, message);
      assert.deepEqual(made.inputs, []);
    }
  }
});

test('stemPlan 按轨道或总线分组，并给出可映射的输出标签', () => {
  const chain = createMixChain({
    tracks: [{ id: 'voice' }, { id: 'music', sends: [{ busId: 'fx', levelDb: -6 }] }],
    buses: [{ id: 'fx' }],
  });
  const inputs = [input('voice'), input('music')];

  const tracks = stemPlan(chain, inputs);
  assert.equal(tracks.by, 'track');
  assert.deepEqual(tracks.stems.map((stem) => stem.id), ['voice', 'music']);
  assert.deepEqual(tracks.stems.map((stem) => stem.kind), ['track', 'track']);
  assert.equal(tracks.outputs.length, 2);
  for (const stem of tracks.stems) assert.ok(tracks.outputs.includes(stem.label), `${stem.label} 在 outputs 中`);

  const buses = stemPlan(chain, inputs, { by: 'bus' });
  assert.equal(buses.by, 'bus');
  assert.deepEqual(buses.stems.map((stem) => stem.id), ['fx']);
  assert.deepEqual(buses.stems[0].trackIds, ['music']);
  assert.deepEqual(buses.outputs, [buses.stems[0].label]);
});
