import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { clipFade, fittedFade, filmHtml, kindOf, pictureRect, readFilmFile } from './film-doc.mjs';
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

/** Parse `clip-path: inset(T% [R%] [B%] [L%])` (percentages only, no radius) into [t, r, b, l] in percent, or null. */
export function insetClipPercents(style) {
  if (!style || typeof style !== 'string') return [0, 0, 0, 0];
  const m = /^\s*clip-path\s*:\s*inset\(\s*([\d.]+)%\s*(?:([\d.]+)%\s*)?(?:([\d.]+)%\s*)?(?:([\d.]+)%\s*)?\)\s*$/i.exec(style);
  if (!m) return null;
  const top = Number(m[1]);
  const right = m[2] !== undefined ? Number(m[2]) : top;
  const bottom = m[3] !== undefined ? Number(m[3]) : top;
  const left = m[4] !== undefined ? Number(m[4]) : right;
  const vals = [top, right, bottom, left];
  if (vals.some((n) => !Number.isFinite(n) || n < 0 || n >= 100)) return null;
  if (top + bottom >= 100 || left + right >= 100) return null;
  return vals;
}

const evenInt = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * FFmpeg video filters that place a source inside its stage box (CSS object-fit), apply the clip-path inset on the
 * box and lay the visible remainder on a black export canvas of `size`, matching timeline.mjs `place` + CSS inset.
 */
export function pictureGeomFilter({ at, inset, fit = 'contain' }, stage, size) {
  const kx = size.w / stage.w, ky = size.h / stage.h;
  const boxW = evenInt(at.w * kx), boxH = evenInt(at.h * ky);
  const boxX = Math.round(at.x * kx), boxY = Math.round(at.y * ky);
  if (!(boxW > 0 && boxH > 0)) return null;
  let boxVf;
  if (fit === 'fill') boxVf = `scale=${boxW}:${boxH}:flags=lanczos`;
  else if (fit === 'cover') boxVf = `scale=${boxW}:${boxH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${boxW}:${boxH}`;
  else boxVf = `scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${boxW}:${boxH}:floor((ow-iw)/2):floor((oh-ih)/2):color=black`;
  const [t, r, b, l] = inset;
  const cx = Math.round((boxW * l) / 100), cy = Math.round((boxH * t) / 100);
  const rw = boxW - cx - Math.round((boxW * r) / 100), rh = boxH - cy - Math.round((boxH * b) / 100);
  if (rw <= 0 || rh <= 0) return null;
  const px = boxX + cx, py = boxY + cy;
  if (px < 0 || py < 0 || px + rw > size.w || py + rh > size.h) return null;
  const parts = [boxVf];
  if (cx || cy || rw !== boxW || rh !== boxH) parts.push(`crop=${rw}:${rh}:${cx}:${cy}`);
  if (px || py || rw !== size.w || rh !== size.h) parts.push(`pad=${size.w}:${size.h}:${px}:${py}:color=black`);
  return parts.join(',');
}

/**
 * Expanded picture plan for Studio's direct exports: allows non-1:1 output scale, clips with `box` and percentage
 * `clip-path: inset(...)` over a black stage. Only intervals where exactly ONE video clip is on screen and no sound
 * clip is mixed on a video track with other sound-only clips are drawn directly; overlapping/multi-picture intervals,
 * fades' translucent parts, rotated or filtered clips become `browser: true` segments drawn by the page.
 */
