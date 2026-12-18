// @ts-check
import { embedder } from '../../../src/library-semantic.mjs';
import { inferenceGate, allocation } from '../../../src/inference-gate.mjs';

/** Only cache vectors for this request. Never send transcript text to the catalog search service.
 * @param {string} query @param {string[]} lines @param {AbortSignal} signal
 * @param {()=>Promise<(text:string)=>Promise<Float32Array>>} [load] */
export async function rankDialogue(query,lines,signal,load=embedder) {
  return inferenceGate.run('semantic',allocation('semantic'),signal,async()=>{
    const encode=await load();
    const q=await encode('query: '+query.trim());
    /** @type {Map<string,number>} */
    const scores=new Map();
    const result=[];
    for (const [index,line] of lines.entries()) {
      signal.throwIfAborted();
      const text=line.trim();
      if (!text) continue;
      let score=scores.get(text);
      if (score===undefined) {
        const v=await encode('passage: '+text);
        score=v.reduce((sum,value,i)=>sum+value*q[i],0);
        scores.set(text,score);
      }
      result.push({index,score});
    }
    return result.sort((a,b)=>b.score-a.score || a.index-b.index);
  });
}
