// @ts-check
/**
 * What a tracking run locks onto, and the points its first frame is prompted with.
 *
 * The person drawn around, together with what they hold, is the case that goes wrong most often: the mask grows over
 * the held object (a pot, a cup, a tool), and a positive point on the object cannot be taken back afterwards. Three
 * ways of saying the object are kept, and the held object is its own region, not just a guess:
 *
 *   person-only   the person; the held region is told apart with negative points over it
 *   person+held   the person and what they hold; the held region is prompted as one positive point
 *   custom        only the points the person placed
 *
 * Points are normalized to the frame (x and y from 0 to 1), as the tracking routes take them. `promptForFrame` turns
 * them into the encoder's own labels: 1 positive, 0 negative, 2 and 3 the box's corners, and -1 the padding point a
 * propagating frame is prompted with — EdgeTAM's mask decoder needs exactly one such point; an empty prompt makes the
 * prompt encoder degenerate and the mask come out empty (the offline PoC's failure, and its fix).
 */

/** @typedef {'person-only' | 'person+held' | 'custom'} LockMode */
/** @typedef {{ x: number, y: number, kind: 'positive' | 'negative', id: string, source: 'held' | 'user' }} PromptPoint */
/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */
/** @typedef {{ mode: LockMode, rect: Rect | null, held: Rect | null, points: PromptPoint[] }} ObjectLock */
/** @typedef {{ points: { x: number, y: number }[], labels: number[], rect: Rect | null }} FramePrompt */

export const LOCK_MODES = Object.freeze(/** @type {LockMode[]} */ (['person-only', 'person+held', 'custom']));

/** @param {number} value */
const tenThousandths = (value) => Math.round(value * 1e4) / 1e4;

/**
 * A mode by its name, or a TypeError naming the three.
 * @param {unknown} raw
 * @returns {LockMode}
 */
export function lockMode(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!LOCK_MODES.includes(/** @type {LockMode} */ (text))) {
    throw new TypeError(`mode: ${LOCK_MODES.join(', ')}`);
  }
  return /** @type {LockMode} */ (text);
}

/** @param {unknown} value @param {string} name @returns {number} */
function unit(value, name) {
  const number = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(number) || number < 0 || number > 1) throw new TypeError(`${name}: a number from 0 to 1`);
  return number;
}

/**
 * A region of the frame, normalized: `{ x, y, w, h }`, `w` and `h` above 0, the whole of it inside the frame.
 * @param {unknown} raw @param {string} [name] @returns {Rect | null}
 */
export function rectOf(raw, name = 'rect') {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') throw new TypeError(`${name}: x, y, w and h are needed`);
  const box = /** @type {Record<string, unknown>} */ (raw);
  const x = unit(box.x, `${name}.x`);
  const y = unit(box.y, `${name}.y`);
  const w = unit(box.w, `${name}.w`);
  const h = unit(box.h, `${name}.h`);
  if (w <= 0 || h <= 0) throw new TypeError(`${name}: w and h are above 0`);
  if (x + w > 1 + 1e-6 || y + h > 1 + 1e-6) throw new TypeError(`${name}: the region stays inside the frame`);
  return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
}

/** @param {unknown} raw @returns {'positive' | 'negative'} */
function kindOf(raw) {
  if (raw === undefined || raw === null || raw === 'positive') return 'positive';
  if (raw === 'negative') return 'negative';
  throw new TypeError('point.kind: positive or negative');
}

/**
 * A point the person placed, named `user-<n>` when it has no name of its own.
 * @param {unknown} raw @param {number} index
 * @returns {PromptPoint}
 */
function userPoint(raw, index) {
  if (!raw || typeof raw !== 'object') throw new TypeError(`points[${index}]: a point`);
  const point = /** @type {Record<string, unknown>} */ (raw);
  const x = unit(point.x, `points[${index}].x`);
  const y = unit(point.y, `points[${index}].y`);
  const id = typeof point.id === 'string' && point.id.trim() ? point.id.trim() : `user-${index + 1}`;
  return { x, y, kind: kindOf(point.kind), id, source: 'user' };
}

/**
 * A lock as the page sent it, checked and complete: a mode (person-only when none is said), the person's region, the
 * held object's region, and the person's own points.
 * @param {unknown} raw
 * @returns {ObjectLock}
 */
