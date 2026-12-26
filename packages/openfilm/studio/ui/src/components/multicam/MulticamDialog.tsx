/**
 * 多机位（Multicam）对话框：把几条素材当成同一场戏的机位，同步后在一个网格里同时看、点哪路就从哪里切，
 * 再把切好的段落成时间线上的普通片段（顶部新轨）。
 *
 * 逻辑全部来自 src/multicam.mjs（纯函数）；这里只管三件事：拉波形做同步、把组时间喂给每个 <video>、
 * 把改动存到 .film/multicam.json（studio/server/multicam-groups.mjs）。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, Loader2, Magnet, Pause, Play, Scissors, Trash2, X } from 'lucide-react';
import { api, type Op } from '@/api';
import { useT } from '@/i18n';
import {
  angleStartMs,
  cutAt,
  createGroup,
  groupDurationMs,
  moveCut,
  removeCut,
  resampleWaveform,
  segmentsOf,
  segmentsToClips,
  setManualOffset,
  splitAt,
  syncAngles,
} from '../../../../../src/multicam.mjs';

type Angle = {
  id: string;
  name: string;
  src: string;
  startMs: number;
  durationMs: number;
  timecodeMs?: number;
  waveform?: number[];
  offsetMs: number;
  offsetSource: 'timecode' | 'waveform' | 'none' | 'manual';
};
type Cut = { atMs: number; angleId: string };
type Group = { id: string; name: string; activeAngle: string; angles: Angle[]; cuts: Cut[] };

/** 一条可当机位用的素材（由 ProjectView 从素材列表 + probe 结果拼出来）。 */
export interface MulticamSource {
  /** 工程内的相对路径，也就是片段最终的 src */
  path: string;
  name: string;
  durationMs: number;
  /** 预览用的地址（工程文件的 URL） */
  src: string;
  /** /media?what=wave 的地址 */
  waveUrl: string;
}

const BTN = 'inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[12px] text-[var(--text)] outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] disabled:pointer-events-none disabled:opacity-40';
const PRIMARY = 'inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--primary)] px-3 text-[13px] font-medium text-[var(--primary-contrast,white)] outline-none transition hover:opacity-90 focus-visible:ring-1 focus-visible:ring-[var(--accent)] disabled:pointer-events-none disabled:opacity-40';

