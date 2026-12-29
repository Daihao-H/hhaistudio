/**
 * What a canvas tool node runs — the two jobs the AI page held and the board now runs itself: a picture or a clip
 * enlarged (the AI page's own upscale cards, `ai/workflows`), and a picture turned into a mesh (`model3d`).
 *
 * Neither is asked in words and neither goes through `openfilm get`: each asks its own endpoint and waits for the task
 * the server keeps, so a node says what it is at while it is at it and keeps what it made when it is done.
 */
import { api, type AIPlatform, type Model3DTaskState } from '../api.ts';
import { BUILTIN_WORKFLOWS } from './ai-workflows.ts';
import { aiInputsFor, aiTabId, aiTaskEnded } from './ai-page.ts';
import { BLOOD_SIZE, bloodFilmOf, bloodParamsOf, bloodQualityOf, meshParamsOf, type ToolOptions } from './canvas.ts';
import { MODEL3D_WORKFLOWS } from './model3d-workflows.ts';

/** The mesh a modelling node made or a person uploaded: the task and file, or the project path for an unrigged local upload. */
export interface MeshMade { taskId: string; file: string; kind: 'glb' | 'fbx'; path?: string }

export interface MeshRunHooks {
  onProgress?: (p: { stage: string; percent: number }) => void;
  /** where the browser reads a project image from (defaults to the made-file route) */
  fileUrl?: (path: string) => string;
}

/** Waits, but gives up at once when the person stops it. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((ok, no) => {
    if (signal?.aborted) { no(new Error('stopped')); return; }
    const timer = setTimeout(ok, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); no(new Error('stopped')); }, { once: true });
  });
}

/** Which of the AI page's two cards an upscale node asks, by what is wired into it. */
export function upscaleCardFor(media: 'image' | 'video'): 'image-upscale' | 'video-upscale' {
  return media === 'video' ? 'video-upscale' : 'image-upscale';
}

/** 超分卡能在哪些地方跑（settings › 服务）：本机 ComfyUI 优先，其次是这台电脑上真连上的第一个。 */
let platformOnce: Promise<AIPlatform> | null = null;
function upscalePlatform(): Promise<AIPlatform> {
  platformOnce ??= api.aiPlatforms().then((rows) => {
    const here = rows.find((one) => one.connected && one.platform === 'local-comfyui');
    if (here) return here.platform;
    return rows.find((one) => one.connected)?.platform ?? 'local-comfyui';
  }, () => 'local-comfyui');
  return platformOnce;
}

/**
 * 超分：用 AI 页的两张卡（图片超分 / 视频超分）跑一次，等它给出文件。
 * @returns the enlarged file's project-relative path
 */
export async function runUpscale(projectId: string, source: string, media: 'image' | 'video', opts: ToolOptions, signal: AbortSignal): Promise<string> {
  const cardId = upscaleCardFor(media);
  const card = BUILTIN_WORKFLOWS.find((one) => one.id === cardId);
  if (!card) throw new Error(`canvas.tool.noCard: ${cardId}`);
  const inputs = aiInputsFor(card, {
    model: opts.engine === 'relayvsr' ? 'relayvsr_int8' : 'kandinsky_sr2_int8',
    scale: opts.scale === 4 ? 4 : 2,
  }, '');
  const refs = [source];
  const tabId = aiTabId();
  const platform = await upscalePlatform();
  const prepared = await api.aiPrepare(cardId, { projectId, tabId, platform, inputs, refs });
  const made = await api.aiGenerate({ token: prepared.token, projectId, tabId, workflowId: cardId, platform, inputs, refs });
  const taskId = made.taskId;
  try {
    for (;;) {
      await sleep(1200, signal);
      const task = await api.aiTask(taskId);
      if (task.state === 'done') {
        const path = task.resultPaths?.[0];
        if (!path) throw new Error('canvas.tool.noFile');
        return path;
      }
      if (aiTaskEnded(task)) throw new Error(task.error || `canvas.tool.taskFailed: ${task.state}`);
    }
  } catch (why) {
    /* stopped by the person: the task is let go, not left running */
    if (signal.aborted) await api.aiCancelTask(taskId).catch(() => {});
    throw why;
  }
}

/**
 * 程序化影片（Bloodshot）：把这块卡片上的模板与参数交给 `/api/bloodshot/render` 渲一次，出来的 mp4 落在工程
 * `assets/blood/` 里，回报工程相对路径 —— 和生图、生片一样进素材库，剪辑节点照常能把它送到时间轴。
 *
 * 渲染是一次长请求（720p 草稿约 35–65 s，1080p 成片约 6 min），所以进度另走 `/bloodshot/state` 轮询：
 * 服务端同一时刻只跑一个渲染，用 `tag` 认出自己这一次；停下就是 `/bloodshot/cancel`（kill 子进程）。
 */
