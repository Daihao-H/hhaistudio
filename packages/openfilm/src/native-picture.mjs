import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { clipFade, fittedFade, filmHtml, kindOf, readFilmFile } from './film-doc.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { ffmpeg } from './shared.mjs';
import { diskFull } from './disk-full.mjs';

const run = promisify(execFile);
const maxSeconds = 24*3600;
const maxSegments = 16384;
const maxStack = 128;

// Track zero is on top. Every visible source must probe as opaque, full-stage
// video. Audio, including sound beneath an insert, is mixed independently.
const soundFields = new Set(['id','src','at','time','volume','volumeCurve','panCurve','channelVolume','panner','audioFx']);
export function picturePlan(html, size, duration, fps) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > maxSeconds || !Number.isInteger(fps) || fps < 1) return null;
  const {doc,problems} = readFilmFile(html);
  if (!doc || problems.length || html !== filmHtml({stage:size,tracks:doc.tracks})) return null;
  const layers = [];
  const frame = t => Math.round(t*fps);
  for (const track of doc.tracks) {
    if (Object.keys(track).some(key=>key!=='clips')) return null;
    const spans = [];
    const overlaps = [];
    const firstLayer = layers.length;
    const mixed = track.clips.some(c=>kindOf(c)==='video') && track.clips.some(c=>kindOf(c)==='sound');
    let previousStart = 0;
    for (const clip of track.clips) {
      const kind = kindOf(clip);
      const localStyle = kind==='video' && (clip.box || clip.style);
      const fade = clipFade(clip);
      const fadeOnly = fade && clip.overrides.length===1 &&
        Object.keys(clip.overrides[0]).every(key=>['fade','curve','manual'].includes(key));
      if (Object.keys(clip).some(key=>!soundFields.has(key) && key!=='speed' &&
          !(key==='overrides' && fadeOnly) &&
          !(key==='sound' && kind==='sound') && !(localStyle && (key==='box'||key==='style')))) return null;
      if (clip.style && !/^(?:opacity: (?:0(?:\.\d+)?|1)|filter: (?:grayscale|brightness|contrast|saturate)\([\d.]+%?\))$/.test(clip.style)) return null;
      if (kind==='sound') {
        if (mixed) {
          if (!clip.time || clip.time.length!==2) return null;
          const start=clip.at??0, end=start+(clip.time[1]-clip.time[0])/(clip.speed??1);
          if (!Number.isFinite(end) || end<=start) return null;
          spans.push({a:Math.floor(start*fps),b:Math.ceil(end*fps),audio:true});
        }
        continue;
      }
      if (kind!=='video' || layers.length>=maxSegments) return null;
      const {src,time,at=0,speed=1} = clip;
      if (![0.5,1,2,3,4].includes(speed)) return null;
      if (!time || !/^[\p{L}\p{N}\p{M}_./ -]+\.mp4$/iu.test(src)) return null;
      if (src.split('/').some(s => !s || s === '.' || s === '..')) return null;
      const [start,end] = time;
      if (![start,end,at].every(t=>Number.isFinite(t) && Math.abs(t*fps-frame(t))<1e-6) ||
          frame(at)<previousStart || start<0 || end<=start || end>maxSeconds) return null;
      const a = frame(at), b = a + (frame(end)-frame(start))/speed;
      if (a>=b || !Number.isInteger(b)) return null;
      // Never approximate a fade curve. Only the fully opaque middle is direct.
      const [rise,fall]=fittedFade(fade,(b-a)/fps) ?? [0,0];
      const first=a+Math.ceil(rise*fps), last=b-Math.ceil(fall*fps);
      if (localStyle || first>=last) layers.push({browser:true,a,b});
      else {
        if (a<first) layers.push({browser:true,a,b:first});
        layers.push({src,a:first,b:last,offset:frame(start)-a*speed,...(speed===1?{}:{speed})});
        if (last<b) layers.push({browser:true,a:last,b});
      }
      spans.push({a,b});
      previousStart = a;
    }
    // An overlap on the same lane can trigger automatic crossfading. Keep
    // that intersection on the compositor, below all earlier (higher) tracks.
    if (layers.length===firstLayer) continue;
    let active=[];
    for (const right of spans.sort((x,y)=>x.a-y.a)) {
      active=active.filter(left=>left.b>right.a);
      if (active.length>=maxStack) return null;
      for (const left of active) {
        if (left.audio && right.audio) continue;
        overlaps.push({browser:true,a:right.a,b:Math.min(left.b,right.b)});
        if (layers.length+overlaps.length>maxSegments) return null;
      }
      active.push(right);
    }
    layers.splice(firstLayer,0,...overlaps);
  }
  // Sorted events preserve the original stacking order without scanning the
  // entire timeline at every cut. End events precede starts on the same frame.
  const events=layers.flatMap((p,index)=>[
    {frame:p.a,index,start:true},{frame:p.b,index,start:false},
  ]).sort((x,y)=>x.frame-y.frame || Number(x.start)-Number(y.start));
  if (!events.length || events[0].frame!==0 || Math.abs(events.at(-1).frame-duration*fps)>1e-6) return null;
  const active=new Set();
  const plan = [];
  for (let i=0;i<events.length-1;i++) {
    const {frame:a,index,start}=events[i], b=events[i+1].frame;
    if (start) active.add(index);
    else active.delete(index);
    if (a===b) continue;
    if (!active.size || active.size>maxStack) return null;
    const visible=layers[Math.min(...active)];
    const prev=plan.at(-1);
    if (prev && prev.src===visible.src && prev.offset===visible.offset && prev.speed===visible.speed) prev.b=b;
    else plan.push({...visible,a,b});
  }
  return plan.some(p=>!p.browser) ? plan : null;
}

