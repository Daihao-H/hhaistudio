// @ts-check
/**
 * Where a video's shots change, from one small signature per sampled frame.
 *
 * A signature is the frame's grey-level histogram, normalized to a distribution: cheap to keep for every frame of a
 * clip and steady against motion, which a pixel difference is not. Two signatures are compared by total variation —
 * half their L1 distance, 0 for the same picture and 1 for two that share no grey level.
 *
 * A change is found in three passes:
 *   1. an abrupt cut: one frame's distance at or above `hardCut`;
 *   2. flash suppression: a spike that the picture comes back from (a camera flash, a one- or two-frame white) is
 *      not a cut — the frame after it is close to the frame before it again;
 *   3. a dissolve: a window of frames with steady change that adds up to a new picture, with no abrupt cut inside it.
 *      A crossfade moves one way — the window's two ends are as far apart as its steps add up to — while a pan or a
 *      camera move doubles back, so the steps add up to more than the ends. `dissolveEndpoint` and `dissolveStraight`
 *      keep motion from reading as a dissolve.
 * Changes nearer than `minShot` seconds are one change (the stronger one), so a flicker does not make two shots.
 *
 * A tracking run must not carry its memory across these: see tracking-session.mjs.
 */

/** @typedef {{ width: number, height: number, data: Uint8Array }} GrayFrame */
/** @typedef {{ bins: Float64Array, mean: number }} Signature */
/** @typedef {{ frame: number, at: number, score: number, kind: 'cut' | 'dissolve' }} ShotCut */
/** @typedef {{ from: number, to: number, start: number, end: number }} Shot */
/**
 * @typedef {object} ShotOptions
 * @property {number} [fps]               sampled frames per second (times are `frame / fps`)
 * @property {number} [hardCut]           total variation that is a cut (0.45; two different shots are usually > 0.6)
 * @property {number} [flashLookahead]    frames looked past a spike for the picture coming back (2)
 * @property {number} [flashReturn]       fraction of `hardCut` under which the picture counts as back (0.6)
 * @property {number} [minShot]           shortest shot, seconds (0.6)
 * @property {number} [dissolveWindow]    frames a dissolve is measured over (8)
 * @property {number} [dissolveTotal]     summed change over that window that is a dissolve (0.45)
 * @property {number} [dissolveFloor]     change per frame that counts towards a dissolve (0.02)
 * @property {number} [dissolveEndpoint]  how far the window's two ends must differ (0.45)
 * @property {number} [dissolveStraight]  the most the steps may add up to over the ends' distance (3; a crossfade is ~1)
 */

const DEFAULTS = Object.freeze({
  fps: 12,
  hardCut: 0.45,
  flashLookahead: 2,
  flashReturn: 0.6,
  minShot: 0.6,
  dissolveWindow: 8,
  dissolveTotal: 0.45,
  dissolveFloor: 0.02,
  dissolveEndpoint: 0.45,
  dissolveStraight: 3,
});

/** @param {unknown} value @param {number} fallback @param {number} least */
function atLeast(value, fallback, least) {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(least, number);
}

/** @param {number} value */
const thousandths = (value) => Math.round(value * 1000) / 1000;

/**
 * A frame's signature: its grey-level histogram over `bins` bins, each bin the share of the picture in it, and the
 * picture's mean grey.
 * @param {GrayFrame} frame @param {number} [bins]
 * @returns {Signature}
 */
export function frameSignature(frame, bins = 16) {
  const width = Math.round(Number(frame?.width));
  const height = Math.round(Number(frame?.height));
  const count = Math.max(1, Math.round(bins));
  const data = frame?.data;
  if (!(width > 0) || !(height > 0) || !data || data.length < width * height) {
    throw new TypeError('frame: a grey frame of width × height bytes');
  }
  const pixels = width * height;
  const hist = new Float64Array(count);
  let sum = 0;
  for (let i = 0; i < pixels; i += 1) {
    const value = data[i];
    sum += value;
    /* 255 belongs to the last bin, not past it */
    const bin = Math.min(count - 1, Math.floor((value * count) / 256));
    hist[bin] += 1;
  }
  for (let bin = 0; bin < count; bin += 1) hist[bin] /= pixels;
  return { bins: hist, mean: sum / pixels };
}

/**
 * How far two signatures are apart: half their L1 distance (total variation), 0 to 1.
 * @param {Signature} a @param {Signature} b
 */
export function signatureDistance(a, b) {
  const count = Math.min(a?.bins?.length ?? 0, b?.bins?.length ?? 0);
  if (!count) return 0;
  let l1 = 0;
  for (let bin = 0; bin < count; bin += 1) l1 += Math.abs(a.bins[bin] - b.bins[bin]);
  return Math.min(1, l1 / 2);
}

/**
 * The shot changes among a video's sampled frames.
 * @param {Signature[]} signatures   one per sampled frame, in order
 * @param {ShotOptions} [options]
 * @returns {{ frames: number, fps: number, cuts: ShotCut[], shots: Shot[] }}
 */
