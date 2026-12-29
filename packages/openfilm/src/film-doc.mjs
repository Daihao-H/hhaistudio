/**
 * film.html: what it says. The one reading of a project's edit, shared by everything that plays it: Studio (its
 * preview and its export), and `look` / `render` (the timeline, timeline.mjs). A film that one of them accepts the
 * other accepts, and the same clip lands at the same seconds and the same place in both. Plain JavaScript with no
 * dependencies, so a browser page can import it as it is.
 *
 * The file is HTML; what it says is a value (`{ stage, tracks: [{ clips }] }`), the one every reader and editor works
 * on. The file is read into that value and the value written back into the file, changing only what changed.
 *
 *   readFilmFile(text)      → { value, doc, problems }: the file's edit, or every problem in it (nothing thrown)
 *   filmHtml(value, before) → the file that says `value`, written over `before` (what is unchanged stays as it was)
 *   readFilm(value)         → { doc, problems }: the normalized edit, or every problem in it
 *   parseFilm(value)        → doc, or an Error listing every problem
 *   clipSpan(clip, …)       → which seconds of its source a clip plays, and how long it lasts on the film
 *   pictureRect(kind, …)    → where a clip's picture lands on the stage (its `box`)
 */

import { normalizeAudioFx } from './audio-fx.mjs';
import { GRAPHIC_SCENE_ATTR, refusalText, sceneRefusals } from './graphic-scene.mjs';
import { normalizeTimeRemap, sampleTimeRemap, timeRemapAtSource, timeRemapDuration } from './time-remap.mjs';
import { checkVolumeCurve } from './volume-curve.mjs';
import { checkPanCurve } from './pan-curve.mjs';
import { readMusicEdit } from './music-edit/schema.mjs';

/* a clip's gain through its source is the same reading everywhere (preview, player, mix): one function, this one */
export { volumeAt, volumeDbAt, GAIN_DB_MIN, GAIN_DB_MAX, VOLUME_CURVE_POINTS } from './volume-curve.mjs';
/* a clip's pan through its source reads the same way, from the same kind of curve */
export { panAt, PAN_MIN, PAN_MAX, PAN_CURVE_POINTS } from './pan-curve.mjs';

export const FILM_FILE = 'film.html';
/** The stage of a film that says none. */
export const DEFAULT_STAGE = Object.freeze({ w: 1920, h: 1080 });
/** A video's or a sound's `speed`: 0.1× to 100×, the range people expect of an editor; the export plays any of it. */
export const SPEED_MIN = 0.1;
export const SPEED_MAX = 100;
/**
 * The rates a browser plays media at (Chromium's 1/16 to 16). A clip whose speed by the viewer's is outside them is
 * previewed by its frames, sought one by one, and not heard; an export never plays media, and has the whole range.
 */
export const MEDIA_RATE_MIN = 1 / 16;
export const MEDIA_RATE_MAX = 16;
/** Whether a browser plays media at `rate`. @param {number} rate */
export const mediaPlays = (rate) => rate >= MEDIA_RATE_MIN - 1e-9 && rate <= MEDIA_RATE_MAX + 1e-9;
const TRIM_EPS = 1e-6;
/* film.html's seconds are written to the millisecond, and Studio's timeline counts a file's length in whole
   milliseconds rounded down: a trim one millisecond past a file's length is its end */
const PAST_END_EPS = 0.001 + TRIM_EPS;

const STILL_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'svg']);

/** A still picture (it has no length of its own: its clip's `time` is how long it stays). */
export function isStill(src) {
  /* `> 0`: a name with no dot, or a dot file (`.jpg`), is not a picture */
  const dot = src.lastIndexOf('.');
  return dot > 0 && STILL_EXTENSIONS.has(src.slice(dot + 1).toLowerCase());
}

/**
 * What a sound is for: `sfx`, `music` and `voice` by a folder it is in (where openfilm get saves them:
 * assets/audio/sfx/, music/, vo/; an agent's own assets/sfx/ alike), the nearest one deciding; elsewhere a name that
 * says music (bed, music, song, loop…) or an effect (sfx, hit, whoosh…) decides; anything else (a video's own sound
 * among them) is a voice.
 */
export function soundRole(src) {
  const path = String(src).toLowerCase();
  const folders = path.split('/').slice(0, -1).reverse();
  for (const folder of folders) {
    if (/^(sfx|fx|effects?|sound-?effects?)$/.test(folder)) return 'sfx';
    if (/^(music|bgm)$/.test(folder)) return 'music';
    if (/^(vo|voices?|voice-?over|narration)$/.test(folder)) return 'voice';
  }
  const name = path.split('/').pop() ?? '';
  if (/(^|[^a-z])(bed|music|song|soundtrack|score|theme|loop|ambient|ambience|beat)([^a-z]|$)/.test(name)) return 'music';
  if (/(^|[^a-z])(sfx|fx|hit|whoosh|swoosh|riser|impact|ding|chime)([^a-z]|$)/.test(name)) return 'sfx';
  return 'voice';
}

/* a src with a scheme (https:, data:) is an address, kept as written; any other is the path of a file */
const ADDRESS = /^[a-z][a-z0-9+.-]*:/i;

/**
 * A clip's src as an address: its file's path with the three characters an address reads otherwise escaped (`%` an
 * escape, `#` the part of the file, `?` a query). Any other character, a space or a Chinese comma, is written as is.
 */
export function srcHref(src) {
  return ADDRESS.test(src) ? src : src.replace(/[%#?]/g, (c) => encodeURIComponent(c));
}

/** The path a src attribute names: its escapes read (`%23` is `#`), a `%` that escapes nothing kept as it is. */
export function srcPath(value) {
  if (ADDRESS.test(value)) return value;
  return value.replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
}

/** A web page clip: an .html file that sets `window.film` (SPEC.md). */
export function isPage(src) {
  return /\.html?$/i.test(src);
}

const SOUND_EXTENSIONS = new Set(['mp3', 'm4a', 'wav', 'aac', 'ogg', 'oga', 'opus', 'flac', 'aif', 'aiff', 'weba']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv']);

/** What a clip is, from its `src`: a web page, a video, a still picture or a sound; null when it is none of them. */
export function clipKind(src) {
  if (typeof src !== 'string') return null;
  if (isPage(src)) return 'page';
  if (isStill(src)) return 'still';
  const ext = src.slice(src.lastIndexOf('.') + 1).toLowerCase();
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (SOUND_EXTENSIONS.has(ext)) return 'sound';
  return null;
}

/**
 * What a clip is: its file's kind (clipKind), but a clip of a video's sound alone (`sound: true`, an <audio> of a
 * video file in film.html, as when its sound is taken apart from its picture) is a sound.
 */
export function kindOf(clip) {
  const kind = clipKind(clip?.src);
  return clip?.sound === true && kind === 'video' ? 'sound' : kind;
}

/** A clip that draws a picture (everything but a sound). */
export function hasPicture(src) {
  const kind = clipKind(src);
  return kind != null && kind !== 'sound';
}

/* ── reading ─────────────────────────────────────────────────────────────── */

const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const isFinite = (v) => typeof v === 'number' && Number.isFinite(v);
const isPositive = (v) => isFinite(v) && v > 0;
const pair = (v, ok) => Array.isArray(v) && v.length === 2 && ok(v[0]) && ok(v[1]);

/* FX: core only checks the JSON shape. Migration, defaults and unknown-effect handling live in the UI's serialize.ts.
   A core → UI import would invert the dependency direction, so the two sides share this shape by convention only. */
const isFxParam = (v) => v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';
const validFx = (v) => isObject(v) && Array.isArray(v.effects) && v.effects.length <= 200 && v.effects.every((e) =>
  isObject(e) && typeof e.id === 'string' && e.id.length > 0 && typeof e.effectId === 'string' && e.effectId.length > 0
  && (e.enabled === undefined || typeof e.enabled === 'boolean')
  && (e.params === undefined || (isObject(e.params) && Object.values(e.params).every(isFxParam))));
/* E-11: the project's effect presets are a root field, not a clip field. Same shape-only contract as `fx`; the UI
   owns the schema version and the diff semantics. */
const validFxPreset = (v) => isObject(v) && typeof v.id === 'string' && v.id.length > 0
  && typeof v.name === 'string' && v.name.trim().length > 0
  && Array.isArray(v.effects) && v.effects.length <= 200 && v.effects.every((e) =>
    isObject(e) && typeof e.effectId === 'string' && e.effectId.length > 0
    && (e.enabled === undefined || typeof e.enabled === 'boolean')
    && (e.params === undefined || (isObject(e.params) && Object.values(e.params).every(isFxParam))));
export const validFxPresets = (v) => isObject(v) && Number.isInteger(v.version) && v.version >= 1
  && Array.isArray(v.items) && v.items.length <= 200 && v.items.every(validFxPreset);
const validChannelVolume = (v) => isObject(v) && Object.entries(v).every(([k, n]) =>
  (k === 'left' || k === 'right') && (n === undefined || isFinite(n)));
const validPanner = (v) => isObject(v) && (v.balance === undefined || isFinite(v.balance))
  && (v.mode === undefined || v.mode === 'balance' || v.mode === 'pan');

/** The fields each kind of clip takes, in the order they are written back. */
const CLIP_FIELDS = {
  page: ['src', 'id', 'at', 'time', 'disabled', 'box', 'size', 'class', 'style', 'overrides', 'attrs', 'fx', 'channelVolume', 'panner'],
  video: ['src', 'id', 'at', 'time', 'disabled', 'box', 'volume', 'volumeCurve', 'panCurve', 'speed', 'speedCurve', 'timeRemap', 'class', 'style', 'overrides', 'attrs', 'fx', 'audioFx', 'channelVolume', 'panner'],
  still: ['src', 'id', 'at', 'time', 'disabled', 'box', 'class', 'style', 'overrides', 'attrs', 'fx', 'channelVolume', 'panner'],
  sound: ['src', 'id', 'sound', 'at', 'time', 'disabled', 'volume', 'volumeCurve', 'panCurve', 'speed', 'speedCurve', 'timeRemap', 'musicEdit', 'overrides', 'attrs', 'fx', 'audioFx', 'channelVolume', 'panner'],
};
/** Attributes a clip keeps that say nothing to the film: a description, a person's own data. */
const KEPT_ATTRIBUTE = /^(alt|title|lang|dir|data-[a-z0-9-]+|aria-[a-z]+)$/;
/** What a track keeps of its element that says nothing to the film: a name, a class, a description. */
const KEPT_TRACK_ATTRIBUTE = /^(id|class|title|lang|dir|data-[a-z0-9-]+|aria-[a-z]+)$/;
const OVERRIDE_FIELDS = ['at', 'n', 't', 's', 'r', 'style', 'lock', 'text', 'src', 'anim', 'attrs', 'fade', 'curve', 'manual'];
/** The keys an override may carry and this version not know: kept as they are, so a film a later Studio wrote still opens here. */
const OVERRIDE_UNKNOWN_MAX = 16;
/** A field's name: what a JSON key a later version writes looks like. */
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,40}$/;
/** The shape of an own entry's `curve`: [in, out] tensions, each −1…1, 0 linear. */
const validCurve = (v) => pair(v, (x) => isFinite(x) && x >= -1 && x <= 1);
/** An element override's `src`: a path inside the project, or an https address; its existence is checked at export. */
const OVERRIDE_SRC_MAX = 512;
/**
 * An element override's `attrs`: a name → text map, where null removes an attribute. Only attributes that say
 * something about the element and never address it may be edited: `id` would break the `at` selector, and `src`
 * and `style` already have their own fields. Scripts and foreign protocols are refused for the same reason a
 * `src` is: nothing an override writes may turn a page into something its author did not draw.
 */
const OVERRIDE_ATTR_MAX = 4096;
const OVERRIDE_ATTR_MAX_COUNT = 32;
const OVERRIDE_ATTR_KEY = /^(?:data-[a-z0-9-]+|aria-[a-z]+|class|alt|title|role)$/;
/** data-eid addresses an element; data-source/data-origin and data-openfilm-* drive the editor itself. */
const RESERVED_ATTR = (k) => k === 'data-eid' || k === 'data-source' || k === 'data-origin' || k.startsWith('data-openfilm-');
const OVERRIDE_ATTR_PROTOCOL = /^(?:javascript|data):/i;
/** An element override's `anim`: the channels it takes, their key limits, and the easings between keys. */
const ANIM_CHANNELS = ['opacity', 'translate', 'scale', 'rotate'];
const ANIM_EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut'];
const ANIM_CHANNEL_MAX = 8;
const ANIM_KEYS_MAX = 64;
/** A key of an override's style: a CSS property in camelCase, or a custom property as CSS writes it (`--accent`). */
const STYLE_KEY = /^(?:[a-zA-Z]{1,40}|--[A-Za-z0-9_-]{1,60})$/;
const BOX_FIELDS = ['x', 'y', 'w', 'h', 'r'];
/** The largest side a page is laid out at (`size`): a stage's. */
const PAGE_SIZE_MAX = 8192;
/**
 * A copy of `row` with its `fields` first, in that order, and any key this version does not know after them, in the
 * order the file had them: what is written back reads the same every time, and a field a later version added is not
 * dropped on the way through.
 */
const ordered = (row, fields) => {
  const extra = Object.keys(row).filter((k) => !fields.includes(k));
  return Object.fromEntries([...fields.filter((k) => row[k] !== undefined), ...extra].map((k) => [k, row[k]]));
};
const TRACK_FIELDS = ['clips', 'locked', 'hidden', 'muted', 'attrs', 'captions'];
/** A caption track's `<track>` (SPEC §1 Captions): what it may say. */
const CAPTION_KINDS = ['captions', 'subtitles'];
const CAPTION_FIELDS = ['src', 'kind', 'srclang', 'label'];

function unknownKeys(row, allowed, where, problems) {
  const extra = Object.keys(row).filter((k) => !allowed.includes(k));
  if (extra.length) problems.push(`${where}unrecognised field: ${extra.join(' · ')}`);
}

/**
 * The fields of an override this version does not know: kept, not refused. A film written by a later Studio can add a
 * key beside `fade` (its own entry) or beside `at` (an element's tweak), and an older Studio has to open it and write
 * it back as it found it. What is still refused is a name that is no field at all, and more of them than a tweak has
 * room for, so an unknown key cannot become a place to hide unbounded junk. The keys this version does know are
 * checked one by one, as they always were.
 */
function keptFields(row, allowed, where, problems) {
  const extra = Object.keys(row).filter((k) => !allowed.includes(k));
  if (!extra.length) return;
  if (extra.length > OVERRIDE_UNKNOWN_MAX || !extra.every((k) => FIELD_NAME.test(k))) {
    problems.push(`${where}unrecognised field: ${extra.join(' · ')}`);
  }
}

function checkTime(v, where, problems) {
  if (!Array.isArray(v) || (v.length !== 1 && v.length !== 2) || !v.every(isFinite)) {
    problems.push(`${where}its part of the file has to be [start, end] in seconds (#t=start,end).`);
    return;
  }
  if (v[0] < 0) problems.push(`${where}its part of the file (#t=${v.join(',')}) cannot start below 0.`);
  if (v.length === 2 && !(v[1] > v[0])) problems.push(`${where}its part of the file (#t=${v.join(',')}) has to end after it starts.`);
}

function checkSpeedCurve(value, where, problems, sourceLength) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 128) {
    problems.push(`${where}speedCurve has to be a list of at least 2 points, at most 128.`);
    return null;
  }
  const points = [];
  const before = problems.length;
  let previous = -1;
  let valid = true;
  for (const raw of value) {
    if (!isObject(raw) || Object.keys(raw).some((key) => key !== 'at' && key !== 'speed')) {
      problems.push(`${where}each speedCurve point takes at and speed only.`);
      valid = false;
      continue;
    }
    const at = isFinite(raw.at) ? toMs(raw.at) : NaN;
    if (!(at >= 0)) problems.push(`${where}speedCurve at has to be seconds from the source start, 0 or more.`);
    else if (at <= previous) problems.push(`${where}speedCurve at values have to be strictly increasing.`);
    if (!(isFinite(raw.speed) && raw.speed >= SPEED_MIN && raw.speed <= SPEED_MAX)) {
      problems.push(`${where}speedCurve speed has to be a number from ${SPEED_MIN} to ${SPEED_MAX}.`);
    }
    if (!(at >= 0) || !(isFinite(raw.speed) && raw.speed >= SPEED_MIN && raw.speed <= SPEED_MAX)) valid = false;
    previous = Math.max(previous, at);
    points.push({ at, speed: raw.speed });
  }
  if (!valid) return null;
  if (points[0].at !== 0) problems.push(`${where}speedCurve first point has to be at 0.`);
  if (sourceLength != null && points.at(-1).at >= sourceLength) {
    problems.push(`${where}speedCurve last point has to be before the clip's source end (${toMs(sourceLength)} s).`);
  }
  return problems.length === before ? points : null;
}

