/**
 * The film's sound, played with Web Audio, and the clock the picture follows. The picture is drawn in the preview
 * (another origin, see Preview), which runs its own frames from this clock's anchor (`anchor`, told on each change
 * through `onAnchor`): a straight line from a film second at a moment of the page's clock, at the playing rate. While
 * the sound plays, that line is where the sound is heard: the audio context says when the sample it plays now reaches
 * the ears (its output timestamp, the device's latency included), and the line follows it, eased so the picture never
 * jumps. A browser that will not start the sound yet (no click on the page so far, an embedding app's stricter rules)
 * does not stop the film: the line is then the page's clock alone, the picture plays silent, and the sound joins where
 * the film is as soon as the browser lets it start.
 *
 * `sounds` is the timeline's own list (src/timeline.mjs `__filmSounds`): each sound clip's sound and each video's own,
 * already placed and cut to its clip, with its volume and speed. Each file's sound is fetched small (`?film-sound`, see
 * studio/server/pages.mjs): a video's is a copy of its sound alone, never the whole video. A sound heard at its own
 * speed (its clip's speed by the viewer's is 1) is decoded and played sample-accurate, unless it is longer than
 * LONG_SOUND (a recording of hours would not fit in memory decoded): that one streams, as below. One heard faster or
 * slower is played by the browser's own media element with its pitch kept (`preservesPitch`), in the same mix:
 * another speed is heard at once, with nothing made for it, and its place is checked against the film as it plays.
 * One whose rate is beyond what a browser plays (faster than 16×, slower than 1/16×) is not heard: its picture goes
 * on alone, by its frames (src/timeline.mjs), and the export mixes it from the file. A sound not here yet
 * (its copy still being made) is silent until it is, then joins where the film is. Sounds are started a few seconds
 * ahead of the film, not all at once: a film of hundreds of sounds starts as quickly as one of a few.
 *
 * Every sound goes through one mix, metered (`levels`: the audio meters read it while the film plays, nothing reads it
 * paused) before the person's volume. Solo (`setHeard`) leaves the clips of the other tracks out of what plays here
 * only: the film and its exports are as they are.
 */

import { MonitorGraph } from './monitor-graph.ts';
import { monitorId, monitorPlan, type MonitorChain } from './monitor.ts';
import { SPEED_MAX, SPEED_MIN } from '../lib/playback-speed.ts';
import { MEDIA_RATE_MAX, MEDIA_RATE_MIN, clipSpan, fadeKnots, filmAt, mediaPlays, panAt, sourceAt, volumeAt } from '../../../../src/film-doc.mjs';
import { easeFraction } from '../../../../src/volume-curve.mjs';
import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';
import type { FilmAudioFx } from '../../../../src/film-doc.d.mts';
import { audioFxPreviewPlan } from './audio-fx-preview.ts';

/** Sounds fetched at once; the others wait, the ones nearest to where the film is first. */
const FETCHES = 3;
/** How far ahead of the film sounds are started (film seconds); the rest are started as the film gets near them. */
const AHEAD = 8;
/** How often, while playing, sounds coming up are started and the line is checked against the sound (ms). */
const CHECK_MS = 250;
/** How long after now a sound can be started at the soonest (s): sooner, its start is cut. */
const LEAD = 0.03;
/** A sound played by a media element further than this from where the film is (s) is put back in its place. */
const DRIFT = 0.12;
/** After a sound is put back in its place, how long it is left to settle before it is checked again (ms). */
const SETTLE_MS = 1000;
/**
 * Sounds longer than this (s) are not decoded: a media element plays them as they stream (see voice). Decoded, a
 * sound is held whole at the context's rate, 32-bit, each channel: a 3-hour recording would be some 5 GB. Up to
 * 30 minutes (about 690 MB in stereo at 48 kHz) it is still decoded, so a talking head of that length stays in sync
 * sample for sample.
 */
export const LONG_SOUND = 30 * 60;
/** The header the film's origin tells a sound's length in (s), see studio/server/pages.mjs SOUND_LENGTH. */
const SOUND_LENGTH = 'x-film-sound-length';

/** Whether a sound of `length` seconds is decoded (not known: it is, as before lengths were told). */
export function decodes(length: number | null): boolean {
  return length == null || !Number.isFinite(length) || length <= LONG_SOUND;
}

/**
 * `fade`: its fades in and out, film seconds, already fitted to its length (src/timeline.mjs).
 * `channelVolume` / `panner`: the clip's channel treatment (E-09), as film-doc keeps it — linear gain per side, and a
 * balance (`−1…1`) or an equal-power pan. Both absent means untouched, which is the common case.
 */
