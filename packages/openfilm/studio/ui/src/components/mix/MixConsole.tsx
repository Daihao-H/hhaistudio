/**
 * 混音台：轨道 → 总线 → master 的推子、声像、M/S、EQ、压缩/门/限制器、发送与增益自动化。
 * 整份链存在 `.film/mix.json`（studio/server/mix-chain.mjs），改动 400ms 防抖自动保存；导出按轨道/总线分轨
 * 走 exports.mjs 的 `stems: 'track' | 'bus'`。
 *
 * 通道 id 与导出对齐：素材相对路径去扩展名（如 `assets/audio/music/bed`），所以这里推子推的就是导出时的同一条。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, Loader2, PictureInPicture2, Plus, Trash2, X } from 'lucide-react';
import { api, type MixProblem } from '@/api';
import { useT } from '@/i18n';
import { startExports } from '@/lib/export-jobs';

type EqType = 'highpass' | 'lowpass' | 'peaking' | 'lowshelf' | 'highshelf';
type EqBand = { type: EqType; freq: number; q: number; gainDb: number };
type Compressor = { thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; kneeDb?: number; makeupDb?: number };
type Gate = { thresholdDb: number; attackMs: number; releaseMs: number; ratio?: number };
type Limiter = { ceilingDb: number; releaseMs: number };
type Send = { busId: string; levelDb: number; preFader: boolean };
type Point = { atMs: number; value: number };
type Channel = {
  id: string;
  name?: string;
  gainDb: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  eq: EqBand[];
  compressor: Compressor | null;
  gate: Gate | null;
  limiter: Limiter | null;
  sends: Send[];
  gainAutomation: Point[];
  panAutomation: Point[];
};
type Chain = { tracks: Channel[]; buses: Channel[]; master: Channel; duration?: number };
export type MixSource = { id: string; label: string };

const EQ_TYPES: EqType[] = ['highpass', 'lowpass', 'peaking', 'lowshelf', 'highshelf'];
const INPUT = 'h-6 w-full select-text rounded border border-[var(--border)] bg-[var(--bg-input,var(--bg-panel))] px-1 text-[11px] text-[var(--text)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]';

function blank(id: string, name?: string): Channel {
  return {
    id, ...(name ? { name } : {}), gainDb: 0, pan: 0, mute: false, solo: false, eq: [],
    compressor: null, gate: null, limiter: null, sends: [], gainAutomation: [], panAutomation: [],
  };
}

const db = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}`;

export function MixConsole({ open, projectId, sources, currentMs, onClose, embedded = false, onPopout }: {
  open: boolean;
  projectId: string;
  sources: MixSource[];
  currentMs: number;
  onClose: () => void;
  /** drawn inside a workspace panel instead of its own fixed dialog: no portal, no modal shell, no close button */
  embedded?: boolean;
  /** a window of its own, when the build has windows (P3) */
  onPopout?: () => void;
}) {
  const t = useT();
  const [chain, setChain] = React.useState<Chain | null>(null);
  const [problems, setProblems] = React.useState<MixProblem[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [stems, setStems] = React.useState<string | null>(null);
  const seq = React.useRef(0);
  /* the standalone dialog can be picked up by its title bar and moved; the embedded panel stays in its workspace dock */
  const [position, setPosition] = React.useState<{ x: number; y: number } | null>(null);
  const drag = React.useRef<{ startX: number; startY: number; left: number; top: number } | null>(null);

  React.useEffect(() => {
    if (!open) return undefined;
    const id = ++seq.current;
    api.mix(projectId).then((reply) => {
      if (id !== seq.current) return;
      const kept = reply.chain as Chain;
      /* 素材里有、链里还没有的声音：先补一条空轨道（还没改，就不保存） */
      const have = new Set(kept.tracks.map((track) => track.id));
      for (const source of sources) if (!have.has(source.id)) kept.tracks.push(blank(source.id, source.label));
      setChain(kept);
      setProblems(reply.problems);
      setDirty(false);
      setSaving('idle');
      setError(null);
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => { seq.current += 1; };
  }, [open, projectId]);

  /* 防抖保存：只有动过才写；失败保留在本地并允许下一次改动重试 */
  React.useEffect(() => {
    if (!chain || !dirty) return undefined;
    const timer = setTimeout(() => {
      setSaving('saving');
      api.putMix(projectId, chain).then((reply) => {
        setProblems(reply.problems);
        setSaving('saved');
        setDirty(false);
      }, () => setSaving('failed'));
    }, 400);
    return () => clearTimeout(timer);
  }, [chain, dirty, projectId]);

  const titlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (embedded || (event.target instanceof Element && event.target.closest('button'))) return;
    event.preventDefault(); // picking up the dialog is a gesture, never a text selection
    const panel = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!panel) return;
    drag.current = { startX: event.clientX, startY: event.clientY, left: panel.left, top: panel.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const titlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    /* keep at least a corner of the dialog on screen, so it can never be lost off an edge */
    const maxX = Math.max(0, window.innerWidth - 120);
    const maxY = Math.max(0, window.innerHeight - 40);
    setPosition({
      x: Math.min(maxX, Math.max(0, from.left + event.clientX - from.startX)),
      y: Math.min(maxY, Math.max(0, from.top + event.clientY - from.startY)),
    });
  };

  const titlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  if (!open) return null;

  const edit = (fn: (next: Chain) => void) => {
    setChain((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
    setDirty(true);
  };
  const patch = (which: 'tracks' | 'buses' | 'master', id: string, fn: (c: Channel) => void) =>
    edit((next) => {
      const channel = which === 'master' ? next.master : next[which].find((c) => c.id === id);
      if (channel) fn(channel);
    });

  const exportStems = (by: 'track' | 'bus') => {
    setStems(t('mix.starting'));
    startExports(projectId, [{ kind: 'audio', format: 'wav', mix: false, stems: by }])
      .then((jobs) => setStems(t('mix.started').replace('{n}', String(jobs.length))))
      .catch((e: unknown) => setStems(e instanceof Error ? e.message : String(e)));
  };

  const strip = (channel: Channel, which: 'tracks' | 'buses' | 'master', title: string) => (
    <Strip key={`${which}:${channel.id}`} channel={channel} which={which} title={title} buses={chain!.buses}
      currentMs={currentMs} t={t}
      onPatch={(fn) => patch(which, channel.id, fn)} />
  );

  const shell = (
    <div {...(embedded
      ? { 'data-mix-embedded': '' }
      : { role: 'dialog', 'aria-label': t('mix.title'), 'aria-modal': false })}
      className={embedded
        ? 'flex h-full min-h-0 flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text)]'
        /* Tailwind v4 centres with the standalone `translate` property; keep those classes only while the dialog is
           centred, or an inline `transform: none` cannot undo the half-size shift. */
        : `fixed z-[140] flex h-[min(600px,84vh)] w-[min(1100px,92vw)] flex-col overflow-hidden rounded-lg border shadow-2xl select-none ${position ? '' : 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2'}`}
      style={embedded ? undefined : {
        background: 'var(--bg-panel)', borderColor: 'var(--border)', color: 'var(--text)',
        ...(position ? { left: position.x, top: position.y } : {}),
      }}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2.5"
        style={{ borderColor: 'var(--border)', ...(embedded ? {} : { cursor: 'grab' }) }}
        onPointerDown={embedded ? undefined : titlePointerDown}
        onPointerMove={embedded ? undefined : titlePointerMove}
        onPointerUp={embedded ? undefined : titlePointerUp}
        onPointerCancel={embedded ? undefined : titlePointerUp}>
        <AudioLines size={14} className="text-[var(--text-muted)]" aria-hidden />
        <span className="text-[12.5px] font-medium">{t('mix.title')}</span>
        <span className="text-[11px] text-[var(--text-faint)]">
          {saving === 'saving' ? t('mix.saving') : saving === 'saved' ? t('mix.saved') : saving === 'failed' ? t('mix.failed') : null}
        </span>
        <span className="min-w-0 flex-1" />
        {embedded && onPopout ? <button type="button" aria-label={t('mix.popout')} title={t('mix.popout')} onClick={onPopout}
          className="grid h-6 w-6 place-items-center rounded text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
          <PictureInPicture2 size={13} />
        </button> : null}
        {embedded ? null : <button type="button" aria-label={t('mix.close')} onClick={onClose}
          className="grid h-6 w-6 place-items-center rounded text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
          <X size={13} />
        </button>}
      </div>

      {error ? (
        <div className="px-3 py-2 text-[12px] text-[var(--danger)]">{error}</div>
      ) : !chain ? (
        <div className="grid flex-1 place-items-center gap-2 text-[12px] text-[var(--text-muted)]">
          <Loader2 size={16} className="animate-spin" />{t('mix.loading')}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden px-2 py-2">
          <div className="flex h-full items-stretch gap-2">
            {chain.tracks.map((track) => strip(track, 'tracks', t('mix.tracks')))}
            <div className="w-px shrink-0 self-stretch" style={{ background: 'var(--border)' }} />
            {chain.buses.map((bus) => strip(bus, 'buses', t('mix.buses')))}
            <div className="w-px shrink-0 self-stretch" style={{ background: 'var(--border)' }} />
            {strip(chain.master, 'master', t('mix.master'))}
          </div>
        </div>
      )}

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-2.5 py-1.5 text-[11px]" style={{ borderColor: 'var(--border)' }}>
        <span className="text-[var(--text-faint)]">{t('mix.exportStems')}</span>
        <button type="button" onClick={() => exportStems('track')}
          className="rounded border px-2 py-0.5 outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)' }}>{t('mix.byTrack')}</button>
        <button type="button" onClick={() => exportStems('bus')}
          className="rounded border px-2 py-0.5 outline-none transition hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)' }}>{t('mix.byBus')}</button>
        <span className="min-w-0 flex-1 truncate text-[var(--text-faint)]">{stems}</span>
        {problems.length ? <span className="text-[var(--warn)]" title={problems.map((p) => `${p.path}: ${p.text}`).join('\n')}>{t('mix.problems').replace('{n}', String(problems.length))}</span> : null}
      </div>
    </div>
  );
  return embedded ? shell : createPortal(shell, document.body);
}

function Strip({ channel, which, title, buses, currentMs, t, onPatch }: {
  channel: Channel;
  which: 'tracks' | 'buses' | 'master';
  title: string;
  buses: Channel[];
  currentMs: number;
  t: (key: string) => string;
  onPatch: (fn: (c: Channel) => void) => void;
}) {
  const toggle = (key: 'mute' | 'solo') => onPatch((c) => { c[key] = !c[key]; });
  const num = (value: string, fallback: number) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  return (
    <div className="flex w-[188px] shrink-0 flex-col gap-1.5 rounded border p-1.5" style={{ borderColor: 'var(--border)' }}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium" title={channel.name ?? channel.id}>
          {channel.name ?? channel.id.split('/').pop() ?? channel.id}
        </span>
        <span className="text-[9px] uppercase text-[var(--text-faint)]">{title}</span>
      </div>

      <label className="flex items-center gap-1 text-[10px] text-[var(--text-faint)]">{t('mix.gain')}
        <span className="ml-auto tabular-nums text-[var(--text-muted)]">{db(channel.gainDb)} dB</span>
      </label>
      <input type="range" min={-60} max={12} step={0.5} value={channel.gainDb} aria-label={`${t('mix.gain')} ${channel.id}`}
        onChange={(e) => { const v = Number(e.target.value); onPatch((c) => { c.gainDb = v; }); }}
        className="w-full accent-[var(--accent)]" />
      <label className="flex items-center gap-1 text-[10px] text-[var(--text-faint)]">{t('mix.pan')}
        <span className="ml-auto tabular-nums text-[var(--text-muted)]">{channel.pan.toFixed(2)}</span>
      </label>
      <input type="range" min={-1} max={1} step={0.05} value={channel.pan} aria-label={`${t('mix.pan')} ${channel.id}`}
        onChange={(e) => { const v = Number(e.target.value); onPatch((c) => { c.pan = v; }); }}
        className="w-full accent-[var(--accent)]" />

      <div className="flex gap-1">
        <button type="button" aria-pressed={channel.mute} onClick={() => toggle('mute')}
          className="h-5 flex-1 rounded border text-[10px] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)', background: channel.mute ? 'var(--accent)' : 'transparent', color: channel.mute ? '#000' : 'var(--text-muted)' }}>M</button>
        <button type="button" aria-pressed={channel.solo} onClick={() => toggle('solo')}
          className="h-5 flex-1 rounded border text-[10px] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)', background: channel.solo ? 'var(--accent)' : 'transparent', color: channel.solo ? '#000' : 'var(--text-muted)' }}>S</button>
      </div>

      <div className="rounded border p-1" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center gap-1 text-[10px] text-[var(--text-faint)]">
          <span className="flex-1">{t('mix.eq')}</span>
          <button type="button" aria-label={t('mix.addBand')} disabled={channel.eq.length >= 6}
            onClick={() => onPatch((c) => { if (c.eq.length < 6) c.eq.push({ type: 'peaking', freq: 1000, q: 1, gainDb: 0 }); })}
            className="grid h-4 w-4 place-items-center rounded outline-none hover:bg-[var(--bg-hover)] disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
            <Plus size={11} />
          </button>
        </div>
        {channel.eq.map((band, i) => (
          <div key={i} className="mt-0.5 flex items-center gap-0.5">
            <select className={INPUT} value={band.type} aria-label={t('mix.eq')}
              onChange={(e) => { const v = e.target.value as EqType; onPatch((c) => { c.eq[i].type = v; }); }}>
              {EQ_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
            <input className={INPUT} type="number" value={band.freq} aria-label="Hz"
              onChange={(e) => { const v = num(e.target.value, band.freq); onPatch((c) => { c.eq[i].freq = v; }); }} />
            <input className={INPUT} type="number" step={0.1} value={band.gainDb} aria-label="dB"
              onChange={(e) => { const v = num(e.target.value, band.gainDb); onPatch((c) => { c.eq[i].gainDb = v; }); }} />
            <button type="button" aria-label={t('mix.remove')} onClick={() => onPatch((c) => { c.eq.splice(i, 1); })}
              className="grid h-5 w-5 shrink-0 place-items-center rounded text-[var(--text-faint)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
              <Trash2 size={10} />
            </button>
          </div>
        ))}
      </div>

      <div className="space-y-0.5 rounded border p-1 text-[10px]" style={{ borderColor: 'var(--border)' }}>
        <label className="flex items-center gap-1 text-[var(--text-faint)]">
          <input type="checkbox" checked={!!channel.compressor} onChange={(e) => onPatch((c) => {
            c.compressor = e.target.checked ? { thresholdDb: -18, ratio: 4, attackMs: 10, releaseMs: 250 } : null;
          })} />{t('mix.compressor')}
        </label>
        {channel.compressor ? (
          <div className="flex gap-0.5">
            <input className={INPUT} type="number" value={channel.compressor.thresholdDb} aria-label="threshold"
              onChange={(e) => { const v = num(e.target.value, -18); onPatch((c) => { if (c.compressor) c.compressor.thresholdDb = v; }); }} />
            <input className={INPUT} type="number" step={0.1} value={channel.compressor.ratio} aria-label="ratio"
              onChange={(e) => { const v = num(e.target.value, 4); onPatch((c) => { if (c.compressor) c.compressor.ratio = v; }); }} />
          </div>
        ) : null}
        <label className="flex items-center gap-1 text-[var(--text-faint)]">
          <input type="checkbox" checked={!!channel.gate} onChange={(e) => onPatch((c) => {
            c.gate = e.target.checked ? { thresholdDb: -45, attackMs: 5, releaseMs: 120 } : null;
          })} />{t('mix.gate')}
        </label>
        {channel.gate ? (
          <input className={INPUT} type="number" value={channel.gate.thresholdDb} aria-label="gate threshold"
            onChange={(e) => { const v = num(e.target.value, -45); onPatch((c) => { if (c.gate) c.gate.thresholdDb = v; }); }} />
        ) : null}
        <label className="flex items-center gap-1 text-[var(--text-faint)]">
          <input type="checkbox" checked={!!channel.limiter} onChange={(e) => onPatch((c) => {
            c.limiter = e.target.checked ? { ceilingDb: -1, releaseMs: 60 } : null;
          })} />{t('mix.limiter')}
        </label>
        {channel.limiter ? (
          <input className={INPUT} type="number" step={0.1} value={channel.limiter.ceilingDb} aria-label="ceiling"
            onChange={(e) => { const v = num(e.target.value, -1); onPatch((c) => { if (c.limiter) c.limiter.ceilingDb = v; }); }} />
        ) : null}
      </div>

      {which === 'master' ? null : (
        <div className="rounded border p-1 text-[10px]" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-1 text-[var(--text-faint)]">
            <span className="flex-1">{t('mix.sends')}</span>
            <button type="button" aria-label={t('mix.addSend')} disabled={!buses.length}
              onClick={() => onPatch((c) => { const bus = buses.find((b) => !c.sends.some((s) => s.busId === b.id)); if (bus) c.sends.push({ busId: bus.id, levelDb: -12, preFader: false }); })}
              className="grid h-4 w-4 place-items-center rounded outline-none hover:bg-[var(--bg-hover)] disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
              <Plus size={11} />
            </button>
          </div>
          {channel.sends.map((send, i) => (
            <div key={i} className="mt-0.5 flex items-center gap-0.5">
              <select className={INPUT} value={send.busId} aria-label={t('mix.sends')}
                onChange={(e) => { const v = e.target.value; onPatch((c) => { c.sends[i].busId = v; }); }}>
                {buses.map((bus) => <option key={bus.id} value={bus.id}>{bus.name ?? bus.id}</option>)}
              </select>
              <input className={INPUT} type="number" step={0.5} value={send.levelDb} aria-label="send dB"
                onChange={(e) => { const v = num(e.target.value, -12); onPatch((c) => { c.sends[i].levelDb = v; }); }} />
              <label title={t('mix.preFader')} className="flex shrink-0 items-center gap-0.5 text-[9px] text-[var(--text-faint)]">
                <input type="checkbox" checked={send.preFader} onChange={(e) => { const on = e.target.checked; onPatch((c) => { c.sends[i].preFader = on; }); }} />pre
              </label>
              <button type="button" aria-label={t('mix.remove')} onClick={() => onPatch((c) => { c.sends.splice(i, 1); })}
                className="grid h-5 w-5 shrink-0 place-items-center rounded text-[var(--text-faint)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
                <Trash2 size={10} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-auto flex items-center gap-1 text-[10px] text-[var(--text-faint)]">
        <span className="flex-1 truncate">{t('mix.automation')} · {channel.gainAutomation.length}</span>
        <button type="button" onClick={() => onPatch((c) => {
          c.gainAutomation.push({ atMs: Math.max(0, Math.round(currentMs)), value: c.gainDb });
          c.gainAutomation.sort((a, b) => a.atMs - b.atMs);
        })} className="rounded border px-1 outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]" style={{ borderColor: 'var(--border)' }}>
          {t('mix.addPoint')}
        </button>
        <button type="button" aria-label={t('mix.clear')} onClick={() => onPatch((c) => { c.gainAutomation = []; })}
          className="grid h-5 w-5 place-items-center rounded outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
          <Trash2 size={10} />
        </button>
      </div>
    </div>
  );
}
