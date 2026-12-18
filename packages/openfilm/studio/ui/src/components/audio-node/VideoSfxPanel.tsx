/**
 * 「AI 音效」的轻量面板（V3.6 任务书 D2）：时间轴工具条上的那个入口按开它。
 *
 * 它很薄：一张画面的缩略图、这一段的起止与时长、一句可以留空的补充要求、一个「生成音效」。
 * 它不做生成中心的事：任务走音频任务队列，结果就是那一条音效。
 *
 * 三种样子（外加失败）：准备画面 / 生成中 / 可试听。只有点了「生成音效」才会把画面送出去；
 * 打开面板、动播放头、选素材都不送（那是钱）。
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { AudioWaveform, Loader2, Play, Plus, RefreshCw, Search, Settings2, Square, TriangleAlert, X } from 'lucide-react';
import { useT } from '@/i18n';
import { formatTimecode } from '@/lib/timecode';
import {
  videoSfxDurationDiff, videoSfxLimit, videoSfxSeconds,
  VIDEO_SFX_MAX_SECONDS, VIDEO_SFX_MIN_SECONDS,
  type VideoSfxDrift, type VideoSfxRange,
} from '@/lib/audio-node/video-sfx-range.ts';
import type { VideoSfxAnchor, VideoSfxPhase, VideoSfxResult } from '@/lib/audio-node/video-sfx-panel-store.ts';

/** 面板画在按钮旁边：它在时间轴的外面（时间轴的盒子会剪掉溢出的东西），所以画在文档上。 */
const PANEL_Z = 10057;
const PANEL_W = 320;

const FIELD = 'w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]';
const BTN = 'inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-2 text-[11.5px] text-[var(--text)] transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-40';

export interface VideoSfxPanelProps {
  anchor: VideoSfxAnchor | null;
  range: VideoSfxRange | null;
  /** 人补的一句要求（留空也行）。 */
  text: string;
  onText(text: string): void;
  /** 人改了时间码：还是那一段，起止变了。 */
  onRange(fromMs: number, toMs: number): void;
  phase: VideoSfxPhase;
  result: VideoSfxResult | null;
  error: { code: string | null; message: string } | null;
  /** 缺密钥：面板给一个去设置的跳转。 */
  missingKey: boolean;
  /** 服务商那边已经读完了，确实没有火山方舟的密钥。 */
  arkMissing?: boolean;
  /** 火山方舟配好了没有（没配好就不发，免得白跑一次）。 */
  arkReady: boolean;
  /** 这一条已经落在时间轴上了：不再插第二次。 */
  inserted: boolean;
  /** 正在试听。 */
  previewing: boolean;
  /** 生成期间工程或画面变了：结果留着，但要人核对。 */
  drift: VideoSfxDrift;
  /** 这一次请求的号：同一次请求重放认它。 */
  requestId: string | null;
  /** 更早的结果有几条（留着，不盖现在这一次的，也不许落位）。 */
  staleCount: number;
  /** 这一段画面的缩略图（工程里自己切的那一帧）。 */
  thumbUrl: string | null;
  pictureTitle: string;

  onGenerate(): void;
  onCancel(): void;
  onRetry(): void;
  /** 查询已有结果（只读记录，不会再生成一次）。 */
  onQuery(): void;
  onPreview(): void;
  onInsert(): void;
  onRegenerate(): void;
  onOpenProviderSettings(): void;
  onClose(): void;
}