export function expandedPicturePlan(html, stage, size, duration, fps) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > maxSeconds || !Number.isInteger(fps) || fps < 1) return null;
  const { doc, problems } = readFilmFile(html);
  if (!doc || problems.length || !Array.isArray(doc.tracks)) return null;
  for (const track of doc.tracks) if (Object.keys(track).some((key) => key !== 'clips')) return null;
  const kx = size.w / stage.w, ky = size.h / stage.h;
  if (!(kx > 0 && ky > 0) || Math.abs(kx - ky) / Math.max(kx, ky) > 0.01) return null; // allow even-rounded size (854×480), reject aspect crop
  const items = [];
  for (let ti = 0; ti < doc.tracks.length; ti++) {
    for (const clip of doc.tracks[ti].clips) {
      if (kindOf(clip) !== 'video') {
        // Sound clips are mixed from filmSound independently; only reject unknown picture kinds.
        if (kindOf(clip) !== 'sound') return null;
        continue;
      }
      const { src, at = 0, speed = 1 } = clip;
      const t0 = Array.isArray(clip.time) ? clip.time[0] : 0;
      const t1 = Array.isArray(clip.time) ? clip.time[1] : duration;
      if (![0.5, 1, 2, 3, 4].includes(speed) || typeof src !== 'string' || !src.toLowerCase().endsWith('.mp4')) return null;
      const fade = clipFade(clip);
      const fadeOnly = fade && clip.overrides?.length === 1 &&
        Object.keys(clip.overrides[0]).every((key) => ['fade', 'curve', 'manual'].includes(key));
      if (clip.overrides?.length && !fadeOnly) return null;
      if (Object.keys(clip).some((key) => !soundFields.has(key) && !['id', 'src', 'time', 'at', 'speed', 'box', 'style', 'overrides'].includes(key))) return null;
      if (src.split('/').some((s) => !s || s === '.' || s === '..')) return null;
      const a = Math.round(at * fps), b = a + Math.round(((t1 - t0) / speed) * fps);
      if (!(a >= 0 && b > a) || !Number.isFinite(t0) || !(t1 > t0)) return null;
      if (Math.abs(at * fps - a) >= 1e-4 || Math.abs(((t1 - t0) / speed) * fps - (b - a)) >= 1e-3) return null;
      const inset = insetClipPercents(clip.style);
      if (!inset) return null; // any other CSS style (filter, opacity, transform, radius…) stays on the browser
      const box = clip.box;
      if (box && (Object.keys(box).some((key) => !['x', 'y', 'w', 'h', 'r'].includes(key)) || Object.entries(box).some(([, v]) => !Number.isFinite(Number(v))))) return null;
      if (box && box.r != null && Number(box.r) !== 0) return null;
      const [rise, fall] = fittedFade(fade, (b - a) / fps) ?? [0, 0];
    items.push({ src, a, b, speed, offset: Math.round(t0 * fps) - a * speed, box: box ?? null, inset, rise: Math.round(rise * fps), fall: Math.round(fall * fps) });
    }
  }
  if (!items.length) return null;
  const cuts = new Set([0, Math.round(duration * fps)]);
  for (const it of items) { cuts.add(Math.max(0, it.a)); cuts.add(Math.min(Math.round(duration * fps), it.b)); cuts.add(Math.max(0, it.a + it.rise)); cuts.add(Math.min(Math.round(duration * fps), it.b - it.fall)); }
  const sorted = [...cuts].filter((c) => c >= 0 && c <= Math.round(duration * fps)).sort((x, y) => x - y);
  const layers = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i], b = sorted[i + 1];
    if (a === b) continue;
    const active = items.filter((it) => it.a <= a && it.b >= b);
    const markBrowser = () => {
      const last = layers.at(-1);
      if (last?.browser) last.b = b; else layers.push({ browser: true, a, b });
    };
    /* Gaps (black air), overlaps and translucent fade edges only cost the compositor the stretch they occupy; a gap
       draws solid black with no video decode, and neighbouring browser intervals merge so page count stays small. */
    if (active.length !== 1) { markBrowser(); continue; }
    const it = active[0];
    if (!(a >= it.a + it.rise && b <= it.b - it.fall)) { markBrowser(); continue; }
    // Merge with the previous segment when identical geometry and contiguous source offset.
    const prev = layers.at(-1);
    const off = it.offset;
    if (prev && !prev.browser && prev.src === it.src && prev.offset + (prev.b - prev.a) * (prev.speed ?? 1) === off && (prev.speed ?? 1) === it.speed &&
      JSON.stringify(prev.geomBase) === JSON.stringify({ box: it.box, inset: it.inset })) {
      prev.b = b;
      continue;
    }
    layers.push({ src: it.src, a, b, offset: off, ...(it.speed !== 1 ? { speed: it.speed } : {}), geomBase: { box: it.box, inset: it.inset } });
  }
  // Attach computed geometry once all merged (box inset stays in stage px so resize is exact).
  for (const seg of layers) {
    if (seg.browser) { delete seg.geomBase; continue; }
    const box = seg.geomBase.box, inset = seg.geomBase.inset;
    // pictureRect needs source aspect only when box.h is omitted; caller fills geom after probing.
    seg._geomArgs = { box, inset };
    delete seg.geomBase;
  }
  return layers.some((p) => !p.browser) ? layers : null;
}

