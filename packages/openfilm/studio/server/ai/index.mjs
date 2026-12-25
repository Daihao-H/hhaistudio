// @ts-check
/**
 * The AI page's server side: a run is prepared (a token, five minutes), confirmed (the token is spent, the tasks are
 * made), watched (ai-task events) and settled (files into the project, noted in canvas-made.json, then ai-made).
 *
 *   POST /api/ai/workflows/:id/prepare         { projectId, tabId, platform?, inputs, refs?, options? }
 *        → { token, expiresAt, inputsHash, batch, cost, warnings, notice? }
 *   POST /api/ai/workflows/:id/prepare/cancel  { token, projectId, tabId } → { ok }
 *   POST /api/ai/generate                      { token, projectId, tabId, workflowId?, platform?, inputs, refs? }
 *        → { taskId, taskIds, batch }
 *   GET  /api/ai/tasks?projectId=…             → { tasks }   (the project's; every project's without the id)
 *   GET  /api/ai/tasks/:taskId                 → AITask
 *   POST /api/ai/tasks/:taskId/cancel          → { ok, task }
 *   POST /api/ai/tasks/:taskId/retry           { inputs, platform?, refs? } → { taskId }  (the run again, as a new task)
 *
 * The prompt assistant and the skills are routes of this module too (方案一 组 E), in their own files:
 *
 *   POST /api/ai/prompt/optimize  { text, media, tone? }  → { text, via } (always local Qwen2.5-1.5B)
 *   POST /api/ai/prompt/reverse   { refs, media?: 'image', projectId? } → { text, via } (vision model: local VLM first, else configured keys)
 *   GET  /api/ai/skills · PUT /api/ai/skills/optimize   → { skills, optimizeSkill }
 *
 * The dependency check and the repair plan are routes of this module too (方案一 组 D), in their own file:
 *
 *   POST /api/ai/deps/inspect         { workflow, projectId }    → DepReport
 *   POST /api/ai/deps/repair-plan      { report }                → RepairPlan
 *   POST /api/ai/deps/repair/execute   { planId, confirm: true } → { jobId }
 *   GET  /api/ai/deps/repair/job/:jobId                        → RepairJob
 *   POST /api/ai/deps/refresh-index                            → { cachedAt, sources }
 *
 * The smart cut is one too (方案一 组 F), in its own file:
 *
 *   POST /api/ai/detect-cuts        { folder, src, mode, threshold? } → CutPreview
 *   POST /api/ai/detect-cuts/apply  { projectId, cuts, src?, track? } → { applied, track }
 *
 * What runs a task is the engine (ai/engine.mjs): it takes a confirmed task up and says how it goes and when its files
 * are there. Without one behind it, a confirmed task stays `queued`, and these are what an engine says:
 *
 *   report(taskId, { state?, progress?, stage?, error? })  → the task as it is now; the pages hear of it (ai-task)
 *   reportMoss(taskId, mossRun)                            → the same, from a local ComfyUI run's own states
 *   settle(taskId, { files: [{ path, make }], prompt?, model? })
 *        → each file in the project's assets/, then noted (addMade), then told (ai-task, ai-made) — in that order
 *
 * The order is the point (方案二 §2.4): a file is in the project before it is noted, and noted before any page hears
 * of it. If noting is refused the file stays where it is (a stray in assets/, never deleted), the task fails, and the
 * refusal is thrown on with its code (`bad-made-path`, `bad-made-kind`, `bad-made-at`) so whoever asked is told.
 *
 * Every refusal carries a code. These are the ones that are thrown (they end the request):
 *
 *   no-project      404  the project is not there (nothing is made, and a token is not spent)
 *   no-task         404  no such task
 *   no-such-api     404  not a route of this module
 *   no-workflow     404  no such card (a workflow id that is not in the catalog and not imported)
 *   bad-request     400  a field a run needs is missing or is not what it must be
 *   bad-platform    400  prepare was asked for a platform Studio does not run on (AI_PLATFORMS: local-comfyui,
 *                        comfyui-mirror, runninghub-cn, runninghub-global). `studio-api` is an AIChannel the contract
 *                        has, not a platform a run is prepared on: it cannot be prepared until it is one.
 *   token-unknown   410  the run is not waiting to be confirmed any more (never was, spent, or expired)
 *   token-mismatch  409  what is asked is not what was prepared (project, tab, inputs, refs, workflow, platform)
 *   task-ended      409  the task is over (settle takes nothing more; one result, once)
 *   task-landing    409  the task's results are landing in the project: it cannot be cancelled or ended meanwhile
 *   bad-made-file   400  a file the engine says it made is not there, or cannot be brought into the project
 *   bad-made-kind   400  the engine named a kind of thing Studio does not note (settle refuses it)
 *   bad-made-path / bad-made-at  400  addMade refused to note it (see canvas-history.mjs)
 *   engine-unavailable  400  the engine behind that platform is not in this repository (see ai/engine.mjs)
 *
 * And these are answered with a value, not thrown (the request itself is fine; the answer says no). report(),
 * reportMoss(), fail() and tasks.update() answer { ok: false, code } with them:
 *
 *   no-task         there is no such task
 *   bad-state       the state named is not one of AI_STATES
 *   bad-transition  the task cannot go from the state it is in to the state asked for
 *   task-landing    the task's results are landing: nothing may end it meanwhile (a report of a live state still
 *                   goes through — only ending it is refused)
 *
 * A settle that is refused after the task's results have started landing leaves the task failed (and told, ai-task),
 * never queued: a run whose files were refused is over, and the page says so.
 */
