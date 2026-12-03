/**
 * 结果文件的试听：用的是素材库那套预览播放器（lib/library-player.ts，同一个 createPreviewPlayer），
 * 不另造一个播放器、也不引新的依赖。
 *
 * **地址从哪来**：结果文件在工程自己的文件夹里（assets/audio/…），它由工程的文件夹地址给出——
 * ProjectView 的 `folder`（工程的 files 在影片那个 origin 上的地址，媒体面板放音也是用它）。
 */
import * as React from 'react';
import { createPreviewPlayer } from '@/lib/library-player';

/** 一个能放的东西：这里只有结果文件，id 是它在工程里的相对路径。 */
export interface VoicePreviewItem { id: string; durationMs?: number }

export interface VoicePreview {
  /** 现在放的是哪一个结果（工程内的相对路径）；没在放就是 null */
  playing: string | null;
  /** 正在往回取这个文件 */
  loading: boolean;
  /** 放不出来（文件不在、读不了） */
  error: boolean;
  /** 放它 / 停它（同一个再点一次是停） */
  toggle: (rel: string, src: string, durationMs?: number) => void;
}

/** 试听用的播放器：对话框开着时它在，关掉时它停。 */
export function useVoicePreview(): VoicePreview {
  const [player] = React.useState(() => createPreviewPlayer<VoicePreviewItem>());
  const state = React.useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  /* 对话框关掉了，放声也停 */
  React.useEffect(() => player.close, [player]);
  const playing = state.status === 'playing' || state.status === 'loading';
  return {
    playing: playing ? state.item?.id ?? null : null,
    loading: state.status === 'loading',
    error: state.status === 'error',
    toggle: (rel, src, durationMs) => player.toggle({ id: rel, ...(durationMs != null ? { durationMs } : {}) }, src),
  };
}
