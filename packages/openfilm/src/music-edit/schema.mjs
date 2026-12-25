// @ts-check
/**
 * The `musicEdit` field of a sound clip, as film.html holds it: the result of
 * one analysis and four placements, written by Studio and read by every player.
 *
 * Times are milliseconds from the clip's source start (`fromMs` / `toMs`) and
 * from the clip's start on the film (`atMs`). A version's segments are played
 * in order; `seams` describe the 30 ms ramps at their boundaries. The field is
 * refused rather than silently half-read, as every other field of a clip is.
 */

export const MUSIC_EDIT_VERSION = 1;
export const MUSIC_EDIT_VERSIONS = 4;
const MAX_MS = 24 * 60 * 60 * 1000;

const TOP = ['version', 'engine', 'targetMs', 'actualMs', 'durationMs', 'bpm', 'meter', 'barMs', 'confidence', 'warnings', 'analysisId', 'selected', 'versions'];
const VERSION = ['profile', 'strategy', 'actualMs', 'segments', 'seams', 'tail'];
const SEGMENT = ['atMs', 'fromMs', 'toMs', 'firstBar', 'lastBar'];
const SEAM = ['atMs', 'fadeMs', 'fromMs', 'toMs', 'kind', 'bars', 'likeness'];

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const ms = (v) => finite(v) && v >= 0 && v <= MAX_MS;
const int = (v) => Number.isInteger(v) && v >= 0;
const text = (v, max = 64) => typeof v === 'string' && v.length > 0 && v.length <= max;

/** @param {Record<string, unknown>} row @param {string[]} allowed @param {string} where @param {string[]} problems */
function only(row, allowed, where, problems) {
  const extra = Object.keys(row).filter((k) => !allowed.includes(k));
  if (extra.length) problems.push(`${where}: unrecognised field: ${extra.join(' · ')}`);
}

