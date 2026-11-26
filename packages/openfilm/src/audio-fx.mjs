// @ts-check

/** @typedef {'highpass' | 'lowpass' | 'peaking' | 'lowshelf' | 'highshelf'} EqType */
/** @typedef {{ type: EqType, freq: number, q: number, gainDb: number }} EqBand */
/** @typedef {{ thresholdDb: number, ratio: number, attackMs: number, releaseMs: number, kneeDb: number, makeupDb: number }} Compressor */
/** @typedef {{ thresholdDb: number, attackMs: number, releaseMs: number }} Gate */
/** @typedef {{ ceilingDb: number, releaseMs: number }} Limiter */
/** @typedef {{ type: 'eq', params: { bands: EqBand[] } } | { type: 'compressor', params: Compressor } | { type: 'gate', params: Gate } | { type: 'limiter', params: Limiter }} AudioFx */
/** @typedef {{ path: string, text: string }} AudioFxProblem */

const EQ_TYPES = /** @type {const} */ (['highpass', 'lowpass', 'peaking', 'lowshelf', 'highshelf']);
/** @param {unknown} value @returns {value is Record<string, any>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const fmt = (/** @type {number} */ value) => {
  const rounded = Number(value.toFixed(4));
  return Math.abs(rounded) < 0.0001 && value !== 0 ? value.toExponential(3) : String(rounded || 0);
};

/** @param {unknown} value */
function shown(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return String(value);
}

/**
 * @param {unknown} value @param {string} path @param {number} fallback @param {number} min @param {number} max
 * @param {AudioFxProblem[]} problems
 */
function readNumber(value, path, fallback, min, max, problems) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    problems.push({ path, text: `must be a finite number (received ${shown(value)})` });
    return fallback;
  }
  if (value < min || value > max) {
    problems.push({ path, text: `must be from ${min} to ${max} (received ${value})` });
    return fallback;
  }
  return value;
}

/** @param {Record<string, any>} value @param {string[]} allowed @param {string} path @param {AudioFxProblem[]} problems */
function checkKeys(value, allowed, path, problems) {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) problems.push({ path, text: `takes ${allowed.join(', ')} only (received ${extra.join(', ')})` });
}

/**
 * @param {unknown} value @param {string} path @param {AudioFxProblem[]} problems @param {number} [maxBands]
 * @returns {EqBand[]}
 */
export function normalizeEq(value, path, problems, maxBands = 6) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push({ path, text: 'must be an array of EQ bands' });
    return [];
  }
  /** @type {EqBand[]} */
  const bands = [];
  value.slice(0, maxBands).forEach((raw, i) => {
    const at = `${path}[${i}]`;
    if (!isRecord(raw)) {
      problems.push({ path: at, text: 'must be an EQ band object' });
      return;
    }
    checkKeys(raw, ['type', 'freq', 'q', 'gainDb'], at, problems);
    if (typeof raw.type !== 'string' || !EQ_TYPES.includes(/** @type {EqType} */ (raw.type))) {
      problems.push({ path: `${at}.type`, text: `must be one of ${EQ_TYPES.join(', ')}` });
      return;
    }
    if (raw.freq === undefined || raw.freq === null) {
      problems.push({ path: `${at}.freq`, text: `must be a finite number (received ${shown(raw.freq)})` });
      return;
    }
    const freq = readNumber(raw.freq, `${at}.freq`, NaN, 20, 20000, problems);
    if (!Number.isFinite(freq)) return;
    bands.push({
      type: /** @type {EqType} */ (raw.type), freq,
      q: readNumber(raw.q, `${at}.q`, 0.707, 0.1, 20, problems),
      gainDb: readNumber(raw.gainDb, `${at}.gainDb`, 0, -24, 24, problems),
    });
  });
  if (value.length > maxBands) problems.push({ path, text: `takes at most ${maxBands} EQ bands` });
  return bands;
}

/** @param {unknown} value @param {string} path @param {AudioFxProblem[]} problems @returns {Compressor | null} */
export function normalizeCompressor(value, path, problems) {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    problems.push({ path, text: 'must be a compressor object' });
    return null;
  }
  checkKeys(value, ['thresholdDb', 'ratio', 'attackMs', 'releaseMs', 'kneeDb', 'makeupDb'], path, problems);
  return {
    thresholdDb: readNumber(value.thresholdDb, `${path}.thresholdDb`, -18, -80, -0.1, problems),
    ratio: readNumber(value.ratio, `${path}.ratio`, 4, 1, 20, problems),
    attackMs: readNumber(value.attackMs, `${path}.attackMs`, 10, 0.1, 2000, problems),
    releaseMs: readNumber(value.releaseMs, `${path}.releaseMs`, 250, 1, 10000, problems),
    kneeDb: readNumber(value.kneeDb, `${path}.kneeDb`, 6, 0, 24, problems),
    makeupDb: readNumber(value.makeupDb, `${path}.makeupDb`, 0, 0, 24, problems),
  };
}