export function normalizeObjectLock(raw) {
  if (!raw || typeof raw !== 'object') throw new TypeError('object: a lock with a mode');
  const source = /** @type {Record<string, unknown>} */ (raw);
  const mode = lockMode(source.mode ?? 'person-only');
  const rect = rectOf(source.rect, 'rect');
  const held = rectOf(source.held, 'held');
  /** @type {PromptPoint[]} */
  const points = [];
  if (source.points !== undefined && source.points !== null) {
    if (!Array.isArray(source.points)) throw new TypeError('points: a list of points');
    source.points.forEach((point, index) => points.push(userPoint(point, index)));
  }
  return { mode, rect, held, points };
}

/**
 * Negative points on a grid over a region — the held object, so a person-only lock leaves it out. One point in the
 * middle of each cell, kept off the region's very edge.
 * @param {Rect} rect @param {number} [cols] @param {number} [rows]
 * @returns {PromptPoint[]}
 */
export function negativeGrid(rect, cols = 3, rows = 3) {
  const across = Math.max(1, Math.round(cols));
  const down = Math.max(1, Math.round(rows));
  /** @type {PromptPoint[]} */
  const points = [];
  for (let row = 0; row < down; row += 1) {
    for (let col = 0; col < across; col += 1) {
      points.push({
        x: tenThousandths(rect.x + rect.w * ((col + 0.5) / across)),
        y: tenThousandths(rect.y + rect.h * ((row + 0.5) / down)),
        kind: 'negative',
        id: `held-${row}-${col}`,
        source: 'held',
      });
    }
  }
  return points;
}

/**
 * The points the mode itself places, before the person's own.
 * @param {ObjectLock} lock
 * @returns {PromptPoint[]}
 */
export function objectPoints(lock) {
  if (!lock.held) return [];
  if (lock.mode === 'person-only') return negativeGrid(lock.held);
  if (lock.mode === 'person+held') {
    return [{
      x: tenThousandths(lock.held.x + lock.held.w / 2),
      y: tenThousandths(lock.held.y + lock.held.h / 2),
      kind: 'positive',
      id: 'held-center',
      source: 'held',
    }];
  }
  return [];
}

/**
 * The prompt for one frame. A propagating frame is prompted with the padding point alone (the memory carries the
 * object); the first frame of a shot is prompted with the person's box and the lock's points.
 * @param {ObjectLock} lock @param {{ propagating?: boolean }} [options]
 * @returns {FramePrompt}
 */
export function promptForFrame(lock, { propagating = false } = {}) {
  if (propagating) return { points: [{ x: 0, y: 0 }], labels: [-1], rect: null };
  /** @type {{ x: number, y: number }[]} */
  const points = [];
  /** @type {number[]} */
  const labels = [];
  if (lock.rect) {
    /* SAM 2's box prompt: the top-left corner labelled 2, the bottom-right 3 */
    points.push(
      { x: lock.rect.x, y: lock.rect.y },
      { x: tenThousandths(lock.rect.x + lock.rect.w), y: tenThousandths(lock.rect.y + lock.rect.h) },
    );
    labels.push(2, 3);
  }
  for (const point of [...objectPoints(lock), ...lock.points]) {
    points.push({ x: point.x, y: point.y });
    labels.push(point.kind === 'negative' ? 0 : 1);
  }
  if (!points.length) throw new TypeError('object: a lock needs a box or a point to start from');
  return { points, labels, rect: lock.rect };
}

/**
 * A copy of the lock with another mode.
 * @param {ObjectLock} lock @param {unknown} mode
 * @returns {ObjectLock}
 */
export function setMode(lock, mode) {
  return { ...lock, mode: lockMode(mode) };
}

/**
 * A copy of the lock with the held object's region (or none, with null).
 * @param {ObjectLock} lock @param {unknown} raw
 * @returns {ObjectLock}
 */
export function setHeld(lock, raw) {
  return { ...lock, held: rectOf(raw, 'held') };
}

/** @param {ObjectLock} lock @returns {number} */
function nextUserNumber(lock) {
  let most = 0;
  for (const point of lock.points) {
    const match = /^user-(\d+)$/.exec(point.id);
    if (match) most = Math.max(most, Number(match[1]));
  }
  return most + 1;
}

/**
 * A copy of the lock with one more point of the person's.
 * @param {ObjectLock} lock @param {unknown} raw
 * @returns {ObjectLock}
 */
export function addPoint(lock, raw) {
  const point = userPoint(raw, lock.points.length);
  const id = lock.points.some((one) => one.id === point.id) ? `user-${nextUserNumber(lock)}` : point.id;
  return { ...lock, points: [...lock.points, { ...point, id }] };
}

/**
 * A copy of the lock without the point named `id`.
 * @param {ObjectLock} lock @param {string} id
 * @returns {ObjectLock}
 */
export function removePoint(lock, id) {
  return { ...lock, points: lock.points.filter((point) => point.id !== id) };
}
