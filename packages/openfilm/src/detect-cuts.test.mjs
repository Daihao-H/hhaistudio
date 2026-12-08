import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsFromBeats, beatsFromFlux, detectCuts, energyFlux, parseSilence, usage } from './detect-cuts.mjs';

/**
 * 这个测试钉住智能切分（C27）里的纯逻辑：ffmpeg 的输出怎么读、能量通量怎么算、拍子与小节怎么数。
 * ffmpeg 是注入的（假的跑法），所以这里不需要 ffmpeg，也不需要一段视频。
 */

/** 假的 ffmpeg：给什么就答什么。 */
const fakeRun = (answer) => async () => ({ code: 0, stdout: Buffer.alloc(0), stderr: '', ...answer });

test('ffmpeg 说的静下来的地方，就是切点', () => {
  const said = [
    '[silencedetect @ 000001] silence_start: 1.5',
    '[silencedetect @ 000001] silence_end: 3.25 | silence_duration: 1.75',
    '[silencedetect @ 000001] silence_start: 8',
    '[silencedetect @ 000001] silence_end: 9.5 | silence_duration: 1.5',
  ].join('\n');
  assert.deepEqual(parseSilence(said), [3.25, 9.5]);
  assert.deepEqual(parseSilence('nothing said'), []);
});

test('能量通量：响头的地方是一个峰', () => {
  const flux = energyFlux([0, 0, 0, 1, 0, 0, 0], 1);
  assert.equal(flux.length, 7);
  assert.ok(flux[3] > 0, '突然响起来的地方，通量是有的');
  assert.equal(flux[0], 0, '一开始没有前面可比');
});

test('拍子：能量峰就是拍子，拍与拍之间给出 BPM', () => {
  /* every second a peak (4 frames apart at 4 fps → 60 BPM) */
  const flux = [];
  for (let i = 0; i < 40; i += 1) {
    flux.push(i % 4 === 0 ? 1 : 0.05);
  }
  const found = beatsFromFlux(flux, 4);
  assert.deepEqual(found.beats, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok(found.bpm >= 55 && found.bpm <= 65, `BPM 应该是 60 左右，实际 ${found.bpm}`);
});

test('拍子不够多就不说 BPM（不猜）', () => {
  assert.deepEqual(beatsFromFlux([0, 1, 0], 4), { beats: [0.25], bpm: 0 }, '只有一个峰：拍子有，节奏说不出来');
  assert.deepEqual(beatsFromFlux([], 4), { beats: [], bpm: 0 });
});

test('小节：四拍一小节', () => {
  assert.deepEqual(barsFromBeats([0, 1, 2, 3, 4, 5, 6, 7, 8]), [4, 8]);
  assert.deepEqual(barsFromBeats([]), []);
});

test('静音检测：用的是 ffmpeg 说的那些地方', async () => {
  const found = await detectCuts({ mode: 'breaths', file: 'x.mp4' }, {
    run: fakeRun({ stderr: '[silencedetect @ 0] silence_end: 2.5 | silence_duration: 1' }),
  });
  assert.deepEqual(found.cuts, [{ at: 2.5, source: 'silence' }]);
  assert.equal(found.engine, 'ffmpeg-native');
});

test('节拍检测：声音读成 PCM，拍子数得出来', async () => {
  /* 22050 Hz, 每 0.5 秒一个响头（11025 个采样点是 0.5 秒），其余安静 */
  const rate = 22050;
  const samples = new Int16Array(rate * 4);
  for (let at = 0; at < samples.length; at += 1) {
    const inBeat = (at % Math.round(rate / 2)) < 2000;
    samples[at] = inBeat ? 20000 : 0;
  }
  const found = await detectCuts({ mode: 'beats', file: 'x.mp4' }, {
    run: fakeRun({ stdout: Buffer.from(samples.buffer) }),
  });
  assert.ok(found.cuts.length >= 4, `至少要数出四个拍子，实际 ${found.cuts.length}`);
  assert.equal(found.cuts[0].source, 'beat');
  assert.ok(found.bpm && found.bpm > 100 && found.bpm < 130, `BPM 应该是 120 左右，实际 ${found.bpm}`);
});

test('镜头检测：画面变了就是一刀（灰度流）', async () => {
  const width = 96;
  const height = 54;
  const size = width * height;
  const frames = [];
  for (let frame = 0; frame < 20; frame += 1) {
    const buf = Buffer.alloc(size, frame < 6 ? 10 : 240);
    frames.push(buf);
  }
  const found = await detectCuts({ mode: 'shots', file: 'x.mp4' }, {
    run: fakeRun({ stdout: Buffer.concat(frames) }),
  });
  assert.equal(found.cuts.length, 1, `画面只变了一次，实际 ${found.cuts.length} 次`);
  assert.equal(found.cuts[0].source, 'scene');
  assert.ok(Math.abs(found.cuts[0].at - 1) < 0.2, `刀口在 1 秒左右，实际 ${found.cuts[0].at}`);
});

test('不认识的方式就说不知道', async () => {
  await assert.rejects(() => detectCuts({ mode: 'nope', file: 'x.mp4' }, { run: fakeRun({}) }), /mode/);
});

test('命令行：用法里说得清有哪些方式', () => {
  const said = usage();
  for (const mode of ['shots', 'breaths', 'beats', 'bars']) assert.ok(said.includes(mode), `用法里要写明 ${mode}`);
});