/** @param {unknown} raw @param {string} where @param {string[]} problems */
export function readMusicEdit(raw, where, problems) {
  const start = problems.length;
  if (!isObject(raw)) {
    problems.push(`${where}: musicEdit has to be an object.`);
    return null;
  }
  only(raw, TOP, where, problems);
  if (raw.version !== MUSIC_EDIT_VERSION) problems.push(`${where}: version has to be ${MUSIC_EDIT_VERSION}.`);
  if (raw.engine !== undefined && !text(raw.engine, 64)) problems.push(`${where}: engine has to be a short string.`);
  if (!ms(raw.targetMs) || raw.targetMs <= 0) problems.push(`${where}: targetMs has to be a positive length.`);
  if (!ms(raw.actualMs) || raw.actualMs <= 0) problems.push(`${where}: actualMs has to be a positive length.`);
  if (raw.durationMs !== undefined && (!ms(raw.durationMs) || raw.durationMs <= 0)) problems.push(`${where}: durationMs has to be a positive length.`);
  if (!finite(raw.bpm) || raw.bpm < 20 || raw.bpm > 400) problems.push(`${where}: bpm has to be 20–400.`);
  if (raw.meter !== 3 && raw.meter !== 4) problems.push(`${where}: meter has to be 3 or 4.`);
  if (!finite(raw.barMs) || raw.barMs < 200 || raw.barMs > 20000) problems.push(`${where}: barMs has to be 200–20000.`);
  const confidenceOk = raw.confidence === undefined
    || (finite(raw.confidence) && raw.confidence >= 0 && raw.confidence <= 1)
    || (isObject(raw.confidence) && ['beat', 'octave', 'downbeat'].every((k) => raw.confidence[k] === undefined || (finite(raw.confidence[k]) && raw.confidence[k] >= 0 && raw.confidence[k] <= 1)));
  if (!confidenceOk) problems.push(`${where}: confidence has to be 0–1, or its beat/octave/downbeat parts.`);
  if (raw.warnings !== undefined && (!Array.isArray(raw.warnings) || raw.warnings.length > 20 || !raw.warnings.every((w) => text(w, 200)))) {
    problems.push(`${where}: warnings has to be a list of short strings (at most 20).`);
  }
  if (raw.analysisId !== undefined && !text(raw.analysisId, 128)) problems.push(`${where}: analysisId has to be a short string.`);
  const selected = raw.selected ?? 0;
  if (!Number.isInteger(selected) || selected < 0 || selected >= MUSIC_EDIT_VERSIONS) {
    problems.push(`${where}: selected has to be 0–${MUSIC_EDIT_VERSIONS - 1}.`);
  }

  if (!Array.isArray(raw.versions) || raw.versions.length !== MUSIC_EDIT_VERSIONS) {
    problems.push(`${where}: versions has to hold exactly ${MUSIC_EDIT_VERSIONS} versions.`);
    return null;
  }

  const versions = raw.versions.map((v, vi) => {
    const at = `${where}.versions[${vi}]`;
    if (!isObject(v)) {
      problems.push(`${at}: a version has to be an object.`);
      return null;
    }
    only(v, VERSION, at, problems);
    if (!text(v.profile, 40)) problems.push(`${at}: profile has to be a short string.`);
    if (!text(v.strategy, 40)) problems.push(`${at}: strategy has to be a short string.`);
    if (!ms(v.actualMs) || v.actualMs <= 0) problems.push(`${at}: actualMs has to be a positive length.`);
    if (!Array.isArray(v.segments) || v.segments.length < 1 || v.segments.length > 32) {
      problems.push(`${at}: segments has to hold 1–32 segments.`);
      return null;
    }
    if (!Array.isArray(v.seams) || v.seams.length > 31) {
      problems.push(`${at}: seams has to be a list of at most 31 seams.`);
      return null;
    }
    const segments = v.segments.map((s, si) => {
      const one = `${at}.segments[${si}]`;
      if (!isObject(s)) {
        problems.push(`${one}: a segment has to be an object.`);
        return null;
      }
      only(s, SEGMENT, one, problems);
      if (!ms(s.atMs) || !ms(s.fromMs) || !ms(s.toMs) || s.toMs <= s.fromMs) {
        problems.push(`${one}: times have to be forward and non-negative.`);
      }
      if (!int(s.firstBar) || !int(s.lastBar) || s.lastBar < s.firstBar) {
        problems.push(`${one}: firstBar/lastBar have to be whole bars, last not before first.`);
      }
      return s;
    });
    const seams = v.seams.map((s, si) => {
      const one = `${at}.seams[${si}]`;
      if (!isObject(s)) {
        problems.push(`${one}: a seam has to be an object.`);
        return null;
      }
      only(s, SEAM, one, problems);
      if (!ms(s.atMs) || !ms(s.fromMs) || !ms(s.toMs) || s.toMs < 0) problems.push(`${one}: times have to be non-negative.`);
      if (!ms(s.fadeMs) || s.fadeMs > 1000) problems.push(`${one}: fadeMs has to be 0–1000.`);
      if (s.kind !== 'cut' && s.kind !== 'loop') problems.push(`${one}: kind has to be cut or loop.`);
      if (!int(s.bars)) problems.push(`${one}: bars has to be a whole number.`);
      if (!finite(s.likeness) || s.likeness < 0 || s.likeness > 1) problems.push(`${one}: likeness has to be 0–1.`);
      return s;
    });
    if (!isObject(v.tail)) {
      problems.push(`${at}: tail has to be an object.`);
    } else {
      only(v.tail, ['kind', 'fadeOutMs'], `${at}.tail`, problems);
      if (v.tail.kind !== 'natural' && v.tail.kind !== 'fade') problems.push(`${at}.tail: kind has to be natural or fade.`);
      if (v.tail.fadeOutMs !== undefined && (!ms(v.tail.fadeOutMs) || v.tail.fadeOutMs > 5000)) {
        problems.push(`${at}.tail: fadeOutMs has to be 0–5000.`);
      }
    }
    const sum = segments.reduce((n, s) => n + (isObject(s) ? s.toMs - s.fromMs : 0), 0);
    if (finite(v.actualMs) && Math.abs(sum - v.actualMs) > 2) problems.push(`${at}: actualMs has to match its segments (${Math.round(sum)} ms).`);
    return { ...v, segments, seams };
  });

  if (finite(raw.actualMs)) {
    for (const [i, v] of versions.entries()) {
      if (v && finite(v.actualMs) && Math.abs(v.actualMs - raw.actualMs) > 2) {
        problems.push(`${where}.versions[${i}]: actualMs has to match the shared actualMs (${raw.actualMs}).`);
      }
    }
  }
  if (problems.length !== start) return null;

  /* sorted output: what Studio writes back reads the same every time */
  return {
    version: MUSIC_EDIT_VERSION,
    ...(raw.engine ? { engine: raw.engine } : {}),
    targetMs: Math.round(raw.targetMs),
    actualMs: Math.round(raw.actualMs),
    ...(raw.durationMs !== undefined ? { durationMs: Math.round(raw.durationMs) } : {}),
    bpm: raw.bpm,
    meter: raw.meter,
    barMs: Math.round(raw.barMs),
    ...(raw.confidence !== undefined ? { confidence: raw.confidence } : {}),
    ...(raw.warnings?.length ? { warnings: raw.warnings } : {}),
    ...(raw.analysisId ? { analysisId: raw.analysisId } : {}),
    selected,
    versions: versions.map((v) => ({
      profile: v.profile,
      strategy: v.strategy,
      actualMs: Math.round(v.actualMs),
      segments: v.segments.map((s) => ({
        atMs: Math.round(s.atMs),
        fromMs: Math.round(s.fromMs),
        toMs: Math.round(s.toMs),
        firstBar: s.firstBar,
        lastBar: s.lastBar,
      })),
      seams: v.seams.map((s) => ({
        atMs: Math.round(s.atMs),
        fadeMs: Math.round(s.fadeMs),
        fromMs: Math.round(s.fromMs),
        toMs: Math.round(s.toMs),
        kind: s.kind,
        bars: s.bars,
        likeness: s.likeness,
      })),
      tail: v.tail.kind === 'natural' ? { kind: 'natural' } : { kind: 'fade', fadeOutMs: Math.round(v.tail.fadeOutMs ?? 600) },
    })),
  };
}
