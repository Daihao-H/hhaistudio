// @ts-check
import { spawn } from 'node:child_process';

/**
 * 智能切分（C27，方案一 组 F）：一段素材里能切的地方 —— 镜头变了、安静下来了、节拍到了、小节到了。
 *
 * 四种检测，都用本机的 ffmpeg（src/ffmpeg-bin.mjs 的 ffmpegPrograms），不下载任何东西，也不往项目里写东西：
 *
 *   shots   场景变化：把画面读成小灰度流，一帧一个直方图（src/shot-detect.mjs 的 frameSignature），
 *           相邻两帧差得远就是一刀（detectShots 连闪白与叠化一起认了）。
 *   breaths 静音：ffmpeg 的 silencedetect 滤镜，静下来的那一段结束的地方可以切。
 *   beats   节拍：把声音读成单声道 PCM，算能量通量（每一格比上一格响多少），能量的峰就是拍子；
 *           拍与拍之间的中位数就是 BPM。
 *   bars    小节：按拍子数（默认四拍一小节）把小节线算出来。
 *
 * 切点是**素材自己的时间**（秒，从这个文件的 0 起算），与时间线上的位置无关 ——
 * 谁把它放到时间线的哪里，是页面的事。
 *
 * 这里是纯逻辑加一个可注入的 ffmpeg 跑法（`deps.run`），所以测试不需要 ffmpeg，也不需要一段视频。
 */

/** 四种检测。 */
export const CUT_MODES = /** @type {const} */ (['shots', 'breaths', 'beats', 'bars']);

/** 每种检测切点的来处（方案二 D-R5 的 source）。 */
export const CUT_SOURCE = /** @type {Record<string, 'scene' | 'silence' | 'beat' | 'bar'>} */ ({
  shots: 'scene', breaths: 'silence', beats: 'beat', bars: 'bar',
});

/** 读画面时的宽度（与 studio/server/shots.mjs 一样：够算直方图，又不费事）。 */
const ANALYSIS_WIDTH = 96;
/** 读画面时每秒几帧。 */
const ANALYSIS_FPS = 6;
/** 声音读成多少赫兹（节拍够用，不必高）。 */
const AUDIO_RATE = 22050;
/** 一格能量用多少个采样点（512 个采样点是 22050 Hz 下的 23 毫秒）。 */
const FLUX_HOP = 512;
/** 一拍至少隔多久（秒）——比这密的当抖动，不算拍子。 */
const MIN_BEAT_GAP = 0.2;
/** BPM 的取值范围（这个之外的不像是音乐，是别的）。 */
const BPM_MIN = 40;
const BPM_MAX = 220;
/** 一小节几拍。 */
const BEATS_PER_BAR = 4;

/**
 * @typedef {{ at: number, source: 'scene' | 'silence' | 'beat' | 'bar', confidence?: number }} Cut
 */

/**
 * 把 ffmpeg 的 silencedetect 输出读成切点：静下来的那一段**结束**的地方。
 * @param {string} text
 * @returns {number[]}
 */
export function parseSilence(text) {
  /** @type {number[]} */
  const out = [];
  for (const found of String(text ?? '').matchAll(/silence_end:\s*([0-9]+(?:\.[0-9]+)?)/g)) {
    const at = Number(found[1]);
    if (Number.isFinite(at) && at > 0) out.push(Math.round(at * 1000) / 1000);
  }
  return out;
}

/**
 * 一段单声道声音的能量通量：每一格比上一格响多少（响头不响尾的地方就是音头）。
 * @param {number[]} samples  -1 到 1 之间
 * @param {number} [hop]
 * @returns {number[]}
 */
export function energyFlux(samples, hop = FLUX_HOP) {
  const list = Array.isArray(samples) ? samples : [];
  const step = Math.max(1, Math.round(hop));
  /** @type {number[]} */
  const flux = [];
  let previous = 0;
  for (let at = 0; at < list.length; at += step) {
    const end = Math.min(at + step, list.length);
    let sum = 0;
    for (let i = at; i < end; i += 1) sum += list[i] * list[i];
    const energy = Math.sqrt(sum / Math.max(1, end - at));
    flux.push(Math.max(0, energy - previous));
    previous = energy;
  }
  return flux;
}

/**
 * 通量里的拍子：能量的峰（比邻格都高、比平均高），以及拍与拍之间的中位数给出的 BPM。
 * @param {number[]} flux
 * @param {number} fps  通量每秒几格
 * @returns {{ beats: number[], bpm: number }}
 */
