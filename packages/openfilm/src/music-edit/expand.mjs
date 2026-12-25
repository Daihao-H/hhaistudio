// @ts-check
/**
 * One `musicEdit` clip as the sounds a player and an export play: each
 * segment of the selected version lifted onto the film's clock, with the
 * 30 ms ramps at its seams.
 *
 * This is the one expansion: `timeline.mjs` (the player's `sounds`) and the
 * export's `audioClips()` both read what it returns. A segment keeps the
 * source's own seconds (`from` / `to`), so a WAV's bar N sounds the same in
 * the preview as in the mix — no stretch, no pitch change.
 */

/** The seconds a version is on the film. @param {any} edit */
export function musicEditLength(edit) {
  const v = edit?.versions?.[edit?.selected ?? 0];
  return v ? v.actualMs / 1000 : 0;
}

/** @param {any} clip a sound clip with `musicEdit` @param {{ native?: number }} [options] the file's own length, s */
export function expandMusicEdit(clip, options = {}) {
  const edit = clip?.musicEdit;
  if (!edit) return [];
  const version = edit.versions?.[edit.selected ?? 0];
  if (!version) return [];
  const at = Number(clip.at ?? 0);
  const native = Number(options.native);
  const tailFade = version.tail?.kind === 'fade' ? Math.max(0, Number(version.tail.fadeOutMs ?? 600)) / 1000 : 0;
  const ms = (v) => Math.round(v * 1000) / 1000;
  return version.segments.map((/** @type {any} */ s, /** @type {number} */ i) => {
    const inFade = i > 0 ? Math.max(0, Number(version.seams?.[i - 1]?.fadeMs ?? 0)) / 1000 : 0;
    const outFade = i < version.segments.length - 1
      ? Math.max(0, Number(version.seams?.[i]?.fadeMs ?? 0)) / 1000 : tailFade;
    /* the seam is a real crossfade: this segment starts `inFade` before its place and plays `inFade` past its
       planned end, so the previous segment's fade-out and this one's fade-in sound over each other. The clip's
       end stays the version's: the first segment is not moved, and every later one is moved back by what it
       adds. The file's end is the limit. */
    const start = s.atMs / 1000 - inFade;
    const from = s.fromMs / 1000;
    const to = Math.min(native > 0 ? native : Infinity, s.toMs / 1000 + inFade);
    const fade = [inFade, outFade];
    return {
      index: i,
      at: ms(at + start),
      from: ms(from),
      to: ms(to),
      length: Math.max(0, ms(to - from)),
      fade: fade[0] > 0 || fade[1] > 0 ? fade : null,
    };
  });
}
