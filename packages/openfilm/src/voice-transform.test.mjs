// @ts-check
/**
 * 声音转化's pure side (src/voice-transform.mjs): what each of the five ways is asked for, the numbers they are given,
 * and what they refuse before any work starts. No ffmpeg and no engine: `node --test` stays fast and offline.
 *
 * The batch (一次处理多条) is here too: the loudness of each clip is measured on its own, the files do not overwrite
 * each other, and 换音色 says each clip's own words (a fake engine, a fake transcript — nothing real is started).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ABILITIES, CFG_DEFAULT, CFG_MAX, CFG_MIN, DEFAULT_TARGET_DB, DENOISE_LEVELS, FILE_ABILITIES, SEMITONE_MAX,
  SEMITONE_MIN, SEMITONE_PRECISE, STRENGTH_DEFAULT, STRENGTH_MAX, STRENGTH_MIN,
  baseNameOf, cancelVoiceTransform, denoiseFilter, gainFor, pitchFilter, pitchRatio, readAsk, startVoiceTransform,
  tempoFactor, uniqueName, voiceTransformTask,
} from './voice-transform.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';

test('the ways, in the order the panel shows them', () => {
  assert.deepEqual([...ABILITIES], ['isolate', 'pitch', 'loudness', 'denoise', 'voice', 'convert']);
  /* 统一响度是唯一不产文件的一档：它改的是片段上的音量 */
  assert.deepEqual([...FILE_ABILITIES], ['isolate', 'pitch', 'denoise', 'voice', 'convert']);
  assert.equal(ABILITIES.includes('loudness'), true);
  assert.equal(FILE_ABILITIES.includes('loudness'), false);
});

test('the numbers each way takes, and what is refused', () => {
  /* 移调：一个八度以内 */
  assert.equal(readAsk({ ability: 'pitch', semitones: 0 }).semitones, 0);
  assert.equal(readAsk({ ability: 'pitch', semitones: 3.456 }).semitones, 3.46);
  assert.throws(() => readAsk({ ability: 'pitch', semitones: 13 }), (e) => e?.code === 'bad-request');
  assert.throws(() => readAsk({ ability: 'pitch', semitones: -13 }), (e) => e?.code === 'bad-request');

  /* 统一响度：目标电平 */
  assert.equal(readAsk({ ability: 'loudness' }).targetDb, DEFAULT_TARGET_DB);
  assert.equal(readAsk({ ability: 'loudness', targetDb: -20 }).targetDb, -20);
  assert.throws(() => readAsk({ ability: 'loudness', targetDb: 6 }), (e) => e?.code === 'bad-request');

  /* 降噪：三档 */
  for (const db of DENOISE_LEVELS) assert.equal(readAsk({ ability: 'denoise', denoiseDb: db }).denoiseDb, db);
  assert.throws(() => readAsk({ ability: 'denoise', denoiseDb: 9 }), (e) => e?.code === 'bad-request');

  /* 换音色：文字与音色都要有 */
  assert.throws(() => readAsk({ ability: 'voice', voiceSample: 'a.wav' }), (e) => e?.code === 'bad-request');
  assert.throws(() => readAsk({ ability: 'voice', text: '你好' }), (e) => e?.code === 'bad-request');
  const said = readAsk({ ability: 'voice', text: '  你好  ', voiceSample: ' a.wav ', emotion: '（轻声）', seed: 12.7 });
  assert.equal(said.text, '你好');
  assert.equal(said.voiceSample, 'a.wav');
  assert.equal(said.emotion, '（轻声）');
  assert.equal(said.seed, 12);

  /* 换音色：没有那个方式 */
  assert.throws(() => readAsk({ ability: 'sing' }), (e) => e?.code === 'bad-request');
  assert.throws(() => readAsk(null), (e) => e?.code === 'bad-request');
});

test('a semitone is 2^(1/12): the filter keeps the length and the formants', () => {
  assert.ok(Math.abs(pitchRatio(12) - 2) < 1e-9);
  assert.ok(Math.abs(pitchRatio(-12) - 0.5) < 1e-9);
  assert.ok(Math.abs(pitchRatio(0) - 1) < 1e-9);
  assert.match(pitchFilter(0), /^rubberband=pitch=1\.000000$/);
  assert.match(pitchFilter(12), /^rubberband=pitch=2\.000000$/);
  assert.match(pitchFilter(-12), /^rubberband=pitch=0\.500000$/);
});

