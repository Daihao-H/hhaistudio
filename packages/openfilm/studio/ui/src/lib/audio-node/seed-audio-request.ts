/**
 * What the panel's forms mean as a request: the mode's own fields, plus the parts every mode shares.
 *
 * Kept apart from the drawing so the rules hold the same for the panel, the queue and the tests — a paragraph
 * break in the read-aloud box is a blank line, a caption cue is a dubbing piece with the subtitle's own times,
 * and a reference sound that is too long or the wrong kind is refused before anything is sent.
 */
import type { AudioGenMode } from './audio-node-meta.ts';
import type { SeedAudioForms, SmartForm } from './seed-audio-panel-store.ts';
import {
  referenceAudioProblem, seedAudioProblem, type DubSegment, type GenerateRequest, type MusicRequest, type TtsRequest,
} from './seed-audio-api.ts';

export type SeedAudioRequest = GenerateRequest | TtsRequest | { segments: DubSegment[]; voiceId: string; align: boolean } | MusicRequest;

export interface BuiltRequest {
  mode: AudioGenMode;
  request: SeedAudioRequest;
  /** What the queue list calls this job. */
  label: string;
}

export interface BuildProblem {
  problem: string;
}

/** The text of the read-aloud box as the service takes it: one entry per paragraph, blank lines between. */
export function ttsParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** How long the read-aloud will be, as the box shows it: Chinese reads at about four and a half characters a second. */
export function ttsEstimateSeconds(text: string, speed: number): number {
  const chars = text.replace(/\s/g, '').length;
  if (!chars || !Number.isFinite(speed) || speed <= 0) return 0;
  return chars / (4.5 * speed);
}

/** A caption cue as the panel receives it: the subtitle's text and where it sits on the video's own time. */
export interface CaptionCue {
  text: string;
  /** Seconds. */
  start: number;
  end: number;
}

/** The subtitle cues as dubbing pieces, in the order they are spoken; a cue with no text or no length is left out. */
export function dubSegmentsOf(cues: readonly CaptionCue[]): DubSegment[] {
  return cues
    .filter((cue) => typeof cue.text === 'string' && cue.text.trim() && Number.isFinite(cue.start)
      && Number.isFinite(cue.end) && cue.end > cue.start)
    .map((cue) => ({ text: cue.text.trim(), start: cue.start, end: cue.end }));
}

/** A piece's own length against its slot: how much faster than real time it must be read to fit. */
export function dubStretch(segment: DubSegment, readSeconds: number): number {
  const slot = segment.end - segment.start;
  if (!Number.isFinite(readSeconds) || readSeconds <= 0 || slot <= 0) return 1;
  return readSeconds / slot;
}

/** The speed a piece needs to fit its slot, capped at what the alignment allows (SPEC §7.3: 超长自动加速 ≤1.15×). */
export const DUB_MAX_SPEEDUP = 1.15;
export function dubSpeedup(readSeconds: number, slotSeconds: number): number {
  if (!Number.isFinite(readSeconds) || readSeconds <= 0 || !Number.isFinite(slotSeconds) || slotSeconds <= 0) return 1;
  return Math.min(DUB_MAX_SPEEDUP, Math.max(1, readSeconds / slotSeconds));
}

/** Whether a piece fits its slot without being rushed: it is longer than the slot, beyond what speeding up fixes. */
export function dubOverflows(readSeconds: number, slotSeconds: number): boolean {
  return Number.isFinite(readSeconds) && Number.isFinite(slotSeconds) && slotSeconds > 0
    && readSeconds / slotSeconds > DUB_MAX_SPEEDUP;
}

/** The reference sound the panel offers, as the checker wants it. */
export function referenceFile(smart: SmartForm, duration: number | undefined): { name: string; duration?: number } | null {
  if (!smart.referenceAudio) return null;
  return { name: smart.referenceAudio, duration };
}

export interface BuildInput {
  mode: AudioGenMode;
  forms: SeedAudioForms;
  smart: SmartForm;
  sampleRate: 44100 | 48000;
  /** How long the chosen reference sound is, when it is known. */
  referenceSeconds?: number;
}

