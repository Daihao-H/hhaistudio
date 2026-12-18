/**
 * 「AI 音效」轻量面板的状态（V3.6 D2；V3.7 E1 改成「一次动作一个请求号」）。
 *
 * V3.7 补的规矩（都在这里定死，不在组件里）：
 *   · 一次用户动作一个请求号（requestId）：重试/断线重连用同一个号，主动「重新生成」用新的号；
 *   · 提交之前取消 = cancelled（没有上传，没有计费）；提交之后中断 = unknown（可能继续计费）；
 *   · 结果带着请求号与画面凭据回来：不是这一次的，不盖现在的任务（旧结果单独留着）；
 *   · 任何情况下都不自动重发：要再来一次，由人点「重新生成」（那是新的请求号）。
 */
import { create } from 'zustand';
import {
  videoSfxLimit, videoSfxPictureToken, videoSfxRequestId, videoSfxTokenSame,
  type VideoSfxPictureToken, type VideoSfxRange, type VideoSfxRangeOk,
} from './video-sfx-range.ts';

/** 面板的样子：准备画面 / 生成中 / 可试听 / 失败 / 已取消 / 状态不明。 */
export type VideoSfxPhase = 'ready' | 'running' | 'done' | 'error' | 'cancelled' | 'unknown';

/** 做好的一条音效（带着它是从哪一次请求来的）。 */
export interface VideoSfxResult {
  /** 工程内的相对路径。 */
  path: string;
  /** 音效自己的长度（秒）。 */
  dur: number;
  /** 用的哪个模型（服务端说的，不让人选）。 */
  model: string;
  seconds: number;
  /** 这一次请求的号。 */
  requestId: string;
  /** 做这一条时的那段画面的凭据（回来时对一遍）。 */
  token: VideoSfxPictureToken;
}

/** 出错了：code 是服务端的码（网络断了没有码，那就是 null）。 */
export interface VideoSfxFailure {
  code: string | null;
  message: string;
}

/** 按钮在屏幕上的位置：面板画在它旁边。 */
export interface VideoSfxAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 生成开始时的工程与范围：结果回来时对一遍。 */
export interface VideoSfxStarted {
  projectId: string;
  fromMs: number;
  toMs: number;
  token: VideoSfxPictureToken;
}

export interface VideoSfxPanelState {
  open: boolean;
  anchor: VideoSfxAnchor | null;
  /** 当前工程：生成与落位都以它为准。 */
  projectId: string | null;
  range: VideoSfxRange | null;
  /** 人补的一句要求（留空也行）。 */
  text: string;
  phase: VideoSfxPhase;
  result: VideoSfxResult | null;
  error: VideoSfxFailure | null;
  /** 缺密钥：面板给一个去供应商设置的跳转。 */
  missingKey: boolean;
  /** 已经落位的那一条：不再重复插入。 */
  insertedPath: string | null;
  /** 生成开始时的工程与范围：结果回来时对一遍。 */
  startedAt: VideoSfxStarted | null;
  /** 这一次请求的号：同一个动作的重试用同一个，主动重新生成用新的。 */
  requestId: string | null;
  /** 请求已经送出去了吗：决定了取消是「已取消」还是「状态不明」。 */
  submitted: boolean;
  /** 更早的结果：留着给人看，不盖现在这一次的任务，也不许落位。 */
  stale: VideoSfxResult[];

  /** 打开面板（时间轴的工具条按钮叫它）。 */
  openPanel(args: { anchor: VideoSfxAnchor; projectId: string; range: VideoSfxRange }): void;
  closePanel(): void;
  setText(text: string): void;
  /** 改了时间码：还是那一段，起止变了。 */
  setRange(range: VideoSfxRange): void;
  /** 开始一次生成：'new' 是新的动作（新的请求号），'retry' 是同一个动作再来一次（同一个请求号）。 */
  start(mode: 'new' | 'retry'): string | null;
  /** 请求已经送到服务端了。 */
  markSubmitted(): void;
  succeed(result: VideoSfxResult): boolean;
  fail(code: string | null, message: string): void;
  /** 取消：没送出去是 cancelled，送出去了是 unknown（可能继续计费）。 */
  cancelRun(): VideoSfxPhase;
  /** 「查询已有结果」查回来的那一条：画面对得上才算数。 */
  adoptResult(result: VideoSfxResult): boolean;
  markInserted(path: string): void;
  reset(): void;
}

