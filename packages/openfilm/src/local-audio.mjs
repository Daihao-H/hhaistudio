// @ts-check
/**
 * Sound effects and music made on this computer by audio.cpp's engine (`audiocpp_cli`), a process of its own per file
 * (src/local-run.mjs runs it in another). The weights and the engine are found by src/local-weights.mjs; the backend is
 * what the engine's own files say it is, never the person's to pick.
 *
 *   audiocpp_cli --task gen --family <family> --model <weight.gguf> --backend <cuda|vulkan> --text <prompt>
 *                --duration-seconds <n> --out <out.wav> --out-format pcm16 --metrics [--seed] [--num-inference-steps]
 *
 * Everything the engine says goes to stderr, nothing to stdout: the last lines of stderr are what a failure is told by.
 *
 * **The route is the engine's, not ours.** A route says what the engine does with the audio it is given (`text2music`
 * makes music from words, `cover` makes music that follows an audio it is given). The four product modes of the contract
 * (§4.3) are translated into a route once, here, so that nothing in the business layer has to know an engine's route
 * names — and so that the route can change with the engine instead of with the product.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backendsFor, worthFallback } from './local-backend.mjs';
import { engine, weightFor } from './local-weights.mjs';
import { PLANNING_LYRICS, instrumentalScore, instrumentalStyle } from './yue2-instrumental.mjs';
import { canRunOnServer, runViaAudiocppServer } from './local-audio-server.mjs';

/** Windows crash exits: access violation (0xC0000005) and illegal instruction (0xC000001D, a CPU build whose ISA this machine lacks). */
const CRASH_CODES = new Set([0xC0000005, 0xC000001D]);
/** Windows：进程起不来（缺 DLL）/ 位数不对 —— 这是运行库的事，不是 CPU 指令集。 */
const RUNTIME_CODES = new Set([0xC0000135, 0xC000007B]);
/** The build ships no CPU fallback: a crash means the machine needs a Vulkan card, not another model. */
export const CRASHED = '引擎崩溃：本机 CPU 不支持这个引擎需要的指令集。TTS / 音色复刻需要 Vulkan 显卡，请使用支持 Vulkan 的显卡并更新驱动后重试。';
/** The engine never started: a runtime it needs is not on this computer. */
export const MISSING_RUNTIME = '引擎启动不起来：这台电脑缺它要的运行库（多为 Vulkan 运行库或 VC++ 运行库）。装最新的显卡驱动（自带 Vulkan 运行库）与 VC++ 2015-2022 x64 运行库后重试。';
/** Whether `code` is one of those crashes. @param {number | null} code */
export const isEngineCrash = (code) => code !== null && CRASH_CODES.has(code);
/** Whether the engine never started (a missing DLL or a wrong bitness). @param {number | null} code */
export const isMissingRuntime = (code) => code !== null && RUNTIME_CODES.has(code);
/** `0xC000001D` 这样写，日志与界面上能直接对号。 @param {number | null} code */
const hex = (code) => `0x${((code ?? 0) >>> 0).toString(16).toUpperCase()}`;
/** How much of the engine's error output is kept, its last part. */
const MAX_SAID = 256 * 1024;

/**
 * The four product modes of the contract, and the engine route each one means. `cover` is the route that takes an
 * audio and follows it: cloning a piece of music and restyling one both go that way, and so does continuing one — but
 * continuing keeps the original in front and joins the new part behind it, because the engine has no "carry on from
 * here" of its own (§3.3).
 * @type {Readonly<Record<string, string>>}
 */
export const ROUTES = Object.freeze({
  generate: 'text2music',
  clone: 'cover',
  continue: 'cover',
  style: 'cover',
});

/**
 * The engine's audio roles, and the flag each one is given by. The business layer says which role a file is
 * ("this is the source", "this is the style to follow"), never what the engine calls it.
 * @type {Readonly<Record<string, string>>}
 */
export const ROLE_FLAGS = Object.freeze({
  voice_ref: '--voice-ref',
  source_audio: '--source-audio',
  target_voice: '--target-voice',
  prosody_ref: '--prosody-ref',
  style_ref: '--style-ref',
});

