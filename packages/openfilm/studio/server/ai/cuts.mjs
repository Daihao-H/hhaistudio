// @ts-check
/**
 * 智能切分的服务端（方案一 组 F，C27/C28）：
 *
 *   POST /api/ai/detect-cuts       { folder, src, mode, threshold?, start?, duration?, every? } → CutPreview
 *   POST /api/ai/detect-cuts/apply { projectId, cuts, src?, track? } → { applied, track }
 *
 * 检测本身在 src/detect-cuts.mjs（原生 ffmpeg：镜头变了、静下来了、节拍到了、小节到了）。
 * 这一层做两件事：把项目的文件夹与片段变成检测要的路径；把切点变成**既有时间线的 split 操作**
 * （studio/server/ops.mjs 的 split，走 film.mjs 的 editProjectFilm 写入路径 —— 不另造一套写时间线的东西）。
 *
 * 切点是**素材自己的时间**（秒，从这个文件的 0 起算）。落到时间线上时，是那个片段的哪一段：谁 trim 到了
 * 那里，就切谁 —— 切点落在两段之间的空隙里，就不切（不算数，也不假装切了）。
 *
 * 拒绝码：bad-request(400)、no-project(404)、no-such-api(404)。
 */

import { createHash, randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { readTranscript } from '../transcripts.mjs';
import { spectral } from './spectral.mjs';
import { rankDialogue } from './dialogue-search.mjs';
import { detectCuts } from '../../../src/detect-cuts.mjs';
import { clipKind } from '../../../src/film-doc.mjs';
import { editProjectFilm, readProjectFilm } from '../film.mjs';
import { readable } from '../files.mjs';
import { HttpError, json, readJson } from '../http.mjs';

/** @typedef {import('../http.mjs').Req} Req */
/** @typedef {import('../http.mjs').Res} Res */

/** The modes whose ffmpeg read starts at `start`: their times are relative to where the read began. */
const TIMED_MODES = new Set(['shots', 'beats', 'bars']);
/**
 * The most of one file this route analyzes at once. Past it the PCM buffer would become that many JavaScript
 * numbers (`samplesOf`), so a long song is cut short and the answer says so (`truncated`).
 */
export const MAX_SECONDS = 600;
/** How close to the end of the window a last cut has to be for the window to have been filled (the cap reached). */
const CAP_MARGIN = 5;

/**
 * 一段文字。
 * @param {unknown} value
 * @returns {string}
 */
const asText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * 一个数字（秒），没有给或不认识的都是 null。
 * @param {unknown} value
 * @returns {number | null}
 */
const asNumber = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

/**
 * 至少隔 `every` 秒才留一个切点（更密的是同一个拍子的抖动）。
 * @template {{ at: number }} T
 * @param {T[]} cuts @param {number} every
 * @returns {T[]}
 */
function spaced(cuts, every) {
  /** @type {T[]} */
  const out = [];
  for (const one of cuts) {
    const last = out[out.length - 1];
    if (last && one.at - last.at < every) continue;
    out.push(one);
  }
  return out;
}

/**
 * 这个片段在时间线上是哪一段：它的 src 对得上，而且它的 trim 里有这一刻。
 * @param {any} value @param {string} src @param {number} at
 * @returns {{ t: number, clip: any } | null}
 */
export function clipAt(value, src, at) {
  const tracks = Array.isArray(value?.tracks) ? value.tracks : [];
  for (let t = 0; t < tracks.length; t += 1) {
    const clips = Array.isArray(tracks[t]?.clips) ? tracks[t].clips : [];
    for (const clip of clips) {
      if (src && clip?.src !== src) continue;
      const time = Array.isArray(clip?.time) ? clip.time : null;
      if (!time || !Number.isFinite(Number(time[0])) || !Number.isFinite(Number(time[1]))) continue;
      const from = Number(time[0]);
      const to = Number(time[1]);
      if (at > from && at < to) return { t, clip };
    }
  }
  return null;
}

/**
 * 切成两半的那一步（既有的 split 操作）：左半的 trim、右半的 trim 与它在时间线上的位置。
 * @param {any} clip @param {number} at
 * @returns {any}
 */
export function splitOp(clip, at) {
  const time = Array.isArray(clip?.time) ? clip.time.map(Number) : null;
  if (!time || !Number.isFinite(time[0]) || !Number.isFinite(time[1])) return null;
  const [from, to] = time;
  if (!(at > from && at < to)) return null;
  const speed = Number(clip?.speed) > 0 ? Number(clip.speed) : 1;
  const leftAt = Number(clip?.at ?? 0);
  const rightAt = leftAt + (at - from) / speed;
  if (!(rightAt > 0)) return null;
  return {
    op: 'split',
    clip: String(clip.id ?? ''),
    at: Math.round(rightAt * 1000) / 1000,
    time: [from, at],
    restTime: [at, to],
  };
}

/**
 * 把这些切点变成时间线上的切口：一个一个来（切完一段会多出一段，下一刀要切的是它）。
 * @param {string} root
 * @param {{ cuts: number[], src?: string }} asked
 * @returns {Promise<{ applied: number, track: number | null }>}
 */
export async function applyCuts(root, asked) {
  const times = [...new Set((asked.cuts ?? [])
    .map((one) => Number(one))
    .filter((one) => Number.isFinite(one) && one > 0))]
    .sort((a, b) => a - b);
  let applied = 0;
  /** @type {number | null} */
  let track = null;
  for (const at of times) {
    const film = await readProjectFilm(root);
    const value = film.value;
    if (!value) throw new HttpError(400, '这个项目还没有 film.html。', { code: 'bad-request' });
    const found = clipAt(value, asked.src ?? '', at);
    if (!found) continue;
    const op = splitOp(found.clip, at);
    if (!op) continue;
    await editProjectFilm(root, film.rev, [op]);
    applied += 1;
    track = found.t;
  }
  return { applied, track };
}

/**
 * `/api/ai/detect-cuts*`。总是有回答：这里没有的路径是它自己的 404。
 * @param {Req} req @param {Res} res @param {string[]} rest
 * @param {{ project?: (id: string) => Promise<{ path: string } | null>, run?: (args: string[]) => Promise<{ code: number, stdout: Buffer, stderr: string }> }} [deps]
 */
export async function cutsRoute(req, res, rest, deps = {}) {
  const method = req.method ?? 'GET';
  const tail = rest[0] === 'detect-cuts' ? rest.slice(1) : rest;

  if (tail.length===1 && tail[0]==='dialogue' && method==='POST') {
    const {query,lines} = /** @type {{query?:unknown,lines?:unknown}} */ (await readJson(req) ?? {});
    if (typeof query!=='string' || !query.trim() || query.length>256 || !Array.isArray(lines)
      || lines.length>128 || lines.some(line=>typeof line!=='string' || line.length>512)) {
      throw new HttpError(400,'Invalid dialogue search',{code:'bad-request'});
    }
    const ctrl=new AbortController();
    res.once('close',()=>{if(!res.writableEnded)ctrl.abort();});
    const ranked=await rankDialogue(query,lines,ctrl.signal);
    if (!ctrl.signal.aborted) return json(res,200,{ranked});
    return;
  }

  const spectrum=tail.length===1 && tail[0]==='spectrum';
  if ((tail.length === 0 || spectrum) && method === 'POST') {
    const body = /** @type {Record<string, any>} */ ((await readJson(req)) ?? {});
    /* the project's folder: given as a path (the contract) or asked for by the project's id (what the page has) */
    const projectId = asText(body.projectId);
    const project = projectId && deps.project ? await deps.project(projectId).catch(() => null) : null;
    if(spectrum && !project?.path) throw new HttpError(404,'Missing project');
    const root = project?.path ? resolve(project.path) : resolve(asText(body.folder));
    const src = asText(body.src).split('#')[0].trim();
    if (!src) throw new HttpError(400, 'src: 选一个视频或声音片段。', { code: 'bad-request' });
    /* a picture, a page and a still have no sound to listen to: only a video or a sound is detected */
    const kind = clipKind(src);
    if (kind !== 'video' && kind !== 'sound') throw new HttpError(400, 'src: 不是视频或声音。', { code: 'bad-request' });
    const abs = readable(root, src);
    if (!(await stat(abs).catch(() => null))?.isFile()) {
      throw new HttpError(400, '这个片段不在项目里了。', { code: 'bad-request' });
    }
    if(spectrum){
      const ctrl=new AbortController();
      res.once('close',()=>{if(!res.writableEnded)ctrl.abort();});
      try{
        const buffer=await spectral(abs,body.start,body.duration,body.band,ctrl.signal);
        if(!ctrl.signal.aborted) return json(res,200,{data:buffer.toString('base64')});
      }catch(e){
        if(!ctrl.signal.aborted) throw new HttpError(e instanceof RangeError?400:422,'Cannot process audio selection');
      }
      return;
    }
    const mode = asText(body.mode) || 'shots';
    /* the part of the file to listen to: from `start` on, at most MAX_SECONDS of it */
    const timed = TIMED_MODES.has(mode);
    const start = Math.max(0, asNumber(body.start) ?? 0);
    const asked = asNumber(body.duration);
    const askedFor = asked != null && asked > 0 ? asked : null;
    const every = Math.max(0, asNumber(body.every) ?? 0);
    const span = Math.min(askedFor ?? MAX_SECONDS, MAX_SECONDS);
    const started = Date.now();
    const found = await detectCuts({
      mode,
      file: abs,
      ...(timed ? { start, duration: span } : {}),
      ...(body.threshold !== undefined && body.threshold !== null && body.threshold !== '' ? { threshold: Number(body.threshold) } : {}),
    }, deps.run ? { run: deps.run } : {});
    /* ffmpeg seeks before it reads, so its times start at 0 of the window: the file's own seconds add `start` back */
    const cuts = timed && start > 0
      ? found.cuts.map((one) => ({ ...one, at: Math.round((one.at + start) * 1000) / 1000 }))
      : found.cuts;
    const kept = every > 0 ? spaced(cuts, every) : cuts;
    /* the window was filled to the cap: a long file has more beats later, and that is said, not hidden */
    const lastAt = found.cuts.reduce((far, one) => Math.max(far, one.at), 0);
    const truncated = timed && ((askedFor != null && askedFor > MAX_SECONDS) || (askedFor == null && lastAt >= span - CAP_MARGIN));
    const transcript = body.includeTranscript === true
      ? await readTranscript(root, src).catch(() => null) : null;
    const stop = start + (timed ? span : askedFor ?? MAX_SECONDS);
    const speech = transcript?.lines.filter(line => line.endMs > start*1000 && line.startMs < stop*1000)
      .map(({startMs,endMs,text}) => ({startMs,endMs,text}));
    return json(res, 200, {
      ...(speech ? {speech} : {}),
      taskId: createHash('sha1').update(`${abs}:${mode}:${started}`).digest('hex').slice(0, 12) || randomUUID().slice(0, 12),
      mode,
      cuts: kept,
      ...(found.bpm !== undefined ? { bpm: found.bpm } : {}),
      ...(truncated ? { truncated: true } : {}),
      elapsedMs: Date.now() - started,
      engine: 'ffmpeg-native',
    });
  }

  if (tail.length === 1 && tail[0] === 'apply' && method === 'POST') {
    const body = /** @type {Record<string, any>} */ ((await readJson(req)) ?? {});
    const projectId = asText(body.projectId);
    if (!projectId) throw new HttpError(400, 'projectId: 哪个项目', { code: 'bad-request' });
    const found = deps.project ? await deps.project(projectId).catch(() => null) : null;
    if (!found?.path) throw new HttpError(404, '没有这个项目', { code: 'no-project' });
    const cuts = Array.isArray(body.cuts) ? body.cuts : [];
    if (!cuts.length) throw new HttpError(400, 'cuts: 没有切点。', { code: 'bad-request' });
    const done = await applyCuts(found.path, { cuts, src: asText(body.src) });    return json(res, 200, { applied: done.applied, track: body.track !== undefined ? body.track : done.track });
  }

  throw new HttpError(404, '没有这个切分 API', { code: 'no-such-api' });
}
