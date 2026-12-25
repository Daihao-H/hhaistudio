/**
 * A synthetic, beat-driven track for the AI music editor's UI test: intro / verse / chorus / ending at 120 BPM 4/4.
 * No dependencies; 48 kHz stereo WAV. The arrangement gives the section planner something real to delete and repeat.
 */
import { writeFileSync } from 'node:fs';

const RATE = 48_000;
const CHORDS = [
  { root: 48, notes: [60, 64, 67] },
  { root: 43, notes: [59, 62, 67] },
  { root: 45, notes: [60, 64, 69] },
  { root: 41, notes: [60, 65, 69] },
];
const SCALE = [72, 74, 76, 79, 81, 84, 79, 76];
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

export function renderMusic(file, { bpm = 120, meter = 4, duration = 40, chorusAt = 24, endingAt = 36 } = {}) {
  const beat = 60 / bpm;
  const bar = beat * meter;
  const n = Math.round(duration * RATE);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let noise = 0;
  let seed = 1;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const sectionAt = (t) => (t < 8 ? 'intro' : t < chorusAt ? 'verse' : t < endingAt ? 'chorus' : 'ending');
  const level = { intro: 0.55, verse: 0.8, chorus: 1, ending: 0.9 };
  for (let i = 0; i < n; i += 1) {
    const t = i / RATE;
    const sec = sectionAt(t);
    const lv = level[sec];
    const barIndex = Math.floor(t / bar);
    const beatIndex = Math.floor(t / beat);
    const inBar = t - barIndex * bar;
    const inBeat = t - beatIndex * beat;
    const chord = CHORDS[barIndex % CHORDS.length];
    const kick = Math.sin(2 * Math.PI * (52 + 40 * Math.exp(-28 * inBeat)) * inBeat) * Math.exp(-26 * inBeat) * (inBar < beat ? 0.5 : 0.32);
    const snareBeat = beatIndex % 4 === 1 || beatIndex % 4 === 3;
    noise = 0.98 * noise + 0.02 * (rand() * 2 - 1);
    const snare = snareBeat ? noise * Math.exp(-22 * inBeat) * 0.22 : 0;
    const hatStep = sec === 'chorus' ? beat / 4 : beat / 2;
    const inHat = t % hatStep;
    const hat = (noise * 0.5 + (rand() * 2 - 1) * 0.5) * Math.exp(-90 * inHat) * (sec === 'intro' ? 0.05 : 0.07);
    const bassFreq = midi(chord.root);
    const bassEnv = Math.exp(-4 * inBeat) * (1 - Math.exp(-200 * inBeat));
    const bass = (Math.sin(2 * Math.PI * bassFreq * t) + 0.25 * Math.sin(4 * Math.PI * bassFreq * t)) * bassEnv * (sec === 'intro' ? 0.05 : 0.14);
    const padEnv = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, inBar / (bar * 0.4))) * (1 - Math.min(1, Math.max(0, (inBar - bar * 0.85) / (bar * 0.15))));
    let pad = 0;
    for (const note of chord.notes) {
      const f = midi(note);
      pad += Math.sin(2 * Math.PI * f * t + 0.3) + 0.3 * Math.sin(2 * Math.PI * f * 2 * t);
    }
    pad = (pad / chord.notes.length) * 0.045 * padEnv * (sec === 'intro' ? 0.7 : 1);
    let mel = 0;
    if (sec === 'chorus' || sec === 'ending') {
      const note = SCALE[beatIndex % SCALE.length];
      const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t);
      mel = Math.sin(2 * Math.PI * midi(note) * vib * t) * Math.exp(-2.2 * inBeat) * (1 - Math.exp(-80 * inBeat)) * 0.08;
    }
    let end = 0;
    if (t >= endingAt) {
      const u = t - endingAt;
      const hit = Math.sin(2 * Math.PI * 55 * u) * Math.exp(-8 * u) * 0.4;
      const ring = (Math.sin(2 * Math.PI * midi(48) * u) + Math.sin(2 * Math.PI * midi(55) * u) + Math.sin(2 * Math.PI * midi(60) * u)) / 3 * Math.exp(-2.2 * u) * 0.2;
      end = hit + ring;
    }
    let s = (kick + snare + hat + bass + pad + mel + end) * lv;
    if (t >= endingAt - 0.2 && t < endingAt) s = 0;
    left[i] = s;
    right[i] = s * 0.985 + 0.015 * Math.sin(2 * Math.PI * 0.7 * t);
  }
  let peak = 0;
  for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const gain = peak > 0 ? 0.7 / peak : 1;
  const data = Buffer.alloc(44 + n * 4);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + n * 4, 4);
  data.write('WAVE', 8);
  data.write('fmt ', 12);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  for (let i = 0; i < n; i += 1) {
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(left[i] * gain * 32767))), 44 + i * 4);
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(right[i] * gain * 32767))), 46 + i * 4);
  }
  writeFileSync(file, data);
}
