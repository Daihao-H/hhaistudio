// @ts-check
import { embedder } from '../../../src/library-semantic.mjs';
import { inferenceGate, allocation } from '../../../src/inference-gate.mjs';
import { createHash } from 'node:crypto';

// Reuse only the active model's passage vectors. No raw lines or queries are
// retained, and no vectors are written to a project or the user's settings.
/** @type {Map<string,Float32Array>} */
const passages=new Map();
/** @type {((text:string)=>Promise<Float32Array>)|undefined} */
let activeEncoder;
/** @type {NodeJS.Timeout|undefined} */
let expiry;
function expire() {
  passages.clear();
  activeEncoder=undefined;
}

/** Never send transcript text to the catalog search service.
 * @param {string} query @param {string[]} lines @param {AbortSignal} signal
 * @param {()=>Promise<(text:string)=>Promise<Float32Array>>} [load] */
export async function rankDialogue(query,lines,signal,load=embedder) {
  return inferenceGate.run('semantic',allocation('semantic'),signal,async()=>{
    const encode=await load();
    signal.throwIfAborted();
    if (activeEncoder!==encode) {
      passages.clear();
      activeEncoder=encode;
    }
    clearTimeout(expiry);
    expiry=setTimeout(expire,120_000);
    expiry.unref();
    const q=await encode('query: '+query.trim());
    signal.throwIfAborted();
    /** @type {Map<string,number>} */
    const scores=new Map();
    const result=[];
    for (const [index,line] of lines.entries()) {
      signal.throwIfAborted();
      const text=line.trim();
      if (!text) continue;
      let score=scores.get(text);
      if (score===undefined) {
        const key=createHash('sha256').update(text,'utf16le').digest('hex');
        const cached=activeEncoder===encode ? passages.get(key) : undefined;
        const v=cached ?? await encode('passage: '+text);
        signal.throwIfAborted();
        if (activeEncoder===encode) {
          passages.delete(key);
          if (passages.size>=512) {
            const oldest=passages.keys().next().value;
            if (oldest!==undefined) passages.delete(oldest);
          }
          passages.set(key,v);
        }
        score=v.reduce((sum,value,i)=>sum+value*q[i],0);
        scores.set(text,score);
      }
      result.push({index,score});
    }
    return result.sort((a,b)=>b.score-a.score || a.index-b.index);
  });
}
