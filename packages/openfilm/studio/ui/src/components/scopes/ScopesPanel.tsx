/**
 * 示波器面板：波形 / RGB Parade / 矢量 / 直方图。只读播放器的最终画面（服务端用 ffmpeg 解一帧，src/scopes.mjs 分析），
 * 不改动源文件或渲染结果。播放时每 500ms 取一次（≤256 列、隔行），暂停时取高精度（≤512 列、逐行）。
 *
 * 色彩管理：Rec.709 / HLG / PQ 与 Full / Video 由服务端换算到 Rec.709 显示参考；片段的 CSS 调色（style 里的
 * filter）由服务端交给真正的浏览器按同一份 CSS 画进这一帧，读回浏览器合成出来的那一幅像素，所以这里的读数和
 * 画面看到的一致。读不到的东西（不是 filter 却能改变画面的声明、画不出来的滤镜引用）服务端如实列在 `skipped` 里，
 * 只有名字，没有 data URL 原文。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Activity, Loader2, PictureInPicture2, X } from 'lucide-react';
import { api, type ScopeReport } from '@/api';
import { useT } from '@/i18n';
import { COMPARE_VIEWS, type CompareView } from '@/lib/effects/color-compare.ts';
import { SKIN_TONE_PHASE, VECTOR_TARGETS } from '../../../../../src/scopes.mjs';

type Mode = 'waveform' | 'parade' | 'vector' | 'histogram';
type Space = 'rec709' | 'hlg' | 'pq';
type Range = 'full' | 'video';
export type ScopeSource = { path: string; name: string; ms: number; style: string | null };

const W = 428;
const H = 260;
const TABS: { id: Mode; key: string }[] = [
  { id: 'waveform', key: 'scopes.waveform' },
  { id: 'parade', key: 'scopes.parade' },
  { id: 'vector', key: 'scopes.vector' },
  { id: 'histogram', key: 'scopes.histogram' },
];
const SEG = 'h-7 rounded px-2 text-[12px] outline-none transition focus-visible:ring-1 focus-visible:ring-[var(--accent)]';
const SELECT = 'h-7 rounded border border-[var(--border)] bg-[var(--bg-panel)] px-1.5 text-[12px] text-[var(--text)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]';

/** base64（小端）→ Uint16Array。 @param {string} text */
function u16(text: string): Uint16Array {
  const bin = atob(text);
  const out = new Uint16Array(bin.length >> 1);
  for (let i = 0; i < out.length; i += 1) out[i] = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
  return out;
}
/** base64（小端）→ Uint32Array。 @param {string} text */
function u32(text: string): Uint32Array {
  const bin = atob(text);
  const out = new Uint32Array(bin.length >> 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = bin.charCodeAt(i * 4) | (bin.charCodeAt(i * 4 + 1) << 8) | (bin.charCodeAt(i * 4 + 2) << 16) | (bin.charCodeAt(i * 4 + 3) << 24);
  }
  return out;
}

/** 悬停提示里的名字：服务端只给滤镜/声明的名字，这里再截一次——一条 data URL 有六七百字节，不该进提示。 */
function namesOf(list: string[]): string {
  return list.map((name) => (name.length > 48 ? `${name.slice(0, 47)}…` : name)).join(', ');
}

