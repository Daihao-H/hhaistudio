// film render: the deliverable. Frames are rendered in parallel page instances, averaged
// over the shutter for motion blur, encoded with tagged BT.709 color, and muxed with the mix of the film's sounds.
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { diskFull } from './disk-full.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem, totalmem, tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { clipKind, FILM_FILE } from './film-doc.mjs';
import { onlyClipCss } from './compose-bake.mjs';
import { alphaCompositeFilter, broken, encoders, ensureEncoderWorks, FRAMES_709, hardwareEncoder, hardwareOptions, prores709 } from './encoders.mjs';
import { memoryError } from './browser-memory.mjs';
import { FilmPage, launch } from './host.mjs';
import { exactRate, ffmpegRate } from './rate.mjs';
import { browserCopies, filmVideos } from './seekable.mjs';
import { ffmpeg, filmSound, fmt, kill, locate, mix, open, outDir, parseTarget, shown, UsageError, write } from './shared.mjs';
import { burned } from './burn.mjs';
import { renderSelection, selectionClips, selectionFrame } from './render-ranges.mjs';
import { isLoudness, LOUDNESS_RANGE, LOUDNESS_SLACK, loudnessText, toLoudness, TRUE_PEAK } from './loudness.mjs';
import { chunkStore, chunksOf, settingsOf, signature } from './render-resume.mjs';
import { cssTextOfEffects } from './fx-css-server.mjs';
import { nativeSource, encodePicture, pictureChunks, pictureSegment } from './native-picture.mjs';
import { encodeComposed } from './compose-graph.mjs';
import { conformSource } from './compose-conform.mjs';
import { copyableFilm, streamCopy } from './stream-copy.mjs';
import { pictureCache } from './picture-cache.mjs';
/* the effect stylesheet's composer lives in its own module (E-10d): exports of stills inject the same CSS, from one
   implementation. Re-exported here as tests and callers have always read it from the renderer. */
export { cssTextOfEffects };

const BT709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
const TAG_709 = ['-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0'];

/** Output formats: picture codec, pixel format, sound codec. Transparency needs .webm or .mov. */
const FORMATS = {
  '.mp4': { video: ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', ...BT709], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', audio: ['-c:a', 'aac', '-b:a', '192k'], tag: TAG_709 },
  '.webm': { video: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '20', '-row-mt', '1', ...BT709], pix: `scale=out_color_matrix=bt709:out_range=tv,format=yuva420p,${FRAMES_709}`, audio: ['-c:a', 'libopus', '-b:a', '160k'], tag: [] },
  '.mov': { ...prores709('prores_ks', true), audio: ['-c:a', 'pcm_s16le'], tag: [] },
};

/** Bits per pixel per frame for the chip's H.264: Studio's "high", with room for screen text (exports.mjs). */
const CHIP_BPP = 0.165;

/**
 * The container's picture through the graphics chip, when it has an encoder that works and takes the picture's size:
 * H.264 for an MP4, a key frame every two seconds; ProRes 4444 for a MOV. Null otherwise: the container's own.
 * @param {string} ext @param {{ w: number, h: number }} size @param {number} fps
 */
async function chipFormat(ext, size, fps) {
  if (Math.min(size.w, size.h) < 64 || Math.max(size.w, size.h) > 4096) return null;
  const have = await encoders();
  if (ext === '.mp4') {
    const encoder = await hardwareEncoder('h264', have);
    const bits = Math.min(120e6, Math.max(2e6, size.w * size.h * fps * CHIP_BPP));
    return encoder ? { encoder, format: { video: [...hardwareOptions(encoder, bits, { gop: fps * 2 }), ...BT709] } } : null;
  }
  if (ext === '.mov') {
    const encoder = await hardwareEncoder('prores', have);
    return encoder ? { encoder, format: prores709(encoder, true) } : null;
  }
  return null;
}

/** `from` renamed `to`, if the system lets it now: not onto another disk, nor a file Windows still holds a moment. @param {string} from @param {string} to */
function moved(from, to) {
  try {
    renameSync(from, to);
    return true;
  } catch {
    return false;
  }
}

/** The encoder a format's picture options name. @param {string[] | undefined} video */
const encoderOf = (video = []) => video[video.indexOf('-c:v') + 1] ?? 'ffmpeg';

/**
 * 一次直通导出：画面按源片段接成文件（不重编码，只重写时间戳），影片的声音照常混出来接上。
 * `{ ok: false, reason }` 说明这一片为什么不能直通，调用者照原样逐帧画，一行不少。
 * @param {{ root: string, probe: any, out: string, format: { audio?: string[], tag?: string[] }, opts: Record<string, any>,
 *   meta: { width: number, height: number, duration?: number | null }, end: number, fps: number, size: { w: number, h: number } }} task
 * @returns {Promise<{ ok: true, frames: number, lines: string[] } | { ok: false, reason: string }>}
 */
