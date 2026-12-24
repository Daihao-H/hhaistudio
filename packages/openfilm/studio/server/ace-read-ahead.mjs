// @ts-check
import { freemem } from 'node:os';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';

const GiB=1024**3;
const weights=['lm/model.safetensors','dit/weights.safetensors','decoder/weights.safetensors'];
/** @type {Map<string,ReturnType<typeof readWeights>>} */
const pending=new Map();

/** Read into the OS page cache with one reusable buffer. Never write a weight
 * or keep a second copy in JS. The caller can stop when the engine is ready.
 * @param {string} root
 * @param {{signal?:AbortSignal,available?:()=>number}} [options] */
export function readAheadAce(root,options={}) {
  const existing=pending.get(root);
  if (existing) return existing;
  const job=readWeights(root,options).finally(()=>pending.delete(root));
  pending.set(root,job);
  return job;
}

/** @param {string} root @param {{signal?:AbortSignal,available?:()=>number}} options */
async function readWeights(root,{signal,available=freemem}) {
  let bytes=0;
  const start=performance.now();
  const result=(/** @type {string} */ reason)=>({bytes,ms:performance.now()-start,reason});
  const files=[];
  let total=0;
  for (const rel of weights) {
    if (signal?.aborted) return result('cancelled');
    const file=join(root,rel);
    const folder=await lstat(join(root,rel.split('/')[0])).catch(()=>null);
    if (!folder?.isDirectory()) return result('unavailable');
    const stat=await lstat(file).catch(()=>null);
    if (!stat?.isFile() || !stat.size) return result('unavailable');
    files.push({file,size:stat.size});
    total+=stat.size;
  }
  if (total>16*GiB || available()<total+8*GiB) return result('memory');
  const buffer=Buffer.allocUnsafe(2*1024*1024);
  for (const {file,size} of files) {
    const handle=await open(file,'r');
    try {
      let left=size;
      while (left) {
        if (signal?.aborted) return result('cancelled');
        if (available()<8*GiB) return result('memory');
        const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,left),null);
        if (!bytesRead) return result('changed');
        bytes+=bytesRead;
        left-=bytesRead;
      }
    } finally { await handle.close(); }
  }
  return result('complete');
}
