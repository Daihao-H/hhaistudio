// @ts-check
/**
 * Local services as a provider: transcripts (asr) by Whisper, backgrounds taken out of pictures (cutout) by BiRefNet,
 * sound effects and music by audio.cpp's engine, and speech and voices by whichever engine on this computer can make
 * them (src/local-engines.mjs), run on this computer, free and offline. It takes no key: it is connected while one
 * of its models is installed and on (Settings → Services → Local services; src/local-models.mjs), and makes only the
 * kinds it has such a model of, with those models. Each run is a process of its own (src/local-run.mjs).
 *
 * The speech and voice kinds are not the library's models: they are the engines that are on this computer (a voice
 * model is its weights here, or a service of its own), so they are asked about afresh whenever the providers are
 * refreshed.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelEntry, modelOn, modelReady } from '../../../src/local-models.mjs';
import { voiceModels } from '../../../src/local-engines.mjs';
import { saveVoice, voiceSamplePath } from '../../../src/local-voices.mjs';
import { ffmpeg } from '../../../src/shared.mjs';
import { familyOf } from '../sfx-weights.mjs';
import { landing, madePicture, needed, number, round, wavSeconds } from './common.mjs';

/** @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').Verb} Verb */

const NAME = 'Local services';
/** Every model it could run, by kind, the default first. */
const ALL = /** @type {Partial<Record<Verb, { id: string, name: string }[]>>} */ ({
  asr: [{ id: 'whisper-small', name: 'Whisper Small' }, { id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo' }],
  cutout: [{ id: 'birefnet-lite', name: 'BiRefNet Lite' }],
  music: [{ id: 'ace-step-1.5-turbo', name: 'ACE-Step 1.5 Turbo' }],
  sfx: [{ id: 'stable-audio-3-small-sfx', name: 'Stable Audio 3 Small' }],
});

/** The engines that speak and clone voices on this computer, as they were found last time (refresh() asks again). */
let voices = /** @type {{ id: string, name: string, kinds: string[], available: boolean }[]} */ ([]);

/** The models installed and on, by kind, and the voice engines that can run here. */
function usable() {
  /** @type {Record<string, { id: string, name: string }[]>} */
  const models = Object.fromEntries(Object.entries(ALL).map(([verb, list]) => [verb, (list ?? []).filter((m) => {
    const entry = modelEntry(m.id);
    return entry && modelReady(entry) && modelOn(entry);
  })]));
  const ready = voices.filter((v) => v.available);
  models.tts = ready.filter((v) => v.kinds.includes('tts')).map((v) => ({ id: v.id, name: v.name }));
  models.clon = ready.filter((v) => v.kinds.includes('clon')).map((v) => ({ id: v.id, name: v.name }));
  return models;
}

/** The kinds with a model. @param {Partial<Record<Verb, unknown[]>>} models */
const kinds = (models) => /** @type {Verb[]} */ (Object.keys(models).filter((verb) => (models[/** @type {Verb} */ (verb)] ?? []).length > 0));

const RUN = fileURLToPath(new URL('../../../src/local-run.mjs', import.meta.url));

/** A model run (local-run.mjs), stopped with `signal`; what it printed, or a sentence saying why it failed. */
function runLocal(/** @type {string[]} */ args, /** @type {AbortSignal} */ signal) {
  return new Promise((done, fail) => {
    execFile(process.execPath, [RUN, ...args], { signal, maxBuffer: 64 << 20, windowsHide: true }, (e, stdout) => {
      const line = String(stdout).trim().split('\n').at(-1) ?? '';
      let out = null;
      try { out = JSON.parse(line); } catch { /* it died before it said */ }
      if (out && !out.error) done(out);
      else fail(new Error(out?.error ?? (signal.aborted ? 'stopped' : `the model stopped: ${e?.message ?? 'no answer'}`)));
    });
  });
}

/** @type {Provider} */
export default {
  id: 'local',
  name: NAME,
  env: '',
  keysUrl: '',
  billingUrl: '',
  /* the kinds it has a model of now (refresh), and those models */
  verbs: kinds(usable()),
  models: usable(),
  ready: () => kinds(usable()).length > 0,
  refresh: async function () {
    /* the voice engines are asked about every time: they come and go with the computer, not with the library */
    voices = await voiceModels();
    this.models = usable();
    this.verbs = kinds(this.models);
  },
  async run(verb, args, ctx) {
    /* 文件夹模型（scan: 前缀，v04 §4.4.3）：不在本机模型清单里，解析成伪模型直接用 —— 权重路径已由 generateRoute 验过 */
    const scanPath = typeof ctx.model === 'string' && ctx.model.startsWith('scan:')
      ? decodeURIComponent(ctx.model.slice('scan:'.length)) : null;
    const models = usable()[verb] ?? [];
    const model = models.find((m) => m.id === ctx.model)
      ?? (scanPath ? { id: /** @type {string} */ (ctx.model), name: basename(scanPath, extname(scanPath)) } : models[0]);
    if (!model) throw new Error(`No local model for ${verb} is installed and on: install one in Studio (Settings → Services → Local services).`);
    const tmp = await mkdtemp(join(tmpdir(), 'openfilm-local-'));
    try {
      if (verb === 'asr') {
        const src = needed(args, 'src');
        const samples = join(tmp, 'speech.f32');
        ctx.say(`Transcribing on this computer with ${model.name}…`);
        await ffmpeg(['-i', join(ctx.root, src), '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', samples], { what: 'reading the speech' }).done;
        const seconds = (await readFile(samples)).length / 4 / 16000;
        const { text, words } = /** @type {{ text: string, words: { token: string, start: number, end: number }[] }} */ (await runLocal(['asr', model.id, samples], ctx.signal));
        return {
          files: [],
          index: [{ src, dur: round(seconds), text, words, transcribed: true }],
          receipt: { provider: 'local', model: model.id, src, text, words: words.length },
        };
      }
      if (verb === 'cutout') {
        const src = needed(args, 'src');
        const path = landing('image', args.out, 'png');
        const out = join(tmp, 'cutout.png');
        ctx.say(`Taking the background out on this computer with ${model.name}…`);
        const { kept } = /** @type {{ kept: number }} */ (await runLocal(['cutout', model.id, join(ctx.root, src), out], ctx.signal));
        const made = madePicture({ path, bytes: new Uint8Array(await readFile(out)), prompt: '', provider: 'local', model: model.id,
          notes: kept < 0.01 ? ['Almost nothing was kept: the model found no one thing the picture is of.'] : [] });
        return { ...made, index: made.index.map((row) => ({ ...row, from: { mode: 'cutout', src, provider: 'local', model: model.id } })) };
      }
      if (verb === 'sfx' || verb === 'music') {
        const prompt = needed(args, 'prompt');
        const sec = number(args.sec);
        const path = landing(verb === 'sfx' ? 'audio/sfx' : 'audio/music', args.out, 'wav');
        const out = join(tmp, `${verb}.wav`);
        ctx.say(`Generating ${verb === 'sfx' ? 'a sound effect' : 'music'} on this computer with ${model.name}…`);
        /* what the engine takes beyond the prompt: the words to sing, a style, a seed, how many steps (src/local-run.mjs) */
        const extra = { lyrics: args.lyrics, style: args.style, seed: args.seed, steps: args.steps };
        /* 文件夹模型（v04）：家族与权重路径直接指定 —— 引擎本来就吃绝对权重路径，不再走权重链发现 */
        if (scanPath) {
          extra.family = familyOf(scanPath);
          extra.weights = scanPath;
        }
        /* 复刻/续写/转风格：产品层说的是 mode 与「源音频」，这里把它翻成引擎的 route 与音频角色 ——
           角色是产品概念（这是源、这是要跟的风格），引擎的 flag 名由 src/local-audio.mjs 管。 */
        const mode = String(args.mode ?? '').trim();
        const source = String(args.source ?? '').trim();
        /* 复刻/续写/转风格没有参考音频时，在这里就说清，而不是让引擎开跑之后才失败——
           那样用户收到的会是引擎日志全文（含 CUDA 加载行），而不是一句「去选参考音频」。 */
        if (mode && mode !== 'generate' && !source) {
          throw new Error(`复刻 / 续写 / 转风格需要一段参考音频：先在素材库选一段（或上传一个），再点生成。（--mode ${mode} 缺 --source）`);
        }
        if (mode && mode !== 'generate') extra.mode = mode;
        if (source) extra.refs = [{ role: 'source_audio', file: join(ctx.root, source) }];
        const more = Object.values(extra).some((v) => v !== undefined) ? [JSON.stringify(extra)] : [];
        await runLocal([verb, model.id, prompt, sec === null ? '' : String(sec), out, ...more], ctx.signal);
        const bytes = new Uint8Array(await readFile(out));
        /* what it plays is what the file says, not what was asked for */
        const dur = wavSeconds(bytes) ?? (sec === null ? null : round(sec));
        return {
          files: [{ path, bytes }],
          index: [{ src: path, kind: 'audio', ...(dur === null ? {} : { dur }), from: { mode: 'generate', prompt, provider: 'local', model: model.id } }],
          receipt: { provider: 'local', model: model.id, src: path, dur, prompt, bytes: bytes.length },
        };
      }
      if (verb === 'tts') {
        const said = needed(args, 'text');
        const voice = String(args.voice ?? '').trim();
        const path = landing('audio/vo', args.out, 'wav');
        const out = join(tmp, 'speech.wav');
        /* the voice: one of the person's own (the voice library), or a recording in the project */
        const own = voiceSamplePath(voice);
        const sample = own ?? join(ctx.root, voice);
        if (!existsSync(sample)) throw new Error(`这个音色不在本机：${voice} 既不是音色库里的音色，也不是项目里的录音。`);
        ctx.say(`Speaking on this computer with ${model.name}…`);
        await runLocal(['tts', model.id, said, out, JSON.stringify({ voice: sample })], ctx.signal);
        const bytes = new Uint8Array(await readFile(out));
        const dur = wavSeconds(bytes);
        return {
          files: [{ path, bytes }],
          index: [{ src: path, kind: 'audio', ...(dur === null ? {} : { dur }), text: said, voice, from: { mode: 'synth', text: said, voice, provider: 'local', model: model.id } }],
          receipt: { provider: 'local', model: model.id, src: path, dur, text: said, voice, bytes: bytes.length },
        };
      }
      if (verb === 'clon') {
        const src = needed(args, 'voice');
        const path = landing('audio/voices', args.out, 'wav');
        const out = join(tmp, 'sample.wav');
        ctx.say(`Making a voice on this computer with ${model.name}…`);
        /* the sample is read as a plain recording: the engine takes a file, and the library keeps one copy of it */
        await ffmpeg(['-i', join(ctx.root, src), '-vn', '-ac', '1', '-ar', '16000', out], { what: 'reading the sample' }).done;
        const sample = await readFile(out);
        const dur = wavSeconds(sample);
        const made = /** @type {{ path: string, bytes: number, engine: string, model: string }} */ (await runLocal(['clon', model.id, out, join(tmp, 'profile.bin')], ctx.signal));
        /* what the engine made of the sample, when it makes one (a service that keeps none has none) */
        const profile = made.path === out ? null : { name: 'profile.bin', bytes: await readFile(made.path) };
        const voice = await saveVoice({
          name: String(args.name ?? '').trim() || path,
          sample,
          seconds: dur ?? 0,
          engine: made.engine,
          model: model.id,
          profile,
        });
        return {
          files: [{ path, bytes: new Uint8Array(sample) }],
          index: [{ src: path, kind: 'audio', ...(dur === null ? {} : { dur }), from: { mode: 'clone', src, provider: 'local', model: model.id } }],
          receipt: { provider: 'local', model: model.id, src: path, dur, voice: voice.id, voiceName: voice.name, engine: made.engine, bytes: sample.length },
        };
      }
      throw new Error(`${NAME} does not do ${verb}.`);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  },
};
