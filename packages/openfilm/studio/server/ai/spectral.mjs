// @ts-check
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ffmpegPrograms } from '../../../src/ffmpeg-bin.mjs';
const run=promisify(execFile);
/** @param {string} input @param {number} start @param {number} duration
 * @param {number[] | null} band @param {AbortSignal} signal */
export async function spectral(input,start,duration,band,signal){
  if(!Number.isFinite(start)||start<0||!Number.isFinite(duration)||duration<=0||duration>30)
    throw new RangeError('Invalid spectral window');
  const n=Math.round(duration*48000);
  const base='aresample=48000,atrim=end_sample='+n+',asetpts=N/SR/TB';
  let args;
  if(band===null){
    args=['-filter_complex','[0:a:0]'+base+',showspectrumpic=s=640x256:legend=0:scale=log:color=intensity[o]',
      '-map','[o]','-frames:v','1','-c:v','png','-f','image2pipe'];
  }else{
    if(!Array.isArray(band)||band.length!==5||!band.every(Number.isFinite)) throw new RangeError('Invalid selection');
    const [from,to,low,high,db]=band;
    if(from<0||to<=from||to>duration||low<0||high<=low||high>24000||db>0||db< -90)
      throw new RangeError('Invalid selection');
    const gain='if(between(b*sr/(2*nb),'+low+','+high+')*between(pts,'+Math.round(from*48000)+','+Math.round(to*48000)+'),'+(10**(db/20)).toFixed(8)+',1)';
    // Hann, 75% overlap: drain and compensate three hops before writing PCM.
    const fft="afftfilt=real='re*"+gain+"':imag='im*"+gain+"':win_size=2048:overlap=0.75";
    args=['-map','0:a:0','-af',base+',apad=pad_len=1536,'+fft+',atrim=start_sample=1536:end_sample='+(n+1536)+',asetpts=N/SR/TB','-ac','2','-c:a','pcm_s16le','-f','wav'];
  }
  const {stdout}=await run(ffmpegPrograms().ffmpeg,['-v','error','-nostdin','-ss',String(start),'-t',String(duration),'-i',input,...args,'pipe:1'],
    {encoding:'buffer',windowsHide:true,maxBuffer:8*1024*1024,timeout:45000,signal});
  if(!stdout.length) throw new Error('No audio');
  if(band!==null){
    const data=stdout.indexOf('data');
    if(data<12) throw new Error('Invalid WAV');
    stdout.writeUInt32LE(stdout.length-8,4);
    stdout.writeUInt32LE(stdout.length-data-8,data+4);
  }
  return stdout;
}
