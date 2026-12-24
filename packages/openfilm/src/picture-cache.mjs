import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, rename, stat, statfs, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { encodingProgram } from './encoders.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';

const MB = 1024 * 1024;
const pattern = /^([a-f0-9]{64})-([a-f0-9]{64})\.mp4$/;
async function digest(path, signal) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path,{signal})) hash.update(part);
  return hash.digest('hex');
}
async function stamp(path) {
  const s = await stat(path,{bigint:true});
  return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join('/');
}

// One index per export. Cache only video: final audio, loudness and mux always run.
export async function pictureCache(root, format, fps, signal, budget = 512*MB, bin = encodingProgram(format.video,ffmpegPrograms().ffmpeg), sourceDigest = digest) {
  if (process.env.HHAI_PICTURE_CACHE === '0') return null;
  const runtime = [bin,await stamp(bin)];
  let dir = root;
  for (const segment of ['.film','cache','native-v1']) {
    dir = join(dir,segment);
    try { await mkdir(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (!(await lstat(dir)).isDirectory()) return null;
  }
  const entries = new Map(), sources = new Map();
  let bytes = 0;
  for (const name of await readdir(dir)) {
    const match = pattern.exec(name);
    if (!match) continue;
    const file = join(dir,name);
    const s = await lstat(file).catch(()=>null);
    if (!s?.isFile() || s.nlink !== 1) continue;
    entries.set(match[1],{file,hash:match[2],size:s.size,time:s.mtimeMs});
    bytes += s.size;
  }
  return async (clip,chunk,output) => {
    const path = clip.path;
    const before = await stamp(path);
    if (!sources.has(path)) {
      // Publish the pending read before yielding so workers share one stream.
      sources.set(path,(async()=>{
        if ((await stat(path)).size > 512*MB) return null;
        const hash=await sourceDigest(path,signal);
        return await stamp(path)===before ? {stamp:before,hash} : null;
      })());
    }
    const source = await sources.get(path);
    if (!source || source.stamp !== before) return null;
    const key = createHash('sha256').update(JSON.stringify([
      2,runtime,source.hash,chunk.a*(clip.speed??1)+clip.offset,chunk.b-chunk.a,clip.speed??1,fps,format.video,format.pix
    ])).digest('hex');
    const old = entries.get(key);
    if (old && (await lstat(old.file).catch(()=>null))?.isFile()) {
      await copyFile(old.file,output,constants.COPYFILE_EXCL);
      let verified=false;
      try {
        verified=await digest(output,signal) === old.hash && await stamp(path) === before;
        if (verified) {
          old.time = Date.now();
          return {hit:true};
        }
      } finally {
        // COPYFILE_EXCL above guarantees we only discard our own bad copy.
        if (!verified) await unlink(output);
      }
    }
    return {hit:false, async publish() {
      const size = (await stat(output)).size;
      if (!size || size > budget || signal?.aborted || await stamp(path) !== before) return;
      const space = await statfs(dir);
      if (space.bavail*space.bsize < size + 1024*MB) return;
      const hash = await digest(output,signal);
      const file = join(dir,key+'-'+hash+'.mp4');
      const temp = join(dir,randomUUID()+'.tmp');
      try {
        await copyFile(output,temp,constants.COPYFILE_EXCL);
        await rename(temp,file);
      } finally { await unlink(temp).catch(()=>{}); }
      const previous=entries.get(key);
      if (previous) bytes -= previous.size;
      entries.set(key,{file,hash,size,time:Date.now()});
      bytes += size;
      for (const [k,item] of [...entries].sort((a,b)=>a[1].time-b[1].time)) {
        if (bytes <= budget) break;
        await unlink(item.file);
        entries.delete(k);
        bytes -= item.size;
      }
    }};
  };
}
