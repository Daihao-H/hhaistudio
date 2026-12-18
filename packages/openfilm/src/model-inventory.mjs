// @ts-check
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';

/** Cache only metadata about the last scan, never weight data.
 * @type {Map<string,{stamp:string,value:string}>} */
let previous = new Map();

/** @param {string} file @param {number} size */
async function sample(file,size) {
  const handle = await open(file,'r');
  try {
    const buf = Buffer.alloc(Math.min(4096,size));
    const hash = createHash('sha256');
    for (const offset of new Set([0, Math.floor((size-buf.length)/2), size-buf.length])) {
      const {bytesRead} = await handle.read(buf,0,buf.length,offset);
      if (bytesRead !== buf.length) return '';
      hash.update(buf);
    }
    return hash.digest('hex');
  } finally { await handle.close(); }
}

/** Only compare equal-size candidates. A match is advisory, never an identity for loading.
 * @param {{path:string,relPath:string,size:number,stamp:string}[]} files @param {AbortSignal} [signal] */
export async function duplicateHints(files, signal) {
  const sizes = new Map();
  for (const f of files) sizes.set(f.size,(sizes.get(f.size) ?? 0)+1);
  const next = new Map();
  /** @type {Map<string,string[]>} */
  const groups = new Map();
  let reused = 0, unreadable = 0;
  for (const f of files) {
    signal?.throwIfAborted();
    if (!f.size || sizes.get(f.size)<2) continue;
    const old = previous.get(f.path);
    const cached = old?.stamp === f.stamp;
    const value = cached ? old.value : await sample(f.path,f.size).catch(()=>'');
    if (!value) { unreadable++; continue; }
    if (cached) reused++;
    next.set(f.path,{stamp:f.stamp,value});
    const key = f.size + ':' + value;
    const paths = groups.get(key) ?? [];
    paths.push(f.relPath);
    groups.set(key,paths);
  }
  signal?.throwIfAborted();
  previous = next;
  return {duplicates:[...groups.values()].filter(paths=>paths.length>1),reused,unreadable};
}

/** Read bounded local configuration as data only. @param {string} file */
export async function architecture(file) {
  const handle = await open(file,'r');
  try {
    const buf = Buffer.alloc(65537);
    const {bytesRead} = await handle.read(buf,0,buf.length,0);
    if (bytesRead === buf.length) return '';
    const config = JSON.parse(buf.toString('utf8',0,bytesRead));
    const name = config?.model_type ?? config?._class_name ?? config?.architectures?.[0];
    return typeof name === 'string' && /^[a-zA-Z0-9_.-]{1,96}$/.test(name) ? name : '';
  } finally { await handle.close(); }
}
