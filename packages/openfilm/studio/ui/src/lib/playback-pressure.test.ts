import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexLane} from './lane-index.ts';
import {playbackPressure} from './playback-pressure.ts';
import {readPreviewResolution,setPlaybackPressure,setPreviewDegraded,writePreviewResolution} from './preview-prefs.ts';

test('lane queries preserve overlaps, document order and offscreen edits',()=>{
  const all=Array.from({length:1800},(_,i)=>({id:String(i),startMs:(i*197)%10000,endMs:(i*197)%10000+(i%20)*35}));
  const query=indexLane(all);
  const pinned=new Set(['11','67','900','missing']);
  for(let from=-50;from<11000;from+=59){
    const expected=all.filter(c=>pinned.has(c.id)||(c.startMs<=from+150 && c.endMs>=from));
    assert.deepEqual(query(from,from+150,pinned),expected);
  }
  assert.deepEqual(query(Infinity,-Infinity,pinned),all.filter(c=>pinned.has(c.id)));
});
test('pressure ignores cached renders, downshifts on sustained lateness, recovers slowly',()=>{
  const p=playbackPressure();
  const slow=()=>p.sample(40,20,1000);
  assert.deepEqual([slow(),slow(),p.sample(40,20,1000,true),slow(),slow(),slow()],[0,0,0,0,0,1]);
  for(let i=0;i<9;i++)assert.equal(p.sample(60,0,1000),1);
  assert.equal(p.sample(60,0,1000),0);
  for(let i=0;i<12;i++)slow();
  assert.equal(slow(),2);
  p.reset();
  assert.equal(slow(),0);
});
test('manual quality wins and playback pressure never persists',()=>{
  setPreviewDegraded(false);setPlaybackPressure(0);
  assert.equal(readPreviewResolution(),1);
  setPlaybackPressure(1);assert.equal(readPreviewResolution(),0.5);
  setPreviewDegraded(true);assert.equal(readPreviewResolution(),0.25);
  setPlaybackPressure(0);assert.equal(readPreviewResolution(),0.5);
  writePreviewResolution(1);setPlaybackPressure(2);assert.equal(readPreviewResolution(),1);
});