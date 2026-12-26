import React from 'react';
import { AudioLines, Pause, Play, Scissors, Undo2, Redo2, ZoomIn, ZoomOut } from 'lucide-react';
import { studioHost } from '@/lib/host';
import { useLanguage } from '@/i18n';
import type { TimelineBlock, TimelineTrack } from '@/lib/timeline-layout';
import { BlockWaveform } from '../BlockWaveform';
import type { MixSource } from './MixConsole';
const MixConsole = React.lazy(async () => ({ default: (await import('./MixConsole')).MixConsole }));

const words = {
  'zh-CN': ['音频编辑窗口','收回音频窗口','切分所选音频','等待主窗口连接…','播放 / 暂停','撤销','重做','缩小','放大','暂无音频片段'],
  en: ['Audio window','Dock audio','Split selected audio','Waiting for editor…','Play / Pause','Undo','Redo','Zoom out','Zoom in','No audio clips'],
  es: ['Ventana de audio','Acoplar audio','Dividir audio','Esperando al editor…','Reproducir / Pausar','Deshacer','Rehacer','Alejar','Acercar','Sin audio'],
  ja: ['オーディオ編集','戻す','分割','接続待ち…','再生 / 停止','元に戻す','やり直す','縮小','拡大','音声なし'],
  ko: ['오디오 편집','돌아가기','분할','연결 대기 중…','재생 / 정지','실행 취소','다시 실행','축소','확대','오디오 없음'],
};
const useWords = () => words[useLanguage()] ?? words.en;
const native = studioHost?.satelliteWindow ?? (globalThis as { openfilmNative?: {satellite?: NonNullable<typeof studioHost>['satelliteWindow']} }).openfilmNative?.satellite;
import type { MonitorChain } from '../../editor/monitor';
const monitor = (chain: MonitorChain) => send('monitor',{chain});
type Owner = {
  monitor:(chain:MonitorChain) => void;
  projectId: string; enabled: boolean; tracks: readonly TimelineTrack[]; sources: MixSource[];
  selected: readonly string[]; waveUrl: (src:string) => string; totalMs:number; timeMs:number; playing:boolean;
  toggle: () => void; seek: (ms:number) => void; select: (ids:string[]) => void;
  split: (block:TimelineBlock, ms:number) => Promise<string|null>; history:(kind:'undo'|'redo') => void;
  detached:boolean; setDetached:(on:boolean) => void;
};

function snapshot(o:Owner) {
  const rows = o.tracks.map(track => ({
    name: track.name || track.badge || track.lane, locked: track.locked,
    clips: track.blocks.flatMap(b => b.src && (['voice','music','sfx'].includes(b.kind) || b.ownAudio) ? [{
      id:b.id, title:b.title, start:b.startMs, end:b.endMs, url:o.waveUrl(b.src), volume:b.volume,
      offset:b.inMs, speed:b.speed, video:b.kind === 'video', off:b.off,
    }] : []),
  })).filter(row => row.clips.length);
  return {type:'snapshot',rows,selected:o.selected,sources:o.sources,total:o.totalMs};
}
type Snapshot = ReturnType<typeof snapshot>;
const send = (type:string, payload:object = {}) => native?.audio?.({type,...payload});

