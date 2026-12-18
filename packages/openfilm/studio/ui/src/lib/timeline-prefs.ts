/**
 * The timeline's switches, kept on this machine across projects, in the toolbar's order, on by default:
 *   · `magnet` (主轨磁吸): the main track (the lowest picture track) stays closed up — a clip put on it goes in between,
 *     one deleted or taken off it closes up after it, a trim or a new speed there moves what follows. Off, the main
 *     track is like the others (lib/timeline-edit);
 *   · `snap` (自动吸附): drags line up with edges and the playhead; off means "it lands exactly where I let go";
 *   · `linkage` (联动): titles, overlays and sounds riding on a main-track clip move with it, and the titles and
 *     overlays go with it (a sound stays);
 *   · `dragCopy` (拖拽复制): the modifier held while dragging a clip to copy it, in Settings › Keyboard shortcuts;
 *   · `disc` (Shift+单击片段的圆盘): which of the disc's sectors ⇧-click a clip draws (an audio clip's eleven, a
 *     video clip's twelve — the audio-node toolbar's actions ride on them too);
 *   · `autoCrossfade` (落位自动淡化): a clip dropped over the tail of the one before it stays on that track and the two
 *     crossfade (the runtime's own fade), instead of the incoming clip opening a track beside it;
 *   · `crossfadeControls` (淡化控件): the crossfade ramps' hands and tension dots, the clips' fade dots, and the menus
 *     and double clicks on them are drawn. Off, only the ramps stay — they are what the player plays, not a control.
 *   · `detachAudio` (默认音视频分离): a video with sound put on the timeline splits into a silent picture clip and a
 *     linked (`data-link`) sound clip, PR 式默认分离（执行书 §7）。Off, it stays one compound clip; clips already
 *     split keep their links either way.
 *
 * Clips sharing a `data-link` (a video and its detached sound) are always selected and edited together; ⌥-click picks
 * one alone. The inspector reads the switches too (a slower speed pushes the next clip only with the magnet on), so a
 * change is told to everyone listening.
 */
import { useSyncExternalStore } from 'react';

import type { ClipCommandId } from './clip-commands.ts';
import type { Switches } from './timeline-edit.ts';

/** The modifier that copies a clip dragged with it held. */
export type DragCopyMod = 'alt' | 'ctrl' | 'meta' | 'none';
export const DRAG_COPY_MODS: readonly DragCopyMod[] = ['alt', 'ctrl', 'meta', 'none'];

/** The disc's commands, in its own order (lib/clip-commands: the audio-node's six sit between picture and duplicate);
    Settings › Keyboard shortcuts lets a person keep any of them (one at least). */
export const DISC_COMMANDS: readonly ClipCommandId[] = [
  'speed', 'volume', 'subtitle', 'picture',
  'analyze', 'trim', 'stem', 'storyboard', 'library', 'export',
  'duplicate', 'remove',
];

/**
 * The one curve a clip shows inside itself (the clip menu's "show clip keyframes"). A clip shows at most one of these
 * at a time, so curves of different scales never share one rectangle; the choice is remembered per clip id, on this
 * machine only — it is never written to film.html and never an undo step. `timeRemap` is the clip's speed band, read
 * from and written to the same `timeRemap` model the player uses. `balance` is the clip's pan: film.html keeps one
 * balance for the whole clip and no keyframe list, so its slot draws a flat line the hand moves left and right (a whole
 * clip panned), and it takes no points.
 */
export const CLIP_CURVE_KEYS = ['opacity', 'translate.x', 'translate.y', 'scale', 'rotate', 'gainDb', 'balance', 'timeRemap'] as const;
export type ClipCurveKey = (typeof CLIP_CURVE_KEYS)[number];
export type ClipCurveChannels = Readonly<Record<string, ClipCurveKey>>;

export type TimelinePrefs = {
  snap: boolean; magnet: boolean; linkage: boolean; dragCopy: DragCopyMod; timeRemapSpeedLabels: boolean;
  /** The sectors ⇧-click a clip draws (lib/clip-commands). */
  disc: readonly ClipCommandId[];
  /** A clip dropped over the one before it crossfades on that track (on by default). */
  autoCrossfade: boolean;
  /** The fade and crossfade controls are drawn (on by default): hands, tension dots and the clips' fade dots. */
  crossfadeControls: boolean;
  /** A video with sound put on the timeline splits into silent picture + linked sound (on by default, §7.4). */
  detachAudio: boolean;
  /** Personified cursors drawn while an agent writes film.html (lib/agent-cursors). */
  agentCursors: boolean;
  /** How many of those cursors may be on screen at once (1..6, clamped by lib/agent-cursors). */
  agentCursorCount: number;
  /** The one curve each clip shows, by clip id: `{ clipId: key }`; no entry = no curve. */
  clipCurveChannels: ClipCurveChannels;
};
type Pref = 'snap' | 'magnet' | 'linkage' | 'timeRemapSpeedLabels' | 'autoCrossfade' | 'crossfadeControls' | 'agentCursors' | 'detachAudio';

