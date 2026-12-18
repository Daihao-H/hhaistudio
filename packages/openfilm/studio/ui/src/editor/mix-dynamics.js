// Shared by the AudioWorklet and pure numeric tests. Stereo-linked detectors keep
// the stereo image fixed. No array allocation or IPC in the sample loop.
const bound = (n, min, max, fallback) => Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
const linear = db => 10 ** (db / 20);
export class Dynamics {
  constructor(rate, params) {
    this.rate = rate;
    this.reduction = 1;
    this.open = 0;
    this.limit = 1;
    this.configure(params);
  }
  configure({compressor:c, gate:g, limiter:l}) {
    const coefficient = ms => 1 - Math.exp(-1000 / (ms * this.rate));
    this.compressor = c && {
      threshold: bound(c.thresholdDb,-96,0,-18),
      slope: 1 / bound(c.ratio,1,20,4) - 1,
      knee: bound(c.kneeDb,0,24,6),
      makeup: linear(bound(c.makeupDb,0,24,0)),
      attack: coefficient(bound(c.attackMs,0.1,2000,10)),
      release: coefficient(bound(c.releaseMs,1,10000,250)),
    };
    this.gate = g && {
      threshold: linear(bound(g.thresholdDb,-96,0,-50)),
      attack: coefficient(bound(g.attackMs,0.1,2000,10)),
      release: coefficient(bound(g.releaseMs,1,10000,250)),
    };
    this.limiter = l && {
      ceiling: linear(bound(l.ceilingDb,-30,0,-1)),
      release: coefficient(bound(l.releaseMs,1,10000,60)),
    };
    if (!c) this.reduction = 1;
    if (!g) this.open = 0;
    if (!l) this.limit = 1;
  }
  render(input, output) {
    const left = input[0], right = input[1] ?? left;
    if (!left || !output.length) return;
    const c = this.compressor, g = this.gate, l = this.limiter;
    for (let i=0; i<left.length; i++) {
      const peak = Math.max(Math.abs(left[i]),Math.abs(right[i]));
      let gain = 1;
      if (c) {
        const over = 20*Math.log10(Math.max(peak,1e-9)) - c.threshold;
        const half = c.knee/2;
        const above = over <= -half ? 0 : over >= half ? over : (over+half)**2/(2*c.knee);
        const desired = linear(above*c.slope);
        this.reduction += (desired-this.reduction)*(desired < this.reduction ? c.attack : c.release);
        gain = this.reduction*c.makeup;
      }
      if (g) {
        const desired = peak*gain >= g.threshold ? 1 : 0;
        this.open += (desired-this.open)*(desired ? g.attack : g.release);
        gain *= this.open;
      }
      if (l) {
        const target = Math.min(1,l.ceiling/Math.max(peak*gain,1e-9));
        this.limit += (target-this.limit)*(target < this.limit ? 1 : l.release);
        gain *= this.limit;
      }
      output[0][i] = left[i]*gain;
      if (output[1]) output[1][i] = right[i]*gain;
    }
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('hhai-strip-dynamics', class extends AudioWorkletProcessor {
    constructor(options) {
      super();
      this.dsp = new Dynamics(sampleRate,options.processorOptions);
      this.port.onmessage = ({data}) => this.dsp.configure(data);
    }
    process(inputs,outputs) {
      this.dsp.render(inputs[0],outputs[0]);
      return false;
    }
  });
}
