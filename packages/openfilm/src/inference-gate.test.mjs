import test from 'node:test';
import assert from 'node:assert/strict';
import { allocation,createInferenceGate,inferenceEnv } from './inference-gate.mjs';
const fast = {cores:12,freeMb:16384,freeGpu:10};
test('reserve capacity under CPU, GPU or RAM pressure, honor explicit thread settings',()=>{
  assert.equal(inferenceEnv(12,{MKL_NUM_THREADS:'3'}).MKL_NUM_THREADS,'3');
  assert.equal(inferenceEnv(12,{}).OMP_NUM_THREADS,'5');
  for (const cap of [{cores:4},{freeGpu:2},{freeMb:2048},{low:true}])
    assert.equal(allocation('tts',{...fast,...cap}).ramMb,1);
});
test('a heavy job waits for both light tasks, cancellation never steals a permit',async()=>{
  const gate=createInferenceGate();
  const light=()=>gate.enter('tts',allocation('tts',fast));
  const a=await light(), b=await light();
  const abort=new AbortController();
  const stopped=gate.enter('video',allocation('video',fast),abort.signal);
  abort.abort();
  await assert.rejects(stopped,{name:'AbortError'});
  let started=false;
  const next=gate.enter('music',allocation('music',fast)).then(release=>{started=true;return release;});
  a(); a(); await Promise.resolve();
  assert.equal(started,false);
  b(); (await next)();
  (await light())();
});

test('export and AI share capacity with proxy jobs, cancellations and errors release it',async()=>{
  const gate=createInferenceGate();
  const stop=new AbortController();
  const work=await gate.enter('music',allocation('music',fast));
  const cancelled=gate.run('proxy',allocation('proxy',fast),stop.signal,async()=>assert.fail('cancelled task ran'));
  const exp=gate.enter('export',allocation('export',fast));
  assert.equal(gate.snapshot().queued.length,2);
  stop.abort();
  await assert.rejects(cancelled,{name:'AbortError'});
  work();
  const end=await exp;
  assert.equal(gate.snapshot().active[0].kind,'export');
  const next=gate.run('preview',allocation('preview',fast),new AbortController().signal,async()=>{throw Error('decode failed')});
  assert.equal(gate.snapshot().queued.length,1);
  end();
  await assert.rejects(next,/decode failed/);
  assert.equal(gate.snapshot().active.length,0);
});
