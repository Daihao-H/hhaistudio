/** The clip audio-FX chain as Web Audio settings, pure so the live preview can be tested without an AudioContext. */
import type { FilmAudioFx } from '../../../../src/film-doc.d.mts';

export type AudioFxPreviewStep =
  | { kind: 'eq'; type: BiquadFilterType; frequency: number; q: number; gainDb: number }
  | { kind: 'compressor'; thresholdDb: number; kneeDb: number; ratio: number; attack: number; release: number; makeupGain: number }
  | { kind: 'gate'; thresholdDb: number; ratio: number; attack: number; release: number; approximate: true }
  | { kind: 'limiter'; thresholdDb: number; ratio: number; attack: number; release: number; approximate: true };

const seconds = (ms: number): number => Math.max(0, ms) / 1000;
const gain = (db: number): number => 10 ** (db / 20);

/** One ordered plan for the same processors the export applies after speed and before fades. */
export function audioFxPreviewPlan(chain: readonly FilmAudioFx[] | undefined): AudioFxPreviewStep[] {
  const steps: AudioFxPreviewStep[] = [];
  for (const fx of chain ?? []) {
    if (fx.type === 'eq') {
      for (const band of fx.params.bands) steps.push({
        kind: 'eq', type: band.type, frequency: band.freq, q: band.q,
        gainDb: band.type === 'peaking' || band.type === 'lowshelf' || band.type === 'highshelf' ? band.gainDb : 0,
      });
    } else if (fx.type === 'compressor') {
      steps.push({
        kind: 'compressor', thresholdDb: fx.params.thresholdDb, kneeDb: fx.params.kneeDb, ratio: fx.params.ratio,
        attack: seconds(fx.params.attackMs), release: seconds(fx.params.releaseMs), makeupGain: gain(fx.params.makeupDb),
      });
    } else if (fx.type === 'gate') {
      steps.push({
        kind: 'gate', thresholdDb: fx.params.thresholdDb, ratio: 20,
        attack: seconds(fx.params.attackMs), release: seconds(fx.params.releaseMs), approximate: true,
      });
    } else {
      steps.push({
        kind: 'limiter', thresholdDb: fx.params.ceilingDb, ratio: 20,
        attack: 0.005, release: seconds(fx.params.releaseMs), approximate: true,
      });
    }
  }
  return steps;
}
