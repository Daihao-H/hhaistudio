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

import { automationAt, sendTargets, busName, removeBus, type Channel, type EqType, type MonitorChain } from '../../editor/monitor';
type Chain = { tracks: Channel[]; buses: Channel[]; master: Channel; duration?: number };
export type MixSource = { id: string; label: string };

const EQ_TYPES: EqType[] = ['highpass', 'lowpass', 'peaking', 'lowshelf', 'highshelf'];
const INPUT = 'h-6 w-full select-text rounded border border-[var(--border)] bg-[var(--bg-input,var(--bg-panel))] px-1 text-[11px] text-[var(--text)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]';

/* 控件参数范围与后端 `src/audio-fx.mjs` 的归一化口径一致；超出范围在前端先钳住，后端兜底再回落一次。 */
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function ParamField({ label, unit, min, max, step, value, aria, onCommit }: {
  label: string; unit?: string; min: number; max: number; step?: number;
  value: number; aria: string; onCommit: (v: number) => void;
}) {
  return (
    <label className="flex items-center gap-1 text-[10px] text-[var(--text-faint)]">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <input className={`${INPUT} w-14 tabular-nums`} type="number" min={min} max={max} step={step}
        value={Math.round(value * 100) / 100} aria-label={aria}
        onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) onCommit(clamp(n, min, max)); }} />
      {unit ? <span className="w-7 shrink-0 text-[9px] text-[var(--text-faint)]">{unit}</span> : null}
    </label>
  );
}

function DyncModule({ title, enabled, onToggle, children }: {
  title: string; enabled: boolean; onToggle: (on: boolean) => void; children?: React.ReactNode;
}) {
  return (
    <div className="space-y-0.5 rounded-[6px] border p-1 text-[10px]" style={{ borderColor: 'var(--border)' }}>
      <label className="flex items-center gap-1 text-[var(--text-faint)]">
        <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />{title}
      </label>
      {children}
    </div>
  );
}

function blank(id: string, name?: string): Channel {
  return {
    id, ...(name ? { name } : {}), gainDb: 0, pan: 0, mute: false, solo: false, eq: [],
    compressor: null, gate: null, limiter: null, sends: [], gainAutomation: [], panAutomation: [],
  };
}

