/**
 * One audio clip's own record: what made it, what was learnt about it, and how it was reshaped.
 *
 * Both levels of the audio module read and write this one shape — the floating toolbar (内容解析 / 截取 / 变速 /
 * 音频分轨 / AI 分镜 / 加入素材库 / 导出) and the SeedAudio generation panel. The panel's double-click backfill and
 * "regenerate" come from `origin`; the toolbar's cached analysis and the panel's caption/voice-over work share
 * `analysis`, so the same clip is never analysed twice.
 *
 * It lives on the clip itself, as `attrs['data-audio']`: a `data-[a-z0-9-]+` attribute survives the film's own
 * read/write (src/film-doc.mjs `KEPT_ATTRIBUTE`), is not one of the reserved names (`data-source`, `data-origin`,
 * `data-eid`, `data-openfilm-*`), and JSON with double quotes is written in single quotes so it reads back as
 * written — the same way Studio's own `data-props` and `data-chart` ride along.
 */

/** The four ways the SeedAudio panel makes sound. */
export type AudioGenMode = 'generate' | 'tts' | 'dub' | 'music';

/** The panel's four modes, in the order the mode select offers them. */
export const AUDIO_GEN_MODES: readonly AudioGenMode[] = ['generate', 'tts', 'dub', 'music'];

/** Where an audio clip came from. */
export type AudioNodeSource = 'import' | 'seedaudio' | 'stem' | 'trim' | 'tts';

/** One said word (or CJK character run) with its own times, in seconds — an ASR transcript. */
export interface TranscriptSeg {
  text: string;
  start: number;
  end: number;
}

/** What was learnt about the sound; every field is optional, because each analyser can be missing. */
export interface AudioAnalysis {
  transcript?: TranscriptSeg[];
  bpm?: number;
  beats?: number[];
  lufs?: number;
  silence?: [number, number][];
  tags?: string[];
}

/** How the sound was reshaped on the timeline. */
export interface AudioTransform {
  speed: number;
  pitchLock: boolean;
  trim?: [number, number];
}

/** The generation request that made the clip, enough to fill the panel back in and to run it again. */
export interface AudioOrigin {
  mode: AudioGenMode;
  model: string;
  prompt?: string;
  voiceId?: string;
  params: unknown;
}

/** An audio clip's record (SPEC §12). */
export interface AudioNodeMeta {
  id: string;
  source: AudioNodeSource;
  origin?: AudioOrigin;
  analysis?: AudioAnalysis;
  transform?: AudioTransform;
  /** The clip this one was separated from, when it is a stem. */
  parentId?: string;
}

/** The clip attribute the record is kept in. */
export const AUDIO_META_ATTR = 'data-audio';

const SOURCES: readonly AudioNodeSource[] = ['import', 'seedaudio', 'stem', 'trim', 'tts'];

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isMode = (v: unknown): v is AudioGenMode => typeof v === 'string' && (AUDIO_GEN_MODES as readonly string[]).includes(v);
const isSource = (v: unknown): v is AudioNodeSource => typeof v === 'string' && (SOURCES as readonly string[]).includes(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]);

function transcriptOf(value: unknown): TranscriptSeg[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.flatMap((one) => {
    if (!isRecord(one) || typeof one.text !== 'string' || !finite(one.start) || !finite(one.end)) return [];
    return [{ text: one.text, start: one.start, end: one.end }];
  });
  return out.length === value.length ? out : undefined;
}

/** `analysis` as read: anything missing or malformed is simply left out, never guessed. */
function analysisOf(value: unknown): AudioAnalysis | undefined {
  if (!isRecord(value)) return undefined;
  const out: AudioAnalysis = {};
  const transcript = transcriptOf(value.transcript);
  if (transcript) out.transcript = transcript;
  if (finite(value.bpm)) out.bpm = value.bpm;
  if (Array.isArray(value.beats) && value.beats.every(finite)) out.beats = value.beats as number[];
  if (finite(value.lufs)) out.lufs = value.lufs;
  if (Array.isArray(value.silence) && value.silence.every(pair)) out.silence = value.silence as [number, number][];
  if (Array.isArray(value.tags) && value.tags.every((t) => typeof t === 'string')) out.tags = value.tags as string[];
  return Object.keys(out).length ? out : undefined;
}

/** `transform` as read: a speed is required, so a record without one is not a transform. */
function transformOf(value: unknown): AudioTransform | undefined {
  if (!isRecord(value) || !finite(value.speed) || value.speed <= 0) return undefined;
  const out: AudioTransform = { speed: value.speed, pitchLock: value.pitchLock === true };
  if (pair(value.trim)) out.trim = value.trim;
  return out;
}

/** `origin` as read: the mode and model are what the panel needs to fill itself back in. */
function originOf(value: unknown): AudioOrigin | undefined {
  if (!isRecord(value) || !isMode(value.mode) || typeof value.model !== 'string' || !value.model) return undefined;
  const out: AudioOrigin = { mode: value.mode, model: value.model, params: value.params ?? null };
  if (typeof value.prompt === 'string') out.prompt = value.prompt;
  if (typeof value.voiceId === 'string') out.voiceId = value.voiceId;
  return out;
}

/**
 * The record a clip carries, or null when it carries none (or one that cannot be read). Never throws: a clip whose
 * attribute was hand-edited or written by an older build keeps working, it just has no record.
 */
export function parseAudioMeta(attrs: Record<string, string> | null | undefined): AudioNodeMeta | null {
  const raw = attrs?.[AUDIO_META_ATTR];
  if (typeof raw !== 'string' || !raw) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id || !isSource(value.source)) return null;
  const out: AudioNodeMeta = { id: value.id, source: value.source };
  const origin = originOf(value.origin);
  if (origin) out.origin = origin;
  const analysis = analysisOf(value.analysis);
  if (analysis) out.analysis = analysis;
  const transform = transformOf(value.transform);
  if (transform) out.transform = transform;
  if (typeof value.parentId === 'string' && value.parentId) out.parentId = value.parentId;
  return out;
}

/** The attributes a record is written as: just the one, so a clip's other attributes are left as they were. */
export function audioMetaAttrs(meta: AudioNodeMeta): Record<string, string> {
  return { [AUDIO_META_ATTR]: JSON.stringify(meta) };
}

/** A record for a clip that has none yet. */
export function newAudioMeta(id: string, source: AudioNodeSource): AudioNodeMeta {
  return { id, source };
}

/**
 * A record with one part changed, or a new one when the clip had none. The id and the source are what the record
 * is; they are not changed here.
 */
export function withAudioMeta(
  current: AudioNodeMeta | null | undefined, id: string, source: AudioNodeSource,
  change: (meta: AudioNodeMeta) => AudioNodeMeta,
): AudioNodeMeta {
  return change(current ?? newAudioMeta(id, source));
}

/** Whether the clip's record says the sound was reshaped (a speed other than 1, or a trim). */
export function isReshaped(meta: AudioNodeMeta | null | undefined): boolean {
  const t = meta?.transform;
  if (!t) return false;
  return t.speed !== 1 || t.pitchLock || Boolean(t.trim);
}

/** Whether the record already holds an analysis worth reusing, so the same sound is not analysed twice. */
export function hasAnalysis(meta: AudioNodeMeta | null | undefined): boolean {
  const a = meta?.analysis;
  return Boolean(a && (a.transcript || a.beats || a.silence || a.tags || finite(a.lufs) || finite(a.bpm)));
}