export type Sound = {
  src: string; at: number; from: number; to: number; volume: number; speed: number; speedCurve?: { at: number; speed: number }[]; clip?: string; fade?: [number, number];
  /** The `[in, out]` tensions that shape those fades (film-doc's `curve`), or absent for straight ramps. */
  curve?: [number, number];
  /**
   * Its own loudness over the source, in dB: `at` source seconds after `from`, `gainDb` −60…+12. When present it
   * stands in for `volume` (which stays as the base a deleted curve falls back to), read by the same `volumeAt` the
   * mix uses; its gain and the fade's multiply, as one gain node each.
   */
  volumeCurve?: { at: number; gainDb: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[];
  /**
   * Its own pan over the source, −1…1, on the volume curve's clock (`at` source seconds after `from`). When present it
   * stands in for the constant `panner` (which stays as the base a deleted curve falls back to), equal power, read by the
   * same `panAt` the mix's filter uses; the panner node follows it as straight ramps.
   */
  panCurve?: { at: number; value: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }[];
  /* a time remap whose audio follows it (film-doc's timeRemap): the sound is heard along that curve, not the speed's
     straight line. `timeRemapOffset` / `timeRemapLength` crop the curve's output clock (a nested film's part of it). */
  timeRemap?: ClipTimeRemap;
  timeRemapOffset?: number;
  timeRemapLength?: number;
  channelVolume?: { left?: number; right?: number };
  panner?: { balance?: number; mode?: 'balance' | 'pan' };
  /** Ordered real-time processors, the same chain the export applies after speed and before fades/volume. */
  audioFx?: FilmAudioFx[];
};

/**
 * Where the film is while it plays: film second `t` at `at` (ms on the page's clock, performance.now()), moving on
 * `rate` film seconds a second.
 */
export type Anchor = { t: number; at: number; rate: number };

/** The film second an anchor puts at `now` (ms on the page's clock): `t` until its moment comes, then on from there. */
export function anchorTime(a: Anchor, now: number): number {
  return a.t + (Math.max(0, now - a.at) / 1000) * a.rate;
}

/** A change of the sound's lead over the page's clock eased in at most this much per check (s): 0.2% of a second. */
export const EASE_STEP = 0.0005;
/** A change larger than this is taken at once (s): another output device, a stall of the sound. */
export const JUMP = 0.05;
/** Minimum clock-lead change (s) worth re-sending to the picture (audio timestamp noise below this is absorbed). */
export const LEAD_SYNC_MIN = 0.004;
export function shouldSyncLead(current: number | null, next: number | null): boolean {
  return current != null && next != null && Math.abs(next - current) >= LEAD_SYNC_MIN;
}

/**
 * How far the audio clock is ahead of the page's (s), as last taken (`current`, null before the first), moved toward
 * what the output timestamp says now (`measured`): eased by EASE_STEP a check so the picture following it never jumps,
 * at once when it is far off or nothing was taken yet.
 */
export function easedLead(current: number | null, measured: number): number {
  if (current == null || Math.abs(measured - current) > JUMP) return measured;
  return current + Math.max(-EASE_STEP, Math.min(EASE_STEP, measured - current));
}

/** The crossfade a seek gives the sounds playing on: the old ones fall silent as the new ones start (s). */
export const SEEK_FADE = 0.03;

/**
 * Where a seek during playback puts the film and its sound: film second `t` (clamped to the film) heard at audio time
 * `ctxNow + LEAD`, and the line the picture follows from there (`lead`: how far the audio clock is ahead of the page's).
 * The old sounds are faded out over the same `LEAD`, so one ends where the other starts, with no gap and no click.
 */
export function seekPlan(t: number, duration: number, rate: number, lead: number, ctxNow: number): { at: number; heardLine: { t: number; at: number }; line: Anchor } {
  const to = Math.max(0, Math.min(t, duration));
  const at = ctxNow + LEAD;
  return { at, heardLine: { t: to, at }, line: { t: to, at: (at - lead) * 1000, rate } };
}

/**
 * A sound's gain as its fades have it: where it is at `local` seconds into its `length`, then each corner of its ramps
 * after that (the ramp up's end, the ramp down's start, its end), each as [local seconds, gain]. Straight lines between,
 * as the film's mix and its picture have them: `fadeKnots` (src/film-doc.mjs) is the one sampler, and it shortens fades
 * longer together than the clip alike to fit, exactly as `fadeGain` draws the picture. A shaped ramp (`curve`, the
 * [in, out] tensions) is sampled at `fadeKnots`'s fixed steps, so the schedule reads as the curve. `local` is seconds
 * into the clip on the film (any `skip` already taken off), `length` its seconds on the film.
 */
export function fadeSteps(local: number, length: number, fade: readonly [number, number] | undefined, curve?: readonly [number, number]): [number, number][] {
  return fadeKnots(local, length, fade ?? null, curve);
}

/** The mix's level now, by channel (left, right): its latest samples, as the audio meters read them. */
export type MixSamples = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

/** The remap a sound's audio follows, when it has one and follows it (film.html's timeRemap, audioFollow on). */
const remapOf = (s: Sound): ClipTimeRemap | null => (s.timeRemap?.enable && s.timeRemap.audioFollow ? s.timeRemap : null);
/** The remap's output clock is read from here (a nested film's part of it), in seconds. */
const remapOffset = (s: Sound) => Math.max(0, s.timeRemapOffset ?? 0);

/** A sound's length on the film (s), integrated by the same source-time mapping as its picture: a remapped one lasts
 *  as long as its curve's output (or the part of it a nested film keeps). */
const soundSpan = (s: Sound) => clipSpan({
  src: s.src, time: [s.from, s.to], speed: s.speed, speedCurve: s.speedCurve,
  ...(remapOf(s) ? { timeRemap: s.timeRemap } : {}),
}, s.to);
const lengthOf = (s: Sound) => {
  const kept = remapOf(s) ? s.timeRemapLength : undefined;
  return kept != null ? Math.max(0, kept) : soundSpan(s).length;
};

/**
 * The rate a sound's media element plays its file at, its pitch kept: its clip's speed by the viewer's, within what a
 * browser plays (MEDIA_RATE_MIN to _MAX; a sound beyond them is not heard, see startDue). Null when that is 1: the
 * sound is decoded and played as it is.
 */
export function stretchRate(speed: number, rate: number): number | null {
  const v = Math.round(speed * rate * 1e4) / 1e4;
  return v === 1 ? null : Math.max(MEDIA_RATE_MIN, Math.min(MEDIA_RATE_MAX, v));
}

/** Where in its file a sound is at film second `t` (s). */
export function fileTime(s: Sound, t: number): number {
  const local = Math.max(0, t - s.at);
  return sourceAt(soundSpan(s), local + (remapOf(s) ? remapOffset(s) : 0), { src: s.src }, s.to);
}

/**
 * A sound's gain as its volumeCurve has it, on the film's clock: where it is at `local` seconds into the sound, then
 * each point after it, each as [local seconds, gain, interp?]. The marker is the rule of the segment LEAVING the
 * previous point: a straight line in dB is an exponential line in gain, which `exponentialRampToValueAtTime` plays
 * exactly (a fade is a gain of its own, see fades: the two multiply); `hold` is an instant `setValueAtTime`; an ease
 * is sampled into short exponential ramps by `curveGain`. Empty without a curve, so the constant `volume` alone.
 */
/** How many exponential chords approximate a quadratic ease: 24 keeps the dB error under a hundredth. */
const EASE_CHORDS = 24;

/** The segment rule of the point a step arrives at; absent is the default linear slide. */
export type CurveInterp = NonNullable<Sound['volumeCurve']>[number]['interp'];
export type VolumeStep = [number, number] | [number, number, CurveInterp];

export function volumeSteps(s: Sound, local: number): VolumeStep[] {
  const curve = s.volumeCurve;
  if (!Array.isArray(curve) || curve.length < 2) return [];
  const span = soundSpan(s);
  const shift = remapOf(s) ? remapOffset(s) : 0;
  const steps: VolumeStep[] = [[local, volumeAt(s, sourceAt(span, local + shift, { src: s.src }, s.to))]];
  for (const [index, point] of curve.entries()) {
    const u = filmAt(span, s.from + point.at) - shift;
    if (u > local + 1e-6) steps.push([u, volumeAt(s, s.from + point.at), curve[index - 1]?.interp]);
  }
  return steps;
}

/** One pan step on the film's clock: the local second, the pan there, and the rule of the segment leaving it. */
export type PanStep = [number, number] | [number, number, CurveInterp];

/**
 * A sound's pan as its panCurve has it, on the film's clock: where it is at `local` seconds into the sound, then each
 * point after it, each as [local seconds, pan, interp?] — `volumeSteps`' reading of the same clock, with the pan
 * position instead of the gain. Empty without a curve, so the constant panner alone.
 */
export function panSteps(s: Sound, local: number): PanStep[] {
  const curve = s.panCurve;
  if (!Array.isArray(curve) || curve.length < 2) return [];
  const span = soundSpan(s);
  const shift = remapOf(s) ? remapOffset(s) : 0;
  const steps: PanStep[] = [[local, panAt(curve, sourceAt(span, local + shift, { src: s.src }, s.to))]];
  for (const [index, point] of curve.entries()) {
    const u = filmAt(span, s.from + point.at) - shift;
    if (u > local + 1e-6) steps.push([u, panAt(curve, s.from + point.at), curve[index - 1]?.interp]);
  }
  return steps;
}

export type CurveAudioInput = {
  sampleRate: number; duration: number; numberOfChannels: number;
  getChannelData: (channel: number) => Float32Array;
};

/** Continuous pitch-preserving overlap-add: each grain keeps the source pitch while its centre follows sourceAt. */
export function curveAudio(s: Sound, input: CurveAudioInput): { sampleRate: number; length: number; channels: Float32Array[] } {
  const span = soundSpan(s);
  const offset = remapOf(s) ? remapOffset(s) : 0;
  const sampleRate = input.sampleRate;
  const length = Math.max(1, Math.round(lengthOf(s) * sampleRate));
  const channels = Array.from({ length: input.numberOfChannels }, () => new Float32Array(length));
  const weights = new Float32Array(length);
  const sourceChannels = Array.from({ length: input.numberOfChannels }, (_, channel) => input.getChannelData(channel));
  const grain = 1024;
  const hop = grain / 4;
  const window = Float32Array.from({ length: grain }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (grain - 1)));
  for (let centre = grain / 2; centre < length + grain / 2; centre += hop) {
    const sourceCentre = sourceAt(span, centre / sampleRate + offset, { src: s.src }, s.to);
    const sourceStart = (sourceCentre - grain / (2 * sampleRate)) * sampleRate;
    const outputStart = centre - grain / 2;
    for (let i = 0; i < grain; i += 1) {
      const out = outputStart + i;
      if (out < 0 || out >= length) continue;
      const at = sourceStart + i;
      const left = Math.floor(at);
      const fraction = at - left;
      weights[out] += window[i];
      for (let channel = 0; channel < channels.length; channel += 1) {
        const samples = sourceChannels[channel];
        const a = left >= 0 && left < samples.length ? samples[left] : 0;
        const b = left + 1 >= 0 && left + 1 < samples.length ? samples[left + 1] : 0;
        channels[channel][out] += (a + (b - a) * fraction) * window[i];
      }
    }
  }
  for (let i = 0; i < length; i += 1) {
    if (weights[i] <= 0) continue;
    for (const channel of channels) channel[i] /= weights[i];
  }
  return { sampleRate, length, channels };
}

