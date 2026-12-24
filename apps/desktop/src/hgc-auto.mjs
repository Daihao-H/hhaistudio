import { Worker, parentPort, workerData } from 'node:worker_threads';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { saveHgc, metadataFiles, inspectHgc } from './hgc.mjs';

export const projectFiles = {
  async seed(root) {
    if (await lstat(join(root,'Project.hgc')).catch(e => { if (e.code !== 'ENOENT') throw e; }))
      throw Error('Project.hgc already exists');
    return saveHgc(root);
  },
  async freshCopy(root) {
    const file = join(root,'Project.hgc');
    const info = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
    if (!info) return false;
    if (!info.isFile() || (await inspectHgc(file)).portable) throw Error('请先打开或恢复有效的工作工程再复制');
    return true;
  }
};

// Fixed window from the first edit so continuous edits cannot defer saving forever.
export function checkpointQueue(save = autoVersions(true), delay = 1500) {
  const pending = new Set();
  let timer;
  let running;
  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (running) return running;
    if (!pending.size) return;
    running = (async () => {
      const errors = [];
      while (pending.size) {
        const batch = [...pending];
        pending.clear();
        try { await save(batch); }
        catch (error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors,'HGC checkpoint failed');
    })();
    try { await running; }
    finally { running = undefined; }
  }
  function changed(root) {
    pending.add(root);
    timer ??= setTimeout(() => flush().catch(e => console.error('HGC checkpoint',e)),delay);
    timer.unref();
  }
  return {changed,flush};
}

/** Only stat open projects. Hash and persist changed snapshots outside Electron's main loop. */
export function autoVersions(rapid = false) {
  const stamps = new Map();
  let busy = false;
  return async (roots) => {
    if (busy) return;
    busy = true;
    try {
      const changed = [];
      for (const root of stamps.keys()) if (!roots.includes(root)) stamps.delete(root);
      for (const root of new Set(roots)) {
        const file = join(root,'Project.hgc');
        const info = await lstat(file).catch(e=>{ if(e.code !== 'ENOENT') throw e; });
        if (!info?.isFile()) { stamps.delete(root); continue; }
        const state = [info.ino,info.birthtimeMs];
        const previous=stamps.get(root);
        // Workers discover timeline references. The UI thread only stats their paths.
        const names=new Set([...await metadataFiles(root),'parts']);
        for (const part of previous?.watch ?? []) {
          const path=[];
          for (const segment of part.split('/')) {
            path.push(segment);
            names.add(path.join('/'));
          }
        }
        const blocked=new Set();
        for (const name of names) {
          const parent=name.slice(0,name.lastIndexOf('/'));
          if (name.startsWith('parts/') && blocked.has(parent)) { blocked.add(name); continue; }
          state.push(name);
          const s = await lstat(join(root,name),{bigint:true}).catch(e=>{ if(e.code !== 'ENOENT') throw e; });
          if (!s?.isDirectory()) blocked.add(name);
          state.push(s ? [s.ino,s.size,s.mtimeNs,s.ctimeNs].join('/') : '-');
        }
        const stamp = state.join('|');
        if (previous?.stamp !== stamp) changed.push({root,stamp});
      }
      if (!changed.length) return;
      await new Promise((resolve,reject)=>{
        const worker = new Worker(new URL(import.meta.url), {workerData:{hgcAuto:changed,rapid},execArgv:[]});
        const errors = [];
        worker.on('message',({root,stamp,error,watch})=>{
          if (error) errors.push(error);
          else stamps.set(root,{stamp,watch});
        });
        worker.on('error',reject);
        worker.on('exit',code=>{
          if (code || errors.length) reject(Error(errors.join('\n') || 'HGC worker stopped'));
          else resolve(undefined);
        });
      });
    } finally { busy = false; }
  };
}

if (parentPort && workerData?.hgcAuto) {
  for (const item of workerData.hgcAuto) {
    try {
      const watch=new Set();
      await saveHgc(item.root,true,workerData.rapid,{watch});
      parentPort.postMessage({...item,watch});
    } catch(e) { parentPort.postMessage({...item,error:String(e)}); }
  }
}
