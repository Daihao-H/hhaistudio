/**
 * stream copy: a film whose every picture is footage already encoded the way the export wants it, cut on key frames.
 * Such a film needs no drawing and no encoding — the export joins the source files as they are (`-c copy`), and a
 * render that took minutes takes seconds (the sources' own speed, which is a disk's).
 *
 * Everything is checked before a byte is written, and what was written is checked too (its frame count, and that it
 * decodes without an error): a film that does not qualify — a fade, a box, an effect, a speed, a still, a page, a
 * mixed size or a cut between two key frames — is refused (`{ reason }`) and the caller draws it as it always did.
 */
import { execFile } from 'node:child_process';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { filmHtml, kindOf, readFilmFile } from './film-doc.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { ffmpeg } from './shared.mjs';

const run = promisify(execFile);
/** A film's own length cap, as native-picture.mjs reads one. */
const maxSeconds = 24 * 3600;

/** Fields that say nothing about a video clip's picture: its sound is mixed separately (shared.mjs filmSound). */
const SOUND_FIELDS = new Set(['volume', 'volumeCurve', 'panCurve', 'channelVolume', 'panner', 'audioFx']);
/** The only fields a picture clip of a straight copy may carry, besides those. */
const PICTURE_FIELDS = new Set(['src', 'id', 'at', 'time', 'sound']);

/** A number on a frame boundary: the copy cuts where the film cuts, and a frame is the smallest cut there is. */
const onFrame = (t, fps) => Number.isFinite(t) && Math.abs(t * fps - Math.round(t * fps)) < 1e-6;

/**
 * The frames a film can be copied as, or why it cannot: every picture is footage (`video`), one at a time, from the
 * first frame to the last, with nothing that draws over it. Sound clips are left to the mix that follows, as any
 * export mixes them.
 * @param {string} html the film's file, as written
 * @param {{ stage: { w: number, h: number }, size: { w: number, h: number }, fps: number, duration: number,
 *   durations?: Map<string, number> }} at `durations`: how long a source is, for a clip that plays one whole
 * @returns {{ segments?: { src: string, start: number, end: number, frames: number }[], reason?: string }}
 */
export function copySegments(html, { stage, size, fps, duration, durations }) {
  if (!(Number.isFinite(duration) && duration > 0 && duration <= maxSeconds) || !Number.isInteger(fps) || fps < 1) {
    return { reason: '这部片子没有可直通的长度或帧率' };
  }
  /* the page is the film and nothing else: written back from what it says over itself, it has to read the same — a page
     that draws anything of its own (a caption layer, a hand-written style, a note) reads differently and is refused */
  const { doc, problems, layout } = readFilmFile(html);
  if (!doc || !layout || problems.length) return { reason: `film.html 读不通：${problems[0] ?? 'unknown'}` };
  if (doc.stage && (doc.stage.w !== stage.w || doc.stage.h !== stage.h)) return { reason: `影片舞台和读到的 ${doc.stage.w}×${doc.stage.h} 不一致` };
  if (html !== filmHtml({ ...doc, stage }, html)) return { reason: 'film.html 里还有它自己画的东西（写着不动的地方也算）' };
  if (stage.w !== size.w || stage.h !== size.h) return { reason: '导出的尺寸和影片舞台不同（要缩放）：交给逐帧管线' };
  if (!Array.isArray(doc.tracks)) return { reason: 'film.html 里没有轨道' };
  /** @type {{ src: string, start: number, end: number, frames: number, a: number, b: number }[]} */
  const items = [];
  for (const track of doc.tracks) {
    if (!track || typeof track !== 'object') return { reason: '有一条轨道读不懂' };
    const keys = Object.keys(track).filter((key) => key !== 'clips');
    if (keys.length) return { reason: `轨道带了 ${keys.join('、')}：隐藏或锁住的轨道不能直通` };
    if (!Array.isArray(track.clips)) continue;
    for (const clip of track.clips) {
      const kind = kindOf(clip);
      if (kind === 'sound') {
        /* the mix takes it: a video's own sound taken apart from its picture is still only a sound */
        continue;
      }
      if (kind !== 'video') return { reason: `${clip?.src ?? '一个片段'} 不是视频：${kind ?? '认不出'}` };
      if (clip.disabled === true) return { reason: `${clip.src}：停用的片段` };
      const extra = Object.keys(clip).filter((key) => !PICTURE_FIELDS.has(key) && !SOUND_FIELDS.has(key) && key !== 'speed');
      if (extra.length) return { reason: `${clip.src}：带了 ${extra.join('、')}，画面要重画` };
      if (clip.speed !== undefined && clip.speed !== 1) return { reason: `${clip.src}：变速 ${clip.speed}× 要重采样` };
      if (typeof clip.src !== 'string' || !/^.+\.mp4$/i.test(clip.src)) return { reason: `${clip?.src ?? '一个片段'}：只直通 .mp4 素材` };
      if (clip.src.split('/').some((s) => !s || s === '.' || s === '..')) return { reason: `${clip.src}：路径里有 ..` };
      /* a clip without out-in points plays its source whole: its length comes from the source, cut to whole frames */
      const whole = !(Array.isArray(clip.time) && clip.time.length === 2);
      if (whole && !(durations instanceof Map && Number(durations.get(clip.src)) > 0)) return { reason: `${clip.src}：没有出入点` };
      const [start, end] = whole ? [0, Number(durations.get(clip.src))] : clip.time;
      const at = clip.at ?? 0;
      if (!(start >= 0 && end > start)) return { reason: `${clip.src}：出入点不成立` };
      if (!onFrame(start, fps) || !onFrame(at, fps) || (!whole && !onFrame(end, fps))) return { reason: `${clip.src}：出入点不在帧上` };
      const a = Math.round(at * fps);
      const frames = Math.round((end - start) * fps);
      if (!(frames > 0)) return { reason: `${clip.src}：不到一帧` };
      /* a whole source is taken as the frames it has, and the cut ends where the last of them does */
      items.push({ src: clip.src, start, end: start + frames / fps, frames, a, b: a + frames });
    }
  }
  if (!items.length) return { reason: '没有画面可直通' };
  items.sort((x, y) => x.a - y.a);
  const total = Math.round(duration * fps);
  if (items[0].a !== 0) return { reason: '片头是空的（黑场）：交给逐帧管线' };
  for (let i = 1; i < items.length; i += 1) {
    if (items[i].a !== items[i - 1].b) return { reason: `${items[i - 1].b} 帧处有重叠或空档：交给逐帧管线` };
  }
  if (items.at(-1).b !== total) return { reason: `片尾不在第 ${total} 帧结束：交给逐帧管线` };
  return { segments: items.map(({ src, start, end, frames }) => ({ src, start, end, frames })) };
}

