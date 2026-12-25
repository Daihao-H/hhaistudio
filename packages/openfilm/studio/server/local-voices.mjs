// @ts-check
/**
 * The person's own voices, made on this computer: the voice library (src/local-voices.mjs), and the engines that make
 * them (src/local-engines.mjs). Not the voice services' own voices (those are the library's: `/api/library/voices`).
 *
 *   GET    /api/voices        every voice, newest first, with the small waveform of its sample
 *   POST   /api/voices        { name?, reference? | sample?, language?, model?, folder? } → a voice made here
 *   GET    /api/voices/<id>   one voice
 *   GET    /api/voices/<id>/audio   the reference recording itself, as audio/wav (for sample playback)
 *   DELETE /api/voices/<id>   it and its files thrown away
 *
 * A voice is made from a sample of one: a clean voice of the length the sample rules ask for (src/audio-sample.mjs:
 * SAMPLE_RULES — 5 to 60 seconds), read as a plain 16 kHz recording, and kept
 * in the person's own folder (`~/.hhai-studio/voices/`). Which engine made it is the engine's business
 * (src/local-engines.mjs): when none of them can run here, the answer says so in one line, in Chinese, with what to
 * do about it.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, json, readJson } from './http.mjs';
import { BREEZE_ID, breezeCreatePreset, breezeDeletePreset, breezeStatus } from './breeze.mjs';
import { inside } from './files.mjs';
import { answer } from './local-models.mjs';
import { LocalError } from '../../src/local-errors.mjs';
import { logRun } from '../../src/local-log.mjs';
import { checkSample, listVoices, readVoice, removeVoice, SAMPLE_SECONDS, saveVoice, voiceFolder, voiceSamplePath, wavSeconds } from '../../src/local-voices.mjs';
import { ffmpeg } from '../../src/shared.mjs';

/** The engine run in a process of its own (src/local-run.mjs). */
const RUN = fileURLToPath(new URL('../../src/local-run.mjs', import.meta.url));

/**
 * A model run (local-run.mjs), stopped with `signal`; what it printed, or a sentence saying why it failed.
 * @param {string[]} args @param {AbortSignal} signal
 */