async function passThrough({ root, probe, out, format, opts, meta, end, fps, size }) {
  const started = Date.now();
  const html = await copyableFilm(root, opts.signal);
  if (!html) return { ok: false, reason: 'film.html 读不到（或过大）' };
  const work = mkdtempSync(join(tmpdir(), 'openfilm-copy-'));
  try {
    const file = join(work, 'copy.mp4');
    const copied = await streamCopy({ root, html, stage: { w: meta.width, h: meta.height }, size, fps, duration: end, file, signal: opts.signal });
    if (!copied.ok) return { ok: false, reason: copied.reason };
    /** @type {string | null} */
    let sound = null;
    /** @type {Awaited<ReturnType<typeof toLoudness>> | null} */
    let loud = null;
    if (!opts.silent) {
      const clips = await filmSound(probe, 0);
      if (clips.length) {
        sound = join(work, `sound${extname(out) === '.mp4' ? '.m4a' : '.wav'}`);
        if (opts.loudness != null) {
          const wav = join(work, 'mix.wav');
          await mix(clips, end, wav, ['-c:a', 'pcm_f32le']);
          loud = await toLoudness(wav, sound, format.audio, { lufs: opts.loudness, signal: opts.signal });
        } else await mix(clips, end, sound, format.audio);
      }
    }
    opts.onProgress?.(copied.frames, copied.frames);
    /* the copy and the sound, both copied straight into the file asked for: the only writing left is the container's
       index. Written into `out` itself (not moved there): the two can be on different disks */
    await ffmpeg(['-i', file, ...(sound ? ['-i', sound, '-map', '0:v:0', '-map', '1:a'] : ['-map', '0:v:0']),
      '-c', 'copy', ...(format.tag ?? []), ...(extname(out) === '.mp4' ? ['-movflags', '+faststart'] : []), out], { signal: opts.signal }).done;
    return {
      ok: true,
      frames: copied.frames,
      lines: [
        `→ ${shown(out)}`,
        `  ${copied.frames} frames · ${fmt(end)} at ${Number(fps.toFixed(3))} fps · ${size.w}×${size.h} · 直通复制（stream copy，未重编码） · ${((Date.now() - started) / 1000).toFixed(1)} s`,
        ...loudnessLines(opts.loudness, loud, opts.silent),
      ],
    };
  } catch (error) {
    /* 直通失败不是导出的失败：把它写了一半的文件清掉，照原样逐帧画 */
    if (opts.signal?.aborted) throw error;
    rmSync(out, { force: true });
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** What an encoder out of memory says: x264's failed malloc, ffmpeg's ENOMEM, or Windows ending it (STATUS_NO_MEMORY). */
const OUT_OF_MEMORY = /malloc of size \d+ failed|cannot allocate memory|out of memory|exit 3221225495\b/i;

/**
 * An encode's error, said plainly when the encoder ran out of memory: each browser feeds an encoder of its own, so
 * fewer browsers is what helps. Any other error as it is.
 * @param {unknown} e @param {number} workers
 */
export function outOfMemory(e, workers) {
  if (!(e instanceof Error) || !OUT_OF_MEMORY.test(e.message)) return e;
  const said = workers > 1
    ? `ffmpeg ran out of memory with ${workers} browsers rendering at once: try fewer, for example --workers ${Math.floor(workers / 2)}`
    : 'ffmpeg ran out of memory: close other apps and try again';
  return new Error(`${said}\n${e.message}`, { cause: e });
}

export async function render(args, opts = {}) {
  const started = Date.now();
  const { film: target, at, range } = parseTarget(args);
  if (range && opts.ranges) throw new UsageError('choose a range or ranges, not both');
  if (opts.loudness != null && !isLoudness(opts.loudness)) throw new UsageError(`--loudness is a target from ${LOUDNESS_RANGE[0]} to ${LOUDNESS_RANGE[1]} LUFS, e.g. --loudness=-14 for online video`);
  if (at != null) throw new UsageError(`render takes a range (for example ${at}-${at + 2}), not one time; for one frame use openfilm look ${at}`);
  /* --subtitles: a project's subtitles from before caption tracks (its voices' transcripts in the style Studio kept),
     the project's film drawn around by a page that burns them in (the export's own, burn.mjs),
     rendered in its place, from the project's folder, named as the film's own render is. Studio burns only the
     project's film, so a page of it is refused */
  if (opts.subtitles) {
    const loc = locate(target);
    const own = existsSync(join(loc.root, FILM_FILE)) ? FILM_FILE : 'index.html';
    if (decodeURI(loc.entry) !== own) throw new UsageError(`--subtitles burns the subtitles into the project's film: render the project's folder, not ${decodeURI(loc.entry)}`);
    const { subtitlesForExport } = await import('../studio/server/captions.mjs');
    /* a film with caption tracks has its subtitles in its picture already: rendered as it is */
    if ((await subtitlesForExport(loc.root)).tracks) return await render(args, { ...opts, subtitles: false });
    const burn = await burned(loc.root, { burnSubtitles: true }, subtitlesForExport, !!opts.alpha);
    if (!burn) throw new UsageError('--subtitles: the film has no subtitles to burn in');
    try {
      return await render([burn.dir, ...(range ? [`${range[0]}-${range[1]}`] : [])], { ...opts, subtitles: false, root: loc.root, nameAs: { dir: loc.dir, name: loc.name } });
    } finally {
      await burn.remove();
    }
  }
  /* `root`: the folder to serve (a host rendering an edit kept elsewhere in a project serves the project). The videos
     the pages ask for are noted, and served as their fast-seeking copies once there are some (seekable.mjs). */
  const videos = new Set();
  /** @type {Map<string, string>} each file the pages asked for, as it was when first asked: what the chunks are drawn
   * from. One asked for and not there (or refused: a link out of the folder) is '' — the page draws otherwise once it is */
  const used = new Map();
  const missed = (/** @type {string} */ file) => { if (!used.has(file)) used.set(file, ''); };
  /** @type {Map<string, string>} */
  let copies = new Map();
  const swap = (/** @type {string} */ file) => {
    if (clipKind(file) === 'video') videos.add(file);
    if (!used.has(file)) used.set(file, signature(file));
    return copies.get(file) ?? null;
  };
  /* `browsers` (a BrowserPool): the render borrows `workers` of its browsers, draws in a tab of its own in each, and
     gives them back; else it starts its own and closes them */
  const pool = opts.browsers ?? null;
  const lent = pool ? await pool.take(Math.max(1, Number(opts.workers ?? 1))) : [];
  let failed = true;
  let probe;
  try {
    probe = await open(target, { ...(opts.root ? { root: opts.root } : {}), swap, missed, ...(pool ? { browser: lent[0] } : {}) });
  } catch (e) {
    await pool?.give(lent, { retire: true });
    throw e;
  }
  const { entry, site, browser, isFilm, root } = probe;
  /* a burned-in render names the project it is for, not the page drawn for it */
  const dir = opts.nameAs?.dir ?? probe.dir;
  const name = opts.nameAs?.name ?? probe.name;
  const meta = probe.film.meta;
  await probe.film.close();

  /* 29.97 is 30000/1001, as the footage shot at it is (rate.mjs) */
  const rate = exactRate(Number(opts.fps ?? 30));
  const fps = rate.fps;
  /* a page without a duration has no end: it is rendered by a range */
  const end = meta.duration ?? Infinity;
  if (!range && !opts.ranges && meta.duration == null) { await probe.close(); await pool?.give(lent); throw new UsageError('this page has no duration, so it has no end: give a range to render, e.g. openfilm render 0-6'); }
  let selection = null;
  try { if (opts.ranges) selection = renderSelection(opts.ranges, fps, end); }
  catch (e) { await probe.close(); await pool?.give(lent); throw e; }
  const [from, to] = selection ? [0, selection.duration] : range ? [range[0], Math.min(range[1], end)] : [0, end];
  const f0 = Math.round(from * fps);
  const f1 = Math.round(to * fps);
  const total = f1 - f0;
  if (total <= 0) { await probe.close(); await pool?.give(lent); throw new UsageError(`nothing to render between ${fmt(from)} and ${fmt(to)}${meta.duration != null ? `: the film is ${fmt(meta.duration)} long` : ''}`); }
  if (range && range[1] > end) console.error(`openfilm render: ${fmt(range[0])}-${fmt(range[1])} runs past the film's end (${fmt(meta.duration)}): rendered to there`);
  const scale = opts.scale ?? (opts['4k'] ? 3840 / meta.width : 1);
  const samples = Math.max(1, Number(opts.samples ?? (opts.blur ? 8 : 1)));
  const shutter = Number(opts.shutter ?? 0.5);
  const alpha = !!opts.alpha;
  /* the whole film is the person's, beside film.html; a stretch rendered to check something stays in the tool's folder */
  const out = resolve(opts.out ?? (range
    ? join(outDir(dir, 'render'), `${name}-${from}-${to}${alpha ? '.webm' : '.mp4'}`)
    : join(dir, `${name}${alpha ? '.webm' : '.mp4'}`)));
  mkdirSync(dirname(out), { recursive: true });
  const container = FORMATS[extname(out).toLowerCase()];
  if (!container) { await probe.close(); await pool?.give(lent); throw new UsageError(`can't write ${extname(out)}: use .mp4, .webm or .mov`); }
  if (alpha && extname(out).toLowerCase() === '.mp4') { await probe.close(); await pool?.give(lent); throw new UsageError('mp4 has no transparency: write .webm or .mov with --alpha'); }
  /* a host may encode the container its own way (Studio's export: another codec, a quality, a frame around the film),
     and gets exactly that; else the picture goes through the graphics chip when it can */
  const own = { ...container, ...opts.format };
  /* `clear` (with `alpha`): the format for a page that lets anything through. The page is drawn with `format` while
     every frame is opaque, each frame's alpha read as it is drawn; at the first pixel that shows through it is drawn
     again with `clear`, in the same tabs (an editing project's page: H.264 when it can, PNG with its alpha when not).
     The result says which (`clear`) */
  const clearFormat = alpha && opts.clear ? { ...container, ...opts.clear } : null;
  let clear = false;
  const evenSize = (/** @type {number} */ n) => n - (n % 2);
  /* the size as it will be written, not as the maths says: the chip is asked about this one, and the summary names it */
  const size = { w: evenSize(Math.round(meta.width * scale)), h: evenSize(Math.round(meta.height * scale)) };
  const chip = opts.format || opts.hardware === false ? null : await chipFormat(extname(out).toLowerCase(), size, fps);
  let format = chip ? { ...own, ...chip.format } : own;
  /* In a forked render worker the parent's verified ffmpeg fallback is not inherited: trial NVENC here once so
     encodePicture resolves the bundled NVENC 13.0 compatibility binary (resources/runtime/nvenc/ffmpeg.exe) instead
     of failing on a bundled ffmpeg that requires a newer driver and dropping to slow browser screenshots. */
  const nvencIdx = format.video.lastIndexOf('-c:v');
  if (nvencIdx >= 0 && String(format.video[nvencIdx + 1] || '').endsWith('_nvenc')) {
    await ensureEncoderWorks(String(format.video[nvencIdx + 1]));
  }
  let encoder = chip?.encoder ?? encoderOf(own.video);
  let onChip = !!chip;
  const workers = Math.max(1, Math.min(pool ? lent.length : Number(opts.workers ?? defaultWorkers(machine(), total)), total));
  /** @type {string[]} videos whose copy could not be made: drawn as they are, said as it happens and in the result */
  const uncopied = [];
  /* the videos get copies this browser plays: those it does not decode here (ProRes; HEVC without a chip for it), and
     for a render of more than a moment those that seek slowly (seekable.mjs). A film's video clips load only when
     their time comes, so they are read from film.html (a page drawn around the project's film, as a burned-in
     subtitle export is, reads the project's); a page's own videos are the ones it asked for. filmVideos leaves out
     a clip with data-source: its picture is the source page the timeline draws, so no copy is made for it; the
     sound still comes from its file, mixed below from filmSound — a copy never carried the sound */
  /* 归一钩子（C 级 P1）：严格门槛拒绝的源片，先归一成 h264 / yuv420p / 无音轨 / bt709 / 帧率对齐，再交给 native。
     同一源片在一次导出里只归一一次，产物进 .film/cache/conform；HHAI_EXPORT_COMPOSER=off 时完全不介入 */
  const conformed = new Map();
  const conformer = process.env.HHAI_EXPORT_COMPOSER === 'off' ? null : (src) => {
    if (!conformed.has(src)) {
      conformed.set(src, conformSource(root, src, {
        fps, size, cacheDir: join(root, '.film', 'cache', 'conform'), signal: opts.signal,
      }).catch(() => null));
    }
    return conformed.get(src);
  };
  const nativeBaseOk = process.env.HHAI_NATIVE_PICTURE !== '0' && isFilm && entry === FILM_FILE &&
    !opts.root && !opts.nameAs && !selection && !alpha && !opts.clear && !opts.fine &&
    !opts.fxAnimations?.length && !cssTextOfEffects(opts.fxCss) && samples === 1 && extname(out) === '.mp4';
  let native = nativeBaseOk && scale === 1 && size.w === meta.width && size.h === meta.height &&
    (format.pix === 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p' ||
     format.pix === `scale=${size.w}:${size.h}:flags=lanczos,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${FRAMES_709}`)
    ? await nativeSource(root, size, end, fps, opts.signal, f0, f1, { conform: conformer }) : null;
  /* Direct native path with scale / clip-path inset / box placement: avoids drawing 4K footage frame-by-frame
     through Chromium screenshots when exporting at 480p/720p or after trimming the frame edges. */
  if (!native && nativeBaseOk && /format=yuv420p/.test(format.pix || '')) {
    native = await nativeSource(root, size, end, fps, opts.signal, f0, f1, { stage: { w: meta.width, h: meta.height }, conform: conformer });
  }
  if (process.env.HHAI_COMPOSER_DEBUG === '1') {
    console.error(`openfilm composer: 原生计划 ${native ? `${native.length} 段` : 'null'}（nativeBaseOk=${nativeBaseOk}，stage=${meta.width}x${meta.height}，size=${size.w}x${size.h}，fps=${fps}，end=${end}，f0=${f0}，f1=${f1}）`);
  }
  /* 直通（stream-copy.mjs）：整片都是已按导出参数编好的素材、每个切点都落在关键帧上时，导出只是把源片段接起来——
     不画、不编码，分钟级的导出变成秒级。任何一条不满足就往下走，照原样逐帧画，一行不少 */
  if (opts.passthrough && isFilm && entry === FILM_FILE && !opts.root && !opts.nameAs && !alpha && !opts.fine
    && !selection && !opts.clear && !cssTextOfEffects(opts.fxCss) && !opts.fxAnimations?.length && samples === 1
    && extname(out) === '.mp4' && Number.isFinite(end) && f0 === 0 && f1 === Math.round(end * fps)) {
    const passed = await passThrough({ root, probe, out, format, opts, meta, end, fps, size });
    if (passed.ok) {
      await probe.close();
      await pool?.give(lent);
      return { out, encoder: 'copy', nativeFrames: passed.frames, cudaFrames: 0, cachedFrames: 0, lines: passed.lines };
    }
    /* 为什么没用直通，只在问的时候说（HHAI_COPY_DEBUG=1），否则每部不合条件的片子都要在日志里解释一遍 */
    if (passed.reason && process.env.HHAI_COPY_DEBUG === '1') console.error(`openfilm render: 直通不用：${passed.reason}；照原样逐帧画`);
  }
  let nativeFrames = 0;
  let cudaFrames = 0;
  let allowCuda = size.w*size.h >= 3840*2160 && process.env.HHAI_CUDA_PICTURE !== '0';
  let cachedFrames = 0;
  const composite = native?.some(p=>p.browser && p.a<f1 && p.b>f0);
  if (native) for (const clip of native) if (!clip.browser) used.set(clip.path, signature(clip.path));
  if ((!native || composite) && opts.seekable !== false) {
    const film = isFilm ? entry : opts.root ? FILM_FILE : null;
    const files = [...new Set([...videos, ...(film ? filmVideos(root, film) : [])])];
    /* one the browser does not decode then fails its first frame, by its clip (timeline.mjs): never drawn black */
    const failed = (/** @type {string} */ file) => {
      uncopied.push(file);
      console.error(`openfilm render: ${shown(file)}: a copy this browser plays could not be made, so it is drawn as it is`);
    };
    try {
      copies = await browserCopies(browser, site.url, root, files, { signal: opts.signal, slow: total >= fps * 2, fine: !!opts.fine, failed });
    } catch (e) {
      await probe.close();
      await pool?.give(lent, { retire: true });
      throw e;
    }
  }

  if (!process.stderr.isTTY && !opts.onProgress) process.stderr.write(`  rendering ${total} frames with ${workers} browser${workers > 1 ? 's' : ''}…\n`);
  /* the film in chunks, kept when the render stops: the next render of `out` (or of `resumeAs`, a host writing a
     partial file first) with the same settings, from files as they were, draws only the chunks not there
     (render-resume.mjs). A pool's process draws several renders at once, each into a folder of its own */
  const store = chunkStore(outDir(dir, 'render'), opts.resumeAs ?? out, extname(out));
  const work = store.folder;
  // Avoid starting a fresh hardware encoder for every second of a short shot; pure native segments run without
  // per-chunk NVENC restarts (5s chunks keep memory bounded while keeping one encoder session most of the time).
  const mergeFrames=native && !composite ? Math.round(5*fps) : workers===1 && encoder==='h264_nvenc' ? Math.round(3*fps) : 0;
  const chunks = pictureChunks(chunksOf(f0, f1, fps), native,mergeFrames);
  const settingsFor = (/** @type {typeof format} */ f) => settingsOf({ entry, root, frames: [f0, f1], fps: ffmpegRate(rate), size, scale, samples, shutter, alpha,
    duration: Number.isFinite(end) ? end : null, fine: !!opts.fine, spans: selection?.spans ?? null, format: f,
    ...(native ? { nativePicture: native,...(mergeFrames ? {mergeFrames} : {}) } : {}), ...(alpha && samples > 1 ? { alphaMix: 1 } : {}) });
  /* chunks a render that stopped drew with alpha, or without the chip after it gave up, are drawn on so */
  if (clearFormat && store.kept === settingsFor(clearFormat)) { clear = true; format = clearFormat; encoder = encoderOf(format.video); }
  else if (chip && store.kept === settingsFor(own)) { onChip = false; format = own; encoder = encoderOf(own.video); }
  let reused = 0;
  let done = 0;
  let drawn = 0;
  /* a terminal gets a live counter; an agent's shell (no TTY) a line every tenth, so a long render never looks hung */
  let t0 = Date.now();
  let told = 0;
  const progress = (count=1) => {
    done+=count;
    drawn+=count;
    if (drawn === count) t0 = Date.now(); // the rate from the first completed work, excluding browser startup
    /* a host showing its own progress (Studio's export) is told each frame, and the terminal is left alone */
    if (opts.onProgress) { opts.onProgress(done, total); return; }
    if (process.stderr.isTTY) { process.stderr.write(`\r  ${done}/${total} frames`); return; }
    const tenth = Math.floor((done / total) * 10);
    if (tenth > told && done < total) {
      told = tenth;
      const left = ((Date.now() - t0) / Math.max(1, drawn - 1)) * (total - done) / 1000;
      process.stderr.write(`  ${done}/${total} frames · about ${Math.ceil(left)} s left\n`);
    }
  };
  const problems = [];
  /** @type {Awaited<ReturnType<typeof toLoudness>> | null} */
  let loud = null;
  /* cancelled (`signal`): stop now, not once every browser has drawn the frame it is on; the finally closes them */
  const cancelled = opts.signal?.aborted ? Promise.reject(new Error('cancelled'))
    : new Promise((_, fail) => opts.signal?.addEventListener('abort', () => fail(new Error('cancelled')), { once: true }));
  cancelled.catch(() => {});
  /** @type {import('playwright-core').Browser[]} */
  const browsers = [];
  /** @type {FilmPage[]} the tabs drawing, closed at the end (a pool's browsers stay open) */
  const tabs = [];
  /* what is left of a step given up fails as the browsers close: that is no one's error */
  /* a browser that closes while drawing (a crash, or the system ending it for memory) ends the render at once: its tab may never
     answer again, and nothing it was drawing is waited for */
  const gone = new Error('the browser drawing the page closed (it crashed, or the system ended it)');
  /** @type {(e: Error) => void} */
  let crash = () => {};
  const crashed = new Promise((_, fail) => { crash = fail; });
  crashed.catch(() => {});
  /** @type {(() => void)[]} */
  const unwatch = [];
  const watch = (/** @type {import('playwright-core').Browser} */ b) => {
    /* ended for the memory the page took: said so, and not drawn again in new browsers (browserFailed) */
    const closed = () => crash(memoryError(b) ?? gone);
    b.on('disconnected', closed);
    unwatch.push(() => b.off('disconnected', closed));
    if (!b.isConnected()) closed();
  };
  const unlessCancelled = (/** @type {Promise<any>} */ step) => { step.catch(() => {}); return Promise.race([step, cancelled, crashed]); };
  try {
    /* a browser each: pages sharing one browser share its GPU process, and stop getting faster after three or four */
    const more = native && !composite ? [] : pool ? lent.slice(1, workers) : await unlessCancelled(Promise.all(Array.from({ length: workers - 1 }, () => launch().then((b) => { browsers.push(b); return b; }))));
    for (const b of [browser, ...more]) watch(b);
    const opening = [browser, ...more].map((b) => FilmPage.open(b, site.url, entry, { scale, transparent: alpha, fps }).then((p) => { tabs.push(p); return p; }));
    const pages = await unlessCancelled(Promise.all(opening));
    /* a film paints its stage behind its clips (black, or its own background): with alpha, only what the clips draw is kept */
    if (alpha && isFilm) await Promise.all(pages.map((p) => p.page.addStyleTag({ content: 'html, body { background: transparent !important; }' })));
    /* P5 烘焙层：只画一层时，别的片段不画（布局与动画时钟保留），输出带 alpha 交给合成 */
    if (opts.only && isFilm) await Promise.all(pages.map((p) => p.page.addStyleTag({ content: onlyClipCss(opts.only) })));
    /* E-10b: bake the effect CSS the editor previewed into the frames. The patch is computed by the one composer the
       editor uses (composeFxCss) and sent with the export, so there is no second implementation here to drift.
       `!important` wins over the clip's inline style, but never touches opacity — the renderer's own fades keep that. */
    const fxCssText = cssTextOfEffects(opts.fxCss);
    if (fxCssText) await Promise.all(pages.map((p) => p.page.addStyleTag({ content: fxCssText })));
    /* E-13: keyframed effects arrive as animations the timeline holds on the film's clock; created before any frame is
       drawn, so no frame shows a value the document never asked for. */
    if (opts.fxAnimations?.length) {
      await Promise.all(pages.map((p) => p.page.evaluate((list) => window.__filmFxAnimations?.(list), opts.fxAnimations)));
    }
    /**
     * The chunks not there yet, encoded with `f`, each tab taking the next in turn: one that fails stops the others
     * before its error is told. Those drawn with `f` before (a render that stopped) are counted done.
     * @param {typeof format} f @param {boolean} opaque
     */
    const encodeAll = async (f, opaque) => {
      await store.start(settingsFor(f));
      const left = chunks.filter((c) => !store.done(c));
      reused = chunks.length - left.length;
      done = total - left.reduce((n, c) => n + c.b - c.a, 0);
      drawn = 0;
      told = Math.floor((done / total) * 10);
      if (reused && !opts.onProgress && !process.stderr.isTTY) process.stderr.write(`  ${done} of ${total} frames were drawn by a render that stopped: drawing the rest\n`);
      if (done) opts.onProgress?.(done, total);
      const stop = new AbortController();
      const quit = () => stop.abort();
      opts.signal?.addEventListener('abort', quit, { once: true });
      nativeFrames = 0;
      cudaFrames = 0;
      cachedFrames = 0;
      const cache = native && pictureCache(dir,f,fps,stop.signal).catch(()=>null);
      /* Pure native segments encode in ffmpeg straight from the source files: run them on a single queue so one
         NVENC session is open at a time (concurrent browser sessions starved each other and dropped exports to x264). */
      const queuePages = native && !composite ? pages.slice(0, 1) : pages;
      const runs = queuePages.map(async (film) => {
        let direct = native;
        const lookup = await cache;
        for (let c = left.shift(); c && !stop.signal.aborted; c = left.shift()) {
          const clip = direct && pictureSegment(direct,c);
          if (clip && !clip.browser) {
            try {
              /* 多层段（P3）没有单图缓存键，直接现叠；单层仍走原来的分段缓存 */
              const cached = clip.multi ? null : lookup && await lookup(clip,c,store.drawing(c)).catch(()=>null);
              if (stop.signal.aborted) throw Error('cancelled');
              if (cached?.hit) cachedFrames += c.b-c.a;
              else if (clip.multi) {
                await encodeComposed(direct, c, store.drawing(c), fps, f, stop.signal);
              } else {
                const route=await encodePicture(direct, c, store.drawing(c), fps, f, stop.signal,allowCuda);
                if (route==='cuda') cudaFrames+=c.b-c.a;
                if (route==='retry') allowCuda=false;
                if (cached) await cached.publish().catch(()=>{});
              }
            } catch (error) {
              if (stop.signal.aborted || diskFull(error)) throw error;
              /* 合成层诊断：一段没编成会整片退回页面，这里必须说清是哪一段、为什么（默认只在问了才说） */
              if (process.env.HHAI_COMPOSER_DEBUG === '1') {
                console.error(`openfilm composer: 原生段 ${c.a}-${c.b} 失败，退回页面：${error instanceof Error ? error.message : error}`);
              }
              direct = null;
            }
            if (direct) {
              store.finished(c, used);
              nativeFrames += c.b - c.a;
              // Worker IPC should report the entire completed chunk atomically.
              // Callers relying on per-frame callbacks keep the previous contract.
              if (opts.batchProgress) progress(c.b-c.a);
              else for (let i=c.a;i<c.b;i++) progress();
              continue;
            }
          }
          /* PNG only where it is the only way: transparency, and a 4:4:4 output (ProRes) that a 4:2:0 JPEG would
             spoil. Everywhere else a high-quality JPEG: same frame, a quarter of the time (measured 1080p: 19 → 72 fps) */
          const still = alpha || /444/.test(format.pix ?? '') || opts.pngStill ? 'png' : 'jpeg';
          await encode({ film, a: c.a, b: c.b, file: store.drawing(c) }, { fps, rate, samples, shutter, alpha, duration: end, first: f0, format: f, onFrame: progress, still, quality: opts.stillQuality ?? (opts.fine ? 100 : 95), opaque, signal: stop.signal,
            sourceFrame: selection ? (frame) => selectionFrame(selection.spans, frame) : (frame) => frame });
          store.finished(c, used);
        }
      });
      try {
        await unlessCancelled(Promise.all(runs));
      } catch (e) {
        stop.abort();
        if (e !== gone) await Promise.allSettled(runs);
        throw e === gone ? e : outOfMemory(e, pages.length);
      } finally {
        opts.signal?.removeEventListener('abort', quit);
      }
    };
    /** The frames with `f`, watched for a pixel that shows through while the page may be opaque. @param {typeof format} f */
    const drawAll = async (f) => {
      if (!clearFormat || clear) return encodeAll(f, false);
      try {
        await encodeAll(f, true);
      } catch (e) {
        if (/** @type {{ code?: unknown }} */ (e)?.code !== 'CLEAR') throw e;
        /* a pixel shows through: every part stopped between two frames, and the frames are drawn again with alpha */
        clear = true;
        format = clearFormat;
        encoder = encoderOf(format.video);
        await encodeAll(format, false);
      }
    };
    try {
      await drawAll(format);
    } catch (e) {
      /* the chip's encoder gave up partway (a driver, a size it does not take): the frames again without it, and the
         rest of this launch does without it */
      if (!chip || !onChip || clear || opts.signal?.aborted || diskFull(e) || !/^ffmpeg/.test(e instanceof Error ? e.message : '')) throw e;
      broken(chip.encoder);
      onChip = false;
      format = own;
      encoder = encoderOf(own.video);
      await drawAll(format);
    }
    if (process.stderr.isTTY && !opts.onProgress) process.stderr.write('\n');
    for (const p of pages) problems.push(...p.problems);

    const allClips = opts.silent ? [] : await filmSound(probe, selection ? 0 : from);
    const clips = selection ? selectionClips(allClips, selection.spans) : allClips;
    if (opts.signal?.aborted) throw new Error('cancelled');
    const sound = clips.length ? join(work, `sound${extname(out) === '.mp4' ? '.m4a' : extname(out) === '.webm' ? '.webm' : '.wav'}`) : null;
    /* --loudness: the mix as it is (32-bit float: sounds added together pass full scale), brought to the target as it
       is encoded; the picture is not touched */
    if (sound && opts.loudness != null) {
      const wav = join(work, 'mix.wav');
      await mix(clips, to - from, wav, ['-c:a', 'pcm_f32le']);
      loud = await toLoudness(wav, sound, format.audio, { lufs: opts.loudness, signal: opts.signal });
    } else if (sound) await mix(clips, to - from, sound, format.audio);
    const after = [...format.tag, ...(extname(out) === '.mp4' ? ['-movflags', '+faststart'] : [])];
    /* the parts straight into `out`, with the sound: a page's frames are on the disk twice at most while it is written,
       not three times (a long page drawn as PNG for an editing project is gigabytes). A part with nothing to add is
       `out` already, moved into place */
    const parts = chunks.map((c) => store.file(c));
    if (parts.length > 1 || sound || after.length || !moved(parts[0], out)) {
      /* names, not paths: concat reads them beside the list, and a path can hold a `'` (C:\\Users\\O'Brien) */
      if (parts.length > 1) writeFileSync(join(work, 'list.txt'), parts.map((p) => `file '${basename(p)}'`).join('\n'));
      const video = parts.length > 1 ? ['-f', 'concat', '-safe', '0', '-i', join(work, 'list.txt')] : ['-i', parts[0]];
      await ffmpeg([...video, ...(sound ? ['-i', sound, '-map', '0:v', '-map', '1:a'] : []), '-c', 'copy', ...after, out]).done;
    }
    failed = false;
  } finally {
    for (const off of unwatch) off();
    /* a render that ended takes its chunks away, and so does one cancelled on purpose (a 4K export's chunks are tens of
       GB, out of sight); one that stopped on its own (an error, a crash, the app quit) keeps those it finished for the next */
    const preserve=opts.resumeAs && opts.signal?.reason==='studio-shutdown';
    store.close(!failed || (!!opts.signal?.aborted && !preserve));
    await Promise.allSettled(browsers.map((b) => b.close()));
    if (pool) await Promise.allSettled(tabs.map((p) => p.close()));
    await probe.close();
    /* a render that failed or was cancelled may have left a browser stuck: those are not lent again */
    await pool?.give(lent, { retire: failed });
  }
  const seconds = (Date.now() - started) / 1000;
  return {
    out,
    encoder,
    nativeFrames,
    cudaFrames,
    cachedFrames,
    ...(selection ? { ranges: selection.spans.map((part) => [part.from, part.to]) } : {}),
    ...(clearFormat ? { clear } : {}),
    lines: [
      `→ ${shown(out)}`,
      `  ${total} frames · ${fmt(to - from)} at ${Number(fps.toFixed(3))} fps · ${size.w}×${size.h}${samples > 1 ? ` · ${samples} samples/frame` : ''}${alpha ? ' · alpha' : ''} · ${workers} worker${workers > 1 ? 's' : ''} · ${encoder} · ${seconds.toFixed(1)} s`,
      ...loudnessLines(opts.loudness, loud, opts.silent),
      ...(reused ? [`  ${reused} of ${chunks.length} chunks were drawn by a render that stopped, and used`] : []),
      ...uncopied.map((file) => `✗ copy: ${shown(file)}: could not be made, drawn as it is`),
      ...problems.map((p) => `✗ ${p.kind === 'request' ? 'request' : 'page'}: ${p.message}`),
    ],
  };
}

/**
 * What --loudness did, as render's lines: the sound before and after, and whether it landed.
 * @param {number | undefined} lufs @param {{ before: { lufs: number, peak: number }, after: { lufs: number, peak: number } } | null} loud @param {boolean} [silent]
 */
function loudnessLines(lufs, loud, silent) {
  if (lufs == null || silent) return [];
  if (!loud) return [`! --loudness: the film has no sound to bring to ${lufs} LUFS`];
  if (!Number.isFinite(loud.before.lufs)) return [`! --loudness: the film's sound is silent, left as it is`];
  const landed = Math.abs(loud.after.lufs - lufs) <= LOUDNESS_SLACK && loud.after.peak <= TRUE_PEAK;
  return [`♪ sound at ${lufs} LUFS: ${loudnessText(loud.before)} → ${loudnessText(loud.after)}`,
    ...(landed ? [] : [`! the sound did not land on ${lufs} LUFS under ${TRUE_PEAK} dBTP: a stretch may be clipped or far louder than the rest; look at the mix`])];
}

/**
 * One browser per three cores, at most six, and memory to spare (a page with its media takes 1.5 GB or more, and the
 * encoder and the person's own apps need theirs): a render leaves the computer usable while it runs.
 */
/** The memory a browser drawing a film takes, with its share of the encoding (a 1080p film's page measured 1.1 GB). */
const WORKER_MEMORY = 1.5 * 2 ** 30;
/** Memory left free for the person's own apps. */
const RESERVE = 2 * 2 ** 30;
/** Frames worth a browser of their own: for fewer, starting one costs more than it saves. */
const FRAMES_PER_WORKER = 60;
/** More browsers stop drawing faster: they share one graphics chip (measured: three draw twice as fast as one;
 * past six, slower, and eight ran out of resources). A film drawn through the page (layers, effects: no native
 * picture) gains up to 6: 4 browsers 21.4 frames/s, 6 browsers 24.4, 8 back to 22.4 on a 1080p30 film, RTX 2060. */
const MAX_WORKERS = 6;

/**
 * What a render may use of this machine: its performance cores (Apple silicon's efficiency cores are slow for
 * drawing; elsewhere a core is two threads) and the memory free now. On a Mac `os.freemem()` counts only memory never
 * used, a fraction of what is free: the system's own share of free memory is read instead.
 */
export function machine() {
  const sysctl = (/** @type {string} */ name) => Number(spawnSync('sysctl', ['-n', name], { encoding: 'utf8', timeout: 2000 }).stdout?.trim());
  let cores = Math.max(1, Math.floor(availableParallelism() / 2));
  let available = freemem();
  if (process.platform === 'darwin') {
    const performance = sysctl('hw.perflevel0.physicalcpu');
    if (performance > 0) cores = performance;
    const free = sysctl('kern.memorystatus_level');
    if (free > 0 && free <= 100) available = (totalmem() * free) / 100;
  }
  return { cores, available };
}

/**
 * How many browsers draw a render: one for each performance core but one (the person keeps one), as many as the
 * memory free now holds with room left for the person's apps, and enough frames for each; at most six. The
 * computer stays usable while it renders: a render takes only memory that is free when it starts.
 * @param {{ cores: number, available: number }} [budget] @param {number} [frames]
 */
export function defaultWorkers({ cores, available } = machine(), frames = Infinity) {
  return Math.max(1, Math.min(MAX_WORKERS, cores - 1, Math.floor((available - RESERVE) / WORKER_MEMORY), Math.floor(frames / FRAMES_PER_WORKER)));
}

/** What a part drawn opaque (render's `clear`) stops with: a pixel that shows through, or alpha that could not be read. @param {string} where */
const showsThrough = (where) => Object.assign(new Error(`a pixel shows through ${where}`), { code: 'CLEAR' });

/**
 * Each frame's least alpha, read as the frames are drawn: an ffmpeg beside the encoder takes the same pictures (a
 * picture with nothing clear comes from the browser as a PNG with no alpha, read as opaque). It starts at the first
 * picture (no probing: the stream is known), decodes one at a time (threads would hold a dozen back) and says each
 * frame's at once (`direct`: not held for a buffer to fill), so a render stops a few frames after a pixel shows
 * through. `clear` turns true at that pixel; `read` counts the frames read; `ended`, its exit code.
 */
function alphaWatch() {
  const proc = spawn(ffmpegPrograms().ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-probesize', '32', '-analyzeduration', '0', '-threads', '1', '-f', 'image2pipe', '-c:v', 'png', '-i', '-',
    '-vf', 'format=rgba,alphaextract,format=gray,signalstats,metadata=print:key=lavfi.signalstats.YMIN:file=-:direct=1', '-f', 'null', '-'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  proc.stdin.on('error', () => {});
  const watch = { proc, read: 0, clear: false, ended: new Promise((done) => { proc.on('error', () => done(-1)); proc.on('close', (code) => done(code)); }) };
  let rest = '';
  proc.stdout.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const m = /YMIN=(\d+)/.exec(line);
      if (!m) continue;
      watch.read++;
      if (Number(m[1]) < 255) watch.clear = true;
    }
  });
  return watch;
}

