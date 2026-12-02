/**
 * The stretch of a sound's file a clip's waveform draws, as the timeline draws it: from where the clip starts in its
 * source (`inMs`) for how much of it (`durMs`), while a trim or a speed is being pulled (`live`).
 *
 * A left trim moves the in point by the film time taken off, times the clip's own speed (a sped-up clip covers more
 * source per film second); a right trim just shortens the window. A speed in hand compresses the same source into the
 * new film length. Pure, so the window's accuracy is testable: the waveform must cover exactly the source the clip will
 * play, within a frame (well under 10 ms).
 */
export type WaveWindowInput = {
  /** Where the committed clip starts in its file (ms). */
  trimFromMs: number;
  /** The clip as written: start and end on the film (ms). */
  committedStartMs: number;
  committedEndMs: number;
  /** The clip as drawn while a hand is on it (ms). */
  startMs: number;
  endMs: number;
  /** The clip's own speed (source per film second), at least 1 when absent. */
  speed: number;
  /** Whether the edge in hand changes the clip's speed rather than trimming it. */
  speedLive: boolean;
};

export type WaveWindow = { inMs: number; durMs: number; thumbSpeed: number };

export function waveWindowMs(input: WaveWindowInput): WaveWindow {
  const { trimFromMs, committedStartMs, committedEndMs, startMs, endMs, speedLive } = input;
  const ownSpeed = typeof input.speed === 'number' && input.speed > 0 ? input.speed : 1;
  /* a speed in hand keeps the clip's source and changes its length: the same source, squeezed or spread */
  const thumbSpeed = speedLive
    ? ((committedEndMs - committedStartMs) * ownSpeed) / Math.max(1, endMs - startMs)
    : ownSpeed;
  /* a left trim moves the in point; a right trim leaves it alone */
  const inMs = trimFromMs + (!speedLive && endMs === committedEndMs ? (startMs - committedStartMs) * ownSpeed : 0);
  const durMs = (endMs - startMs) * thumbSpeed;
  return { inMs, durMs, thumbSpeed };
}
