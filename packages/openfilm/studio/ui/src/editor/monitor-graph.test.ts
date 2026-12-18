import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitorPlan, sendTargets, busName, removeBus, type Channel, type Strip } from './monitor.ts';
import { MonitorGraph } from './monitor-graph.ts';
import { Dynamics } from './mix-dynamics.js';

const strip = (id:string, patch:Partial<Strip>={}):Strip => ({
  id, gainDb:0, pan:0, mute:false, solo:false, gainAutomation:[], panAutomation:[], ...patch,
});
const send = (busId:string,preFader=false) => ({busId,preFader,levelDb:-6});
const master = strip('master');

test('bus names are unique across sources, buses and master, references are removed together',()=>{
  const full=(id:string,sends:ReturnType<typeof send>[]=[]):Channel=>({
    ...strip(id),eq:[],compressor:null,gate:null,limiter:null,sends,
  });
  const draft={master,tracks:[full('Voice',[send('A'),send('B')])],buses:[full('A',[send('B')]),full('B')]};
  assert.equal(busName(draft,'  人声 1  '),'人声 1');
  for(const name of ['voice','b','Master','../test',' ']) assert.equal(busName(draft,name),null);
  removeBus(draft,'B');
  assert.deepEqual(draft.tracks[0].sends,[send('A')]);
  assert.deepEqual(draft.buses,[full('A')]);
});

test('only unique forward sends can be made, including when editing a bus',()=>{
  const buses = [strip('A'),strip('B'),strip('C')];
  assert.deepEqual(sendTargets(buses,'A',[send('B')]),[buses[2]]);
  assert.deepEqual(sendTargets(buses,'A',[send('B')],0),buses.slice(1));
  assert.deepEqual(sendTargets(buses,'C',[]),[]);
  const plan=monitorPlan({master,tracks:[],buses:[buses[0],strip('B',{sends:['A','B','C','C','missing'].map(id=>send(id))}),buses[2]]});
  assert.deepEqual(plan.sends('B',true),[send('C')]);
});

test('solo bus keeps its source audible and mute blocks even pre-fader sends',()=>{
  const source=strip('voice',{sends:[send('A',true)]});
  const buses=[strip('A',{solo:true}),strip('B')];
  const plan=monitorPlan({master,buses,tracks:[source,strip('B')]});
  assert.equal(plan.level('voice',0).gain,1);
  assert.equal(plan.level('B',0).gain,0);
  assert.equal(plan.level('B',0,true).gain,0);
  assert.equal(plan.level('A',0,true).gain,1);
  assert.deepEqual(monitorPlan({master,buses,tracks:[{...source,mute:true}]}).sends('voice'),[]);
});

// An in-memory graph records connections without creating an AudioContext or accessing devices.
class NodeStub {
  children=new Set<NodeStub>();
  value=1;
  gain=this;
  pan=this;
  frequency=this;
  Q=this;
  connect(n:NodeStub){this.children.add(n);}
  disconnect(n?:NodeStub){if(n) this.children.delete(n); else this.children.clear();}
  setTargetAtTime(value:number){this.value=value;}
}
test('live graph moves the same send across the fader without duplicating paths',()=>{
  const make=()=>new NodeStub();
  const ctx={createGain:make,createChannelSplitter:make,createChannelMerger:make,createBiquadFilter:make,currentTime:0,sampleRate:48000};
  const plan=(pre:boolean,buses=[strip('A')])=>monitorPlan({master,buses,tracks:[strip('s',{sends:[send('A',pre)]})]});
  const graph=new MonitorGraph(ctx as unknown as AudioContext,make() as unknown as AudioNode,plan(true),0);
  const input=graph.input('s',0) as unknown as NodeStub;
  const first=(node:NodeStub)=>[...node.children][0];
  assert.equal((input as unknown as GainNode).channelCountMode,'explicit');
  const tap=first(input), split=first(first(tap)), pan=first(first(split));
  assert.deepEqual([...split.children].map(side=>side.value),[1,1]);
  assert.equal(tap.children.size,2);
  assert.equal(pan.children.size,1);
  graph.sync(plan(false),10);
  graph.sync(plan(false),20);
  assert.equal(tap.children.size,1);
  assert.equal(pan.children.size,2);
  graph.sync(plan(false,[]),30);
  assert.equal(pan.children.size,1);
  graph.retain(new Set());
  assert.equal(input.children.size,0);
  graph.close();
});

test('stereo limiter preserves the channel ratio and enforces its ceiling',()=>{
  const dsp=new Dynamics(48000,{limiter:{ceilingDb:-6,releaseMs:80}});
  const out=[new Float32Array(3),new Float32Array(3)];
  dsp.render([[1,0.1,2],[-0.5,0.05,1]],out);
  assert.ok(out[0].every(v=>v<=10**(-6/20)+1e-6));
  assert.equal(out[1][0],-out[0][0]/2);
  assert.ok(out[0][1]>0 && out[0][1]<0.1);
});
test('gate attenuates quiet signals, compressor settles, bypass restores unity',()=>{
  const dsp=new Dynamics(48000,{gate:{thresholdDb:-30}});
  const block=new Float32Array(8192);
  const out=[new Float32Array(block.length)];
  dsp.render([block.fill(0.01)],out);
  assert.equal(out[0].at(-1),0);
  dsp.configure({compressor:{thresholdDb:-20,ratio:2,kneeDb:0,attackMs:1}});
  dsp.render([block.fill(1)],out);
  assert.ok(Math.abs(out[0][8191]-10**(-10/20))<1e-5);
  dsp.configure({});
  dsp.render([block],out);
  assert.equal(out[0][0],1);
});
