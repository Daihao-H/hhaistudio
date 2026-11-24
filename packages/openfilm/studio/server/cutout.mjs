// @ts-check
/**
 * A video clip's cutout, made here: one frame of the video, its background taken out by the local BiRefNet model
 * (src/local-cutout.mjs), kept as the clip's mask (R4's first stage: a still, not every frame).
 *
 *   POST /api/cutout { folder, src, at?, feather?, region?, taskId? }   → { src, kept, width, height, kind, region }:
 *     a frame (or a picture) cut out; `region` is a painted mask (white keeps), `taskId` names where the run has got
 *     to (see src/cutout-progress.mjs)
 *   POST /api/cutout { folder, mask, feather }        → the same, its alpha blurred afresh from the kept original
 *
 * `folder` is the project's folder (as /api/local-models/generate's), `src` a video in it. The cutout keeps the
 * model's own result in `.film/cutout/<name>.png`, and writes what the clip shows to `assets/image/<name>-cutout.png`.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILM_FILE, clipKind } from '../../src/film-doc.mjs';
import { LocalError } from '../../src/local-errors.mjs';
import { beginCutout, endCutout, reportCutout } from '../../src/cutout-progress.mjs';
import { ffmpegPrograms } from '../../src/ffmpeg-bin.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { answer, localModels } from './local-models.mjs';
import { TOOL_DIR } from './projects.mjs';

/** The engine run in a process of its own (src/local-run.mjs), stopped with `signal`. */
const RUN = fileURLToPath(new URL('../../src/local-run.mjs', import.meta.url));
/** The cutout's own folder in the project, and where what a clip shows goes. */
const KEEP = `${TOOL_DIR}/cutout`;
const SHOWN = 'assets/image';
const FEATHER_MAX = 20;

/** The run of the local model, its last line the JSON it answered; what it prints meanwhile (progress) to `onLine`. */
function runLocal(/** @type {string[]} */ args, /** @type {AbortSignal} */ signal, /** @type {(line: string) => void} */ onLine = () => {}) {
  return new Promise((done, fail) => {
    /* 打包后 process.execPath 是 HHAIStudio.exe 本身：不给 ELECTRON_RUN_AS_NODE 时子进程按 GUI 启动（local-models.mjs） */
    const child = execFile(process.execPath, [RUN, ...args], { signal, maxBuffer: 64 << 20, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (e, stdout, stderr) => {
      const line = String(stdout).trim().split('\n').at(-1) ?? '';
      let out = null;
      try { out = JSON.parse(line); } catch { /* it died before it said */ }
      if (out && !out.error) done(out);
      else if (out?.error) fail(new LocalError(out.code ?? 'engine-failed', out.error, typeof out.action === 'string' ? out.action : '', { detail: out.detail ?? '' }));
      else {
        const said = String(stderr ?? '').trim().split('\n').filter((line) => !line.startsWith('@@progress ')).slice(-2).join(' ');
        fail(signal.aborted
          ? new LocalError('cancelled', '这次抠图被停掉了。', '（不用做什么；可以再来一次。）')
          : new LocalError('engine-failed', said || `引擎没有给出结果：${e?.message ?? '无响应'}`, '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail: said }));
      }
    });
    let held = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk) => {
      held += chunk;
      const lines = held.split('\n');
      held = lines.pop() ?? '';
      for (const one of lines) onLine(one);
    });
  });
}

/** ffmpeg run to the end, or stopped with `signal`. */
function runFfmpeg(/** @type {string[]} */ args, /** @type {AbortSignal} */ signal) {
  return new Promise((done, fail) => {
    execFile(ffmpegPrograms().ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], { signal, windowsHide: true }, (e, _stdout, stderr) => {
      if (e) fail(new Error(String(stderr ?? '').trim() || e.message));
      else done(undefined);
    });
  });
}

/** The real path of what is there: `p`, or the nearest ancestor that is. */
function realOfNearest(/** @type {string} */ p) {
  let probe = resolve(p);
  for (;;) {
    try { return realpathSync(probe); } catch {
      const up = dirname(probe);
      if (up === probe) return null;
      probe = up;
    }
  }
}