import { isAbsolute, join, relative, sep } from 'node:path';
import { stat } from 'node:fs/promises';
import { addMade } from '../canvas-history.mjs';
import { bringIn } from '../files.mjs';
import { HttpError, json, readJson } from '../http.mjs';
import { hashInputs, hashRefs } from './inputs.mjs';
import { createTaskTable, deriveBatch, seedOf } from './tasks.mjs';
import { createTokenStore } from './tokens.mjs';
import { AI_PLATFORMS, MEDIA_FOLDER, TERMINAL_STATES, canMove, mossStateToAI } from './types.mjs';
import { workflowsRoute } from './workflows.mjs';
import { promptRoute } from './prompt.mjs';
import { skillsRoute } from './skills.mjs';
import { readState } from '../projects.mjs';
import { depsRoute } from './repair.mjs';
import { cutsRoute } from './cuts.mjs';

/** @typedef {import('./types.mjs').AITask} AITask */
/** @typedef {import('./types.mjs').AIChannel} AIChannel */
/** @typedef {import('./types.mjs').AIPlatform} AIPlatform */
/** @typedef {import('./types.mjs').BatchSpec} BatchSpec */
/** @typedef {import('../http.mjs').Req} Req */
/** @typedef {import('../http.mjs').Res} Res */

const text = (/** @type {unknown} */ v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : '');
const plain = (/** @type {unknown} */ v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : null);
const refsOf = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.filter((one) => typeof one === 'string' && one.trim()).map((one) => one.trim().slice(0, 1024)).slice(0, 32) : []);
const bad = (/** @type {string} */ message, /** @type {string} */ code = 'bad-request') => new HttpError(400, message, { code });

/**
 * @param {{
 *   emit?: (root: string, event: { type: 'ai-task', task: AITask } | { type: 'ai-made', made: object, taskId: string }) => void,
 *   project?: (id: string) => Promise<{ path: string } | null>,
 *   workflow?: (root: string, workflowId: string) => Promise<unknown>,
 *   describe?: (platform: string) => { platform: string, name: string, connected: boolean, kinds: string[], reason: string },
 *   submit?: (run: { task: AITask, inputs: Record<string, unknown>, refs: string[], seed: number, index: number }) => unknown,
 *   cancel?: (taskId: string) => unknown,
 *   now?: () => number,
 *   tokens?: ReturnType<typeof createTokenStore>,
 *   tasks?: ReturnType<typeof createTaskTable>,
 * }} [o]
 */
