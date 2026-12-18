import { monitorPlan } from './monitor.ts';

type Plan = ReturnType<typeof monitorPlan>;
type Route = { tap:AudioNode; gain:GainNode; destination:GainNode };
type Nodes = {
  id:string|null; bus:boolean;
  input:GainNode; filters:BiquadFilterNode[]; dynamics?:AudioWorkletNode;
  params?:string; pre:GainNode; gain:GainNode; split:ChannelSplitterNode; left:GainNode; right:GainNode; pan:ChannelMergerNode;
  sends:Map<string,Route>;
};

function release(nodes: Nodes) {
  for (const route of nodes.sends.values()) route.gain.disconnect();
  for (const node of [nodes.input,...nodes.filters,nodes.dynamics,nodes.pre,nodes.gain,nodes.split,nodes.left,nodes.right,nodes.pan]) node?.disconnect();
  nodes.dynamics?.port.close();
}

function smooth(param: AudioParam,value:number,now:number,initial=false) {
  if (initial) param.value = value;
  else param.setTargetAtTime(value,now,0.008);
}

/** One graph per playback context. Source inputs remain connected across mixer edits. */
export class MonitorGraph {
  private tracks = new Map<string,Nodes>();
  private buses = new Map<string,Nodes>();
  private master: Nodes;
  private ctx: AudioContext;
  private plan: Plan;
  private state: 'idle'|'loading'|'ready'|'failed'|'closed' = 'idle';
  private time = 0;

