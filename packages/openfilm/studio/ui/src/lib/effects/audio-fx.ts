import type { FilmAudioFx, FilmEqBand } from '../../../../../src/film-doc.d.mts';
import type { ClipEdit } from '../film-clip-edits';
import type { EffectParamValue } from './model.ts';

export const AUDIO_FX_KINDS = ['eq', 'compressor', 'gate', 'limiter'] as const;
export type AudioFxKind = typeof AUDIO_FX_KINDS[number];
export const EQ_BAND_TYPES = ['highpass', 'lowpass', 'peaking', 'lowshelf', 'highshelf'] as const;
const MAX_PROCESSORS = 200;
const MAX_EQ_BANDS = 6;

const AUDIO_FX_DEFAULTS = {
  compressor: { thresholdDb: -18, ratio: 4, attackMs: 10, releaseMs: 250, kneeDb: 6, makeupDb: 0 },
  gate: { thresholdDb: -50, attackMs: 10, releaseMs: 250 },
  limiter: { ceilingDb: -1, releaseMs: 60 },
} as const;

const eqBand = (): FilmEqBand => ({ type: 'peaking', freq: 1000, q: 1, gainDb: 0 });

function createAudioFx(kind: AudioFxKind): FilmAudioFx {
  if (kind === 'eq') return { type: 'eq', params: { bands: [eqBand()] } };
  if (kind === 'compressor') return { type: kind, params: { ...AUDIO_FX_DEFAULTS.compressor } };
  if (kind === 'gate') return { type: kind, params: { ...AUDIO_FX_DEFAULTS.gate } };
  return { type: kind, params: { ...AUDIO_FX_DEFAULTS.limiter } };
}

export function addAudioFx(chain: readonly FilmAudioFx[], kind: AudioFxKind): FilmAudioFx[] {
  return chain.length >= MAX_PROCESSORS ? [...chain] : [...chain, createAudioFx(kind)];
}

export function removeAudioFx(chain: readonly FilmAudioFx[], index: number): FilmAudioFx[] {
  return index < 0 || index >= chain.length ? [...chain] : chain.filter((_, i) => i !== index);
}

export function moveAudioFx(chain: readonly FilmAudioFx[], from: number, to: number): FilmAudioFx[] {
  if (from < 0 || from >= chain.length) return [...chain];
  const next = [...chain];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item!);
  return next;
}

export function audioFxParamsOf(item: FilmAudioFx): Record<string, EffectParamValue> {
  return item.type === 'eq' ? {} : { ...AUDIO_FX_DEFAULTS[item.type], ...item.params };
}

export function setAudioFxParam(
  chain: readonly FilmAudioFx[], index: number, key: string, value: EffectParamValue,
): FilmAudioFx[] {
  const item = chain[index];
  if (!item || item.type === 'eq' || !Object.hasOwn(AUDIO_FX_DEFAULTS[item.type], key)) return [...chain];
  const previous = audioFxParamsOf(item)[key];
  if (typeof previous !== typeof value || typeof value === 'number' && !Number.isFinite(value)) return [...chain];
  return chain.map((entry, i) => i === index
    ? { ...entry, params: { ...entry.params, [key]: value } } as FilmAudioFx
    : entry);
}

export function addEqBand(chain: readonly FilmAudioFx[], processorIndex: number): FilmAudioFx[] {
  const item = chain[processorIndex];
  if (item?.type !== 'eq' || item.params.bands.length >= MAX_EQ_BANDS) return [...chain];
  return chain.map((entry, i) => i === processorIndex && entry.type === 'eq'
    ? { ...entry, params: { bands: [...entry.params.bands, eqBand()] } }
    : entry);
}

export function removeEqBand(chain: readonly FilmAudioFx[], processorIndex: number, bandIndex: number): FilmAudioFx[] {
  const item = chain[processorIndex];
  if (item?.type !== 'eq' || bandIndex < 0 || bandIndex >= item.params.bands.length) return [...chain];
  return chain.map((entry, i) => i === processorIndex && entry.type === 'eq'
    ? { ...entry, params: { bands: entry.params.bands.filter((_, b) => b !== bandIndex) } }
    : entry);
}

export function setEqBandParam(
  chain: readonly FilmAudioFx[], processorIndex: number, bandIndex: number, key: string, value: EffectParamValue,
): FilmAudioFx[] {
  const item = chain[processorIndex];
  const band = item?.type === 'eq' ? item.params.bands[bandIndex] : undefined;
  if (!band || !['type', 'freq', 'q', 'gainDb'].includes(key)) return [...chain];
  if (key === 'type') {
    if (typeof value !== 'string' || !EQ_BAND_TYPES.includes(value as FilmEqBand['type'])) return [...chain];
  } else if (typeof value !== 'number' || !Number.isFinite(value)) return [...chain];
  return chain.map((entry, i) => i === processorIndex && entry.type === 'eq'
    ? { ...entry, params: { bands: entry.params.bands.map((current, b) => b === bandIndex ? { ...current, [key]: value } : current) } }
    : entry);
}

export function audioFxEdit(
  loc: string, nextChain: readonly FilmAudioFx[], previousChain: readonly FilmAudioFx[] | null | undefined,
): ClipEdit[] {
  if (JSON.stringify(nextChain) === JSON.stringify(previousChain ?? [])) return [];
  return [{
    loc,
    prop: 'audioFx',
    value: nextChain.length ? [...nextChain] : null,
    ...(previousChain != null ? { from: [...previousChain] } : { from: null }),
  }];
}