const db = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}`;

export function MixConsole({ open, projectId, sources, currentMs, onClose, embedded = false, onMonitor, onPopout, flushRef }: {
  open: boolean;
  projectId: string;
  sources: MixSource[];
  currentMs: number;
  onClose: () => void;
  /** drawn inside a workspace panel instead of its own fixed dialog: no portal, no modal shell, no close button */
  embedded?: boolean;
  /** a window of its own, when the build has windows (P3) */
  onMonitor?: (value:MonitorChain) => void;
  onPopout?: () => void;
  flushRef?: React.MutableRefObject<null | (()=>Promise<boolean>)>;
}) {
  const t = useT();
  const [chain, setChain] = React.useState<Chain | null>(null);
  React.useEffect(() => { if (chain) onMonitor?.(chain); },[chain,onMonitor]);
  const [problems, setProblems] = React.useState<MixProblem[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [newBus,setNewBus]=React.useState<string|null>(null);
  const [removing,setRemoving]=React.useState<string|null>(null);
  const [retry,setRetry]=React.useState(0);
  const scrollToBus=React.useRef<string|null>(null);
  const scroller=React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(()=>{
    if (!scrollToBus.current) return;
    const target=Array.from(scroller.current?.querySelectorAll<HTMLElement>('[data-bus]') ?? [])
      .find(el=>el.dataset.bus===scrollToBus.current);
    if (target) {
      target.scrollIntoView({block:'nearest',inline:'nearest'});
      target.querySelector('input')?.focus({preventScroll:true});
      scrollToBus.current=null;
    }
  },[chain]);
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

  React.useEffect(() => {
    setChain(current => {
      if (!current) return current;
      const existing = new Set(current.tracks.map(c => c.id));
      const added = sources.filter(source => !existing.has(source.id)).map(source => blank(source.id,source.label));
      return added.length ? {...current, tracks:[...current.tracks,...added]} : current;
    });
  },[sources]);

  const revision = React.useRef(0);
  const writes = React.useRef(Promise.resolve());
  /* 防抖保存：只有动过才写；失败保留在本地并允许下一次改动重试 */
  React.useEffect(() => {
    if (!chain || !dirty) return undefined;
    setSaving('saving');
    const version = ++revision.current;
    const timer = setTimeout(() => {
      writes.current = writes.current.then(async () => {
        if (version !== revision.current) return;
        const reply = await api.putMix(projectId,chain);
        if (version !== revision.current) return;
        setProblems(reply.problems);
        setSaving('saved');
        setDirty(false);
      }).catch(() => { if (version === revision.current) setSaving('failed'); });
    }, 400);
    return () => { clearTimeout(timer); revision.current++; };
  }, [chain, dirty, projectId, retry]);

  // A handoff or window close must not discard the pending debounce.
  const pending = React.useRef<Chain | null>(null);
  pending.current = dirty ? chain : null;
  React.useLayoutEffect(()=>{
    if (!flushRef) return;
    flushRef.current=async ()=>{
      try {
        while (pending.current) {
          const value=pending.current;
          ++revision.current;
          const save=writes.current.then(async()=>{ await api.putMix(projectId,value); });
          writes.current=save.catch(()=>{});
          await save;
          if (pending.current===value) {
            pending.current=null;
            setDirty(false);
            setSaving('saved');
          }
        }
        return true;
      } catch {
        setSaving('failed');
        return false;
      }
    };
    return ()=>{flushRef.current=null;};
  },[flushRef,projectId]);
  React.useEffect(() => {
    const flush = () => {
      const value = pending.current;
      if (!value) return;
      pending.current = null;
      void api.putMix(projectId, value, true).catch(() => {});
    };
    window.addEventListener('pagehide',flush);
    return () => { window.removeEventListener('pagehide',flush); flush(); };
  },[projectId]);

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

  const candidate = chain && newBus !== null ? busName(chain,newBus) : null;
  const addBus = () => {
    if (!candidate) return;
    scrollToBus.current=candidate;
    edit(next=>next.buses.push(blank(candidate)));
    setNewBus(null);
  };
  const exportStems = (by: 'track' | 'bus') => {
    setStems(t('mix.starting'));
    startExports(projectId, [{ kind: 'audio', format: 'wav', mix: false, stems: by }])
      .then((jobs) => setStems(t('mix.started').replace('{n}', String(jobs.length))))
      .catch((e: unknown) => setStems(e instanceof Error ? e.message : String(e)));
  };

  const strip = (channel: Channel, which: 'tracks' | 'buses' | 'master', title: string) => (
    <Strip key={`${which}:${channel.id}`} channel={channel} which={which} title={title} buses={chain!.buses}
      onRemove={which==='buses' ? ()=>setRemoving(channel.id) : undefined}
      currentMs={currentMs} durationMs={Math.round((chain?.duration ?? 0)*1000)} t={t}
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
        <span className="text-[13px] font-medium">{t('mix.title')}</span>
        <span className="min-w-0 truncate text-[10px] text-[var(--text-faint)]" title={t('mix.monitor')}>{t('mix.monitor')}</span>
        <span className="text-[11px] text-[var(--text-faint)]">
          {saving === 'saving' ? t('mix.saving') : saving === 'saved' ? t('mix.saved') : saving === 'failed' ? t('mix.failed') : null}
        </span>
        <span className="min-w-0 flex-1" />
        {embedded && onPopout ? <button type="button" aria-label={t('mix.popout')} title={t('mix.popout')} onClick={onPopout}
          className="grid h-6 w-6 place-items-center rounded-[6px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
          <PictureInPicture2 size={13} />
        </button> : null}
        {embedded ? null : <button type="button" aria-label={t('mix.close')} onClick={onClose}
          className="grid h-6 w-6 place-items-center rounded-[6px] text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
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
        <div ref={scroller} className="min-h-0 flex-1 overflow-auto px-2 py-2">
          <div className="flex min-h-full items-stretch gap-2">
            {chain.tracks.map((track) => strip(track, 'tracks', t('mix.tracks')))}
            <div className="w-px shrink-0 self-stretch" style={{ background: 'var(--border)' }} />
            {chain.buses.map((bus) => strip(bus, 'buses', t('mix.buses')))}
            <div className="w-px shrink-0 self-stretch" style={{ background: 'var(--border)' }} />
            {strip(chain.master, 'master', t('mix.master'))}
          </div>
        </div>
      )}

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-2.5 py-1.5 text-[11px]" style={{ borderColor: 'var(--border)' }}>
        {chain && (removing !== null ? (
          <div className="flex w-full items-center gap-2" role="alert">
            <span className="flex-1 break-all">{t('mix.confirmBus').replace('{id}',removing)}</span>
            <button type="button" className="text-[var(--danger)]" onClick={()=>{
              edit(next=>removeBus(next,removing));
              setRemoving(null);
            }}>{t('mix.removeBus')}</button>
            <button type="button" onClick={()=>setRemoving(null)}>{t('mix.cancelBus')}</button>
          </div>
        ) : newBus !== null ? (
          <form className="flex w-full flex-wrap items-center gap-2" onSubmit={e=>{e.preventDefault();addBus();}}>
            <input autoFocus className={INPUT+' w-32'} aria-label={t('mix.busName')} placeholder={t('mix.busName')}
              value={newBus} maxLength={48} onChange={e=>setNewBus(e.target.value)}
              onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setNewBus(null);}}}/>
            <button type="submit" disabled={!candidate} className="disabled:opacity-40">{t('mix.addBus')}</button>
            <button type="button" onClick={()=>setNewBus(null)}>{t('mix.cancelBus')}</button>
            {newBus && !candidate && <span role="alert" className="text-[var(--warn)]">{t('mix.busInvalid')}</span>}
          </form>
        ) : <button type="button" className="inline-flex items-center gap-1 rounded-[6px] px-1 hover:bg-[var(--bg-hover)]"
          onClick={()=>setNewBus('')}><Plus size={12}/>{t('mix.addBus')}</button>)}
        {dirty && saving==='failed' && <button type="button" onClick={()=>setRetry(r=>r+1)}>{t('mix.retrySave')}</button>}
        <span className="text-[var(--text-faint)]">{t('mix.exportStems')}</span>
        <button type="button" disabled={dirty || !chain?.tracks.length} onClick={() => exportStems('track')}
          className="rounded-[6px] border px-2 py-0.5 outline-none transition disabled:opacity-40 hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)' }}>{t('mix.byTrack')}</button>
        <button type="button" disabled={dirty || !chain?.buses.length} onClick={() => exportStems('bus')}
          className="rounded-[6px] border px-2 py-0.5 outline-none transition disabled:opacity-40 hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)' }}>{t('mix.byBus')}</button>
        <span className="min-w-0 flex-1 truncate text-[var(--text-faint)]">{stems}</span>
        {problems.length ? <span className="text-[var(--warn)]" title={problems.map((p) => `${p.path}: ${p.text}`).join('\n')}>{t('mix.problems').replace('{n}', String(problems.length))}</span> : null}
      </div>
    </div>
  );
  return embedded ? shell : createPortal(shell, document.body);
}

function Strip({ channel, which, title, buses, currentMs, durationMs, t, onPatch, onRemove }: {
  durationMs:number;
  onRemove?:()=>void;
  channel: Channel;
  which: 'tracks' | 'buses' | 'master';
  title: string;
  buses: Channel[];
  currentMs: number;
  t: (key: string) => string;
  onPatch: (fn: (c: Channel) => void) => void;
}) {
  const from = which === 'buses' ? channel.id : null;
  const available = sendTargets(buses,from,channel.sends);
  const [lane,setLane] = React.useState<'gainAutomation'|'panAutomation'>('gainAutomation');
  const [record,setRecord] = React.useState(false);
  const writeGain = record && lane === 'gainAutomation';
  const writePan = record && lane === 'panAutomation';
  const gain = channel.gainDb + (writeGain ? automationAt(channel.gainAutomation,currentMs,0) : 0);
  const pan = writePan ? automationAt(channel.panAutomation,currentMs,channel.pan) : channel.pan;
  const point = (c:Channel, key:typeof lane, input?:number) => {
    const atMs = Math.max(0,Math.round(currentMs));
    // The export mixer adds gain offsets but treats pan as absolute.
    const value = input === undefined
      ? automationAt(c[key], atMs, key === 'gainAutomation' ? 0 : c.pan)
      : key === 'gainAutomation' ? Math.max(-96,Math.min(24,input - c.gainDb)) : input;
    const points = c[key];
    const old = points.find(p => p.atMs === atMs);
    if (old) old.value = value;
    else { points.push({atMs,value}); points.sort((a,b) => a.atMs - b.atMs); }
  };
  const toggle = (key: 'mute' | 'solo') => onPatch((c) => { c[key] = !c[key]; });
  const num = (value: string, fallback: number) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  return (
    <div data-bus={which==='buses' ? channel.id : undefined} className="flex w-[188px] shrink-0 flex-col gap-1.5 rounded-[6px] border p-1.5" style={{ borderColor: 'var(--border)' }}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium" title={channel.name ?? channel.id}>
          {channel.name ?? channel.id.split('/').pop() ?? channel.id}
        </span>
        {onRemove && <button type="button" aria-label={t('mix.removeBus')+' '+channel.id}
          className="rounded-[6px] p-1 hover:bg-[var(--bg-hover)]" onClick={onRemove}><Trash2 size={12}/></button>}
        <span className="text-[10px] uppercase text-[var(--text-faint)]">{title}</span>
      </div>

      <label className="flex items-center gap-1 text-[10px] text-[var(--text-faint)]">{t('mix.gain')}
        <span className="ml-auto tabular-nums text-[var(--text-muted)]">{db(gain)} dB</span>
      </label>
      <input type="range" min={-60} max={12} step={0.5} value={gain} aria-label={`${t('mix.gain')} ${channel.id}`}
        onChange={(e) => { const v = Number(e.target.value); onPatch((c) => { if (writeGain) point(c,'gainAutomation',v); else c.gainDb = v; }); }}
        className="w-full accent-[var(--accent)]" />
      <label className="flex items-center gap-1 text-[10px] text-[var(--text-faint)]">{t('mix.pan')}
        <span className="ml-auto tabular-nums text-[var(--text-muted)]">{pan.toFixed(2)}</span>
      </label>
      <input type="range" min={-1} max={1} step={0.05} value={pan} aria-label={`${t('mix.pan')} ${channel.id}`}
        onChange={(e) => { const v = Number(e.target.value); onPatch((c) => { if (writePan) point(c,'panAutomation',v); else c.pan = v; }); }}
        className="w-full accent-[var(--accent)]" />

      <div className="flex gap-1">
        <button type="button" aria-pressed={channel.mute} onClick={() => toggle('mute')}
          className="h-5 flex-1 rounded-[6px] border text-[10px] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)', background: channel.mute ? 'var(--accent)' : 'transparent', color: channel.mute ? '#000' : 'var(--text-muted)' }}>M</button>
        <button type="button" aria-pressed={channel.solo} onClick={() => toggle('solo')}
          className="h-5 flex-1 rounded-[6px] border text-[10px] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: 'var(--border)', background: channel.solo ? 'var(--accent)' : 'transparent', color: channel.solo ? '#000' : 'var(--text-muted)' }}>S</button>
      </div>

      <div className="rounded-[6px] border p-1" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center gap-1 text-[10px] text-[var(--text-faint)]">
          <span className="flex-1">{t('mix.eq')}</span>
          <button type="button" aria-label={t('mix.addBand')} disabled={channel.eq.length >= 6}
            onClick={() => onPatch((c) => { if (c.eq.length < 6) c.eq.push({ type: 'peaking', freq: 1000, q: 0.707, gainDb: 0 }); })}
            className="grid h-4 w-4 place-items-center rounded-[6px] outline-none hover:bg-[var(--bg-hover)] disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
            <Plus size={11} />
          </button>
        </div>
        {channel.eq.map((band, i) => (
          <div key={i} className="mt-1 space-y-0.5">
            <div className="flex items-center gap-0.5">
              <select className={INPUT} value={band.type} aria-label={t('mix.eq')}
                onChange={(e) => onPatch((c) => { c.eq[i].type = e.target.value as EqType; })}>
                {EQ_TYPES.map((type) => <option key={type} value={type}>{t(`mix.eqType.${type}`)}</option>)}
              </select>
              <button type="button" aria-label={t('mix.remove')} onClick={() => onPatch((c) => { c.eq.splice(i, 1); })}
                className="grid h-5 w-5 shrink-0 place-items-center rounded-[6px] text-[var(--text-faint)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
                <Trash2 size={10} />
              </button>
            </div>
            <ParamField label={t('mix.freq')} unit="Hz" min={20} max={20000} step={10} value={band.freq} aria={`freq ${channel.id}`}
              onCommit={(v) => onPatch((c) => { c.eq[i].freq = v; })} />
            <ParamField label={t('mix.q')} min={0.1} max={20} step={0.1} value={band.q} aria={`Q ${channel.id}`}
              onCommit={(v) => onPatch((c) => { c.eq[i].q = v; })} />
            <ParamField label={t('mix.gainDb')} unit="dB" min={-24} max={24} step={0.5} value={band.gainDb} aria={`gain ${channel.id}`}
              onCommit={(v) => onPatch((c) => { c.eq[i].gainDb = v; })} />
          </div>
        ))}
      </div>

      <DyncModule title={t('mix.compressor')} enabled={!!channel.compressor}
        onToggle={(on) => onPatch((c) => {
          c.compressor = on ? { thresholdDb: -18, ratio: 4, attackMs: 10, releaseMs: 250, kneeDb: 6, makeupDb: 0 } : null;
        })}>
        {channel.compressor ? (
          <>
            <ParamField label={t('mix.threshold')} unit="dB" min={-80} max={-0.1} step={0.5} value={channel.compressor.thresholdDb}
              aria="compressor threshold" onCommit={(v) => onPatch((c) => { if (c.compressor) c.compressor.thresholdDb = v; })} />
            <ParamField label={t('mix.ratio')} min={1} max={20} step={0.1} value={channel.compressor.ratio}
              aria="compressor ratio" onCommit={(v) => onPatch((c) => { if (c.compressor) c.compressor.ratio = v; })} />
            <ParamField label={t('mix.attack')} unit="ms" min={0.1} max={2000} step={1} value={channel.compressor.attackMs}
              aria="compressor attack" onCommit={(v) => onPatch((c) => { if (c.compressor) c.compressor.attackMs = v; })} />
            <ParamField label={t('mix.release')} unit="ms" min={1} max={10000} step={10} value={channel.compressor.releaseMs}
              aria="compressor release" onCommit={(v) => onPatch((c) => { if (c.compressor) c.compressor.releaseMs = v; })} />
            <ParamField label={t('mix.knee')} unit="dB" min={0} max={24} step={0.5} value={channel.compressor.kneeDb ?? 6}
              aria="compressor knee" onCommit={(v) => onPatch((c) => { if (c.compressor) c.compressor.kneeDb = v; })} />
            <ParamField label={t('mix.makeup')} unit="dB" min={0} max={24} step={0.5} value={channel.compressor.makeupDb ?? 0}
              aria="compressor makeup" onCommit={(v) => onPatch((c) => { if (c.compressor) c.compressor.makeupDb = v; })} />
          </>
        ) : null}
      </DyncModule>

      <DyncModule title={t('mix.gate')} enabled={!!channel.gate}
        onToggle={(on) => onPatch((c) => {
          c.gate = on ? { thresholdDb: -45, attackMs: 5, releaseMs: 120 } : null;
        })}>
        {channel.gate ? (
          <>
            <ParamField label={t('mix.threshold')} unit="dB" min={-96} max={0} step={0.5} value={channel.gate.thresholdDb}
              aria="gate threshold" onCommit={(v) => onPatch((c) => { if (c.gate) c.gate.thresholdDb = v; })} />
            <ParamField label={t('mix.attack')} unit="ms" min={0.1} max={2000} step={1} value={channel.gate.attackMs}
              aria="gate attack" onCommit={(v) => onPatch((c) => { if (c.gate) c.gate.attackMs = v; })} />
            <ParamField label={t('mix.release')} unit="ms" min={1} max={10000} step={10} value={channel.gate.releaseMs}
              aria="gate release" onCommit={(v) => onPatch((c) => { if (c.gate) c.gate.releaseMs = v; })} />
          </>
        ) : null}
      </DyncModule>

      <DyncModule title={t('mix.limiter')} enabled={!!channel.limiter}
        onToggle={(on) => onPatch((c) => {
          c.limiter = on ? { ceilingDb: -1, releaseMs: 60 } : null;
        })}>
        {channel.limiter ? (
          <>
            <ParamField label={t('mix.ceiling')} unit="dB" min={-30} max={0} step={0.1} value={channel.limiter.ceilingDb}
              aria="limiter ceiling" onCommit={(v) => onPatch((c) => { if (c.limiter) c.limiter.ceilingDb = v; })} />
            <ParamField label={t('mix.release')} unit="ms" min={1} max={1000} step={5} value={channel.limiter.releaseMs}
              aria="limiter release" onCommit={(v) => onPatch((c) => { if (c.limiter) c.limiter.releaseMs = v; })} />
          </>
        ) : null}
      </DyncModule>

      {which === 'master' ? null : (
        <div className="rounded-[6px] border p-1 text-[10px]" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-1 text-[var(--text-faint)]">
            <span className="flex-1">{t('mix.sends')}</span>
            <button type="button" aria-label={t('mix.addSend')} disabled={!available.length}
              onClick={() => onPatch((c) => { const bus = available[0]; if (bus) c.sends.push({ busId: bus.id, levelDb: -12, preFader: false }); })}
              className="grid h-4 w-4 place-items-center rounded-[6px] outline-none hover:bg-[var(--bg-hover)] disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
              <Plus size={11} />
            </button>
          </div>
          {channel.sends.map((send, i) => (
            <div key={i} className="mt-0.5 flex items-center gap-0.5">
              <select className={INPUT} value={send.busId} aria-label={t('mix.sends')}
                onChange={(e) => { const v = e.target.value; onPatch((c) => { c.sends[i].busId = v; }); }}>
                {sendTargets(buses,from,channel.sends,i).map((bus) => <option key={bus.id} value={bus.id}>{bus.name ?? bus.id}</option>)}
              </select>
              <input className={INPUT} type="number" step={0.5} value={send.levelDb} aria-label="send dB"
                onChange={(e) => { const v = num(e.target.value, -12); onPatch((c) => { c.sends[i].levelDb = v; }); }} />
              <label title={t('mix.preFader')} className="flex shrink-0 items-center gap-0.5 text-[10px] text-[var(--text-faint)]">
                <input type="checkbox" checked={send.preFader} onChange={(e) => { const on = e.target.checked; onPatch((c) => { c.sends[i].preFader = on; }); }} />pre
              </label>
              <button type="button" aria-label={t('mix.remove')} onClick={() => onPatch((c) => { c.sends.splice(i, 1); })}
                className="grid h-5 w-5 shrink-0 place-items-center rounded-[6px] text-[var(--text-faint)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
                <Trash2 size={10} />
              </button>
            </div>
          ))}
        </div>
      )}

      <details className="text-[10px] text-[var(--text-muted)]">
        <summary className="cursor-pointer">{t('mix.automation')} · {t(lane==='gainAutomation'?'mix.gain':'mix.pan')}</summary>
        <AutomationCurve key={lane} points={channel[lane]} gain={lane==='gainAutomation'} currentMs={currentMs} durationMs={durationMs}
          onChange={points=>onPatch(c=>{c[lane]=points;})}/>
      </details>
      <div className="mt-auto flex items-center gap-1 text-[10px] text-[var(--text-faint)]">
        <button type="button" title={t('mix.automation')} aria-pressed={record} onClick={() => setRecord(!record)}
          className="rounded-[6px] px-1 font-semibold aria-pressed:bg-red-600 aria-pressed:text-white">●</button>
        <select aria-label={t('mix.automation')} className="min-w-0 flex-1 bg-[var(--bg-field)]" value={lane}
          onChange={e => setLane(e.target.value === 'panAutomation' ? 'panAutomation' : 'gainAutomation')}>
          <option value="gainAutomation">{t('mix.gain')} · {channel.gainAutomation.length}</option>
          <option value="panAutomation">{t('mix.pan')} · {channel.panAutomation.length}</option>
        </select>
        <button type="button" onClick={() => onPatch(c => point(c,lane))} className="rounded-[6px] border px-1 outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]" style={{ borderColor: 'var(--border)' }}>
          {t('mix.addPoint')}
        </button>
        <button type="button" aria-label={t('mix.clear')} onClick={() => onPatch((c) => { c[lane] = []; })}
          className="grid h-5 w-5 place-items-center rounded-[6px] outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
          <Trash2 size={10} />
        </button>
      </div>
    </div>
  );
}

type CurvePoint={atMs:number;value:number};
function AutomationCurve({points,gain,currentMs,durationMs,onChange}:{
  points:CurvePoint[];gain:boolean;currentMs:number;durationMs:number;onChange:(points:CurvePoint[])=>void;
}){
  const [moving,setMoving]=React.useState<{index:number;point:CurvePoint;end:number}|null>(null);
  const min=gain?-96:-1,max=gain?24:1;
  const end=moving?.end??Math.max(durationMs||10000,currentMs,points.at(-1)?.atMs??0);
  const x=(ms:number)=>4+ms/end*160;
  const y=(v:number)=>4+(max-v)/(max-min)*72;
  const read=(e:React.PointerEvent<SVGSVGElement>)=>{
    const rect=e.currentTarget.getBoundingClientRect();
    const unit=(v:number)=>Math.min(1,Math.max(0,v));
    return {atMs:Math.round(unit(((e.clientX-rect.left)*168/rect.width-4)/160)*end),
      value:Math.round((max-unit(((e.clientY-rect.top)*80/rect.height-4)/72)*(max-min))*100)/100};
  };
  const next=(i:number,p:CurvePoint)=>[...points.filter((q,j)=>i!==j&&q.atMs!==p.atMs),p].sort((a,b)=>a.atMs-b.atMs);
  const shown=moving?next(moving.index,moving.point):points;
  return <>
    <svg viewBox="0 0 168 80" data-automation-curve="" className="w-full touch-none rounded-[6px] bg-[var(--bg-field)]"
      onPointerDown={e=>{
        if(e.button!==0)return;
        const i=Number((e.target as Element).getAttribute('data-point')??-1);
        e.currentTarget.setPointerCapture(e.pointerId);
        setMoving({index:i,point:points[i]??read(e),end});
      }}
      onPointerMove={e=>{if(moving)setMoving({...moving,point:read(e)});}}
      onPointerUp={()=>{if(moving)onChange(shown);setMoving(null);}}
      onPointerCancel={()=>setMoving(null)}
      onContextMenu={e=>{
        e.preventDefault();
        const i=Number((e.target as Element).getAttribute('data-point')??-1);
        if(i>=0)onChange(points.filter((_,j)=>i!==j));
      }}>
      <path stroke="currentColor" opacity=".4" d={'M4 '+y(0)+'h160'}/>
      <path stroke="currentColor" d={'M'+x(currentMs)+' 0v80'}/>
      {shown.length>0&&<polyline fill="none" stroke="var(--accent)" points={[[4,y(shown[0].value)],...shown.map(p=>[x(p.atMs),y(p.value)]),[164,y(shown[shown.length-1].value)]].join(' ')}/>}
      {shown.map((p,i)=><circle key={p.atMs} data-point={i} cx={x(p.atMs)} cy={y(p.value)} r={3.5} fill="var(--accent)" className="cursor-move">
        <title>{p.atMs} ms · {p.value}{gain?' dB':''}</title></circle>)}
    </svg>
    <span className="tabular-nums">{moving?moving.point.atMs+' ms · '+moving.point.value:'0 – '+(end/1000).toFixed(2)+' s · '+min+' … '+max}{gain?' dB':''}</span>
  </>;
}