/** The balance a sound's panner sets, −1…1; a `pan` mode is applied by the stereo panner instead (see panOf), and a pan
 *  curve stands in for the whole panner (see panSteps). */
function balanceOf(s: Sound): number {
  if (s.panner?.mode === 'pan') return 0;
  if (Array.isArray(s.panCurve) && s.panCurve.length >= 2) return 0;
  const b = s.panner?.balance;
  return typeof b === 'number' && Number.isFinite(b) ? Math.max(-1, Math.min(1, b)) : 0;
}

/**
 * The pan position a sound's panner sets, −1…1. A balance panner is not a pan: it fades one side and leaves the other
 * alone, so it is folded into the side gains (sideGainsOf) and this stays 0.
 */
export function panOf(s: Sound): number {
  if (s.panner?.mode !== 'pan') return 0;
  const b = s.panner.balance;
  return typeof b === 'number' && Number.isFinite(b) ? Math.max(-1, Math.min(1, b)) : 0;
}

/**
 * A sound's two sides as gains: each channel's level (linear, 1 untouched, 5× at most as the volume field is) with the
 * balance folded in — a balance fades the far side only, as a desk's balance does. `pan` is applied apart, so both modes
 * meet at the centre. `[1, 1]` means "as it was", and the player then inserts nothing.
 */
export function sideGainsOf(s: Sound): [number, number] {
  const side = (v: number | undefined): number => (
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, 5) : 1
  );
  const balance = balanceOf(s);
  return [
    side(s.channelVolume?.left) * (balance > 0 ? 1 - balance : 1),
    side(s.channelVolume?.right) * (balance < 0 ? 1 + balance : 1),
  ];
}

/**
 * A sound played by a media element: the element, what it goes through in the mix, when it was last put back, and
 * what starts it once its file is ready (`ready`, listened for until then).
 */
type Voice = {
  el: HTMLAudioElement; source: MediaElementAudioSourceNode; gain: GainNode; sound: Sound; timer: number; settled: number;
  /** the channel treatment's own nodes (E-09), let go of with the voice */
  extra: AudioNode[];
  ready?: () => void;
};

/**
 * Where a sound joins the film when its file is ready only now (its copy was still being made, the file slow to read):
 * the film second the mix plays at audio-clock time `ctxNow`, not where it was when loading began; null when the
 * sound has ended by then.
 */
export function joinAt(s: Sound, heard: { t: number; at: number }, ctxNow: number, rate: number, from: number): number | null {
  const now = Math.max(from, heard.t + (ctxNow - heard.at) * rate);
  return now >= s.at + lengthOf(s) ? null : now;
}

/** How far film time `t` is from a sound: 0 while it plays, else until it starts; one already past after all those. */
function awayFrom(s: Sound, t: number) {
  const end = s.at + lengthOf(s);
  return t < s.at ? s.at - t : t < end ? 0 : 1e6 + t - end;
}

/**
 * The sounds to start now, by their place in `sounds`: those heard between film seconds `from` and `until` (a sound
 * playing at `from` included), not started already (`started`) and not left out (`heard`: the clips heard, null all).
 */
export function soundsDue(sounds: readonly Sound[], from: number, until: number, started: ReadonlySet<number>, heard: ReadonlySet<string> | null): number[] {
  const due: number[] = [];
  sounds.forEach((s, i) => {
    if (started.has(i) || (heard && !(s.clip && heard.has(s.clip)))) return;
    if (s.at + lengthOf(s) > from && s.at < until) due.push(i);
  });
  return due;
}

/**
 * A file's sound from the film's origin: its bytes to decode, 'stream' when it is too long to decode (LONG_SOUND: its
 * bytes are left unread, a media element streams it), null when there is no sound in it (204).
 */