/** `x` as a concat list names it: forward slashes (the list reads `\` as an escape) and a quoted `'`. @param {string} x */
const quoted = (x) => `'${x.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`;

/**
 * What a source is for a copy, or null: h264, 8-bit 4:2:0, BT.709 TV, progressive, already at the export's size and
 * rate. Anything else would come out different from what the page draws.
 * @param {string} root @param {string} src @param {{ w: number, h: number }} size @param {number} fps @param {AbortSignal} [signal]
 */
async function probeCopySource(root, src, size, fps, signal) {
  const path = await realpath(join(root, src));
  const inside = relative(await realpath(root), path);
  if (isAbsolute(inside) || inside.startsWith('..') || !(await stat(path)).isFile()) return null;
  const { stdout } = await run(ffmpegPrograms().ffprobe, [
    '-v', 'error', '-select_streams', 'v:0', '-show_streams',
    '-show_entries', 'stream=codec_name,profile,level,codec_tag_string,width,height,pix_fmt,field_order,color_range,color_space,color_transfer,color_primaries,avg_frame_rate,r_frame_rate,time_base,duration:format=duration',
    '-of', 'json', path,
  ], { windowsHide: true, timeout: 10000, maxBuffer: 4 << 20, signal });
  const { streams, format } = JSON.parse(stdout);
  if (!Array.isArray(streams) || streams.length !== 1) return null;
  const v = streams[0];
  if (v.codec_name !== 'h264' || v.pix_fmt !== 'yuv420p') return null;
  if (v.width !== size.w || v.height !== size.h) return null;
  if (v.field_order && !['progressive', 'unknown'].includes(v.field_order)) return null;
  if (v.color_range !== 'tv' || [v.color_space, v.color_transfer, v.color_primaries].some((c) => c !== 'bt709')) return null;
  const rate = String(v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number);
  const measured = rate[0] / (rate[1] || 1);
  if (!Number.isFinite(measured) || Math.abs(measured - fps) > 0.02) return null;
  const duration = Number(v.duration) > 0 ? Number(v.duration) : Number(format?.duration);
  if (!(duration > 0)) return null;
  return {
    path, duration,
    /* two files keep a copy honest only when they are encoded the same way: same codec line, same time base */
    signature: [v.codec_name, v.profile, v.level, v.codec_tag_string, v.time_base, v.width, v.height, v.pix_fmt, v.avg_frame_rate, v.color_range, v.color_space, v.color_transfer, v.color_primaries].join('|'),
  };
}

