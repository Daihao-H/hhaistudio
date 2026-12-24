import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readAheadAce} from './ace-read-ahead.mjs';

test('shared read-ahead checks memory, cancellation and every component before reading',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ace-read-'));
  const ample=()=>32*1024**3;
  assert.equal((await readAheadAce(root,{available:ample})).reason,'unavailable');
  const bytes=Buffer.alloc(2*1024**2+1,13);
  for(const name of ['lm','dit','decoder']){
    await mkdir(join(root,name));
    await writeFile(join(root,name,name==='lm'?'model.safetensors':'weights.safetensors'),bytes);
  }
  assert.equal((await readAheadAce(root,{available:()=>0})).reason,'memory');
  const control=new AbortController();
  let checks=0;
  const cut=await readAheadAce(root,{signal:control.signal,available:()=>{
    if (++checks===2) control.abort();
    return ample();
  }});
  assert.equal(cut.reason,'cancelled');
  assert.ok(cut.bytes<bytes.length);
  const job=readAheadAce(root,{available:ample});
  assert.equal(job,readAheadAce(root,{available:ample}));
  const result=await job;
  assert.equal(result.reason,'complete');
  assert.equal(result.bytes,bytes.length*3);
  assert.ok(bytes.equals(await readFile(join(root,'lm','model.safetensors'))));
});
