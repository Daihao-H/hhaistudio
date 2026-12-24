import {Worker,parentPort,workerData} from 'node:worker_threads';
import {exportPortable,inspectHgc,restoreHgc} from './hgc.mjs';

export function portableJob(action,path,target) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{action,path,target},execArgv:[]});
    let result;
    worker.once('message',value=>{result=value;});
    worker.once('error',reject);
    worker.once('exit',code=>code || !result ? reject(Error('便携工程处理失败')) : resolve(result));
  });
}
if (parentPort && workerData?.action) {
  const {action,path,target}=workerData;
  if (action==='export') parentPort.postMessage(await exportPortable(path,target));
  else if (action==='open') {
    const info=await inspectHgc(path);
    if (!info.portable) throw Error('便携工程标识缺失');
    parentPort.postMessage(await restoreHgc(path,info.revision,info.digest,undefined,target));
  }
}
