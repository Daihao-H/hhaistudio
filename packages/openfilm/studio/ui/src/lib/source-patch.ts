/**
 * Source patching (plan §6, M2-1): the tracks a source monitor's input is patched to. A patch names a film.html track
 * by index, or is empty — there the placement's own rule decides (a picture goes to the lowest picture track, a sound
 * to the first sound track with room). A patch that names a locked track is refused, never passed over to another
 * track: a person who patched a track means that track.
 *
 * Everything here is plain data, so the cycle and the refusal can be tested without a document or a UI.
 */

export type SourcePatchRole = 'video' | 'audio';

/** Which track each side of a source goes to; null = the placement's own rule for that role. */
export interface SourcePatch {
  video: number | null;
  audio: number | null;
}

export const NO_SOURCE_PATCH: SourcePatch = { video: null, audio: null };

/** A track a patch may name: its film.html index, the badge the track's head shows, and whether it is locked. */
export interface PatchTrack {
  index: number;
  label: string;
  locked?: boolean;
}

/** The side of the source that is patched: a sound file is audio, everything else (picture, page, still) is video. */
export function patchRoleOf(kind: string): SourcePatchRole {
  return kind === 'audio' ? 'audio' : 'video';
}

/** Whether the side applies to this source at all (a sound has no picture, a picture has no sound of its own). */
export function patchApplies(kind: string, role: SourcePatchRole): boolean {
  return patchRoleOf(kind) === role;
}

/**
 * The next patch in the cycle a press goes through: the role's tracks in order, then off (null) and round again. A
 * patch that names a track no longer there starts the cycle over.
 */
export function nextPatch(tracks: readonly PatchTrack[], current: number | null): number | null {
  const at = current == null ? -1 : tracks.findIndex((track) => track.index === current);
  const next = tracks[at + 1];
  return next ? next.index : null;
}

/**
 * The track a patch names: null when it is empty (the caller uses its own rule), the index when it is a live track,
 * and a refusal when it names a track that is locked (or one that is gone).
 */
export function patchTargetOf(
  tracks: readonly PatchTrack[],
  patch: number | null,
): { track: number | null } | { error: 'locked' | 'not-found' } {
  if (patch == null) return { track: null };
  const found = tracks.find((track) => track.index === patch);
  if (!found) return { error: 'not-found' };
  if (found.locked) return { error: 'locked' };
  return { track: found.index };
}