/** Whether `target` is `root` or inside it, by path segments. */
function insideOf(/** @type {string} */ root, /** @type {string} */ target) {
  const rel = relative(resolve(root), resolve(target));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * A path of the project, from what the page named: relative, no `..`, no backslash; and, once resolved, inside the
 * project even through a link (the nearest existing ancestor's real path says).
 */
function projectPath(/** @type {string} */ root, /** @type {unknown} */ raw) {
  const text = typeof raw === 'string' ? raw.trim().replace(/#.*$/, '') : '';
  if (!text || text.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(text) || text.includes('\\')) {
    throw new HttpError(400, '路径无效，请重新选择。', { code: 'bad-request', action: '用项目里的文件。' });
  }
  const segments = text.split('/').filter((part) => part && part !== '.');
  if (!segments.length || segments.includes('..')) {
    throw new HttpError(400, '路径无效，请重新选择。', { code: 'bad-request', action: '用项目里的文件。' });
  }
  const at = resolve(root, ...segments);
  if (!insideOf(root, at)) throw new HttpError(400, '路径越出了项目目录。', { code: 'bad-request', action: '用项目里的文件。' });
  const realRoot = realOfNearest(root);
  const realAt = realOfNearest(at);
  if (realRoot && realAt && !insideOf(realRoot, realAt)) {
    throw new HttpError(400, '路径越出了项目目录（符号链接指向项目之外）。', { code: 'bad-request', action: '用项目里的文件。' });
  }
  return at;
}

/** A name of the cutout's own from the video's file name: letters, numbers, `.`, `_` and `-`. */
function safeName(/** @type {string} */ rel) {
  const stem = basename(rel, extname(rel));
  const name = stem.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60);
  return name || 'clip';
}

/** The feather this request asks for: 0–20 px (sigma); none said is 0. */
function featherOf(/** @type {unknown} */ raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > FEATHER_MAX) throw new HttpError(400, `feather: 0 到 ${FEATHER_MAX}`, { code: 'bad-request', action: `羽化在 0 到 ${FEATHER_MAX} 之间。` });
  return Math.round(n * 100) / 100;
}

/** The meta kept beside a raw cutout: what the model said of it, for the feather re-runs. */
const metaPath = (/** @type {string} */ root, /** @type {string} */ name) => join(root, KEEP, `${name}.json`);

/** 涂抹蒙版最大 12 MB（4000×4000 的 PNG 也在这个数以内） */
const REGION_MAX = 12 << 20;

/**
 * 画笔涂抹出来的区域：一张白=保留、黑=不要的 PNG/JPEG，按 data URL 送来。没涂就是 null。
 * @param {unknown} raw
 * @returns {Buffer | null}
 */
function regionOf(/** @type {unknown} */ raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const text = typeof raw === 'string' ? raw.trim() : '';
  const at = text.indexOf('base64,');
  if (at < 0 || !/^data:image\/(png|jpeg);base64$/i.test(text.slice(0, at))) {
    throw new HttpError(400, 'region: 涂抹的蒙版无效。', { code: 'bad-request', action: '重新涂一次再抠图。' });
  }
  const bytes = Buffer.from(text.slice(at + 7), 'base64');
  const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!bytes.length || bytes.length > REGION_MAX || (!png && !jpeg)) {
    throw new HttpError(400, 'region: 涂抹的蒙版太大或为空。', { code: 'bad-request', action: '重新涂一次再抠图。' });
  }
  return bytes;
}

/**
 * 让模型的结果只留涂抹处：原来的 alpha 乘上蒙版的灰度（白=1、黑=0），再装回这张图。
 * @param {string} made @param {string} maskFile @param {number} width @param {number} height
 * @param {string} out @param {AbortSignal} signal
 */
async function keepRegion(/** @type {string} */ made, /** @type {string} */ maskFile, /** @type {number} */ width, /** @type {number} */ height, /** @type {string} */ out, /** @type {AbortSignal} */ signal) {
  await runFfmpeg(['-i', made, '-i', maskFile, '-filter_complex',
    `[0:v]format=rgba,split=2[c][a];[a]alphaextract[aa];[1:v]format=gray,scale=${width}:${height}[r];[aa][r]blend=all_mode=multiply[m];[c][m]alphamerge`, '-frames:v', '1', out], signal);
}

/**
 * The cutout the finished one was made from: its raw alpha, now blurred by `feather` and written over the shown file.
 * @param {string} root @param {string} name @param {number} feather @param {AbortSignal} signal
 */
async function featherOut(/** @type {string} */ root, /** @type {string} */ name, /** @type {number} */ feather, /** @type {AbortSignal} */ signal) {
  const raw = join(root, KEEP, `${name}.png`);
  if (!(await stat(raw).catch(() => null))?.isFile()) {
    throw new HttpError(400, '这张抠图的原图已不在，请重新抠一次。', { code: 'bad-request', action: '右键片段，再选「抠图」。' });
  }
  const out = projectPath(root, `${SHOWN}/${name}-cutout.png`);
  await mkdir(dirname(out), { recursive: true });
  if (feather === 0) {
    await copyFile(raw, out);
  } else {
    await runFfmpeg(['-i', raw, '-filter_complex',
      `[0:v]format=rgba,split=2[c][a];[a]alphaextract,gblur=sigma=${feather},format=gray[m2];[c][m2]alphamerge`, '-frames:v', '1', out], signal);
  }
  /** @type {{ kept?: number, width?: number, height?: number } | null} */
  let meta = null;
  try { meta = JSON.parse(await readFile(metaPath(root, name), 'utf8')); } catch { /* made before a meta was kept */ }
  return { src: `${SHOWN}/${name}-cutout.png`, kept: meta?.kept ?? 0, width: meta?.width ?? 0, height: meta?.height ?? 0 };
}

