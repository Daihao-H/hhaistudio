// @ts-check
/**
 * Four-stem separation over HTTP (src/stem-separation.mjs does the work; this is its API and its refusals):
 *
 *   GET  /api/separation/models                    { models: [{ id, name, license, bytes, installed, download }] }
 *   POST /api/separation/models/<id>/install       { ok: true }   — the download runs on, its percent is in `models`
 *   POST /api/separation/start                     { project, rel, stems, model } → { taskId }
 *   GET  /api/separation/tasks/<taskId>            { taskId, state, phase, progress, message?, stems?, error? }
 *   POST /api/separation/cancel                    { taskId } → { ok: true }
 *
 * What the person asked for is checked before a task exists: the project is a folder, the source is a file inside it
 * (`inProject`, so a `../` or a link out of the project is refused), and the model is installed. One task at a time; the
 * second is a 409 with a sentence that says what to do.
 */
import { statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { inProject } from './files.mjs';
import { explain } from '../../src/local-errors.mjs';
import {
  cancelSeparation, findModel, installModel, separationModels, separationTask, startSeparation,
} from '../../src/stem-separation.mjs';

/** The status a refusal gets, by the code src/local-errors.mjs gives it. @type {Record<string, number>} */
const STATUS = {
  'model-missing': 424, 'weights-missing': 424, 'weights-broken': 424, 'runtime-missing': 424,
  'busy': 409, 'cancelled': 408, 'bad-request': 400, 'out-of-memory': 424, 'timeout': 504,
  'engine-failed': 500, 'sample-bad': 422, 'ffmpeg-missing': 424, 'disk-full': 507,
};

/** @param {unknown} e */
function answer(e) {
  if (e instanceof HttpError) return e;
  const err = explain(e);
  return new HttpError(STATUS[err.code] ?? 500, err.message, {
    code: err.code,
    ...(err.action ? { action: err.action } : {}),
  });
}

/**
 * The project folder a request names: an absolute path to a folder that is there.
 * @param {unknown} value
 */
export function projectFolder(value) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '没有给工程路径。', { code: 'bad-request' });
  if (!isAbsolute(value)) throw new HttpError(400, '工程路径要是绝对路径。', { code: 'bad-request' });
  const at = resolve(value);
  let seen;
  try { seen = statSync(at); } catch { throw new HttpError(404, '这个工程文件夹不在了。', { code: 'bad-request' }); }
  if (!seen.isDirectory()) throw new HttpError(400, '工程路径不是一个文件夹。', { code: 'bad-request' });
  return at;
}

/**
 * The audio a request names: a file inside the project. `../` and a link out of it are refused by files.mjs's own rules.
 * @param {string} project @param {unknown} rel
 */
export function sourceFile(project, rel) {
  if (typeof rel !== 'string' || !rel.trim()) throw new HttpError(400, '没有给要分离的音频。', { code: 'bad-request' });
  const at = inProject(project, rel);
  if (!at) throw new HttpError(400, '这个素材不在工程里。', { code: 'bad-request', action: '用工程里（assets/）的音频再试。' });
  let seen;
  try { seen = statSync(at); } catch { throw new HttpError(404, '这个素材不在了。', { code: 'bad-request' }); }
  if (!seen.isFile()) throw new HttpError(400, '这个素材不是一个文件。', { code: 'bad-request' });
  return at;
}

/**
 * The API above.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function separationRoute(req, res, parts) {
  try {
    /* what Settings → Services shows: the models, their licence and size, whether each is installed, its download */
    if (parts.length === 1 && parts[0] === 'models' && req.method === 'GET') {
      return json(res, 200, { models: separationModels() });
    }
    if (parts.length === 3 && parts[0] === 'models' && parts[2] === 'install' && req.method === 'POST') {
      const model = findModel(parts[1]);
      if (!model) throw new HttpError(404, '没有这个分离模型。', { code: 'bad-request' });
      installModel(model.id);
      return json(res, 200, { ok: true });
    }
    if (parts.length === 1 && parts[0] === 'start' && req.method === 'POST') {
      const body = /** @type {{ project?: unknown, rel?: unknown, stems?: unknown, model?: unknown } | null} */ (await readJson(req));
      const project = projectFolder(body?.project);
      const rel = typeof body?.rel === 'string' ? body.rel : '';
      const source = sourceFile(project, rel);
      const stems = Array.isArray(body?.stems) ? body.stems.filter((key) => typeof key === 'string') : [];
      const model = typeof body?.model === 'string' ? body.model : undefined;
      return json(res, 200, { taskId: startSeparation({ project, rel, source, stems, model }) });
    }
    if (parts.length === 2 && parts[0] === 'tasks' && req.method === 'GET') {
      const task = separationTask(parts[1]);
      if (!task) throw new HttpError(404, '没有这个分离任务。', { code: 'bad-request' });
      return json(res, 200, task);
    }
    if (parts.length === 1 && parts[0] === 'cancel' && req.method === 'POST') {
      const body = /** @type {{ taskId?: unknown } | null} */ (await readJson(req));
      const taskId = typeof body?.taskId === 'string' ? body.taskId : '';
      if (!taskId) throw new HttpError(400, '没有给 taskId。', { code: 'bad-request' });
      if (!cancelSeparation(taskId)) throw new HttpError(404, '没有这个分离任务。', { code: 'bad-request' });
      return json(res, 200, { ok: true });
    }
    throw new HttpError(404, 'no such separation request', { code: 'bad-request' });
  } catch (e) {
    throw answer(e);
  }
}
