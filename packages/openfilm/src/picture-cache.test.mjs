import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pictureCache} from './picture-cache.mjs';

test('parallel workers share one source read and damaged cache leaves a clean output slot',async()=>{
  const root=await mkdtemp(join(tmpdir(),'picture-parallel-'));
  const path=join(root,'input.mp4');
  await writeFile(path,'sample');
  let reads=0;
  const cache=await pictureCache(root,{video:[],pix:'test'},30,undefined,128,process.execPath,async()=>{
    reads++;
    await new Promise(resolve=>setTimeout(resolve,25));
    return 'content';
  });
  const lookup=i=>cache({path,offset:0},{a:0,b:30},join(root,i+'.mp4'));
  const results=await Promise.all(Array.from({length:12},(_,i)=>lookup(i)));
  assert.equal(reads,1);
  assert.ok(results.every(r=>r.hit===false));
  await writeFile(join(root,'0.mp4'),'correct');
  await results[0].publish();
  const dir=join(root,'.film','cache','native-v1');
  await writeFile(join(dir,(await readdir(dir))[0]),'damaged');
  const retry=await lookup(1);
  assert.equal(retry.hit,false);
  await writeFile(join(root,'1.mp4'),'correct',{flag:'wx'});
  await retry.publish();
  assert.equal((await lookup(2)).hit,true);
  await writeFile(path,'replacement');
  assert.equal(await lookup(3),null);
});

test('picture cache uses source bytes, source frame interval, rate and encoding settings',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hgc-chunks-'));
  const path=join(root,'source.mp4');
  const clip={path,offset:30};
  const format={video:['-c:v','libx264'],pix:'test'};
  const open=(f=format,rate=30)=>pictureCache(root,f,rate,undefined,12,process.execPath);
  await writeFile(path,'AAAA');
  const chunk={a:0,b:30};
  const out=join(root,'draw.mp4');
  const cold=await (await open())(clip,chunk,out);
  assert.equal(cold.hit,false);
  await writeFile(out,'12345678');
  await cold.publish();
  const copy=join(root,'copy.mp4');
  const same=await (await open())({...clip,offset:0},{a:30,b:60},copy);
  assert.equal(same.hit,true);
  for (const speed of [0.5,2,3,4]) {
    assert.equal((await (await open())({...clip,speed},chunk,out)).hit,false);
  }
  assert.equal(await readFile(copy,'utf8'),'12345678');
  for (const cache of [await open(format,24),await open({...format,pix:'other'}),await open({...format,video:['-c:v','libx265']})]) {
    assert.equal((await cache(clip,chunk,out)).hit,false);
  }
  assert.equal((await (await open())(clip,{a:0,b:29},out)).hit,false);
  await writeFile(path,'BBBB');
  const replaced=await (await open())(clip,chunk,out);
  assert.equal(replaced.hit,false);
  await writeFile(out,'abcdefgh');
  await replaced.publish();
  assert.equal((await readdir(join(root,'.film','cache','native-v1'))).length,1);
  assert.equal((await (await open())(clip,chunk,join(root,'restored.mp4'))).hit,true);
});