/**
 * `cutout` of a project. Answers itself; a failure is an HttpError with what to do about it.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function cutoutRoute(req, res, parts) {
  if (parts.length !== 0 || req.method !== 'POST') return;
  const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
  const root = resolve(String(body?.folder ?? ''));
  if (!(await stat(join(root, FILM_FILE)).catch(() => null))?.isFile()) {
    throw new HttpError(400, 'folder: 不是一个项目（没有 film.html）。', { code: 'bad-request', action: '从项目里打开片段再抠图。' });
  }
  const feather = featherOf(body?.feather);
  /* 涂抹的区域（可选）：先校验，写进这次的工作目录 */
  const region = regionOf(body?.region);
  /* the page gone (the request closed): the run stops with it */
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  const signal = controller.signal;
  try {
    /* a mask already made: only its alpha blurred afresh */
    if (typeof body?.mask === 'string' && body.mask.trim()) {
      const shown = projectPath(root, body.mask);
      const name = basename(shown).replace(/\.png$/i, '').replace(/-cutout$/, '');
      if (!insideOf(join(root, SHOWN), shown) || `${SHOWN}/${name}-cutout.png` !== relative(root, shown).replace(/\\/g, '/')) {
        throw new HttpError(400, 'mask: 不是这张抠图。', { code: 'bad-request', action: '右键片段，重新选「抠图」。' });
      }
      return json(res, 200, await featherOut(root, name, feather, signal));
    }

    const src = projectPath(root, body?.src);
    const kind = clipKind(src);
    if (kind !== 'video' && kind !== 'still') throw new HttpError(400, 'src: 不是图片或视频。', { code: 'bad-request', action: '选一张图片或一个视频片段。' });
    const source = await stat(src).catch(() => null);
    if (!source?.isFile()) throw new HttpError(400, '这个文件不在项目里了。', { code: 'bad-request', action: '重新选一个文件。' });

    /* a video is cut at one frame (`at`, in its own seconds); a picture is cut as it is */
    let at = 0;
    if (kind === 'video') {
      at = body?.at === undefined || body?.at === null || body?.at === '' ? 0 : Number(body.at);
      if (!Number.isFinite(at) || at < 0) throw new HttpError(400, 'at: 源视频里的秒数，从 0 起。');
    }

    const model = localModels().find((m) => m.kind === 'cutout' && m.installed && m.on);
    if (!model) {
      throw new HttpError(400, '这台电脑上还没有抠图模型。', { code: 'bad-request', action: '到 设置 → 服务 → 本地服务 下载 BiRefNet Lite。' });
    }

    const taskId = typeof body?.taskId === 'string' ? body.taskId : '';
    beginCutout(taskId);
    const name = safeName(src);
    const work = await mkdtemp(join(tmpdir(), 'cutout-'));
    try {
      const frame = kind === 'video' ? join(work, 'frame.png') : src;
      const made = join(work, 'cutout.png');
      if (kind === 'video') {
        try {
          await runFfmpeg(['-ss', String(at), '-i', src, '-frames:v', '1', '-an', '-update', '1', frame], signal);
        } catch (e) {
          if (signal.aborted) throw e;
          throw new HttpError(400, '这一帧抽不出来（视频可能损坏，或这个时间点上没有画面）。', { code: 'bad-request', action: '换一个片段或时间点再试。' });
        }
        if (!(await stat(frame).catch(() => null))?.isFile()) {
          throw new HttpError(400, '这个时间点上没有画面。', { code: 'bad-request', action: '换一个时间点或片段再试。' });
        }
      }
      const cut = /** @type {{ kept?: number, width?: number, height?: number }} */ (await runLocal(['cutout', model.id, frame, made], signal, (line) => {
        if (!line.startsWith('@@progress ')) return;
        try {
          const where = JSON.parse(line.slice(11));
          if (where && (where.phase === 'download' || where.phase === 'analyse')) reportCutout(taskId, where.phase, Number(where.pct));
        } catch { /* not ours: ignored */ }
      }));
      await mkdir(join(root, KEEP), { recursive: true });
      /* 涂了区域就只留涂抹处；合成失败时退回整张自动抠图，不让人白等一次 */
      let kept = made;
      let keptRegion = false;
      const width = Math.round(Number(cut.width) || 0);
      const height = Math.round(Number(cut.height) || 0);
      if (region && width > 0 && height > 0) {
        const maskFile = join(work, 'region.png');
        const masked = join(work, 'masked.png');
        await writeFile(maskFile, region);
        try {
          await keepRegion(made, maskFile, width, height, masked, signal);
          kept = masked;
          keptRegion = true;
        } catch (e) {
          if (signal.aborted) throw e;
        }
      }
      await copyFile(kept, join(root, KEEP, `${name}.png`));
      await writeFile(metaPath(root, name), `${JSON.stringify({ kept: cut.kept ?? 0, width, height })}\n`);
      return json(res, 200, { ...(await featherOut(root, name, feather, signal)), kind, region: keptRegion });
    } finally {
      endCutout(taskId);
      await rm(work, { recursive: true, force: true }).catch(() => {});
    }
  } catch (e) {
    if (controller.signal.aborted) return;
    throw answer(e);
  }
}
