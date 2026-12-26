import { SpectralEditor } from './SpectralEditor';
import { segments, csvDialogue } from '@/lib/analysis-segments';
import { fetchTranscribeProgress, requestSubtitleTranscription } from '@/lib/subtitles';
import React from 'react';
import { api, type CutPreview } from '@/api';
import { useLanguage, useT } from '@/i18n';
import type { TimelineBlock } from '@/lib/timeline-layout';

export type AnalysisSource = {projectId:string; folder:string; block:TimelineBlock; seek:(ms:number)=>void};
type Mode = CutPreview['mode'];
const copy = {
  'zh-CN':['镜头','停顿','节拍','小节','正在本地分析…','重试','请选择普通速度或恒速的本地音视频片段','仅分析前 600 秒','素材抽帧 · 点击定位','导出 CSV','未检出切点','段','本地检测 · 点击定位'],
  en:['Shots','Pauses','Beats','Bars','Analyzing locally…','Retry','Select a local clip with constant playback speed','First 600 seconds only','Source frames · click to seek','Export CSV','No cuts detected','segments','Local detection · click to seek'],
};

function Frame({url,at}:{url:string;at:number}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [visible,setVisible] = React.useState(false);
  React.useEffect(()=>{
    const observer = new IntersectionObserver(([entry])=>setVisible(entry.isIntersecting));
    if (ref.current) observer.observe(ref.current);
    return ()=>observer.disconnect();
  },[]);
  return <div ref={ref} className="aspect-video w-28 shrink-0 bg-black">
    {visible && <video muted playsInline preload="auto" className="h-full w-full object-contain" src={url}
      onLoadedMetadata={e=>{e.currentTarget.currentTime=at;}}/>}
  </div>;
}

