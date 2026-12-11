/**
 * The AI page's deliveries (方案二 §2.5): what a made thing can be delivered to, and the shape each delivery takes.
 *
 * Everything here is plain values — no Studio, no server — so the page's three buttons can be checked without a
 * browser: a voice is never put on the canvas, a sound lands on the sound track that has the other sounds, a thing
 * made in another project is brought in before it is used, and the node a delivery leaves on the canvas is the shape
 * the canvas itself keeps (`lib/canvas.ts`, the server's `parseCanvas`).
 *
 * The calls themselves are in the components (`components/ai/ResultStrip.tsx`); this module only says what to call.
 */
import type { CanvasMade } from '../api.ts';
import type { MakeKind } from './canvas.ts';

/** Where a made thing can be delivered: the canvas, the timeline, the library. */
export type AiDeliverTarget = 'canvas' | 'timeline' | 'library';

/**
 * What the AI page hands the project to put a made thing on the timeline: the file, the kind of thing it is, and — when
 * it was made in another project — the project it has to be brought in from.
 */
export interface AiTimelineMedia {
  path: string;
  make: CanvasMade['make'];
  project?: string;
  durationMs?: number;
}

/**
 * The one way a made thing goes on the timeline: the project's own insertion (ProjectView's `addMedia`, the same one
 * the media pane's "+" uses), asked by a click and never by the page itself.
 */
export type AiAddToTimeline = (media: AiTimelineMedia) => void | Promise<boolean>;

/** The three places, in the order the buttons are drawn. */
export const AI_DELIVER_TARGETS: readonly AiDeliverTarget[] = ['canvas', 'timeline', 'library'];

/**
 * The places a made thing may go (方案二 §2.5): a voice is heard, not seen, so it goes to the timeline and to the
 * library and never to the canvas (D-V2). Everything else goes everywhere.
 */
export function aiDeliverTargets(make: CanvasMade['make']): readonly AiDeliverTarget[] {
  return make === 'tts' ? ['timeline', 'library'] : AI_DELIVER_TARGETS;
}