/** 网格与刻度（0/25/50/75/100 IRE）。 */
function grid(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1;
  ctx.font = '9px ui-monospace, monospace';
  for (let i = 0; i <= 4; i += 1) {
    const y = Math.round((height * i) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
    ctx.fillText(String(100 - i * 25), 2, Math.max(9, y - 2));
  }
}

/** 画一列计数：对数亮度，避免一个尖峰吃掉整个画面。 */
function density(ctx: CanvasRenderingContext2D, data: Uint16Array, columns: number, bins: number, x0: number, width: number, height: number, color: string) {
  let peak = 1;
  for (let i = 0; i < data.length; i += 1) if (data[i] > peak) peak = data[i];
  const logPeak = Math.log1p(peak);
  const cell = width / columns;
  for (let col = 0; col < columns; col += 1) {
    const x = x0 + col * cell;
    for (let bin = 0; bin < bins; bin += 1) {
      const n = data[col * bins + bin];
      if (!n) continue;
      const a = Math.min(0.95, 0.06 + (Math.log1p(n) / logPeak) * 0.9);
      ctx.fillStyle = color.replace('ALPHA', String(a));
      const y = height - ((bin + 1) / bins) * height;
      ctx.fillRect(x, y, Math.max(1, cell), Math.max(1, height / bins + 0.6));
    }
  }
}

function drawWaveform(ctx: CanvasRenderingContext2D, report: ScopeReport) {
  grid(ctx, W, H);
  density(ctx, u16(report.waveform.data), report.waveform.columns, report.waveform.bins, 0, W, H, 'rgba(190,255,214,ALPHA)');
}

function drawParade(ctx: CanvasRenderingContext2D, report: ScopeReport) {
  grid(ctx, W, H);
  const third = W / 3;
  const channels: ['r' | 'g' | 'b', string, string][] = [
    ['r', 'rgba(255,90,90,ALPHA)', 'R'],
    ['g', 'rgba(110,255,130,ALPHA)', 'G'],
    ['b', 'rgba(110,160,255,ALPHA)', 'B'],
  ];
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.font = '10px ui-monospace, monospace';
  channels.forEach(([key, color, label], i) => {
    const data = u16(report.rgbParade[key]);
    density(ctx, data, report.rgbParade.columns, report.rgbParade.bins, i * third, third, H, color);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText(label, i * third + 4, 11);
    if (i) {
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.beginPath();
      ctx.moveTo(Math.round(i * third) + 0.5, 0);
      ctx.lineTo(Math.round(i * third) + 0.5, H);
      ctx.stroke();
    }
  });
}

function drawVector(ctx: CanvasRenderingContext2D, report: ScopeReport) {
  const size = report.vectorscope.size;
  const data = u32(report.vectorscope.data);
  const side = Math.min(W, H);
  const x0 = (W - side) / 2;
  ctx.fillStyle = '#07090a';
  ctx.fillRect(0, 0, W, H);
  let peak = 1;
  for (let i = 0; i < data.length; i += 1) if (data[i] > peak) peak = data[i];
  const logPeak = Math.log1p(peak);
  const cell = side / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const n = data[y * size + x];
      if (!n) continue;
      const a = Math.min(0.95, 0.05 + (Math.log1p(n) / logPeak) * 0.9);
      ctx.fillStyle = `rgba(120,255,170,${a})`;
      ctx.fillRect(x0 + x * cell, y * cell, Math.max(1, cell + 0.4), Math.max(1, cell + 0.4));
    }
  }
  const cx = x0 + side / 2;
  const cy = side / 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, side); ctx.moveTo(x0, cy); ctx.lineTo(x0 + side, cy); ctx.stroke();
  /* 肤色线：从 +Cb 轴起算、向 +Cr 为正 */
  const rad = (SKIN_TONE_PHASE * Math.PI) / 180;
  ctx.strokeStyle = 'rgba(255,190,120,0.55)';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(rad) * side * 0.46, cy - Math.sin(rad) * side * 0.46);
  ctx.stroke();
  /* 75% 彩条目标与名称 */
  ctx.font = '9px ui-monospace, monospace';
  for (const target of VECTOR_TARGETS) {
    const tx = cx + target.cb * side;
    const ty = cy - target.cr * side;
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.beginPath();
    ctx.arc(tx, ty, 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(target.name, tx + 5, ty + 3);
  }
}