export function createAI({ emit, project, workflow, describe, submit, cancel, now = () => Date.now(), tokens = createTokenStore({ now }), tasks = createTaskTable({ now }) } = {}) {
  /** A page that went away must not fail a task. */
  const tell = (/** @type {string} */ root, /** @type {any} */ event) => { try { emit?.(root, event); } catch { /* nobody to tell */ } };
  /** The tasks whose results are landing in the project right now: nothing may cancel or end one meanwhile (settle). */
  const landing = new Set();
  const rootOf = async (/** @type {string} */ projectId) => {
    const found = project ? await project(projectId).catch(() => null) : null;
    if (!found?.path) throw new HttpError(404, 'no such project', { code: 'no-project' });
    return found.path;
  };

  /**
   * A file into the project's `assets/<media>/`: where it already is inside the project it is taken as it is; one
   * from anywhere else on this computer is copied in (files.mjs bringIn, as a canvas-made brought from another
   * project is).
   * @param {string} root @param {string} from @param {string} media
   */
  const land = async (root, from, media) => {
    const abs = isAbsolute(from) ? from : join(root, from);
    const rel = relative(root, abs);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel) && await stat(abs).then((s) => s.isFile(), () => false)) return rel.split(sep).join('/');
    const [landed] = await bringIn(root, `assets/${media}`, [abs], 'copy');
    return landed;
  };

  /**
   * @param {string} taskId @param {unknown} why @param {boolean} [inside] said by the landing itself: that is the one
   * that ends a task whose results are landing. Any other word about such a task (an engine giving up after its files
   * are already in the project) leaves it to the landing — otherwise the results would be there with no `done` to tell.
   */
  const fail = async (taskId, why, inside = false) => {
    if (!inside && landing.has(taskId)) return { ok: /** @type {const} */ (false), code: /** @type {const} */ ('task-landing') };
    const failed = tasks.update(taskId, { state: 'failed', error: String(/** @type {any} */ (why)?.message ?? why) });
    if (failed.ok) {
      const root = await rootOf(failed.task.projectId).catch(() => null);
      if (root) tell(root, { type: 'ai-task', task: failed.task });
    }
    return failed;
  };

  /** Prepare a run: nothing is made yet, only a token that says what was asked. */
  const prepare = async (/** @type {string} */ workflowId, /** @type {Record<string, unknown>} */ body) => {
    const projectId = text(body.projectId);
    const tabId = text(body.tabId);
    if (!projectId) throw bad('projectId: which project');
    if (!tabId) throw bad('tabId: which browser tab');
    const inputs = plain(body.inputs);
    if (!inputs) throw bad('inputs: what to make, as an object');
    const refs = refsOf(body.refs);
    const options = plain(body.options) ?? {};
    /* the platform a run is prepared on is bound to its token, and generate compares what is asked with what was
     * bound: one that is not a platform Studio runs on is refused here, not quietly turned into another */
    const asked = body.platform === undefined || body.platform === null ? 'local-comfyui' : body.platform;
    if (!AI_PLATFORMS.includes(/** @type {AIPlatform} */ (asked))) throw new HttpError(400, `not a platform Studio runs on: ${String(asked)}`, { code: 'bad-platform' });
    const platform = /** @type {AIPlatform} */ (asked);
    const root = await rootOf(projectId);
    /* 这张卡得是真的：拼错的 id 就在这里被拒，而不是先发一个 token，到引擎那里才失败 */
    if (workflow) {
      const card = await workflow(root, workflowId).catch(() => null);
      if (!card) throw new HttpError(404, '没有这张卡', { code: 'no-workflow' });
    }
    const inputsHash = hashInputs(inputs);
    const refsHash = hashRefs(refs);
    const batch = deriveBatch({ fingerprint: `${workflowId}\n${projectId}\n${inputsHash}\n${refsHash}`, size: options.batchSize, seed: options.seed, seedStep: options.seedStep });
    const token = tokens.issue({ projectId, tabId, workflowId, platform, inputsHash, refsHash, batch });
    return {
      token: token.token, expiresAt: token.expiresAt, inputsHash, batch,
      /* what a run costs is the workflow catalog's to say (方案一 组 A); until it is in, none is made up */
      cost: null, warnings: [], notice: 'no cost estimate until the workflow catalog is in',
    };
  };

  /** Confirm a run: the token is spent, and one task per batch entry is made and handed to the engine. */
  const generate = async (/** @type {Record<string, unknown>} */ body) => {
    const projectId = text(body.projectId);
    const tabId = text(body.tabId);
    const inputs = plain(body.inputs);
    if (!projectId || !tabId || !inputs) throw bad('token, projectId, tabId and inputs are needed to confirm a run');
    const refs = refsOf(body.refs);
    /* what the token was made for must be what is asked: checked before it is spent, so a refused ask leaves it usable */
    const held = tokens.peek(body.token);
    if (!held) throw new HttpError(410, 'that run is not waiting to be confirmed any more', { code: 'token-unknown' });
    if (body.workflowId !== undefined && text(body.workflowId) !== held.workflowId) throw new HttpError(409, 'that token is for another workflow', { code: 'token-mismatch' });
    /* not given (or null) is not a mismatch: the token's own platform is what the run is on */
    if (body.platform !== undefined && body.platform !== null && body.platform !== held.platform) throw new HttpError(409, 'that token is for another platform', { code: 'token-mismatch' });
    /* the project and the tab are part of what it is bound to: asked here too, so that a project that has gone since
     * (deleted, or moved out from under Studio) answers 404 and leaves the token to be confirmed when it is back */
    if (projectId !== held.projectId || tabId !== held.tabId) throw new HttpError(409, 'that token is for another project or tab', { code: 'token-mismatch' });
    const root = await rootOf(projectId);
    const spent = tokens.consume(body.token, { projectId, tabId, inputsHash: hashInputs(inputs), refsHash: hashRefs(refs) });
    if (!spent.ok) {
      throw new HttpError(spent.code === 'token-unknown' ? 410 : 409,
        spent.code === 'token-unknown' ? 'that run is not waiting to be confirmed any more' : 'that run is not the one that was prepared',
        { code: spent.code });
    }
    const { workflowId, platform, batch } = spent.token;
    /** @type {AITask[]} */
    const made = [];
    for (let index = 0; index < batch.size; index++) {
      const { fresh, task } = tasks.create({ key: batch.keys[index], channel: platform, workflowId, projectId, batch });
      made.push(task);
      if (!fresh) continue;
      tell(root, { type: 'ai-task', task });
      /* handed over, not waited for: the answer is the task's id, and how it goes comes as events */
      void Promise.resolve().then(() => submit?.({ task, inputs, refs, seed: seedOf(batch, index), index })).catch((why) => fail(task.taskId, why));
    }
    return { taskId: made[0].taskId, taskIds: made.map((one) => one.taskId), batch };
  };

  /**
   * A task as it is now, and the pages are told. Nothing may end a task whose results are landing (see `landing`):
   * the files are already in the project, and a task that is over while they land would have no `done` to tell.
   * @param {string} taskId @param {{ state?: unknown, progress?: unknown, stage?: unknown, error?: unknown, resultPaths?: unknown }} patch
   */
  const report = async (taskId, patch) => {
    if (landing.has(taskId) && typeof patch.state === 'string' && TERMINAL_STATES.has(/** @type {any} */ (patch.state))) {
      return { ok: /** @type {const} */ (false), code: /** @type {const} */ ('task-landing') };
    }
    const done = tasks.update(taskId, patch);
    if (done.ok) tell(await rootOf(done.task.projectId), { type: 'ai-task', task: done.task });
    return done;
  };

  /**
   * The same, from a local ComfyUI run as `GET /api/local-image/runs/:taskId` gives it: its states translated, and a
   * percentage only while sampling (方案二 §2.3). That engine reports `loading` for other nodes while it is sampling
   * too, so a state behind the one the task is in leaves the task where it is (never back).
   * @param {string} taskId @param {{ state?: unknown, stage?: unknown, percent?: unknown, pct?: unknown, message?: unknown }} run
   */
  const reportMoss = async (taskId, run) => {
    const state = mossStateToAI(run?.state);
    if (!state) return { ok: /** @type {const} */ (false), code: /** @type {const} */ ('bad-state') };
    const now = tasks.get(taskId);
    const percent = typeof run.percent === 'number' ? run.percent : typeof run.pct === 'number' ? run.pct : null;
    const said = typeof run.message === 'string' && (state === 'failed' || state === 'timeout') ? run.message : undefined;
    return report(taskId, {
      state: now && !canMove(now.state, state) ? now.state : state,
      stage: typeof run.stage === 'string' ? run.stage : null,
      progress: run.state === 'sampling' ? percent : null,
      ...(said ? { error: said } : {}),
    });
  };

  /**
   * A task's files are there: each into the project's assets, then each noted, then told — in that order.
   * @param {string} taskId @param {{ files: Array<{ path: string, make: string }>, prompt?: string, model?: string }} done
   */
  const settle = async (taskId, done) => {
    const task = tasks.get(taskId);
    if (!task) throw new HttpError(404, 'no such task', { code: 'no-task' });
    /* a task that is over (done, failed, canceled, timed out) takes nothing more: one result, once */
    if (TERMINAL_STATES.has(task.state)) throw new HttpError(409, 'that task is over', { code: 'task-ended' });
    const files = Array.isArray(done?.files) ? done.files : [];
    if (!files.length) throw bad('files: what was made');
    /* from here to the end this task's results are landing, and nothing may take it back or end it another way: a
     * cancel that got in between would leave files in the project and noted, an `ai-made` told, and a task that never
     * reaches `done`. The claim is taken before the first await, so no request can slip in front of it. */
    if (landing.has(taskId)) throw new HttpError(409, 'that task is landing its results already', { code: 'task-landing' });
    landing.add(taskId);
    try {
      let root;
      try {
        root = await rootOf(task.projectId);
      } catch (why) {
        /* the project is gone while its results were landing: the task is over and says why, not left running */
        await fail(taskId, why, true);
        throw why;
      }
      /* 1. the files, in the project */
      /** @type {Array<{ path: string, make: string }>} */
      const landed = [];
      for (const file of files) {
        const make = typeof file?.make === 'string' ? file.make : '';
        /* only a kind of its own: `toString` and the rest of the prototype are not kinds, whatever a lookup says */
        const media = Object.hasOwn(MEDIA_FOLDER, make) ? MEDIA_FOLDER[make] : undefined;
        if (!media) {
          const why = new HttpError(400, `not a kind of thing Studio notes: ${make || '(none)'}`, { code: 'bad-made-kind' });
          await fail(taskId, why, true);
          throw why;
        }
        if (typeof file?.path !== 'string' || !file.path) {
          const why = bad('a file path');
          await fail(taskId, why, true);
          throw why;
        }
        let where;
        try {
          where = await land(root, file.path, media);
        } catch (why) {
          /* the file it says it made is not there, or cannot be brought in: the task is over and says why, not left running */
          await fail(taskId, why, true);
          throw new HttpError(400, `a file it made could not be brought into the project: ${/** @type {any} */ (why)?.message ?? why}`, { code: 'bad-made-file' });
        }
        landed.push({ path: where, make });
      }
      /* 2. noted; a refusal leaves the files where they are and fails the task */
      /** @type {object[]} */
      const made = [];
      try {
        for (const one of landed) {
          const noted = await addMade(root, { path: one.path, make: one.make, prompt: done.prompt, via: `ai:${task.workflowId}`, model: done.model, at: now() });
          made.push(noted.made);
        }
      } catch (why) {
        await fail(taskId, why, true);
        throw why;
      }
      /* 3. told: the task is done, then each result. Nothing could end it meanwhile (see `landing`); if one ever does,
       * the results are in the project and noted, but no result is told for a task that is not done. */
      const finished = tasks.update(taskId, { state: 'done', resultPaths: made.map((/** @type {any} */ one) => one.path), progress: null, stage: null });
      if (!finished.ok) throw new HttpError(409, 'that task is over', { code: 'task-ended' });
      tell(root, { type: 'ai-task', task: finished.task });
      for (const one of made) tell(root, { type: 'ai-made', made: one, taskId });
      return { task: finished.task, made };
    } finally {
      landing.delete(taskId);
    }
  };

  /**
   * `/api/ai/*`. Always answers: what is not a route here is a 404 of its own.
   * @param {Req} req @param {Res} res @param {string[]} rest
   */
  const route = async (req, res, rest) => {
    const method = req.method ?? 'GET';
    if (rest[0] === 'workflows' && rest[2] === 'prepare' && method === 'POST') {
      const workflowId = text(rest[1]);
      if (!workflowId) throw bad('which workflow');
      const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
      if (rest.length === 3) return json(res, 200, await prepare(workflowId, body));
      if (rest.length === 4 && rest[3] === 'cancel') {
        return json(res, 200, { ok: tokens.release(body.token, { projectId: text(body.projectId), tabId: text(body.tabId) }) });
      }
    }
    if (rest[0] === 'generate' && rest.length === 1 && method === 'POST') {
      return json(res, 200, await generate(/** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {})));
    }
    /* which platforms can run here, and which cannot: the engine says (ai/engine.mjs describe).
     * without it the page cannot know a platform is out of reach until a run is submitted and fails. */
    if (rest[0] === 'platforms' && rest.length === 1 && method === 'GET') {
      const list = AI_PLATFORMS.map((one) => describe?.(one) ?? { platform: one, name: one, connected: false, kinds: [], reason: '这个平台的状态不知道。' });
      return json(res, 200, { platforms: list });
    }
    /* the workflow catalog (方案一 组 A): what is neither a prepare nor a task is the catalog's */
    if (rest[0] === 'workflows') return workflowsRoute(req, res, rest, { project });
    /* the prompt assistant and the skills (方案一 组 E): their own files, their own deps */
    /* 项目级技能（<项目>/skills/）依赖当前项目路径：显式 projectId 走 project(id)，未传时回退最近打开的项目 */
    const currentProject = async () => {
      const state = await readState().catch(() => /** @type {any} */ ({ recent: [] }));
      const first = state?.recent?.[0];
      return first?.path ? { id: first.id, path: first.path } : null;
    };
    if (rest[0] === 'prompt') return promptRoute(req, res, rest, { project, currentProject });
    if (rest[0] === 'skills') return skillsRoute(req, res, rest, { project, currentProject });
    /* the dependency check and the repair plan (方案一 组 D) */
    if (rest[0] === 'deps') return depsRoute(req, res, rest, { project });
    /* the smart cut (方案一 组 F) */
    if (rest[0] === 'detect-cuts') return cutsRoute(req, res, rest, { project });
    if (rest[0] === 'tasks') {
      const url = new URL(req.url ?? '/', 'http://studio');
      if (rest.length === 1 && method === 'GET') return json(res, 200, { tasks: tasks.list(url.searchParams.get('projectId') ?? undefined) });
      const taskId = rest[1] ?? '';
      if (rest.length === 2 && method === 'GET') {
        const task = tasks.get(taskId);
        if (!task) throw new HttpError(404, 'no such task', { code: 'no-task' });
        return json(res, 200, task);
      }
      if (rest.length === 3 && rest[2] === 'cancel' && method === 'POST') {
        const before = tasks.get(taskId);
        if (!before) throw new HttpError(404, 'no such task', { code: 'no-task' });
        /* its results are in the project already: a cancel now would leave them there with no task to show them */
        if (landing.has(taskId)) throw new HttpError(409, 'that task is landing its results', { code: 'task-landing' });
        const stopped = tasks.update(taskId, { state: 'canceled' });
        if (stopped.ok) {
          try { await cancel?.(taskId); } catch { /* the engine's own answer is not the task's */ }
          tell(await rootOf(before.projectId), { type: 'ai-task', task: stopped.task });
        }
        return json(res, 200, { ok: stopped.ok, task: stopped.ok ? stopped.task : before });
      }
      /* the run again: a new task (one result, once), made of the old one's card with what is asked now */
      if (rest.length === 3 && rest[2] === 'retry' && method === 'POST') {
        const body = /** @type {Record<string, unknown>} */ ((await readJson(req)) ?? {});
        const inputs = plain(body.inputs);
        if (!inputs) throw bad('inputs: what to make, as an object');
        const before = tasks.get(taskId);
        if (!before) throw new HttpError(404, 'no such task', { code: 'no-task' });
        if (landing.has(taskId)) throw new HttpError(409, 'that task is landing its results', { code: 'task-landing' });
        /* the platform it runs on is the old task's, unless another one is asked for */
        const asked = body.platform === undefined || body.platform === null ? before.channel : text(body.platform);
        if (body.platform !== undefined && body.platform !== null && !AI_PLATFORMS.includes(/** @type {AIPlatform} */ (asked))) {
          throw new HttpError(400, `not a platform Studio runs on: ${asked}`, { code: 'bad-platform' });
        }
        const refs = refsOf(body.refs);
        const root = await rootOf(before.projectId);
        const batch = deriveBatch({ fingerprint: `${before.workflowId}\n${before.projectId}\n${hashInputs(inputs)}\n${hashRefs(refs)}`, size: 1, seed: body.seed, seedStep: body.seedStep });
        const { fresh, task } = tasks.create({ key: batch.keys[0], channel: /** @type {AIChannel} */ (asked), workflowId: before.workflowId, projectId: before.projectId, batch });
        if (fresh) {
          tell(root, { type: 'ai-task', task });
          void Promise.resolve().then(() => submit?.({ task, inputs, refs, seed: seedOf(batch, 0), index: 0 })).catch((why) => fail(task.taskId, why));
        }
        return json(res, 200, { taskId: task.taskId });
      }
    }
    throw new HttpError(404, 'no such AI API', { code: 'no-such-api' });
  };

  return { route, prepare, generate, report, reportMoss, settle, tasks, tokens };
}
