/**
 * 「AI 音效」面板背后的那一层（V3.6 D2；V3.7 E1 改成一次动作一个请求号）。
 *
 * 面板自己只管画；这里管做事：把这一段送去火山方舟（POST /api/sfx-video）、把做好的音效
 * 放到时间轴上、试听时把时间轴停掉（不叠播）、缺密钥时给一个去设置的跳转。
 *
 * V3.7 的规矩：
 *   · 一次用户动作一个请求号：断线重试用同一个号（服务端重放，不会再上一次云），
 *     主动「重新生成」用新的号（那是一次新的生成，也是一次新的计费）；
 *   · 取消分两种：提交之前取消 = 没有上传没有计费；提交之后中断 = 状态不明（可能继续计费）；
 *   · 任何情况下都不自动重发；想知道有没有做好的，问「查询已有结果」（只读记录）。
 */
import React from 'react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { useProviders } from '@/lib/providers';
import { audioTaskQueue } from '@/lib/audio-node/audio-task-queue.ts';
import { useVideoSfxPanel } from '@/lib/audio-node/video-sfx-panel-store.ts';
import {
  videoSfxAdjusted, videoSfxCanInsert, videoSfxDrift, videoSfxPictureToken, videoSfxRequest,
  videoSfxTokenSame,
  type VideoSfxPicture,
} from '@/lib/audio-node/video-sfx-range.ts';
import { VideoSfxPanel } from './VideoSfxPanel.tsx';

export interface VideoSfxPanelHostProps {
  /** 当前工程：生成与落位都以它为准。 */
  projectId: string;
  /** 把做好的音效放到时间轴上（一步撤销）。 */
  onInsert(path: string, durationMs: number, atMs: number, fromTrack?: number): Promise<boolean>;
  /** 去供应商设置（单次跳转；跳过去以后范围还在）。 */
  onOpenProviderSettings(): void;
  onPreviewAt(fromMs: number, toMs: number): void;
  clock(): { time: number; playing: boolean; rate: number };
  stopPlayback(): void;
  revision?: string | null;
  /** 工程里的文件在浏览器里能播的地址。 */
  fileUrlOf(path: string): string;
}

/** 这一段画面的缩略图：工程里自己切的那一帧（视频取它的入点那一帧）。 */
function thumbOf(projectId: string, picture: VideoSfxPicture | null): string | null {
  if (!picture?.src) return null;
  const ms = picture.kind === 'image' ? 0 : Math.round(picture.inMs ?? 0);
  return '/api/projects/' + encodeURIComponent(projectId) + '/media?what=frame&path='
    + encodeURIComponent(picture.src) + '&ms=' + ms + '&w=200';
}