function checkTimeRemap(value, where, problems, sourceLength) {
  const before = problems.length;
  const fail = (text) => problems.push(`${where}timeRemap ${text}`);
  if (!isObject(value)) { fail('has to be an object.'); return null; }
  const allowed = ['clipId', 'enable', 'interpMode', 'reverse', 'audioFollow', 'keyframes'];
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) fail(`has unrecognised fields: ${extra.join(' · ')}.`);
  if (value.clipId !== undefined && typeof value.clipId !== 'string') fail('clipId has to be text.');
  for (const key of ['enable', 'reverse', 'audioFollow']) if (value[key] !== undefined && typeof value[key] !== 'boolean') fail(`${key} has to be true or false.`);
  if (value.interpMode !== undefined && !['nearest', 'blend', 'optical'].includes(value.interpMode)) fail('interpMode has to be nearest, blend or optical.');
  if (!Array.isArray(value.keyframes) || value.keyframes.length < 2 || value.keyframes.length > 128) {
    fail('keyframes has to be a list of at least 2 points, at most 128.');
    return null;
  }
  const ids = new Set();
  let previous = -1;
  const points = [];
  for (const [index, raw] of value.keyframes.entries()) {
    const at = `${where}timeRemap keyframes[${index}] `;
    if (!isObject(raw)) { problems.push(`${at}has to be an object.`); continue; }
    const fields = ['id', 'outTime', 'srcTime', 'inHandle', 'outHandle', 'inType', 'outType'];
    const unknown = Object.keys(raw).filter((key) => !fields.includes(key));
    if (unknown.length) problems.push(`${at}has unrecognised fields: ${unknown.join(' · ')}.`);
    if (typeof raw.id !== 'string' || !raw.id || ids.has(raw.id)) problems.push(`${at}id has to be a unique non-empty string.`);
    ids.add(raw.id);
    if (!isFinite(raw.outTime) || raw.outTime < 0) problems.push(`${at}outTime has to be a finite number of seconds, 0 or more.`);
    else if (raw.outTime <= previous) problems.push(`${at}outTime values have to be strictly increasing.`);
    if (!isFinite(raw.srcTime) || raw.srcTime < 0 || (sourceLength != null && raw.srcTime > sourceLength)) problems.push(`${at}srcTime has to be within the clip's source.`);
    for (const side of ['in', 'out']) {
      const name = `${side}Handle`;
      if (!isObject(raw[name]) || Object.keys(raw[name]).some((key) => key !== 'dx' && key !== 'dy')
        || !isFinite(raw[name].dx) || raw[name].dx < 0 || !isFinite(raw[name].dy)) problems.push(`${at}${name} takes finite dx ≥ 0 and dy.`);
      const type = `${side}Type`;
      if (raw[type] !== undefined && raw[type] !== 'linear' && raw[type] !== 'bezier') problems.push(`${at}${type} has to be linear or bezier.`);
    }
    previous = Math.max(previous, isFinite(raw.outTime) ? raw.outTime : previous);
    points.push(raw);
  }
  if (problems.length !== before) return null;
  if (points[0].outTime !== 0) fail('the first keyframe has to start at outTime 0.');
  const normalizingLength = sourceLength ?? Math.max(1, ...points.map((point) => point.srcTime));
  return problems.length === before ? normalizeTimeRemap(value, normalizingLength) : null;
}

function checkBox(v, where, problems) {
  if (!isObject(v)) { problems.push(`${where}its place has to be left and top in px from the picture's top-left (style="left: 200px; top: 300px"), with a width and height if it has its own.`); return; }
  unknownKeys(v, BOX_FIELDS, `${where}its place: `, problems);
  if (!isFinite(v.x) || !isFinite(v.y)) problems.push(`${where}its place needs left and top: px from the picture's top-left.`);
  for (const [k, prop] of [['w', 'width'], ['h', 'height']]) if (v[k] !== undefined && !isPositive(v[k])) problems.push(`${where}${prop} has to be px above 0.`);
  if (v.r !== undefined && !isFinite(v.r)) problems.push(`${where}rotate has to be a number of degrees.`);
}

