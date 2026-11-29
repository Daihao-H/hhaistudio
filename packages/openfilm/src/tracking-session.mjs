// @ts-check
/**
 * A tracking run's state across a video's shots.
 *
 * EdgeTAM's memory is what makes a mask stay on its object from frame to frame — and what carries the old picture
 * over a cut. A new shot must start from a fresh memory and a fresh prompt, or the mask lands on whatever is where the
 * old object was. `TrackSession` owns that decision:
 *
 *   - it keeps the memory bank (at most `limit` frames, 7 as EdgeTAM's spatial memory);
 *   - `beginFrame` answers whether a frame crosses into another shot, and if so clears the bank and resets the state;
 *   - with the default `pause` policy the run stops at the cut until `confirmPrompt` says what the object is in the
 *     new shot; with `continue` the last prompt is re-applied and the run goes on.
 *
 * The caller tracks a frame only when the answer's `action` is `keep` or `continue`; `pause` means the frame is the
 * new shot's first and waits for the person (or for the caller's own automatic prompt).
 */

/** @typedef {import('./shot-detect.mjs').Shot} Shot */
/** @typedef {{ frame: number, shot: number, boundary: boolean, reset: boolean, action: 'keep' | 'pause' | 'continue', prompt: unknown }} FrameStep */

/**
 * The frames a tracker remembers, oldest dropped first. Contents are the tracker's own (memory tokens, position
 * encodings, the object pointer); the session only counts and clears them.
 */
export class MemoryBank {
  /** @param {number} [limit] */
  constructor(limit = 7) {
    const count = Number.isFinite(limit) ? Math.round(/** @type {number} */ (limit)) : 7;
    this.limit = Math.max(1, count);
    /** @type {unknown[]} */
    this.frames = [];
  }

  get size() {
    return this.frames.length;
  }

  /** @param {unknown} entry */
  add(entry) {
    this.frames.push(entry);
    while (this.frames.length > this.limit) this.frames.shift();
    return this;
  }

  clear() {
    this.frames.length = 0;
    return this;
  }
}

/**
 * @param {unknown} raw @returns {Shot}
 */
function shotOf(raw) {
  if (!raw || typeof raw !== 'object') throw new TypeError('shots: each shot needs from and to');
  const source = /** @type {Record<string, unknown>} */ (raw);
  const from = Number(source.from);
  const to = Number(source.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from) {
    throw new TypeError('shots: each shot needs from and to, to above from');
  }
  return { from, to, start: Number(source.start) || 0, end: Number(source.end) || 0 };
}

export class TrackSession {
  /**
   * @param {{ shots: Shot[] | { shots: Shot[] }, policy?: 'pause' | 'continue', limit?: number }} options
   */
  constructor({ shots, policy = 'pause', limit = 7 }) {
    const list = Array.isArray(shots) ? shots : shots?.shots;
    if (!Array.isArray(list) || !list.length) throw new TypeError('shots: at least one shot');
    this.shots = list.map(shotOf).sort((a, b) => a.from - b.from);
    if (policy !== 'pause' && policy !== 'continue') throw new TypeError("policy: 'pause' or 'continue'");
    /** @type {'pause' | 'continue'} */
    this.policy = policy;
    this.memory = new MemoryBank(limit);
    /** the shot the run is in */
    this.shot = 0;
    /** `tracking`, or `awaiting-prompt` after a cut under the pause policy */
    this.state = /** @type {'tracking' | 'awaiting-prompt'} */ ('tracking');
    /** how many cuts the run has reset across */
    this.resets = 0;
    /** the prompt the person last confirmed (`promptForFrame`'s answer, or the lock itself) */
    this.prompt = /** @type {unknown} */ (null);
  }

  /** Whether the run is stopped at a cut, waiting for `confirmPrompt`. */
  get pending() {
    return this.state === 'awaiting-prompt';
  }

  /**
   * The shot a frame is in: the one whose `[from, to)` holds it; before the first or after the last, the nearest.
   * @param {number} frame
   */
  shotAt(frame) {
    const at = Number(frame);
    if (!Number.isFinite(at)) throw new TypeError('frame: a frame number');
    const last = this.shots.length - 1;
    if (at < this.shots[0].from) return 0;
    if (at >= this.shots[last].to) return last;
    for (let index = last; index >= 0; index -= 1) {
      if (at >= this.shots[index].from) return index;
    }
    return 0;
  }

  /**
   * Where the run is at `frame`, and what it must do: carry the memory on, wait at a cut, or start the new shot.
   * @param {number} frame @returns {FrameStep}
   */
  beginFrame(frame) {
    const shot = this.shotAt(frame);
    if (shot !== this.shot) {
      this.shot = shot;
      /* a cut: the old picture's memory would land the mask on the wrong thing */
      this.memory.clear();
      this.resets += 1;
      if (this.policy === 'pause') {
        this.state = 'awaiting-prompt';
        this.prompt = null;
        return { frame, shot, boundary: true, reset: true, action: 'pause', prompt: null };
      }
      return { frame, shot, boundary: true, reset: true, action: 'continue', prompt: this.prompt };
    }
    if (this.state === 'awaiting-prompt') {
      return { frame, shot, boundary: false, reset: false, action: 'pause', prompt: null };
    }
    return { frame, shot, boundary: false, reset: false, action: 'keep', prompt: this.prompt };
  }

  /**
   * The person said what the object is in the new shot: the run goes on from `frame`.
   * @param {number} frame @param {unknown} [prompt]
   * @returns {FrameStep}
   */
  confirmPrompt(frame, prompt = null) {
    if (prompt !== null && prompt !== undefined) this.prompt = prompt;
    this.state = 'tracking';
    return { frame, shot: this.shotAt(frame), boundary: false, reset: false, action: 'continue', prompt: this.prompt };
  }

  /**
   * Keeps a tracked frame's memory — only while the run is going, never while it waits at a cut.
   * @param {unknown} entry
   */
  remember(entry) {
    if (this.state !== 'tracking') return false;
    this.memory.add(entry);
    return true;
  }
}