  constructor(ctx:AudioContext, output:AudioNode, plan:Plan, ms:number) {
    this.ctx = ctx;
    this.plan = plan;
    this.master = this.make(null,false,output);
    this.sync(plan,ms,true);
  }
  private make(id:string|null,bus:boolean,out:AudioNode):Nodes {
    const input=this.ctx.createGain(), pre=this.ctx.createGain(), gain=this.ctx.createGain();
    // The exporter duplicates mono to both sides before inserts. An implicit mono
    // input to StereoPannerNode otherwise drops 3 dB when dynamics are bypassed.
    input.channelCount=2;
    input.channelCountMode='explicit';
    input.channelInterpretation='speakers';
    const split=this.ctx.createChannelSplitter(2), pan=this.ctx.createChannelMerger(2);
    const left=this.ctx.createGain(), right=this.ctx.createGain();
    input.connect(pre);
    pre.connect(gain);
    gain.connect(split);
    split.connect(left,0);
    split.connect(right,1);
    left.connect(pan,0,0);
    right.connect(pan,0,1);
    pan.connect(out);
    return {id,bus,input,pre,gain,split,left,right,pan,filters:[],sends:new Map()};
  }
  input(id:string,ms:number) {
    let nodes = this.tracks.get(id);
    if (!nodes) {
      nodes = this.make(id,false,this.master.input);
      this.tracks.set(id,nodes);
      this.configure(nodes,ms,true);
    }
    return nodes.input;
  }
  retain(active:Set<string>) {
    for (const [id,nodes] of this.tracks) if (!active.has(id)) {
      release(nodes);
      this.tracks.delete(id);
    }
  }
  private loadDynamics() {
    if (this.state !== 'idle') return;
    this.state = 'loading';
    void Promise.resolve().then(() => this.ctx.audioWorklet.addModule(
      new URL('./mix-dynamics.js?no-inline',import.meta.url)
    )).then(() => {
      if (this.state === 'closed') return;
      this.state = 'ready';
      this.sync(this.plan,this.time);
    }).catch(error => {
      if (this.state === 'closed') return;
      this.state = 'failed';
      console.warn('Mixer dynamics unavailable',error);
      window.dispatchEvent(new Event('hhai-mix-dynamics-unavailable'));
    });
  }
  private configure(nodes:Nodes,ms:number,initial:boolean) {
    const {id,bus,input,pre,pan} = nodes;
    const c = this.plan.get(id,bus);
    const bands = c?.eq ?? [];
    const params = { compressor:c?.compressor, gate:c?.gate, limiter:c?.limiter };
    const enabled = !!(params.compressor || params.gate || params.limiter);
    if (enabled) this.loadDynamics();
    const useDynamics = enabled && this.state === 'ready';
    const ctx = this.ctx;
    // Rewire only on insert/remove. Fader moves keep filters and detector state.
    if (bands.length !== nodes.filters.length || useDynamics !== !!nodes.dynamics) {
      input.disconnect();
      for (const filter of nodes.filters) filter.disconnect();
      nodes.dynamics?.disconnect();
      nodes.filters = bands.map((_,i) => nodes.filters[i] ?? ctx.createBiquadFilter());
      let tail: AudioNode = input;
      for (const filter of nodes.filters) { tail.connect(filter); tail=filter; }
      if (useDynamics) {
        nodes.dynamics ??= new AudioWorkletNode(ctx,'hhai-strip-dynamics',{
          outputChannelCount:[2],channelCount:2,channelCountMode:'explicit',processorOptions:params,
        });
        tail.connect(nodes.dynamics);
        tail=nodes.dynamics;
      } else {
        nodes.dynamics?.port.close();
        nodes.dynamics=undefined;
        nodes.params=undefined;
      }
      tail.connect(pre);
    }
    bands.forEach((band,i) => {
      const f = nodes.filters[i];
      f.type = band.type;
      f.frequency.value = Math.min(ctx.sampleRate/2-1,Math.max(10,band.freq));
      const q = Math.min(100,Math.max(0.01,band.q));
      f.Q.value = band.type==='highpass'||band.type==='lowpass' ? 20*Math.log10(q) : q;
      f.gain.value = Math.min(24,Math.max(-24,band.gainDb));
    });
    if (nodes.dynamics) {
      const key=JSON.stringify(params);
      if (key !== nodes.params) nodes.dynamics.port.postMessage(params);
      nodes.params=key;
    }
    const sends = new Map(this.plan.sends(id,bus).map(send=>[send.busId,send]));
    for (const [key,route] of nodes.sends) {
      const send = sends.get(key);
      if (!send || route.tap !== (send.preFader ? pre : pan) || route.destination !== this.buses.get(key)?.input) {
        route.tap.disconnect(route.gain);
        route.gain.disconnect();
        nodes.sends.delete(key);
      }
    }
    for (const [key,send] of sends) {
      const destination = this.buses.get(key)?.input;
      if (!destination) continue;
      let route = nodes.sends.get(key);
      if (!route) {
        route={tap:send.preFader ? pre : pan,gain:ctx.createGain(),destination};
        route.gain.gain.value=0;
        route.tap.connect(route.gain);
        route.gain.connect(destination);
        nodes.sends.set(key,route);
      }
      smooth(route.gain.gain,10**(Math.min(24,send.levelDb)/20),ctx.currentTime,initial);
    }
    this.level(nodes,ms,initial);
  }
  private level(nodes:Nodes,ms:number,initial=false) {
    const level=this.plan.level(nodes.id,ms,nodes.bus);
    smooth(nodes.gain.gain,level.gain,this.ctx.currentTime,initial);
    // Match audio-mix.mjs faderStage: static centre passes through unchanged.
    const centre=level.pan===0 && !this.plan.get(nodes.id,nodes.bus)?.panAutomation.length;
    const angle=(level.pan+1)*Math.PI/4;
    smooth(nodes.left.gain,centre ? 1 : Math.cos(angle),this.ctx.currentTime,initial);
    smooth(nodes.right.gain,centre ? 1 : Math.sin(angle),this.ctx.currentTime,initial);
  }
  sync(plan:Plan,ms:number,initial=false) {
    this.time=ms;
    this.plan=plan;
    for (const [id,nodes] of this.buses) if (!plan.returns.has(id)) {
      release(nodes);
      this.buses.delete(id);
    }
    for (const id of plan.returns.keys()) if (!this.buses.has(id)) {
      this.buses.set(id,this.make(id,true,this.master.input));
    }
    this.configure(this.master,ms,initial);
    for (const nodes of this.buses.values()) this.configure(nodes,ms,initial);
    for (const nodes of this.tracks.values()) this.configure(nodes,ms,initial);
  }
  tick(ms:number) {
    this.time=ms;
    if (!this.plan.moving) return;
    this.level(this.master,ms);
    for (const nodes of this.buses.values()) this.level(nodes,ms);
    for (const nodes of this.tracks.values()) this.level(nodes,ms);
  }
  close() {
    this.state='closed';
    release(this.master);
    for (const nodes of this.buses.values()) release(nodes);
    for (const nodes of this.tracks.values()) release(nodes);
    this.buses.clear();
    this.tracks.clear();
  }
}