const DEFAULTS: TimelinePrefs = {
  snap: true, magnet: true, linkage: true, dragCopy: 'alt', timeRemapSpeedLabels: false,
  disc: DISC_COMMANDS, autoCrossfade: true, crossfadeControls: true, agentCursors: true, agentCursorCount: 3,
  detachAudio: true,
  clipCurveChannels: {},
};
const KEY: Record<Exclude<keyof TimelinePrefs, 'agentCursorCount'>, string> = {
  snap: 'openfilm.timeline.snap',
  /* new keys: the main track came back on 10-19 with its magnet and linkage, so choices made for the switches before
     do not carry over */
  magnet: 'openfilm.timeline.mainTrackMagnet',
  linkage: 'openfilm.timeline.mainTrackLinkage',
  dragCopy: 'openfilm.timeline.dragCopy',
  timeRemapSpeedLabels: 'openfilm.timeline.timeRemapSpeedLabels',
  disc: 'openfilm.timeline.disc',
  autoCrossfade: 'openfilm.timeline.autoCrossfade',
  crossfadeControls: 'openfilm.timeline.crossfadeControls',
  detachAudio: 'openfilm.timeline.detachAudio',
  agentCursors: 'openfilm.timeline.agentCursors',
  clipCurveChannels: 'openfilm.timeline.clipCurveChannels',
};
const AGENT_CURSOR_COUNT_KEY = 'openfilm.timeline.agentCursorCount';

/** Without localStorage (private window), the choices last this session. */
const memory: Partial<TimelinePrefs> = {};
const listeners = new Set<() => void>();
let current: TimelinePrefs | null = null;

function read(pref: Pref): boolean {
  try {
    const raw = localStorage.getItem(KEY[pref]);
    if (raw != null) return raw !== '0';
  } catch { /* no localStorage: this session's choice */ }
  return memory[pref] ?? DEFAULTS[pref];
}

function readDragCopy(): DragCopyMod {
  try {
    const raw = localStorage.getItem(KEY.dragCopy);
    if (raw != null && (DRAG_COPY_MODS as readonly string[]).includes(raw)) return raw as DragCopyMod;
  } catch { /* no localStorage: this session's choice */ }
  return memory.dragCopy ?? DEFAULTS.dragCopy;
}

/** The disc's sectors a stored list names, in the disc's order; a list kept before 1.0.7 says `fade` where the disc now makes subtitles. */
export function discFromStored(parsed: unknown): readonly ClipCommandId[] | null {
  if (!Array.isArray(parsed)) return null;
  const migrated = parsed.includes('subtitle') ? parsed : parsed.map((id) => (id === 'fade' ? 'subtitle' : id));
  const kept = DISC_COMMANDS.filter((id) => migrated.includes(id));
  return kept.length ? kept : null;
}

/** The disc's commands kept, in the disc's order, and at least one (settings never lets the last go). */
function readDisc(): readonly ClipCommandId[] {
  try {
    const raw = localStorage.getItem(KEY.disc);
    if (raw != null) {
      const kept = discFromStored(JSON.parse(raw));
      if (kept) return kept;
    }
  } catch { /* no localStorage, or a value that is not a list: the default */ }
  const kept = memory.disc;
  return kept?.length ? kept : DEFAULTS.disc;
}

/** The cursor count, as a number in 1..6; a bad stored value falls back to the default. */
function readAgentCursorCount(): number {
  const fallback = memory.agentCursorCount ?? DEFAULTS.agentCursorCount;
  try {
    const raw = localStorage.getItem(AGENT_CURSOR_COUNT_KEY);
    if (raw != null) {
      const n = Number(raw);
      if (Number.isFinite(n)) return Math.max(1, Math.min(6, Math.round(n)));
    }
  } catch { /* no localStorage: this session's choice */ }
  return fallback;
}

