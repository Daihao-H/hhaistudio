import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankDialogue} from './dialogue-search.mjs';
test('identical passages share inference and keep timeline order', async()=>{
  let calls=0;
  const load=async()=>async text=>{calls++;return Float32Array.of(text.endsWith('x')?1:0,0)};
  const hits=await rankDialogue('x',['y','x','','x'],new AbortController().signal,load);
  assert.deepEqual(hits.map(h=>h.index),[1,3,0]);
  assert.equal(calls,3);
  await assert.rejects(rankDialogue('x',['x'],AbortSignal.abort(),load),{name:'AbortError'});
});
test('bundled multilingual E5 ranks a paraphrase above unrelated dialogue',{skip:!process.env.HHAI_TEST_E5},async()=>{
  const hits=await rankDialogue('去哪里坐飞机',['今天晚餐吃什么','出发前我们需要赶到机场','这件衣服很好看'],new AbortController().signal);
  assert.equal(hits[0].index,1);
});
test('dialogue searches reuse unchanged passages only and invalidate on model change',async()=>{
  const calls=[];
  const make=()=>async text=>{ calls.push(text); return Float32Array.of(1,0); };
  const model=make();
  const signal=new AbortController().signal;
  await rankDialogue('a',['one','two'],signal,async()=>model);
  calls.length=0;
  await rankDialogue('b',['two','new','one'],signal,async()=>model);
  assert.deepEqual(calls,['query: b','passage: new']);
  calls.length=0;
  await rankDialogue('b',['two'],signal,async()=>make());
  assert.deepEqual(calls,['query: b','passage: two']);
});
