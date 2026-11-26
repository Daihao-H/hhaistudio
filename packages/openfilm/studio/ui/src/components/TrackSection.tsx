import * as React from 'react';
import { Crosshair, Trash2, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { nearestTranslateKey, normalizeTrackingRoi, stabilizeTranslate, trackingKeysAtMatrices, trackingMatrix, trackingRoiReady, updateTranslateKey, type TrackingMatrix, type TrackingMode, type TrackingRoi, type TranslateKey } from '@/lib/tracking';
import { NumField, Row, Section, SectionAction, Segmented } from './inspector-fields';

export interface TrackSectionHost {
  folder: string;
  clipId: string;
  picture: string;
  lengthSecs: number;
  timeSecs: number;
  keys: TranslateKey[];
  put: (keys: TranslateKey[]) => void;
  analysis: string;
  geometry: (times?: number[]) => Promise<{ w: number; h: number; source: { w: number; h: number }; fit: string; matrix: TrackingMatrix; placementAnimated: boolean; matrices?: TrackingMatrix[] } | null>;
}

export function TrackSection({ host }: { host: TrackSectionHost }) {
  const t = useT();
  const [roi, setRoi] = React.useState<TrackingRoi | null>(null);
  const [mode, setMode] = React.useState<TrackingMode>('track');
  const [running, setRunning] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [lowConfidence, setLowConfidence] = React.useState(0);
  const [source, setSource] = React.useState<{ w: number; h: number } | null>(null);
  const [selected, setSelected] = React.useState(() => nearestTranslateKey(host.keys, host.timeSecs));
  const drag = React.useRef<{ id: number; start: { x: number; y: number } } | null>(null);
  const task = React.useRef<AbortController | null>(null);
  const latestHost = React.useRef(host);
  latestHost.current = host;
  const image = React.useRef<HTMLImageElement | null>(null);
  const hintId = React.useId();
  const key = host.keys[selected];

  React.useEffect(() => () => task.current?.abort(), []);
  React.useEffect(() => {
    setRoi(null);
    setSource(null);
  }, [host.picture]);
  React.useEffect(() => {
    if (selected >= 0 && selected < host.keys.length) return;
    setSelected(nearestTranslateKey(host.keys, host.timeSecs));
  }, [host.keys, host.timeSecs, selected]);

  const point = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };
  const start = async () => {
    if (!roi || !source || !trackingRoiReady(roi, source) || running) return;
    const controller = new AbortController();
    const analysis = host.analysis;
    task.current = controller;
    setRunning(true);
    setPct(0);
    setError(null);
    let poll: number | undefined;
    try {
      const geometry = await host.geometry();
      if (task.current !== controller || controller.signal.aborted) return;
      if (!geometry || geometry.w <= 0 || geometry.h <= 0 || geometry.source.w <= 0 || geometry.source.h <= 0) { setError(t('tracking.previewReady')); return; }
      setSource(geometry.source);
      if (!trackingRoiReady(roi, geometry.source)) { setError(t('tracking.roiTooSmall')); return; }
      if (latestHost.current.analysis !== analysis) { setError(t('tracking.changed')); return; }
      const matrix = trackingMatrix(geometry, geometry.source, geometry.fit, geometry.matrix);
      const taskId = crypto.randomUUID();
      poll = window.setInterval(() => {
        if (task.current !== controller || controller.signal.aborted) return;
        void api.trackProgress(taskId).then((progress) => {
          if (task.current === controller && !controller.signal.aborted) setPct(progress.pct);
        }).catch(() => undefined);
      }, 350);
      const result = await api.trackClip(host.folder, {
        clip: host.clipId, roi, matrix, stabilize: mode === 'stabilize', taskId,
      }, controller.signal);
      if (task.current !== controller || controller.signal.aborted) return;
      let keys = result.keys;
      if (geometry.placementAnimated) {
        const sampled = await host.geometry(result.path.map((key) => key.t));
        if (task.current !== controller || controller.signal.aborted) return;
        if (!sampled?.matrices || sampled.matrices.length !== result.path.length) { setError(t('tracking.changed')); return; }
        keys = trackingKeysAtMatrices(result.path, sampled.matrices, sampled, { w: result.width, h: result.height });
      }
      if (latestHost.current.analysis !== analysis) { setError(t('tracking.changed')); return; }
      host.put(keys);
      setLowConfidence(result.lowConfidence);
      setSelected(0);
      setPct(100);
    } catch (failure) {
      if (task.current === controller && !controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (poll !== undefined) window.clearInterval(poll);
      if (task.current === controller) { task.current = null; setRunning(false); }
    }
  };
  const cancel = () => {
    task.current?.abort();
    task.current = null;
    setRunning(false);
  };
  const patch = (value: { x?: number; y?: number; t?: number }) => {
    if (!key) return;
    const next = updateTranslateKey(host.keys, selected, value, host.lengthSecs);
    setSelected(nearestTranslateKey(next, value.t ?? key.t));
    host.put(next);
  };
  const onRoiKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (running) return;
    if ((event.key === 'Enter' || event.key === ' ') && !roi) {
      event.preventDefault();
      setRoi({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 });
      return;
    }
    if (!roi || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.05 : 0.01;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (event.shiftKey) {
      setRoi({ ...roi, w: Math.max(0, Math.min(1 - roi.x, roi.w + dx)), h: Math.max(0, Math.min(1 - roi.y, roi.h + dy)) });
    } else {
      setRoi({ ...roi, x: Math.max(0, Math.min(1 - roi.w, roi.x + dx)), y: Math.max(0, Math.min(1 - roi.h, roi.y + dy)) });
    }
  };

  return (
    <Section id="tracking" title={t('tracking.title')} aside={host.keys.length ? (
      <SectionAction label={t('tracking.clear')} onClick={() => host.put([])} disabled={running}><Trash2 size={11} /></SectionAction>
    ) : undefined}>
      <div
        data-tracking-frame=""
        role="group"
        tabIndex={0}
        aria-label={t('tracking.feature')}
        aria-describedby={hintId}
        aria-busy={running}
        className="relative touch-none overflow-hidden rounded-[6px] bg-[var(--bg-field)] outline-none ring-1 ring-[var(--border)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        style={{ aspectRatio: source ? `${source.w} / ${source.h}` : '16 / 9' }}
        onKeyDown={onRoiKey}
        onPointerDown={(event) => {
          if (running || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, start: point(event) };
        }}
        onPointerMove={(event) => {
          if (drag.current?.id !== event.pointerId) return;
          setRoi(normalizeTrackingRoi(drag.current.start, point(event)));
        }}
        onPointerUp={(event) => {
          if (drag.current?.id !== event.pointerId) return;
          setRoi(normalizeTrackingRoi(drag.current.start, point(event)));
          drag.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => { drag.current = null; }}
        onLostPointerCapture={() => { drag.current = null; }}
      >
        <img key={host.picture} ref={image} src={host.picture} alt="" draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full select-none"
          onLoad={() => {
            const picture = image.current;
            if (picture?.naturalWidth && picture.naturalHeight) setSource({ w: picture.naturalWidth, h: picture.naturalHeight });
          }} />
        {roi ? <div data-tracking-roi="" className="pointer-events-none absolute border border-[var(--accent)] bg-[var(--accent)]/15"
          style={{ left: `${roi.x * 100}%`, top: `${roi.y * 100}%`, width: `${roi.w * 100}%`, height: `${roi.h * 100}%` }} /> : null}
        {!roi && !running ? <span className="pointer-events-none absolute inset-x-2 bottom-2 rounded-[4px] bg-black/55 px-2 py-1 text-center text-[10.5px] text-white">{t('tracking.choose')}</span> : null}
      </div>
      <span id={hintId} className="sr-only">{t('tracking.keyboard')}</span>
      <Segmented label={t('tracking.mode')} value={mode} options={[
        { value: 'track', label: t('tracking.track') },
        { value: 'stabilize', label: t('tracking.stabilize') },
      ]} onChange={(value) => setMode(value as TrackingMode)} />
      <div className="flex gap-1.5">
        <button type="button" data-tracking-start="" onClick={() => void start()} disabled={running || !source || !roi || !trackingRoiReady(roi, source)}
          className="flex h-7 min-w-0 flex-1 items-center justify-center gap-1 rounded-[5px] bg-[var(--accent)] px-2 text-[11px] font-medium text-white disabled:opacity-40">
          <Crosshair size={12} />{t(running ? 'tracking.running' : 'tracking.start')}
        </button>
        {running ? <button type="button" data-tracking-cancel="" onClick={cancel} className="flex h-7 items-center gap-1 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)]"><X size={12} />{t('tracking.cancel')}</button> : null}
      </div>
      {running ? <div role="progressbar" aria-label={t('tracking.running')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
        className="h-1 overflow-hidden rounded-full bg-[var(--bg-field)]"><div className="h-full bg-[var(--accent)]" style={{ width: `${pct}%` }} /></div> : null}
      {error ? <p role="alert" className="text-[11px] text-[var(--danger,#e66)]">{t('tracking.failed')}: {error}</p> : null}
      {lowConfidence > 0 ? <p className="text-[11px] text-[var(--text-muted)]">{t('tracking.lowConfidence').replace('{n}', String(lowConfidence))}</p> : null}
      {key ? (
        <>
          <div className="flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
            <span>{t('tracking.key').replace('{n}', String(selected + 1)).replace('{total}', String(host.keys.length))}</span>
            <input aria-label={t('tracking.seek')} type="range" min={0} max={Math.max(0, host.keys.length - 1)} step={1} value={selected} onChange={(event) => setSelected(Number(event.target.value))} />
          </div>
          <Row>
            <NumField label="X" value={key.v[0]} unit="px" onCommit={(x) => patch({ x })} />
            <NumField label="Y" value={key.v[1]} unit="px" onCommit={(y) => patch({ y })} />
          </Row>
          <NumField label={t('tracking.time')} value={key.t} min={0} max={host.lengthSecs} step={0.01} unit="s" onCommit={(time) => patch({ t: time })} />
        </>
      ) : null}
      {host.keys.length > 1 ? <button type="button" data-tracking-stabilize="" onClick={() => host.put(stabilizeTranslate(host.keys))} disabled={running}
        className="h-7 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] disabled:opacity-40">{t('tracking.stabilizePath')}</button> : null}
    </Section>
  );
}
