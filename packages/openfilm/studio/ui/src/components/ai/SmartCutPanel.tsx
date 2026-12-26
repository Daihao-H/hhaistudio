/**
 * 智能切分的面板（C28，方案一 组 F）：时间线工具条上那个「智能切分」按下来以后看见的东西。
 *
 * 先选这一段时间线上的一段（哪一段视频），再选一种看法（镜头变了 / 安静下来了 / 节拍到了 / 小节到了），
 * 服务端用 ffmpeg 读出切点（项目里什么也不写），切点摆在这里可以去掉几个、添几个，
 * 然后「应用」——应用走的是时间线自己的 split（服务端的 apply，一刀一次写入）。
 *
 * 切点是**素材自己的时间**（秒，从这个文件的 0 起算）：落到时间线的哪一段上，是服务端按那一段的 trim 找的。
 */
import React from 'react';
import { Sparkles, X } from 'lucide-react';
import { useT } from '@/i18n';
import { api, type CutPreview } from '@/api';
import { CutPreview as CutList } from './CutPreview';

/** 一段视频在时间线上：它是谁、它的文件是哪个、它放的是哪一段素材。 */
export interface SmartCutClip {
  id: string;
  src: string;
  /** the part of the file this clip plays */
  time?: [number, number];
}

export function SmartCutPanel({
  projectId,
  clips,
  onClose,
  onApplied,
}: {
  projectId: string;
  /** the video clips of this project */
  clips: readonly SmartCutClip[];
  onClose: () => void;
  /** how many cuts went through */
  onApplied: (applied: number) => void;
}) {
  const t = useT();
  const [clipId, setClipId] = React.useState<string>(clips[0]?.id ?? '');
  const [mode, setMode] = React.useState<CutPreview['mode']>('shots');
  const [preview, setPreview] = React.useState<CutPreview | null>(null);
  const [cuts, setCuts] = React.useState<number[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const chosen = clips.find((one) => one.id === clipId) ?? null;

  const detect = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const found = await api.aiDetectCuts({ projectId, src: chosen.src, mode });
      setPreview(found);
      setCuts(found.cuts.map((one) => one.at));
    } catch (why) {
      setPreview(null);
      setCuts([]);
      setError(why instanceof Error ? why.message : String(why));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const done = await api.aiApplyCuts({ projectId, cuts, src: chosen.src });
      onApplied(done.applied);
      setPreview(null);
      setCuts([]);
    } catch (why) {
      setError(why instanceof Error ? why.message : String(why));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-col gap-2 rounded-[16px] border border-[var(--border)] bg-[var(--bg-panel)] p-2.5" data-smart-cut="">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text)]">
          <Sparkles size={12} />
          {t('ai.cuts.title')}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('ai.cuts.close')}
          data-smart-cut-close=""
          className="shrink-0 rounded-[6px] p-0.5 text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <X size={13} />
        </button>
      </div>
      {!clips.length ? <p className="text-[12px] text-[var(--text-muted)]">{t('ai.cuts.noClips')}</p> : null}
      {clips.length ? (
        <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
          <span className="shrink-0">{t('ai.cuts.which')}</span>
          <select
            value={clipId}
            onChange={(event) => { setClipId(event.target.value); setPreview(null); setCuts([]); }}
            data-smart-cut-clip=""
            className="min-w-0 flex-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-[12px] text-[var(--text)]"
          >
            {clips.map((one) => (
              <option key={one.id} value={one.id}>
                {one.src}{one.time ? ` (${one.time[0].toFixed(1)}–${one.time[1].toFixed(1)}s)` : ''}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="flex flex-wrap gap-1">
        {(['shots', 'breaths', 'beats', 'bars'] as const).map((one) => (
          <button
            key={one}
            type="button"
            onClick={() => { setMode(one); setPreview(null); setCuts([]); }}
            aria-pressed={mode === one}
            data-smart-cut-mode={one}
            className={`h-[22px] rounded-[6px] border px-1.5 text-[11px] transition ${
              mode === one ? 'border-[var(--border-strong)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {t(`ai.cuts.mode.${one}`)}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => void detect()}
        disabled={busy || !chosen}
        data-smart-cut-detect=""
        className="h-[26px] self-start rounded-[8px] border border-[var(--border-strong)] px-2 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
      >
        {busy ? t('ai.cuts.detecting') : t('ai.cuts.detect')}
      </button>
      {preview ? (
        <CutList
          preview={preview}
          cuts={cuts}
          onChange={setCuts}
          onApply={() => void apply()}
          busy={busy}
          error={error}
        />
      ) : error ? <p className="text-[12px] text-[var(--err)]" data-smart-cut-error="">{error}</p> : null}
    </div>
  );
}
