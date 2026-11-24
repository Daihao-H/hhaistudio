import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMixGraph, createMixChain, dbToGain, gainToDb, normalizeChain, panGains, stemPlan, valueAt,
} from './audio-mix.mjs';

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
  assert.ok(graph.filter.includes("volume=eval=frame:volume='pow(10,"), graph.filter);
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