export default function ClipAnalysis({source,drawer,onClose}:{source?:AnalysisSource;drawer:'storyboard'|'analyze';onClose:()=>void}) {
  const t=useT();
  const [query,setQuery]=React.useState('');
  const zh=useLanguage()==='zh-CN';
  const w=useLanguage()==='zh-CN'?copy['zh-CN']:copy.en;
  const block=source?.block;
  const video=block?.kind==='video';
  const [mode,setMode]=React.useState<Mode>(video?'shots':'beats');
  const [attempt,retry]=React.useReducer((n:number)=>n+1,0);
  const [job,setJob]=React.useState<AbortController>();
  const [pct,setPct]=React.useState<number|null>(null);
  const [notice,setNotice]=React.useState('');
  const [result,setResult]=React.useState<CutPreview>();
  const [error,setError]=React.useState('');
  const src=block?.src;
  const projectId=source?.projectId;
  const start=(block?.inMs??0)/1000;
  const speed=block?.speed??1;
  const duration=block?(block.endMs-block.startMs)*speed/1000:0;
  const running=React.useRef<AbortController|null>(null);
  React.useEffect(()=>{
    setNotice('');
    setJob(undefined);
    return ()=>{running.current?.abort();running.current=null;};
  },[projectId,src]);
  const transcribe=async()=>{
    if(!projectId || !src || running.current) return;
    const ctrl=new AbortController();
    running.current=ctrl;
    setJob(ctrl); setPct(null); setNotice('');
    const id=crypto.randomUUID();
    const timer=window.setInterval(async()=>{
      const progress=await fetchTranscribeProgress(id);
      if(running.current===ctrl && progress && progress.phase!=='idle') setPct(progress.pct);
    },800);
    try {
      const answer=await requestSubtitleTranscription(projectId,[src.split('#')[0]],ctrl.signal,id,true);
      if(ctrl.signal.aborted) return;
      if(answer.ok) {
        setNotice(zh?'如未检出语音，请检查片段是否静音或已有字幕。':'If no speech appears, check mute settings or existing captions.');
        retry();
      } else setNotice(answer.error || (zh?'本机转写失败':'Local transcription failed'));
    } finally {
      clearInterval(timer);
      if(running.current===ctrl){running.current=null;setJob(undefined);}
    }
  };
  const supported=!!(src && projectId && duration>0 && !block?.speedCurve?.length && !block?.timeRemap?.enable);
  React.useEffect(()=>{
    setQuery('');
    setResult(undefined);
    setError('');
    if (!supported || !src || !projectId) return;
    const controller=new AbortController();
    api.aiDetectCuts({projectId,src,mode,start,duration,includeTranscript:true},controller.signal).then(data=>{
      if(!controller.signal.aborted) setResult(data);
    }).catch(e=>{if(!controller.signal.aborted)setError(String(e));});
    return ()=>controller.abort();
  },[projectId,src,mode,start,duration,supported,attempt]);
  const rows=React.useMemo(()=>{
    const end=start+(result?.truncated?Math.min(duration,600):duration);
    const times=[start,...new Set((result?.cuts??[]).map(c=>c.at).filter(at=>at>start && at<end).sort((a,b)=>a-b)),end];
    return segments(times,result?.speech??[],block?.startMs??0,speed);
  },[result,start,duration,block?.startMs,speed]);
  const [order,setOrder]=React.useState<number[]>();
  const [ranking,setRanking]=React.useState(false);
  const [rankFailed,setRankFailed]=React.useState(false);
  const searchJob=React.useRef<AbortController|null>(null);
  React.useEffect(()=>{
    setOrder(undefined);setRanking(false);setRankFailed(false);
    return ()=>searchJob.current?.abort();
  },[query,rows]);
  const semantic=async()=>{
    searchJob.current?.abort();
    const ctrl=new AbortController();
    searchJob.current=ctrl;
    setRanking(true);setRankFailed(false);
    try {
      const unique=[...new Set(rows.map(r=>r.text.trim()).filter(Boolean))];
      const scores=new Map<string,number>();
      for(let offset=0;offset<unique.length;offset+=128){
        const lines=unique.slice(offset,offset+128);
        const {ranked}=await api.rankDialogue(query.trim(),lines.map(l=>l.slice(0,512)),ctrl.signal);
        for(const hit of ranked) scores.set(lines[hit.index],hit.score);
      }
      if(!ctrl.signal.aborted) setOrder(rows.map((_,i)=>i).filter(i=>rows[i].text.trim())
        .sort((a,b)=>scores.get(rows[b].text.trim())!-scores.get(rows[a].text.trim())!));
    } catch { if(!ctrl.signal.aborted)setRankFailed(true); }
    finally { if(!ctrl.signal.aborted)setRanking(false); }
  };
  const matches=order?order.map(i=>rows[i]):rows.filter(row=>row.text.toLowerCase().includes(query.trim().toLowerCase()));
  const title=t('audioNode.action.'+drawer);
  const url=(source?.folder??'')+(src??'').split('/').map(encodeURIComponent).join('/');
  const frames=video && drawer==='storyboard';
  const modes:Mode[]=video?['shots','breaths','beats','bars']:['breaths','beats','bars'];
  const save=()=>{
    const csv=['shot,source_in_s,source_out_s,timeline_ms,dialogue',...rows.map((r,i)=>[i+1,r.at.toFixed(3),r.to.toFixed(3),r.ms,csvDialogue(r.text)].join(','))].join('\r\n');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
    a.download='clip-'+mode+'.csv'; a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  return <aside role="dialog" aria-label={title} data-audio-node-drawer-panel=""
    className="flex h-full w-[360px] max-w-[90vw] flex-col gap-3 border-l border-[var(--border)] bg-[var(--bg-raised)] p-4 text-xs text-[var(--text)]"
    onPointerDown={e=>e.stopPropagation()}>
    <header className="flex items-center justify-between"><strong>{title}</strong><button onClick={onClose} aria-label={t('audioNode.close')} className="h-7 w-7 rounded-[6px] hover:bg-[var(--bg-hover)]">×</button></header>
    <div className="truncate" title={src}>{src}</div>
    {supported && src && projectId && <SpectralEditor key={JSON.stringify([projectId,src,start,duration])} {...{projectId,src,start,duration,zh}}/>}
    <div className="flex gap-1">{modes.map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}
      className="rounded-[6px] px-2 py-1 hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--bg-pressed)] aria-pressed:text-[var(--accent)]">{w[['shots','breaths','beats','bars'].indexOf(m)]}</button>)}</div>
    {!supported?<p>{w[6]}</p>:error?<div role="alert">{error}<button className="block text-[var(--accent)]" onClick={retry}>{w[5]}</button></div>:!result?<p role="status">{w[4]}</p>:<>
      <div className="text-[var(--text-muted)]">{frames?w[8]:w[12]} · {rows.length} {w[11]} {result.bpm?Math.round(result.bpm)+' BPM':''}</div>
      {result.truncated && <div>{w[7]}</div>}
      {!!result.speech?.length && !!query.trim() && <div>
        <button data-dialogue-search="" className="rounded-[6px] bg-[var(--bg-pressed)] px-3 py-2 text-[var(--accent)]"
          onClick={()=>ranking ? (searchJob.current?.abort(),setRanking(false)) : order ? setOrder(undefined) : void semantic()}>
          {ranking?(zh?'取消语义排序':'Cancel ranking'):order?(zh?'返回关键词匹配':'Use keywords'):(zh?'本机语义排序':'Rank by meaning locally')}
        </button>
        {rankFailed && <p role="alert">{zh?'本机模型不可用，已保留关键词结果。':'Local model unavailable. Keyword results retained.'}</p>}
      </div>}
      {!result.speech?.length && <div className="space-y-2">
        <button data-local-transcription="" className="rounded-[6px] bg-[var(--bg-pressed)] px-3 py-2 text-[var(--accent)]"
          onClick={()=>job ? job.abort() : void transcribe()}>
          {job ? (zh?'取消转写':'Cancel transcription')+(pct==null?'':' · '+Math.round(pct)+'%') : zh?'本机转写整个素材':'Transcribe full source locally'}
        </button>
        <p className="text-[var(--text-muted)]">{zh?'使用本机 Whisper，在素材旁保存同名 VTT。':'Local Whisper saves a VTT beside the source.'}</p>
        {notice && <p role="status">{notice}</p>}
      </div>}
      {rows.length===1 && <div>{w[10]}</div>}
      {result.speech?.length ? <label className="flex items-center gap-2">
        <input type="search" maxLength={256} value={query} onChange={e=>{searchJob.current?.abort();setOrder(undefined);setQuery(e.target.value)}}
          placeholder={zh?'搜索台词':'Search dialogue'} aria-label={zh?'搜索台词':'Search dialogue'}
          className="min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] p-2"/>
        <span>{matches.length} / {rows.length}</span>
      </label> : <p className="text-[var(--text-muted)]">{zh?'当前片段没有可用的同名 VTT 台词。':'No matching VTT dialogue in this clip.'}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto">{matches.map(({at,to,ms,text,index})=>
        <button key={at} data-analysis-segment={ms} className="flex w-full items-center gap-2 rounded-[6px] p-2 text-left tabular-nums hover:bg-[var(--bg-hover)]" onClick={()=>source?.seek(ms)}>
          {frames && <Frame url={url} at={(at+to)/2}/>}
          <span className="min-w-0 break-words">#{index}　{at.toFixed(2)} – {to.toFixed(2)} s
            {text && <span className="mt-1 block text-[var(--text-muted)]">{text}</span>}</span>
        </button>)}</div>
      <button onClick={save} className="rounded-[6px] bg-[var(--bg-pressed)] p-2 hover:text-[var(--accent)]">{w[9]}</button>
    </>}
  </aside>;
}