export async function runBloodshot(
  projectId: string,
  opts: ToolOptions,
  signal: AbortSignal,
  hooks?: { onProgress?: (p: { stage: string; percent: number }) => void },
): Promise<string> {
  const film = bloodFilmOf(opts);
  const quality = bloodQualityOf(opts);
  const shape = BLOOD_SIZE[quality];
  const tag = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const onStop = () => { void api.bloodshotCancel().catch(() => undefined); };
  signal.addEventListener('abort', onStop, { once: true });
  let watching = true;
  const watch = (async () => {
    while (watching) {
      await sleep(1500).catch(() => undefined);
      if (!watching) break;
      const state = await api.bloodshotState().catch(() => null);
      if (!state?.running || state.tag !== tag) continue;
      const p = state.progress;
      hooks?.onProgress?.(p ? { stage: `${p.frame}/${p.total}`, percent: p.percent } : { stage: '', percent: 0 });
    }
  })();
  try {
    hooks?.onProgress?.({ stage: '', percent: 0 });
    const made = await api.bloodshotRender({
      projectId, film, quality, params: bloodParamsOf(opts), size: shape.size, fps: shape.fps, tag,
      name: `blood-${film}`,
    });
    if (!made.path) throw new Error('canvas.tool.bloodNoPath');
    return made.path;
  } finally {
    watching = false;
    await watch.catch(() => undefined);
    signal.removeEventListener('abort', onStop);
  }
}

/** The project's picture as a file the modelling endpoint takes (它只收原始字节，不收项目路径). */
async function pictureFile(projectId: string, path: string, fileUrl?: (path: string) => string): Promise<File> {
  const url = fileUrl ? fileUrl(path) : api.canvasMadeFile(projectId, { path, make: 'image', at: 0 });
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`canvas.tool.noSourceFile: ${path}`);
  const blob = await answer.blob();
  const name = path.split(/[\\/]/).pop() || 'source.png';
  return new File([blob], name, { type: blob.type || 'image/png' });
}

/** 3D 引擎就绪（跑起来要十几秒；节点上显示的是它自己的进度，这里只等） */
async function readyEngine(signal: AbortSignal): Promise<void> {
  const first = await api.model3dStatus();
  if (first.engine === 'ready') return;
  await api.model3dStart();
  for (let i = 0; i < 180; i++) {
    await sleep(2000, signal);
    if ((await api.model3dStatus()).engine === 'ready') return;
  }
  throw new Error('canvas.tool.engineOffline');
}

/** One task until it is over: its GLB (autorig writes FBX first and GLB second, so never take [0] blindly), why not when it did not. */
async function awaitMesh(start: Model3DTaskState, signal: AbortSignal, hooks?: MeshRunHooks): Promise<MeshMade> {
  let task = start;
  try {
    for (;;) {
      if (task.state === 'done') {
        const out = task.outputs?.find((one) => one.kind === 'glb' || /\.glb$/i.test(one.file)) ?? task.outputs?.[0];
        if (!out) throw new Error('canvas.tool.noFile');
        hooks?.onProgress?.({ stage: task.stage, percent: 100 });
        return { taskId: task.id, file: out.file, kind: out.kind };
      }
      if (task.state === 'failed' || task.state === 'cancelled') throw new Error(task.error || task.detail || `canvas.tool.taskFailed: ${task.state}`);
      hooks?.onProgress?.({ stage: task.stage, percent: task.percent });
      await sleep(1500, signal);
      task = await api.model3dTask(task.id);
    }
  } catch (why) {
    if (signal.aborted) await api.model3dCancelTask(task.id).catch(() => {});
    throw why;
  }
}

/** 人形自动绑骨（后端 P0 只支持 mode: 'human'）：上一步建模产物或 assets/3d/ 下的本地 GLB → 带骨骼的 GLB。 */
export async function runAutoRig(
  projectId: string,
  source: { kind: 'fromMesh'; taskId: string } | { kind: 'local'; path: string },
  signal: AbortSignal,
  hooks?: MeshRunHooks,
): Promise<MeshMade> {
  await readyEngine(signal);
  const started = await api.model3dAutoRig({
    projectId,
    mode: 'human',
    source,
    workflow: MODEL3D_WORKFLOWS.autorig.text,
    workflowName: MODEL3D_WORKFLOWS.autorig.name,
  });
  return awaitMesh(started, signal, hooks);
}

/**
 * 3D 建模：接进来的一张图 → 一个网格（GLB）；opts.rig === 'human' 时接着做人形自动绑骨，把绑好的 GLB 作为产物。
 * @returns the task it came from and the file in it (its URL is `api.model3dAssetUrl`)
 */
export async function runImage2Mesh(projectId: string, source: string, opts: ToolOptions, signal: AbortSignal, hooks?: MeshRunHooks): Promise<MeshMade> {
  await readyEngine(signal);
  const upload = await api.model3dUploadImage(await pictureFile(projectId, source, hooks?.fileUrl));
  const started = await api.model3dImage2Mesh({
    projectId,
    taskId: upload.id,
    upload: upload.upload,
    workflow: MODEL3D_WORKFLOWS.image2mesh.text,
    workflowName: MODEL3D_WORKFLOWS.image2mesh.name,
    params: meshParamsOf(opts),
  });
  const mesh = await awaitMesh(started, signal, hooks);
  if (opts.rig === 'human') return runAutoRig(projectId, { kind: 'fromMesh', taskId: mesh.taskId }, signal, hooks);
  return mesh;
}

/** A local GLB already uploaded to assets/3d/uploads (via api.model3dUploadMesh): shown directly, or rigged first when asked. */
export async function runLocalMesh(projectId: string, localPath: string, opts: ToolOptions, signal: AbortSignal, hooks?: MeshRunHooks): Promise<MeshMade> {
  if (opts.rig === 'human') return runAutoRig(projectId, { kind: 'local', path: localPath }, signal, hooks);
  return { taskId: '', file: localPath.split('/').pop() || 'model.glb', kind: 'glb', path: localPath };
}
