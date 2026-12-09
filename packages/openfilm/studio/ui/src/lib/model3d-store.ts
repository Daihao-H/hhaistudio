/**
 * 「3D 建模」的状态（唯一状态库：仓库现有的 zustand）。
 *
 * 任务状态放在模块级 store 里，所以切页签、切项目、把 AI 页最小化再回来，跑着的任务、进度和已选来源都还在；
 * 轮询由页面负责，页面不在时服务端照常把任务跑完（再回来时按 taskId 续上）。
 */
import { create } from 'zustand';
import type { Model3DTaskKind, Model3DTaskState } from '@/api';

export type Model3DTab = Model3DTaskKind;
export type Model3DSource =
  | { kind: 'fromMesh'; taskId: string; url: string }
  | { kind: 'local'; path: string; url: string; name: string };

export interface Model3DImage {
  file: File;
  /** 只在页面里显示的 object URL；换图/卸载时释放 */
  url: string;
  name: string;
}

export interface Model3DParams {
  faces: number;
  texture: number;
  removeBg: boolean;
}

export const MODEL3D_FACES = [100000, 300000, 700000] as const;
export const MODEL3D_TEXTURES = [1024, 2048, 4096] as const;

interface Model3DStore {
  engine: 'unknown' | 'ready' | 'offline';
  starting: boolean;
  engineError: string | null;
  tab: Model3DTab;
  image: Model3DImage | null;
  params: Model3DParams;
  meshTask: Model3DTaskState | null;
  /** 任务启动时所在的项目：切项目后预览/下载仍指向产物真正落盘的项目 */
  meshProjectId: string | null;
  source: Model3DSource | null;
  rigMode: 'human' | 'generic';
  rigTask: Model3DTaskState | null;
  rigProjectId: string | null;
  submitting: boolean;

  setEngine: (engine: 'unknown' | 'ready' | 'offline', starting?: boolean, engineError?: string | null) => void;
  setStarting: (starting: boolean) => void;
  setTab: (tab: Model3DTab) => void;
  setImage: (image: Model3DImage | null) => void;
  patchParams: (patch: Partial<Model3DParams>) => void;
  setMeshTask: (task: Model3DTaskState | null, projectId?: string) => void;
  setSource: (source: Model3DSource | null) => void;
  setRigMode: (mode: 'human' | 'generic') => void;
  setRigTask: (task: Model3DTaskState | null, projectId?: string) => void;
  setSubmitting: (busy: boolean) => void;
}

export const useModel3D = create<Model3DStore>((set) => ({
  engine: 'unknown',
  starting: false,
  engineError: null,
  tab: 'image2mesh',
  image: null,
  params: { faces: 100000, texture: 1024, removeBg: true },
  meshTask: null,
  meshProjectId: null,
  source: null,
  rigMode: 'human',
  rigTask: null,
  rigProjectId: null,
  submitting: false,

  setEngine: (engine, starting = false, engineError = null) => set({ engine, starting, engineError }),
  setStarting: (starting) => set({ starting }),
  setTab: (tab) => set({ tab }),
  setImage: (image) => set((state) => {
    if (state.image && state.image.url !== image?.url) URL.revokeObjectURL(state.image.url);
    return { image };
  }),
  patchParams: (patch) => set((state) => ({ params: { ...state.params, ...patch } })),
  setMeshTask: (meshTask, projectId) => set({
    meshTask,
    ...(projectId ? { meshProjectId: projectId } : {}),
  }),
  setSource: (source) => set({ source }),
  setRigMode: (rigMode) => set({ rigMode }),
  setRigTask: (rigTask, projectId) => set({
    rigTask,
    ...(projectId ? { rigProjectId: projectId } : {}),
  }),
  setSubmitting: (submitting) => set({ submitting }),
}));
