/**
 * 素材库的抠图面板（MediaPool 的「抠图」）：先把要保留的部分用画笔涂出来，再交给本机模型只抠这一块；
 * 不涂就是整张自动抠图。任何时候都能「返回」，跑的也能中途取消。
 *
 * 涂抹的蒙版在这里画成一张白=保留、黑=不要的 PNG，和源图一起交给 studio/server/cutout.mjs 的 region。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { api } from '@/api';
import { useT } from '@/i18n';
import { Card, CardActions, CardButton } from '../Card';

/** 棋盘格：抠出来的透明处看得见 */
const CHECKER: React.CSSProperties = {
  backgroundImage: 'linear-gradient(45deg, rgba(128,128,128,.22) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.22) 75%), linear-gradient(45deg, rgba(128,128,128,.22) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.22) 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 8px 8px',
};

type Phase = 'brush' | 'running' | 'done' | 'failed';

export function CutoutStudio({ projectId, folder, paths, onBack, onMade }: {
  projectId: string;
  /** the project's folder (what the server reads and writes) */
  folder: string;
  /** the pictures to cut out, project paths; the first one opens on the brush */
  paths: string[];
  onBack: () => void;
  /** after each picture is made (the library reloads its files) */
  onMade?: (src: string) => void;
}) {
  const t = useT();
  const [at, setAt] = React.useState(0);
  const [phase, setPhase] = React.useState<Phase>('brush');
  const [brush, setBrush] = React.useState(40);
  const [erase, setErase] = React.useState(false);
  const [feather, setFeather] = React.useState(0);
  const [result, setResult] = React.useState<{ src: string; kept: number } | null>(null);
  const [error, setError] = React.useState('');
  const [pct, setPct] = React.useState(0);
  const [step, setStep] = React.useState<'download' | 'analyse' | ''>('');
  const [painted, setPainted] = React.useState(false);
  const [version, setVersion] = React.useState(0);

  const src = paths[at] ?? '';
  const many = paths.length > 1;
  const photo = React.useRef<HTMLImageElement | null>(null);
  const paint = React.useRef<HTMLCanvasElement | null>(null);
  const last = React.useRef<{ x: number; y: number } | null>(null);
  /** 画笔按着才画：不靠 e.buttons（指针捕获后个别设备给 0），自己记 */
  const drawing = React.useRef(false);
  const runRef = React.useRef<AbortController | null>(null);

  /** 源图的地址：缩略图（poster）够涂，透明处保留 */
  const urlOf = (path: string, stamp: number) =>
    `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(path)}&v=${stamp}`;

  /* 换了一张图：画布按新图重开，笔迹不算数（批量连跑时不要打断正在跑的那张） */
  React.useEffect(() => {
    last.current = null;
    setResult(null);
    setError('');
    setPhase((cur) => (cur === 'running' ? cur : 'brush'));
    setPainted(false);
    setFeather(0);
  }, [src]);

  const onPhoto = () => {
    const img = photo.current;
    const canvas = paint.current;
    if (!img || !canvas || !img.naturalWidth || !img.naturalHeight) return;
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    setPainted(false);
  };

  const pointAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = paint.current;
    if (!canvas) return null;
    const box = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - box.left) * (canvas.width / Math.max(1, box.width)),
      y: (e.clientY - box.top) * (canvas.height / Math.max(1, box.height)),
    };
  };

  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = paint.current;
    const at2 = pointAt(e);
    if (!canvas || !at2) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    /* 亮蓝笔迹：白笔在浅色商品图上几乎看不见，蒙版另按 alpha 转成白 */
    ctx.strokeStyle = 'rgba(56,189,248,.72)';
    ctx.fillStyle = 'rgba(56,189,248,.72)';
    ctx.lineWidth = brush;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (last.current) {
      ctx.beginPath();
      ctx.moveTo(last.current.x, last.current.y);
      ctx.lineTo(at2.x, at2.y);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(at2.x, at2.y, brush / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    last.current = at2;
    if (!erase) setPainted(true);
  };

  const clear = () => {
    const canvas = paint.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    last.current = null;
    setPainted(false);
  };

  /** 涂过的区域，白=保留：一张和源图同样大的 PNG（没涂就是 undefined，服务端按整张抠） */
  const maskOf = () => {
    const canvas = paint.current;
    if (!canvas || !painted || !canvas.width || !canvas.height) return undefined;
    const mask = document.createElement('canvas');
    mask.width = canvas.width;
    mask.height = canvas.height;
    const ctx = mask.getContext('2d');
    if (!ctx) return undefined;
    /* 画布上是蓝色笔迹：按 alpha 统一转成白，再垫黑底（白=保留，黑=不要） */
    ctx.drawImage(canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, mask.width, mask.height);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, mask.width, mask.height);
    return mask.toDataURL('image/png');
  };

  /** 抠一张：成功 true。`signal` 停下它。 */
  const cut = async (index: number, region: string | undefined, featherValue: number, signal: AbortSignal) => {
    setPhase('running');
    setPct(0);
    setStep('');
    setError('');
    const taskId = `cut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setInterval(() => {
      void fetch(`/api/local-models/cutout-progress/${encodeURIComponent(taskId)}`)
        .then((r) => (r.ok ? r.json() as Promise<{ pct?: number; phase?: string }> : null))
        .then((where) => {
          if (!where) return;
          setPct(Math.round(Number(where.pct) || 0));
          setStep(where.phase === 'download' || where.phase === 'analyse' ? where.phase : '');
        })
        .catch(() => { /* 一次问不到不要紧 */ });
    }, 350);
    try {
      const made = await api.cutoutFrame(folder, {
        src: paths[index], ...(region ? { region } : {}), feather: featherValue, taskId,
      }, signal);
      setResult({ src: made.src, kept: made.kept });
      setVersion(Date.now());
      setPhase('done');
      onMade?.(made.src);
      return true;
    } catch (e) {
      if (signal.aborted) return false;
      setError(e instanceof Error ? e.message : String(e));
      setPhase('failed');
      return false;
    } finally {
      window.clearInterval(timer);
    }
  };

  const start = async () => {
    runRef.current?.abort();
    const controller = new AbortController();
    runRef.current = controller;
    try {
      await cut(at, maskOf(), 0, controller.signal);
    } finally {
      runRef.current = null;
    }
  };

  /** 多张时一张接一张地整张自动抠（不涂区域）；一张失败就停在它上面 */
  const startAll = async () => {
    runRef.current?.abort();
    const controller = new AbortController();
    runRef.current = controller;
    try {
      for (let i = 0; i < paths.length; i++) {
        setAt(i);
        const ok = await cut(i, undefined, 0, controller.signal);
        if (!ok) return;
      }
    } finally {
      runRef.current = null;
    }
  };

  const reFeather = async (value: number) => {
    if (!result) return;
    runRef.current?.abort();
    const controller = new AbortController();
    runRef.current = controller;
    setPhase('running');
    try {
      const made = await api.cutoutFrame(folder, { mask: result.src, feather: value, taskId: `cut-${Date.now().toString(36)}` }, controller.signal);
      setResult({ src: made.src, kept: made.kept });
      setVersion(Date.now());
      setFeather(value);
      setPhase('done');
      onMade?.(made.src);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase('failed');
    } finally {
      runRef.current = null;
    }
  };

  const cancel = () => {
    runRef.current?.abort();
    runRef.current = null;
    setPhase('brush');
  };

  const back = () => {
    runRef.current?.abort();
    runRef.current = null;
    onBack();
  };

  /* Esc 退出（跑的也停下） */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); back(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  React.useEffect(() => () => { runRef.current?.abort(); }, []);

  if (typeof document === 'undefined' || !src) return null;

  const title = many ? `${t('cutoutStudio.title')} ${at + 1}/${paths.length}` : t('cutoutStudio.title');
  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onClick={back}>
      <div className="w-full max-w-[620px]" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <Card title={title} onClose={back}>
          {(phase === 'brush' || phase === 'done') ? (
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('cutoutStudio.hint')}</p>
          ) : null}

          {phase === 'brush' ? (
            <>
              <div className="relative mt-2 overflow-hidden rounded-md border border-[var(--border)]" style={CHECKER}>
                <img ref={photo} src={urlOf(src, 0)} alt="" onLoad={onPhoto} draggable={false}
                  className="block h-auto w-full select-none" />
                <canvas ref={paint}
                  className="absolute inset-0 z-10 h-full w-full touch-none"
                  style={{ cursor: erase ? 'cell' : 'crosshair' }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drawing.current = true;
                    last.current = null;
                    move(e);
                  }}
                  onPointerMove={(e) => { if (drawing.current) move(e); }}
                  onPointerUp={() => { drawing.current = false; last.current = null; }}
                  onPointerCancel={() => { drawing.current = false; last.current = null; }}
                  onPointerLeave={() => { last.current = null; }} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div className="flex overflow-hidden rounded-md border border-[var(--border)]">
                  <button type="button" onClick={() => setErase(false)}
                    className={`px-2.5 py-1 text-[12px] ${erase ? 'text-[var(--text-muted)]' : 'bg-[var(--primary)] text-[var(--on-primary)]'}`}>{t('cutoutStudio.brush')}</button>
                  <button type="button" onClick={() => setErase(true)}
                    className={`px-2.5 py-1 text-[12px] ${erase ? 'bg-[var(--primary)] text-[var(--on-primary)]' : 'text-[var(--text-muted)]'}`}>{t('cutoutStudio.eraser')}</button>
                </div>
                <input type="range" min={8} max={120} step={2} value={brush} onChange={(e) => setBrush(Number(e.target.value))}
                  aria-label={t('cutoutStudio.brush')} className="w-[110px] accent-[var(--primary)]" />
                <button type="button" onClick={clear} disabled={!painted}
                  className="rounded-md px-2 py-1 text-[12px] text-[var(--text-muted)] disabled:opacity-40">{t('cutoutStudio.clear')}</button>
              </div>
              <CardActions>
                <CardButton weight="quiet" onClick={back}>{t('cutoutStudio.back')}</CardButton>
                {many ? <CardButton weight="quiet" onClick={() => void startAll()}>{t('cutoutStudio.autoAll')}</CardButton> : null}
                <CardButton weight="primary" onClick={() => void start()}>{t('cutoutStudio.start')}</CardButton>
              </CardActions>
            </>
          ) : phase === 'running' ? (
            <>
              <p className="mt-3 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                {step === 'download' ? t('cutoutStudio.progressDownload') : step === 'analyse' ? t('cutoutStudio.progressAnalyse') : t('cutoutStudio.running')}
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
                <div className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-300" style={{ width: `${Math.max(4, pct)}%` }} />
              </div>
              <CardActions>
                <CardButton weight="quiet" onClick={cancel}>{t('cutoutStudio.cancel')}</CardButton>
              </CardActions>
            </>
          ) : phase === 'failed' ? (
            <>
              <p className="mt-2 whitespace-pre-line break-words text-[12.5px] leading-relaxed text-[var(--err)]">
                {t('cutoutStudio.failed').replace('{reason}', error)}
              </p>
              <CardActions>
                <CardButton weight="quiet" onClick={back}>{t('cutoutStudio.back')}</CardButton>
                <CardButton weight="primary" onClick={() => void start()}>{t('cutoutStudio.retry')}</CardButton>
              </CardActions>
            </>
          ) : (
            <>
              <div className="relative mt-2 overflow-hidden rounded-md border border-[var(--border)]" style={CHECKER}>
                <img src={urlOf(result?.src ?? src, version)} alt="" className="block h-auto w-full" />
              </div>
              <label className="mt-3 block text-[11.5px] text-[var(--text-muted)]">
                {t('cutoutStudio.feather')}
                <span className="ml-1 tabular-nums text-[var(--text)]">{feather}</span>
              </label>
              <input type="range" min={0} max={20} step={1} value={feather}
                onChange={(e) => setFeather(Number(e.target.value))}
                onPointerUp={() => { if (result) void reFeather(feather); }}
                onKeyUp={() => { if (result) void reFeather(feather); }}
                aria-label={t('cutoutStudio.feather')} className="mt-1 w-full accent-[var(--primary)]" />
              <CardActions>
                <CardButton weight="quiet" onClick={() => { setResult(null); setPhase('brush'); clear(); }}>{t('cutoutStudio.repaint')}</CardButton>
                {many && at + 1 < paths.length ? (
                  <CardButton weight="quiet" onClick={() => setAt(at + 1)}>{t('cutoutStudio.next')}</CardButton>
                ) : null}
                <CardButton weight="primary" onClick={back}>{t('cutoutStudio.back')}</CardButton>
              </CardActions>
            </>
          )}
        </Card>
      </div>
    </div>,
    document.body,
  );
}