export function beatsFromFlux(flux, fps) {
  const list = Array.isArray(flux) ? flux : [];
  if (list.length < 3 || !(fps > 0)) return { beats: [], bpm: 0 };
  let sum = 0;
  let peak = 0;
  for (const one of list) { sum += one; if (one > peak) peak = one; }
  const mean = sum / list.length;
  /* the bar a peak has to clear: above the average, and not lost in the loudest thing there is */
  const limit = Math.max(mean * 1.5, peak * 0.1, 1e-6);
  const minFrames = Math.max(1, Math.round(MIN_BEAT_GAP * fps));
  /** @type {Array<{ frame: number, strength: number }>} */
  const kept = [];
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] < limit) continue;
    /* a peak: not less than the one before it nor the one after it (the first and the last frame have only one neighbour) */
    const before = i > 0 ? list[i - 1] : -Infinity;
    const after = i < list.length - 1 ? list[i + 1] : -Infinity;
    if (list[i] < before || list[i] < after) continue;
    const last = kept[kept.length - 1];
    if (last && i - last.frame < minFrames) {
      if (list[i] > last.strength) kept[kept.length - 1] = { frame: i, strength: list[i] };
      continue;
    }
    kept.push({ frame: i, strength: list[i] });
  }
  /** @type {number[]} */
  const beats = kept.map((one) => Math.round((one.frame / fps) * 1000) / 1000);
  if (beats.length < 2) return { beats, bpm: 0 };
  /** @type {number[]} */
  const gaps = [];
  for (let i = 1; i < beats.length; i += 1) gaps.push(beats[i] - beats[i - 1]);
  gaps.sort((a, b) => a - b);
  const middle = gaps[Math.floor(gaps.length / 2)] ?? 0;
  if (!(middle > 0)) return { beats, bpm: 0 };
  const bpm = Math.round((60 / middle) * 10) / 10;
  if (bpm < BPM_MIN || bpm > BPM_MAX) return { beats, bpm: 0 };
  return { beats, bpm };
}

/**
 * 小节线：每 perBar 个拍子一小节，从第一小节的头开始（第一个拍子就是第一小节的头，所以第一小节线是第 perBar+1 个拍子）。
 * @param {number[]} beats
 * @param {number} [perBar]
 * @returns {number[]}
 */
export function barsFromBeats(beats, perBar = BEATS_PER_BAR) {
  const list = Array.isArray(beats) ? beats : [];
  const every = Math.max(1, Math.round(perBar));
  /** @type {number[]} */
  const out = [];
  for (let i = every; i < list.length; i += every) out.push(list[i]);
  return out;
}

/**
 * ffmpeg 的跑法（可以注入，测试就不用真的 ffmpeg）。
 * @typedef {(args: string[]) => Promise<{ code: number, stdout: Buffer, stderr: string }>} Run
 */

/**
 * 真的跑 ffmpeg：stdout 收二进制（声音、灰度流），stderr 收它的说法。
 * @param {string} program
 * @returns {Run}
 */
export function ffmpegRun(program) {
  return (args) => new Promise((done, fail) => {
    /** @type {import('node:child_process').ChildProcess} */
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    /** @type {Buffer[]} */
    const out = [];
    let said = '';
    child.stdout?.on('data', (/** @type {Buffer} */ chunk) => out.push(chunk));
    child.stderr?.on('data', (/** @type {Buffer} */ chunk) => { said = (said + chunk.toString()).slice(-65536); });
    child.once('error', (/** @type {NodeJS.ErrnoException} */ error) => fail(new Error(
      error.code === 'ENOENT' ? 'ffmpeg is not installed (Windows: winget install ffmpeg · macOS: brew install ffmpeg)' : error.message,
    )));
    child.once('close', (code) => done({ code: code ?? 0, stdout: Buffer.concat(out), stderr: said }));
  });
}

/**
 * 读一段视频的灰度流（每一帧一个直方图）。
 * @param {Run} run
 * @param {string} file
 * @param {{ start?: number, duration?: number, fps?: number, width?: number, height?: number }} how
 * @returns {Promise<import('./shot-detect.mjs').Signature[]>}
 */
export async function signaturesOf(run, file, how = {}) {
  const fps = how.fps ?? ANALYSIS_FPS;
  const width = (how.width ?? ANALYSIS_WIDTH) & ~1;
  const height = Math.max(2, how.height ?? (Math.round((width * 9) / 16) & ~1));
  const args = [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    ...(how.start ? ['-ss', String(how.start)] : []),
    ...(how.duration ? ['-t', String(how.duration)] : []),
    '-i', file, '-an', '-vf', `fps=${fps},scale=${width}:${height},format=gray`,
    '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1',
  ];
  const answer = await run(args);
  if (answer.code !== 0) throw new Error(answer.stderr.trim().split('\n').pop() || `ffmpeg exited with ${answer.code}`);
  const size = width * height;
  /** @type {import('./shot-detect.mjs').Signature[]} */
  const signatures = [];
  const { frameSignature } = await import('./shot-detect.mjs');
  for (let at = 0; at + size <= answer.stdout.length; at += size) {
    const data = new Uint8Array(size);
    data.set(answer.stdout.subarray(at, at + size));
    signatures.push(frameSignature({ width, height, data }, 16));
  }
  return signatures;
}