/** How long a source is, in seconds (0: not knowable): a clip without out-in points plays it whole. */
async function durationOf(root, src, signal) {
  try {
    const path = await realpath(join(root, src));
    const { stdout } = await run(ffmpegPrograms().ffprobe, [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration:format=duration', '-of', 'json', path,
    ], { windowsHide: true, timeout: 10000, maxBuffer: 1 << 20, signal });
    const probe = JSON.parse(stdout);
    const seconds = Number(probe?.streams?.[0]?.duration) > 0 ? Number(probe.streams[0].duration) : Number(probe?.format?.duration);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  } catch (error) {
    if (signal?.aborted) throw error;
    return 0;
  }
}

/** When each key frame of a file is, in seconds, in order, up to `upto` (no further: only the cuts' own frames matter). * @param {string} path @param {number} upto @param {AbortSignal} [signal] */
async function keyFrames(path, upto, signal) {
  const { stdout } = await run(ffmpegPrograms().ffprobe, [
    '-v', 'error', '-select_streams', 'v:0', '-skip_frame', 'nokey', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0',
    ...(Number.isFinite(upto) && upto > 0 ? ['-read_intervals', `%+${upto.toFixed(3)}`] : []), path,
  ], { windowsHide: true, timeout: 60000, maxBuffer: 32 << 20, signal });
  return stdout.split('\n').map((line) => Number(line.trim())).filter((t) => Number.isFinite(t)).sort((x, y) => x - y);
}

/** Whether `t` is a key frame's moment (`fps` decides how near is near enough). @param {number[]} keys @param {number} t @param {number} fps */
const atKeyFrame = (keys, t, fps) => keys.some((k) => Math.abs(k - t) <= 1 / (2 * fps) + 1e-6);

/**
 * Copies a film's picture into `file`, or says why it cannot. Writes nothing when it refuses.
 * @param {{ root: string, html: string, stage: { w: number, h: number }, size: { w: number, h: number }, fps: number,
 *   duration: number, file: string, signal?: AbortSignal }} task
 * @returns {Promise<{ ok: true, frames: number } | { ok: false, reason: string }>}
 */