/** @param {unknown} value @param {string} path @param {AudioFxProblem[]} problems @returns {Gate | null} */
export function normalizeGate(value, path, problems) {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    problems.push({ path, text: 'must be a gate object' });
    return null;
  }
  checkKeys(value, ['thresholdDb', 'attackMs', 'releaseMs'], path, problems);
  return {
    thresholdDb: readNumber(value.thresholdDb, `${path}.thresholdDb`, -50, -96, 0, problems),
    attackMs: readNumber(value.attackMs, `${path}.attackMs`, 10, 0.1, 2000, problems),
    releaseMs: readNumber(value.releaseMs, `${path}.releaseMs`, 250, 1, 10000, problems),
  };
}

/** @param {unknown} value @param {string} path @param {AudioFxProblem[]} problems @returns {Limiter | null} */
export function normalizeLimiter(value, path, problems) {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    problems.push({ path, text: 'must be a limiter object' });
    return null;
  }
  checkKeys(value, ['ceilingDb', 'releaseMs'], path, problems);
  return {
    ceilingDb: readNumber(value.ceilingDb, `${path}.ceilingDb`, -1, -30, 0, problems),
    releaseMs: readNumber(value.releaseMs, `${path}.releaseMs`, 60, 1, 1000, problems),
  };
}

/** @param {unknown} value @param {AudioFxProblem[]} [problems] @param {string} [path] @returns {AudioFx[]} */
export function normalizeAudioFx(value, problems = [], path = 'audioFx') {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push({ path, text: 'must be a list of audio processors' });
    return [];
  }
  /** @type {AudioFx[]} */
  const out = [];
  value.slice(0, 200).forEach((raw, i) => {
    const at = `${path}[${i}]`;
    if (!isRecord(raw)) {
      problems.push({ path: at, text: 'must be an audio processor object' });
      return;
    }
    checkKeys(raw, ['type', 'params'], at, problems);
    if (raw.params !== undefined && !isRecord(raw.params)) {
      problems.push({ path: `${at}.params`, text: 'must be an object' });
      return;
    }
    const params = isRecord(raw.params) ? raw.params : {};
    if (raw.type === 'eq') out.push({ type: 'eq', params: { bands: normalizeEq(params.bands, `${at}.params.bands`, problems) } });
    else if (raw.type === 'compressor') {
      const compressor = normalizeCompressor(params, `${at}.params`, problems);
      if (compressor) out.push({ type: 'compressor', params: compressor });
    } else if (raw.type === 'gate') {
      const gate = normalizeGate(params, `${at}.params`, problems);
      if (gate) out.push({ type: 'gate', params: gate });
    } else if (raw.type === 'limiter') {
      const limiter = normalizeLimiter(params, `${at}.params`, problems);
      if (limiter) out.push({ type: 'limiter', params: limiter });
    } else problems.push({ path: `${at}.type`, text: 'must be eq, compressor, gate or limiter' });
  });
  if (value.length > 200) problems.push({ path, text: 'takes at most 200 audio processors' });
  return out;
}

/** @param {EqBand} band */
function eqFilter(band) {
  const f = fmt(band.freq), q = fmt(band.q);
  switch (band.type) {
    case 'highpass': return `highpass=f=${f}:width_type=q:width=${q}`;
    case 'lowpass': return `lowpass=f=${f}:width_type=q:width=${q}`;
    case 'peaking': return `equalizer=f=${f}:width_type=q:width=${q}:g=${fmt(band.gainDb)}`;
    case 'lowshelf': return `lowshelf=f=${f}:width_type=q:width=${q}:g=${fmt(band.gainDb)}`;
    case 'highshelf': return `highshelf=f=${f}:width_type=q:width=${q}:g=${fmt(band.gainDb)}`;
  }
}

/** @param {Compressor} compressor */
function compressorFilter(compressor) {
  const floor = -90, threshold = compressor.thresholdDb;
  const atZero = threshold - threshold / compressor.ratio;
  return `compand=attacks=${fmt(compressor.attackMs / 1000)}:decays=${fmt(compressor.releaseMs / 1000)}`
    + `:points=${fmt(floor)}/${fmt(floor)}|${fmt(threshold)}/${fmt(threshold)}|0/${fmt(atZero)}`
    + `:soft-knee=${fmt(compressor.kneeDb)}:gain=${fmt(compressor.makeupDb)}`;
}

/** @param {Gate} gate */
const gateFilter = (gate) => `agate=threshold=${fmt(10 ** (gate.thresholdDb / 20))}:attack=${fmt(gate.attackMs)}:release=${fmt(gate.releaseMs)}`;
/** @param {Limiter} limiter */
const limiterFilter = (limiter) => `alimiter=limit=${fmt(10 ** (limiter.ceilingDb / 20))}:attack=5:release=${fmt(limiter.releaseMs)}:level=false:latency=1`;

/** @param {unknown} value @param {AudioFxProblem[]} [problems] @param {string} [path] */
export function audioFxFilters(value, problems = [], path = 'audioFx') {
  return normalizeAudioFx(value, problems, path).flatMap((effect) => {
    if (effect.type === 'eq') return effect.params.bands.map(eqFilter);
    if (effect.type === 'compressor') return [compressorFilter(effect.params)];
    if (effect.type === 'gate') return [gateFilter(effect.params)];
    return [limiterFilter(effect.params)];
  });
}
