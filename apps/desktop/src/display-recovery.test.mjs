import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { recoverBounds, watchDisplays } from './display-recovery.mjs';
const main = {id:1,workArea:{x:0,y:24,width:1280,height:696},scaleFactor:1.5};
const left = {id:2,workArea:{x:-1920,y:0,width:1920,height:1080},scaleFactor:1};
test('negative coordinates, mixed DPI, intentional spans, unplug and work area shrink',()=>{
  const a = {x:-1600,y:100,width:800,height:600};
  const b = {...a,x:-300};
  assert.equal(recoverBounds(a,[main,left],1),a);
  assert.equal(recoverBounds(b,[main,left],1),b);
  assert.deepEqual(recoverBounds(a,[main],1),{...a,x:240,y:72});
  assert.deepEqual(recoverBounds({x:-20,y:-30,width:1900,height:900},[main],1),main.workArea);
  assert.equal(recoverBounds(a,[],1),a);
});
test('coalesce resume and metrics events, defer maximized windows and clean up',async()=>{
  const screen=new EventEmitter(),power=new EventEmitter();
  screen.getAllDisplays=()=>[main];
  screen.getPrimaryDisplay=()=>main;
  let max=true;
  const moves=[];
  const frame=Object.assign(new EventEmitter(),{isDestroyed:()=>false,isMinimized:()=>false,
    isFullScreen:()=>false,isMaximized:()=>max,getBounds:()=>({x:2000,y:0,width:800,height:600}),setBounds:b=>moves.push(b)});
  const stop=watchDisplays(screen,power,()=>[null,frame],assert.fail,1);
  power.emit('resume'); screen.emit('display-removed');
  await wait(20);
  assert.equal(moves.length,0);
  max=false; frame.emit('unmaximize'); screen.emit('display-metrics-changed');
  await wait(20);
  assert.deepEqual(moves,[{x:240,y:72,width:800,height:600}]);
  stop();
  assert.equal(power.listenerCount('resume'),0);
  assert.equal(screen.listenerCount('display-removed'),0);
  assert.equal(frame.listenerCount('restore'),0);
});