/** One stored choice, kept only when it names a channel this build draws. */
function clipCurveChannelsOf(parsed: unknown): ClipCurveChannels | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out: Record<string, ClipCurveKey> = {};
  for (const [clipId, key] of Object.entries(parsed)) {
    if (clipId && typeof key === 'string' && (CLIP_CURVE_KEYS as readonly string[]).includes(key)) out[clipId] = key as ClipCurveKey;
  }
  return out;
}

/** Each clip's shown curve, as this machine remembers it. */
function readClipCurveChannels(): ClipCurveChannels {
  try {
    const raw = localStorage.getItem(KEY.clipCurveChannels);
    if (raw != null) {
      const kept = clipCurveChannelsOf(JSON.parse(raw));
      if (kept) return kept;
    }
  } catch { /* no localStorage, or a value that is not an object: this session's choice */ }
  return memory.clipCurveChannels ?? DEFAULTS.clipCurveChannels;
}

export function readTimelinePrefs(): TimelinePrefs {
  current ??= {
    snap: read('snap'), magnet: read('magnet'), linkage: read('linkage'), dragCopy: readDragCopy(),
    timeRemapSpeedLabels: read('timeRemapSpeedLabels'), disc: readDisc(), autoCrossfade: read('autoCrossfade'),
    crossfadeControls: read('crossfadeControls'), agentCursors: read('agentCursors'), agentCursorCount: readAgentCursorCount(),
    detachAudio: read('detachAudio'),
    clipCurveChannels: readClipCurveChannels(),
  };
  return current;
}

/** What an edit is planned by (lib/timeline-edit Switches), from the switches. */
export function switchesOf(prefs: Pick<TimelinePrefs, 'magnet' | 'linkage'>): Switches {
  return { magnet: prefs.magnet, linkage: prefs.linkage };
}

export function writeTimelinePref(pref: Pref, on: boolean): void {
  memory[pref] = on;
  try {
    localStorage.setItem(KEY[pref], on ? '1' : '0');
  } catch { /* not stored: `memory` has it */ }
  current = { ...readTimelinePrefs(), [pref]: on };
  for (const fn of listeners) fn();
}

/** How many personified cursors the agent's edits may draw (Settings › Advanced). */
export function writeAgentCursorCount(count: number): void {
  const kept = Math.max(1, Math.min(6, Math.round(count)));
  memory.agentCursorCount = kept;
  try {
    localStorage.setItem(AGENT_CURSOR_COUNT_KEY, String(kept));
  } catch { /* not stored: `memory` has it */ }
  current = { ...readTimelinePrefs(), agentCursorCount: kept };
  for (const fn of listeners) fn();
}

/** The modifier a dragged clip is copied with (Settings › Keyboard shortcuts). */
export function writeDragCopy(mod: DragCopyMod): void {
  memory.dragCopy = mod;
  try {
    localStorage.setItem(KEY.dragCopy, mod);
  } catch { /* not stored: `memory` has it */ }
  current = { ...readTimelinePrefs(), dragCopy: mod };
  for (const fn of listeners) fn();
}

/** The disc's sectors (Settings › Keyboard shortcuts): the last one cannot be taken away. */
export function writeDiscCommands(ids: readonly ClipCommandId[]): void {
  const kept = DISC_COMMANDS.filter((id) => ids.includes(id));
  if (!kept.length) return;
  memory.disc = kept;
  try {
    localStorage.setItem(KEY.disc, JSON.stringify(kept));
  } catch { /* not stored: `memory` has it */ }
  current = { ...readTimelinePrefs(), disc: kept };
  for (const fn of listeners) fn();
}

/**
 * The one curve a clip shows, by clip id (null clears it). A clip has one slot, so choosing a channel replaces the
 * previous one; the map is the only place this lives — no undo step, no film.html field.
 */
export function writeClipCurveChannel(clipId: string, key: ClipCurveKey | null): void {
  if (!clipId) return;
  const next: Record<string, ClipCurveKey> = { ...readTimelinePrefs().clipCurveChannels };
  if (key) next[clipId] = key;
  else delete next[clipId];
  memory.clipCurveChannels = next;
  try {
    localStorage.setItem(KEY.clipCurveChannels, JSON.stringify(next));
  } catch { /* not stored: `memory` has it */ }
  current = { ...readTimelinePrefs(), clipCurveChannels: next };
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The switches, kept up to date wherever one is changed. */
export function useTimelinePrefs(): TimelinePrefs {
  return useSyncExternalStore(subscribe, readTimelinePrefs, () => DEFAULTS);
}