/** What a made thing becomes on the timeline: a sound is heard, the rest is seen. */
export function aiDeliverClipKind(make: CanvasMade['make']): 'audio' | 'video' {
  return make === 'sfx' || make === 'music' || make === 'tts' ? 'audio' : 'video';
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;

/** What a file is, by its ending: a picture, a clip, a sound, or something Studio does not play. */
export function aiDeliverKindOf(path: string): 'image' | 'video' | 'audio' | 'other' {
  if (IMAGE_EXT.test(path)) return 'image';
  if (VIDEO_EXT.test(path)) return 'video';
  if (AUDIO_EXT.test(path)) return 'audio';
  return 'other';
}

/**
 * What a file is on the timeline: a picture is a clip of a picture (a still has no end of its own), a sound is a
 * sound, anything else is not on the timeline at all.
 */
export function aiDeliverClipKindOfSrc(path: string): 'video' | 'audio' | 'other' {
  const kind = aiDeliverKindOf(path);
  if (kind === 'image' || kind === 'video') return 'video';
  if (kind === 'audio') return 'audio';
  return 'other';
}

/** A file's name, as the pane calls it. */
export function aiDeliverFileName(path: string): string {
  return path.split('/').pop() ?? path;
}

/**
 * Whether a made thing has to be brought into this project before it is used: one made here is already here, one
 * made elsewhere is copied in (`api.bringMade`) and lands on a path of this project.
 */
export function aiDeliverNeedsBring(made: Pick<CanvasMade, 'project'>, projectId: string): boolean {
  return Boolean(made.project) && made.project !== projectId;
}

/**
 * Where on the timeline a thing goes, in the shape the library drawer takes (`lib/seed-audio.ts`): the time in ms
 * and the track it goes on. Nothing said means the place is left to the server.
 */
export function aiDeliverPlacement(atMs?: number, track?: number): { atMs?: number; track?: number } {
  const out: { atMs?: number; track?: number } = {};
  if (typeof atMs === 'number' && Number.isFinite(atMs)) out.atMs = Math.round(atMs);
  if (typeof track === 'number' && Number.isFinite(track)) out.track = Math.round(track);
  return out;
}

/** One clip of a film, as far as a delivery needs to know it. */
export interface AiFilmClip {
  src?: string;
  /** when it starts, in seconds */
  at?: number;
  /** the part of the file it plays, in seconds */
  time?: number[];
}

/** One track of a film. */
export interface AiFilmTrack {
  clips?: AiFilmClip[];
}

/** A film, as far as a delivery needs to know it. */
export interface AiFilm {
  tracks?: AiFilmTrack[];
}

/** When a clip ends, in ms: where it starts plus the part of the file it plays. */
function clipEndMs(clip: AiFilmClip): number {
  const at = typeof clip.at === 'number' && Number.isFinite(clip.at) ? clip.at : 0;
  const time = Array.isArray(clip.time) ? clip.time : [];
  const dur = time.length > 1 && typeof time[1] === 'number' && typeof time[0] === 'number' ? time[1] - time[0] : 0;
  return (at + dur) * 1000;
}

/**
 * Where on the timeline a thing of that kind goes: on the last track that already has one of that kind, after what
 * is there. Nothing of that kind yet: the place is left open, and the server opens a track of its own
 * (`studio/server/ops.mjs`, the `insert` operation).
 */
export function aiDeliverTimelineSpot(film: AiFilm | null | undefined, kind: 'audio' | 'video'): { atMs?: number; track?: number } {
  const tracks = film?.tracks ?? [];
  let chosen = -1;
  for (let i = 0; i < tracks.length; i += 1) {
    const clips = tracks[i]?.clips ?? [];
    if (clips.some((clip) => aiDeliverClipKindOfSrc(String(clip.src ?? '')) === kind)) chosen = i;
  }
  if (chosen < 0) return {};
  const clips = tracks[chosen]?.clips ?? [];
  const endMs = clips.reduce((most, clip) => Math.max(most, clipEndMs(clip)), 0);
  return aiDeliverPlacement(endMs, chosen);
}

/** The node a delivery leaves on the canvas: the shape `lib/canvas.ts` keeps. */
export interface AiCanvasNode {
  id: string;
  x: number;
  y: number;
  make: MakeKind;
  versions?: string[];
  path?: string;
  prompt?: string;
  model?: string;
}

/** A card on the canvas is 350 high, and the room between two of them is 80 (`studio/server/canvas.mjs`). */
const CANVAS_CARD_H = 350;
const CANVAS_GAP = 80;

/** One node of a board, as far as a delivery needs to know it. */
export interface AiCanvasNodeLike {
  id?: string;
  x?: number;
  y?: number;
}

/**
 * The node a made thing leaves on the canvas (方案二 §2.5): what it made, the file it made, and the words and the
 * model it was asked with. The board keeps it under `versions`; the file is also its `path`, so the canvas shows it.
 *
 * It is put below the nodes that are there (never on one of them), and its id is one that is not taken.
 */
export function aiDeliverCanvasNode(
  made: Pick<CanvasMade, 'make' | 'prompt' | 'model'>,
  path: string,
  nodes: readonly AiCanvasNodeLike[] = [],
  now: number = Date.now(),
): AiCanvasNode {
  const taken = new Set(nodes.map((node) => String(node.id ?? '')));
  const base = `ai_${now.toString(36)}`;
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}_${n}`;

  const xs = nodes.map((node) => (typeof node.x === 'number' && Number.isFinite(node.x) ? node.x : 0));
  const ys = nodes.map((node) => (typeof node.y === 'number' && Number.isFinite(node.y) ? node.y : 0));
  const x = xs.length ? Math.min(...xs) : 0;
  const y = ys.length ? Math.max(...ys) + CANVAS_CARD_H + CANVAS_GAP : 0;

  return {
    id,
    x,
    y,
    make: made.make,
    versions: [path],
    path,
    ...(made.prompt ? { prompt: made.prompt } : {}),
    ...(made.model ? { model: made.model } : {}),
  };
}

/**
 * The clip a thing becomes on the timeline: the file it is, and — for a picture, which has no end of its own — the
 * length it is shown for (four seconds, as a picture dropped on the timeline is; `lib/asset-timeline.ts`).
 */
export function aiDeliverClipElement(path: string): { src: string; time?: [number, number] } {
  if (aiDeliverKindOf(path) === 'image') return { src: path, time: [0, 4] };
  return { src: path };
}

/**
 * Whether two made things may be compared: they must be of one kind (a picture and a clip are not a comparison),
 * and neither may be a file Studio does not play.
 */
export function aiDeliverSameKind(a: Pick<CanvasMade, 'path'>, b: Pick<CanvasMade, 'path'>): boolean {
  const kind = aiDeliverKindOf(a.path);
  return kind !== 'other' && kind === aiDeliverKindOf(b.path);
}

/**
 * Two made things, the earlier one first: what was there before, and what is there now. Which is earlier is said
 * by the time each landed at, not by the order the page heard of them.
 */
export function aiComparePair(a: CanvasMade, b: CanvasMade): { before: CanvasMade; after: CanvasMade } {
  return a.at <= b.at ? { before: a, after: b } : { before: b, after: a };
}