export function VideoSfxPanel(props: VideoSfxPanelProps) {
  const t = useT();
  const {
    anchor, range, text, onText, onRange, phase, result, error, missingKey, arkMissing, arkReady, inserted, previewing, drift,
    requestId, staleCount,
    thumbUrl, pictureTitle, onGenerate, onCancel, onRetry, onQuery, onPreview, onInsert, onRegenerate, onOpenProviderSettings, onClose,
  } = props;

  const ok = range && range.ok === true ? range : null;

  /* 面板摆在按钮旁边：下面放不下就翻上去。 */
  const place = React.useMemo(() => {
    if (!anchor || typeof window === 'undefined') return null;
    const below = window.innerHeight - anchor.bottom;
    const top = below > 280 ? anchor.bottom + 8 : Math.max(8, anchor.top - 288);
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - PANEL_W - 8));
    return { left, top };
  }, [anchor]);

  /* 这一段有多长、能不能送（太短太长当场说清，不发过去被拒）。 */
  const limit = ok ? videoSfxLimit(ok) : null;
  const seconds = ok ? videoSfxSeconds(ok) : 0;
  /* 做出来的音效与画面这一段差多少：差多少要看得见，绝不静默变速或截断。 */
  const diff = ok && result ? videoSfxDurationDiff(ok.toMs - ok.fromMs, result.dur) : null;

  const onStart = React.useCallback((which: 'from' | 'to') => (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!ok) return;
    const value = Number(e.target.value);
    if (!Number.isFinite(value)) return;
    const ms = Math.round(value * 1000);
    onRange(which === 'from' ? ms : ok.fromMs, which === 'to' ? ms : ok.toMs);
  }, [ok, onRange]);

  if (!place || typeof document === 'undefined') return null;

  const phaseWord = phase === 'ready' ? t('videoSfx.phase.ready')
    : phase === 'running' ? t('videoSfx.phase.running')
    : phase === 'done' ? t('videoSfx.phase.done')
    : phase === 'cancelled' ? t('videoSfx.phase.cancelled')
    : phase === 'unknown' ? t('videoSfx.phase.unknown')
    : t('videoSfx.phase.error');
  /* 网络没送到服务端的（没有 code）可以用同一个请求号重试；服务端已经答过的，只能「重新生成」（新的请求号）。 */
  const canRetrySame = phase === 'error' && !error?.code;
  const canQuery = Boolean(requestId) && (phase === 'cancelled' || phase === 'unknown' || phase === 'error');

  return createPortal(
    <div
      role="dialog"
      aria-label={t('videoSfx.title')}
      data-video-sfx-panel=""
      style={{ left: place.left, top: place.top, width: PANEL_W, zIndex: PANEL_Z }}
      className="fixed flex max-h-[80vh] flex-col overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-raised)]/95 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur-[20px]"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <AudioWaveform size={14} className="text-[var(--accent)]" aria-hidden />
        <span className="text-[12px] font-medium text-[var(--text)]">{t('videoSfx.title')}</span>
        <span className="ml-auto rounded-full bg-[var(--bg-field)] px-1.5 py-[1px] text-[10.5px] text-[var(--text-muted)]">{phaseWord}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('videoSfx.close')}
          title={t('videoSfx.close')}
          className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <X size={13} />
        </button>
      </div>

      <div className="flex flex-col gap-2.5 overflow-y-auto px-3 py-2.5">
        {!ok ? (
          <p className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
            <TriangleAlert size={12} className="text-[var(--warn)]" aria-hidden />
            {t('videoSfx.noPicture')}
          </p>
        ) : (
          <>
            {/* 这一段画面：缩略图 + 起止 + 时长 */}
            <div className="flex items-center gap-2.5">
              <div className="h-[54px] w-[86px] shrink-0 overflow-hidden rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]">
                {thumbUrl ? (
                  <img src={thumbUrl} alt={pictureTitle || t('videoSfx.title')} className="h-full w-full object-cover" />
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11.5px] text-[var(--text)]">{pictureTitle || t('videoSfx.range')}</div>
                <div className="mt-0.5 font-mono text-[11.5px] text-[var(--text-muted)]">
                  {formatTimecode(ok.fromMs)} → {formatTimecode(ok.toMs)}
                </div>
                <div className="text-[11px] text-[var(--text-faint)]">
                  {t('videoSfx.duration')} {seconds.toFixed(1)}{t('videoSfx.secondsUnit')}
                </div>
              </div>
            </div>

            {/* 这一段是怎么来的：入出点 / 选中的画面 / 播放头所在画面 */}
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <span className="rounded-[4px] bg-[var(--bg-field)] px-1.5 py-[1px]">{t('videoSfx.source.' + ok.source)}</span>
              {ok.proposed ? <span className="text-[var(--warn)]">{t('videoSfx.proposed')}</span> : null}
            </div>

            {/* 时间码可以改：多选的时候拟采用的范围未必是想要的 */}
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                {t('videoSfx.from')}
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={Math.round(ok.fromMs / 100) / 10}
                  onChange={onStart('from')}
                  aria-label={t('videoSfx.from')}
                  className="w-[70px] rounded-[5px] border border-[var(--border)] bg-[var(--bg-field)] px-1 py-[2px] font-mono text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                {t('videoSfx.to')}
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={Math.round(ok.toMs / 100) / 10}
                  onChange={onStart('to')}
                  aria-label={t('videoSfx.to')}
                  className="w-[70px] rounded-[5px] border border-[var(--border)] bg-[var(--bg-field)] px-1 py-[2px] font-mono text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </label>
            </div>

            {/* 补充要求：留空也能生成 */}
            <label className="block">
              <span className="text-[11px] text-[var(--text-muted)]">{t('videoSfx.extra')}</span>
              <input
                type="text"
                value={text}
                onChange={(e) => onText(e.target.value)}
                placeholder={t('videoSfx.extraHint')}
                aria-label={t('videoSfx.extra')}
                className={'mt-1 ' + FIELD}
              />
            </label>

            {/* 送到哪里、要花钱：说在前面 */}
            <p className="flex items-start gap-1.5 rounded-[6px] bg-[var(--bg-field)] px-2 py-1.5 text-[10.5px] leading-[1.5] text-[var(--text-muted)]">
              <TriangleAlert size={11} className="mt-[2px] shrink-0 text-[var(--warn)]" aria-hidden />
              {t('videoSfx.cost')}
            </p>

            {limit && !limit.ok ? (
              <p className="text-[11px] text-[var(--err)]">
                {limit.code === 'too-long'
                  ? t('videoSfx.tooLong').replace('{n}', String(VIDEO_SFX_MAX_SECONDS))
                  : t('videoSfx.tooShort').replace('{n}', String(VIDEO_SFX_MIN_SECONDS))}
              </p>
            ) : null}
          </>
        )}

        {missingKey || arkMissing ? (
          <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1.5">
            <span className="text-[11px] text-[var(--text-muted)]">{t('videoSfx.missingKey')}</span>
            <button type="button" className={BTN + ' ml-auto'} onClick={onOpenProviderSettings}>
              <Settings2 size={12} />{t('videoSfx.openSettings')}
            </button>
          </div>
        ) : null}

        {error && !missingKey ? (
          <p className="flex items-start gap-1.5 text-[11px] text-[var(--err)]">
            <TriangleAlert size={12} className="mt-[1px] shrink-0" aria-hidden />
            {error.message}
          </p>
        ) : null}

        {drift ? (
          <p className="flex items-start gap-1.5 text-[11px] text-[var(--warn)]">
            <TriangleAlert size={12} className="mt-[1px] shrink-0" aria-hidden />
            {t('videoSfx.drift.' + drift)}
          </p>
        ) : null}

        {diff && !diff.same ? (
          <p className="text-[11px] text-[var(--text-muted)]">
            {t('videoSfx.durationDiff')
              .replace('{sound}', (diff.soundMs / 1000).toFixed(1) + 's')
              .replace('{range}', (diff.rangeMs / 1000).toFixed(1) + 's')}
          </p>
        ) : null}

        {result ? (
          <p className="text-[10.5px] text-[var(--text-faint)]">
            {t('videoSfx.model')} {result.model} · {result.path}
          </p>
        ) : null}

        {requestId ? (
          <p className="break-all text-[10.5px] text-[var(--text-faint)]">
            {t('videoSfx.requestId')} {requestId}
          </p>
        ) : null}

        {staleCount > 0 ? (
          <p className="flex items-start gap-1.5 text-[10.5px] text-[var(--warn)]">
            <TriangleAlert size={11} className="mt-[1px] shrink-0" aria-hidden />
            {t('videoSfx.stale').replace('{n}', String(staleCount))}
          </p>
        ) : null}
      </div>

      <div className="flex items-center gap-1.5 border-t border-[var(--border)] px-3 py-2">
        {phase === 'ready' ? (
          <button
            type="button"
            className={BTN + ' border-[var(--accent)] text-[var(--accent)]'}
            disabled={!ok || !arkReady || (limit ? !limit.ok : true)}
            onClick={onGenerate}
          >
            <AudioWaveform size={12} />{t('videoSfx.generate')}
          </button>
        ) : null}
        {phase === 'running' ? (
          <button type="button" className={BTN} onClick={onCancel}>
            <Square size={11} />{t('videoSfx.cancel')}
          </button>
        ) : null}
        {phase === 'error' ? (
          <>
            {canQuery ? (
              <button type="button" className={BTN} onClick={onQuery}>
                <Search size={12} />{t('videoSfx.query')}
              </button>
            ) : null}
            {canRetrySame ? (
              <button type="button" className={BTN} onClick={onRetry}>
                <RefreshCw size={12} />{t('videoSfx.retry')}
              </button>
            ) : null}
            <button type="button" className={BTN + ' ml-auto'} onClick={onRegenerate}>
              <RefreshCw size={12} />{t('videoSfx.regenerate')}
            </button>
          </>
        ) : null}
        {phase === 'cancelled' || phase === 'unknown' ? (
          <>
            <button type="button" className={BTN} onClick={onQuery}>
              <Search size={12} />{t('videoSfx.query')}
            </button>
            <button type="button" className={BTN + ' ml-auto'} onClick={onRegenerate}>
              <RefreshCw size={12} />{t('videoSfx.regenerate')}
            </button>
          </>
        ) : null}
        {phase === 'done' ? (
          <>
            <button type="button" className={BTN} onClick={onPreview}>
              {previewing ? <Square size={11} /> : <Play size={12} />}
              {previewing ? t('videoSfx.stopPreview') : t('videoSfx.preview')}
            </button>
            <button type="button" className={BTN + ' border-[var(--accent)] text-[var(--accent)]'} disabled={inserted || drift !== null} onClick={onInsert}>
              <Plus size={12} />{inserted ? t('videoSfx.inserted') : t('videoSfx.insert')}
            </button>
            <button type="button" className={BTN + ' ml-auto'} onClick={onRegenerate}>
              <RefreshCw size={12} />{t('videoSfx.regenerate')}
            </button>
          </>
        ) : null}
        {phase === 'running' ? (
          <span className="ml-auto flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <Loader2 size={12} className="animate-spin" aria-hidden />{t('videoSfx.phase.running')}
          </span>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