export function VideoSfxPanelHost(props: VideoSfxPanelHostProps) {
  const t = useT();
  const { projectId, onInsert, onOpenProviderSettings, onPreviewAt, clock, stopPlayback, revision, fileUrlOf } = props;
  const open = useVideoSfxPanel((s) => s.open);
  const anchor = useVideoSfxPanel((s) => s.anchor);
  const range = useVideoSfxPanel((s) => s.range);
  const text = useVideoSfxPanel((s) => s.text);
  const phase = useVideoSfxPanel((s) => s.phase);
  const result = useVideoSfxPanel((s) => s.result);
  const error = useVideoSfxPanel((s) => s.error);
  const missingKey = useVideoSfxPanel((s) => s.missingKey);
  const insertedPath = useVideoSfxPanel((s) => s.insertedPath);
  const startedAt = useVideoSfxPanel((s) => s.startedAt);
  const requestId = useVideoSfxPanel((s) => s.requestId);
  const stale = useVideoSfxPanel((s) => s.stale);

  const providers = useProviders();
  /** 火山方舟配好了没有：没配好就不发（免得白跑一次，也白问一句）。 */
  const arkReady = React.useMemo(() => {
    const ark = providers.state?.providers?.find((one) => one.id === 'doubao-ark');
    return Boolean(ark?.source);
  }, [providers.state]);
  /** 服务商那边已经读完了吗：还没读完的时候不能说「没配密钥」。 */
  const arkKnown = Boolean(providers.state);

  /** 队列里那条任务的 id：取消要靠它。 */
  const taskIdRef = React.useRef<string | null>(null);
  /** 落位去重：同一条音效不插两次。 */
  const inFlightRef = React.useRef<Set<string>>(new Set());
  const insertedRef = React.useRef<Set<string>>(new Set());
  /* 面板重新打开时，落位的记录从头算：这一次是新的决定（同一条文件也可以再放一次）。 */
  React.useEffect(() => {
    if (!open) return;
    inFlightRef.current = new Set();
    insertedRef.current = new Set();
  }, [open]);

  /** 试听用的那个 audio 元素。 */
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [previewing, setPreviewing] = React.useState(false);

  const originRevision = React.useRef<string | null | undefined>(undefined);
  const stopAudition = React.useCallback(() => {
    audioRef.current?.pause();
    if (previewing) stopPlayback();
    setPreviewing(false);
  }, [previewing, stopPlayback]);

  // Read the transport clock directly, including after seeks. Never edit track gain for an audition.
  React.useEffect(() => {
    if (!previewing) return;
    const audio = audioRef.current;
    if (!audio || !open || !range?.ok || !result || insertedPath || revision !== originRevision.current ||
        startedAt?.projectId !== projectId) {
      stopAudition();
      return;
    }
    let frame = 0;
    let pending = false;
    let disposed = false;
    const tick = () => {
      if (disposed) return;
      const { time, playing, rate } = clock();
      const offset = time - range.fromMs / 1000;
      if (time >= range.toMs / 1000 || offset >= result.dur) {
        stopAudition();
        return;
      }
      if (!playing || rate <= 0 || offset < -0.02) {
        audio.pause();
      } else {
        audio.playbackRate = rate;
        if (audio.readyState && !audio.seeking && Math.abs(audio.currentTime - offset) > 0.03) {
          audio.currentTime = Math.max(0, offset);
        }
        if (audio.paused && !pending) {
          pending = true;
          void audio.play().catch(() => {
            if (!disposed && clock().playing) stopAudition();
          }).finally(() => { pending = false; });
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { disposed = true; cancelAnimationFrame(frame); audio.pause(); };
  }, [previewing, open, projectId, revision, range, result, insertedPath, startedAt, clock, stopAudition]);

  /**
   * 这一次生成：只有点了按钮才走这里。
   * mode 'new' 是新的动作（新的请求号）；mode 'retry' 是同一个动作再来一次（同一个请求号：
   * 服务端认它，做过了就把上次的答案给回来，不会再上一次云）。
   */
  const generate = React.useCallback((mode: 'new' | 'retry' = 'new') => {
    const store = useVideoSfxPanel.getState();
    const rangeNow = store.range;
    if (!rangeNow?.ok || !store.projectId) return;
    /* 已经在跑、或者这一段太短太长：都不发（多发一次就是多一次计费） */
    const requestId = store.start(mode);
    if (!requestId) return;
    if (mode === 'new') originRevision.current = revision;
    const body = videoSfxRequest(store.projectId, rangeNow, store.text, requestId);
    const token = videoSfxPictureToken(store.projectId, rangeNow);
    const label = t('videoSfx.title') + ' ' + rangeNow.fromMs + '-' + rangeNow.toMs;
    const task = audioTaskQueue.submit({
      kind: 'sfx-video',
      label,
      params: body,
      run: async (signal) => {
        /* 请求送出去了：之后的取消就是「状态不明」，不是「没有上传」 */
        const owner = useVideoSfxPanel.getState();
        if (signal.aborted || owner.requestId !== requestId || owner.phase !== 'running') throw new Error('已取消');
        owner.markSubmitted();
        const answer = await api.sfxVideo(
          store.projectId as string,
          { revision: originRevision.current ?? undefined, from: body.from, to: body.to, requestId: body.requestId, ...(body.text ? { text: body.text } : {}) },
          signal,
        );
        if (!answer.ok) {
          const state = useVideoSfxPanel.getState();
          if (state.requestId !== requestId) throw new Error(answer.error);
          if (signal.aborted) {
            /* 人自己停的：提交之前取消没有计费，提交之后状态不明 */
            state.cancelRun();
            throw new Error(answer.error);
          }
          if (answer.code === 'cancelled') {
            state.cancelRun();
          } else if (answer.code === 'state-unknown') {
            /* 云端可能还在跑：不明说不明，绝不自动重发 */
            state.cancelRun();
          } else if (answer.code === 'busy') {
            /* 同一个请求号还在做：它还在跑，不是失败 */
            useVideoSfxPanel.setState({ phase: 'running', error: null });
          } else {
            state.fail(answer.code, answer.error);
          }
          throw new Error(answer.error);
        }
        useVideoSfxPanel.getState().succeed({
          path: answer.path, dur: answer.dur, model: answer.model, seconds: answer.seconds,
          requestId: answer.requestId, token,
        });
        return { localPath: answer.path, duration: answer.dur };
      },
    });
    taskIdRef.current = task.id;
  }, [t, revision]);

  /** 取消：不再等它（不等于没生成过，所以不自动重来）。 */
  const cancel = React.useCallback(() => {
    const id = taskIdRef.current;
    if (id) audioTaskQueue.cancel(id);
    taskIdRef.current = null;
    useVideoSfxPanel.getState().cancelRun();
  }, []);

  /**
   * 查询已有结果：只读服务端记下来的状态，永远不会触发一次新的生成。
   * 断线重连、状态不明之后，用它去看有没有已经做好的音效。
   */
  const query = React.useCallback(async () => {
    const store = useVideoSfxPanel.getState();
    const id = store.requestId;
    if (!id) return;
    const status = await api.sfxVideoStatus(id);
    const state = useVideoSfxPanel.getState();
    if (state.requestId !== id || state.projectId !== store.projectId) return;
    if (!status.ok) {
      state.fail(status.code, status.error);
      return;
    }
    if (status.status === 'done' && status.answer) {
      const token = state.startedAt?.token ?? videoSfxPictureToken(state.projectId ?? '', state.range);
      state.adoptResult({
        path: status.answer.path, dur: status.answer.dur, model: status.answer.model,
        seconds: status.answer.seconds, requestId: status.requestId, token,
      });
      return;
    }
    if (status.status === 'running') {
      useVideoSfxPanel.setState({ phase: 'running', error: null });
      return;
    }
    state.fail(status.status, t('videoSfx.status.' + status.status));
  }, [t]);

  const preview = React.useCallback(() => {
    if (previewing) { stopAudition(); return; }
    const el = audioRef.current;
    if (!el || !result || !range?.ok || (!insertedPath && originRevision.current !== revision) || startedAt?.projectId !== projectId) return;
    if (!insertedPath) {
      el.src = fileUrlOf(result.path);
      el.currentTime = 0;
      setPreviewing(true);
    }
    onPreviewAt(range.fromMs, Math.min(range.toMs, range.fromMs + result.dur * 1000));
  }, [previewing, stopAudition, result, range, insertedPath, fileUrlOf, onPreviewAt, revision, projectId, startedAt]);

  /** 加入时间轴：以这一段的起点对齐，音效自己的长度就是它的长度（不变速、不截断）。 */
  const insert = React.useCallback(async () => {
    const store = useVideoSfxPanel.getState();
    const made = store.result;
    const rangeNow = store.range;
    if (!made || !rangeNow?.ok) return;
    /* 落位前再对一次画面：这一段画面变了，就不是这一次的音效，不许静默入轨 */
    if (originRevision.current !== revision || projectId !== store.projectId) return;
    stopAudition();
    const nowToken = videoSfxPictureToken(store.projectId ?? '', rangeNow);
    if (!videoSfxTokenSame(made.token, nowToken)) return;
    if (!videoSfxCanInsert(inFlightRef.current, insertedRef.current, made.path)) return;
    inFlightRef.current.add(made.path);
    try {
      const landed = await onInsert(made.path, Math.round(made.dur * 1000), rangeNow.fromMs, rangeNow.picture?.track);
      if (landed) {
        insertedRef.current.add(made.path);
        useVideoSfxPanel.getState().markInserted(made.path);
      }
    } finally {
      inFlightRef.current.delete(made.path);
    }
  }, [onInsert, revision, projectId, stopAudition]);

  /* 工程换了或画面变了：结果留着，但要人核对，不许自动写。 */
  const drift = React.useMemo(() => videoSfxDrift(startedAt, range && range.ok === true
    ? { projectId, fromMs: range.fromMs, toMs: range.toMs }
    : null), [startedAt, range, projectId]);

  const picture = range && range.ok === true ? range.picture : null;

  if (!open) return null;

  return (
    <>
      <audio ref={audioRef} onEnded={stopAudition} className="hidden" data-video-sfx-audition="" />
      <VideoSfxPanel
        anchor={anchor}
        range={range}
        text={text}
        onText={(next) => useVideoSfxPanel.getState().setText(next)}
        onRange={(fromMs, toMs) => {
          const store = useVideoSfxPanel.getState();
          const current = store.range;
          if (!current?.ok) return;
          store.setRange(videoSfxAdjusted(current, fromMs, toMs));
        }}
        phase={phase}
        result={result}
        error={error}
        missingKey={missingKey}
        arkReady={arkReady}
        arkMissing={arkKnown && !arkReady}
        inserted={Boolean(insertedPath)}
        previewing={previewing}
        drift={result && !insertedPath && revision !== originRevision.current ? 'range' : drift}
        requestId={requestId}
        staleCount={stale.length}
        thumbUrl={thumbOf(projectId, picture)}
        pictureTitle={picture?.title ?? ''}
        onGenerate={() => generate('new')}
        onCancel={cancel}
        onRetry={() => generate('retry')}
        onQuery={() => { void query(); }}
        onPreview={preview}
        onInsert={() => { void insert(); }}
        onRegenerate={() => { stopAudition(); generate('new'); }}
        onOpenProviderSettings={onOpenProviderSettings}
        onClose={() => useVideoSfxPanel.getState().closePanel()}
      />
    </>
  );
}