/**
 * The request for the mode that is showing, or the reason it cannot be made. Everything the service would
 * refuse is refused here first, so nothing is sent for a request that cannot succeed (SPEC §15.15).
 */
export function buildRequest(input: BuildInput): BuiltRequest | BuildProblem {
  const { mode, forms, smart, sampleRate } = input;
  const reference = referenceFile(smart, input.referenceSeconds);
  const referenceProblem = referenceAudioProblem(reference);
  if (referenceProblem) return { problem: referenceProblem };

  if (mode === 'generate') {
    const f = forms.generate;
    const request: GenerateRequest = {
      prompt: f.prompt.trim(), duration: f.duration, sampleRate,
      ...(f.negativePrompt.trim() ? { negativePrompt: f.negativePrompt.trim() } : {}),
      ...(f.loop ? { loop: true } : {}),
      ...(reference ? { referenceAudio: reference.name } : {}),
    };
    const problem = seedAudioProblem(mode, request);
    if (problem) return { problem };
    return { mode, request, label: f.prompt.trim().slice(0, 24) || '声音' };
  }

  if (mode === 'tts') {
    const f = forms.tts;
    const request: TtsRequest = {
      text: ttsParagraphs(f.text), voiceId: f.voiceId, sampleRate,
      speed: f.speed, pitch: f.pitch, pauseStrength: f.pauseStrength,
    };
    const problem = seedAudioProblem(mode, request);
    if (problem) return { problem };
    return { mode, request, label: request.text[0].slice(0, 24) };
  }

  if (mode === 'dub') {
    const f = forms.dub;
    const request = { segments: f.segments, voiceId: f.voiceId, align: f.align, sampleRate };
    const problem = seedAudioProblem(mode, request);
    if (problem) return { problem };
    return { mode, request, label: `配音 ${request.segments.length} 段` };
  }

  const f = forms.music;
  const request: MusicRequest = {
    genre: f.genre, duration: f.duration, sampleRate,
    ...(f.mood ? { mood: f.mood } : {}),
    ...(f.key ? { key: f.key } : {}),
    bpm: f.bpm, withDrums: f.withDrums, withVocals: f.withVocals,
    ...(f.structure.length ? { structure: f.structure } : {}),
  };
  const problem = seedAudioProblem(mode, request);
  if (problem) return { problem };
  return { mode, request, label: `${f.genre} · ${f.bpm} BPM` };
}

/** The origin a finished clip keeps, so double-clicking it fills the panel back in (SPEC §12, §15.10). */
export function originOf(mode: AudioGenMode, forms: SeedAudioForms, model: string): {
  mode: AudioGenMode; model: string; prompt?: string; voiceId?: string; params: unknown;
} {
  if (mode === 'generate') {
    const f = forms.generate;
    return {
      mode, model, prompt: f.prompt,
      params: { prompt: f.prompt, negativePrompt: f.negativePrompt, duration: f.duration, loop: f.loop, clarity: f.clarity },
    };
  }
  if (mode === 'tts') {
    const f = forms.tts;
    return {
      mode, model, prompt: f.text, voiceId: f.voiceId,
      params: { text: f.text, voiceId: f.voiceId, speed: f.speed, pitch: f.pitch, pauseStrength: f.pauseStrength, autoCaptions: f.autoCaptions },
    };
  }
  if (mode === 'dub') {
    const f = forms.dub;
    return {
      mode, model, voiceId: f.voiceId,
      params: { segments: f.segments, voiceId: f.voiceId, align: f.align, source: f.source, segmentation: f.segmentation, original: f.original },
    };
  }
  const f = forms.music;
  return {
    mode, model,
    params: {
      genre: f.genre, mood: f.mood, bpm: f.bpm, key: f.key, duration: f.duration,
      withDrums: f.withDrums, withVocals: f.withVocals, structure: f.structure, autoMix: f.autoMix,
    },
  };
}
