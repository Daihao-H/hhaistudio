/**
 * What a track's head shows: the marks a reader can see on it — the role's badge, whether it is locked or hidden,
 * whether a source monitor's picture or sound is patched to it, and whether it carries a level.
 *
 * Pure, so the head's rules live in one place and can be tested apart from the timeline that draws it. The component
 * only draws what it is told: the head is a row of marks, and this says which marks belong on it.
 *
 * The two ideas of "the track that is targeted" (the place the next placement goes) and "the track a source is patched
 * to" are different, and this keeps them apart: the patch is a side of the source, the target is a place.
 */

/** A track's role: picture (footage, stills, pages) or sound. */
export type TrackHeadRole = 'mg' | 'video' | 'audio';

/** The side of a source that is patched to a track: its picture or its sound. */
export type TrackPatchSide = 'video' | 'audio';

export interface TrackHeadInput {
  /** The track's role: what it holds (lib/timeline-layout's `role`). */
  role: TrackHeadRole;
  /** The badge the head shows (V1, A2…); the timeline's own naming of the row. */
  badge: string;
  /** The track is locked: nothing on it changes until it is unlocked. */
  locked?: boolean;
  /** The track is hidden: it is not drawn in the picture, and its clips are left exactly as they are. */
  hidden?: boolean;
  /** A source monitor's picture or sound is patched to this track. */
  patched?: TrackPatchSide | null;
}

export interface TrackHeadState {
  /** The badge the head shows. */
  badge: string;
  /** The track is locked. */
  locked: boolean;
  /** The track is hidden. */
  hidden: boolean;
  /** The side of the source patched to this track, or null when none is. */
  patched: TrackPatchSide | null;
  /** The head shows a level: only a sound track carries sound to show. */
  showLevel: boolean;
}

/**
 * The patch a track shows: a source's picture goes to a picture track, its sound to a sound track. A patch that names
 * the other kind of track is nothing to show there (the source monitor refuses it, lib/source-patch).
 */
export function trackPatchSideOf(role: TrackHeadRole, patched: TrackPatchSide | null | undefined): TrackPatchSide | null {
  if (patched === 'audio') return role === 'audio' ? 'audio' : null;
  if (patched === 'video') return role === 'audio' ? null : 'video';
  return null;
}

/** The head's marks: what is drawn on it, and what it says about itself. */
export function trackHeadState(input: TrackHeadInput): TrackHeadState {
  return {
    badge: input.badge.trim(),
    locked: Boolean(input.locked),
    hidden: Boolean(input.hidden),
    patched: trackPatchSideOf(input.role, input.patched),
    showLevel: input.role === 'audio',
  };
}
