// @ts-check
/** @typedef {{ width: number, height: number, data: Uint8Array }} GrayFrame */
/** @typedef {{ x: number, y: number, w: number, h: number }} Roi */
/** @typedef {{ x: number, y: number, width: number, height: number, data: Uint8Array, sum: number, sumSq: number }} Template */
/** @typedef {{ t: number, x: number, y: number, confidence: number }} TrackPoint */
/** @typedef {{ t: number, v: [number, number] }} MotionKey */

/** @param {unknown} value @param {number} fallback */
const finite = (value, fallback) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** @param {GrayFrame} frame @param {Roi} raw @returns {Template} */
export function frameTemplate(frame, raw) {
  const x = Math.round(finite(raw.x, -1) * frame.width);
  const y = Math.round(finite(raw.y, -1) * frame.height);
  const width = Math.round(finite(raw.w, 0) * frame.width);
  const height = Math.round(finite(raw.h, 0) * frame.height);
  if (width < 4 || height < 4) throw new Error('tracking feature size is too small');
  if (x < 0 || y < 0 || x + width > frame.width || y + height > frame.height) throw new Error('tracking feature must be inside the frame');
  const data = new Uint8Array(width * height);
  let sum = 0, sumSq = 0;
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const value = frame.data[(y + row) * frame.width + x + col];
    data[row * width + col] = value;
    sum += value;
    sumSq += value * value;
  }
  if (sumSq - sum * sum / data.length < 1e-9) throw new Error('tracking feature has no contrast');
  return { x, y, width, height, data, sum, sumSq };
}

/** @param {number} w @param {number} h @param {Uint8Array} data */
function integrals(w, h, data) {
  const stride = w + 1;
  const sum = new Float64Array((w + 1) * (h + 1));
  const squares = new Float64Array(sum.length);
  for (let y = 0; y < h; y++) {
    let rowSum = 0, rowSq = 0;
    for (let x = 0; x < w; x++) {
      const value = data[y * w + x];
      rowSum += value;
      rowSq += value * value;
      const at = (y + 1) * stride + x + 1;
      sum[at] = sum[at - stride] + rowSum;
      squares[at] = squares[at - stride] + rowSq;
    }
  }
  return { sum, squares, stride };
}

/** @param {Float64Array} values @param {number} stride @param {number} x @param {number} y @param {number} w @param {number} h */
function area(values, stride, x, y, w, h) {
  return values[(y + h) * stride + x + w] - values[y * stride + x + w]
    - values[(y + h) * stride + x] + values[y * stride + x];
}

/** @param {GrayFrame} frame @param {Template} template @param {{ x: number, y: number }} previous @param {number} radius */
export function matchTemplate(frame, template, previous, radius) {
  if (frame.width < template.width || frame.height < template.height) return null;
  const { sum, squares, stride } = integrals(frame.width, frame.height, frame.data);
  const count = template.width * template.height;
  const minX = Math.max(0, Math.floor(previous.x - radius));
  const maxX = Math.min(frame.width - template.width, Math.ceil(previous.x + radius));
  const minY = Math.max(0, Math.floor(previous.y - radius));
  const maxY = Math.min(frame.height - template.height, Math.ceil(previous.y + radius));
  let best = null;
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    let cross = 0;
    for (let row = 0; row < template.height; row++) {
      const frameAt = (y + row) * frame.width + x;
      const templateAt = row * template.width;
      for (let col = 0; col < template.width; col++) cross += frame.data[frameAt + col] * template.data[templateAt + col];
    }
    const frameSum = area(sum, stride, x, y, template.width, template.height);
    const frameSq = area(squares, stride, x, y, template.width, template.height);
    const numerator = cross - template.sum * frameSum / count;
    const denominator = Math.sqrt(Math.max(0, template.sumSq - template.sum * template.sum / count)
      * Math.max(0, frameSq - frameSum * frameSum / count));
    if (denominator < 1e-9) continue;
    const rawScore = numerator / denominator;
    const score = rawScore > 1 - 1e-10 ? 1 : Math.max(-1, rawScore);
    if (!best || score > best.score) best = { x, y, score };
  }
  return best;
}

/** @param {TrackPoint[]} points @param {number} window @returns {TrackPoint[]} */
export function smoothPoints(points, window) {
  if (points.length < 2 || window <= 1) return points.map((point) => ({ ...point }));
  const radius = Math.max(1, Math.floor(window / 2));
  const smoothed = points.map((point, i) => {
    let x = 0, y = 0, count = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(points.length - 1, i + radius); j++) {
      x += points[j].x;
      y += points[j].y;
      count++;
    }
    return { ...point, x: x / count, y: y / count };
  });
  smoothed[0] = { ...points[0] };
  smoothed[smoothed.length - 1] = { ...points[points.length - 1] };
  return smoothed;
}

/**
 * @param {TrackPoint[]} points
 * @param {{ width: number, height?: number, stageWidth?: number, matrix?: [number, number, number, number], stabilize?: boolean, maxKeys?: number }} options
 */
export function motionFromPoints(points, options) {
  if (points.length < 2) return { keys: [], lowConfidence: 0 };
  let lowConfidence = 0;
  /** @type {TrackPoint[]} */
  const held = [];
  for (const [i, point] of points.entries()) {
    if (point.confidence >= 0.6) held.push({ ...point });
    else {
      lowConfidence++;
      const previous = held[i - 1] ?? point;
      held.push({ ...point, x: previous.x, y: previous.y });
    }
  }
  const smoothed = smoothPoints(held, options.stabilize ? 15 : 3);
  const first = /** @type {TrackPoint} */ (smoothed[0]);
  const height = options.height ?? options.width;
  const [a, b, c, d] = options.matrix ?? [options.stageWidth ?? options.width, 0, 0, options.stageWidth ?? options.width];
  const sign = options.stabilize ? -1 : 1;
  /** @param {number} x @param {number} y @returns {[number, number]} */
  const displacement = (x, y) => {
    const dx = sign * (a * x / options.width + c * y / height);
    const dy = sign * (b * x / options.width + d * y / height);
    return [dx || 0, dy || 0];
  };
  const maxKeys = Math.max(2, Math.min(1000, Math.floor(finite(options.maxKeys, 240))));
  const step = Math.max(1, Math.ceil((smoothed.length - 1) / (maxKeys - 1)));
  /** @type {MotionKey[]} */
  const keys = [];
  for (let i = 0; i < smoothed.length; i += step) {
    const point = smoothed[i];
    keys.push({ t: point.t, v: displacement(point.x - first.x, point.y - first.y) });
  }
  const last = /** @type {TrackPoint} */ (smoothed.at(-1));
  if (keys.at(-1)?.t !== last.t) keys.push({ t: last.t, v: displacement(last.x - first.x, last.y - first.y) });
  return { keys, lowConfidence };
}