async function soundOf(url: string, decodeLong: boolean, reserve: (seconds:number) => boolean): Promise<ArrayBuffer | 'stream' | null> {
  const r = await fetch(url);
  if (r.status === 204) return null;
  if (!r.ok) throw new Error(String(r.status));
  const told = r.headers.get(SOUND_LENGTH);
  const seconds = Number(told);
  if (decodeLong || (decodes(seconds) && reserve(seconds))) return r.arrayBuffer();
  void r.body?.cancel().catch(() => {});
  return 'stream';
}

// Estimated stereo PCM bytes. Unknown durations are accounted after decode.
export function decodeBudget(deviceGb?:number) {
  return Math.min(1024,Math.max(256,(deviceGb || 4)*128))*1024*1024;
}

export class Player {
  private readonly decodeLimit = decodeBudget((globalThis.navigator as {deviceMemory?:number}|undefined)?.deviceMemory);
  private decodedBytes = 0;
  private ctx: AudioContext | null = null;
  /**
   * each file's decoded sound, and the version of the file it was decoded from (undefined: not known then); 'stream'
   * for one too long to decode (LONG_SOUND), played by a media element
   */
  private buffers = new Map<string, { version: number | undefined; buffer: Promise<AudioBuffer | 'stream' | null>; bytes:number; required:boolean }>();
  private curves = new WeakMap<AudioBuffer, Map<string, AudioBuffer>>();
  private origin = '';
  private versionOf: (src: string) => number | undefined = () => undefined;
  private sounds: Sound[] = [];
  private playingNodes: AudioScheduledSourceNode[] = [];
  /** each playing sound's entry gain: what a seek fades out, so the old sound never ends on a click */
  private playingGains = new Map<AudioScheduledSourceNode, GainNode>();
  /** the sounds heard faster or slower, each played by a media element (see stretchRate) */
  private voices: Voice[] = [];
  /** where the film is while playing, on the page's clock (see Anchor) */
  private line: Anchor = { t: 0, at: 0, rate: 1 };
  /** the same line on the audio clock while the sound plays: film second `t` is heard at audio time `at` (s); null silent */
  private heardLine: { t: number; at: number } | null = null;
  /** how far the audio clock is ahead of the page's (s), eased (see easedLead); null until taken */
  private lead: number | null = null;
  private pausedT = 0;
  /** the sounds started this time the film plays, by their place in `sounds` */
  private started = new Set<number>();
  /** which call to play is the latest: an earlier one still waiting for the sound gives up */
  private starts = 0;
  private master: GainNode | null = null;
  /** every sound, before the person's volume: what the meters read */
  private mix: GainNode | null = null;
  private analysers: [AnalyserNode, AnalyserNode] | null = null;
  private samples: MixSamples | null = null;
  /** the clips heard (solo); null: all of them */
  private heard: ReadonlySet<string> | null = null;
  private fetching = 0;
  private queued: { src: string; go: () => void }[] = [];
  private checks = 0;
  playing = false;
  duration = 0;
  /** the person's volume (0–1), muting and playback speed (the fullscreen bar's): the whole film's, not a clip's */
  volume = 1;
  muted = false;
  rate = 1;
  /** Told each time the line the film plays on changes (a play, a seek, another speed, the sound joining or moving). */
  onAnchor: ((a: Anchor) => void) | null = null;

  /** The film's sounds, fetched from `origin` (the film's origin) and decoded once each (once per version). */
  private soundFolder = '/';
  load(origin: string, sounds: Sound[], duration: number, folder = '/') {
    this.soundFolder = folder;
    if (this.origin !== origin) { this.buffers.clear(); this.decodedBytes = 0; }
    const active = new Set(sounds.map(s => s.src));
    for (const [src,entry] of this.buffers) if (!active.has(src)) {
      this.decodedBytes -= entry.bytes;
      this.buffers.delete(src);
    }
    const channels = new Set(sounds.map(s => monitorId(s.src,this.soundFolder)));
    this.monitorGraph?.retain(channels);
    this.origin = origin;
    this.sounds = sounds;
    this.duration = duration;
    this.fetchSounds();
    if (this.playing) this.restart();
  }

  /**
   * Which version of each file is on disk (its modified time). A sound made again under the same name (a voice-over
   * regenerated in place) is fetched again, and heard from where the film is; without this the old one played on.
   */
  setVersions(versionOf: (src: string) => number | undefined) {
    this.versionOf = versionOf;
    if (this.fetchSounds() && this.playing) this.restart();
  }

  /**
   * Fetches the sounds not decoded yet, or decoded from an older version; says whether there were any. A clip at another
   * speed is never decoded: a media element plays it; nor is a file whose sound is longer than LONG_SOUND.
   */
  private fetchSounds(): boolean {
    if (!this.origin) return false;
    const ctx = this.context();
    let fetched = false;
    const t = this.time();
    // A time-remapped clip must have decoded samples even when another clip uses the same file.
    const required = new Set(this.sounds.filter(s => s.speedCurve?.length || remapOf(s)).map(s => s.src));
    for (const s of [...this.sounds].filter((x) => x.speed === 1 || x.speedCurve != null || remapOf(x)).sort((a, b) => awayFrom(a, t) - awayFrom(b, t))) {
      const version = this.versionOf(s.src);
      const had = this.buffers.get(s.src);
      /* a version not known on one side is taken as the same: the file was not seen to change */
      const force = required.has(s.src);
      if (had && (!force || had.required) && (had.version === version || had.version === undefined || version === undefined)) {
        had.version ??= version;
        continue;
      }
      const url = this.soundUrl(s.src);
      if (had) this.decodedBytes -= had.bytes;
      let buffer!: Promise<AudioBuffer | 'stream' | null>;
      buffer = (async (): Promise<AudioBuffer | 'stream' | null> => {
        const done = await this.slot(s.src);
        try {
          if (this.buffers.get(s.src)?.buffer !== buffer) return null;
          const got = await soundOf(url, force, seconds => {
            const entry = this.buffers.get(s.src);
            if (entry?.buffer !== buffer) return false;
            if (!(seconds > 0 && Number.isFinite(seconds))) return true;
            const estimate = Math.ceil(seconds*ctx.sampleRate)*8;
            if (this.decodedBytes + estimate > this.decodeLimit) return false;
            this.decodedBytes += estimate;
            entry.bytes = estimate;
            return true;
          });
          if (this.buffers.get(s.src)?.buffer !== buffer) return null;
          return got instanceof ArrayBuffer ? await ctx.decodeAudioData(got) : got;
        } finally { done(); }
      })().catch(() => null);
      this.buffers.set(s.src, { version, buffer, bytes:0, required:force });
      void buffer.then(result => {
        const entry = this.buffers.get(s.src);
        if (entry?.buffer !== buffer) return;
        const bytes = result && result !== 'stream' ? result.length*result.numberOfChannels*4 : 0;
        this.decodedBytes += bytes - entry.bytes;
        entry.bytes = bytes;
      });
      fetched = true;
    }
    return fetched;
  }