export function pictureChunks(chunks, plan, mergeFrames=0) {
  if (!plan) return chunks;
  const split=[];
  let previous;
  for (const c of chunks) {
    for (let i=segmentAt(plan,c.a);i<plan.length && plan[i].a<c.b;i++) {
      const p=plan[i];
      const a=Math.max(c.a,p.a),b=Math.min(c.b,p.b);
      const last=split.at(-1);
      if (mergeFrames && !p.browser && previous===p && last?.b===a && b-last.a<=mergeFrames)
        last.b=b;
      else split.push({a,b});
      previous=p;
    }
  }
  return split;
}

function segmentAt(plan,frame) {
  let lo=0,hi=plan.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (plan[mid].b<=frame) lo=mid+1;
    else hi=mid;
  }
  return lo;
}

export function pictureSegment(plan,chunk) {
  const p=plan[segmentAt(plan,chunk.a)];
  return p && p.a<=chunk.a && p.b>=chunk.b ? p : null;
}

export async function nativeSource(root, size, duration, fps, signal, from=0, to=Math.round(duration*fps)) {
  try {
    const doc = join(root,'film.html');
    if ((await stat(doc)).size > 2*1024*1024) return null;
    const plan = picturePlan(await readFile(doc,'utf8'),size,duration,fps)?.filter(p=>p.a<to && p.b>from);
    if (!plan?.some(p=>!p.browser)) return null;
    const sources = new Map();
    for (const clip of plan) {
      if (signal?.aborted) return null;
      if (clip.browser) continue;
      if (!sources.has(clip.src)) sources.set(clip.src,await probeSource(root,clip.src,size,fps,signal));
      const source = sources.get(clip.src);
      if (!source || source.frames < clip.b*(clip.speed??1)+clip.offset) return null;
      clip.path = source.path;
    }
    return plan;
  } catch { return null; }
}

async function probeSource(root,src,size,fps,signal) {
    const path = await realpath(join(root,src));
    const rel = relative(await realpath(root),path);
    if (isAbsolute(rel) || rel.startsWith('..') || !(await stat(path)).isFile()) return null;
    const {stdout} = await run(ffmpegPrograms().ffprobe, [
      '-v','error','-select_streams','v','-show_streams',
      '-show_entries','stream=codec_name,width,height,pix_fmt,sample_aspect_ratio,field_order,color_space,color_transfer,color_primaries,color_range,duration:stream_side_data',
      '-of','json',path
    ],{windowsHide:true,timeout:8000,maxBuffer:4<<20,signal});
    const {streams} = JSON.parse(stdout);
    if (streams.length !== 1) return null;
    const v = streams[0];
    const frames=Math.round(Number(v.duration)*fps);
    if (v.codec_name !== 'h264' || v.width !== size.w || v.height !== size.h ||
        v.pix_fmt !== 'yuv420p' || v.field_order !== 'progressive' || v.side_data_list?.length ||
        v.sample_aspect_ratio !== '1:1' || !(frames>0 && frames<=maxSeconds*120 && Math.abs(Number(v.duration)*fps-frames)<0.001) ||
        v.color_range !== 'tv' ||
        [v.color_space,v.color_transfer,v.color_primaries].some(c=>c !== 'bt709')) return null;
    return await verifyPackets(path,fps,frames,signal) ? {path,frames} : null;
}