const initial = {
  open: false,
  anchor: null as VideoSfxAnchor | null,
  projectId: null as string | null,
  range: null as VideoSfxRange | null,
  text: '',
  phase: 'ready' as VideoSfxPhase,
  result: null as VideoSfxResult | null,
  error: null as VideoSfxFailure | null,
  missingKey: false,
  insertedPath: null as string | null,
  startedAt: null as VideoSfxStarted | null,
  requestId: null as string | null,
  submitted: false,
  stale: [] as VideoSfxResult[],
};

export const useVideoSfxPanel = create<VideoSfxPanelState>((set, get) => ({
  ...initial,

  openPanel: ({ anchor, projectId, range }) => set((state) => ({
    open: true,
    anchor,
    projectId,
    range,
    /* 换了一段画面，之前那条结果就不再是这一段的了 */
    phase: 'ready',
    result: null,
    error: null,
    missingKey: false,
    insertedPath: null,
    startedAt: null,
    requestId: null,
    submitted: false,
    stale: [],
    /* 人写的那句要求留着：多半还是在这一段上用 */
    text: state.text,
  })),

  closePanel: () => set({ open: false, anchor: null }),

  setText: (text) => set({ text }),

  setRange: (range) => set({ range }),

  start: (mode) => {
    const state = get();
    /* 已经在跑：不再发一次（那是一次新的计费） */
    if (state.phase === 'running') return null;
    if (!state.range?.ok) return null;
    if (!state.projectId) return null;
    /* 太长太短当场说清楚，不发过去被拒 */
    if (!videoSfxLimit(state.range).ok) return null;
    /* 同一个动作的重试用同一个请求号：服务端认它，不会再上一次云 */
    const requestId = mode === 'retry' && state.requestId ? state.requestId : videoSfxRequestId();
    const token = videoSfxPictureToken(state.projectId, state.range);
    set({
      phase: 'running',
      result: null,
      error: null,
      missingKey: false,
      requestId,
      submitted: false,
      insertedPath: null,
      startedAt: {
        projectId: state.projectId,
        fromMs: state.range.fromMs,
        toMs: state.range.toMs,
        token,
      },
    });
    return requestId;
  },

  markSubmitted: () => set({ submitted: true }),

  succeed: (result) => {
    const state = get();
    /* 不是这一次请求的结果：不盖现在的任务，单独留着（旧结果不许静默入轨） */
    if (state.requestId && result.requestId !== state.requestId) {
      set({ stale: [...state.stale, result] });
      return false;
    }
    /* 已经不在「生成中」了（取消过、或者已经做完）：这一条只留着，等人点「查询已有结果」 */
    if (state.phase !== 'running') {
      set({ stale: [...state.stale, result] });
      return false;
    }
    set({ phase: 'done', result, error: null });
    return true;
  },

  fail: (code, message) => set({
    phase: 'error',
    error: { code, message },
    missingKey: code === 'no-key',
  }),

  cancelRun: () => {
    const state = get();
    if (state.phase !== 'running') return state.phase;
    /* 还没送到服务端：取消了，没有上传，没有计费 */
    const phase: VideoSfxPhase = state.submitted ? 'unknown' : 'cancelled';
    set({ phase, error: null });
    return phase;
  },

  adoptResult: (result) => {
    const state = get();
    /* 查回来的结果：画面对得上才算数，对不上就单独留着，不许落位 */
    const now = videoSfxPictureToken(state.projectId ?? '', state.range);
    if (!videoSfxTokenSame(result.token, now)) {
      set({ stale: [...state.stale, result] });
      return false;
    }
    set({ phase: 'done', result, error: null, requestId: result.requestId });
    return true;
  },

  markInserted: (path) => set({ insertedPath: path }),

  reset: () => set({ ...initial }),
}));

/** 面板的状态，不带 React 就能读（接线与测试都用它）。 */
export const videoSfxPanel = useVideoSfxPanel;

/** 这一段能不能生成（范围在、长度在服务端的收下范围内）。 */
export function videoSfxReadyToSend(range: VideoSfxRange | null): range is VideoSfxRangeOk {
  if (!range || !range.ok) return false;
  return videoSfxLimit(range).ok;
}