  /** The address of a file's sound, small (`?film-sound`), past the browser's cache when the file was made again. */
  private soundUrl(src: string): string {
    const url = new URL(src, this.origin);
    url.searchParams.set('film-sound', '1');
    const version = this.versionOf(src);
    if (version !== undefined) url.searchParams.set('v', String(version));
    return url.href;
  }

  /** A turn to fetch `src`'s sound; resolves with what ends it. */
  private slot(src: string): Promise<() => void> {
    return new Promise((resolve) => {
      const go = () => {
        this.fetching += 1;
        resolve(() => { this.fetching -= 1; this.next(); });
      };
      if (this.fetching < FETCHES) go();
      else this.queued.push({ src, go });
    });
  }

  /** The waiting fetch whose sound is nearest to where the film is (playing there or next), started. */
  private next() {
    if (!this.queued.length || this.fetching >= FETCHES) return;
    const t = this.time();
    const distances = new Map<string,number>();
    for (const s of this.sounds) distances.set(s.src,Math.min(distances.get(s.src) ?? Infinity,awayFrom(s,t)));
    const away = (src: string) => distances.get(src) ?? Infinity;
    let best = 0;
    for (let i = 1; i < this.queued.length; i++) if (away(this.queued[i].src) < away(this.queued[best].src)) best = i;
    const [pick] = this.queued.splice(best, 1);
    pick.go();
  }