export function detectShots(signatures, options = {}) {
  const fps = atLeast(options.fps, DEFAULTS.fps, 0.01);
  const hardCut = atLeast(options.hardCut, DEFAULTS.hardCut, 0);
  const flashLookahead = Math.round(atLeast(options.flashLookahead, DEFAULTS.flashLookahead, 0));
  const flashReturn = atLeast(options.flashReturn, DEFAULTS.flashReturn, 0);
  const minShot = atLeast(options.minShot, DEFAULTS.minShot, 0);
  const window = Math.round(atLeast(options.dissolveWindow, DEFAULTS.dissolveWindow, 2));
  const dissolveTotal = atLeast(options.dissolveTotal, DEFAULTS.dissolveTotal, 0);
  const dissolveFloor = atLeast(options.dissolveFloor, DEFAULTS.dissolveFloor, 0);
  const dissolveEndpoint = atLeast(options.dissolveEndpoint, DEFAULTS.dissolveEndpoint, 0);
  const dissolveStraight = atLeast(options.dissolveStraight, DEFAULTS.dissolveStraight, 1);

  const list = Array.isArray(signatures) ? signatures : [];
  const count = list.length;
  /** distance[frame] is between `frame - 1` and `frame` */
  const distance = new Float64Array(count);
  for (let frame = 1; frame < count; frame += 1) distance[frame] = signatureDistance(list[frame - 1], list[frame]);

  /** @type {{ frame: number, score: number, kind: 'cut' | 'dissolve' }[]} */
  const abrupt = [];
  for (let frame = 1; frame < count; frame += 1) {
    if (distance[frame] < hardCut) continue;
    /* a flash: the picture is back a frame or two later (a white frame, a camera flash, a burst). Both edges of
       the spike are tested — the way in (the frame before it is where the picture comes back to) and the way out
       (the frame after it is where the picture was before the spike). */
    let flash = false;
    for (let ahead = 1; ahead <= flashLookahead; ahead += 1) {
      if (frame + ahead < count && signatureDistance(list[frame - 1], list[frame + ahead]) < hardCut * flashReturn) {
        flash = true;
        break;
      }
      if (frame - 1 - ahead >= 0 && signatureDistance(list[frame], list[frame - 1 - ahead]) < hardCut * flashReturn) {
        flash = true;
        break;
      }
    }
    if (!flash) abrupt.push({ frame, score: distance[frame], kind: 'cut' });
  }

  /** @type {{ frame: number, score: number, kind: 'cut' | 'dissolve' }[]} */
  const gradual = [];
  /* a dissolve needs a window of picture before it to be measured against */
  for (let start = window; start + window <= count; start += 1) {
    const end = start + window;
    if (abrupt.some((cut) => cut.frame >= start && cut.frame < end)) continue;
    let total = 0;
    let above = 0;
    for (let frame = start; frame < end; frame += 1) {
      total += distance[frame];
      if (distance[frame] >= dissolveFloor) above += 1;
    }
    /* steady change, frame after frame, not one flicker inside a window of stills; and one way — the ends as far
       apart as the steps add up to, as a crossfade is, not doubled back as a pan is */
    if (total < dissolveTotal || above < Math.ceil(window * 0.75)) continue;
    const endpoint = signatureDistance(list[start - 1], list[end - 1]);
    if (endpoint < dissolveEndpoint || total > endpoint * dissolveStraight) continue;
    gradual.push({ frame: start + Math.floor(window / 2), score: total, kind: 'dissolve' });
    /* one dissolve, one change: the windows that follow are the same transition seen further along */
    start += window * 2 - 1;
  }

  /* two changes nearer than the shortest shot are one: the stronger stands */
  const leastFrames = Math.max(1, Math.round(minShot * fps));
  /** @type {{ frame: number, score: number, kind: 'cut' | 'dissolve' }[]} */
  const kept = [];
  for (const cut of [...abrupt, ...gradual].sort((a, b) => a.frame - b.frame || b.score - a.score)) {
    /* a change on the first or the very last frame is the clip's edge, not a shot of its own */
    if (cut.frame <= 0 || cut.frame >= count - 1) continue;
    const last = kept[kept.length - 1];
    if (last && cut.frame - last.frame < leastFrames) {
      if (cut.score > last.score) kept[kept.length - 1] = cut;
      continue;
    }
    kept.push(cut);
  }

  const at = (/** @type {number} */ frame) => thousandths(frame / fps);
  /** @type {Shot[]} */
  const shots = [];
  let from = 0;
  for (const cut of kept) {
    shots.push({ from, to: cut.frame, start: at(from), end: at(cut.frame) });
    from = cut.frame;
  }
  if (count > from) shots.push({ from, to: count, start: at(from), end: at(count) });

  return {
    frames: count,
    fps,
    cuts: kept.map((cut) => ({ frame: cut.frame, at: at(cut.frame), score: thousandths(cut.score), kind: cut.kind })),
    shots,
  };
}