function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MulticamDialog({ open, projectId, sources, onClose, onApply }: {
  open: boolean;
  projectId: string;
  sources: MulticamSource[];
  onClose: () => void;
  /** 由 ProjectView 的 edit(ops, 'history.stepMulticam') 执行；返回失败原因或 null */
  onApply: (ops: Op[]) => Promise<string | null>;
}) {
  const t = useT();
  const [groups, setGroups] = React.useState<Group[] | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(() => new Set());
  const [name, setName] = React.useState('');
  const [timeMs, setTimeMs] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const [busy, setBusy] = React.useState<'sync' | 'apply' | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(true);
  const [selectedCut, setSelectedCut] = React.useState<number | null>(null);
  const [dragCut, setDragCut] = React.useState<number | null>(null);
  const videos = React.useRef(new Map<string, HTMLVideoElement>());
  const stripRef = React.useRef<HTMLDivElement>(null);
  const saveSeq = React.useRef(0);

  const byPath = React.useMemo(() => new Map(sources.map((s) => [s.path, s])), [sources]);
  const current = React.useMemo(() => groups?.find((g) => g.id === selectedId) ?? groups?.[0] ?? null, [groups, selectedId]);
  const total = current ? groupDurationMs(current as never) : 0;

  /* 打开时读组；读不到就是空（服务端没这个接口也不崩，建组时会报错） */
  React.useEffect(() => {
    if (!open) return;
    let live = true;
    setGroups(null);
    setProblem(null);
    api.multicam(projectId).then((list) => {
      if (!live) return;
      const groups = list as Group[];
      setGroups(groups);
      setSelectedId((id) => id ?? groups[0]?.id ?? null);
    }, (e: unknown) => {
      if (!live) return;
      setGroups([]);
      setProblem(e instanceof Error ? e.message : String(e));
    });
    return () => { live = false; };
  }, [open, projectId]);

  /* 每次改组都整份写回；后写的赢，失败就明说没存上 */
  const commit = React.useCallback((next: Group[]) => {
    setGroups(next);
    const seq = ++saveSeq.current;
    setSaved(false);
    api.putMulticam(projectId, next as never).then(() => {
      if (seq === saveSeq.current) setSaved(true);
    }, (e: unknown) => {
      if (seq !== saveSeq.current) return;
      setSaved(false);
      setProblem(e instanceof Error ? e.message : String(e));
    });
  }, [projectId]);

  /* 切组：时间回到 0，暂停 */
  React.useEffect(() => {
    setTimeMs(0);
    setPlaying(false);
    setSelectedCut(null);
  }, [current?.id]);

  /* 组时间喂给每个画面：漂移超过 80ms 才写，滚动播放时不会每帧 seek */
  React.useEffect(() => {
    if (!current) return;
    for (const angle of current.angles as Angle[]) {
      const video = videos.current.get(angle.id);
      if (!video || !(video.readyState >= 1)) continue;
      const local = (timeMs - angleStartMs(angle as never)) / 1000;
      const target = Math.max(0, Math.min(Math.max(0, (video.duration || angle.durationMs / 1000) - 0.04), local));
      if (Math.abs(video.currentTime - target) > 0.08) {
        try { video.currentTime = target; } catch { /* 还没 seek 完的浏览器会拒绝，下一帧再试 */ }
      }
    }
  }, [timeMs, current]);

  /* 播放：rAF 推进组时间，到末尾停下 */
  React.useEffect(() => {
    if (!playing || !current) return;
    let live = true;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      if (!live) return;
      const dt = Math.min(250, now - last);
      last = now;
      setTimeMs((t) => {
        const next = t + dt;
        if (next >= total) { setPlaying(false); return total; }
        return next;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { live = false; cancelAnimationFrame(frame); };
  }, [playing, current, total]);

  /* 拖动切点：指针在窗口里移动也跟手 */
  React.useEffect(() => {
    if (dragCut == null || !current) return;
    const move = (event: PointerEvent) => {
      const rect = stripRef.current?.getBoundingClientRect();
      if (!rect || !rect.width) return;
      const at = Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * total);
      const next = moveCut(current as never, dragCut, at) as Group;
      setDragCut(at);
      setSelectedCut(at);
      commit(groups!.map((g) => (g.id === next.id ? next : g)));
    };
    const up = () => setDragCut(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [dragCut, current, total, commit, groups]);

  const readWave = async (angle: Angle): Promise<number[] | null> => {
    const source = byPath.get(angle.src);
    if (!source) return null;
    const response = await fetch(source.waveUrl);
    if (!response.ok) return null;
    const wave = await response.json() as { peaks?: unknown };
    return Array.isArray(wave?.peaks) && wave.peaks.length ? resampleWaveform(wave.peaks as number[]) : null;
  };

  const sync = async () => {
    if (!current || !groups) return;
    setBusy('sync');
    setProblem(null);
    try {
      const waves = await Promise.all((current.angles as Angle[]).map(readWave));
      let next = {
        ...current,
        angles: (current.angles as Angle[]).map((a, i) => (waves[i] ? { ...a, waveform: waves[i]! } : a)),
      };
      next = syncAngles(next as never) as Group;
      commit(groups.map((g) => (g.id === next.id ? next : g)));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const create = () => {
    if (!groups) return;
    const chosen = sources.filter((s) => picked.has(s.path));
    if (chosen.length < 1) return;
    const id = `mc-${Date.now().toString(36)}`;
    const group = createGroup({
      id,
      name: name.trim() || t('multicam.defaultName'),
      angles: chosen.map((s, i) => ({
        id: `a${i + 1}`,
        name: s.name,
        src: s.path,
        startMs: 0,
        durationMs: Math.max(1, Math.round(s.durationMs)),
      })),
    }) as Group;
    commit([...groups, group]);
    setSelectedId(group.id);
    setName('');
    setPicked(new Set());
  };

  const splitHere = () => {
    if (!current || !groups) return;
    const next = splitAt(current as never, timeMs) as Group;
    commit(groups.map((g) => (g.id === next.id ? next : g)));
    setSelectedCut(timeMs);
  };

  const dropCut = () => {
    if (!current || !groups || selectedCut == null) return;
    if (selectedCut <= 0) { setProblem(t('multicam.removeCutStart')); return; }
    const next = removeCut(current as never, selectedCut) as Group;
    commit(groups.map((g) => (g.id === next.id ? next : g)));
    setSelectedCut(null);
  };

  const apply = async () => {
    if (!current) return;
    setBusy('apply');
    setProblem(null);
    const segments = segmentsOf(current as never);
    const clips = segmentsToClips(current as never, segments);
    const ops: Op[] = clips.map((clip) => {
      const length = clip.endMs - clip.startMs;
      return {
        op: 'insert',
        clip: { src: clip.src, time: [clip.inMs / 1000, (clip.inMs + length) / 1000] },
        ...(clip.startMs ? { at: clip.startMs / 1000 } : {}),
        track: { insert: 0 },
      } as Op;
    });
    const why = await onApply(ops);
    setBusy(null);
    if (why) { setProblem(t('multicam.applyFailed').replace('{reason}', why)); return; }
    onClose();
  };

  if (!open) return null;

  const segments = current ? segmentsOf(current as never) : [];
  const seekFrom = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !total) return;
    setTimeMs(Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * total));
  };

  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t('multicam.title')}
        className="flex max-h-[90vh] w-full max-w-[960px] flex-col overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}>
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3">
          <Magnet size={15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
          <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text)]">{t('multicam.title')}</h2>
          <span className={`text-[12px] ${saved ? 'text-[var(--text-faint)]' : 'text-[var(--warn)]'}`}>{saved ? t('multicam.saved') : t('multicam.unsaved')}</span>
          <button type="button" aria-label={t('multicam.close')} onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-[6px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={15} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* 左：组与新建 */}
          <aside className="flex w-[250px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-[var(--border)] p-3">
            <div className="text-[12px] font-medium text-[var(--text-faint)]">{t('multicam.groups')}</div>
            {(groups ?? []).map((group) => (
              <button key={group.id} type="button" onClick={() => setSelectedId(group.id)}
                className={`flex h-8 items-center gap-2 rounded-[6px] px-2 text-left text-[13px] transition ${group.id === current?.id ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'}`}>
                <span className="min-w-0 flex-1 truncate">{group.name}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">{(group.angles as Angle[]).length}</span>
              </button>
            ))}
            {groups && !groups.length ? <p className="text-[12px] leading-relaxed text-[var(--text-faint)]">{t('multicam.noGroups')}</p> : null}

            <div className="mt-1 border-t border-[var(--border)] pt-3">
              <div className="text-[12px] font-medium text-[var(--text-faint)]">{t('multicam.newGroup')}</div>
              {!sources.length ? (
                <p className="mt-2 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('multicam.emptySources')}</p>
              ) : (
                <>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('multicam.groupName')}
                    className="mt-2 h-8 w-full rounded-[6px] border border-[var(--border)] bg-transparent px-2 text-[13px] text-[var(--text)] outline-none focus:border-[var(--primary)]" />
                  <div className="mt-2 flex max-h-[220px] flex-col gap-1 overflow-y-auto">
                    {sources.slice(0, 24).map((source) => (
                      <label key={source.path} className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-muted)]">
                        <input type="checkbox" className="accent-[var(--primary)]" checked={picked.has(source.path)}
                          onChange={(e) => {
                            const next = new Set(picked);
                            if (e.target.checked) { if (next.size < 9) next.add(source.path); } else next.delete(source.path);
                            setPicked(next);
                          }} />
                        <span className="min-w-0 flex-1 truncate">{source.name}</span>
                        <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">{clock(source.durationMs)}</span>
                      </label>
                    ))}
                  </div>
                  <button type="button" className={`${BTN} mt-2 w-full justify-center`} disabled={!picked.size} onClick={create}>
                    {t('multicam.create')}
                  </button>
                </>
              )}
            </div>
          </aside>

          {/* 右：多画面、时间条与切点 */}
          <section className="flex min-w-0 flex-1 flex-col">
            {!current ? (
              <div className="grid flex-1 place-items-center p-6 text-[13px] text-[var(--text-faint)]">{t('multicam.noGroups')}</div>
            ) : (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, current.angles.length))}, minmax(0, 1fr))` }}>
                    {(current.angles as Angle[]).map((angle) => {
                      const source = byPath.get(angle.src);
                      const active = angle.id === current.activeAngle;
                      const start = angleStartMs(angle as never);
                      const inside = timeMs >= start - 0.5 && timeMs < start + angle.durationMs;
                      return (
                        <button key={angle.id} type="button" onClick={() => {
                          const next = cutAt(current as never, timeMs, angle.id) as Group;
                          commit((groups ?? []).map((g) => (g.id === next.id ? next : g)));
                        }}
                          className={`group relative aspect-video overflow-hidden rounded-[6px] border bg-black text-left outline-none transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${active ? 'border-[var(--accent)]' : inside ? 'border-[var(--border)]' : 'border-transparent opacity-60 hover:opacity-100'}`}
                          title={angle.name}>
                          {source ? (
                            <video ref={(el) => { if (el) videos.current.set(angle.id, el); else videos.current.delete(angle.id); }}
                              src={source.src} muted preload="metadata" playsInline className="pointer-events-none h-full w-full object-contain" />
                          ) : (
                            <span className="grid h-full w-full place-items-center text-[11px] text-white/50">{angle.src}</span>
                          )}
                          <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-1 pt-3 text-[11px] text-white">
                            <span className="min-w-0 flex-1 truncate">{angle.name}</span>
                            {angle.offsetSource !== 'none' ? <span className="shrink-0 tabular-nums text-white/60">{angle.offsetMs >= 0 ? '+' : ''}{Math.round(angle.offsetMs)}ms</span> : null}
                            {active ? <Check size={12} className="shrink-0 text-[var(--accent)]" /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <button type="button" className={BTN} onClick={() => setPlaying((p) => !p)} disabled={!total}>
                      {playing ? <Pause size={13} /> : <Play size={13} />}
                      {t(playing ? 'viewer.pause' : 'viewer.play')}
                    </button>
                    <span className="text-[12px] tabular-nums text-[var(--text-muted)]">{clock(timeMs)} / {clock(total)}</span>
                    <span className="min-w-0 flex-1" />
                    <button type="button" className={BTN} onClick={() => void sync()} disabled={busy !== null}>
                      {busy === 'sync' ? <Loader2 size={13} className="animate-spin" /> : <Magnet size={13} />}
                      {t(busy === 'sync' ? 'multicam.syncing' : 'multicam.sync')}
                    </button>
                  </div>

                  {/* 组时间条：片段颜色 = 机位，刻线 = 切点 */}
                  <div className="mt-2 flex items-center gap-2">
                    <div ref={stripRef} onPointerDown={seekFrom}
                      className="relative h-9 min-w-0 flex-1 cursor-pointer overflow-hidden rounded-[6px] border border-[var(--border)] bg-[var(--bg-hover)]">
                      {segments.map((segment) => (
                        <div key={`${segment.startMs}-${segment.angleId}`} title={segment.angleId}
                          className="absolute top-0 h-full border-r border-[var(--border)] bg-[var(--accent)]/25"
                          style={{ left: `${(segment.startMs / Math.max(1, total)) * 100}%`, width: `${((segment.endMs - segment.startMs) / Math.max(1, total)) * 100}%` }} />
                      ))}
                      {(current.cuts as Cut[]).map((cut) => (
                        <div key={cut.atMs} role="button" tabIndex={-1} aria-label={`${cut.atMs}ms`}
                          onPointerDown={(e) => { e.stopPropagation(); if (cut.atMs > 0) { setDragCut(cut.atMs); setSelectedCut(cut.atMs); } }}
                          onClick={(e) => { e.stopPropagation(); setSelectedCut(cut.atMs); }}
                          className="absolute top-0 z-10 h-full w-2 -translate-x-1/2 cursor-ew-resize"
                          style={{ left: `${(cut.atMs / Math.max(1, total)) * 100}%` }}>
                          <span className={`mx-auto block h-full w-px ${selectedCut != null && Math.abs(selectedCut - cut.atMs) <= 1 ? 'bg-[var(--accent)]' : 'bg-[var(--text)]/60'}`} />
                        </div>
                      ))}
                      <div className="pointer-events-none absolute top-0 z-20 h-full w-px bg-[var(--accent)]" style={{ left: `${(timeMs / Math.max(1, total)) * 100}%` }} />
                    </div>
                    <button type="button" className={BTN} onClick={splitHere} disabled={!total} title={t('multicam.cutHere')}>
                      <Scissors size={13} />{t('multicam.cutHere')}
                    </button>
                    <button type="button" className={BTN} onClick={dropCut} disabled={selectedCut == null}>
                      <Trash2 size={13} />{t('multicam.removeCut')}
                    </button>
                  </div>

                  {/* 每路的人工偏移：同步对不齐时自己定 */}
                  <div className="mt-3 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, current.angles.length))}, minmax(0, 1fr))` }}>
                    {(current.angles as Angle[]).map((angle) => (
                      <label key={angle.id} className="flex items-center gap-1.5 text-[11px] text-[var(--text-faint)]">
                        <span className="min-w-0 flex-1 truncate">{angle.name}</span>
                        <input type="number" step={10} value={Math.round(angle.offsetMs)}
                          onChange={(e) => {
                            const ms = Number(e.target.value);
                            if (!Number.isFinite(ms)) return;
                            const next = setManualOffset(current as never, angle.id, ms) as Group;
                            commit((groups ?? []).map((g) => (g.id === next.id ? next : g)));
                          }}
                          className="h-6 w-16 shrink-0 rounded-[6px] border border-[var(--border)] bg-transparent px-1 text-right text-[11px] tabular-nums text-[var(--text)] outline-none focus:border-[var(--primary)]" />
                        <span className="shrink-0">ms</span>
                      </label>
                    ))}
                  </div>
                  {current.angles.every((a) => (a as Angle).offsetSource === 'none') ? (
                    <p className="mt-1 text-[11px] text-[var(--text-faint)]">{t('multicam.syncNone')}</p>
                  ) : null}
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('multicam.hint')}</p>
                </div>

                <footer className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] px-3 py-2">
                  {problem ? <p role="alert" className="min-w-0 flex-1 break-words text-[12px] leading-snug text-[var(--err)]">{problem}</p> : <span className="flex-1" />}
                  <span className="text-[11px] text-[var(--text-faint)]">{t('multicam.segments').replace('{n}', String(segments.length))}</span>
                  <button type="button" className={BTN} onClick={onClose}>{t('multicam.close')}</button>
                  <button type="button" className={PRIMARY} onClick={() => void apply()} disabled={busy !== null || !total}>
                    {busy === 'apply' ? <Loader2 size={13} className="animate-spin" /> : null}
                    {t(busy === 'apply' ? 'multicam.applying' : 'multicam.apply')}
                  </button>
                </footer>
              </>
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
