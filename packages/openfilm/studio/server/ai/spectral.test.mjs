import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spectral } from './spectral.mjs';
import { ffmpegPrograms } from '../../../src/ffmpeg-bin.mjs';
test('spectral edit attenuates only selected time and frequency with compensated latency',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'hh-spectrum-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const input=join(dir,'tone.wav');
  execFileSync(ffmpegPrograms().ffmpeg,['-v','error','-f','lavfi','-i','aevalsrc=0.25*sin(2*PI*1000*t)+0.25*sin(2*PI*5000*t):s=48000:d=2',input]);
  const run=band=>spectral(input,0,2,band,new AbortController().signal);
  assert.equal((await run(null)).toString('ascii',1,4),'PNG');
  await assert.rejects(run([0,1,500,25000,-6]),RangeError);
  const wav=await run([0.5,1.5,750,1250,-40]);
  const off=wav.indexOf('data')+8;
  assert.equal(wav.length-off,2*48000*4);
  function level(at,hz){
    let sum=0;
    for(let i=0;i<4800;i++) sum+=wav.readInt16LE(off+4*(at*48000+i))*Math.sin(2*Math.PI*i*hz/48000);
    return sum/2400;
  }
  assert.ok(level(0.1,1000)>5000);
  assert.ok(Math.abs(level(1,1000))<150);
  assert.ok(level(1,5000)>5000);
  assert.ok(level(1.8,1000)>5000);
});