/**
 * @typedef {{
 *   verb?: string,
 *   family: string,
 *   prompt: string,
 *   seconds?: number | string | null,
 *   lyrics?: string | null,
 *   style?: string | null,
 *   seed?: number | string | null,
 *   steps?: number | string | null,
 *   mode?: string | null,
 *   route?: string | null,
 *   instrumental?: boolean | null,
 *   language?: string | null,
 *   guidanceScale?: number | string | null,
 *   temperature?: number | string | null,
 *   topK?: number | string | null,
 *   textChunkSize?: number | string | null,
 *   repaint?: { start?: number, end?: number, mode?: string, strength?: number } | null,
 *   refs?: { role: string, file: string }[] | null,
 *   weights?: string | null,
 *   options?: Record<string, string | number | boolean> | null,
 *   out: string,
 *   signal?: AbortSignal,
 *   say?: (line: string) => void,
 * }} GenerateOptions
 */

/** A number given as text, or null when it is not one. @param {unknown} v */
const num = (v) => {
  if (v === undefined || v === null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The last `n` lines of what the engine said, in one line. @param {string} said @param {number} n */
const lastLines = (said, n) => said.trim().split(/\r?\n/).filter(Boolean).slice(-n).join(' ').slice(0, 600);

/**
 * The engine run to its end, out of the way of this process: its exit status and the last of what it said. Killed with
 * `signal` when it is aborted.
 * @param {string} exe @param {string[]} args @param {AbortSignal | undefined} signal
 * @returns {Promise<{ code: number | null, said: string }>}
 */
function runCli(exe, args, signal) {
  return new Promise((done, fail) => {
    const child = spawn(exe, args, { signal, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (/** @type {string} */ chunk) => { said = `${said}${chunk}`.slice(-MAX_SAID); });
    child.once('error', (e) => fail(signal?.aborted ? (signal.reason ?? new Error('stopped')) : e));
    child.once('close', (code) => done({ code, said }));
  });
}

/**
 * Make one sound: a sound effect (`sfx`), or music (`music`). Resolves with where it landed and how big it is; throws a
 * sentence saying why it did not.
 * @param {GenerateOptions} o
 * @returns {Promise<{ path: string, bytes: number, route: string, backend: string }>}
 */
export async function generate(o) {
  const found = engine();
  if (!found) throw new Error('audiocpp is not on this computer: put HHAI_AUDIOCPP_DIR where its engine is, or install it (它的文件夹里要有 audiocpp_cli.exe).');
  /* 后端以引擎自己报的为准（--version），失败按 cuda → vulkan → cpu 依次退（§3.2-B） */
  const order = await backendsFor(found);
  if (!order.length) throw new Error('audiocpp 没有报告任何可用的后端（cpu / vulkan / cuda）：装了引擎，但它的运行库不完整。');
  /* 显式权重路径（文件夹模型，v04 §4.4.3）：存在就直接喂引擎 —— 引擎本来就吃绝对权重路径，跳过权重链发现 */
  const weight = o.weights && existsSync(o.weights)
    ? { abs: o.weights, rel: '', family: o.family, bytes: 0 }
    : weightFor(o.family);
  if (!weight) throw new Error(`No ${o.family} weights on this computer: name their folder with HHAI_SFX_WEIGHTS, or put the GGUF in a weights folder.`);
  const style = String(o.style ?? '').trim();
  if (o.family === 'yue2' && !style) throw new Error('yue2 needs a style, and none was given (--request-option style=<style>).');
  /* 只有「从头生成」能走两段式：复刻 / 续写 / 转风格带了参考音频，那套流程不能被改谱绕过去 */
  const instrumental = o.instrumental === true && (!o.mode || o.mode === 'generate');

  /* YuE2 的纯音乐不是一个空歌词就能做到的：它的规划器总会写 Vocal 与 Ins 两条旋律，空歌词只让
     Vocal 没词可唱、模型照旧自己编词唱。所以走官方的两步：先规划出谱，把 Vocal 旋律搬到 Ins、Vocal
     换成休止，再按改好的谱出伴奏（见 src/yue2-instrumental.mjs 与 docs/generation.md）。 */
  if (instrumental && o.family === 'yue2') {
    return generateYue2Instrumental({ o, found, order, weight, style });
  }

  /** @type {string[]} */
  const args = ['--task', 'gen', '--family', o.family, '--model', weight.abs, '--backend', order[0]];
  /* yue2's --text doubles as the lyrics fallback (model_specs/yue2.json, lyrics: "Leave empty for instrumental
     generation; if omitted, the CLI text input is used"). So an instrumental yue2 run gets no --text at all; the
     style still travels as --request-option style=... below. ace_step's --text is the description itself, so it
     keeps it. */
  const text = instrumental && o.family === 'yue2' ? '' : String(o.prompt ?? '');
  if (!instrumental || text) args.push('--text', text);
  args.push('--out', o.out, '--out-format', 'pcm16', '--metrics');
  const seconds = num(o.seconds);
  if (seconds !== null && seconds > 0) args.push('--duration-seconds', String(seconds));
  /* a turbo model is made for 8 steps at most: more is not better, it is slower */
  const steps = num(o.steps);
  if (steps !== null && steps >= 1) args.push('--num-inference-steps', String(o.family === 'ace_step' ? Math.min(8, Math.round(steps)) : Math.round(steps)));
  const seed = num(o.seed);
  if (seed !== null) args.push('--seed', String(Math.trunc(seed)));
  const lyrics = String(o.lyrics ?? '').trim();
  if (instrumental) {
    /* audiocpp_cli maps a present --lyrics (even an empty one) onto the request option `lyrics`; omitting it is what
       lets the engine fall back to --text as lyrics (model_specs/yue2.json; --text and request options are separate
       inputs, see include/audiocpp.h). So instrumental passes an explicit empty value and never drops the flag; the
       yue2 text is withheld above as well. */
    args.push('--lyrics', '');
  } else if (lyrics) args.push('--lyrics', lyrics);
  /* the route says what the engine does with the audio it is given; ace_step's own default is text2music */
  /* 产品的 mode 在这里一次性翻成引擎的 route（ROUTES）：业务层不必知道引擎怎么叫它。
     generate 不翻 —— 音效与音乐的生成走各自的引擎默认，翻了反而会跑错任务。 */
  const productMode = String(o.mode ?? '').trim();
  const route = String(o.route ?? '').trim()
    || (productMode && productMode !== 'generate' ? (ROUTES[productMode] ?? '') : '')
    || (o.family === 'ace_step' ? ROUTES.generate : '');
  if (route) args.push('--task-route', route);
  /* the official longform cases pass these by name; they are the knobs that make a long piece hold together */
  const language = String(o.language ?? '').trim();
  if (language) args.push('--language', language);
  const guidance = num(o.guidanceScale);
  if (guidance !== null) args.push('--guidance-scale', String(guidance));
  const temperature = num(o.temperature);
  if (temperature !== null) args.push('--temperature', String(temperature));
  const topK = num(o.topK);
  if (topK !== null) args.push('--top-k', String(Math.trunc(topK)));
  const chunk = num(o.textChunkSize);
  if (chunk !== null && chunk > 0) args.push('--text-chunk-size', String(Math.trunc(chunk)));
  /* the audio the engine is given, by the role it is given in (复刻/续写/转风格真正要用的就是这几个) */
  /* cover 路由（复刻/续写/转风格）的媒体输入是 --audio；--source-audio 是引擎另一套「path-based source
     refs」机制，对 cover 不生效（引擎会报 requires source audio，即使 flag 就在命令行上）——
     2026-11-17 用同一条命令只换 flag 对照实测过（--audio 跑通 / --source-audio 必失败），引擎 --help 也写明两者分工。 */
  for (const ref of o.refs ?? []) {
    const flag = ref.role === 'source_audio' && route === 'cover' ? '--audio' : ROLE_FLAGS[ref.role];
    if (!flag || !ref.file) continue;
    args.push(flag, ref.file);
  }
  /* 重画：只有一段被重画，其余不动 */
  const repaint = o.repaint;
  if (repaint) {
    const start = num(repaint.start);
    const end = num(repaint.end);
    if (start !== null) args.push('--repaint-start', String(start));
    if (end !== null) args.push('--repaint-end', String(end));
    const mode = String(repaint.mode ?? '').trim();
    if (mode) args.push('--repaint-mode', mode);
    const strength = num(repaint.strength);
    if (strength !== null) args.push('--repaint-strength', String(strength));
  }
  /* the engine's own request options (the ones that have no flag of their own) */
  for (const [key, value] of Object.entries(o.options ?? {})) {
    if (instrumental && key === 'lyrics') continue;
    if (value === undefined || value === null || value === '') continue;
    args.push('--request-option', `${key}=${value}`);
  }
  if (style) args.push('--request-option', `style=${style}`);

  /* 常驻 audiocpp_server 优先（纯文本生成交给常驻模型，省掉每首重读 5.76 GB GGUF：30s 歌实测 6.5s vs CLI 13–40s）。
     只对纯文本 ace_step / stable_audio 启用；cover/clone/参考音频/重画/两阶段纯音乐仍走下方久经验证的 CLI。
     回退安全边界：只有「服务端尚未开跑」或「HTTP 响应已返回（服务端槽位已释放）」才回退 CLI；
     用户取消（signal.aborted）或服务端可能还在算的中断请求绝不回退，避免两个 GPU 任务抢卡。 */
  if (canRunOnServer(o, found)) {
    try {
      return await runViaAudiocppServer({ ...o, route }, { found, weight, backend: order[0] });
    } catch (e) {
      const fallbackOk = Boolean(e && typeof e === 'object' && /** @type {{ fallbackOk?: unknown }} */ (e).fallbackOk === true);
      if (!fallbackOk || o.signal?.aborted) throw e instanceof Error ? e : new Error(String(e));
      o.say?.(`audiocpp server 不可用（${e instanceof Error ? e.message : String(e)}），改用单进程 audiocpp_cli`);
    }
  }

  /* 一个后端失败（崩溃 / 显卡 / 显存）就换下一个：同一份参数只换 --backend，输出文件每次先清掉 */
  const at = args.indexOf('--backend') + 1;
  for (const [i, backend] of order.entries()) {
    args[at] = backend;
    rmSync(o.out, { force: true });
    o.say?.(`audiocpp: ${o.family} on ${backend} (${weight.abs})${route ? ` route=${route}` : ''}`);
    const { code, said } = await runCli(found.exe, args, o.signal);
    if (code === 0) {
      const bytes = (() => { try { return statSync(o.out).size; } catch { return 0; } })();
      if (bytes) return { path: o.out, bytes, route, backend };
      throw new Error(`audiocpp 失败（没有写出 ${o.out}）：${lastLines(said, 3) || 'no word from it'}`);
    }
    const last = i === order.length - 1;
    if (!last && worthFallback(code, said)) {
      o.say?.(`audiocpp: ${backend} 没有跑成（exit ${code}），改用 ${order[i + 1]}`);
      continue;
    }
    if (isMissingRuntime(code)) throw new Error(`${MISSING_RUNTIME}（exit ${hex(code)}）`);
    if (isEngineCrash(code)) throw new Error(`${CRASHED}（exit ${hex(code)}）`);
    throw new Error(`audiocpp 失败（exit ${code}，backend ${backend}）：${lastLines(said, 3) || 'no word from it'}`);
  }
  throw new Error('audiocpp 没有可用的后端。');
}

/**
 * The engine run, and nothing left behind when it did not finish: a run that was stopped or that failed must not leave a
 * half-made file that looks like a finished one.
 * @param {GenerateOptions} o
 * @returns {Promise<{ path: string, bytes: number, route: string, backend: string }>}
 */
export async function generateClean(o) {
  try {
    return await generate(o);
  } catch (e) {
    rmSync(o.out, { force: true });
    throw e;
  }
}

/** Keys this file sets itself for a yue2 instrumental run; anything else in `o.options` rides along. */
const RESERVED_OPTIONS = new Set(['style', 'lyrics', 'cot', 'abc', 'abc_file', 'stop_after']);

/**
 * The person's own request options, minus the ones the two-pass run owns.
 * @param {GenerateOptions} o
 * @returns {string[]}
 */
function extraOptions(o) {
  /** @type {string[]} */
  const args = [];
  for (const [key, value] of Object.entries(o.options ?? {})) {
    if (RESERVED_OPTIONS.has(key)) continue;
    if (value === undefined || value === null || value === '') continue;
    args.push('--request-option', `${key}=${value}`);
  }
  return args;
}

/**
 * One engine run with the backend fallback every other run gets: cuda → vulkan → cpu, only when the failure is worth
 * another backend (src/local-backend.mjs says which). `nth` names the step in the person's log.
 * @param {{ exe: string }} found
 * @param {string[]} order
 * @param {string[]} args `--backend` present, its value replaced per attempt
 * @param {AbortSignal | undefined} signal
 * @param {((line: string) => void) | undefined} say
 * @param {string} nth
 * @returns {Promise<{ backend: string, said: string }>}
 */
async function runWithBackends(found, order, args, signal, say, nth) {
  const at = args.indexOf('--backend') + 1;
  for (const [i, backend] of order.entries()) {
    args[at] = backend;
    say?.(`audiocpp: ${nth} on ${backend}`);
    const { code, said } = await runCli(found.exe, args, signal);
    if (code === 0) return { backend, said };
    const last = i === order.length - 1;
    if (!last && worthFallback(code, said)) {
      say?.(`audiocpp: ${backend} 没有跑成（exit ${code}），改用 ${order[i + 1]}`);
      continue;
    }
    if (isMissingRuntime(code)) throw new Error(`${MISSING_RUNTIME}（exit ${hex(code)}）`);
    if (isEngineCrash(code)) throw new Error(`${CRASHED}（exit ${hex(code)}）`);
    throw new Error(`audiocpp 失败（exit ${code}，backend ${backend}）：${lastLines(said, 3) || 'no word from it'}`);
  }
  throw new Error('audiocpp 没有可用的后端。');
}

/**
 * YuE2 纯音乐，按官方两步走：先规划谱面，再把 Vocal 旋律搬到 Ins、Vocal 换成休止，最后按改好的谱出伴奏。
 *
 * 为什么不能只发空歌词：0.9.3 的 yue2 在空歌词下依旧会写 Vocal 旋律并自己编词唱（cot=full 与 cot=off
 * 都实测过）。空歌词只是第一步，搬旋律才是真正让引擎不唱的那一步。
 *
 * 代价是两次模型推理：规划约 25–40 秒，出伴奏约 90–160 秒（30 秒的请求 yue2 也是整首）。
 * @param {{ o: GenerateOptions, found: { exe: string }, order: string[], weight: { abs: string }, style: string }} job
 * @returns {Promise<{ path: string, bytes: number, route: string, backend: string }>}
 */
async function generateYue2Instrumental({ o, found, order, weight, style }) {
  const work = mkdtempSync(join(tmpdir(), 'hhai-yue2-'));
  try {
    const planDir = join(work, 'plan');
    mkdirSync(planDir, { recursive: true });
    const scorePath = join(planDir, 'score.abc');
    const abcPath = join(work, 'instrumental.abc');
    const tag = instrumentalStyle(style);
    /** @type {string[]} */
    const head = ['--task', 'gen', '--family', 'yue2', '--model', weight.abs, '--backend', order[0]];
    /** @type {string[]} */
    const knobs = [];
    const seconds = num(o.seconds);
    if (seconds !== null && seconds > 0) knobs.push('--duration-seconds', String(seconds));
    const steps = num(o.steps);
    if (steps !== null && steps >= 1) knobs.push('--num-inference-steps', String(Math.round(steps)));
    const seed = num(o.seed);
    if (seed !== null) knobs.push('--seed', String(Math.trunc(seed)));

    /* 1/2 规划：歌词只给段落标签（排段落用的画布），`stop_after=abc` 只要谱、不渲染音频 */
    o.say?.('audiocpp: yue2 纯音乐 1/2 规划谱面（只写谱，不出声）');
    const planArgs = [...head, '--out-dir', planDir, '--out-format', 'pcm16', ...knobs,
      '--lyrics', PLANNING_LYRICS,
      '--request-option', `style=${tag}`,
      '--request-option', 'cot=full',
      '--request-option', 'stop_after=abc',
      ...extraOptions(o)];
    await runWithBackends(found, order, planArgs, o.signal, o.say, 'yue2 规划');
    if (!existsSync(scorePath) || !statSync(scorePath).size) {
      throw new Error('audiocpp 失败（yue2 纯音乐）：规划没有写出 score.abc。');
    }

    /* 2/2 搬谱：Vocal 只剩和弦与休止，Ins 接过旋律 */
    const planned = readFileSync(scorePath, 'utf8');
    const { abc, movedBars } = instrumentalScore(planned);
    writeFileSync(abcPath, abc, 'utf8');
    o.say?.(`audiocpp: yue2 纯音乐 2/2 按改好的谱出伴奏（搬了 ${movedBars} 小节旋律）`);

    /* 2/2 出伴奏：空歌词 + 改好的谱当真值输入，引擎不再自己作曲、也就不再自己编词 */
    const renderArgs = [...head, '--out', o.out, '--out-format', 'pcm16', '--metrics', ...knobs,
      '--lyrics', '',
      '--request-option', `style=${tag}`,
      '--request-option', 'cot=full',
      '--request-option', `abc_file=${abcPath}`,
      ...extraOptions(o)];
    rmSync(o.out, { force: true });
    const { backend, said } = await runWithBackends(found, order, renderArgs, o.signal, o.say, 'yue2 伴奏');
    const bytes = (() => { try { return statSync(o.out).size; } catch { return 0; } })();
    if (!bytes) throw new Error(`audiocpp 失败（没有写出 ${o.out}）：${lastLines(said, 3) || 'no word from it'}`);
    return { path: o.out, bytes, route: '', backend };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