export function useAudioLink(owner:Owner) {
  const ref = React.useRef(owner);
  ref.current = owner;
  const { enabled,projectId,detached,tracks,selected,sources,totalMs,waveUrl,playing,timeMs } = owner;
  React.useEffect(() => {
    if (!enabled || !native?.onAudio) return;
    let changed = false;
    const update = ({panels}: {panels:{panel:string;projectId:string}[]}) =>
      ref.current.setDetached(panels.some(p => p.panel === 'mixer' && p.projectId === projectId));
    const off = native.onChange(state => { changed = true; update(state); });
    void native.status().then(state => { if (!changed) update(state); }).catch(() => {});
    const stop = native.onAudio(value => {
      const msg = value as { projectId:string;type:string;id:string;ms:number;chain:MonitorChain };
      const o = ref.current;
      if (msg.projectId !== o.projectId) return;
      if (msg.type === 'ready') {
        native.audio?.(snapshot(o));
        send('clock',{ms:o.timeMs,playing:o.playing});
      } else if (msg.type === 'monitor') o.monitor(msg.chain);
      else if (msg.type === 'toggle') o.toggle();
      else if (msg.type === 'seek' && Number.isFinite(msg.ms)) o.seek(Math.max(0, Math.min(o.totalMs,msg.ms)));
      else if (msg.type === 'undo' || msg.type === 'redo') o.history(msg.type);
      else {
        const row = o.tracks.find(t => t.blocks.some(b => b.id === msg.id));
        const clip = row?.blocks.find(b => b.id === msg.id);
        if (!clip) return;
        if (msg.type === 'select') o.select([clip.id]);
        if (msg.type === 'split' && !row?.locked && ['voice','sfx','music'].includes(clip.kind)
          && o.selected.includes(clip.id) && msg.ms > clip.startMs && msg.ms < clip.endMs) {
          void o.split(clip,msg.ms).then(error => { if (error) send('notice',{error}); })
            .catch(e => send('notice',{error:String(e)}));
        }
      }
    });
    return () => { changed = true; off(); stop(); };
  }, [enabled,projectId]);
  React.useEffect(() => {
    if (enabled && detached) native?.audio?.(snapshot(ref.current));
  }, [enabled,detached,tracks,selected,sources,totalMs,waveUrl,projectId]);
  React.useEffect(() => {
    if (!enabled || !detached) return;
    const publish = () => send('clock',{ms:ref.current.timeMs,playing:ref.current.playing});
    publish();
    if (!playing) return;
    const id = window.setInterval(publish, 50);
    return () => clearInterval(id);
  }, [enabled,detached,playing,playing ? 0 : timeMs,projectId]);
}

const button = 'inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded px-2 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40';
export function AudioDeskButton({ detached,onClick }: {detached:boolean;onClick:()=>void}) {
  const label = useWords()[detached ? 1 : 0];
  return <button type="button" className={button} onClick={onClick} aria-label={label} title={label} aria-pressed={detached}><AudioLines size={16} /></button>;
}