export async function nativeSource(root, size, duration, fps, signal, from=0, to=Math.round(duration*fps), opts = null) {
  try {
    const doc = join(root,'film.html');
    if ((await stat(doc)).size > 2*1024*1024) return null;
    const html = await readFile(doc,'utf8');
    const expanded = !!opts?.stage;
    const plan = (expanded ? expandedPicturePlan(html, opts.stage, size, duration, fps) : picturePlan(html,size,duration,fps))?.filter(p=>p.a<to && p.b>from);
    if (!plan?.some(p=>!p.browser)) return null;
    const sources = new Map();
    for (const clip of plan) {
      if (signal?.aborted) return null;
      if (clip.browser) continue;
      if (!sources.has(clip.src)) sources.set(clip.src, expanded
        ? await probeFlexibleSource(root, clip.src, fps, signal, clip.speed ?? 1)
        : await probeSource(root,clip.src,size,fps,signal));
      const source = sources.get(clip.src);
      const needLast = Math.ceil((clip.b - clip.a) * (clip.speed ?? 1) + clip.offset);
      if (!source || source.frames < needLast) return null;
      clip.path = source.path;
      if (expanded) {
        const args = clip._geomArgs ?? { box: clip.box ?? null, inset: clip.inset ?? [0, 0, 0, 0] };
        const at = pictureRect('video', { w: source.w, h: source.h }, opts.stage, args.box ?? undefined);
        if (!(at.r === 0 && Number.isFinite(at.w) && at.w > 0 && Number.isFinite(at.h) && at.h > 0)) return null;
        const vf = pictureGeomFilter({ at, inset: args.inset, fit: args.fit ?? 'contain' }, opts.stage, size);
        if (!vf) return null;
        clip.geom = { vf };
      }
      delete clip._geomArgs;
    }
    return plan;
  } catch { return null; }
}

/** Source probe for the scaled/trimmed direct path: progressive 8-bit h264/hevc at the export fps, no rotation. */
async function probeFlexibleSource(root, src, fps, signal, speed = 1) {
  const path = await realpath(join(root, src));
  const rel = relative(await realpath(root), path);
  if (isAbsolute(rel) || rel.startsWith('..') || !(await stat(path)).isFile()) return null;
  const { stdout } = await run(ffmpegPrograms().ffprobe, [
    '-v', 'error', '-select_streams', 'v', '-show_streams', '-show_entries', 'format=duration',
    '-of', 'json', path,
  ], { windowsHide: true, timeout: 8000, maxBuffer: 4 << 20, signal });
  const { streams, format } = JSON.parse(stdout);
  if (!Array.isArray(streams) || streams.length !== 1) return null;
  const v = streams[0];
  if (!['h264', 'hevc'].includes(v.codec_name) || !['yuv420p'].includes(v.pix_fmt)) return null;
  if (!(v.width > 0 && v.height > 0) || (v.side_data_list ?? []).some((d) => Number(d.rotation ?? 0) !== 0)) return null;
  if (v.field_order && !['progressive', 'unknown'].includes(v.field_order)) return null;
  const rateNum = String(v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number);
  const rate = rateNum[0] / (rateNum[1] || 1);
  if (Math.abs(rate - fps) > 0.02) return null; // non-matching frame rates keep exact browser timing
  const dur = Number(v.duration) > 0 ? Number(v.duration) : Number(format?.duration);
  if (!(dur > 0)) return null;
  const frames = Math.floor(dur * fps + 0.05);
  return { path, w: v.width, h: v.height, frames };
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
  const seg = pictureSegment(plan,chunk);
  const {path,offset,speed=1} = seg;
  const first=chunk.a*speed+offset;
  const sample = speed===1 ? '' : (speed===0.5
    ? 'fps='+(fps*2)+':round=up,trim=start_frame='+(Number.isInteger(first)?0:1)
    : 'select=not(mod(n\\,'+speed+'))') + ',settb=1/'+fps+',setpts=N,';
  const count = chunk.b-chunk.a;
  const pix = seg.geom?.vf
    ? `${seg.geom.vf},${(format.pix.match(/scale=out_color_matrix=[^,]+,.*$/)?.[0]) ?? 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p'}`
    : format.pix;
  async function encode(cuda) {
    const input=cuda ? ['-hwaccel','cuda','-hwaccel_output_format','cuda'] : [];
    const filters=cuda && !seg.geom ? [] : ['-vf',sample+pix];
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
  return encodeWithDecoder(encode,!seg.geom && allowCuda && canKeepOnGpu(format,speed),signal);
}