/** An element override's `src`: a project-relative path or an https:// URL, at most 512 characters. */
function checkOverrideSrc(v, where, problems) {
  const problem = `${where}src has to be a path inside the project or an https:// URL (at most ${OVERRIDE_SRC_MAX} characters).`;
  /* a browser trims a src attribute before resolving it, so leading whitespace could hide a foreign scheme from the
     checks below; a control character is never a path the export can read */
  if (typeof v !== 'string' || v !== v.trim() || /[\u0000-\u001F\u007F]/.test(v)) {
    problems.push(problem);
    return;
  }
  if (!(v.length > 0 && v.length <= OVERRIDE_SRC_MAX
    && (/^https:\/\//i.test(v) || (!ADDRESS.test(v) && !v.startsWith('/'))))) {
    problems.push(problem);
  }
}

/**
 * An element override's `attrs`: at most 32 entries; each name is a data or aria attribute, or class, alt, title,
 * role; each value is text up to 4096 characters or null (remove it). A value is trimmed and control-character
 * checked exactly as a `src` is — a browser trims attributes too, so leading whitespace could hide a scheme — and
 * scripts and foreign protocols are refused even in a custom attribute.
 */
function checkOverrideAttrs(attrs, where, problems) {
  const problem = `${where}attrs has to be at most ${OVERRIDE_ATTR_MAX_COUNT} editable attributes (data-*, aria-*, class, alt, title, role), each text up to ${OVERRIDE_ATTR_MAX} characters or null to remove it.`;
  const entries = isObject(attrs) ? Object.entries(attrs) : null;
  if (!entries || entries.length > OVERRIDE_ATTR_MAX_COUNT) { problems.push(problem); return; }
  for (const [k, v] of entries) {
    const at = `${where}attrs.${k}: `;
    if (RESERVED_ATTR(k) || !OVERRIDE_ATTR_KEY.test(k)) {
      problems.push(`${at}not an editable attribute; id, src, style and the reserved data-eid, data-source, data-origin and data-openfilm-* keys cannot be changed.`);
      continue;
    }
    if (v === null) continue;
    if (typeof v !== 'string') { problems.push(`${at}has to be text or null.`); continue; }
    if (v !== v.trim() || /[\u0000-\u001F\u007F]/.test(v)) {
      problems.push(`${at}has to be text with no leading or trailing whitespace and no control characters.`);
      continue;
    }
    if (v.length > OVERRIDE_ATTR_MAX) { problems.push(`${at}has to be at most ${OVERRIDE_ATTR_MAX} characters.`); continue; }
    if (OVERRIDE_ATTR_PROTOCOL.test(v)) problems.push(`${at}javascript: and data: values are not allowed.`);
  }
}

/** A key's value: opacity is one number 0..1; translate, scale and rotate are a number or a list of numbers. */
const validAnimValue = (channel, value) => channel === 'opacity'
  ? isFinite(value) && value >= 0 && value <= 1
  : isFinite(value) || (Array.isArray(value) && value.length > 0 && value.every(isFinite));

/** An element override's `anim`: its channels, each a list of [t, value] keys in non-decreasing seconds. */
function checkAnim(anim, where, problems) {
  if (!isObject(anim)) { problems.push(`${where}anim has to be an object of channels (opacity, translate, scale, rotate).`); return; }
  const channels = Object.keys(anim);
  if (channels.length > ANIM_CHANNEL_MAX) problems.push(`${where}anim has at most ${ANIM_CHANNEL_MAX} channels.`);
  for (const channel of channels) {
    const at = `${where}anim.${channel}: `;
    if (!ANIM_CHANNELS.includes(channel)) { problems.push(`${at}unrecognised channel; use opacity, translate, scale or rotate.`); continue; }
    const c = anim[channel];
    if (!isObject(c)) { problems.push(`${at}has to be { keys: [[t, value], …], easing? }.`); continue; }
    const extra = Object.keys(c).filter((k) => k !== 'keys' && k !== 'easing');
    if (extra.length) problems.push(`${at}unrecognised fields: ${extra.join(' · ')}.`);
    if (c.easing !== undefined && !ANIM_EASINGS.includes(c.easing)) problems.push(`${at}easing has to be linear, easeIn, easeOut or easeInOut.`);
    if (!Array.isArray(c.keys) || c.keys.length < 2 || c.keys.length > ANIM_KEYS_MAX) {
      problems.push(`${at}keys has to be a list of 2 to ${ANIM_KEYS_MAX} [t, value] points.`);
      continue;
    }
    let previous = -1;
    for (const [i, key] of c.keys.entries()) {
      const kt = `${at}keys[${i}]: `;
      if (!Array.isArray(key) || key.length !== 2) { problems.push(`${kt}has to be [t, value].`); continue; }
      if (!isFinite(key[0]) || key[0] < 0) problems.push(`${kt}t has to be seconds, 0 or more.`);
      else if (key[0] < previous) problems.push(`${kt}t has to be in non-decreasing order.`);
      if (isFinite(key[0])) previous = key[0];
      if (!validAnimValue(channel, key[1])) {
        problems.push(channel === 'opacity'
          ? `${kt}value has to be a number from 0 to 1.`
          : `${kt}value has to be a number or a list of numbers.`);
      }
    }
  }
}

function checkOverride(o, where, problems, kind, hasSource) {
  if (!isObject(o)) { problems.push(`${where}an override has to be an object: { "at": "#title", … }.`); return; }
  /* an entry without `at` is the clip's own: its fades, and the tensions that shape them */
  if (o.at === undefined) {
    /* the fields an element's tweak takes belong there, and are named as such rather than kept as unknown ones */
    const misplaced = Object.keys(o).filter((k) => k !== 'fade' && k !== 'curve' && k !== 'manual' && OVERRIDE_FIELDS.includes(k));
    if (misplaced.length) problems.push(`${where}the clip's own entry (no at) holds fade, curve and manual, not: ${misplaced.join(' · ')}`);
    keptFields(o, OVERRIDE_FIELDS, `${where}the clip's own entry (no at) holds fade, curve and manual: `, problems);
    if (!pair(o.fade, (v) => isFinite(v) && v >= 0)) problems.push(`${where}fade has to be [in, out]: seconds, 0 or more.`);
    if (o.curve !== undefined && !validCurve(o.curve)) problems.push(`${where}curve has to be [in, out] tensions from -1 to 1 (0 is a straight ramp).`);
    if (o.manual !== undefined && !(Array.isArray(o.manual) && o.manual.length === 2 && o.manual.every((x) => typeof x === 'boolean'))) {
      problems.push(`${where}manual has to be [in, out]: whether the author set each side (true) or the automatic rule owns it.`);
    }
    return;
  }
  /* an edit targets an element inside a web page: a page clip directly, or a clip whose picture is a page rendered
     into a file (data-source names that page, data-origin the seconds of it the file holds). Without one, only a
     page may carry element overrides — a video or sound with no source has no elements to name. */
  if (kind !== 'page' && !hasSource) { problems.push(`${where}at names an element inside a web page; this clip is not one (its own entry has no at: { "fade": [in, out] }).`); return; }
  keptFields(o, OVERRIDE_FIELDS, where, problems);
  if (o.fade !== undefined) problems.push(`${where}fade belongs in the clip's own entry (the one without at).`);
  if (o.curve !== undefined) problems.push(`${where}curve belongs in the clip's own entry (the one without at).`);
  if (typeof o.at !== 'string' || !o.at || o.at.length > 512) problems.push(`${where}at has to be a CSS selector of the element.`);
  if (o.n !== undefined && !(Number.isInteger(o.n) && o.n > 0)) problems.push(`${where}n has to be a whole number from 1.`);
  if (o.t !== undefined && !pair(o.t, isFinite)) problems.push(`${where}t has to be [x, y] in px.`);
  if (o.s !== undefined && !isPositive(o.s) && !pair(o.s, isPositive)) problems.push(`${where}s has to be a multiplier above 0, or [x, y].`);
  if (o.r !== undefined && !isFinite(o.r)) problems.push(`${where}r has to be a number of degrees.`);
  if (o.style !== undefined) {
    const entries = isObject(o.style) ? Object.entries(o.style) : null;
    /* a value up to 2000 characters: a mask's inline SVG (`mask-image: url("data:image/svg+xml,…")`) runs to a few hundred */
    if (!entries || entries.length > 24
      || !entries.every(([k, v]) => STYLE_KEY.test(k) && ((typeof v === 'string' && v.length <= 2000) || isFinite(v)))) {
      problems.push(`${where}style has to be at most 24 properties, camelCase or custom (--name), each text or a number.`);
    }
  }
  if (o.lock !== undefined && o.lock !== true) problems.push(`${where}lock is true, or not written.`);
  if (o.text !== undefined && (typeof o.text !== 'string' || o.text.length > 2000)) problems.push(`${where}text has to be text (at most 2000 characters).`);
  if (o.src !== undefined) checkOverrideSrc(o.src, where, problems);
  if (o.anim !== undefined) checkAnim(o.anim, where, problems);
  if (o.attrs !== undefined) checkOverrideAttrs(o.attrs, where, problems);
}

/** One clip, checked for what its file is. Returns the clip with its fields in their written order. */
function readClip(raw, where, problems) {
  if (!isObject(raw)) { problems.push(`${where}: a clip has to be an object: { "src": …, "at": … }.`); return null; }
  const at = `${where}: `;
  if (typeof raw.src !== 'string' || !raw.src) {
    unknownKeys(raw, [...new Set(Object.values(CLIP_FIELDS).flat())], at, problems);
    problems.push(`${at}src has to be a path, relative to ${FILM_FILE}.`);
    return null;
  }
  /* a path written on Windows (path.join) uses `\`: a film's paths are `/` everywhere, as in a URL */
  if (raw.src.includes('\\') && !/^[a-z][a-z0-9+.-]*:/i.test(raw.src)) raw = { ...raw, src: raw.src.replace(/\\/g, '/') };
  if (raw.sound !== undefined && !(raw.sound === true && clipKind(raw.src) === 'video')) {
    problems.push(`${at}sound is true, on a clip of a video file's sound alone.`);
    return null;
  }
  const kind = kindOf(raw);
  if (!kind) {
    problems.push(`${at}src has to be a web page (.html), a video, a picture or a sound file — "${raw.src}" is none of them.`);
    return null;
  }
  /* one answer for every override of this clip: is there a source page its element selectors can name? */
  const hasSource = sourceOf(raw) !== null;
  const before = problems.length;
  /* times are kept to the millisecond (SPEC), in place like the ids (fillClipIds): what is written back is what was
     read. Finer is noise no frame shows, and clips that touch would overlap by it */
  if (typeof raw.at === 'number' && isFinite(raw.at)) raw.at = toMs(raw.at);
  if (Array.isArray(raw.time)) raw.time = raw.time.map((v) => (typeof v === 'number' && isFinite(v) ? toMs(v) : v));
  if (raw.at !== undefined && typeof raw.at !== 'number') {
    problems.push(`${at}at has to be a number of seconds from the film's start: work out the number before writing it.`);
    return null;
  }
  if (raw.time != null && !Array.isArray(raw.time)) {
    problems.push(`${at}its part of the file has to be #t=start,end in seconds.`);
    return null;
  }
  unknownKeys(raw, CLIP_FIELDS[kind], at, problems);
  /* a music edit owns the clip's timing: its segments are the source parts played, so a trim, a rate or a remap
     would be a second, contradictory answer to the same question */
  if (raw.musicEdit !== undefined) {
    if (kind !== 'sound') problems.push(`${at}musicEdit is a sound clip's: its segments of one music file.`);
    else if (raw.time !== undefined || raw.speed !== undefined || raw.speedCurve !== undefined || raw.timeRemap !== undefined) {
      problems.push(`${at}musicEdit places its own segments: a sound clip with it takes no time, speed, speedCurve or timeRemap.`);
    } else {
      raw.musicEdit = readMusicEdit(raw.musicEdit, `${at}musicEdit`, problems);
    }
  }
  if (typeof raw.id !== 'string' || !raw.id) problems.push(`${at}every clip needs an id, unique across the film`);
  if (raw.at !== undefined && !(isFinite(raw.at) && raw.at >= 0)) problems.push(`${at}at has to be seconds from the film's start (0 or more).`);
  if (raw.time !== undefined) checkTime(raw.time, at, problems);
  if (raw.disabled !== undefined && raw.disabled !== true) problems.push(`${at}disabled is true, or not written.`);
  if (raw.volume !== undefined && CLIP_FIELDS[kind].includes('volume') && !(isFinite(raw.volume) && raw.volume >= 0)) problems.push(`${at}volume has to be 0 or more (1 is the original level).`);
  /* a volume curve replaces the constant `volume` where it is (the constant stays as the base a deleted curve falls
     back to); unlike speedCurve and timeRemap it excludes nothing: a clip may be both sped up and turned down */
  if (raw.volumeCurve !== undefined && CLIP_FIELDS[kind].includes('volumeCurve')) {
    const sourceLength = Array.isArray(raw.time) && raw.time.length === 2 && raw.time.every(isFinite) ? raw.time[1] - raw.time[0] : undefined;
    raw.volumeCurve = checkVolumeCurve(raw.volumeCurve, at, problems, sourceLength);
  }
  /* a pan curve does what a volume curve does to its constant: it replaces `panner` where it is, on the same clock */
  if (raw.panCurve !== undefined && CLIP_FIELDS[kind].includes('panCurve')) {
    const sourceLength = Array.isArray(raw.time) && raw.time.length === 2 && raw.time.every(isFinite) ? raw.time[1] - raw.time[0] : undefined;
    raw.panCurve = checkPanCurve(raw.panCurve, at, problems, sourceLength);
  }
  if (raw.speed !== undefined && CLIP_FIELDS[kind].includes('speed') && !(isFinite(raw.speed) && raw.speed >= SPEED_MIN && raw.speed <= SPEED_MAX)) {
    problems.push(`${at}speed has to be a number from ${SPEED_MIN} to ${SPEED_MAX}.`);
  }
  if (raw.speedCurve !== undefined && CLIP_FIELDS[kind].includes('speedCurve')) {
    const sourceLength = Array.isArray(raw.time) && raw.time.length === 2 && raw.time.every(isFinite) ? raw.time[1] - raw.time[0] : undefined;
    raw.speedCurve = checkSpeedCurve(raw.speedCurve, at, problems, sourceLength);
  }
  if (raw.speedCurve != null && raw.timeRemap != null) problems.push(`${at}cannot use both speedCurve and timeRemap on one clip.`);
  if (raw.timeRemap !== undefined && CLIP_FIELDS[kind].includes('timeRemap')) {
    const sourceLength = Array.isArray(raw.time) && raw.time.length === 2 && raw.time.every(isFinite) ? raw.time[1] - raw.time[0] : undefined;
    raw.timeRemap = checkTimeRemap(raw.timeRemap, at, problems, sourceLength);
  }
  if (raw.box !== undefined && kind !== 'sound') checkBox(raw.box, at, problems);
  if (raw.size !== undefined && !(isObject(raw.size) && Object.keys(raw.size).length === 2 && [raw.size.w, raw.size.h].every((v) => Number.isInteger(v) && v > 0 && v <= PAGE_SIZE_MAX))) {
    problems.push(`${at}size is the px a page is laid out at, whole numbers up to ${PAGE_SIZE_MAX}: { "w": 1920, "h": 1080 }.`);
  }
  if (raw.overrides !== undefined) {
    if (!Array.isArray(raw.overrides) || raw.overrides.length > 200) problems.push(`${at}overrides has to be a list (at most 200).`);
    else {
      /* fades to the millisecond, as every time is */
      for (const o of raw.overrides) if (isObject(o) && Array.isArray(o.fade)) o.fade = o.fade.map((v) => (typeof v === 'number' && isFinite(v) ? toMs(v) : v));
      raw.overrides.forEach((o, i) => checkOverride(o, `${at}overrides[${i}]: `, problems, kind, hasSource));
      const own = raw.overrides.filter((o) => isObject(o) && o.at === undefined);
      if (own.length > 1) problems.push(`${at}overrides has one entry of the clip's own (without at), not ${own.length}.`);
      /* both fades fit in the clip, when its length is written (a still's, or a fragment's end) */
      const fade = own[0]?.fade;
      const timed = Array.isArray(raw.time) && raw.time.length === 2 && raw.time.every(isFinite) && raw.time[0] >= 0 && raw.time[1] > raw.time[0];
      const length = timed ? clipSpan(raw, raw.time[1], `${where}clip`).length : null;
      if (pair(fade, isFinite) && length != null && fade[0] + fade[1] > length + 1e-3) {
        problems.push(`${at}fade [${fade.join(', ')}] is longer than the clip (${toMs(length)} s): in + out fit in its length.`);
      }
    }
  }
  if (raw.class !== undefined && (typeof raw.class !== 'string' || !raw.class.trim())) problems.push(`${at}class has to be class names.`);
  if (raw.style !== undefined && (typeof raw.style !== 'string' || !raw.style.trim())) problems.push(`${at}style has to be CSS declarations.`);
  if (raw.attrs !== undefined && !(isObject(raw.attrs) && Object.entries(raw.attrs).every(([k, v]) => (KEPT_ATTRIBUTE.test(k) || (kind === 'sound' && k === 'class')) && typeof v === 'string'))) {
    problems.push(`${at}attrs has to be text attributes: alt, title, lang, dir, data-* or aria-*.`);
  }
  /* M5: the graphic scene a clip carries — its layers' model and picture, and the order they are painted in among the
     clip's own entries (`src/graphic-scene.mjs` holds the channel's rules and its capacity). A scene that does not fit
     is said here, as every other thing that does not fit: the file is not read, so nothing is painted half-way. */
  const sceneText = isObject(raw.attrs) ? raw.attrs[GRAPHIC_SCENE_ATTR] : undefined;
  if (typeof sceneText === 'string') {
    if (kind !== 'page' && !hasSource) {
      problems.push(`${at}${GRAPHIC_SCENE_ATTR} holds the layers of a web page's elements; this clip is not one (its own entry has no at: { "fade": [in, out] }).`);
    } else {
      for (const one of sceneRefusals(sceneText, Array.isArray(raw.overrides) ? raw.overrides : [])) {
        problems.push(`${at}${GRAPHIC_SCENE_ATTR}: ${refusalText(one)}`);
      }
    }
  }
  if (raw.fx !== undefined && !validFx(raw.fx)) {
    problems.push(`${at}fx has to be an object with an effects list: each effect has an id, an effectId, and optional boolean enabled and primitive params.`);
  }
  if (raw.audioFx !== undefined) {
    const fxProblems = [];
    normalizeAudioFx(raw.audioFx, fxProblems, `${at}audioFx`);
    for (const problem of fxProblems) problems.push(`${problem.path}: ${problem.text}`);
  }
  if (raw.channelVolume !== undefined && !validChannelVolume(raw.channelVolume)) {
    problems.push(`${at}channelVolume has to be an object of numeric left/right levels.`);
  }
  if (raw.panner !== undefined && !validPanner(raw.panner)) {
    problems.push(`${at}panner has to be an object with a numeric balance and a mode of balance or pan.`);
  }
  if (problems.length > before) return null;
  const clip = ordered(raw, CLIP_FIELDS[kind]);
  if (clip.box) clip.box = ordered(clip.box, BOX_FIELDS);
  if (clip.size) clip.size = { w: clip.size.w, h: clip.size.h };
  if (clip.overrides) clip.overrides = clip.overrides.map((o) => ordered(o, OVERRIDE_FIELDS));
  return clip;
}

/** Seconds, to the millisecond. @param {number} s */
const toMs = (s) => Math.round(s * 1000) / 1000 || 0;

/** A name without the dashes at its ends (by index: a pattern for it backtracks over a long run of them). */
function trimDashes(/** @type {string} */ name) {
  let start = 0, end = name.length;
  while (start < end && name[start] === '-') start++;
  while (end > start && name[end - 1] === '-') end--;
  return name.slice(start, end);
}

/**
 * The name a clip gets when it has none: its source's file name (`assets/audio/vo/02-turn.m4a` → `02-turn`), with
 * `-2`, `-3` when taken. Letters are Unicode letters: a file named in Chinese keeps its name.
 */
export function clipIdFor(src, used) {
  const base = (src ?? '').split(/[/\\]/).pop() ?? '';
  const stem = trimDashes(base.replace(/\.[A-Za-z0-9]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-')) || 'clip';
  const taken = new Set(used);
  if (!taken.has(stem)) return stem;
  let n = 2;
  while (taken.has(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

/**
 * Name the clips that have no id, in place (before checking, so every clip downstream has a name). In place on
 * purpose: what is written back is what was read, so a name, once given, stays put on disk.
 */
function fillClipIds(tracks) {
  const taken = new Set();
  const blank = [];
  for (const track of tracks) {
    if (!isObject(track) || !Array.isArray(track.clips)) continue;
    for (const clip of track.clips) {
      if (!isObject(clip)) continue;
      if (typeof clip.id === 'string' && clip.id) taken.add(clip.id);
      else blank.push(clip);
    }
  }
  for (const clip of blank) {
    clip.id = clipIdFor(typeof clip.src === 'string' ? clip.src : undefined, taken);
    taken.add(clip.id);
  }
}

/**
 * Read an edit. Returns the normalized edit (fields in their written order) and every
 * problem found; `doc` is null when there is any (`whole`: the problem is with the edit as a whole, so nothing in it
 * was checked). Clips without an id are named in `value` itself (see fillClipIds).
 */
export function readFilm(value) {
  /* a problem with the whole (a wrong stage, no tracks) stops the reading: nothing below it can be checked */
  const fail = (message) => ({ doc: null, problems: [message], whole: true });
  if (!isObject(value)) return fail(`${FILM_FILE} has to be read as a stage and its tracks.`);
  if ('clips' in value && !('tracks' in value)) {
    return fail(`${FILM_FILE} holds its clips in tracks: each <section> is a track.`);
  }
  const extra = Object.keys(value).filter((k) => !['stage', 'tracks', 'keyframes', 'fxPresets'].includes(k));
  if (extra.length) return fail(`${FILM_FILE} is a stage, its tracks, the keyframes its clips move by and the project's
 effect presets; there is nothing else: ${extra.join(' · ')}`);
  if (value.keyframes !== undefined && !(isObject(value.keyframes) && Object.entries(value.keyframes).every(([k, v]) => KEYFRAMES_NAME.test(k) && typeof v === 'string'))) {
    return fail(`${FILM_FILE}'s keyframes are named CSS @keyframes, each name its body's.`);
  }
  if (value.fxPresets !== undefined && !validFxPresets(value.fxPresets)) {
    return fail(`${FILM_FILE}'s effect presets are { "version": 1, "items": [{ "id", "name", "effects": [{ "effectId", "params" }] }] }.`);
  }
  const stage = value.stage ?? DEFAULT_STAGE;
  if (!isObject(stage) || !(Number.isInteger(stage.w) && stage.w > 0) || !(Number.isInteger(stage.h) && stage.h > 0)) {
    return fail(`${FILM_FILE} wants a picture size of positive whole numbers: <meta name="viewport" content="width=1920, height=1080"> (without one, it is 1920 × 1080).`);
  }
  if (!Array.isArray(value.tracks)) return fail(`${FILM_FILE} needs its tracks: each <section> is one.`);
  fillClipIds(value.tracks);

  const problems = [];
  const tracks = [];
  const seen = new Map();
  value.tracks.forEach((row, ti) => {
    if (!isObject(row)) { problems.push(`tracks[${ti}]: a track is a <section> of clips.`); return; }
    const extraKeys = Object.keys(row).filter((k) => !TRACK_FIELDS.includes(k));
    if (extraKeys.length) problems.push(`tracks[${ti}]: unrecognised field: ${extraKeys.join(' · ')}`);
    if (!Array.isArray(row.clips)) { problems.push(`tracks[${ti}]: a track is a <section> of clips; this one has none to read.`); return; }
    const clips = [];
    row.clips.forEach((raw, ci) => {
      const src = isObject(raw) && typeof raw.src === 'string' ? ` "${raw.src}"` : '';
      const where = `tracks[${ti}].clips[${ci}]${src}`;
      const clip = readClip(raw, where, problems);
      if (!clip) return;
      const dup = seen.get(clip.id);
      if (dup != null) {
        problems.push(`tracks[${ti}].clips[${ci}] and ${dup} both have the id "${clip.id}" — every clip id has to be unique.`);
        return;
      }
      seen.set(clip.id, `tracks[${ti}].clips[${ci}]`);
      clips.push(clip);
    });
    for (const flag of ['locked', 'hidden', 'muted']) {
      if (row[flag] != null && typeof row[flag] !== 'boolean') { problems.push(`tracks[${ti}]: ${flag} has to be true / false.`); return; }
    }
    if (row.attrs !== undefined && !(isObject(row.attrs) && Object.entries(row.attrs).every(([k, v]) => KEPT_TRACK_ATTRIBUTE.test(k) && typeof v === 'string'))) {
      problems.push(`tracks[${ti}]: attrs has to be text attributes: id, class, title, lang, dir, data-* or aria-*.`);
      return;
    }
    const captions = row.captions === undefined ? null : readCaptions(row.captions, `tracks[${ti}]`, problems);
    if (row.captions !== undefined && !captions) return;
    if (captions && row.clips.length) { problems.push(`tracks[${ti}]: a caption track holds its <track> alone — its clips go on a track of their own.`); return; }
    tracks.push({ clips, ...(row.locked === true ? { locked: true } : {}), ...(row.hidden === true ? { hidden: true } : {}), ...(row.muted === true ? { muted: true } : {}), ...(row.attrs && Object.keys(row.attrs).length ? { attrs: row.attrs } : {}), ...(captions ? { captions } : {}) });
  });
  if (problems.length) return { doc: null, problems };
  const keyframes = value.keyframes && Object.keys(value.keyframes).length ? { keyframes: { ...value.keyframes } } : {};
  /* an empty preset list is absence: the field disappears rather than leaving `{ items: [] }` in every document */
  const fxPresets = validFxPresets(value.fxPresets) && value.fxPresets.items.length
    ? { fxPresets: { version: value.fxPresets.version, items: value.fxPresets.items } } : {};
  return { doc: { stage: { w: stage.w, h: stage.h }, tracks, ...keyframes, ...fxPresets }, problems };
}

/**
 * A caption track's `<track>` as read (SPEC §1 Captions): its WebVTT file (`src`), `kind` captions or subtitles, and
 * optionally `srclang` and `label`. Null, with what is wrong said in `problems`, when it is not one.
 */
function readCaptions(raw, where, problems) {
  if (!isObject(raw)) { problems.push(`${where}: a caption track is a <track kind="captions" src="captions/….vtt">.`); return null; }
  const extra = Object.keys(raw).filter((k) => !CAPTION_FIELDS.includes(k));
  if (extra.length) { problems.push(`${where}: a caption track's <track> takes kind, src, srclang and label: ${extra.join(' · ')}`); return null; }
  if (typeof raw.src !== 'string' || !/\.vtt$/i.test(raw.src.split(/[?#]/, 1)[0])) { problems.push(`${where}: a caption track's src is a WebVTT file (captions/….vtt).`); return null; }
  const kind = raw.kind ?? 'captions';
  if (!CAPTION_KINDS.includes(kind)) { problems.push(`${where}: a caption track's kind is captions or subtitles.`); return null; }
  for (const k of ['srclang', 'label']) if (raw[k] !== undefined && typeof raw[k] !== 'string') { problems.push(`${where}: ${k} is text.`); return null; }
  return { src: raw.src, kind, ...(raw.srclang ? { srclang: raw.srclang } : {}), ...(raw.label ? { label: raw.label } : {}) };
}

/** The edit, or an Error that lists every problem in it. */
export function parseFilm(value) {
  const { doc, problems, whole } = readFilm(value);
  if (doc) return doc;
  throw new Error(whole ? problems[0] : `${FILM_FILE} has ${problems.length} problem${problems.length > 1 ? 's' : ''}:\n  ${problems.join('\n  ')}`);
}

/* ── timing ──────────────────────────────────────────────────────────────── */

/** The rate a clip plays its source at: 1 for web pages and stills, which have no `speed`. */
export function clipSpeed(clip) {
  const kind = kindOf(clip);
  if (kind === 'page' || kind === 'still') return 1;
  const curve = clip.speedCurve;
  if (Array.isArray(curve) && curve.length >= 2 && isFinite(curve[0]?.speed)
    && curve[0].speed >= SPEED_MIN && curve[0].speed <= SPEED_MAX) return curve[0].speed;
  const v = clip.speed;
  return isFinite(v) && v >= SPEED_MIN && v <= SPEED_MAX ? v : 1;
}

function rateAt(curve, sourceSec) {
  const s = Math.max(0, sourceSec);
  for (let i = 1; i < curve.length; i += 1) {
    const a = curve[i - 1], b = curve[i];
    if (s <= b.at || i === curve.length - 1) {
      const k = b.at === a.at ? 0 : Math.max(0, Math.min(1, (s - a.at) / (b.at - a.at)));
      return a.speed + (b.speed - a.speed) * k;
    }
  }
  return curve.at(-1).speed;
}

function segmentSeconds(from, to, fromSpeed, toSpeed) {
  const source = to - from;
  const change = toSpeed - fromSpeed;
  if (Math.abs(change) < 1e-12) return source / fromSpeed;
  return source * Math.log1p(change / fromSpeed) / change;
}

/** Source-local segments of a speed curve, including the held final rate. */
export function speedCurveSegments(span) {
  const curve = span.speedCurve;
  if (!Array.isArray(curve) || curve.length < 2) return [];
  const sourceLength = span.to - span.from;
  const segments = [];
  let from = 0;
  for (let i = 1; i < curve.length && from < sourceLength; i += 1) {
    const to = Math.min(curve[i].at, sourceLength);
    if (to > from) segments.push({ from, to, fromSpeed: rateAt(curve, from), toSpeed: rateAt(curve, to) });
    from = to;
  }
  if (from < sourceLength) segments.push({ from, to: sourceLength, fromSpeed: curve.at(-1).speed, toSpeed: curve.at(-1).speed });
  return segments;
}

/** The same segments as a tempo processor schedules them: source bounds, film start, duration and effective rate. */
export function speedCurvePlayback(span) {
  let at = 0;
  return speedCurveSegments(span).map((segment) => {
    const length = segmentSeconds(segment.from, segment.to, segment.fromSpeed, segment.toSpeed);
    const item = { from: segment.from, to: segment.to, at, length, speed: (segment.to - segment.from) / length };
    at += length;
    return item;
  });
}

function curveLength(span) {
  return speedCurvePlayback(span).reduce((total, segment) => total + segment.length, 0);
}

function curveSourceAt(span, localSec) {
  let remaining = Math.max(0, Math.min(localSec, span.length));
  for (const segment of speedCurveSegments(span)) {
    const duration = segmentSeconds(segment.from, segment.to, segment.fromSpeed, segment.toSpeed);
    if (remaining > duration + 1e-12) { remaining -= duration; continue; }
    const slope = (segment.toSpeed - segment.fromSpeed) / (segment.to - segment.from);
    if (Math.abs(slope) < 1e-12) return segment.from + remaining * segment.fromSpeed;
    const limit = Math.log1p((segment.toSpeed - segment.fromSpeed) / segment.fromSpeed);
    const ratio = Math.max(Math.min(0, limit), Math.min(Math.max(0, limit), slope * remaining));
    return segment.from + segment.fromSpeed * Math.expm1(ratio) / slope;
  }
  return span.to - span.from;
}

/**
 * Which part of its source a clip plays and how long it lasts on the film.
 *
 * `native`: the source's own length in seconds: a video's or a sound's file length, a web page's duration. Not
 * needed for a still, whose `time` is its length (a still is a source of endless length, cut by `time`), and none
 * for a page without a duration, which has no end either: its `time` is its length too.
 *
 * Returns `{ from, to, speed, length }`: the source seconds [from, to) and the film seconds the clip takes. A speed
 * curve's points are source-local seconds; its length integrates 1 / speed between them and holds the last rate to
 * the source end. A web page may run past its own end (it holds its last frame); a file may not. Throws, with the
 * clip named by `where`, when the trim is impossible.
 */
export function clipSpan(clip, native, where = 'clip') {
  const kind = kindOf(clip);
  const time = clip.time ?? [];
  /* a music-edited sound plays the segments its version names, expanded by `timeline.mjs`: its length on the film
     is the version's, not the file's. The segments are checked with the field (music-edit/schema.mjs), against each
     other; the file's own end is checked when the segments play. */
  if (kind === 'sound' && clip.musicEdit) {
    const length = Number(clip.musicEdit.actualMs) / 1000;
    if (!(isFinite(length) && length > 0)) throw new Error(`${where}: musicEdit.actualMs has to be a positive length.`);
    /* the segments name parts of the file: a version reaching past its end cannot be played or mixed */
    if (isFinite(native) && native > 0) {
      for (const [i, s] of (clip.musicEdit.versions?.[clip.musicEdit.selected ?? 0]?.segments ?? []).entries()) {
        if (Number(s.toMs) > native * 1000 + 1e-3 || Number(s.fromMs) < 0) {
          throw new Error(`${where}: musicEdit version ${clip.musicEdit.selected ?? 0} segment ${i} is outside the file (${toMs(native)} s).`);
        }
      }
    }
    return { from: 0, to: length, speed: 1, length };
  }
  const from = time[0] ?? 0;
  const still = kind === 'still';
  if (still) {
    if (!(time.length === 2 && time[1] > 0)) {
      throw new Error(`${where}: a still has no length of its own — say how long it stays with a media fragment, e.g. src="photo.png#t=0,4".`
        + '\n  On a video or a sound #t= is a trim into the file; on a picture there is nothing to trim,'
        + ' so those two numbers are the length.');
    }
    return { from, to: time[1], speed: 1, length: time[1] - from };
  }
  if (!(isFinite(native) && native > 0) && time.length !== 2) {
    if (kind === 'page') {
      throw new Error(`${where}: this page has no duration, so it has no end of its own — say how long it plays with a media fragment, e.g. src="title.html#t=0,4".`
        + '\n  A page with a duration plays all of it without #t=; a page without one is like a still.');
    }
    throw new Error(`${where}: no length to trim against.`);
  }
  const to = time[1] ?? native;
  if (from < -TRIM_EPS) throw new Error(`${where}: #t=${from},… starts below 0 (#t= is a part of the file, within [0, its length]).`);
  if (to + TRIM_EPS < from) throw new Error(`${where}: #t=${from},${to} has to end after it starts.`);
  if (kind !== 'page' && isFinite(native) && native > 0) {
    if (to > native + PAST_END_EPS) throw new Error(`${where}: #t=${from},${to} ends past the file's length of ${native} s (#t= is a part of the file, within [0, its length]).`);
    if (from > native + PAST_END_EPS) throw new Error(`${where}: #t=${from},${to} starts past the file's length of ${native} s (#t= is a part of the file, within [0, its length]).`);
  }
  const speed = clipSpeed(clip);
  const speedCurve = kind === 'video' || kind === 'sound' ? clip.speedCurve : undefined;
  const timeRemap = kind === 'video' || kind === 'sound' ? clip.timeRemap : undefined;
  if (speedCurve && timeRemap) throw new Error(`${where}: cannot use both speedCurve and timeRemap on one clip.`);
  const span = { from, to, speed, ...(speedCurve ? { speedCurve } : {}), ...(timeRemap ? { timeRemap } : {}) };
  if (timeRemap) {
    span.timeRemap = normalizeTimeRemap(timeRemap, to - from);
    span.length = span.timeRemap.enable ? timeRemapDuration(span.timeRemap) : to - from;
  } else if (speedCurve) {
    if (speedCurve.length < 2 || speedCurve[0].at !== 0 || speedCurve.at(-1).at >= to - from) {
      throw new Error(`${where}: speedCurve last point has to be before the clip's source end (${toMs(to - from)} s).`);
    }
    span.length = curveLength(span);
  } else span.length = (to - from) / speed;
  return span;
}

/** The source-local rate at a second of the clip's source. */
export function speedAt(span, sourceSec) {
  if (Array.isArray(span.timeRemap?.keyframes) && span.timeRemap.keyframes.length >= 2) {
    return sampleTimeRemap(span.timeRemap, timeRemapAtSource(span.timeRemap, sourceSec - span.from, span.to - span.from), span.to - span.from).speedPercent / 100;
  }
  return Array.isArray(span.speedCurve) && span.speedCurve.length >= 2 ? rateAt(span.speedCurve, sourceSec) : span.speed;
}

/** A clip's source page path, when it has one: the page its picture was rendered from, kept as an attribute. */
export function sourceOf(clip) {
  const s = clip?.attrs?.['data-source'];
  return typeof s === 'string' && s ? s : null;
}

/**
 * The seconds of that source page a clip's file holds, from `data-origin="from,to"`, or null when it says none (or
 * says one that is not a forward interval). Read here so playback clamps frames to the source, not to the file when
 * the file outlasts the source.
 */
export function originOf(clip) {
  const raw = clip?.attrs?.['data-origin'];
  if (typeof raw !== 'string') return null;
  const parts = raw.split(',');
  if (parts.length !== 2) return null;
  const from = Number(parts[0]);
  const to = Number(parts[1]);
  return Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to > from ? { from, to } : null;
}

/**
 * The source second a clip shows `localSec` into the film's span of it. A web page past its own end holds its last
 * frame (`native` − 1 ms: the page's frame(t) takes t in [0, duration)): the same hold applies to a clip of a page
 * rendered into a file, whose source interval `data-origin` may be shorter than the file. A clip with no source is
 * left exactly as before.
 */
export function sourceAt(span, localSec, clip, native) {
  const local = Math.max(0, Math.min(localSec, span.length));
  const localSource = Array.isArray(span.timeRemap?.keyframes) && span.timeRemap.keyframes.length >= 2
    ? (span.timeRemap.enable ? sampleTimeRemap(span.timeRemap, local, span.to - span.from).srcTime : local)
    : Array.isArray(span.speedCurve) && span.speedCurve.length >= 2 ? curveSourceAt(span, localSec) : localSec * span.speed;
  const t = span.from + localSource;
  /* a source clip names the page it came from: hold its frames inside that page's seconds, not the file's */
  if (sourceOf(clip) !== null) {
    const origin = originOf(clip);
    if (origin) return Math.max(origin.from, Math.min(t, origin.to - 1e-3));
  }
  return kindOf(clip) === 'page' && isFinite(native) ? Math.max(0, Math.min(t, native - 1e-3)) : t;
}

/** The film-local second at which a clip reaches a source second, clamped to its source span. */
export function filmAt(span, sourceSec) {
  const localSource = Math.max(0, Math.min(sourceSec - span.from, span.to - span.from));
  if (Array.isArray(span.timeRemap?.keyframes) && span.timeRemap.keyframes.length >= 2) {
    return span.timeRemap.enable ? timeRemapAtSource(span.timeRemap, localSource, span.to - span.from) : localSource;
  }
  if (!Array.isArray(span.speedCurve) || span.speedCurve.length < 2) return localSource / span.speed;
  let elapsed = 0;
  for (const segment of speedCurveSegments(span)) {
    const to = Math.min(localSource, segment.to);
    elapsed += segmentSeconds(segment.from, to, segment.fromSpeed, rateAt(span.speedCurve, to));
    if (localSource <= segment.to) break;
  }
  return elapsed;
}

/* ── fades ───────────────────────────────────────────────────────────────── */

/** A clip's authored fades, `[in, out]` in seconds (its overrides' entry without `at`), or null when it has none. */
export function clipFade(clip) {
  const own = Array.isArray(clip?.overrides) ? clip.overrides.find((o) => isObject(o) && o.at === undefined) : null;
  const fade = own?.fade;
  return pair(fade, (v) => isFinite(v) && v >= 0) ? [fade[0], fade[1]] : null;
}

/**
 * A clip's authored fade curve, `[in, out]` tensions (−1…1, 0 a straight ramp), or null when it wrote none (an older
 * film, or one that never shaped its fades). It rides on the clip's own entry beside `fade`, which stays required.
 */
export function clipFadeCurve(clip) {
  const own = Array.isArray(clip?.overrides) ? clip.overrides.find((o) => isObject(o) && o.at === undefined) : null;
  return validCurve(own?.curve) ? [own.curve[0], own.curve[1]] : null;
}

/**
 * Which sides of a clip's own fade the author set, `[in, out]` booleans (`manual`, beside `fade` in the clip's own
 * entry), or null when the film says nothing: an older film, whose authored fade is the author's on both sides. A side
 * the author set is never crossfaded automatically; a side they did not is, even beside a manual `[0, 0]`.
 */
export function clipFadeManual(clip) {
  const own = Array.isArray(clip?.overrides) ? clip.overrides.find((o) => isObject(o) && o.at === undefined) : null;
  const manual = own?.manual;
  return pair(manual, (v) => typeof v === 'boolean') ? [Boolean(manual[0]), Boolean(manual[1])] : null;
}

/** How many segments a shaped ramp is sampled at (`fadeKnots`): enough that a schedule reads as the curve it draws. */
const FADE_RAMP_STEPS = 16;
/** The tension of a ramp: a number −1…1, 0 when it says nothing this version reads. @param {unknown} v */
const tensionOf = (v) => (isFinite(v) ? Math.max(-1, Math.min(1, /** @type {number} */ (v))) : 0);

/**
 * A fade ramp's progress → gain, shaped by its tension `ti` (−1…1): the power family `u ** (2 ** (2 * ti))`, so
 * `ti = 0` is the identity, `1` starts slow and ends fast (soft in), `−1` the other way. `u` is clamped to 0…1.
 * @param {number} u @param {number} [ti]
 */
export function fadeRamp(u, ti = 0) {
  const x = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return ti ? x ** 2 ** (2 * tensionOf(ti)) : x;
}

/**
 * How much of a clip shows and is heard `local` seconds into its `length` on the film, 0 to 1: a ramp up over its
 * first `fade[0]` seconds and down over its last `fade[1]` (SPEC §1), each shaped by its own tension in `curve`
 * (`[in, out]`, see fadeRamp). Fades longer together than the clip (its length not written in the file) are shortened
 * alike to fit.
 *
 * A crossfade between two clips is **equal amplitude**, not equal power: where the outgoing clip's fade-out has gain
 * `g`, the incoming clip's fade-in has `1 - g` at the same moment — the two ramps are complements, so a cut at the
 * middle is about −3 dB on uncorrelated material (`a² + b² = 1` would be the equal-power reading, and is not this).
 */
export function fadeGain(local, length, fade, curve) {
  if (!fade || !(length > 0)) return 1;
  const k = fade[0] + fade[1] > length ? length / (fade[0] + fade[1]) : 1;
  const fin = fade[0] * k, fout = fade[1] * k;
  const tiIn = tensionOf(curve?.[0]), tiOut = tensionOf(curve?.[1]);
  let g = 1;
  if (fin > 0) g = Math.min(g, fadeRamp(local / fin, tiIn));
  /* the fade-out runs backwards from the clip's end: progress 0 where it starts (gain 1), 1 at its end (gain 0) */
  if (fout > 0) g = Math.min(g, 1 - fadeRamp((local - (length - fout)) / fout, tiOut));
  return Math.max(0, Math.min(1, g));
}

/** A clip's fades fitted to its `length` (see fadeGain), or null. @returns {[number, number] | null} */
export function fittedFade(fade, length) {
  if (!fade || !(length > 0)) return null;
  const k = fade[0] + fade[1] > length ? length / (fade[0] + fade[1]) : 1;
  return [fade[0] * k, fade[1] * k];
}

/**
 * The corners of a clip's fades after `local` seconds, as `[local seconds, gain]`: where it is now, then each corner of
 * its ramps (the ramp up's end, the ramp down's start, its end), straight lines between — a shaped ramp (a tension
 * other than 0) is sampled at `FADE_RAMP_STEPS` points instead, so the schedule reads as the curve that is drawn. The
 * player schedules these as Web Audio ramps (studio/ui/src/editor/player.ts `fadeSteps` delegates here), so the sound
 * it plays and the picture's `fadeGain` cannot drift.
 *
 * Clock: `local` is seconds into the clip on the film (the trim's `skip` already taken off), `length` its seconds on
 * the film, `fade` its `[in, out]` as authored and `curve` their tensions (`[in, out]`, see fadeGain) — longer fades
 * are shortened alike to fit (fittedFade), exactly as fadeGain samples them.
 * @param {number} local @param {number} length @param {readonly [number, number] | null | undefined} fade
 * @param {readonly [number, number] | null | undefined} [curve]
 * @returns {[number, number][]}
 */
export function fadeKnots(local, length, fade, curve) {
  const fitted = fittedFade(fade, length);
  const knots = [[local, fadeGain(local, length, fade, curve)]];
  if (!fitted) return knots;
  const shaped = (i) => tensionOf(curve?.[i]) !== 0;
  /** every moment a corner or a sampled point of a shaped ramp says, in order */
  const at = new Set();
  const add = (u) => { if (u > local + 1e-6 && u <= length + 1e-6) at.add(Math.min(length, u)); };
  if (fitted[0] > 0 && shaped(0)) for (let i = 1; i <= FADE_RAMP_STEPS; i++) add((fitted[0] * i) / FADE_RAMP_STEPS);
  if (fitted[1] > 0 && shaped(1)) for (let i = 1; i <= FADE_RAMP_STEPS; i++) add(length - fitted[1] + (fitted[1] * i) / FADE_RAMP_STEPS);
  /* the corners themselves, as a straight ramp needs only them (and a shaped one has them among its samples) */
  add(fitted[0]);
  add(length - fitted[1]);
  add(length);
  for (const u of [...at].sort((x, y) => x - y)) {
    /* a corner at or before where the sound starts is no corner of this ramp; two corners at one moment are one */
    if (!(u > knots[knots.length - 1][0] + 1e-6)) continue;
    knots.push([u, fadeGain(u, length, fade, curve)]);
  }
  return knots;
}

/**
 * The longest overlap two clips on one track may share (ms) — and, being the same measure, the longest automatic
 * crossfade: a bare overlap fades for exactly the overlap it is (`autoCrossfadeFades`), so one cap says both. Studio's
 * placing and moving hold an overlap to it (`clampCrossfadeMs`); film.html is not held to it, as a document may
 * already overlap longer, and an authored fade is never rewritten to fit (`ops.mjs` `fitFades`).
 */
export const CROSSFADE_MAX_MS = 10_000;

/**
 * An overlap, or the fade an overlap makes, held to what a stack on one track may be: `ms`, 0 to `CROSSFADE_MAX_MS`
 * with both ends included (10000 stays 10000, 10001 becomes 10000). A negative asks for nothing and gives 0; an
 * endless ask (`Infinity`) gives the cap; what is not a number (`NaN`, a string, null, undefined) gives 0.
 * @param {number} ms the overlap or fade length asked for, in ms
 * @returns {number} 0…`CROSSFADE_MAX_MS`
 */
export function clampCrossfadeMs(ms) {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return 0;
  return Math.min(CROSSFADE_MAX_MS, Math.max(0, ms));
}

/**
 * Automatic crossfades: on one track, clips that overlap fade through each other — the one before fades out over the
 * overlap, the one after fades in, and the overlap is the transition between them. `items` are that track's clips in
 * `at` order: `{ at, end }`, the fade it wrote itself (`fade`, null when none) and whether it carries a cut motion
 * (`motion`: a move transition, motion-cut-in/out), and which of its two fades the author set (`manual`, per handle).
 * An older film wrote no `manual`: if either side of a pair authored a fade, the whole pair is left as authored — the
 * rule every film written before `manual` was made by. A film that did write `manual` is read per side: a side the
 * author owns keeps its fade, and the other side still crossfades. A pair that moves is left as authored too.
 *
 * Returns one `[in, out]` (or null) per item, in the same order: what the overlap adds. Nothing is written to the
 * file — this is the gain playback and a render work out.
 * @param {{ at: number, end: number, fade?: [number, number] | null, manual?: [boolean, boolean] | null,
 *   motion?: boolean }[]} items
 * @param {number} [min] overlaps shorter than this (s) are a touch, not a transition
 * @param {number} [max] longer stacks are held to this (s): CROSSFADE_MAX_MS
 * @returns {([number, number] | null)[]}
 */
export function autoCrossfadeFades(items, min = 0.2, max = CROSSFADE_MAX_MS / 1000) {
  const out = Array.isArray(items) ? items.map(() => null) : [];
  if (out.length < 2 || !(min >= 0)) return out;
  /* which of a clip's two sides the author owns: only an explicit `manual` says so per handle (new films). A side
     without one is ours to fill — but an older film, whose authored fade owned both sides, has its whole pair taken
     out of this rule below, so this reading never revives a fade it had left alone. */
  const hasManual = (item) => pair(item?.manual, (v) => typeof v === 'boolean');
  const manualOf = (item) => hasManual(item)
    ? [Boolean(item.manual[0]), Boolean(item.manual[1])]
    : [false, false];
  for (let i = 1; i < out.length; i++) {
    const after = items[i];
    if (!isObject(after) || after.motion) continue;
    /* the nearest clip before it that reaches into it: A may hold B, and clips may chain end to start */
    let j = -1;
    for (let k = i - 1; k >= 0; k--) {
      const one = items[k];
      if (isObject(one) && one.end > after.at) { j = k; break; }
    }
    if (j < 0) continue;
    const before = items[j];
    if (before.motion) continue;
    /* 只把“后一段压住前一段的尾巴”当作交叉淡化：前一段的淡出只能发生在它的结尾，若后一段整段落在前一段里，
       淡出就会落到错误的位置（那是叠在画面上的前层，不是过渡） */
    if (after.end < before.end) continue;
    /* the cap is the stack's own (CROSSFADE_MAX_MS): a longer overlap fades over its last ten seconds, no more */
    const overlap = Math.min(Math.min(before.end, after.end) - Math.max(before.at, after.at), max);
    if (!(overlap >= min)) continue;
    /* an older film (neither side wrote `manual`) that authored a fade on either side owns the whole pair: leave both
       sides as they were authored, the way it has always played (an explicit `[0, 0]` is an authored fade too) */
    if (!hasManual(before) && !hasManual(after) && (before.fade || after.fade)) continue;
    /* each side is the author's on its own: a manual fade-in of the incoming clip leaves the outgoing one's fade-out to
       the automatic rule, and the other way round */
    const afterManual = manualOf(after);
    const beforeManual = manualOf(before);
    if (!afterManual[0]) out[i] = [overlap, 0];
    if (!beforeManual[1]) out[j] = [out[j]?.[0] ?? 0, Math.max(out[j]?.[1] ?? 0, overlap)];
  }
  return out;
}

/**
 * The fades playback and a render work out for one track's clips: each clip's own (`fittedFade`), raised by the overlap
 * `autoCrossfadeFades` adds and shortened alike to fit its length. A clip takes no part — its own fade alone — when its
 * track is hidden, it is off (`disabled`), its file is gone (`missing`), or it lasts no time. One track only: clips of
 * other tracks never meet.
 *
 * The preview (`timeline.mjs`), an export for an editing program (`studio/server/exports.mjs`) and the crossfades the
 * timeline draws (`studio/ui/src/lib/crossfade-view.ts`) all ask this, so the same document fades the same way in all
 * three. Each result carries the `curve` that shapes it: the clip's authored tensions, or `[0, 0]` on an overlap's
 * automatic fade (an authored fade — a `[0, 0]` one included — takes its pair out of the automatic rule, so a curve
 * never rides on one). Nothing is written to the file.
 * @param {{ at: number, end: number, fade?: readonly [number, number] | null,
 *   manual?: readonly [boolean, boolean] | null,
 *   curve?: readonly [number, number] | null, motion?: boolean,
 *   hidden?: boolean, disabled?: boolean, missing?: boolean }[]} items one track's clips
 * @param {number} [min] overlaps shorter than this (s) are a touch, not a transition
 * @param {number} [max] longer stacks are held to this (s): CROSSFADE_MAX_MS
 * @returns {({ in: number, out: number, curve: [number, number] } | null)[]} one per item, in the same order
 */
export function effectiveFades(items, min = 0.2, max = CROSSFADE_MAX_MS / 1000) {
  const out = Array.isArray(items) ? items.map(() => null) : [];
  if (!out.length) return out;
  const own = items.map((item) => (isObject(item) ? fittedFade(item.fade ?? null, item.end - item.at) : null));
  const curves = items.map((item) => (isObject(item) && validCurve(item.curve) ? [item.curve[0], item.curve[1]] : [0, 0]));
  const live = [];
  items.forEach((item, i) => {
    if (!isObject(item) || item.hidden || item.disabled || item.missing) return;
    if (!(item.end > item.at)) return;
    live.push(i);
  });
  live.sort((a, b) => items[a].at - items[b].at || items[a].end - items[b].end);
  const auto = autoCrossfadeFades(live.map((i) => ({
    at: items[i].at, end: items[i].end, fade: own[i], manual: items[i].manual, motion: Boolean(items[i].motion),
  })), min, max);
  const added = new Map(live.map((i, k) => [i, auto[k]]));
  return out.map((_, i) => {
    const extra = added.get(i);
    /* 自动淡化叠在作者写的淡化上（取较大者），再按素材长度收短；曲线只在某侧确实被自动填充时才恒为直线，
       作者写的那一侧（含老工程整对保留的淡化）保留自己的曲线 */
    const fade = extra
      ? fittedFade([Math.max(own[i]?.[0] ?? 0, extra[0] ?? 0), Math.max(own[i]?.[1] ?? 0, extra[1] ?? 0)], items[i].end - items[i].at)
      : own[i];
    if (!fade) return null;
    const curve = [
      extra && extra[0] != null ? 0 : curves[i][0],
      extra && extra[1] != null ? 0 : curves[i][1],
    ];
    return { in: fade[0], out: fade[1], curve };
  });
}

/* ── placement ───────────────────────────────────────────────────────────── */

/**
 * Where a clip's picture lands on the stage. `kind` is the clip's (see clipKind); `own` the picture's own size: a
 * page's width × height (when it sets none, its clip's `size`, else the stage's), a video's or still's pixels. The box's w and h, its own size
 * without them, and with only one of them the other follows the picture's proportions. A video or still is its box
 * (the stage without one), the picture inside it as CSS says; a page is fitted whole inside its box and centered (its
 * own size, centered, without one). Returns the rectangle drawn `{ x, y, w, h }` before it turns, and `r`: degrees clockwise
 * about its center, which is the box's.
 */
export function pictureRect(kind, own, stage, box) {
  const [ow, oh] = own?.w > 0 && own?.h > 0 ? [own.w, own.h] : [stage.w, stage.h];
  const b = box ?? (kind === 'page' ? { x: (stage.w - ow) / 2, y: (stage.h - oh) / 2 } : { x: 0, y: 0, w: stage.w, h: stage.h });
  const bw = b.w ?? (b.h != null ? (b.h * ow) / oh : ow);
  const bh = b.h ?? (b.w != null ? (b.w * oh) / ow : oh);
  /* a video or still is its box; how the picture sits in it is CSS (object-fit: contain, unless the film says) */
  if (kind !== 'page') return { x: b.x, y: b.y, w: bw, h: bh, r: b.r ?? 0 };
  const k = Math.min(bw / ow, bh / oh);
  const w = ow * k, h = oh * k;
  return { x: b.x + (bw - w) / 2, y: b.y + (bh - h) / 2, w, h, r: b.r ?? 0 };
}

/* ── film.html: the file ──────────────────────────────────────────────────── */

/*
 * A film is a web page. Its <head> is the page's own (styles, fonts, the stage's size as the viewport); its <body> is
 * the tracks, each a <section>, the first on top, and each track's clips: <iframe> a web page, <video>, <img> a still,
 * <audio> a sound. Which seconds of its source a clip plays is a media fragment on its src (`a.mp4#t=2,6`); where it
 * starts on the film, `at`; where its picture sits, `left`, `top`, `width`, `height` and `rotate` in its own style;
 * how it looks, any other CSS. The reader below takes no more than that, and says where anything else is.
 */

/** The element of each kind of clip, and back. */
const KIND_OF_TAG = { iframe: 'page', video: 'video', img: 'still', audio: 'sound' };
const TAG_OF_KIND = { page: 'iframe', video: 'video', still: 'img', sound: 'audio' };
/** Where a picture sits: these of its style, in stage px (rotate in degrees), and nothing else may move it. */
const BOX_OF_PROP = { left: 'x', top: 'y', width: 'w', height: 'h', rotate: 'r' };
/** What the film sets itself (BOX_OF_PROP does the placing): written in a clip's style, it would fight the film. */
const PLACING = new Set(['position', 'inset', 'right', 'bottom', 'margin', 'transform', 'translate', 'scale', 'z-index', 'visibility', 'display']);
const TRACK_FLAGS = ['hidden', 'muted', 'locked'];
/** A CSS transition: its progress is history, so no frame of it is a function of t. */
const TRANSITION = /^transition(-|$)/;
const NO_TRANSITION = 'a transition\'s progress is history, so no frame of it is a function of t — move a clip with an animation (its time starts at its at): animation: rise .5s ease-out both, its @keyframes in the film\'s <style>.';
/** What keyframes may not change: what places a clip (it moves by translate, scale and rotate, on top of its box). */
const KEYFRAME_PLACING = new Set([...PLACING, 'left', 'top', 'width', 'height'].filter((p) => p !== 'translate' && p !== 'scale'));

/** CSS without its comments: each from its `/*` to the next `*\/` (to the end, unclosed), found in one pass. */
function withoutComments(/** @type {string} */ css) {
  let out = '';
  let at = 0;
  for (let open = css.indexOf('/*'); open !== -1; open = css.indexOf('/*', at)) {
    out += css.slice(at, open);
    const close = css.indexOf('*/', open + 2);
    if (close === -1) return out;
    at = close + 2;
  }
  return out + css.slice(at);
}

/**
 * What is wrong with the film's own CSS (its <style>): a transition, or keyframes that would place a clip rather than
 * move it on top of its box.
 * @param {string} css
 */
export function filmCssProblems(css) {
  const problems = [];
  const text = withoutComments(css);
  if (/(^|[;{\s])transition(-[a-z-]+)?\s*:/i.test(text)) problems.push(NO_TRANSITION);
  for (const m of text.matchAll(/@keyframes\s+([^\s{]+)\s*\{/gi)) {
    let depth = 1, i = m.index + m[0].length;
    const start = i;
    for (; i < text.length && depth > 0; i++) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; }
    const body = text.slice(start, i - 1);
    for (const d of body.matchAll(/([a-z-]+)\s*:/gi)) {
      const prop = d[1].toLowerCase();
      if (KEYFRAME_PLACING.has(prop)) {
        problems.push(`@keyframes ${m[1]}: ${prop} would place the clip — keyframes move a picture with translate (px, vw, vh), scale and rotate, on top of its box.`);
        break;
      }
    }
  }
  return problems;
}

/**
 * The `@keyframes` blocks of a film's CSS: each one's name, its body (what is between its braces) and where the whole
 * block is in `css`.
 * @param {string} css
 */
export function keyframeBlocks(css) {
  const out = [];
  for (const m of css.matchAll(/@keyframes\s+([^\s{]+)\s*\{/gi)) {
    let depth = 1, i = m.index + m[0].length;
    const open = i;
    for (; i < css.length && depth > 0; i++) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; }
    out.push({ name: m[1], body: css.slice(open, i - 1).trim(), start: m.index, end: i });
  }
  return out;
}
/** A keyframes block as the film writes it. */
const keyframesText = (/** @type {string} */ name, /** @type {string} */ body) => `@keyframes ${name} { ${body} }`;
/** A keyframes name: one CSS identifier. */
const KEYFRAMES_NAME = /^-?[A-Za-z_][\w-]*$/;
/** A clip's attributes, each with what it says. */
const CLIP_ATTRIBUTES = new Set(['id', 'src', 'at', 'disabled', 'speed', 'speedcurve', 'timeremap', 'volume', 'volumecurve', 'pancurve', 'muted', 'size', 'class', 'style', 'overrides', 'fx', 'audiofx', 'channelvolume', 'panner', 'musicedit']);

/** What one kind of clip does not take, and why. */
const NO_SOUND = 'has no sound: a sound is a clip of its own, an <audio> (or a <video>\'s own sound)';
const PAGE_ONLY = 'size is the px a web page is laid out at: a file has its own size.';
const NO_CHANNELS = 'has no separate sound: level and pan live on the sound clip of its own.';
const NOT_OF_KIND = {
  page: {
    volume: `a page ${NO_SOUND}.`, volumecurve: `a page ${NO_SOUND}.`, pancurve: `a page ${NO_SOUND}.`, muted: `a page ${NO_SOUND}.`, speed: 'a page has no speed: its own frame(t) decides how fast it moves.', speedcurve: 'a page has no speed curve: its own frame(t) decides how fast it moves.', timeremap: 'a page has no time remap: its own frame(t) decides how fast it moves.',
    channelvolume: `a page ${NO_CHANNELS}`, panner: `a page ${NO_CHANNELS}`, audiofx: `a page ${NO_CHANNELS}`, musicedit: 'musicEdit is a sound clip\'s: a page has no sound of its own.',
  },
  video: { size: PAGE_ONLY, musicedit: 'musicEdit is a sound clip\'s: a video\'s own sound is not edited by it.' },
  still: {
    volume: `a still ${NO_SOUND}.`, volumecurve: `a still ${NO_SOUND}.`, pancurve: `a still ${NO_SOUND}.`, muted: `a still ${NO_SOUND}.`, speed: 'a still has no speed: it holds for as long as its #t=0,length.', speedcurve: 'a still has no speed curve: it holds for as long as its #t=0,length.', timeremap: 'a still has no time remap: it holds for as long as its #t=0,length.', size: PAGE_ONLY,
    channelvolume: `a still ${NO_CHANNELS}`, panner: `a still ${NO_CHANNELS}`, audiofx: `a still ${NO_CHANNELS}`, musicedit: 'musicEdit is a sound clip\'s: a still has no sound.',
  },
  sound: { style: 'a sound has no look: it is heard, not seen.', size: PAGE_ONLY },
};

/**
 * What an agent writes from elsewhere (other editors' and video formats, web pages), answered with what it is here.
 */
const ATTRIBUTE_HINTS = {
  time: 'the part of the file goes on src as a media fragment: src="a.mp4#t=2,6" (its seconds 2 to 6)',
  start: 'at="…" (the film second it starts at)',
  'data-start': 'at="…" (the film second it starts at)',
  offset: 'at="…" (the film second it starts at)',
  duration: 'src="…#t=start,end" (which seconds of the file it plays; a still, or a page without a duration: #t=0,length)',
  'data-duration': 'src="…#t=start,end" (which seconds of the file it plays; a still, or a page without a duration: #t=0,length)',
  end: 'src="…#t=start,end" (which seconds of the file it plays)',
  'data-track-index': 'nothing: a clip\'s track is the <section> it is in (the first section is on top)',
  track: 'nothing: a clip\'s track is the <section> it is in (the first section is on top)',
  width: 'style="width: …px" (stage px)',
  height: 'style="height: …px" (stage px)',
  rate: 'speed="…"',
  playbackrate: 'speed="…"',
  gain: 'volume="…" (1 is the file\'s own level, 0 silent)',
  autoplay: 'nothing: the film plays its clips itself',
  controls: 'nothing: the film plays its clips itself',
  loop: 'nothing: the film plays its clips itself; a clip plays its part of the file once',
  playsinline: 'nothing: the film plays its clips itself',
  preload: 'nothing: the film loads its clips itself',
  loading: 'nothing: the film loads its clips itself',
  poster: 'nothing: a video shows its own frames',
  frameborder: 'nothing: a page clip has no border',
  scrolling: 'nothing: a page clip never scrolls',
  allow: 'nothing',
  allowfullscreen: 'nothing',
};

/** What a page's head holds; any other element begins the body. */
const HEAD_TAGS = new Set(['html', 'head', 'meta', 'link', 'style', 'title', 'base', 'script', 'noscript']);
const VOID_TAGS = new Set(['img', 'meta', 'link', 'br', 'hr', 'base', 'input', 'source', 'track', 'col', 'area', 'embed', 'param', 'wbr']);
/** Elements whose content is text up to their end tag, not markup. */
const RAW_TEXT = new Set(['script', 'style', 'iframe', 'textarea', 'title', 'xmp', 'noembed', 'noframes', 'noscript']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

const decode = (v) => v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e.toLowerCase()] ?? all;
});
const escapeAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/**
 * The markup of an HTML text, as a list: start tags (with their attributes, in order), end tags, comments and text,
 * each with where it is. The content of an element of RAW_TEXT is one text. Enough of HTML for a film's file: tags,
 * quoted and bare attribute values, comments, a doctype. **One reading of the file's markup, shared**: the export
 * reads a film's tags with it when the gate cannot read the document (studio/server/exports.mjs).
 */
export function markup(text) {
  const out = [];
  let i = 0;
  const textUpTo = (end) => { if (end > i) out.push({ type: 'text', start: i, end, text: text.slice(i, end) }); i = end; };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { textUpTo(text.length); break; }
    textUpTo(lt);
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 4);
      const end = close < 0 ? text.length : close + 3;
      out.push({ type: 'comment', start: i, end });
      i = end;
      continue;
    }
    if (text[i + 1] === '!' || text[i + 1] === '?') {
      const end = text.indexOf('>', i) < 0 ? text.length : text.indexOf('>', i) + 1;
      out.push({ type: 'doctype', start: i, end });
      i = end;
      continue;
    }
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(text.slice(i, i + 64));
    if (!tag) { textUpTo(i + 1); continue; }
    const closing = tag[1] === '/';
    const name = tag[2].toLowerCase();
    let j = i + tag[0].length;
    const attrs = [];
    let selfClosing = false;
    for (;;) {
      while (j < text.length && /\s/.test(text[j])) j++;
      if (j >= text.length) break;
      if (text[j] === '>') { j++; break; }
      if (text.startsWith('/>', j)) { selfClosing = true; j += 2; break; }
      if (text[j] === '/') { j++; continue; }
      const at = /^[^\s"'>\/=]+/.exec(text.slice(j, j + 256));
      if (!at) { j++; continue; }
      const attr = { name: at[0].toLowerCase(), value: '', start: j, end: j + at[0].length, bare: true };
      j += at[0].length;
      let k = j;
      while (k < text.length && /\s/.test(text[k])) k++;
      if (text[k] === '=') {
        k++;
        while (k < text.length && /\s/.test(text[k])) k++;
        const q = text[k];
        if (q === '"' || q === "'") {
          const close = text.indexOf(q, k + 1);
          const stop = close < 0 ? text.length : close;
          attr.value = decode(text.slice(k + 1, stop));
          j = Math.min(text.length, stop + 1);
        } else {
          const bare = /^[^\s>]*/.exec(text.slice(k))[0];
          attr.value = decode(bare);
          j = k + bare.length;
        }
        attr.bare = false;
        attr.end = j;
      }
      attrs.push(attr);
    }
    out.push({ type: closing ? 'close' : 'open', name, attrs, start: i, end: j, selfClosing });
    i = j;
    if (!closing && RAW_TEXT.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'i').exec(text.slice(i));
      const end = close ? i + close.index : text.length;
      if (end > i) out.push({ type: 'text', start: i, end, text: text.slice(i, end), raw: true });
      i = end;
      if (close) { out.push({ type: 'close', name, attrs: [], start: end, end: end + close[0].length }); i = end + close[0].length; }
    }
  }
  return out;
}

/** The line a place in the text is on, from 1. */
const lineAt = (text, at) => { let n = 1; for (let i = 0; i < at; i++) if (text.charCodeAt(i) === 10) n++; return n; };

/** Seconds as a media fragment writes them: plain seconds, `mm:ss` or `hh:mm:ss`, each with a fraction. */
function fragmentSeconds(v) {
  const s = v.replace(/^npt:/, '').trim();
  if (s === '') return 0;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
}

/** A style attribute's declarations, in order: `[property, value]`, the property in lower case. */
export function declarations(style) {
  const out = [];
  let depth = 0, quote = '', from = 0;
  const take = (to) => {
    const part = style.slice(from, to);
    const colon = part.indexOf(':');
    if (colon > 0) out.push([part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()]);
    else if (part.trim()) out.push([part.trim().toLowerCase(), '']);
  };
  for (let i = 0; i < style.length; i++) {
    const ch = style[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) { take(i); from = i + 1; }
  }
  take(style.length);
  return out;
}

/** A number of `unit` (`56px`, `12deg`; a bare 0 too), or NaN. */
const amount = (v, unit) => { const m = new RegExp(`^(-?\\d+(?:\\.\\d+)?|-?\\.\\d+)${unit}$`).exec(v.trim()); return m ? Number(m[1]) : v.trim() === '0' ? 0 : NaN; };

/** How an element is called in a problem: its tag, with its id or its file. */
function named(tag) {
  const id = tag.attrs.find((a) => a.name === 'id')?.value;
  const src = tag.attrs.find((a) => a.name === 'src')?.value;
  return `<${tag.name}${id ? ` id="${id}"` : src ? ` src="${src}"` : ''}>`;
}

/** One clip's element as the value's clip (unchecked: readFilm checks it), or null with what is wrong said. */
function clipOfTag(tag, where, problems) {
  const kind = KIND_OF_TAG[tag.name];
  const raw = {};
  const attrs = {};
  const before = problems.length;
  let muted = false;
  for (const a of tag.attrs) {
    const { name, value } = a;
    /* a sound's class names it, nothing more: it has no look */
    if (kind === 'sound' && name === 'class') { if (value.trim()) attrs.class = value; continue; }
    if (NOT_OF_KIND[kind]?.[name]) { problems.push(`${where}: ${NOT_OF_KIND[kind][name]}`); continue; }
    if (!CLIP_ATTRIBUTES.has(name)) {
      const hint = ATTRIBUTE_HINTS[name];
      if (!hint && KEPT_ATTRIBUTE.test(name)) { attrs[name] = value; continue; }
      problems.push(`${where}: ${name} is not an attribute of a clip${hint ? ` → ${hint}` : ' (a clip takes id, src, at, speed, volume, muted, class and style)'}.`);
      continue;
    }
    if (name === 'id') { if (value) raw.id = value; }
    else if (name === 'src') {
      const hash = value.indexOf('#');
      raw.src = srcPath(hash < 0 ? value : value.slice(0, hash));
      if (hash >= 0) {
        const m = /^t=([^,]*)(?:,(.*))?$/.exec(value.slice(hash + 1));
        const from = m ? fragmentSeconds(m[1]) : NaN;
        const to = m && m[2] !== undefined ? fragmentSeconds(m[2]) : undefined;
        if (!m || !Number.isFinite(from) || (to !== undefined && !Number.isFinite(to))) {
          problems.push(`${where}: src's fragment says which seconds of the file it plays, like src="a.mp4#t=2,6" (2 s to 6 s) or "#t=2" (2 s to the end) — "${value.slice(hash)}" is not that.${m ? '' : ' A # in the file\'s name is written %23.'}`);
        } else if (to !== undefined) raw.time = [from, to];
        else if (from > 0) raw.time = [from];
      }
    } else if (name === 'class') { if (value.trim()) raw.class = value.trim().split(/\s+/).join(' '); }
    else if (name === 'size') {
      const m = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i.exec(value);
      if (!m) problems.push(`${where}: size is the px the page is laid out at, width x height, like size="1920x1080" — "${value}" is not.`);
      else raw.size = { w: Number(m[1]), h: Number(m[2]) };
    }
    else if (name === 'muted') muted = true;
    else if (name === 'disabled') raw.disabled = true;
    else if (name === 'overrides') {
      try { raw.overrides = JSON.parse(value); }
      catch { problems.push(`${where}: overrides is Studio's list of the person's changes, as JSON — it does not read as JSON.`); }
    } else if (name === 'fx') {
      /* a bad effect chain says what is wrong but does not stop the other attributes from being read */
      try { raw.fx = JSON.parse(value); }
      catch { problems.push(`${where}: fx is Studio's effect chain, as JSON — it does not read as JSON.`); }
    } else if (name === 'speedcurve') {
      try { raw.speedCurve = JSON.parse(value); }
      catch { problems.push(`${where}: speedcurve is Studio's speed curve, as JSON — it does not read as JSON.`); }
    } else if (name === 'volumecurve') {
      try { raw.volumeCurve = JSON.parse(value); }
      catch { problems.push(`${where}: volumecurve is Studio's volume keyframes, as JSON — { "at": seconds, "gainDb": dB } points — it does not read as JSON.`); }
    } else if (name === 'pancurve') {
      try { raw.panCurve = JSON.parse(value); }
      catch { problems.push(`${where}: pancurve is Studio's pan keyframes, as JSON — { "at": seconds, "value": −1…1 } points — it does not read as JSON.`); }
    } else if (name === 'timeremap') {
      try { raw.timeRemap = JSON.parse(value); }
      catch { problems.push(`${where}: timeremap is Studio's output-to-source curve, as JSON — it does not read as JSON.`); }
    } else if (name === 'audiofx') {
      try { raw.audioFx = JSON.parse(value); }
      catch { problems.push(`${where}: audiofx is Studio's ordered audio processor chain, as JSON — it does not read as JSON.`); }
    } else if (name === 'channelvolume') {
      try { raw.channelVolume = JSON.parse(value); }
      catch { problems.push(`${where}: channelvolume is Studio's channel levels, as JSON — it does not read as JSON.`); }
    } else if (name === 'panner') {
      try { raw.panner = JSON.parse(value); }
      catch { problems.push(`${where}: panner is Studio's pan setting, as JSON — it does not read as JSON.`); }
    } else if (name === 'musicedit') {
      try { raw.musicEdit = JSON.parse(value); }
      catch { problems.push(`${where}: musicedit is Studio's AI music edit, as JSON — it does not read as JSON.`); }
    } else if (name === 'style') {
      const rest = [];
      for (const [prop, v] of declarations(value)) {
        if (BOX_OF_PROP[prop]) {
          const n = amount(v, prop === 'rotate' ? 'deg' : 'px');
          if (!Number.isFinite(n)) problems.push(`${where}: ${prop} is ${prop === 'rotate' ? 'degrees, like rotate: 8deg' : 'stage px, like ' + prop + ': 120px'} — "${v}" is not.`);
          else (raw.box ??= {})[BOX_OF_PROP[prop]] = n;
        } else if (PLACING.has(prop)) {
          problems.push(`${where}: ${prop} would move the clip — a picture is placed by left, top, width, height and rotate in its style.`);
        } else if (TRANSITION.test(prop)) {
          problems.push(`${where}: ${NO_TRANSITION}`);
        } else rest.push(`${prop}: ${v}`);
      }
      if (rest.length) raw.style = rest.join('; ');
    } else {
      /* at, speed, volume: numbers */
      const n = value.trim() === '' ? NaN : Number(value);
      if (!Number.isFinite(n)) problems.push(`${where}: ${name} is a number${name === 'at' ? ' of seconds (the film second it starts at)' : ''} — "${value}" is not.`);
      else raw[name] = n;
    }
  }
  if (raw.box) raw.box = { x: raw.box.x ?? 0, y: raw.box.y ?? 0, ...raw.box };
  if (muted) raw.volume = 0;
  if (Object.keys(attrs).length) raw.attrs = attrs;
  /* an <audio> of a video file is that video's sound alone (its picture, if used, is a <video> clip of its own) */
  if (kind === 'sound' && clipKind(raw.src) === 'video') raw.sound = true;
  if (typeof raw.src !== 'string' || !raw.src) problems.push(`${where}: a clip needs src, its file (relative to ${FILM_FILE}).`);
  else if (clipKind(raw.src) !== kind && !raw.sound) {
    const is = clipKind(raw.src);
    problems.push(`${where}: "${raw.src}" is ${is ? `a ${is === 'page' ? 'web page' : is}, a clip of <${TAG_OF_KIND[is]}>` : 'no clip a film plays (a web page, a video, a picture or a sound)'} — <${tag.name}> is for ${kind === 'page' ? 'a web page (.html)' : `a ${kind}`}.`);
  }
  return problems.length > before ? null : raw;
}

/**
 * Read a film.html: the value it says (clips named, see readFilm), checked, or every problem in it, each with the
 * line it is on. `layout` is where each part of the value is in the text, for filmHtml to write over.
 */
export function readFilmFile(text) {
  const marks = markup(text);
  const problems = [];
  const at = (m) => `${FILM_FILE}:${lineAt(text, m.start)}`;
  let stage;
  let bodyStart = -1;
  let viewport = null;
  /* its CSS: where each <style>'s text is, the keyframes in it, where the head ends */
  const styles = [];
  /** @type {Record<string, string>} */
  const keyframes = {};
  /** @type {Record<string, { start: number, end: number }>} */
  const keyframesAt = {};
  let headEnd = -1;
  /** The project's effect presets as the head's meta says them (E-11), and where that tag is. */
  let fxPresets = null;
  let fxPresetsAt = null;
  let i = 0;
  /* the head: anything a page's head holds, but no script (a film is not code: code is a page's), and the stage */
  for (; i < marks.length; i++) {
    const m = marks[i];
    if (m.type === 'close' && m.name === 'head') headEnd = m.start;
    if (m.type === 'open' && m.name === 'body') { bodyStart = m.end; i++; break; }
    /* an element of the body begins it, <body> written or not (as a browser reads it) */
    if (m.type === 'open' && !HEAD_TAGS.has(m.name)) { bodyStart = m.start; break; }
    if (m.type === 'text' && !m.raw && m.text.trim()) { bodyStart = m.start; break; }
    if (m.type !== 'open') continue;
    if (m.name === 'script') problems.push(`${at(m)}: a film runs no script — code goes in a web page of its own, a clip (<iframe src="title.html">); a clip moves by CSS animation.`);
    if (m.name === 'style') {
      const inner = marks[i + 1]?.raw ? marks[i + 1] : null;
      for (const p of filmCssProblems(inner ? inner.text : '')) problems.push(`${at(m)}: ${p}`);
      if (inner) {
        styles.push({ start: inner.start, end: inner.end });
        for (const k of keyframeBlocks(inner.text)) { keyframes[k.name] = k.body; keyframesAt[k.name] = { start: inner.start + k.start, end: inner.start + k.end }; }
      }
    }
    if (m.name === 'base') problems.push(`${at(m)}: a film has no <base>: its clips' files are relative to ${FILM_FILE}.`);
    if (m.name === 'meta' && m.attrs.find((a) => a.name === 'name')?.value.toLowerCase() === 'viewport') {
      viewport = m;
      const content = m.attrs.find((a) => a.name === 'content')?.value ?? '';
      const w = Number(/(?:^|[,;\s])width\s*=\s*(\d+)/i.exec(content)?.[1]);
      const h = Number(/(?:^|[,;\s])height\s*=\s*(\d+)/i.exec(content)?.[1]);
      if (!(w > 0 && h > 0)) problems.push(`${at(m)}: the viewport is the film's frame, in px: <meta name="viewport" content="width=1920, height=1080">.`);
      else stage = { w, h };
    }
    if (m.name === 'meta' && m.attrs.find((a) => a.name === 'name')?.value.toLowerCase() === 'openfilm:fx-presets') {
      const content = m.attrs.find((a) => a.name === 'content')?.value ?? '';
      try {
        const read = JSON.parse(content);
        if (!validFxPresets(read)) problems.push(`${at(m)}: the effect presets are Studio's: { "version": 1, "items": [{ "id", "name", "effects": [{ "effectId", "params" }] }] }.`);
        else { fxPresets = read; fxPresetsAt = { start: m.start, end: m.end }; }
      } catch {
        problems.push(`${at(m)}: the effect presets are Studio's, as JSON — this content does not read as JSON.`);
      }
    }
  }
  if (bodyStart < 0) bodyStart = text.length;
  /* the body: tracks, each a <section> of clips */
  const tracks = [];
  const lines = [];
  const layout = { bodyStart, bodyEnd: text.length, viewport: viewport ? { start: viewport.start, end: viewport.end } : null, fxPresetsAt, styles, keyframesAt, headEnd, tracks: [], tail: [] };
  let track = null;
  let pending = [];
  /** Where an element that has no place here ends (said once: its content and end tag are passed over with it). */
  const past = (from) => {
    const m = marks[from];
    if (m.type !== 'open' || VOID_TAGS.has(m.name) || m.selfClosing) return from;
    for (let j = from + 1, depth = 1; j < marks.length; j++) {
      if (marks[j].name !== m.name) continue;
      depth += marks[j].type === 'open' ? 1 : marks[j].type === 'close' ? -1 : 0;
      if (!depth) return j;
    }
    return marks.length;
  };
  const stray = (m) => m.type === 'open' && m.name === 'script' ? 'a film runs no script — code goes in a web page of its own, a clip (<iframe src="title.html">); a clip moves by CSS animation.'
    : m.type === 'open' && (m.name === 'style' || m.name === 'link') ? 'styles go in <head>.'
      : `<${m.type === 'close' ? '/' : ''}${m.name}> — a film's body is its tracks, each a <section> of clips (<iframe>, <video>, <img>, <audio>); anything else on screen is a web page of its own, a clip.`;
  for (; i < marks.length; i++) {
    const m = marks[i];
    if (m.type === 'comment') { pending.push(m); continue; }
    if (m.type === 'text') {
      if (m.text.trim()) problems.push(`${at(m)}: text "${m.text.trim().slice(0, 40)}" is outside any clip — words on screen are a web page of their own, a clip (<iframe src="title.html">).`);
      continue;
    }
    if (m.type === 'close' && (m.name === 'body' || m.name === 'html')) { layout.bodyEnd = m.start; break; }
    if (!track) {
      if (m.type === 'open' && m.name === 'section') {
        const raw = { clips: [] };
        for (const a of m.attrs) {
          if (TRACK_FLAGS.includes(a.name)) raw[a.name] = true;
          else if (KEPT_TRACK_ATTRIBUTE.test(a.name)) (raw.attrs ??= {})[a.name] = a.value;
          else problems.push(`${at(m)}: ${a.name} is not an attribute of a track — a <section> takes hidden, muted and locked (and id, class, title, data-*, aria-*, which say nothing to the film).`);
        }
        track = { raw, open: m, lead: pending, clips: [] };
        pending = [];
        continue;
      }
      problems.push(m.type === 'open' && KIND_OF_TAG[m.name]
        ? `${at(m)}: ${named(m)} is outside any track — every clip is in a <section>, a track (the first section is on top).`
        : `${at(m)}: ${stray(m)}`);
      i = past(i);
      continue;
    }
    if (m.type === 'close' && m.name === 'section') {
      track.close = m;
      track.tail = pending;
      pending = [];
      tracks.push(track.raw);
      lines.push({ line: lineAt(text, track.open.start), clips: track.clips.map((c) => c.line) });
      layout.tracks.push({ open: track.open, close: m, lead: track.lead, tail: track.tail, clips: track.clips.map((c) => c.at) });
      track = null;
      continue;
    }
    if (m.type === 'open' && m.name === 'track') {
      /* a caption track: its one <track> (SPEC §1 Captions); readFilm says what is wrong with it */
      const raw = {};
      for (const a of m.attrs) raw[a.name] = a.value;
      if (track.raw.captions) problems.push(`${at(m)}: a caption track holds one <track>.`);
      else track.raw.captions = raw;
      pending = [];
      continue;
    }
    if (m.type === 'open' && KIND_OF_TAG[m.name]) {
      const where = `${at(m)}: ${named(m)}`;
      let end = m.end;
      if (!VOID_TAGS.has(m.name) && !m.selfClosing) {
        /* <video>, <audio>, <iframe>: nothing inside, up to their end tag */
        let j = i + 1;
        while (j < marks.length && !(marks[j].type === 'close' && marks[j].name === m.name)) j++;
        if (j >= marks.length) { problems.push(`${where} has no </${m.name}>.`); break; }
        const inside = marks.slice(i + 1, j).find((n) => n.type !== 'comment' && !(n.type === 'text' && !n.text.trim()));
        if (inside) {
          problems.push(`${at(inside)}: ${named(m)} holds nothing: ${inside.name === 'source' ? 'its file is its own src' : inside.name === 'track' ? 'its words are a WebVTT beside its file (a.mp4 → a.vtt)' : 'a clip is its file'}.`);
        }
        end = marks[j].end;
        i = j;
      }
      const raw = clipOfTag(m, where, problems);
      if (raw) {
        track.raw.clips.push(raw);
        track.clips.push({ line: lineAt(text, m.start), at: { start: m.start, end, lead: pending, named: Boolean(raw.id) } });
      }
      pending = [];
      continue;
    }
    problems.push(`${at(m)}: ${m.type === 'open' && (m.name === 'script' || m.name === 'style') ? stray(m) : `<${m.type === 'close' ? '/' : ''}${m.name}> in a track — a track holds clips: <iframe> (a web page), <video>, <img> (a still) and <audio> (a sound).`}`);
    i = past(i);
  }
  if (track) problems.push(`${at(track.open)}: this <section> has no </section>.`);
  layout.tail = pending;
  const value = {
    stage: stage ?? { ...DEFAULT_STAGE }, tracks,
    ...(Object.keys(keyframes).length ? { keyframes } : {}),
    ...(fxPresets ? { fxPresets } : {}),
  };
  if (problems.length) return { value: null, doc: null, problems, layout: null };
  const read = readFilm(value);
  /* the value's places (tracks[1].clips[0]) said as the file's lines */
  const said = read.problems.map((p) => p.replace(/\btracks\[(\d+)\](?:\.clips\[(\d+)\])?(?: "[^"]*")?/g, (all, t, c) => {
    const place = lines[Number(t)];
    if (!place) return all;
    return c === undefined ? `${FILM_FILE}:${place.line} <section>` : `${FILM_FILE}:${place.clips[Number(c)]}`;
  }));
  return { value: read.doc ? value : null, doc: read.doc, problems: said, layout: read.doc ? layout : null };
}

/**
 * The part of a film.html that is not its tracks (its head: the stage, the styles, the fonts), as text: a player
 * changes the film in place when only the tracks changed, and loads it again when this did.
 */
export function filmHead(text) {
  const { layout } = readFilmFile(text);
  return layout ? text.slice(0, layout.bodyStart) + text.slice(layout.bodyEnd) : text;
}

/** A clip's element: its attributes in one order, its picture's place first in its style. */
export function clipTag(clip) {
  const kind = kindOf(clip);
  const tag = TAG_OF_KIND[kind];
  const t = clip.time;
  const num = (n) => String(Number(n.toFixed(3)));
  const src = srcHref(clip.src) + (t ? (t.length === 2 ? `#t=${num(t[0])},${num(t[1])}` : `#t=${num(t[0])}`) : '');
  const parts = [];
  if (clip.id) parts.push(`id="${escapeAttr(clip.id)}"`);
  parts.push(`src="${escapeAttr(src)}"`);
  if (clip.at) parts.push(`at="${num(clip.at)}"`);
  if (clip.disabled) parts.push('disabled');
  if (clip.speed != null && clip.speed !== 1) parts.push(`speed="${clip.speed}"`);
  if (clip.speedCurve != null) parts.push(`speedcurve='${JSON.stringify(clip.speedCurve).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`);
  if (clip.timeRemap != null) parts.push(`timeremap='${JSON.stringify(clip.timeRemap).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`);
  if (clip.volumeCurve != null) parts.push(`volumecurve='${JSON.stringify(clip.volumeCurve).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`);
  if (clip.panCurve != null) parts.push(`pancurve='${JSON.stringify(clip.panCurve).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`);
  if (clip.volume === 0) parts.push('muted');
  else if (clip.volume != null && clip.volume !== 1) parts.push(`volume="${clip.volume}"`);
  if (clip.size) parts.push(`size="${clip.size.w}x${clip.size.h}"`);
  if (clip.class) parts.push(`class="${escapeAttr(clip.class)}"`);
  const b = clip.box;
  const px = (v) => Number(v.toFixed(3));
  const style = [
    /* left and top always: a box at 0, 0 is still a box (without one, a picture has its own place) */
    ...(b ? [`left: ${px(b.x)}px`, `top: ${px(b.y)}px`] : []),
    ...(b?.w != null ? [`width: ${px(b.w)}px`] : []),
    ...(b?.h != null ? [`height: ${px(b.h)}px`] : []),
    ...(b?.r ? [`rotate: ${px(b.r)}deg`] : []),
    ...(clip.style ? [clip.style] : []),
  ];
  if (style.length) parts.push(`style="${escapeAttr(style.join('; '))}"`);
  if (clip.overrides?.length) parts.push(`overrides='${JSON.stringify(clip.overrides).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`);
  /* FX JSON in single quotes, as overrides are. No re-ordering here: the UI writes instances/params in a fixed key
     order, and filmHtml() compares objects, not text — re-ordering in core would make reads differ from writes. */
  const jsonAttr = (name, value) => `${name}='${JSON.stringify(value).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`;
  if (clip.fx != null) parts.push(jsonAttr('fx', clip.fx));
  if (clip.audioFx != null) parts.push(jsonAttr('audiofx', clip.audioFx));
  if (clip.channelVolume != null) parts.push(jsonAttr('channelvolume', clip.channelVolume));
  if (clip.panner != null) parts.push(jsonAttr('panner', clip.panner));
  if (clip.musicEdit != null) parts.push(jsonAttr('musicedit', clip.musicEdit));
  /* a value with double quotes in it (JSON, as Studio's data-props): in single quotes, as overrides are, so it reads as
     written */
  for (const [k, v] of Object.entries(clip.attrs ?? {})) {
    parts.push(v.includes('"') ? `${k}='${v.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'` : `${k}="${escapeAttr(v)}"`);
  }
  return `<${tag} ${parts.join(' ')}>${tag === 'img' ? '' : `</${tag}>`}`;
}

/** A caption track's `<track>`: kind, src, then its language and name. */
const captionsTag = (c) => `<track kind="${escapeAttr(c.kind ?? 'captions')}" src="${escapeAttr(srcHref(c.src))}"${c.srclang ? ` srclang="${escapeAttr(c.srclang)}"` : ''}${c.label ? ` label="${escapeAttr(c.label)}"` : ''}>`;
const sectionTag = (track) => `<section${Object.entries(track.attrs ?? {}).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('')}${TRACK_FLAGS.filter((f) => track[f]).map((f) => ` ${f}`).join('')}>`;
const viewportTag = (stage) => `<meta name="viewport" content="width=${stage.w}, height=${stage.h}">`;
/** E-11: the project's presets ride in the head as JSON, single-quoted as clip JSON is; escaped so the tag reads back. */
const FX_PRESETS_META = 'openfilm:fx-presets';
const presetsTag = (presets) => `<meta name="${FX_PRESETS_META}" content='${JSON.stringify(presets)
  .replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}'>`;
/** Two values read alike: what a reader makes of them is the same. */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The film.html that says `value`, written over `before` (the file's text as it was): its head stays as it was but
 * for the stage, and in its body every track and clip that did not change keeps its own text and the comments before
 * it; what changed is written anew. The body is laid out one element a line, a track's clips indented.
 */
export function filmHtml(value, before = '') {
  const prev = before ? readFilmFile(before) : null;
  const old = prev?.doc && prev.layout ? { text: before, doc: prev.doc, layout: prev.layout } : null;
  const stage = value.stage ?? DEFAULT_STAGE;
  const piece = (m) => old.text.slice(m.start, m.end);
  const comments = (list, indent) => list.map((c) => `${indent}${piece(c)}\n`).join('');
  /* the old clips by id, with their text: an unchanged one is written as it was */
  const kept = new Map();
  if (old) {
    old.layout.tracks.forEach((t, ti) => t.clips.forEach((place, ci) => {
      const clip = old.doc.tracks[ti]?.clips[ci];
      /* one written without an id gets it written (a name, once given, stays put) */
      if (clip) kept.set(clip.id, { clip, place, named: place.named });
    }));
  }
  const checked = readFilm(structuredClone(value)).doc;
  let body = '\n';
  (value.tracks ?? []).forEach((track, ti) => {
    const was = old?.layout.tracks[ti];
    const wasTrack = old?.doc.tracks[ti];
    body += was ? comments(was.lead, '') : '';
    const sameTrack = wasTrack && TRACK_FLAGS.every((f) => Boolean(wasTrack[f]) === Boolean(track[f])) && same(wasTrack.attrs ?? {}, track.attrs ?? {});
    body += was && sameTrack ? piece(was.open) : sectionTag(track);
    body += '\n';
    if (track.captions) body += `  ${captionsTag(track.captions)}\n`;
    (track.clips ?? []).forEach((clip, ci) => {
      const now = checked?.tracks[ti]?.clips[ci] ?? clip;
      const k = kept.get(now.id);
      if (k) body += comments(k.place.lead, '  ');
      body += `  ${k && k.named && same(k.clip, now) ? old.text.slice(k.place.start, k.place.end) : clipTag(now)}\n`;
    });
    if (was) body += comments(was.tail, '  ');
    body += '</section>\n';
  });
  if (old) body += comments(old.layout.tail, '');
  const keyframes = Object.entries(value.keyframes ?? {});
  const presets = value.fxPresets && value.fxPresets.items?.length ? `${presetsTag(value.fxPresets)}\n` : '';
  if (!old) {
    const css = keyframes.length ? `<style>\n${keyframes.map(([n, b]) => `  ${keyframesText(n, b)}\n`).join('')}</style>\n` : '';
    return `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n${viewportTag(stage)}\n${presets}${css}</head>\n<body>${body}</body>\n</html>\n`;
  }
  let head = old.text.slice(0, old.layout.bodyStart);
  /* what changes in the head, each a stretch of it and what goes there, written from the last back */
  const edits = [];
  const sameStage = old.doc.stage.w === stage.w && old.doc.stage.h === stage.h;
  if (!sameStage) {
    const v = old.layout.viewport;
    if (v) edits.push({ start: v.start, end: v.end, text: viewportTag(stage) });
    else {
      const open = /<head\b[^>]*>/i.exec(head) ?? /^\s*<!doctype[^>]*>/i.exec(head);
      const at = open ? open.index + open[0].length : 0;
      edits.push({ start: at, end: at, text: `\n${viewportTag(stage)}` });
    }
  }
  /* the keyframes the value says (none said: the file's as they are): each changed one in its place, each gone taken
     out with its line, each new one at the end of the last <style> (a new one if there is none) */
  if (value.keyframes !== undefined) {
    const was = old.doc.keyframes ?? {};
    const now = value.keyframes ?? {};
    for (const [name, at] of Object.entries(old.layout.keyframesAt)) {
      if (!(name in was)) continue;
      if (!(name in now)) {
        const line = /\n[ \t]*$/.exec(head.slice(0, at.start));
        const end = head[at.end] === '\n' && line ? at.end + 1 : at.end;
        edits.push({ start: line ? line.index + 1 : at.start, end, text: '' });
      } else if (now[name] !== was[name]) edits.push({ start: at.start, end: at.end, text: keyframesText(name, now[name]) });
    }
    const added = Object.entries(now).filter(([name]) => !(name in was));
    if (added.length) {
      const last = old.layout.styles[old.layout.styles.length - 1];
      const lines = added.map(([n, b]) => `  ${keyframesText(n, b)}\n`).join('');
      if (last) {
        const tail = /\s*$/.exec(head.slice(last.start, last.end))?.[0].length ?? 0;
        edits.push({ start: last.end - tail, end: last.end - tail, text: `\n${lines.replace(/\n$/, '')}` });
      } else {
        const at = old.layout.headEnd >= 0 ? old.layout.headEnd : head.length;
        edits.push({ start: at, end: at, text: `<style>\n${lines}</style>\n` });
      }
    }
  }
  /* E-11: the project's presets, when the value says them (none said: the head's stay as they are, so a merge that
     only carries clips cannot take them out). An empty list is said as absence and removes the tag. */
  if (value.fxPresets !== undefined) {
    const was = old.doc.fxPresets?.items?.length ? old.doc.fxPresets : null;
    const now = value.fxPresets?.items?.length ? value.fxPresets : null;
    const at = old.layout.fxPresetsAt;
    if (at) {
      if (!now) {
        const line = /\n[ \t]*$/.exec(head.slice(0, at.start));
        const end = head[at.end] === '\n' && line ? at.end + 1 : at.end;
        edits.push({ start: line ? line.index + 1 : at.start, end, text: '' });
      } else if (!same(now, was)) {
        edits.push({ start: at.start, end: at.end, text: presetsTag(now) });
      }
    } else if (now) {
      const v = old.layout.viewport;
      const place = v ? v.end : old.layout.headEnd >= 0 ? old.layout.headEnd : head.length;
      edits.push({ start: place, end: place, text: `\n${presetsTag(now)}` });
    }
  }
  for (const e of edits.sort((a, b) => b.start - a.start)) head = head.slice(0, e.start) + e.text + head.slice(e.end);
  return head + body + old.text.slice(old.layout.bodyEnd);
}

/**
 * clipSpan, but a trim that runs past its file is pulled back to the file's end instead of throwing.
 *
 * Writing a clip longer than its file happens outside the timeline's own fences (an agent's write, a compound's
 * copy, an old file): the player and the composer then had nothing to draw with and the whole film failed to load.
 * The file's end is the only honest answer there — play what exists — so `time` is clamped to `native` and the
 * span is built again. A trim that cannot be saved any other way (a start past the end, an empty range) is still
 * reported as the error it is.
 *
 * @returns {{ span: { from: number, to: number, speed: number, length: number, [key: string]: unknown }, clamped: boolean }}
 */
export function clipSpanLoose(clip, native, where = 'clip') {
  try {
    return { span: clipSpan(clip, native, where), clamped: false };
  } catch (e) {
    if (!(isFinite(native) && native > 0) || !Array.isArray(clip.time)) throw e;
    const [from, to] = clip.time;
    if (!(isFinite(from) && from >= 0)) throw e;
    const fixedTo = from <= native ? native : from;
    if (fixedTo === to) throw e;
    const again = { ...clip, time: [from, fixedTo] };
    try {
      return { span: clipSpan(again, native, where), clamped: true };
    } catch {
      throw e;
    }
  }
}