export function AudioDesk({projectId}:{projectId:string}) {
  const w = useWords();
  const flushRef=React.useRef<null | (()=>Promise<boolean>)>(null);
  const [data,setData] = React.useState<Snapshot>();
  const [clock,setClock] = React.useState({ms:0,playing:false});
  const [error,setError] = React.useState('');
  const [zoom,setZoom] = React.useState(1);
  const scroll = React.useRef<HTMLDivElement>(null);
  const [viewport,setViewport] = React.useState({width:640,x:0});
  React.useEffect(() => {
    let connected = false;
    const stop = native?.onAudio?.(value => {
      const m = value as Snapshot & {projectId:string;ms:number;playing:boolean;error:string;token:number};
      if (m.projectId !== projectId) return;
      if (m.type === 'flush') {
        const token=m.token;
        void (flushRef.current?.() ?? Promise.resolve(true)).then(ok=>send('flushed',{token,ok}));
      }
      if (m.type === 'snapshot') { connected = true; setData(m); setError(''); }
      if (m.type === 'clock') setClock({ms:m.ms,playing:m.playing});
      if (m.type === 'notice') setError(m.error);
    });
    send('ready');
    const timer = window.setInterval(() => { if (!connected) send('ready'); },1000);
    const key = (e:KeyboardEvent) => {
      if (e.code !== 'Space' || (e.target as HTMLElement)?.closest('input,textarea,button,select,[contenteditable]')) return;
      e.preventDefault();
      if (!e.repeat) send('toggle');
    };
    window.addEventListener('keydown',key);
    return () => { stop?.(); clearInterval(timer); window.removeEventListener('keydown',key); };
  },[projectId]);
  React.useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const update = () => setViewport({width:el.clientWidth,x:el.scrollLeft});
    const resize = new ResizeObserver(update);
    resize.observe(el);
    el.addEventListener('scroll',update);
    return () => { resize.disconnect(); el.removeEventListener('scroll',update); };
  },[]);
  const width = Math.max(100,viewport.width-96)*zoom;
  const px = width / Math.max(1,data?.total ?? 0);
  const picked = data?.rows.flatMap(r => r.locked ? [] : r.clips).find(b => !b.video && data.selected.length === 1 && data.selected[0] === b.id && b.start < clock.ms && clock.ms < b.end);
  const time = (ms:number) => Math.floor(ms/60000)+':'+(ms/1000%60).toFixed(3).padStart(6,'0');
  return <main data-page-ready="true" data-satellite-panel="mixer" className="fixed inset-0 flex flex-col bg-[var(--bg-app)] text-[13px] text-[var(--text)]">
    <header className="flex h-11 shrink-0 items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-panel)] px-3">
      <AudioLines size={17}/><strong className="mr-auto truncate">{w[0]}</strong>
      <span className="tabular-nums text-[var(--accent)]">{time(clock.ms)}</span>
      <button className={button} title={w[4]} onClick={() => send('toggle')}>{clock.playing ? <Pause size={16}/> : <Play size={16}/>}</button>
      <button className={button} disabled={!picked} title={w[2]} onClick={() => send('split',{id:picked?.id,ms:clock.ms})}><Scissors size={16}/></button>
      <button className={button} title={w[5]} onClick={() => send('undo')}><Undo2 size={15}/></button>
      <button className={button} title={w[6]} onClick={() => send('redo')}><Redo2 size={15}/></button>
      <button className={button} title={w[7]} onClick={() => setZoom(z=>Math.max(1,z/2))}><ZoomOut size={15}/></button>
      <button className={button} title={w[8]} onClick={() => setZoom(z=>Math.min(64,z*2))}><ZoomIn size={15}/></button>
    </header>
    {error && <div role="alert" className="px-3 py-2">{error}</div>}
    <div ref={scroll} className="min-h-0 flex-1 overflow-auto">
      {!data?.rows.length && <p className="p-5 text-[var(--text-muted)]">{w[data ? 9 : 3]}</p>}
      <div className="relative ml-24" style={{width}} onClick={e => send('seek',{ms:(e.clientX-e.currentTarget.getBoundingClientRect().left)/px})}>
        {data?.rows.map((row,i) => <div key={i} className="relative h-20 border-b border-[var(--border)]">
          <span className="absolute -left-24 w-24 truncate p-2">{row.name}</span>
          {row.clips.map(b => {
            const left=b.start*px, size=Math.max(1,(b.end-b.start)*px);
            const x=viewport.x-96-left;
            if (x > size || x+viewport.width < 0) return null;
            return <button key={b.id} onClick={() => send('select',{id:b.id})} aria-pressed={data.selected.includes(b.id)}
              className="absolute inset-y-1 overflow-hidden rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] text-left aria-pressed:border-[var(--accent)]"
              style={{left,width:size,opacity:b.off ? 0.5 : 1}}>
              <span className="absolute inset-x-2 top-1 truncate text-xs">{b.title}</span>
              <BlockWaveform url={b.url} width={size} height={44} color="var(--tl-wave)" volume={b.volume}
                inMs={b.offset} durMs={(b.end-b.start)*(b.speed ?? 1)} visiblePx={{from:Math.max(0,x),to:Math.min(size,x+viewport.width)}}/>
            </button>;
          })}
        </div>)}
        <div className="pointer-events-none absolute inset-y-0 w-px bg-[var(--accent)]" style={{left:clock.ms*px}}/>
      </div>
    </div>
    {data && <section className="h-[48%] min-h-0 border-t border-[var(--border)] bg-[var(--bg-panel)]">
      <React.Suspense fallback={null}><MixConsole flushRef={flushRef} onMonitor={monitor} open embedded projectId={projectId} sources={data.sources} currentMs={clock.ms} onClose={() => window.close()}/></React.Suspense>
    </section>}
  </main>;
}
