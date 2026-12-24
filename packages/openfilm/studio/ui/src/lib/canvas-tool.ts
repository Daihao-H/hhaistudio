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
import type { ToolOptions } from './canvas.ts';
import { MODEL3D_WORKFLOWS } from './model3d-workflows.ts';

/** The mesh a modelling node made: the task it came from, and the file in it. */
export interface MeshMade { taskId: string; file: string; kind: 'glb' | 'fbx' }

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

/** The project's picture as a file the modelling endpoint takes (它只收原始字节，不收项目路径). */
async function pictureFile(projectId: string, path: string): Promise<File> {
  const url = api.canvasMadeFile(projectId, { path, make: 'image', at: 0 });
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

/** One task until it is over: its file when it made one, why not when it did not. */
async function awaitMesh(start: Model3DTaskState, signal: AbortSignal): Promise<MeshMade> {
  let task = start;
  try {
    for (;;) {
      if (task.state === 'done') {
        const out = task.outputs?.[0];
        if (!out) throw new Error('canvas.tool.noFile');
        return { taskId: task.id, file: out.file, kind: out.kind };
      }
      if (task.state === 'failed' || task.state === 'cancelled') throw new Error(task.error || task.detail || `canvas.tool.taskFailed: ${task.state}`);
      await sleep(1500, signal);
      task = await api.model3dTask(task.id);
    }
  } catch (why) {
    if (signal.aborted) await api.model3dCancelTask(task.id).catch(() => {});
    throw why;
  }
}

/**
 * 3D 建模：接进来的一张图 → 一个网格（GLB）。
 * @returns the task it came from and the file in it (its URL is `api.model3dAssetUrl`)
 */
export async function runImage2Mesh(projectId: string, source: string, opts: ToolOptions, signal: AbortSignal): Promise<MeshMade> {
  await readyEngine(signal);
  const upload = await api.model3dUploadImage(await pictureFile(projectId, source));
  const started = await api.model3dImage2Mesh({
    projectId,
    taskId: upload.id,
    upload: upload.upload,
    workflow: MODEL3D_WORKFLOWS.image2mesh.text,
    workflowName: MODEL3D_WORKFLOWS.image2mesh.name,
    params: { faces: opts.faces ?? 30000, texture: opts.texture === false ? 0 : 1, removeBg: true },
  });
  return awaitMesh(started, signal);
}
