/**
 * Where a finished sound goes, and what the clip it becomes remembers.
 *
 * Two things are kept here, apart from the page that does the writing, so they can be checked without a film:
 * the record a made clip is born with (SPEC §12 — the panel's double-click back-fill reads it back), and the
 * operations that put the sound on the film the way the panel's 插入方式 asked (SPEC §9.3, §15.14).
 *
 * The record rides on the clip as `attrs['data-audio']`, which film.html keeps (`data-[a-z0-9-]+`,
 * src/film-doc.mjs) and the server's insert copies with the rest of the clip (studio/server/ops.mjs).
 */
import type { Op } from '../../api.ts';
import { audioMetaAttrs, type AudioNodeMeta, type AudioOrigin } from './audio-node-meta.ts';

/** The record a clip the panel made keeps: its own id, that the panel made it, and the request that did. */
export function audioMetaFor(taskId: string, origin: AudioOrigin): AudioNodeMeta {
  return { id: taskId, source: 'seedaudio', origin };
}

/**
 * A plan's operations with the record on every clip it inserts. The clip's own attributes are kept: the record
 * is one more of them, never a replacement.
 */
export function withAudioMetaOps(ops: readonly Op[], meta: AudioNodeMeta): Op[] {
  const attrs = audioMetaAttrs(meta);
  return ops.map((op) => (op.op === 'insert' && op.clip
    ? { ...op, clip: { ...op.clip, attrs: { ...(op.clip.attrs ?? {}), ...attrs } } }
    : op));
}

/** A track as far as this module needs one: where it is in film.html and what it is for. */
export interface SoundTrackLike {
  index: number;
  role?: string;
}

/**
 * The film.html index a new sound track opens at: right below the last sound track there is, which is where
 * the badges count a new one (lib/timeline-drag newTrackSide, 'audio'). With no sound track at all it opens
 * below the last track of any kind, and with no track at all at the top.
 */
export function newSoundTrackAt(model: readonly SoundTrackLike[]): number {
  const sounds = model.filter((track) => track.role === 'audio');
  const anchor = sounds.length ? Math.max(...sounds.map((track) => track.index)) : Math.max(-1, ...model.map((track) => track.index));
  return anchor + 1;
}
