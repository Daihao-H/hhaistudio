// @ts-check
/**
 * A Local model run in a process of its own (studio/server/providers/local.mjs), so its memory (a gigabyte or two) is
 * given back when it is done, and the Studio that asked goes on meanwhile. Prints what it made as one line of JSON, or
 * `{ error }`. Everything else — the engine's own words — goes to stderr, so stdout is that line and nothing else.
 *
 *   node src/local-run.mjs asr <model> <samples>          samples: 16 kHz mono 32-bit float, little-endian (ffmpeg f32le)
 *   node src/local-run.mjs cutout <model> <picture> <out.png> [<options.json>]
 *   node src/local-run.mjs sfx <model> <prompt> <seconds> <out.wav> [<options.json>]
 *   node src/local-run.mjs music <model> <prompt> <seconds> <out.wav> [<options.json>]
 *   node src/local-run.mjs tts <model> <text> <out.wav> [<options.json>]
 *   node src/local-run.mjs clon <model> <sample.wav> <out> [<options.json>]
 *
 * `options.json` is `{ lyrics, style, seed, steps, instrumental }` for a sound, and `{ voice, language, emotion, speed, seed }` for
 * speech: what the engine takes beyond the prompt and how long. A folder model (v04) is named in it too: `{ family,
 * weights }` — the family the weights belong to and the weight file itself, both straight from the scan.
 */
import { readFileSync } from 'node:fs';
import { LocalError } from './local-errors.mjs';

/** The family of the weights a listed model runs (audio.cpp's name for it). */
const FAMILY = /** @type {Record<string, string>} */ ({ 'ace-step-1.5-turbo': 'ace_step', 'stable-audio-3-small-sfx': 'stable_audio' });

/** How long a PCM WAV plays, in seconds, or null when it is not one (the same reading as providers/common.mjs wavSeconds). @param {Buffer} b */
function wavSeconds(b) {
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF') return null;
  let rate = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const id = b.toString('ascii', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(at + 16);
    if (id === 'data') {
      const there = b.length - at - 8;
      return rate ? Math.round(((size && size < there ? size : there) / rate) * 1000) / 1000 : null;
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

const [verb, id, ...rest] = process.argv.slice(2);
try {
  if (verb === 'asr') {
    const { transcribe } = await import('./local-asr.mjs');
    const bytes = readFileSync(rest[0]);
    const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.length & ~3)));
    /* progress lines go to stderr, one JSON object each, so stdout stays the one line of the result */
    const onProgress = (pct) => process.stderr.write(`@@progress ${JSON.stringify({ phase: 'analyse', pct })}\n`);
    console.log(JSON.stringify(await transcribe(id, samples, { onProgress })));
  } else if (verb === 'cutout') {
    const { cutout } = await import('./local-cutout.mjs');
    /* options.json: `{ feather }` — how soft the edge is, as a share of the picture's width */
    let extra = {};
    if (rest[2]) { try { extra = JSON.parse(rest[2]) ?? {}; } catch { extra = {}; } }
    /* progress lines go to stderr, one JSON object each, so stdout stays the one line of the result */
    const onProgress = (phase, pct) => process.stderr.write(`@@progress ${JSON.stringify({ phase, pct })}\n`);
    console.log(JSON.stringify(await cutout(id, rest[0], rest[1], { feather: Number(extra.feather) || 0, onProgress })));
  } else if (verb === 'sfx' || verb === 'music') {
    const [prompt, seconds, out, options] = rest;
    /* what the engine takes beyond the prompt: read as given, and no reason to fail over a malformed one */
    let extra = {};
    if (options) { try { extra = JSON.parse(options) ?? {}; } catch { extra = {}; } }
    /* 文件夹模型（v04）：家族由 options.json 里的 family 指定（权重路径在 weights 里）；列表模型仍按 id 查表 */
    const family = (typeof extra.family === 'string' && extra.family) || FAMILY[id];
    if (!family) throw new Error(`no local model called ${id}: there is ${Object.keys(FAMILY).join(', ')}`);
    const { generate } = await import('./local-audio.mjs');
    const made = await generate({ verb, family, prompt, seconds, out, ...extra, say: (line) => process.stderr.write(`${line}\n`) });
    /* what it plays, from the file itself; what was asked for only when the file is not a WAV it can read */
    const asked = Number(seconds);
    const plays = wavSeconds(readFileSync(made.path)) ?? (seconds && Number.isFinite(asked) ? asked : null);
    console.log(JSON.stringify({ path: made.path, seconds: plays }));
  } else if (verb === 'tts' || verb === 'clon') {
    const { speak, cloneVoice } = await import('./local-engines.mjs');
    let extra = {};
    if (rest[2]) { try { extra = JSON.parse(rest[2]) ?? {}; } catch { extra = {}; } }
    /* 文件夹模型（v04 B）：家族与绝对权重路径由 providers/local.mjs 注入 options.json，显式入参优先于全局发现链 */
    const { weights, family, ...voiceExtra } = extra;
    const weightsOpt = typeof weights === 'string' && weights ? { weights } : {};
    const familyOpt = typeof family === 'string' && family ? { family } : {};
    const made = verb === 'tts'
      ? await speak({ model: id, ...weightsOpt, ...familyOpt, text: rest[0], out: rest[1], ...voiceExtra, say: (line) => process.stderr.write(`${line}\n`) })
      : await cloneVoice({ model: id, ...weightsOpt, ...familyOpt, sample: rest[0], out: rest[1], ...voiceExtra, say: (line) => process.stderr.write(`${line}\n`) });
    console.log(JSON.stringify({ path: made.path, bytes: made.bytes, seconds: made.seconds ?? null, engine: made.engine, model: made.model, backend: made.backend ?? null }));
  } else throw new Error(`no such run: ${verb}`);
} catch (e) {
  /* 结构化错误（code/detail）随 stdout 回传，调用方据此分类——不再让含 stopped 的兜底文本被一律误判成 cancelled */
  console.log(JSON.stringify({
    error: e instanceof Error ? e.message : String(e),
    ...(e instanceof LocalError && e.code ? { code: e.code } : {}),
    /* action 也要带：调用方按 code+action 直接回答 424，丢了它页面就只剩一句「出错了」 */
    ...(e instanceof LocalError && e.action ? { action: e.action } : {}),
    ...(e instanceof LocalError && e.detail ? { detail: e.detail } : {}),
  }));
  process.exitCode = 1;
}