test('the denoiser is afftdn at the strength it was asked for', () => {
  assert.equal(denoiseFilter(6), 'afftdn=nr=6:nf=-25');
  assert.equal(denoiseFilter(20), 'afftdn=nr=20:nf=-25');
});

test('the gain that brings a clip to the target, kept inside a sane range', () => {
  assert.equal(gainFor(-20, -16), 4);
  assert.equal(gainFor(-10, -16), -6);
  /* 一段几乎听不见的声音不该被推成吼叫 */
  assert.equal(gainFor(-60, -16), 24);
  assert.equal(gainFor(-6, -16), -10);
  assert.equal(gainFor(-1, -16), -15);
  /* 已经够响的不该再被压下去太多 */
  assert.equal(gainFor(0, -40), -24);
});

test('a made file is named after the source, and a name taken gets " 2"', () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-names-'));
  try {
    assert.equal(baseNameOf('assets/audio/My Song.mp3'), 'My Song');
    assert.equal(baseNameOf('assets\\audio\\song.final.wav'), 'song.final');
    assert.equal(baseNameOf(''), 'audio');
    writeFileSync(join(folder, 'song.wav'), '');
    assert.equal(uniqueName(folder, 'song', 'wav'), 'song 2.wav');
    writeFileSync(join(folder, 'song 2.wav'), '');
    assert.equal(uniqueName(folder, 'song', 'wav'), 'song 3.wav');
    assert.equal(uniqueName(folder, 'other', 'wav'), 'other.wav');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a refusal comes before any task: no project, no file, one at a time', () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-refuse-'));
  try {
    const at = join(folder, 'a.wav');
    writeFileSync(at, '');
    assert.throws(
      () => startVoiceTransform({ project: '', rel: 'a.wav', source: at, ask: { ability: 'pitch' } }),
      (e) => e?.code === 'bad-request',
    );
    assert.throws(
      () => startVoiceTransform({ project: folder, rel: 'a.wav', source: join(folder, 'nope.wav'), ask: { ability: 'pitch' } }),
      (e) => e?.code === 'bad-request',
    );
    /* 没有这样的任务，取消它也只是没有 */
    assert.equal(cancelVoiceTransform('vt-nope'), false);
    assert.equal(voiceTransformTask('vt-nope'), null);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('the ranges the panel is given are the ones the module keeps', () => {
  assert.equal(SEMITONE_MIN, -12);
  assert.equal(SEMITONE_MAX, 12);
  assert.equal(SEMITONE_PRECISE, 2);
  assert.deepEqual([...DENOISE_LEVELS], [6, 12, 20]);
});

test('the tempo that fits the words to the clip: quicker when what was said runs long', () => {
  /* 念出来的 3.6 秒要塞进 3 秒 → 快一点（atempo 大于 1 是快） */
  assert.equal(tempoFactor(3, 3.6), 1.2);
  assert.equal(tempoFactor(3, 1.5), 0.5);
  /* 差不多长就不动它 */
  assert.equal(tempoFactor(3, 3), 1);
  assert.equal(tempoFactor(3, 3.05), 1);
  /* 滤波器只收 0.5~2：再离谱也不硬拉 */
  assert.equal(tempoFactor(3, 30), 2);
  assert.equal(tempoFactor(3, 0.5), 0.5);
  /* 量不出来的时候不动它 */
  assert.equal(tempoFactor(0, 3), 1);
  assert.equal(tempoFactor(3, 0), 1);
});

/* ── 一次处理多条 ─────────────────────────────────────────────────────────── */

/** 等一个任务做完（任务是在后台跑的）。 */
const untilDone = async (taskId) => {
  for (let i = 0; i < 400; i += 1) {
    const task = voiceTransformTask(taskId);
    if (task && task.state !== 'running') return task;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error('the transform did not end');
};

/** 一段真的音频（响度要量得出来）：一秒的正弦，说的 dB 就是它的峰值。 */
const makeTone = (at, db) => {
  const bin = ffmpegPrograms();
  execFileSync(bin.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-af', `volume=${db}dB`, '-c:a', 'pcm_s16le', at,
  ], { windowsHide: true });
};

/** 一段很短的真 wav：假引擎念出来的东西，ffprobe 读它不会在测试的输出里吵闹。 */
const tinyWav = () => {
  const data = Buffer.alloc(1600);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24);
  head.writeUInt32LE(16000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
};

test('一次处理多条：每条各量各的响度，各得各的增益', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-batch-loud-'));
  try {
    const loud = join(folder, 'loud.wav');
    const quiet = join(folder, 'quiet.wav');
    makeTone(loud, 14);
    makeTone(quiet, -6);
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'loud.wav',
      source: loud,
      ask: { ability: 'loudness', targetDb: -16 },
      targets: [{ rel: 'loud.wav', source: loud }, { rel: 'quiet.wav', source: quiet }],
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'done');
    const results = task?.results ?? [];
    assert.equal(results.length, 2);
    assert.equal(results[0].kind, 'gain');
    assert.equal(results[1].kind, 'gain');
    /* 响的那条要压下去，静的那条要拉上来：增益不是一个数 */
    assert.ok(Number(results[0].gainDb) < 0, `${results[0].gainDb}`);
    assert.ok(Number(results[1].gainDb) > 0, `${results[1].gainDb}`);
    assert.notEqual(results[0].gainDb, results[1].gainDb);
    /* 单条的老样子还在：result 就是那一条 */
    assert.deepEqual(task?.result, results[0]);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('一次处理多条：每条的文件都留下，不互相覆盖', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-batch-files-'));
  try {
    /* 两条同名：一条在一个文件夹里，一条在另一个 */
    mkdirSync(join(folder, 'assets', 'audio', 'one'), { recursive: true });
    mkdirSync(join(folder, 'assets', 'audio', 'two'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'one', 'a.wav');
    const two = join(folder, 'assets', 'audio', 'two', 'a.wav');
    makeTone(one, -6);
    makeTone(two, -20);
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'assets/audio/one/a.wav',
      source: one,
      ask: { ability: 'denoise', denoiseDb: 12 },
      targets: [{ rel: 'assets/audio/one/a.wav', source: one }, { rel: 'assets/audio/two/a.wav', source: two }],
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'done');
    const results = task?.results ?? [];
    assert.equal(results.length, 2);
    /* 同名的两条：一个叫 a.wav，另一个自己让开叫 a 2.wav */
    assert.equal(results[0].rel, 'assets/audio/a.wav');
    assert.equal(results[1].rel, 'assets/audio/a 2.wav');
    assert.equal(existsSync(join(folder, 'assets', 'audio', 'a.wav')), true);
    assert.equal(existsSync(join(folder, 'assets', 'audio', 'a 2.wav')), true);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('批量里有一条没有转写也没有台词：整个任务不成，说清是哪一条', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-batch-voice-'));
  try {
    mkdirSync(join(folder, 'assets', 'audio'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'a.wav');
    const two = join(folder, 'assets', 'audio', 'b.wav');
    writeFileSync(one, 'audio');
    writeFileSync(two, 'audio');
    const sample = join(folder, 'sample.wav');
    writeFileSync(sample, 'sample');
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'assets/audio/a.wav',
      source: one,
      ask: { ability: 'voice', voiceSample: sample },
      deps: {
        text: async (target) => (target.rel === 'assets/audio/a.wav' ? '第一句' : ''),
        speak: async ({ out }) => { writeFileSync(out, tinyWav()); return out; },
        fit: async (spoken, out) => { copyFileSync(spoken, out); },
      },
      targets: [{ rel: 'assets/audio/a.wav', source: one }, { rel: 'assets/audio/b.wav', source: two }],
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'error');
    assert.equal(task?.errorCode, 'bad-request');
    assert.match(String(task?.error), /第 2 条（assets\/audio\/b\.wav）/);
    assert.match(String(task?.error), /没有转写出来的文字/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('批量换音色：每条念自己的台词（没有真引擎，也没有真 ffmpeg）', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-batch-voice-'));
  try {
    mkdirSync(join(folder, 'assets', 'audio'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'a.wav');
    const two = join(folder, 'assets', 'audio', 'b.wav');
    writeFileSync(one, 'audio');
    writeFileSync(two, 'audio');
    const sample = join(folder, 'sample.wav');
    writeFileSync(sample, 'sample');
    /** @type {string[]} */
    const said = [];
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'assets/audio/a.wav',
      source: one,
      ask: { ability: 'voice', voiceSample: sample },
      deps: {
        text: async (target) => (target.rel === 'assets/audio/a.wav' ? '第一句' : '第二句'),
        speak: async ({ text, out }) => { said.push(text); writeFileSync(out, tinyWav()); return out; },
        fit: async (spoken, out) => { copyFileSync(spoken, out); },
      },
      targets: [{ rel: 'assets/audio/a.wav', source: one }, { rel: 'assets/audio/b.wav', source: two }],
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'done');
    /* 每条念的是自己转写里的那句 */
    assert.deepEqual(said, ['第一句', '第二句']);
    const results = task?.results ?? [];
    assert.equal(results.length, 2);
    assert.equal(results[0].rel, 'assets/audio/a 2.wav');
    assert.equal(results[1].rel, 'assets/audio/b 2.wav');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('批量换音色：人改过的字优先于转写（改的那份就是它这次要念的）', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-batch-edited-'));
  try {
    mkdirSync(join(folder, 'assets', 'audio'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'a.wav');
    const two = join(folder, 'assets', 'audio', 'b.wav');
    writeFileSync(one, 'audio');
    writeFileSync(two, 'audio');
    const sample = join(folder, 'sample.wav');
    writeFileSync(sample, 'sample');
    /** @type {string[]} */
    const said = [];
    /** @type {string[]} */
    const askedFor = [];
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'assets/audio/a.wav',
      source: one,
      ask: { ability: 'voice', voiceSample: sample },
      deps: {
        /* 转写里有话，但人改过的那份该先被念 */
        text: async (target) => { askedFor.push(target.rel); return target.rel === 'assets/audio/a.wav' ? '转写里的第一句' : '转写里的第二句'; },
        speak: async ({ text, out }) => { said.push(text); writeFileSync(out, tinyWav()); return out; },
        fit: async (spoken, out) => { copyFileSync(spoken, out); },
      },
      targets: [
        { rel: 'assets/audio/a.wav', source: one, text: '改过的第一句' },
        { rel: 'assets/audio/b.wav', source: two, text: '改过的第二句' },
      ],
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'done');
    assert.deepEqual(said, ['改过的第一句', '改过的第二句']);
    /* 有自己的字就不用去问转写了 */
    assert.deepEqual(askedFor, []);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('单条换音色：还是调用方给的台词，不去问转写', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-one-voice-'));
  try {
    mkdirSync(join(folder, 'assets', 'audio'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'a.wav');
    writeFileSync(one, 'audio');
    const sample = join(folder, 'sample.wav');
    writeFileSync(sample, 'sample');
    /** @type {string[]} */
    const said = [];
    let asked = 0;
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'assets/audio/a.wav',
      source: one,
      ask: { ability: 'voice', text: '我自己写的台词', voiceSample: sample },
      deps: {
        text: async () => { asked += 1; return '转写里的台词'; },
        speak: async ({ text, out }) => { said.push(text); writeFileSync(out, tinyWav()); return out; },
        fit: async (spoken, out) => { copyFileSync(spoken, out); },
      },
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'done');
    assert.equal(asked, 0);
    assert.deepEqual(said, ['我自己写的台词']);
    /* 单条时 results 里就是那一条 */
    assert.equal((task?.results ?? []).length, 1);
    assert.deepEqual(task?.result, task?.results?.[0]);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('换音色的目标有三种：样本、一句描述、Breeze 预设', () => {
  /* 样本（老样子） */
  const sample = readAsk({ ability: 'voice', text: '你好', voiceSample: 'a.wav' });
  assert.equal(sample.voiceSource, 'sample');
  assert.equal(sample.voiceSample, 'a.wav');

  /* 描述式：没有参考音频，也不是克隆 */
  const design = readAsk({ ability: 'voice', text: '你好', instruction: '年轻女性，温柔' });
  assert.equal(design.voiceSource, 'design');
  assert.equal(design.instruction, '年轻女性，温柔');
  assert.equal('voiceSample' in design, false);

  /* Breeze 预设（带不带的 'preset:' 都认） */
  const preset = readAsk({ ability: 'voice', text: '你好', presetId: 'preset:abc' });
  assert.equal(preset.voiceSource, 'preset');
  assert.equal(preset.presetId, 'abc');

  /* 一个都没有：说清有哪几种 */
  assert.throws(
    () => readAsk({ ability: 'voice', text: '你好' }),
    (e) => e?.code === 'bad-request' && /没有选目标音色/.test(String(e?.message ?? '')),
  );
  /* 编号不像样 */
  assert.throws(() => readAsk({ ability: 'voice', text: '你好', presetId: 'a b/c' }), (e) => e?.code === 'bad-request');
});

test('描述式音色的引导强度：默认是 1（引擎的默认值），4 会出「电话音」', () => {
  /* 默认 1：不是 4 —— 实测 4.0 时基频有 37% 的帧冲到 400 Hz 以上，能量全挤在
     300–3400 Hz 的电话频带里，听上去像隔着电话说话。1.0 是 VoiceLab 自己的默认值。 */
  const design = readAsk({ ability: 'voice', text: '你好', instruction: '年轻女性，温柔' });
  assert.equal(design.cfgScale, CFG_DEFAULT);
  assert.equal(design.cfgScale, 1);

  /* 预设那一档也吃这一档（预设 + 语气 = 导戏） */
  const preset = readAsk({ ability: 'voice', text: '你好', presetId: 'preset:abc' });
  assert.equal(preset.cfgScale, CFG_DEFAULT);

  /* 克隆那一档不吃：VoiceLab 对克隆固定 1.0，多给也没用 */
  const sample = readAsk({ ability: 'voice', text: '你好', voiceSample: 'a.wav' });
  assert.equal('cfgScale' in sample, false);

  /* 说了要用多强就照着说 */
  assert.equal(readAsk({ ability: 'voice', text: '你好', instruction: '女声', cfgScale: 2 }).cfgScale, 2);
  assert.equal(readAsk({ ability: 'voice', text: '你好', instruction: '女声', cfgScale: 2.46 }).cfgScale, 2.5);

  /* 越界说清范围 */
  assert.throws(() => readAsk({ ability: 'voice', text: '你好', instruction: '女声', cfgScale: 9 }), (e) => e?.code === 'bad-request');
  assert.throws(() => readAsk({ ability: 'voice', text: '你好', instruction: '女声', cfgScale: 0 }), (e) => e?.code === 'bad-request');
  assert.throws(() => readAsk({ ability: 'voice', text: '你好', instruction: '女声', cfgScale: 'x' }), (e) => e?.code === 'bad-request');
});

test('变声：目标只能是一段真实人声，强度默认 0.7', () => {
  /* 变声不要文字：这一段录音原样送进去，原来的语气、节奏都留着 */
  const ask = readAsk({ ability: 'convert', voiceSample: 'a.wav' });
  assert.equal(ask.voiceSource, 'sample');
  assert.equal(ask.voiceSample, 'a.wav');
  assert.equal(ask.strength, STRENGTH_DEFAULT);
  assert.equal(ask.strength, 0.7);
  assert.equal('text' in ask, false);

  /* 没有目标：说清要一段真实的人声样本 */
  assert.throws(
    () => readAsk({ ability: 'convert' }),
    (e) => e?.code === 'bad-request' && /目标音色/.test(String(e?.message ?? '')),
  );
  /* 一句描述做不到：变声要的是音色本身，不是「像谁」的说法 */
  assert.throws(() => readAsk({ ability: 'convert', instruction: '年轻女性' }), (e) => e?.code === 'bad-request');

  /* 说了要多强就多强 */
  assert.equal(readAsk({ ability: 'convert', voiceSample: 'a.wav', strength: 0.9 }).strength, 0.9);
  assert.equal(readAsk({ ability: 'convert', voiceSample: 'a.wav', strength: 0.86 }).strength, 0.86);

  /* 越界说清范围 */
  assert.throws(() => readAsk({ ability: 'convert', voiceSample: 'a.wav', strength: STRENGTH_MAX + 0.1 }), (e) => e?.code === 'bad-request');
  assert.throws(() => readAsk({ ability: 'convert', voiceSample: 'a.wav', strength: STRENGTH_MIN - 0.1 }), (e) => e?.code === 'bad-request');
  assert.throws(() => readAsk({ ability: 'convert', voiceSample: 'a.wav', strength: 'x' }), (e) => e?.code === 'bad-request');
});

test('变声：这一段录音原样送进引擎，强度也照着说的走', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-convert-'));
  try {
    mkdirSync(join(folder, 'assets', 'audio'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'a.wav');
    writeFileSync(one, 'audio');
    const target = join(folder, 'assets', 'audio', 'b.wav');
    writeFileSync(target, 'audio');
    /** @type {any[]} */
    const asked = [];
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'assets/audio/a.wav',
      source: one,
      ask: readAsk({ ability: 'convert', voiceSample: target, strength: 0.8 }),
      deps: {
        convert: async (given) => {
          asked.push(given);
          writeFileSync(given.out, tinyWav());
          return given.out;
        },
      },
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'done');
    /* 引擎收到的是这段录音本身（不是文字）与目标样本 */
    assert.equal(asked[0].source, one);
    assert.equal(asked[0].target, target);
    assert.equal(asked[0].strength, 0.8);
    /* 没有台词：变声不是「再念一遍」 */
    assert.equal('text' in asked[0], false);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('台词与描述各走各的上限：台词 5000 字，描述 400 字', () => {
  assert.equal(readAsk({ ability: 'voice', text: 'x'.repeat(6000), voiceSample: 'a.wav' }).text.length, 5000);
  assert.equal(readAsk({ ability: 'voice', text: '你好', instruction: 'x'.repeat(400) }).instruction.length, 400);
  assert.throws(() => readAsk({ ability: 'voice', text: '你好', instruction: 'x'.repeat(401) }), (e) => e?.code === 'bad-request');
  /* 描述与语气最后合成 VoiceLab 的一条指令：它最多收 500 个字，超了这里就说清 */
  assert.throws(
    () => readAsk({ ability: 'voice', text: '你好', instruction: 'x'.repeat(400), emotion: 'y'.repeat(200) }),
    (e) => e?.code === 'bad-request',
  );
});

test('描述式音色：引擎收到的是那句话，没有样本；做出来的那段正好是这一段', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-design-'));
  try {
    mkdirSync(join(folder, 'assets', 'audio'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'a.wav');
    writeFileSync(one, 'audio');
    /** @type {any[]} */
    const asked = [];
    let want = 0;
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'assets/audio/a.wav',
      source: one,
      ask: { ability: 'voice', text: '念这句', instruction: '年轻女性，温柔' },
      deps: {
        speak: async (given) => { asked.push(given); writeFileSync(given.out, tinyWav()); return given.out; },
        fit: async (spoken, out, seconds) => { want = seconds; copyFileSync(spoken, out); },
      },
      targets: [{ rel: 'assets/audio/a.wav', source: one, segment: { in: 1.5, len: 3.25 } }],
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'done');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].instruction, '年轻女性，温柔');
    assert.equal(asked[0].sample, '', '描述式不要样本');
    assert.equal(want, 3.25, '对齐到这一段的长度（不是整段源文件）');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('描述式音色的引导强度一路到引擎（默认 1，不给就是引擎的默认值）', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-cfg-'));
  try {
    mkdirSync(join(folder, 'assets', 'audio'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'a.wav');
    writeFileSync(one, 'audio');
    /** @type {any[]} */
    const asked = [];
    const run = async (ask) => {
      const taskId = startVoiceTransform({
        project: folder,
        rel: 'assets/audio/a.wav',
        source: one,
        ask,
        deps: {
          speak: async (given) => { asked.push(given); writeFileSync(given.out, tinyWav()); return given.out; },
          fit: async (spoken, out) => { copyFileSync(spoken, out); },
        },
      });
      const task = await untilDone(taskId);
      assert.equal(task?.state, 'done');
    };

    /* 走 readAsk 的默认：1 —— 不是 4（4 会把声音推成「电话音」） */
    await run(readAsk({ ability: 'voice', text: '念这句', instruction: '年轻女性，温柔' }));
    assert.equal(asked[0].cfgScale, 1, '引擎收到的是 1');

    /* 说了要 2 就是 2 */
    await run(readAsk({ ability: 'voice', text: '念这句', instruction: '年轻女性，温柔', cfgScale: 2 }));
    assert.equal(asked[1].cfgScale, 2);

    /* 克隆那一档不给：VoiceLab 对克隆固定 1.0 */
    await run(readAsk({ ability: 'voice', text: '念这句', voiceSample: one }));
    assert.equal('cfgScale' in asked[2], false, '克隆不给引导强度');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('没有能说话的声音引擎：描述式音色说清要装 Breeze TTS 2', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vt-no-engine-'));
  try {
    mkdirSync(join(folder, 'assets', 'audio'), { recursive: true });
    const one = join(folder, 'assets', 'audio', 'a.wav');
    writeFileSync(one, 'audio');
    const taskId = startVoiceTransform({
      project: folder,
      rel: 'assets/audio/a.wav',
      source: one,
      ask: { ability: 'voice', text: '念这句', instruction: '年轻女性，温柔' },
      deps: {},
    });
    const task = await untilDone(taskId);
    assert.equal(task?.state, 'error');
    assert.equal(task?.errorCode, 'runtime-missing');
    assert.match(String(task?.error), /Breeze TTS 2/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