function drawHistogram(ctx: CanvasRenderingContext2D, report: ScopeReport) {
  ctx.fillStyle = '#07090a';
  ctx.fillRect(0, 0, W, H);
  const series: [Uint32Array, string][] = [
    [u32(report.histogram.r), 'rgba(255,70,70,0.85)'],
    [u32(report.histogram.g), 'rgba(80,255,110,0.8)'],
    [u32(report.histogram.b), 'rgba(90,150,255,0.85)'],
  ];
  let peak = 1;
  for (const [data] of series) for (let i = 0; i < data.length; i += 1) if (data[i] > peak) peak = data[i];
  ctx.globalCompositeOperation = 'lighter';
  for (const [data, color] of series) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let i = 0; i < 256; i += 1) {
      const x = (i / 255) * W;
      const y = H - (Math.log1p(data[i]) / Math.log1p(peak)) * (H - 6);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function paint(canvas: HTMLCanvasElement | null, report: ScopeReport | null, mode: Mode) {
  if (!canvas) return;
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#07090a';
  ctx.fillRect(0, 0, W, H);
  if (!report) return;
  if (mode === 'waveform') drawWaveform(ctx, report);
  else if (mode === 'parade') drawParade(ctx, report);
  else if (mode === 'vector') drawVector(ctx, report);
  else drawHistogram(ctx, report);
}

export function ScopesPanel({ open, projectId, source, playing, onClose, embedded = false, onPopout, view = 'after', onView }: {
  open: boolean;
  projectId: string;
  source: ScopeSource | null;
  playing: boolean;
  onClose: () => void;
  /** drawn inside a workspace panel: no portal, no floating shell, no close button */
  embedded?: boolean;
  /** a window of its own, when the build has windows (P3) */
  onPopout?: () => void;
  /** M3-8: which side of the before/after comparison is read — the picture shows the same side. */
  view?: CompareView;
  /** M3-8: flip the comparison. A view only: no parameter and no document is written. */
  onView?: (view: CompareView) => void;
}) {
  const t = useT();
  const [mode, setMode] = React.useState<Mode>('waveform');
  const [space, setSpace] = React.useState<Space>('rec709');
  const [range, setRange] = React.useState<Range>('full');
  const [report, setReport] = React.useState<ScopeReport | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  const [retry, setRetry] = React.useState(0);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const seq = React.useRef(0);

  /* 播放时把当前帧量化到 500ms 一格：最多每 500ms 解一帧，暂停时按实际位置取高精度 */
  const bucket = source ? (playing ? Math.floor(source.ms / 500) : source.ms) : 0;
  const askedMs = source ? (playing ? bucket * 500 : bucket) : 0;

  React.useEffect(() => {
    if (!open || !source) return undefined;
    const controller = new AbortController();
    const id = ++seq.current;
    setReading(true);
    api.scopes(projectId, {
      path: source.path,
      ms: askedMs,
      width: playing ? 256 : 480,
      colorSpace: space,
      inputRange: range,
      playing,
      style: source.style,
    }, controller.signal).then((next) => {
      if (id !== seq.current) return;
      setReport(next);
      setError(null);
      setReading(false);
    }, (e: unknown) => {
      if (id !== seq.current || controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : String(e));
      setReading(false);
    });
    return () => controller.abort();
  }, [open, projectId, source?.path, askedMs, playing, space, range, source?.style, retry]);

  /* 换来源或色彩设置时先清掉旧读数，避免把上一帧的数字画在新设置下 */
  React.useEffect(() => { setReport(null); setError(null); }, [source?.path, source?.style, space, range]);

  React.useEffect(() => { paint(canvas.current, report, mode); }, [report, mode]);

  if (!open) return null;
  const status = reading ? t('scopes.reading') : error ? t('scopes.error') : null;

  const shell = (
    <div {...(embedded
      ? { 'data-scopes-embedded': '' }
      : { role: 'dialog', 'aria-label': t('scopes.title'), 'aria-modal': false })}
      data-scopes-view={view}
      data-scopes-frame={source ? String(source.ms) : ''}
      className={embedded
        ? 'flex h-full min-h-0 flex-col overflow-auto bg-[var(--bg-panel)]'
        : 'fixed bottom-4 right-4 z-[70] flex w-[460px] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-lg border shadow-2xl'}
      style={embedded ? undefined : { background: 'var(--bg-panel)', borderColor: 'var(--border)', color: 'var(--text)' }}>
      <div className="flex h-9 items-center gap-2 border-b px-2.5" style={{ borderColor: 'var(--border)' }}>
        <Activity size={14} className="text-[var(--text-muted)]" aria-hidden />
        <span className="text-[13px] font-medium">{t('scopes.title')}</span>
        <span className="min-w-0 flex-1 truncate text-right text-[11px] text-[var(--text-faint)]">{source?.name ?? t('scopes.noSource')}</span>
        {onView ? (
          <div role="group" aria-label={t('scopes.compare.label')} className="flex items-center gap-0.5">
            {COMPARE_VIEWS.map((side) => (
              <button key={side} type="button" data-scopes-side={side} aria-pressed={view === side} onClick={() => onView(side)}
                className={SEG}
                style={view === side ? { background: 'var(--bg-hover)', color: 'var(--text)' } : { color: 'var(--text-muted)' }}>
                {t(`scopes.compare.${side}`)}
              </button>
            ))}
          </div>
        ) : null}
        {embedded && onPopout ? <button type="button" aria-label={t('scopes.popout')} title={t('scopes.popout')} onClick={onPopout}
          className="grid h-6 w-6 place-items-center rounded-[6px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
          <PictureInPicture2 size={13} />
        </button> : null}
        {embedded ? null : <button type="button" aria-label={t('scopes.close')} onClick={onClose}
          className="grid h-6 w-6 place-items-center rounded-[6px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
          <X size={13} />
        </button>}
      </div>

      <div className="flex items-center gap-1 px-2 py-1.5">
        {TABS.map((tab) => (
          <button key={tab.id} type="button" aria-pressed={mode === tab.id} onClick={() => setMode(tab.id)}
            className={SEG}
            style={mode === tab.id ? { background: 'var(--bg-hover)', color: 'var(--text)' } : { color: 'var(--text-muted)' }}>
            {t(tab.key)}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2 px-2 pb-1.5 text-[11px] text-[var(--text-faint)]">
        <label className="flex items-center gap-1">{t('scopes.colorSpace')}
          <select className={SELECT} value={space} onChange={(e) => setSpace(e.target.value as Space)}>
            <option value="rec709">Rec.709</option>
            <option value="hlg">HLG</option>
            <option value="pq">PQ</option>
          </select>
        </label>
        <label className="flex items-center gap-1">{t('scopes.range')}
          <select className={SELECT} value={range} onChange={(e) => setRange(e.target.value as Range)}>
            <option value="full">{t('scopes.full')}</option>
            <option value="video">{t('scopes.video')}</option>
          </select>
        </label>
      </div>

      <div className="relative px-2">
        <canvas ref={canvas} style={{ width: W, height: H, maxWidth: '100%' }} className="block rounded-[6px]" />
        {!source ? (
          <span className="absolute inset-0 grid place-items-center px-6 text-center text-[12px] text-[var(--text-faint)]">{t('scopes.empty')}</span>
        ) : status ? (
          <span className="absolute inset-0 grid place-items-center gap-2 text-center text-[12px] text-[var(--text-muted)]">
            <span className="flex items-center gap-1.5">
              {reading ? <Loader2 size={13} className="animate-spin" /> : null}
              {status}
            </span>
            {error ? (
              <button type="button" onClick={() => setRetry((n) => n + 1)}
                className="rounded-[6px] border px-2 py-0.5 text-[11px] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
                style={{ borderColor: 'var(--border)' }}>{t('scopes.retry')}</button>
            ) : null}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-2.5 py-1.5 text-[11px] text-[var(--text-faint)]">
        {report ? (
          <>
            <span>{t('scopes.sampled').replace('{n}', String(report.sampled)).replace('{columns}', String(report.columns)).replace('{step}', String(report.step))}</span>
            <span>{playing ? t('scopes.playing') : t('scopes.paused')}</span>
            {report.applied.length ? <span title={namesOf(report.applied)}>{t('scopes.applied').replace('{n}', String(report.applied.length))}</span> : null}
            {report.skipped.length ? <span className="text-[var(--warn)]" title={namesOf(report.skipped)}>{t('scopes.skipped').replace('{n}', String(report.skipped.length))}</span> : null}
          </>
        ) : <span>{t('scopes.noSource')}</span>}
        {view === 'before' ? <span data-scopes-before-note="" className="text-[var(--text-muted)]">{t('scopes.compare.beforeNote')}</span> : null}
      </div>
    </div>
  );
  return embedded ? shell : createPortal(shell, document.body);
}