// Packets with B frames arrive out of presentation order. Each expected frame
// must appear exactly once, without retaining a long JSON array or sorting it.
export function frameGrid(fps,frames) {
  const seen=new Uint8Array(Math.ceil(frames/8));
  let count=0,valid=true;
  return {
    accept(text) {
      const time=Number(text), i=Math.round(time*fps);
      const bit=1<<(i&7);
      if (!valid || !text.trim() || !Number.isFinite(time) || i<0 || i>=frames ||
          Math.abs(time-i/fps)>=0.000002 || (seen[i>>>3]&bit)) return valid=false;
      seen[i>>>3]|=bit;
      count++;
      return true;
    },
    complete:()=>valid && count===frames,
  };
}

async function verifyPackets(path,fps,frames,signal) {
  const grid=frameGrid(fps,frames);
  const child=spawn(ffmpegPrograms().ffprobe,[
    '-v','error','-select_streams','v:0','-show_entries','packet=pts_time',
    '-of','csv=p=0',path,
  ],{windowsHide:true,timeout:30000,signal,stdio:['ignore','pipe','ignore']});
  const done=new Promise(resolve=>{
    child.once('error',()=>resolve(false));
    child.once('close',code=>resolve(code===0));
  });
  let tail='';
  try {
    for await (const chunk of child.stdout) {
      const lines=(tail+chunk.toString('ascii')).split('\n');
      tail=lines.pop();
      if (tail.length>64 || !lines.every(line=>grid.accept(line))) return false;
    }
    return await done && (!tail || grid.accept(tail)) && grid.complete();
  } finally {
    if (child.exitCode===null && child.signalCode===null) child.kill();
    await done;
  }
}

export function canKeepOnGpu(format,speed) {
  return speed===1 && format.video[0]==='-c:v' && format.video[1]==='h264_nvenc' &&
    format.pix==='scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
}

export async function encodeWithDecoder(encode, cuda, signal) {
  if (cuda) {
    try { await encode(true); return 'cuda'; }
    catch (error) {
      if (signal?.aborted || diskFull(error)) throw error;
      await encode(false);
      return 'retry';
    }
  }
  await encode(false);
  return 'normal';
}

export async function encodePicture(plan, chunk, file, fps, format, signal, allowCuda=false) {
  const {path,offset,speed=1} = pictureSegment(plan,chunk);
  const first=chunk.a*speed+offset;
  // Rebase on the exact output timebase after dropping or repeating frames.
  // A range can start on the second copy of a half-speed frame.
  const sample = speed===1 ? '' : (speed===0.5
    ? 'fps='+(fps*2)+':round=up,trim=start_frame='+(Number.isInteger(first)?0:1)
    : 'select=not(mod(n\\,'+speed+'))') + ',settb=1/'+fps+',setpts=N,';
  const count = chunk.b-chunk.a;
  async function encode(cuda) {
    const input=cuda ? ['-hwaccel','cuda','-hwaccel_output_format','cuda'] : [];
    const filters=cuda ? [] : ['-vf',sample+format.pix];
    const job = ffmpeg([...input,'-ss',String(Math.floor(first)/fps),'-i',path,'-map','0:v:0','-an','-sn','-dn',
      '-map_metadata','-1','-map_chapters','-1','-frames:v',String(count),'-r',String(fps),
      ...filters,...format.video,file],{signal});
    await job.done;
    const {stdout} = await run(ffmpegPrograms().ffprobe,['-v','error','-select_streams','v:0',
      '-show_entries','stream=nb_frames','-of','csv=p=0',file],{windowsHide:true,timeout:5000,signal});
    if (Number(stdout.trim()) !== count) throw Error('native picture frame count mismatch');
  }
  // The source probe already guarantees progressive, opaque, same-size BT.709 TV.
  // NVENC may work even when the driver cannot decode this stream on the GPU.
  return encodeWithDecoder(encode,allowCuda && canKeepOnGpu(format,speed),signal);
}