/**
 * 读一段声音（单声道 PCM）。
 * @param {Run} run
 * @param {string} file
 * @param {{ start?: number, duration?: number }} how
 * @returns {Promise<number[]>}
 */
export async function samplesOf(run, file, how = {}) {
  const args = [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    ...(how.start ? ['-ss', String(how.start)] : []),
    ...(how.duration ? ['-t', String(how.duration)] : []),
    '-i', file, '-vn', '-ac', '1', '-ar', String(AUDIO_RATE), '-f', 's16le', 'pipe:1',
  ];
  const answer = await run(args);
  if (answer.code !== 0) throw new Error(answer.stderr.trim().split('\n').pop() || `ffmpeg exited with ${answer.code}`);
  /** @type {number[]} */
  const out = [];
  for (let at = 0; at + 1 < answer.stdout.length; at += 2) {
    out.push(answer.stdout.readInt16LE(at) / 32768);
  }
  return out;
}

/**
 * 一段素材里能切的地方。
 * @param {{ mode: string, file: string, start?: number, duration?: number, threshold?: number }} asked
 * @param {{ run?: Run }} [deps]
 * @returns {Promise<{ cuts: Cut[], engine: 'ffmpeg-native', bpm?: number }>}
 */
export async function detectCuts(asked, deps = {}) {
  const mode = asked.mode;
  if (!CUT_MODES.includes(/** @type {any} */ (mode))) throw new Error(`mode: ${CUT_MODES.join(' | ')}`);
  const run = deps.run ?? ffmpegRun((await import('./ffmpeg-bin.mjs')).ffmpegPrograms().ffmpeg);
  const source = CUT_SOURCE[mode];

  if (mode === 'breaths') {
    const noise = asked.threshold ?? -30;
    const minSilence = 0.5;
    const answer = await run([
      '-hide_banner', '-nostdin', '-i', asked.file,
      '-af', `silencedetect=noise=${noise}dB:d=${minSilence}`, '-f', 'null', '-',
    ]);
    if (answer.code !== 0) throw new Error(answer.stderr.trim().split('\n').pop() || `ffmpeg exited with ${answer.code}`);
    const cuts = parseSilence(answer.stderr).map((at) => ({ at, source: /** @type {const} */ ('silence') }));
    return { cuts: cuts.sort((a, b) => a.at - b.at), engine: 'ffmpeg-native' };
  }

  if (mode === 'shots') {
    const signatures = await signaturesOf(run, asked.file, { start: asked.start, duration: asked.duration });
    const { detectShots } = await import('./shot-detect.mjs');
    const found = detectShots(signatures, { fps: ANALYSIS_FPS });
    const cuts = found.cuts
      .filter((one) => one.at > 0)
      .map((one) => ({ at: one.at, source: /** @type {const} */ ('scene'), confidence: one.score }));
    return { cuts, engine: 'ffmpeg-native' };
  }

  /* beats and bars: the same audio, read once */
  const samples = await samplesOf(run, asked.file, { start: asked.start, duration: asked.duration });
  const flux = energyFlux(samples);
  const { beats, bpm } = beatsFromFlux(flux, AUDIO_RATE / FLUX_HOP);
  if (mode === 'beats') {
    return { cuts: beats.map((at) => ({ at, source: /** @type {const} */ ('beat') })), engine: 'ffmpeg-native', bpm };
  }
  const bars = barsFromBeats(beats);
  return { cuts: bars.map((at) => ({ at, source: /** @type {const} */ ('bar') })), engine: 'ffmpeg-native', bpm };
}

/* ── 命令行：node src/detect-cuts.mjs <file> [--mode shots|breaths|beats|bars] [--threshold -30] ── */

/**
 * 命令行的用法（也是给人看的）。
 * @returns {string}
 */
export function usage() {
  return 'detect-cuts <file> [--mode shots|breaths|beats|bars] [--threshold -30] [--start 0] [--duration 0]';
}

/**
 * 命令行：跑一次检测，把结果打成 JSON。
 * @param {string[]} argv
 * @returns {Promise<{ cuts: Cut[], engine: string, bpm?: number }>}
 */
export async function fromArgs(argv) {
  const args = argv.slice(2);
  const file = args.find((one) => !one.startsWith('--')) ?? '';
  if (!file) throw new Error(usage());
  const value = (/** @type {string} */ name) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const mode = value('--mode') ?? 'shots';
  const threshold = value('--threshold');
  const start = value('--start');
  const duration = value('--duration');
  return detectCuts({
    mode,
    file,
    ...(threshold ? { threshold: Number(threshold) } : {}),
    ...(start ? { start: Number(start) } : {}),
    ...(duration ? { duration: Number(duration) } : {}),
  });
}

/* run as a command: `node src/detect-cuts.mjs …` */
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('src/detect-cuts.mjs')) {
  fromArgs(process.argv)
    .then((found) => { process.stdout.write(`${JSON.stringify(found)}\n`); })
    .catch((why) => { process.stderr.write(`${why?.message ?? why}\n`); process.exitCode = 1; });
}