function runLocal(args, signal) {
  return new Promise((done, fail) => {
    /* 打包后 process.execPath 是 HHAIStudio.exe 本身：不给 ELECTRON_RUN_AS_NODE 时子进程按 GUI 启动，
       撞上单实例锁（apps/desktop/src/main.mjs）立刻退出，复刻全灭。dev 与 CLI 下 execPath 是真 node，此变量无副作用 */
    execFile(process.execPath, [RUN, ...args], { signal, maxBuffer: 64 << 20, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (e, stdout, stderr) => {
      const line = String(stdout).trim().split('\n').at(-1) ?? '';
      let out = null;
      try { out = JSON.parse(line); } catch { /* it died before it said */ }
      if (out && !out.error) done(out);
      /* local-run 回传的结构化 code/detail 原样带上（与 providers/local.mjs、local-models.mjs 的另两处 runLocal 同口径）：
         只抛文本时，explain 的英文正则认不出中文 LocalError 文案与 ffmpeg 报错，一律贴成 unknown */
      else if (out?.error) {
        fail(new LocalError(out.code ?? 'engine-failed', out.error, typeof out.action === 'string' ? out.action : '', { detail: out.detail ?? '' }));
      } else if (signal.aborted) {
        fail(new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）'));
      } else {
        const said = String(stderr ?? '').trim().split('\n').filter(Boolean).slice(-2).join(' ');
        fail(new LocalError('engine-failed', `引擎没有给出结果：${e?.message ?? '无响应'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: said }));
      }
    });
  });
}

/**
 * One voice, with the small waveform of its sample, so that a page can draw it without opening the audio.
 * @param {string} id
 */
function one(id) {
  const voice = readVoice(id);
  if (!voice) return null;
  /** @type {{ peaks?: number[] }} */
  let wave = {};
  try { wave = JSON.parse(readFileSync(join(voiceFolder(id), 'waveform.json'), 'utf8')); } catch { /* no waveform: the voice is still there */ }
  /* 存下来的是 duration，对外说的是 seconds（src/local-voices.mjs 的 saveVoice 也这么给）——
     两个名字都得在：页面读 seconds，存的文件留 duration。 */
  return { ...voice, seconds: voice.duration ?? null, waveform: wave.peaks ?? [] };
}

/**
 * A Breeze preset for a voice made here, when VoiceLab is already up: its preset list then shows the same voice. Never a
 * reason to fail — speech reads the reference from Studio's own library, and a sidecar that is off simply has no preset.
 * @param {string} name @param {string} audioPath @param {string} [refText]
 * @returns {Promise<string>} the preset id, or '' when there is none
 */
async function presetFor(name, audioPath, refText = '') {
  try {
    /* 只有已经就绪时才顺手存一份：为了一个可选的预设去启动侧车、或等它加载几分钟，会让复刻白等 */
    if (!(await breezeStatus()).ready) return '';
    return (await breezeCreatePreset({ name, audioPath, refText, waitMs: 5000 })).id;
  } catch { return ''; }
}

/**
 * Delete the VoiceLab preset a Breeze voice came with; a sidecar that is off, or a preset already gone, is not a reason
 * to keep the voice here.
 * @param {{ engine?: string | null, params?: Record<string, unknown> }} voice
 */
async function dropPreset(voice) {
  if (voice.engine !== 'breeze') return;
  const preset = typeof voice.params?.preset === 'string' ? voice.params.preset : '';
  if (!preset) return;
  try { await breezeDeletePreset(preset); } catch { /* the voice goes all the same */ }
}

/**
 * The API above.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function voicesRoute(req, res, parts) {
  if (!parts.length && req.method === 'GET') {
    const voices = listVoices().map((v) => one(v.id)).filter((v) => v !== null);
    return json(res, 200, { voices });
  }
  if (!parts.length && req.method === 'POST') return createRoute(req, res);
  const id = decodeURIComponent(parts[0]);
  const voice = readVoice(id);
  if (!voice) throw new HttpError(404, 'no such voice');
  if (parts.length === 1 && req.method === 'GET') return json(res, 200, { voice: one(id) });
  if (parts.length === 2 && parts[1] === 'audio' && req.method === 'GET') {
    const samplePath = voiceSamplePath(id);
    if (!samplePath) throw new HttpError(404, 'voice sample is missing');
    const bytes = await readFile(samplePath);
    res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': String(bytes.length), 'cache-control': 'no-cache' });
    res.end(bytes);
    return;
  }
  if (parts.length === 1 && req.method === 'DELETE') {
    await dropPreset(voice);
    removeVoice(id);
    logRun({ verb: 'clon', ok: true, params: { voice: id }, path: voiceFolder(id) });
    return json(res, 200, { ok: true, id });
  }
  throw new HttpError(404, 'no such thing');
}

/**
 * A voice made here: a sample of one, kept in the person's own library.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res
 */
async function createRoute(req, res) {
  /* 34 MB 的请求体 = base64 之前约 24 MB 的样本：样本本体 24 MB × 4/3 ≈ 32 MB，再算上 data URL 头与
     JSON 外壳就贴着 32 MB 了——按 32 MB 收会在贴近上限的文件上 413（前端放行、服务端拒收的错位）。
     这条路只查样本的秒数（SAMPLE_RULES 的 min/maxSeconds）；SAMPLE_RULES.maxBytes 是给带 probe 的
     那份检查用的（src/audio-sample.mjs），不走这条路的样本在这里由请求体的大小顶着。 */
  const body = /** @type {{ name?: unknown, reference?: unknown, sample?: unknown, language?: unknown, model?: unknown, folder?: unknown, text?: unknown } | null} */ (await readJson(req, 34 << 20));
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const language = typeof body?.language === 'string' ? body.language.trim() : '';
  /* 引擎的 clon 要一句话才能 prepare（MOSS）；没给就让 local-engines 用中性句兜底 */
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const model = typeof body?.model === 'string' ? body.model.trim() : '';
  const reference = typeof body?.reference === 'string' ? body.reference.trim() : '';
  const given = typeof body?.sample === 'string' ? body.sample.trim() : '';
  if (!reference && !given) throw new HttpError(400, `reference or sample: a sample of the voice (${SAMPLE_SECONDS}).`);
  const task = `voice-${Date.now()}`;
  const started = Date.now();
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  const tmp = await mkdtemp(join(tmpdir(), 'openfilm-voice-'));
  try {
    const sample = join(tmp, 'sample.wav');
    if (reference) {
      const root = String(body?.folder ?? '');
      if (!root) throw new HttpError(400, 'folder: the project the recording is in.');
      let at;
      try { at = inside(root, reference); } catch { throw new LocalError('bad-request', '这个文件不在这个项目里。', '给一个项目里的录音文件。'); }
      await ffmpeg(['-i', at, '-vn', '-ac', '1', '-ar', '16000', sample], { what: 'reading the sample', timeoutMs: 60_000 }).done;
    } else {
      const bytes = Buffer.from(given.replace(/^data:[^,]+,/, ''), 'base64');
      if (!bytes.length) throw new LocalError('sample-bad', '这段样本读不出来。', `换一段 ${SAMPLE_SECONDS}、干净的人声样本。`);
      await writeFile(join(tmp, 'raw'), bytes);
      await ffmpeg(['-i', join(tmp, 'raw'), '-vn', '-ac', '1', '-ar', '16000', sample], { what: 'reading the sample', timeoutMs: 60_000 }).done;
    }
    const wav = await readFile(sample);
    const seconds = wavSeconds(wav) ?? 0;
    checkSample(seconds);
    if (model === BREEZE_ID) {
      /* Breeze 是零样本：音色库里的 reference.wav 就是生成时的参考音频，不必先跑一次 clon（也就没有 profile）。
         预设只是让 VoiceLab 的列表里也出现它，失败（含侧车没开）不影响这个音色落库。 */
      const voiceName = name || `voice-${Date.now()}`;
      const preset = await presetFor(voiceName, sample, text);
      const voice = await saveVoice({ name: voiceName, sample: wav, seconds, engine: 'breeze', model: BREEZE_ID, language, preset });
      logRun({ task, verb: 'clon', ok: true, ms: Date.now() - started, engine: 'breeze', model: BREEZE_ID, params: { name: voice.name, seconds, ...(preset ? { preset } : {}) } });
      json(res, 200, { ok: true, voice: one(voice.id) });
      return;
    }
    const made = /** @type {{ path: string, bytes: number, engine: string, model: string }} */ (await runLocal(['clon', model, sample, join(tmp, 'profile.bin'), JSON.stringify({ text })], controller.signal));
    /* what the engine made of the sample, when it makes one (a service that keeps none has none) */
    const profile = made.path === sample ? null : { name: 'profile.bin', bytes: await readFile(made.path) };
    /* saveVoice is async: without the await, `voice` is a promise and voice.id is undefined — the reply would name no
       voice, and the finally below could delete the sample folder while the voice is still being written. */
    const voice = await saveVoice({ name: name || `voice-${Date.now()}`, sample: wav, seconds, engine: made.engine, model: made.model, language, profile });
    logRun({ task, verb: 'clon', ok: true, ms: Date.now() - started, engine: made.engine, model: made.model, params: { name: voice.name, seconds } });
    json(res, 200, { ok: true, voice: one(voice.id) });
  } catch (e) {
    const http = answer(e);
    logRun({ task, verb: 'clon', ok: false, ms: Date.now() - started, code: /** @type {any} */ (http.extra)?.code, error: http.message, params: { name, seconds: 0 } });
    throw http;
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
