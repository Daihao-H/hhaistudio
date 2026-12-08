// @ts-check
/**
 * 智能切分的服务端（方案一 组 F，C27/C28）：
 *
 *   POST /api/ai/detect-cuts       { folder, src, mode, threshold? } → CutPreview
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
import { detectCuts } from '../../../src/detect-cuts.mjs';
import { clipKind } from '../../../src/film-doc.mjs';
import { editProjectFilm, readProjectFilm } from '../film.mjs';
import { readable } from '../files.mjs';
import { HttpError, json, readJson } from '../http.mjs';

/** @typedef {import('../http.mjs').Req} Req */
/** @typedef {import('../http.mjs').Res} Res */

/**
 * 一段文字。
 * @param {unknown} value
 * @returns {string}
 */
const asText = (value) => (typeof value === 'string' ? value.trim() : '');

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

  if (tail.length === 0 && method === 'POST') {
    const body = /** @type {Record<string, any>} */ ((await readJson(req)) ?? {});
    /* the project's folder: given as a path (the contract) or asked for by the project's id (what the page has) */
    const projectId = asText(body.projectId);
    const project = projectId && deps.project ? await deps.project(projectId).catch(() => null) : null;
    const root = project?.path ? resolve(project.path) : resolve(asText(body.folder));
    const src = asText(body.src);
    if (!src) throw new HttpError(400, 'src: 选一个视频片段。', { code: 'bad-request' });
    if (clipKind(src) !== 'video') throw new HttpError(400, 'src: 不是视频。', { code: 'bad-request' });
    const abs = readable(root, src);
    if (!(await stat(abs).catch(() => null))?.isFile()) {
      throw new HttpError(400, '这个视频不在项目里了。', { code: 'bad-request' });
    }
    const mode = asText(body.mode) || 'shots';
    const started = Date.now();
    const found = await detectCuts({
      mode,
      file: abs,
      ...(body.threshold !== undefined && body.threshold !== null && body.threshold !== '' ? { threshold: Number(body.threshold) } : {}),
    }, deps.run ? { run: deps.run } : {});
    return json(res, 200, {
      taskId: createHash('sha1').update(`${abs}:${mode}:${started}`).digest('hex').slice(0, 12) || randomUUID().slice(0, 12),
      mode,
      cuts: found.cuts,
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