/** Frames [a, b) of one page into one file; sub-frames are averaged by ffmpeg (tmix) and every n-th kept. */
async function encode({ film, a, b, file }, { fps, rate, samples, shutter, alpha, duration, first = a, format, onFrame, still, quality = 95, opaque, signal, sourceFrame = (frame) => frame }) {
  /* a 4:2:0 picture wants even dimensions. A --scale between two pixels (1920 x .667) makes the browser's surface
     1281 wide: the file was written, and every strict H.264 encoder after it said `width not divisible by 2`.
     Crop the odd last column or row on the way in: scaling 1281 to 1280 would resample the whole frame, a crop keeps
     every pixel as drawn. An even size is left alone. */
  const even = 'crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0,';
  const blur = samples > 1 ? `tmix=frames=${samples},select='eq(mod(n\\,${samples})\\,${samples - 1})',setpts=N/((${ffmpegRate(rate)})*TB),` : '';
  /* Chromium omits PNG's alpha plane for an entirely opaque frame. Reinitializing on that format change resets
     tmix and select's frame index, losing samples or even every frame of a short transparent export. */
  const enc = ffmpeg(['-f', 'image2pipe', '-framerate', ffmpegRate(rate, samples), '-c:v', still === 'png' ? 'png' : 'mjpeg',
    ...(alpha && samples > 1 ? ['-reinit_filter', '0'] : []), '-i', '-',
    '-vf', even + (alpha && samples > 1 ? `${alphaCompositeFilter(blur.slice(0, -1))},` : blur) + format.pix, '-r', ffmpegRate(rate), ...format.video, file], { input: true });
  /* a page drawn opaque: its alpha read beside the encoder, every frame */
  const watch = opaque ? alphaWatch() : null;
  /* a cancelled render stops its encoder at once: the frames ffmpeg still holds are thrown away, not encoded (a 4K
     encode takes seconds to drain); the chunk it was writing goes with it (see render's finally) */
  let stopped = false;
  const stop = () => { stopped = true; kill(enc.proc); if (watch) kill(watch.proc); };
  enc.proc.stdin.on('error', () => {});
  /* a watch that ends before the last frame cannot say the page is opaque */
  const unwatched = watch?.ended.then(() => { throw showsThrough('(its alpha could not be read)'); });
  unwatched?.catch(() => {});
  /* an ffmpeg that ends before its last frame (not found, an encoder that fails to start) never drains its input:
     the frame being written fails with ffmpeg's own error instead of waiting for it forever */
  const ended = enc.done.then(() => { throw new Error('ffmpeg ended before the last frame'); });
  ended.catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  /* where a frame's time goes: asking the page for its picture, the CDP round trip and Chromium's encode, and handing
     the bytes to ffmpeg (whose encode runs behind the pipe). Printed once a part is done: the number that says whether
     the frame channel or the encoder is the cost. */
  const timings = { frames: 0, seek: 0, capture: 0, write: 0 };
  try {
    /* a tab's first two pictures come out a little off the rest (a transparent page's soft edges, by a level or two):
       two are taken and thrown away first, of the two frames before this part (of its first frame for the render's
       first part), so a frame is the same however many browsers share the render */
    for (const f of [a - 2, a - 1].map((n) => Math.max(first, n))) {
      await film.seek(Math.min(Math.max(0, sourceFrame(f) / fps), duration - 1e-4));
      await film.capture(still === 'png' ? { format: 'png' } : { format: 'jpeg', quality });
    }
    for (let f = a; f < b; f++) {
      if (signal?.aborted) {
        stop();
        throw new Error('cancelled');
      }
      if (watch?.clear) {
        stop();
        throw showsThrough(`by ${fmt(sourceFrame(f) / fps)}`);
      }
      for (let k = 0; k < samples; k++) {
        const t = (sourceFrame(f) + (samples > 1 ? (k / samples - 0.5) * shutter : 0)) / fps;
        const asked = Date.now();
        await film.seek(Math.min(Math.max(0, t), duration - 1e-4));
        const caught = Date.now();
        const frame = await film.capture(still === 'png' ? { format: 'png' } : { format: 'jpeg', quality });
        const pictured = Date.now();
        await Promise.race([write(enc.proc.stdin, frame), ended]);
        const piped = Date.now();
        timings.frames += 1;
        timings.seek += caught - asked;
        timings.capture += pictured - caught;
        timings.write += piped - pictured;
        if (watch) await Promise.race([write(watch.proc.stdin, frame), unwatched]);
      }
      onFrame();
    }
  } finally {
    signal?.removeEventListener('abort', stop);
    enc.proc.stdin.end();
    watch?.proc.stdin.end();
    /* stopped: told once ffmpeg has exited, so the part it was writing can be removed (Windows keeps a file open
       until then, and a kill there takes a moment) */
    if (stopped) await Promise.allSettled([enc.done, watch?.ended]);
  }
  await enc.done;
  if (timings.frames > 0) {
    const per = (/** @type {number} */ ms) => Math.round(ms / timings.frames);
    process.stderr.write(`  frame channel: ${timings.frames} frames · seek ${per(timings.seek)} ms · picture (CDP + encode) ${per(timings.capture)} ms · pipe ${per(timings.write)} ms per frame\n`);
  }
  /* opaque only when every frame was read and none let anything through */
  if (watch) {
    const code = await watch.ended;
    if (watch.clear) throw showsThrough('in its last frames');
    if (code !== 0 || watch.read !== (b - a) * samples) throw showsThrough(`(its alpha could not be read: ${watch.read} of ${(b - a) * samples} frames, exit ${code})`);
  }
}