export async function streamCopy({ root, html, stage, size, fps, duration, file, signal }) {
  try {
    return await copy({ root, html, stage, size, fps, duration, file, signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    rmSync(file, { force: true });
    return { ok: false, reason: `直通未完成：${error instanceof Error ? error.message : String(error)}` };
  }
}

/** @param {{ root: string, html: string, stage: { w: number, h: number }, size: { w: number, h: number }, fps: number,
 *   duration: number, file: string, signal?: AbortSignal }} task */
async function copy({ root, html, stage, size, fps, duration, file, signal }) {
  const started = Date.now();
  /** @param {string} what */
  const trace = (what) => { if (process.env.HHAI_COPY_DEBUG === '1') console.error(`stream copy: ${what} 用了 ${Date.now() - started} ms`); };
  /* the sources a clip plays whole, probed first: their length is a frame count the plan needs */
  /** @type {Map<string, number>} */
  const durations = new Map();
  const pre = readFilmFile(html).doc;
  for (const track of pre?.tracks ?? []) for (const clip of track.clips ?? []) {
    if (kindOf(clip) !== 'video' || (Array.isArray(clip.time) && clip.time.length === 2)) continue;
    if (durations.has(clip.src) || typeof clip.src !== 'string') continue;
    const seconds = await durationOf(root, clip.src, signal);
    if (seconds > 0) durations.set(clip.src, seconds);
  }
  const plan = copySegments(html, { stage, size, fps, duration, durations });
  const segments = plan.segments;
  if (!segments) return { ok: false, reason: plan.reason ?? '这部片子不能直通' };
  /** @type {Map<string, Awaited<ReturnType<typeof probeCopySource>>>} */
  const sources = new Map();
  let signature = null;
  for (const segment of segments) {
    if (!sources.has(segment.src)) sources.set(segment.src, await probeCopySource(root, segment.src, size, fps, signal));
    const source = sources.get(segment.src);
    if (!source) return { ok: false, reason: `${segment.src}：编码或尺寸和导出不一致（h264 / yuv420p / BT.709 / ${size.w}×${size.h} / ${fps} fps）` };
    if (signature == null) signature = source.signature;
    else if (signature !== source.signature) return { ok: false, reason: `${segment.src}：和前面的素材不是同一种编码，接不上` };
    if (segment.end > source.duration + 1.5 / fps) return { ok: false, reason: `${segment.src}：用到 ${segment.end.toFixed(3)} s，素材只有 ${source.duration.toFixed(3)} s` };
  }
  /* every segment starts on a key frame: a decoder can only start there, and only a copy keeps that promise. The end
     of a segment needs no key frame — each one is cut to its exact frame count below, so a film may end mid-GOP */
  trace('判定与源探测');
  /** @type {Map<string, number[]>} */
  const keys = new Map();
  /** @type {Map<string, number>} */
  const lastUse = new Map();
  for (const segment of segments) lastUse.set(segment.src, Math.max(lastUse.get(segment.src) ?? 0, segment.end));
  for (const segment of segments) {
    const source = sources.get(segment.src);
    if (!source) return { ok: false, reason: `${segment.src}：素材读不出来` };
    if (!keys.has(segment.src)) keys.set(segment.src, await keyFrames(source.path, lastUse.get(segment.src) ?? 0, signal));
    const list = keys.get(segment.src) ?? [];
    if (!atKeyFrame(list, segment.start, fps)) return { ok: false, reason: `${segment.src}：入点 ${segment.start.toFixed(3)} s 不是关键帧（要重编这一段）` };
    if (signal?.aborted) throw signal.reason ?? new Error('cancelled');
  }
  /* one pass per segment, cut to its frame count (a copy keeps the frames a key frame starts), then the parts joined */
  trace('关键帧核对');
  const parts = [];
  try {
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i];
      const source = sources.get(segment.src);
      if (!source) return { ok: false, reason: `${segment.src}：素材读不出来` };
      const part = `${file}.${i}.mp4`;
      parts.push(part);
      await ffmpeg([...(segment.start > 1e-6 ? ['-ss', segment.start.toFixed(6)] : []), '-i', source.path,
        '-frames:v', String(segment.frames), '-an', '-sn', '-dn', '-map_metadata', '-1',
        '-c', 'copy', part], { signal }).done;
    }
    const listing = `${file}.list.txt`;
    trace('分段复制');
    await writeFile(listing, `${parts.map((part) => `file ${quoted(part)}`).join('\n')}\n`, 'utf8');
    try {
      await ffmpeg(['-f', 'concat', '-safe', '0', '-i', listing, '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
        '-map_chapters', '-1', '-c', 'copy', file], { signal }).done;
    } finally {
      rmSync(listing, { force: true });
    }
    trace('拼接');
  } finally {
    for (const part of parts) rmSync(part, { force: true });
  }
  /* what was written is the film: as many frames as the timeline says, and it decodes. A whole-length decode would cost
     what the copy just saved, so a long film is decoded where it could break — its ends and its joins */
  const total = segments.reduce((n, segment) => n + segment.frames, 0);
  const { stdout } = await run(ffmpegPrograms().ffprobe, [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames,duration:format=duration', '-of', 'json', file,
  ], { windowsHide: true, timeout: 10000, maxBuffer: 4 << 20, signal });
  const probe = JSON.parse(stdout);
  const stream = probe?.streams?.[0] ?? {};
  const counted = Number(stream.nb_frames);
  const seconds = Number(stream.duration) > 0 ? Number(stream.duration) : Number(probe?.format?.duration);
  if (Number.isFinite(counted) ? counted !== total : !(Number.isFinite(seconds) && Math.abs(seconds * fps - total) <= 1)) {
    rmSync(file, { force: true });
    return { ok: false, reason: `直通出来的片长不对（要 ${total} 帧，得到 ${Number.isFinite(counted) ? counted : `${seconds} s`}）：按逐帧画` };
  }
  trace('数帧');
  /** @type {{ start: number, length: number | null }[]} */
  const windows = [];
  if (total <= 1800) windows.push({ start: 0, length: null });
  else {
    const joins = [];
    let acc = 0;
    for (let i = 0; i < segments.length - 1; i += 1) { acc += segments[i].frames; joins.push(acc / fps); }
    const step = Math.max(1, Math.ceil(joins.length / 10));
    windows.push({ start: 0, length: 2 });
    for (let i = 0; i < joins.length; i += step) windows.push({ start: Math.max(0, joins[i] - 0.5), length: 1.5 });
    windows.push({ start: Math.max(0, duration - 2), length: 2 });
  }
  try {
    for (const window of windows) {
      await ffmpeg(['-v', 'error', ...(window.start > 0 ? ['-ss', window.start.toFixed(3)] : []), '-i', file,
        ...(window.length != null ? ['-t', String(window.length)] : []), '-map', '0:v:0', '-f', 'null', '-'], { signal }).done;
    }
    trace('解码校验');
  } catch (error) {
    if (signal?.aborted) throw error;
    rmSync(file, { force: true });
    return { ok: false, reason: `直通出来的片子解码报错（${error instanceof Error ? error.message : error}）：按逐帧画` };
  }
  return { ok: true, frames: total };
}

/**
 * A film's file, read once for a copy: only a film page of a sensible size can be one.
 * @param {string} root @param {AbortSignal} [signal]
 */
export async function copyableFilm(root, signal) {
  try {
    const file = join(root, 'film.html');
    const info = await stat(file);
    if (info.size > 2 * 1024 * 1024) return null;
    if (signal?.aborted) return null;
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}
