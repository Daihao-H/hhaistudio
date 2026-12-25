// @ts-check
/**
 * 声音转化 API 的契约（studio/server/voice-transform.mjs）：台词从素材旁的转写文件来（没有不是错），预设跟着工程走，
 * 批量一次做多条。
 *
 * 这里钉的是**前端要用的那几件事**：每个路由的请求与响应的形状、什么被拒绝、拒绝时说的话。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cancelVoiceTransform, voiceTransformTask } from '../../src/voice-transform.mjs';
import { voiceTransformRoute } from './voice-transform.mjs';

/** ffmpeg 在不在：造真的 wav 与量时长都要它 */
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/**
 * 一段真的声音（1 秒的正弦）：时长对齐那一步要真的量它，假文件量不出来。
 * @param {string} at @param {number} [seconds]
 */
const realWav = (at, seconds = 1) => {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-ac', '1', '-ar', '44100', at]);
};

/** 一个工程：assets/audio 里有一段声音（真的 wav，够路由与时长对齐用）。 */
const makeProject = () => {
  const root = mkdtempSync(join(tmpdir(), 'vt-api-'));
  mkdirSync(join(root, 'assets', 'audio'), { recursive: true });
  if (hasFfmpeg) {
    realWav(join(root, 'assets', 'audio', 'clip.wav'));
  } else {
    writeFileSync(join(root, 'assets', 'audio', 'clip.wav'), 'not really a wav, but a file');
  }
  return root;
};

/**
 * 调一次路由：自造的请求与答复。
 * @param {string} method @param {string[]} parts @param {{ body?: unknown, query?: Record<string, string>, over?: Record<string, unknown> }} [asked]
 */
const call = async (method, parts, asked = {}) => {
  let status = 0;
  /** @type {unknown} */
  let payload = null;
  const res = {
    writeHead: (code) => { status = code; },
    end: (text) => { payload = text ? JSON.parse(text) : null; },
    once: () => {},
    on: () => {},
  };
  const query = asked.query
    ? `?${Object.entries(asked.query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`
    : '';
  const req = {
    method,
    url: `/api/voice-transform/${parts.join('/')}${query}`,
    headers: {},
    once: () => {},
    on: () => {},
    async *[Symbol.asyncIterator]() {
      if (asked.body !== undefined) yield Buffer.from(JSON.stringify(asked.body));
    },
  };
  try {
    await voiceTransformRoute(req, res, parts, /** @type {any} */ (asked.over ?? {}));
  } catch (e) {
    return { status: e?.status ?? 500, body: e?.extra ?? {}, error: e?.message };
  }
  return { status, body: payload };
};

/**
 * 一次只跑一个声音转化（这是服务端的规矩，第二个来的是 409 busy）。等前一个做完再开始。
 */
const startWhenFree = async (body, over) => {
  let said = await call('POST', ['start'], { body, over });
  for (let i = 0; i < 40 && said.status === 409; i += 1) {
    await new Promise((done) => setTimeout(done, 100));
    said = await call('POST', ['start'], { body, over });
  }
  return said;
};

