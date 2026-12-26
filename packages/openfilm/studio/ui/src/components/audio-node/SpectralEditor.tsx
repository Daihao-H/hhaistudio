import React from 'react';
import { api } from '@/api';

type Props={src:string;projectId:string;start:number;duration:number;zh:boolean};
export function SpectralEditor({src,projectId,start,duration,zh}:Props){
  const [offset,page]=React.useState(0);
  const length=Math.min(30,duration-offset);
  const [image,setImage]=React.useState('');
  const [wav,setWav]=React.useState('');
  const [error,setError]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  const [db,setDb]=React.useState(-24);
  const [box,setBox]=React.useState([0,1,0.75,1]);
  const drag=React.useRef<number[]|null>(null);
  const job=React.useRef<AbortController|null>(null);
  const [x,r,y,b]=box;
  const band=[x*length,r*length,Math.round((1-b)*24000),Math.round((1-y)*24000),db];
  React.useEffect(()=>()=>job.current?.abort(),[]);
  const render=async (edit:boolean,next=offset)=>{
    job.current?.abort();
    const ctrl=new AbortController();
    job.current=ctrl;
    setBusy(true);setError('');setWav('');
    if(!edit){page(next);setImage('');}
    try{
      const {data}=await api.spectrum({projectId,src,start:start+next,duration:Math.min(30,duration-next),band:edit?band:null},ctrl.signal);
      if(!ctrl.signal.aborted) edit?setWav('data:audio/wav;base64,'+data):setImage('data:image/png;base64,'+data);
    }catch{if(!ctrl.signal.aborted)setError(zh?'无法处理音轨，请检查所选区间。':'Cannot process this audio range.');}
    finally{if(!ctrl.signal.aborted)setBusy(false);}
  };
  const point=(e:React.PointerEvent)=>{
    const rect=e.currentTarget.getBoundingClientRect();
    const unit=(v:number)=>Math.max(0,Math.min(1,v));
    return [unit((e.clientX-rect.left)/rect.width),unit((e.clientY-rect.top)/rect.height)];
  };
  const move=(e:React.PointerEvent)=>{
    if(!drag.current)return;
    const [a,c]=drag.current,[d,f]=point(e);
    setBox([Math.min(a,d),Math.max(a,d),Math.min(c,f),Math.max(c,f)]);
  };
  return <section data-spectral-editor="" className="flex max-h-[55%] shrink-0 flex-col gap-2 overflow-y-auto">
    <div className="flex gap-3 text-[var(--accent)]">
      <button disabled={busy} onClick={()=>void render(false)}>{zh?'频谱编辑':'Spectral edit'}</button>
      {offset>0&&<button disabled={busy} onClick={()=>void render(false,offset-30)}>← 30s</button>}
      {image&&offset+length<duration&&<button disabled={busy} onClick={()=>void render(false,offset+30)}>30s →</button>}
      {busy&&<button onClick={()=>{job.current?.abort();setBusy(false);}}>{zh?'取消':'Cancel'}</button>}
    </div>
    {error&&<span role="alert">{error}</span>}
    {image&&<>
      <small>{zh?'框选频带':'Select band'} · {offset.toFixed(1)}–{(offset+length).toFixed(1)}s · 24 kHz ↓ 0</small>
      <div className="relative cursor-crosshair touch-none select-none" onPointerDown={e=>{
        if(busy)return;
        setWav('');drag.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);
      }} onPointerMove={move} onPointerUp={e=>{move(e);drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
        <img src={image} draggable={false} alt={zh?'频谱图':'Spectrogram'} className="w-full"/>
        <span className="pointer-events-none absolute border border-white bg-white/20" style={{left:x*100+'%',top:y*100+'%',width:(r-x)*100+'%',height:(b-y)*100+'%'}}/>
      </div>
      <span>{(offset+band[0]).toFixed(2)}–{(offset+band[1]).toFixed(2)}s · {band[2]}–{band[3]} Hz</span>
      <label className="flex items-center gap-2"><input type="range" min={-90} max={0} value={db} disabled={busy} onChange={e=>{setWav('');setDb(+e.target.value);}}/>{db} dB</label>
      <button disabled={busy||r<=x||band[2]>=band[3]} className="rounded-[6px] bg-[var(--bg-pressed)] p-2" onClick={()=>void render(true)}>{zh?'处理当前窗口并试听':'Process window for preview'}</button>
      {wav&&<><audio controls src={wav} className="h-9 w-full shrink-0"/><a download={'spectral-'+offset+'.wav'} href={wav} className="text-[var(--accent)]">{zh?'另存当前窗口':'Save window'} · WAV 48 kHz / 16 bit</a></>}
    </>}
  </section>;
}