  private context() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      this.mix = this.ctx.createGain();
      this.mix.connect(this.master);
      /* a splitter takes two channels in: a mono mix is heard, and metered, on both */
      const split = this.ctx.createChannelSplitter(2);
      this.mix.connect(split);
      const meter = (channel: number) => {
        const a = this.ctx!.createAnalyser();
        a.fftSize = 2048;
        split.connect(a, channel);
        return a;
      };
      this.analysers = [meter(0), meter(1)];
      /* the sound was not allowed to start when play was pressed; now it is: it joins where the film is */
      const ctx = this.ctx;
      ctx.addEventListener('statechange', () => { if (ctx.state === 'running' && this.playing && !this.heardLine) this.join(); });
    }
    return this.ctx;
  }

  /**
   * How far the audio clock is ahead of the page's now (s): the output timestamp pairs the audio time being heard with
   * the page time it is heard at. Before the device has said (its first moments), the context's own time less its
   * latencies. Null while the sound is not running.
   */
  private measuredLead(): number | null {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return null;
    const stamp = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (stamp && Number(stamp.contextTime) > 0 && Number(stamp.performanceTime) > 0) return stamp.contextTime! - stamp.performanceTime! / 1000;
    return ctx.currentTime - (ctx.baseLatency || 0) - (ctx.outputLatency || 0) - performance.now() / 1000;
  }

  /**
   * The mix's latest samples (about 40 ms), left and right, or null when nothing is playing here (paused, no sound
   * yet): read by the meters once a frame while the film plays.
   */
  levels(): MixSamples | null {
    if (!this.analysers || !this.playing || !this.heardLine) return null;
    const [l, r] = this.analysers;
    this.samples ??= [new Float32Array(l.fftSize), new Float32Array(r.fftSize)];
    l.getFloatTimeDomainData(this.samples[0]);
    r.getFloatTimeDomainData(this.samples[1]);
    return this.samples;
  }

  /** Only these clips are heard (the tracks soloed), or all (null); playing goes on from where it is. */
  setHeard(clips: ReadonlySet<string> | null) {
    const same = clips === this.heard || (clips && this.heard && clips.size === this.heard.size && [...clips].every((c) => this.heard!.has(c)));
    this.heard = clips;
    if (!same && this.playing) this.restart();
  }

  /** Try to start the sound again (a click or key on the page lets a browser that refused it before). */
  wake() {
    if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  private monitor = monitorPlan(null);
  private monitorGraph?: MonitorGraph;

  setMonitor(chain: MonitorChain | null) {
    this.monitor = monitorPlan(chain);
    this.monitorGraph?.sync(this.monitor,this.time()*1000);
  }

  updateMonitor(ms:number) {
    this.monitorGraph?.tick(ms);
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.volume > 0) this.muted = false;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : this.volume;
  }

  /** Play faster or slower, the pitch kept (see stretchRate); playing goes on from where it is, heard at once. */
  setRate(rate: number) {
    const t = this.time();
    const next = Math.max(SPEED_MIN, Math.min(SPEED_MAX, rate));
    if (next === this.rate) return;
    this.rate = next;
    if (this.playing) this.restart(t);
  }

  /** Where the film is, in seconds. */
  time(): number {
    if (!this.playing) return this.pausedT;
    return Math.max(0, Math.min(anchorTime(this.line, performance.now()), this.duration));
  }

  /** The line the film plays on now, or null while paused. */
  anchor(): Anchor | null {
    return this.playing ? { ...this.line } : null;
  }

  /**
   * Play from `t`. The picture starts with the sound: with the sound running already, both start a moment from now
   * (as long as starting a sound takes, and the device's latency), from `t`. A browser holding the sound back does
   * not hold the film: it plays on the page's clock at once, and the sound joins where it is when it may.
   */
  play(t = this.time()) {
    this.stopNodes();
    if (t >= this.duration - 1e-3) t = 0;
    const go = ++this.starts;
    this.playing = true;
    const ctx = this.context();
    const lead = ctx.state === 'running' ? this.measuredLead() : null;
    if (lead != null) {
      this.lead = easedLead(null, lead);
      /* heard from t at audio time `at`: the picture is at t when that is heard */
      const at = ctx.currentTime + LEAD;
      this.heardLine = { t, at };
      this.line = { t, at: (at - this.lead) * 1000, rate: this.rate };
      this.startDue();
    } else {
      this.heardLine = null;
      this.line = { t, at: performance.now(), rate: this.rate };
      void ctx.resume().catch(() => {}).then(() => { if (go === this.starts && this.playing && !this.heardLine && ctx.state === 'running') this.join(); });
    }
    this.watch();
    this.onAnchor?.(this.anchor()!);
  }

  /**
   * Playing on from where the film is, its sounds started again (another speed, a solo, the sounds changed): the
   * picture goes on without a jump, the sounds join a moment later.
   */
  private restart(t = this.time()) {
    this.stopNodes();
    this.line = { t, at: performance.now(), rate: this.rate };
    this.heardLine = null;
    if (this.ctx?.state === 'running') this.join();
    this.onAnchor?.(this.anchor()!);
  }

  /** The sound joins the film where it is (it was not running, or it is started again): the picture keeps its line. */
  private join() {
    const lead = this.measuredLead();
    if (lead == null || !this.playing) return;
    this.lead = easedLead(null, lead);
    /* where the line puts the film when a sound started now is heard */
    const at = this.ctx!.currentTime + LEAD;
    this.heardLine = { t: anchorTime(this.line, (at - this.lead) * 1000), at };
    this.started.clear();
    this.startDue();
  }

  /** While playing: start the sounds coming up, and keep the picture's line on the sound as it is heard. */
  private watch() {
    window.clearInterval(this.checks);
    this.checks = window.setInterval(() => {
      if (!this.playing) { window.clearInterval(this.checks); return; }
      const heardLine = this.heardLine;
      if (!heardLine) return;
      const measured = this.measuredLead();
      if (measured != null) {
        const lead = easedLead(this.lead, measured);
        /* audio timestamp jitter moves the measured lead by fractions of a millisecond each 250ms; broadcasting
           every 0.5ms step sent the preview a fresh play line four times a second. Keep sound within 4ms and only
           hand the line to the picture once the correction reaches 4ms. */
        if (shouldSyncLead(this.lead, lead)) {
          this.lead = lead;
          /* the picture follows the sound as heard: the same line, on the page's clock by the lead now */
          this.line = { t: heardLine.t, at: (heardLine.at - lead) * 1000, rate: this.rate };
          this.onAnchor?.(this.anchor()!);
        }
      }
      this.startDue();
      this.keepVoices();
    }, CHECK_MS);
  }

  /** Start the sounds heard from now to AHEAD seconds on that are not started yet. */
  private startDue() {
    const heard = this.heardLine;
    if (!heard || !this.ctx) return;
    const now = anchorTime({ t: heard.t, at: heard.at * 1000, rate: this.rate }, (this.ctx.currentTime + LEAD) * 1000);
    for (const i of soundsDue(this.sounds, now, now + AHEAD * this.rate, this.started, this.heard)) {
      this.started.add(i);
      const s = this.sounds[i];
      /* its curve or remap makes the sound itself; else its clip's speed by the viewer's beyond what a browser plays
         (MEDIA_RATE_MIN to _MAX): not heard here, the picture alone goes on (by its frames); an export mixes it from its
         file */
      const curved = Boolean(s.speedCurve?.length || remapOf(s));
      if (!curved && !mediaPlays(s.speed * this.rate)) continue;
      if (!curved && stretchRate(s.speed, this.rate) != null) { this.voice(s, heard); continue; }
      void this.buffers.get(s.src)?.buffer.then((buffer) => {
        if (!buffer || !this.playing || this.heardLine !== heard) return;
        if (buffer === 'stream') this.voice(s, heard);
        else this.schedule(buffer, s, heard);
      });
    }
  }

  private curvedBuffer(buffer: AudioBuffer, s: Sound): AudioBuffer {
    let byCurve = this.curves.get(buffer);
    if (!byCurve) { byCurve = new Map(); this.curves.set(buffer, byCurve); }
    const key = JSON.stringify([s.from, s.to, s.speedCurve, s.timeRemap, s.timeRemapOffset, s.timeRemapLength]);
    const made = byCurve.get(key);
    if (made) return made;
    const samples = curveAudio(s, buffer);
    const output = this.context().createBuffer(samples.channels.length, samples.length, samples.sampleRate);
    samples.channels.forEach((channel, i) => output.copyToChannel(new Float32Array(channel), i));
    byCurve.set(key, output);
    return output;
  }

  /** One sound, heard where `heard` puts it: from its start, or from where the film is when it starts late. */
  private schedule(buffer: AudioBuffer, s: Sound, heard: { t: number; at: number }) {
    const ctx = this.context();
    const r = this.rate;
    /* film seconds → audio seconds: a film second lasts 1 / rate */
    const ctxAt = (filmT: number) => heard.at + (filmT - heard.t) / r;
    const end = s.at + lengthOf(s);
    /* a sound whose start has passed (decoding took a moment, or the film started inside it) starts where the film is */
    const soonest = ctx.currentTime + LEAD;
    const startFilm = Math.max(s.at, heard.t + Math.max(0, soonest - heard.at) * r);
    if (startFilm >= end) return;
    const rendered = s.speedCurve?.length || remapOf(s) ? this.curvedBuffer(buffer, s) : null;
    const parts = rendered
      ? [{ startFilm: s.at, endFilm: end, from: 0, speed: 1 }]
      : [{ startFilm, endFilm: end, from: fileTime(s, startFilm), speed: 1 }];
    for (const part of parts) {
      const localStart = Math.max(startFilm, part.startFilm);
      if (localStart >= part.endFilm) continue;
      const localWhen = Math.max(soonest, ctxAt(localStart));
      const offset = part.from + (localStart - part.startFilm) * part.speed;
      const source = ctx.createBufferSource();
      source.buffer = rendered ?? buffer;
      source.playbackRate.value = part.speed * r;
      const made: AudioNode[] = [];
      const gain = this.fades(s, localStart, localWhen, ctxAt, made);
      this.audioStage(s, source, made).connect(gain);
      this.channelStage(s, gain, made, { startFilm: localStart, when: localWhen, ctxAt });
      source.start(localWhen, offset, rendered ? part.endFilm - localStart : (part.endFilm - localStart) * part.speed);
      source.onended = () => {
        const i = this.playingNodes.indexOf(source);
        if (i >= 0) this.playingNodes.splice(i, 1);
        this.playingGains.delete(source);
        for (const node of made) { try { node.disconnect(); } catch { /* already apart */ } }
      };
      this.playingNodes.push(source);
      /* the fade node is the first one made: its gain is where a seek fades this sound out */
      const entry = made[0];
      if (entry) this.playingGains.set(source, entry as GainNode);
    }
  }

  /** The clip's ordered audio processors as Web Audio nodes, shared by decoded and media-element playback. */
  private audioStage(s: Sound, input: AudioNode, made: AudioNode[]): AudioNode {
    const plan = audioFxPreviewPlan(s.audioFx);
    if (!plan.length) return input;
    const ctx = this.context();
    let tail = input;
    const connect = (node: AudioNode): void => {
      tail.connect(node);
      tail = node;
      made.push(node);
    };
    for (const step of plan) {
      if (step.kind === 'eq') {
        const filter = ctx.createBiquadFilter();
        filter.type = step.type;
        filter.frequency.value = Math.max(20, Math.min(ctx.sampleRate / 2 - 1, step.frequency));
        filter.Q.value = Math.max(0.0001, step.q);
        filter.gain.value = step.gainDb;
        connect(filter);
        continue;
      }
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = step.thresholdDb;
      compressor.knee.value = step.kind === 'compressor' ? step.kneeDb : 0;
      compressor.ratio.value = step.ratio;
      compressor.attack.value = step.attack;
      compressor.release.value = step.release;
      connect(compressor);
      if (step.kind === 'compressor' && step.makeupGain !== 1) {
        const makeup = ctx.createGain();
        makeup.gain.value = step.makeupGain;
        connect(makeup);
      }
    }
    return tail;
  }

  /**
   * Feed a voice's gain into the mix through the sound's channel treatment (E-09): two channel gains in a split/merge
   * pair when either side is not 1, then a stereo panner when the panner is a `pan`. A neutral treatment connects
   * straight to the mix, exactly as before. Nodes made here are handed back in `made`, so the caller can let go of them
   * with the voice.
   */
  private channelStage(s: Sound, input: AudioNode, made: AudioNode[], timing?: { startFilm: number; when: number; ctxAt: (filmT: number) => number }): void {
    const ctx = this.context();
    const ms = this.time()*1000;
    this.monitorGraph ??= new MonitorGraph(ctx,this.mix!,this.monitor,ms);
    const mix = this.monitorGraph.input(monitorId(s.src,this.soundFolder),ms);
    const [left, right] = sideGainsOf(s);
    let tail: AudioNode = input;
    if (left !== 1 || right !== 1) {
      /*
       * An explicit two-channel upmix comes first: a mono file reaches a splitter as one channel and its right side
       * would be silence (a discrete split fills the missing channel with nothing). `speakers` duplicates mono into
       * both, which is what a mono sound in a stereo film is.
       */
      const up = ctx.createGain();
      up.channelCount = 2;
      up.channelCountMode = 'explicit';
      up.channelInterpretation = 'speakers';
      const split = ctx.createChannelSplitter(2);
      const leftGain = ctx.createGain();
      leftGain.gain.value = left;
      const rightGain = ctx.createGain();
      rightGain.gain.value = right;
      const merge = ctx.createChannelMerger(2);
      tail.connect(up);
      up.connect(split);
      split.connect(leftGain, 0, 0);
      leftGain.connect(merge, 0, 0);
      split.connect(rightGain, 1, 0);
      rightGain.connect(merge, 0, 1);
      tail = merge;
      made.push(up, split, leftGain, rightGain, merge);
    }
    const steps = timing ? panSteps(s, timing.startFilm - s.at) : [];
    if (steps.length && timing) {
      /* a pan curve drives the panner itself: the same node the constant panner uses, its position now a curve of
         straight ramps (a pan is linear in the node's unit — no exponential chords needed, an ease is drawn as chords) */
      const panner = ctx.createStereoPanner();
      const limit = (v: number): number => Math.max(-1, Math.min(1, v));
      const at0 = Math.max(timing.when, ctx.currentTime);
      panner.pan.setValueAtTime(limit(steps[0][1]), at0);
      for (const [index, step] of steps.slice(1).entries()) {
        const [u, value, interp] = step;
        const at = Math.max(at0, timing.ctxAt(s.at + u));
        const before = steps[index]!;
        if (interp === 'hold') panner.pan.setValueAtTime(limit(value), at);
        else if (interp === 'easeIn' || interp === 'easeOut' || interp === 'easeInOut') {
          const fromAt = Math.max(at0, timing.ctxAt(s.at + before[0]));
          for (let k = 1; k <= EASE_CHORDS; k += 1) {
            const frac = easeFraction(interp, k / EASE_CHORDS);
            panner.pan.linearRampToValueAtTime(limit(before[1] + (value - before[1]) * frac), fromAt + (at - fromAt) * (k / EASE_CHORDS));
          }
        } else panner.pan.linearRampToValueAtTime(limit(value), at);
      }
      tail.connect(panner);
      tail = panner;
      made.push(panner);
    } else {
      const pan = panOf(s);
      if (pan !== 0) {
        const panner = ctx.createStereoPanner();
        panner.pan.value = pan;
        tail.connect(panner);
        tail = panner;
        made.push(panner);
      }
    }
    tail.connect(mix);
  }

  /** A sound's gain in the mix, its fades as ramps on the audio clock from `when` (film second `startFilm`) on.
   *  `made` takes the fade node too, so a voice let go of disconnects both it and the curve node after it. */
  private fades(s: Sound, startFilm: number, when: number, ctxAt: (filmT: number) => number, made?: AudioNode[]): GainNode {
    const gain = this.context().createGain();
    made?.push(gain);
    /* a curve stands in for the constant volume: the fade node then carries the fade alone, and the curve node the
       curve alone, so the two multiply — the mix does the same, in one chain */
    const base = Array.isArray(s.volumeCurve) && s.volumeCurve.length >= 2 ? 1 : s.volume;
    if (s.fade) {
      /* sample-accurate: from where it starts, each corner at its own moment */
      const [[, first], ...rest] = fadeSteps(startFilm - s.at, lengthOf(s), s.fade, s.curve);
      gain.gain.setValueAtTime(base * first, when);
      for (const [u, g] of rest) gain.gain.linearRampToValueAtTime(base * g, Math.max(when, ctxAt(s.at + u)));
    } else gain.gain.value = base;
    const curve = this.curveGain(s, startFilm, when, ctxAt);
    if (!curve) return gain;
    gain.connect(curve);
    return curve;
  }

  /** A sound's volumeCurve as gain ramps on the audio clock, or null without one (see volumeSteps). */
  private curveGain(s: Sound, startFilm: number, when: number, ctxAt: (filmT: number) => number): GainNode | null {
    const steps = volumeSteps(s, startFilm - s.at);
    if (!steps.length) return null;
    const node = this.context().createGain();
    /* the floor an exponential ramp can take: −80 dB, under the curve's own −60 (silence to a metre) */
    const floor = 1e-4;
    const gainAt = (g: number) => Math.max(floor, g);
    node.gain.setValueAtTime(gainAt(steps[0][1]), when);
    for (const [i, [u, g, interp]] of steps.slice(1).entries()) {
      const at = Math.max(when, ctxAt(s.at + u));
      const prev = steps[i]!;
      if (interp === 'hold') {
        /* a hold is a cut: the gain stands at its old value until this frame, then is this value — no ramp */
        node.gain.setValueAtTime(gainAt(g), at);
      } else if (interp === 'easeIn' || interp === 'easeOut' || interp === 'easeInOut') {
        /* Web Audio has only exponential (dB-linear) ramps, so draw the quadratic as short chords. The same
           easeFraction the export expression uses, sampled at 24 points: worst dB error under 0.01. */
        const fromAt = Math.max(when, ctxAt(s.at + prev[0]));
        const db0 = 20 * Math.log10(gainAt(prev[1]));
        const db1 = 20 * Math.log10(gainAt(g));
        for (let k = 1; k <= EASE_CHORDS; k += 1) {
          const frac = easeFraction(interp, k / EASE_CHORDS);
          const time = fromAt + (at - fromAt) * (k / EASE_CHORDS);
          node.gain.exponentialRampToValueAtTime(gainAt(10 ** ((db0 + (db1 - db0) * frac) / 20)), time);
        }
      } else node.gain.exponentialRampToValueAtTime(gainAt(g), at);
    }
    return node;
  }

  /**
   * One sound heard faster or slower, or too long to decode: its file played by a media element at its rate, the pitch
   * kept, through the mix.
   * It is put where the film will be when it starts and started then; keepVoices keeps it there.
   */
  private voice(s: Sound, heard: { t: number; at: number }) {
    const ctx = this.context();
    const r = this.rate;
    const ctxAt = (filmT: number) => heard.at + (filmT - heard.t) / r;
    const end = s.at + lengthOf(s);
    const soonest = ctx.currentTime + LEAD;
    const startFilm = Math.max(s.at, heard.t + Math.max(0, soonest - heard.at) * r);
    if (startFilm >= end) return;
    const when = Math.max(soonest, ctxAt(startFilm));
    const el = new Audio();
    /* the film's origin is not the editor's: read across, so the mix hears it (its server says the editor may) */
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.preservesPitch = true;
    el.src = this.soundUrl(s.src);
    el.defaultPlaybackRate = el.playbackRate = stretchRate(s.speed, r) ?? 1;
    el.currentTime = fileTime(s, startFilm);
    const source = ctx.createMediaElementSource(el);
    const made: AudioNode[] = [];
    const gain = this.fades(s, startFilm, when, ctxAt, made);
    this.audioStage(s, source, made).connect(gain);
    this.channelStage(s, gain, made, { startFilm, when, ctxAt });
    const voice: Voice = { el, source, gain, extra: made, sound: s, settled: 0, timer: 0 };
    /* started once its file is ready, where the film is then (a file not ready in time joins late, in step). Ready
       now, or on whichever of its events comes first; never twice; let go of with the voice (dropVoice) */
    const start = () => {
      if (!this.voices.includes(voice) || voice.ready !== start) return;
      el.removeEventListener('loadeddata', start);
      el.removeEventListener('canplay', start);
      voice.ready = undefined;
      const now = joinAt(s, heard, ctx.currentTime, r, startFilm);
      if (now == null) { this.dropVoice(voice); return; }
      if (Math.abs(el.currentTime - fileTime(s, now)) > DRIFT) el.currentTime = fileTime(s, now);
      el.playbackRate = stretchRate(s.speed, this.rate) ?? 1;
      void el.play().catch(() => {});
    };
    voice.timer = window.setTimeout(() => {
      if (!this.voices.includes(voice)) return;
      voice.ready = start;
      if (el.readyState >= 2) { start(); return; }
      el.addEventListener('loadeddata', start);
      el.addEventListener('canplay', start);
    }, Math.max(0, (when - ctx.currentTime) * 1000));
    this.voices.push(voice);
  }

  /** Each sound a media element plays, kept where the film is: put back when it drifts, let go when it has ended. */
  private keepVoices() {
    const heard = this.heardLine;
    const ctx = this.ctx;
    if (!heard || !ctx) return;
    /* the film second the mix plays now */
    const film = heard.t + (ctx.currentTime - heard.at) * this.rate;
    const now = performance.now();
    for (const v of [...this.voices]) {
      const s = v.sound;
      if (film >= s.at + lengthOf(s)) { this.dropVoice(v); continue; }
      if (film < s.at || v.el.paused || v.el.seeking || v.el.readyState < 2 || now - v.settled < SETTLE_MS) continue;
      const want = fileTime(s, film);
      if (Math.abs(v.el.currentTime - want) > DRIFT) { v.el.currentTime = want; v.settled = now; }
    }
  }

  private dropVoice(v: Voice) {
    window.clearTimeout(v.timer);
    if (v.ready) {
      v.el.removeEventListener('loadeddata', v.ready);
      v.el.removeEventListener('canplay', v.ready);
      v.ready = undefined;
    }
    v.el.pause();
    v.el.removeAttribute('src');
    v.el.load();
    try { v.source.disconnect(); v.gain.disconnect(); for (const node of v.extra) node.disconnect(); } catch { /* already apart */ }
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  pause() {
    this.pausedT = this.time();
    this.playing = false;
    this.starts += 1;
    window.clearInterval(this.checks);
    this.heardLine = null;
    this.stopNodes();
  }

  /** Fade the sounds playing on out over `seconds`: a seek's new sounds start as the old ones fall silent. */
  private fadeOutPlaying(seconds = SEEK_FADE) {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const end = now + Math.max(0, seconds);
    for (const [source, gain] of this.playingGains) {
      try {
        const g = gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(now);
        else { g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); }
        g.linearRampToValueAtTime(0, end);
        source.stop(end + 0.01);
      } catch { /* already stopped */ }
    }
    this.playingGains.clear();
  }

  /**
   * Move to `t` while playing, without tearing the sound: what plays on fades out over LEAD while the sounds of the new
   * place start there, so one hands over to the other with no gap and no click.
   */
  private retime(t: number) {
    const ctx = this.context();
    const measured = this.measuredLead();
    if (measured != null) this.lead = easedLead(this.lead, measured);
    this.fadeOutPlaying();
    const plan = seekPlan(t, this.duration, this.rate, this.lead ?? measured ?? 0, ctx.currentTime);
    this.heardLine = plan.heardLine;
    this.line = plan.line;
    this.started.clear();
    this.startDue();
    this.onAnchor?.(this.anchor()!);
  }

  /** Move to `t`; playing goes on from there, the sound handed over without a gap. */
  seek(t: number) {
    const clamped = Math.max(0, Math.min(t, this.duration));
    if (!this.playing) { this.pausedT = clamped; return; }
    if (this.heardLine && this.ctx?.state === 'running') this.retime(clamped);
    else this.play(clamped);
  }

  private stopNodes() {
    for (const node of this.playingNodes) { try { node.onended = null; node.stop(); } catch { /* already stopped */ } }
    this.playingNodes = [];
    this.playingGains.clear();
    for (const v of [...this.voices]) this.dropVoice(v);
    this.started.clear();
  }

  close() {
    this.pause();
    void this.ctx?.close();
    this.monitorGraph?.close();
    this.monitorGraph=undefined;
    this.buffers.clear();
    this.decodedBytes = 0;
    this.ctx = null;
    this.master = null;
    this.mix = null;
    this.analysers = null;
  }
}