test('the words of a clip come from the transcript beside it; no transcript is not an error', async () => {
  const root = makeProject();
  try {
    writeFileSync(join(root, 'assets', 'audio', 'clip.vtt'), [
      'WEBVTT', '',
      '00:00:00.000 --> 00:00:01.500',
      '你好，世界', '',
      '00:00:01.500 --> 00:00:03.000',
      '这是第二句', '',
    ].join('\n'));
    const said = await call('GET', ['transcript'], { query: { project: root, rel: 'assets/audio/clip.wav' } });
    assert.equal(said.status, 200);
    assert.equal(said.body.text, '你好，世界这是第二句', '中日韩之间不加空格');

    /* 素材还在、但没有转写：空串，不是错 */
    writeFileSync(join(root, 'assets', 'audio', 'other.wav'), 'x');
    const none = await call('GET', ['transcript'], { query: { project: root, rel: 'assets/audio/other.wav' } });
    assert.equal(none.status, 200);
    assert.equal(none.body.text, '');

    /* 素材不在工程里：拒 */
    const away = await call('GET', ['transcript'], { query: { project: root, rel: '../outside.wav' } });
    assert.equal(away.status, 400);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a project's presets are kept beside it, and they come and go whole", async () => {
  const root = makeProject();
  try {
    const none = await call('GET', ['presets'], { query: { project: root } });
    assert.equal(none.status, 200);
    assert.deepEqual(none.body.presets, []);

    const made = await call('POST', ['presets'], {
      body: { project: root, name: '低沉一点', ability: 'pitch', params: { semitones: -2 } },
    });
    assert.equal(made.status, 200);
    assert.equal(made.body.preset.name, '低沉一点');
    assert.deepEqual(made.body.preset.params, { semitones: -2 });

    const kept = await call('GET', ['presets'], { query: { project: root } });
    assert.equal(kept.body.presets.length, 1);
    assert.equal(kept.body.presets[0].ability, 'pitch');

    /* 预设就在工程自己的文件夹里 */
    const onDisk = JSON.parse(readFileSync(join(root, '.film', 'voice-presets.json'), 'utf8'));
    assert.equal(onDisk.version, 1);
    assert.equal(onDisk.items.length, 1);

    const gone = await call('DELETE', ['presets', made.body.preset.id], { body: { project: root } });
    assert.equal(gone.status, 200);
    assert.equal(gone.body.ok, true);
    const after = await call('GET', ['presets'], { query: { project: root } });
    assert.deepEqual(after.body.presets, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a preset without a name, or with a number out of range, says what to do', async () => {
  const root = makeProject();
  try {
    const nameless = await call('POST', ['presets'], { body: { project: root, ability: 'pitch', params: { semitones: 2 } } });
    assert.equal(nameless.status, 400);
    assert.equal(nameless.body.code, 'bad-request');
    assert.ok(nameless.body.action, '说了下一步做什么');

    const far = await call('POST', ['presets'], { body: { project: root, name: '太远', ability: 'pitch', params: { semitones: 40 } } });
    assert.equal(far.status, 400);

    const what = await call('POST', ['presets'], { body: { project: root, name: '没有做法', ability: 'sing', params: {} } });
    assert.equal(what.status, 400);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('several clips at once: the answer is one result each, and a clip out of the project is refused', async () => {
  const root = makeProject();
  try {
    writeFileSync(join(root, 'assets', 'audio', 'two.wav'), 'x');
    /* 没有给要处理的音频 */
    const empty = await call('POST', ['start'], { body: { project: root, targets: [], ability: 'loudness' } });
    assert.equal(empty.status, 400);

    /* 素材不在工程里 */
    const away = await call('POST', ['start'], { body: { project: root, targets: [{ rel: '../outside.wav' }], ability: 'loudness' } });
    assert.equal(away.status, 400);

    /* 工程路径不是绝对的 */
    const relative = await call('POST', ['start'], { body: { project: 'assets', rel: 'assets/audio/clip.wav', ability: 'loudness' } });
    assert.equal(relative.status, 400);

    /* 每条带自己的台词：请求认了，任务起得来（台词怎么用，见 src/voice-transform.test.mjs 的批量换音色那几条） */
    writeFileSync(join(root, 'assets', 'audio', 'voice.wav'), 'x');
    if (hasFfmpeg) realWav(join(root, 'assets', 'audio', 'two.wav'), 1.2);
    /* 说话的引擎换成替身：真的引擎要读 6 GB 权重才出声，测试不付这个钱 */
    /** @type {{ text: string, sample: string, out: string }[]} */
    const spoken = [];
    const said = await call('POST', ['start'], {
      body: {
        project: root,
        targets: [{ rel: 'assets/audio/clip.wav', text: '第一句' }, { rel: 'assets/audio/two.wav', text: '第二句' }],
        ability: 'voice',
        voiceSample: 'assets/audio/voice.wav',
      },
      over: {
        speak: async (asked) => {
          spoken.push(asked);
          if (hasFfmpeg) realWav(asked.out, 1);
          else writeFileSync(asked.out, 'RIFF....WAVE');
          return asked.out;
        },
      },
    });
    assert.equal(said.status, 200);
    assert.ok(said.body.taskId);
    /* 两条各自念各自的那句（没有 ffmpeg 时时长对齐做不了，第二条轮不到，就只查第一条） */
    const wanted = hasFfmpeg ? 2 : 1;
    for (let i = 0; i < 40 && spoken.length < wanted; i += 1) {
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.deepEqual(spoken.map((one) => one.text), hasFfmpeg ? ['第一句', '第二句'] : ['第一句']);
    assert.ok(spoken.every((one) => one.sample.endsWith('voice.wav')), '两条都念的是那个目标音色');
    /* 这个任务会去找语音引擎：不用等它做完，停掉就好 */
    cancelVoiceTransform(said.body.taskId);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('what the panel is given to draw itself', async () => {
  const options = await call('GET', ['options']);
  assert.equal(options.status, 200);
  assert.deepEqual(options.body.abilities, ['isolate', 'pitch', 'loudness', 'denoise', 'voice', 'convert']);
  assert.equal(options.body.semitoneMin, -12);
  assert.equal(options.body.semitoneMax, 12);
  assert.deepEqual(options.body.denoiseLevels, [6, 12, 20]);
  /* 谁来念换音色：这台机器上有 VoiceLab 就是 Breeze，没有就是 null（用本机装的那些引擎） */
  if (options.body.cloneEngine !== null) {
    assert.equal(typeof options.body.cloneEngine.id, 'string');
    assert.equal(typeof options.body.cloneEngine.name, 'string');
    assert.equal(typeof options.body.cloneEngine.license, 'string');
  }

  const voices = await call('GET', ['voices']);
  assert.equal(voices.status, 200);
  assert.ok(Array.isArray(voices.body.voices));
});

test('变声：这一段录音原样送进引擎，强度照着请求走', async () => {
  const root = makeProject();
  try {
    /** @type {any[]} */
    const converted = [];
    const said = await startWhenFree(
      {
        project: root,
        rel: 'assets/audio/clip.wav',
        ability: 'convert',
        voiceSample: 'assets/audio/clip.wav',
        strength: 0.85,
      },
      {
        convert: async (asked) => {
          converted.push(asked);
          if (hasFfmpeg) realWav(asked.out, 1);
          else writeFileSync(asked.out, 'RIFF....WAVE');
          return asked.out;
        },
      },
    );
    assert.equal(said.status, 200);
    for (let i = 0; i < 40 && converted.length < 1; i += 1) await new Promise((done) => setTimeout(done, 50));
    assert.equal(converted.length, 1);
    /* 送进去的是这段录音本身（不是文字）与目标样本 */
    assert.ok(converted[0].source.endsWith('clip.wav'));
    assert.ok(converted[0].target.endsWith('clip.wav'));
    assert.equal(converted[0].strength, 0.85);
    assert.equal('text' in converted[0], false, '变声不念字');
    cancelVoiceTransform(said.body.taskId);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('变声：没有 Seed-VC 就说清楚，不拿别的引擎凑', async () => {
  const root = makeProject();
  /* 指向一个空的目录：这台机器上装没装 Seed-VC 都不影响这个测试 */
  const home = mkdtempSync(join(tmpdir(), 'vt-seedvc-home-'));
  const empty = mkdtempSync(join(tmpdir(), 'vt-seedvc-empty-'));
  const before = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ seedvcFolder: empty }));
  try {
    const said = await startWhenFree({
      project: root,
      rel: 'assets/audio/clip.wav',
      ability: 'convert',
      voiceSample: 'assets/audio/clip.wav',
    });
    assert.equal(said.status, 200);
    let task = null;
    for (let i = 0; i < 60; i += 1) {
      task = voiceTransformTask(said.body.taskId);
      if (task && task.state !== 'running') break;
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.equal(task?.state, 'error');
    assert.equal(task?.errorCode, 'runtime-missing');
    assert.match(String(task?.error ?? ''), /Seed-VC/);
  } finally {
    if (before === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = before;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(empty, { recursive: true, force: true });
  }
});

test('描述式音色：请求里的那句话到了引擎（不拿样本）', async () => {
  const root = makeProject();
  try {
    /** @type {any[]} */
    const spoken = [];
    const said = await startWhenFree(
      {
        project: root,
        targets: [{ rel: 'assets/audio/clip.wav', text: '第一句', segment: { in: 0, len: 1 } }],
        ability: 'voice',
        text: '第一句',
        instruction: '年轻女性，温柔',
      },
      {
        speak: async (asked) => {
          spoken.push(asked);
          if (hasFfmpeg) realWav(asked.out, 1);
          else writeFileSync(asked.out, 'RIFF....WAVE');
          return asked.out;
        },
      },
    );
    assert.equal(said.status, 200);
    for (let i = 0; i < 40 && spoken.length < 1; i += 1) await new Promise((done) => setTimeout(done, 50));
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].instruction, '年轻女性，温柔');
    assert.equal(spoken[0].sample, '', '描述式不拿样本');
    cancelVoiceTransform(said.body.taskId);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('描述式音色的引导强度到了引擎：默认 1，说的别的就是别的', async () => {
  const root = makeProject();
  try {
    /** @type {any[]} */
    const spoken = [];
    const deps = {
      speak: async (asked) => {
        spoken.push(asked);
        if (hasFfmpeg) realWav(asked.out, 1);
        else writeFileSync(asked.out, 'RIFF....WAVE');
        return asked.out;
      },
    };
    /* 不给：默认 1 —— 不是 4。4 实测会把音高推出去，听上去像隔着电话说话。 */
    const one = await startWhenFree(
      { project: root, targets: [{ rel: 'assets/audio/clip.wav', text: '第一句', segment: { in: 0, len: 1 } }],
        ability: 'voice', text: '第一句', instruction: '年轻女性，温柔' },
      deps,
    );
    assert.equal(one.status, 200);
    for (let i = 0; i < 40 && spoken.length < 1; i += 1) await new Promise((done) => setTimeout(done, 50));
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].cfgScale, 1, '引擎收到的是 1');
    cancelVoiceTransform(one.body.taskId);

    /* 说了要 2 就是 2 */
    const two = await startWhenFree(
      { project: root, targets: [{ rel: 'assets/audio/clip.wav', text: '第二句', segment: { in: 0, len: 1 } }],
        ability: 'voice', text: '第二句', instruction: '年轻女性，温柔', cfgScale: 2 },
      deps,
    );
    assert.equal(two.status, 200);
    for (let i = 0; i < 40 && spoken.length < 2; i += 1) await new Promise((done) => setTimeout(done, 50));
    assert.equal(spoken.length, 2);
    assert.equal(spoken[1].cfgScale, 2);
    cancelVoiceTransform(two.body.taskId);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Breeze 预设：发的是它的编号，样本是空的', async () => {
  const root = makeProject();
  try {
    /** @type {any[]} */
    const pre = [];
    const said = await startWhenFree(
      {
        project: root,
        targets: [{ rel: 'assets/audio/clip.wav', text: '第一句' }],
        ability: 'voice',
        text: '第一句',
        presetId: 'abc',
      },
      {
        speak: async (asked) => {
          pre.push(asked);
          if (hasFfmpeg) realWav(asked.out, 1);
          else writeFileSync(asked.out, 'RIFF....WAVE');
          return asked.out;
        },
      },
    );
    assert.equal(said.status, 200);
    for (let i = 0; i < 40 && pre.length < 1; i += 1) await new Promise((done) => setTimeout(done, 50));
    assert.equal(pre.length, 1);
    assert.equal(pre[0].presetId, 'abc');
    assert.equal(pre[0].sample, '');
    cancelVoiceTransform(said.body.taskId);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('换音色没有目标音色：说清有哪几种', async () => {
  const root = makeProject();
  try {
    const said = await call('POST', ['start'], {
      body: { project: root, rel: 'assets/audio/clip.wav', ability: 'voice', text: '一句' },
    });
    assert.equal(said.status, 400);
    assert.equal(said.body.code, 'bad-request');
    assert.match(String(said.error ?? ''), /音色/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
