// The film: film.html, played. The host serves film.html with this module (and, before it, its own start, filmStart
// in host.mjs); the file's own elements are the clips: an <iframe> a web page, a <video>, an <img> a still, an
// <audio> a sound for the mix. Where each plays and sits is what film-doc.mjs reads in the file, the same reading
// Studio plays and exports by; how each looks is the file's own CSS. Track 0, the first <section>, is on top.
import { MEDIA_RATE_MAX, MEDIA_RATE_MIN, clipFade, clipFadeCurve, clipFadeManual, clipSpan, clipSpanLoose, clipTag, declarations, effectiveFades, fadeGain, filmHead, fittedFade, keyframeBlocks, kindOf, mediaPlays, originOf, parseFilm, pictureRect, readFilmFile, sourceAt, sourceOf, speedAt, speedCurvePlayback, srcHref } from './film-doc.mjs';
import { paintList, restore, standsInFor } from './overrides.mjs';
import { installEditApi, resolveAnim } from './edit-api.mjs';
import { expandMusicEdit } from './music-edit/expand.mjs';
import { CAPTION_BASE_CSS, cueCss, cueLayout, cueNodes, readVtt, regionBox } from './captions.mjs';
import { planRemapFrame } from './time-remap-frames.mjs';

/* the file as written (without what the host puts in it), read as every reader reads it */
const own = new URL(location.href);
own.searchParams.set('film-host', '0');
const ownText = await (await fetch(own, { cache: 'no-store' })).text();
const read = readFilmFile(ownText);
/* what the tracks and the stage are not (the styles, the fonts): changed, the film is loaded again, not changed in
   place. The stage is the viewport's size, and the keyframes its clips move by are a value of the film's: both change
   in place (see change) */
const VIEWPORT = /<meta\b[^>]*\bname\s*=\s*["']?viewport\b[^>]*>/i;
const styleOf = (text) => {
  let out = text.replace(VIEWPORT, '');
  for (const k of keyframeBlocks(out).reverse()) out = out.slice(0, k.start) + out.slice(k.end);
  return out;
};
const head = styleOf(filmHead(ownText));
if (!read.doc) throw new Error(read.problems.length === 1 ? read.problems[0] : `film.html has ${read.problems.length} problems:\n  ${read.problems.join('\n  ')}`);
let doc = read.doc;
/* the stage, the same object while the film is shown: an edit of its size changes it in place (see reshape) */
const stage = { ...doc.stage };
Object.assign(document.body.style, { width: stage.w + 'px', height: stage.h + 'px', margin: '0', overflow: 'hidden', position: 'relative' });
const remapStyle = document.createElement('style');
remapStyle.textContent = '.film-remap-source{opacity:0!important}';
document.head.append(remapStyle);
/* the clips' elements, in the order the file has them (the reading above checked that is all a track holds) */
const CLIP_TAGS = new Set(['iframe', 'video', 'img', 'audio']);
const sections = [...document.body.children].filter((el) => el.localName === 'section');
const elements = sections.map((s) => { s.style.display = 'contents'; return [...s.children].filter((el) => CLIP_TAGS.has(el.localName)); });
/* the file written again while this page loaded (an editor's edit lands in a few writes): the page as it came and the
   file as read since hold other clips. It is loaded again, as it is now, a few times at most; still apart, they are
   said to be */
if (doc.tracks.length !== elements.length || doc.tracks.some((tr, ti) => tr.clips.length !== elements[ti].length)) {
  const again = new URL(location.href);
  const n = Number(again.searchParams.get('film-again')) || 0;
  if (n < 3) {
    again.searchParams.set('film-again', String(n + 1));
    location.replace(again.href);
    await new Promise(() => {});
  }
  throw new Error('film.html changed while it was read, again and again: the page and the file hold other clips');
}
const url = (src) => new URL(srcHref(src), location.href);
/**
 * A source page a clip names (`data-source`) as a URL on this film's own site. A page runs code, so only a page served
 * from here may be opened as a clip's picture: another site, or a scheme that is not a web page, is refused (the same
 * bound an export puts on a clip's own file, see exports.mjs' clipPath). Null: not a page this film may open.
 */
function sourceUrl(src) {
  if (typeof src !== 'string' || !src) return null;
  let href;
  try { href = url(src); } catch { return null; }
  return href.origin === location.origin && /^https?:$/.test(href.protocol) ? href : null;
}
/* an editor's preview (`?film-missing=skip`) plays on past a clip whose file is not there: the clip keeps its time,
   but is neither loaded, drawn nor heard. Anything else (a check, an export) says the missing file and stops */
const SKIP_MISSING = new URL(location.href).searchParams.get('film-missing') === 'skip';
const ready = (a) => Promise.resolve(typeof a.ready === 'function' ? a.ready() : a.ready);

/**
 * Each caption track as drawn: its layer over the picture (in its track's place in the stack), the CSS of its file's
 * STYLE, its cues and regions as read, and the cues on now, by the cue (their elements are kept while they stay on).
 * @type {{ ti: number, src: string, el: HTMLElement, css: HTMLStyleElement, cues: import('./captions.mjs').VttCue[], regions: Map<string, ReturnType<typeof regionBox>>, on: Map<object, HTMLElement>, hidden: boolean, read: Promise<void> | null }[]}
 */
const captionLayers = [];
let captionBase = null;
/** The text component's fonts and motions loading (see syncCaptions). */
let captionText = null;

/** A gate that runs what is given to it when fewer than `most` of its runs are going. */
function gate(most) {
  let busy = 0;
  const waiting = [];
  return async (fn) => {
    if (busy >= most) await new Promise((go) => waiting.push(go));
    busy++;
    try { return await fn(); } finally { busy--; waiting.shift()?.(); }
  };
}
/* a browser opens about six connections to one server: more files asked at once only wait behind each other */
const limited = gate(6);

/**
 * Each media file's own length and picture size, read once (the clips of one recording share it); null: unreadable.
 * Asked as `?film-facts`: a host that plays a lighter copy in a file's place (a proxy) answers this with the file.
 */
const factsBySrc = new Map();
function factsOf(src) {
  const href = url(src).href;
  if (!factsBySrc.has(href)) {
    factsBySrc.set(href, limited(() => new Promise((ok) => {
      /* a video element reads a sound's length too; its file is let go once read */
      const m = document.createElement('video');
      m.preload = 'metadata'; m.muted = true;
      const done = (facts) => { m.removeAttribute('src'); m.load(); ok(facts); };
      m.onloadedmetadata = () => {
        if (Number.isFinite(m.duration) && m.duration > 0) {
          done({ duration: m.duration, w: m.videoWidth, h: m.videoHeight });
          return;
        }
        /* a WAV whose header names no length (a data chunk of 0 or 0xFFFFFFFF: a streamed or cut-off write) plays
           with duration Infinity in Chromium; the host's ffprobe or the file's own header says what it is */
        void hostFacts(href)
          .then((facts) => facts ?? wavSeconds(href).then((seconds) => (seconds ? { duration: seconds, w: 0, h: 0 } : null)))
          .then(done);
      };
      /* a file the browser cannot read (ProRes footage, a codec it has no decoder for): what the host says it is */
      m.onerror = () => { void hostFacts(href).then((facts) => facts ?? wavSeconds(href).then((seconds) => (seconds ? { duration: seconds, w: 0, h: 0 } : null))).then(done); };
      const facts = new URL(href);
      facts.searchParams.set('film-facts', '1');
      m.src = facts.href;
    })));
  }
  return factsBySrc.get(href);
}

/**
 * What the host says a file is, when the browser cannot read it: ffprobe's length and picture size, asked beside the
 * film (`__film/media-facts`, the file named from the film's folder, see host.mjs); null when it does not say.
 * @param {string} href
 */
function hostFacts(href) {
  const src = new URL(href);
  if (src.origin !== location.origin) return Promise.resolve(null);
  /* the file from the film's folder, `../` and all (an edit kept apart from its project names its files so) */
  const here = new URL('.', location.href).pathname.split('/').slice(0, -1);
  const there = src.pathname.split('/');
  let same = 0;
  while (same < here.length && same < there.length - 1 && here[same] === there[same]) same++;
  const of = [...here.slice(same).map(() => '..'), ...there.slice(same)].join('/');
  return fetch(new URL(`__film/media-facts?of=${encodeURIComponent(of)}`, location.href))
    .then((r) => (r.ok ? r.json() : null)).then((f) => (f?.duration > 0 ? { duration: f.duration, w: f.w ?? 0, h: f.h ?? 0 } : null)).catch(() => null);
}

/**
 * A WAV's length read from its own header, for a file a browser reports no length for (see factsOf): `fmt ` says how
 * many bytes a second it spends, `data` where its samples start; a data chunk that names no length takes whatever the
 * file has left after that point. Null for anything that is not a RIFF/WAVE file, or whose header is not in the first
 * bytes read.
 * @param {string} href
 * @returns {Promise<number | null>}
 */
async function wavSeconds(href) {
  let res;
  try { res = await fetch(href, { headers: { Range: 'bytes=0-65535' } }); } catch { return null; }
  if (!res.ok) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length < 12) return null;
  const view = new DataView(buf.buffer);
  const tag = (at) => String.fromCharCode(buf[at] ?? 0, buf[at + 1] ?? 0, buf[at + 2] ?? 0, buf[at + 3] ?? 0);
  if (!(tag(0) === 'RIFF' || tag(0) === 'RF64') || tag(8) !== 'WAVE') return null;
  let at = 12;
  let rate = 0;
  let dataAt = -1;
  let dataSize = 0;
  while (at + 8 <= buf.length) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      if (body + 16 > buf.length) break;
      rate = view.getUint32(body + 8, true);
      if (!rate) rate = view.getUint32(body + 4, true) * view.getUint16(body + 2, true) * (view.getUint16(body + 14, true) / 8);
    } else if (id === 'data') {
      /* the samples run to the end of the file, whatever the chunk claims */
      dataAt = body;
      dataSize = size;
      break;
    }
    if (size === 0xFFFFFFFF) break;
    at = body + size + (size & 1);
  }
  if (!(rate > 0) || dataAt < 0) return null;
  const declared = Number((/\/\s*(\d+)\s*$/.exec(res.headers.get('content-range') ?? '') ?? [])[1]);
  const total = Number.isFinite(declared) ? declared : Number(res.headers.get('content-length') ?? NaN);
  let bytes = dataSize;
  if (!(bytes > 0) || bytes === 0xFFFFFFFF || (Number.isFinite(total) && dataAt + bytes > total)) {
    bytes = Number.isFinite(total) ? total - dataAt : NaN;
  }
  return bytes > 0 ? bytes / rate : null;
}

/**
 * Put a clip's element where film-doc's pictureRect says its picture lands in `box`. A page is drawn at its own size
 * (`c.nw` × `c.nh`) and scaled into place; a video or still is laid out at its box's size, so the file's CSS for it
 * (object-fit, border-radius, a mask) speaks in stage px. `c.w` × `c.h` is the element's own frame either way.
 * Everything that places it is written here, on the element itself: nothing in the file's CSS moves a clip. Its
 * animation's `translate`, `rotate` and `scale` (SPEC §1) go on top: its origin is its box's middle on the stage, and
 * the placing transform is written around it, so they move it in stage px and turn and size it about that middle.
 */
function place(c, box) {
  const at = pictureRect(c.kind, { w: c.nw, h: c.nh }, stage, box);
  /* a clip of a page rendered into a file carries its picture in an iframe: laid out at the page's own size and
     scaled into its box, as a page clip is, so a pick's local point names an element of that page */
  const page = c.kind === 'page' || Boolean(c.sourceFrame);
  c.w = page ? c.nw : at.w; c.h = page ? c.nh : at.h;
  const k = page ? ` scale(${at.w / c.nw}, ${at.h / c.nh})` : '';
  const cx = at.x + at.w / 2, cy = at.y + at.h / 2;
  Object.assign(c.el.style, {
    position: 'absolute', left: '0', top: '0', right: 'auto', bottom: 'auto', margin: '0', translate: 'none', rotate: 'none', scale: 'none',
    width: c.w + 'px', height: c.h + 'px', transformOrigin: `${cx}px ${cy}px`,
    /* T(−origin) · placing · T(origin), the first two of which cancel: about the origin it is the placing alone */
    transform: `rotate(${at.r}deg) translate(${-at.w / 2}px, ${-at.h / 2}px)${k} translate(${cx}px, ${cy}px)`,
  });
}

/* ── animated pictures ─────────────────────────────────────────────────── */

/* the pictures that may move by themselves: a GIF, an animated PNG or WebP */
const ANIMATED = /\.(gif|png|apng|webp)$/i;
/* how many of a moving picture's frames are kept decoded */
const FRAMES_KEPT = 48;

/**
 * A moving picture's frames and their timing, or null when it is still (or this browser cannot read it). Shown as a
 * clip, it is not left to play by itself: the frame its own timing has at the clip's time is drawn, counted from the
 * clip's start and looping as many times as the file says, then holding its last frame. So the same t always draws
 * the same picture.
 */
async function animationOf(href) {
  if (typeof ImageDecoder === 'undefined' || !ANIMATED.test(new URL(href).pathname)) return null;
  try {
    const res = await fetch(href);
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!res.ok || !type || !(await ImageDecoder.isTypeSupported(type))) return null;
    const decoder = new ImageDecoder({ data: await res.arrayBuffer(), type });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track?.animated || track.frameCount < 2) { decoder.close(); return null; }
    await decoder.completed;
    /* each frame's start, in ms; a delay under 20 ms is shown for 100 ms, as browsers show a GIF */
    const starts = [];
    let total = 0;
    for (let i = 0; i < track.frameCount; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      const ms = (image.duration ?? 0) / 1000;
      image.close();
      starts.push(total);
      total += ms >= 20 ? ms : 100;
    }
    return { decoder, starts, total, plays: track.repetitionCount + 1, kept: new Map() };
  } catch {
    return null;
  }
}

/** The frame a moving picture shows `s` seconds into its clip. */
function frameAt({ starts, total, plays }, s) {
  const ms = Math.max(0, s) * 1000;
  if (ms >= total * plays) return starts.length - 1;
  const at = ms % total;
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; }
  return lo;
}

/** A frame of a moving picture as a picture of its own (an object URL), decoded once and kept among the last few. */
function frameUrl(a, i) {
  let made = a.kept.get(i);
  if (!made) {
    made = a.decoder.decode({ frameIndex: i }).then(async ({ image }) => {
      const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      canvas.getContext('2d').drawImage(image, 0, 0);
      image.close();
      return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/png' }));
    });
    a.kept.set(i, made);
    if (a.kept.size > FRAMES_KEPT) {
      const [first, gone] = a.kept.entries().next().value;
      a.kept.delete(first);
      gone.then((u) => URL.revokeObjectURL(u), () => {});
    }
  }
  return made;
}

/**
 * Show a moving picture's frame for t on its element. `exact`: wait until the element has it decoded (an export's
 * frame); watched, the frame shows as soon as it is ready, unless a later one was asked meanwhile.
 */
async function animate(c, t, exact) {
  const i = frameAt(c.anim, t - c.at);
  c.frame = i;
  const src = await frameUrl(c.anim, i).catch(() => null);
  if (!src || c.frame !== i || c.el.src === src) return;
  c.el.src = src;
  if (exact) await c.el.decode().catch(() => {});
}

/**
 * A clip's animations (SPEC §1) held at its own time, `t − at`: paused here first, so the clock that holds the rest
 * of the document's at the film's t (FILM_CLOCK's settle) leaves them be. `c.moves`: it has any.
 */
function hold(c, t) {
  if (!c.moves) return;
  const list = c.el.getAnimations();
  c.moves = list.length > 0;
  for (const a of list) {
    if (a.playState !== 'paused') a.pause();
    a.currentTime = (t - c.at) * 1000;
  }
}
/** Whether a clip's look has it move, read again whenever its look changes, and its animations held at once. */
function moving(c) {
  c.moves = Boolean(c.el.getAnimations?.().length);
  if (c.moves) hold(c, shownT ?? c.at);
}

/**
 * A clip's own CSS on its element: only what changed, on the element as it is (rewritten whole, a playing video drops
 * the frame it shows). Its place is not in it: place() writes that.
 */
function wear(c, css) {
  if (c.css === css) return;
  /* its own opacity may change: the fade is taken off, its base read again, and put back at once (a frame between
     showed the clip whole where its fade has it faint, as an inspector's value is dragged) */
  unfade(c);
  c.base = undefined;
  const before = new Map(declarations(c.css)), after = new Map(declarations(css));
  for (const prop of before.keys()) if (!after.has(prop)) c.el.style.removeProperty(prop);
  for (const [prop, value] of after) if (before.get(prop) !== value) c.el.style.setProperty(prop, value.replace(/\s*!important\s*$/i, ''));
  c.css = css;
  refade(c);
}

/** A clip's look, as the file says it (its class and its own CSS), then its place and whether it shows. */
function dress(c, row) {
  if (!c.el) return;
  if ((c.el.getAttribute('class') ?? '') !== (row.class ?? '')) { unfade(c); c.base = undefined; c.el.setAttribute('class', row.class ?? ''); refade(c); }
  wear(c, row.style ?? '');
  /* how long it is on the film, for an animation timed from its end */
  if (c.span) c.el.style.setProperty('--clip-length', `${Math.round(c.span.length * 1000) / 1000}s`);
  moving(c);
  if ((c.kind === 'page' || c.sourceFrame) && !c.el.style.border) c.el.style.border = '0';
  /* track 0 on top; within a track the later a clip starts the higher it stacks, so a clip overlapping an earlier
     one on its own track shows over it (a same-track overlap, see autoCrossfadeFades) */
  c.el.style.zIndex = String((doc.tracks.length - c.ti) * 10000 + Math.min(9999, clips.filter((x) => x.ti === c.ti && x.at < c.at - SAME_TIME).length));
  /* a page coming on shows once it is drawn (see draw) */
  c.el.style.visibility = c.shown && !c.coming ? 'visible' : 'hidden';
  place(c, row.box);
}

/**
 * A clip's fades (SPEC §1): at `t` its picture shows `fadeGain` of its own opacity (its CSS's, `c.base`, read with
 * the fade off), set on its element with priority so no rule of the film's CSS hides it. Worked out from t alone.
 */
function fadeAt(c, t) {
  c.fadeT = t;
  const k = c.fade ? fadeGain(t - c.at, c.span.length, c.fade, c.fadeCurve) : 1;
  if (k >= 1) { unfade(c); return; }
  /* an animated opacity is read as it is at this moment (the clip's animation already held at t) */
  if (c.base == null || c.moves) { unfade(c); c.base = Number(getComputedStyle(c.el).opacity); }
  c.el.style.setProperty('opacity', String(c.base * k), 'important');
  c.faded = true;
}
/** The fade of a clip on screen, as at the moment it was last drawn (its look or its fades changed since). */
function refade(c) {
  if (c.shown && c.fadeT != null) fadeAt(c, c.fadeT);
}
/** The clip's own opacity back on its element, as its CSS says it. */
function unfade(c) {
  if (!c.faded) return;
  const own = new Map(declarations(c.css)).get('opacity');
  if (own) c.el.style.setProperty('opacity', own.replace(/\s*!important\s*$/i, ''));
  else c.el.style.removeProperty('opacity');
  c.faded = false;
}

/** `n` frames of the page's rendering: what was changed before is committed to the compositor. */
const frames = (n) => new Promise((done) => { const next = () => (--n > 0 ? requestAnimationFrame(next) : done()); requestAnimationFrame(next); });

const SAME_TIME = 1e-4; // s: a video's currentTime is kept to the microsecond, so a time set is read back a hair off
const PRESENT_MS = 1000; // how long a sought frame may take to be on screen before the seek is made again
const SEEK_TRIES = 3;

/**
 * Put a video on the frame at `t` and wait until that frame is the one on screen. `seeked` fires when the decoder
 * has the frame, not when the compositor shows it: captured right after, the picture is still the previous one
 * (often a stretch back, after a long seek), and the same t drew different pictures. The frame callback is the
 * moment the new frame is presented. Knowing how long the video's frames last (`frame`, from the host), the frame for t
 * is told by its time: the old frame, shown again as its video turns visible, is not taken for it, even after the seek
 * is done. Not knowing, a frame presented before the seek is done is taken for the old one when it is nearer where the
 * video was. Whether the frame was seen on screen (false: every try ran out).
 */
async function showVideoAt(v, t, frame = null) {
  /* Studio's interactive preview is watched by a person, not captured frame by frame: a paused video whose seek lands
     a few ms past `t` never presents another frame on its own, so insisting on `m <= t + 2ms` used to burn 1s + 1s + 3s
     timeouts (holding the draw lock for 5s and dropping every seek in between). Accept a frame within one frame of `t`
     in a quarter second, retry once at most, and never let a previous in-flight seek block for more than 0.4s. */
  const preview = typeof window !== 'undefined' && Boolean(window.__filmStudioPreview);
  const maxTries = preview ? 2 : SEEK_TRIES;
  /* a seek still under way (the start a video was woken at, see wake): its `seeked` and its frame would be taken for
     this one's, and the picture captured was the earlier time's */
  if (v.seeking) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); setTimeout(done, preview ? 400 : 10000); });
  /* the same time again (to the microsecond the element keeps): no seek, nothing new to present (a seek there would
     present nothing, and the wait would run out) */
  if (!v.seeking && Math.abs(v.currentTime - t) < SAME_TIME && v.readyState >= 2) return true;
  const before = v.currentTime;
  let sought = false;
  /* the frame a seek to t lands in starts at most a frame before t (and the seek goes a millisecond in, see host.mjs),
     with a quarter frame to spare for footage whose frames are not all as long; without the frame's length, the old
     frame is the one nearer where the video was than where it is sought (a frame there would look the same) */
  const right = preview
    ? (m) => (frame ? Math.abs(m - t) <= frame * 1.25 : Math.abs(m - t) <= 0.06)
    : (m) => (frame ? m <= t + 0.002 && t + 0.001 - m < frame * 1.25 : sought || Math.abs(m - t) <= Math.abs(m - before));
  const callback = typeof v.requestVideoFrameCallback === 'function';
  /* a seek made just after the file loaded can decode its frame and never present it (Chromium): the picture stays on
     the frame it had (the clip's first, where it was woken), however long it is waited for. Not presented in a
     moment, the seek is made again; the last try waits as long as a slow machine may need */
  for (let tries = 1; ; tries++) {
    const last = tries >= maxTries || !callback;
    let handle = 0;
    let timer = 0;
    const presented = callback
      ? new Promise((done) => {
        const next = () => { handle = v.requestVideoFrameCallback((now, meta) => { if (right(meta.mediaTime)) done(true); else next(); }); };
        next();
        timer = setTimeout(() => done(false), last ? (preview ? 350 : 3000) : (preview ? 300 : PRESENT_MS));
      })
      : null;
    /* again, half a millisecond on (the same frame): a seek to where the element already is may be skipped */
    v.currentTime = t + (tries - 1) * 0.0005;
    await new Promise((done) => {
      if (!v.seeking && v.readyState >= 2) { done(); return; }
      v.addEventListener('seeked', done, { once: true });
      v.addEventListener('loadeddata', done, { once: true });
      setTimeout(done, preview ? 1000 : 10000);
    });
    sought = true;
    const shown = presented ? await presented : true;
    clearTimeout(timer);
    if (handle) v.cancelVideoFrameCallback?.(handle);
    if (shown || last) return shown;
  }
}

/** Exact frames of video clips seen on screen, and ones never seen (a host tells a browser that shows no video by it). */
const videoSeen = { shown: 0, unshown: 0 };

/**
 * Every video a page moved in its frame, until its new frame is on screen (SPEC §4: a host waits for pending seeks):
 * decoded (`seeked`), then presented (the frame callback), each with a time limit so a stalled video cannot hold the
 * film. A page's own footage is as exact as a video clip's.
 */
function mediaShown(page) {
  return Promise.all([...page.querySelectorAll('video')].map((v) => (v.seeking || v.readyState < 2 ? new Promise((done) => {
    const shown = () => (typeof v.requestVideoFrameCallback === 'function' ? (v.requestVideoFrameCallback(() => done()), setTimeout(done, 1000)) : done());
    v.addEventListener('seeked', shown, { once: true });
    v.addEventListener('loadeddata', shown, { once: true });
    setTimeout(done, 10000);
  }) : null)));
}

/*
 * While the film plays, a video plays by itself instead of being sought frame by frame (a seek decodes from the last
 * key frame: on a long one each frame costs more, and playback stutters). It is kept on the film's clock by its pace,
 * never by seeking while it is near: further off than ROLL_STEER (two frames running) it plays ROLL_NUDGE faster or
 * slower until it is back within ROLL_SETTLE, and only further off than ROLL_SEEK is it sought. The host says the film
 * plays (watch's `play`); a still moment or a scrub seeks (see glance). A video about to come on is sought ahead and
 * starts a moment before its cut, so it is running in step when it shows. When the film stops, every video stops; a
 * frame asked of window.film (an export's) is always exact.
 */
const ROLL_SEEK = 0.5;    // s: a playing video further off the film's clock than this is sought again
const ROLL_STEER = 0.04;  // s: further off than this, two frames running, its pace is nudged
const ROLL_SETTLE = 0.01; // s: back within this, it plays at its own pace again
const ROLL_NUDGE = 0.03;  // how much faster or slower a nudged video plays
const CUE_AHEAD = 1.5;    // s: how long before its clip starts a video is sought, ready
const PREROLL = 0.2;      // s: how long before its clip starts a video plays, hidden, to be in step at its cut
const START_LAG = 0.08;   // s: how long play() takes to get a video going
/** Keep a playing video at `want` as the film plays at `rate`: its pace nudged when it drifts, sought when far off. */
function roll(c, want, rate) {
  const v = c.el;
  const speed = speedAt(c.span, want - c.span.from) * rate;
  /* a clip × viewer rate the browser does not play (faster than 16×, slower than 1/16×): the film is followed by
     seeking, as when autoplay is refused */
  if (!mediaPlays(speed)) {
    if (!v.paused) v.pause();
    c.steer = 0; c.off = 0;
    step(c, want);
    return;
  }
  const drift = v.currentTime - want;
  if (Math.abs(drift) > ROLL_SEEK || v.ended) { v.currentTime = want; c.steer = 0; c.off = 0; }
  else if (Math.abs(drift) > ROLL_STEER) { c.off = (c.off ?? 0) + 1; if (c.off >= 2) c.steer = drift > 0 ? -1 : 1; }
  else { c.off = 0; if (Math.abs(drift) < ROLL_SETTLE) c.steer = 0; }
  /* the pace is written only when it changes (each write is work for the media pipeline), and nudged within those
     rates: a 16× clip a little behind would ask the browser for 16.48×, and it throws */
  const pace = Math.max(MEDIA_RATE_MIN, Math.min(MEDIA_RATE_MAX, speed * (1 + (c.steer ?? 0) * ROLL_NUDGE)));
  if (Math.abs(v.playbackRate - pace) > 1e-4) v.playbackRate = pace;
  if (v.paused) v.play().catch((e) => { if (e?.name === 'NotAllowedError') c.held = true; });
  c.lastWant = want;
}
/**
 * A video the browser will not play here (an embedding app's autoplay rules): while the film plays it is stepped
 * instead, each frame sought without waiting for it, so the picture still moves. It is tried again after a pause.
 */
function step(c, want) {
  const v = c.el;
  c.lastWant = want;
  if (!v.seeking && Math.abs(v.currentTime - want) > 1 / 30) v.currentTime = want;
}
/**
 * A video on screen while a person looks at one moment or scrubs: sought, and waited for until its frame is decoded
 * (not until the compositor shows it: a seek within the frame on screen shows nothing new, and that wait would only
 * run out). The editor asks for the next moment once this one is drawn, so a scrub goes as fast as the decoder; the
 * frame on screen is then made sure of while the person stays there (onScreen).
 */
async function glance(c, want) {
  const v = c.el;
  if (!v.paused) v.pause();
  c.lastWant = want;
  /* its file still loading: sought once it is, unless another moment was asked for meanwhile. Sought even when it
     loaded right there (its first second): a paused video's first frame may not be painted by itself (one loaded
     while its page was hidden or transparent, as Studio's preview loading behind the picture), and the picture
     stayed black until the playhead moved */
  let justLoaded = false;
  if (v.readyState < 2) {
    await wake(c);
    if (c.lastWant !== want || !c.awake) return;
    justLoaded = true;
  }
  follow(c);
  if (!justLoaded && !v.seeking && Math.abs(v.currentTime - want) < SAME_TIME && v.readyState >= 2) return;
  v.currentTime = want;
  await sought(v);
  void onScreen(c, want);
}

/** A seek done: its frame decoded (`seeked`, or the file's first data), or after a time limit. */
const sought = (v) => new Promise((done) => {
  if (!v.seeking && v.readyState >= 2) { done(undefined); return; }
  v.addEventListener('seeked', done, { once: true });
  v.addEventListener('loadeddata', done, { once: true });
  setTimeout(done, 3000);
});

/** Follow the frames a clip's video puts on screen (its frame callback): `c.presented`, the last one's time. */
function follow(c) {
  const v = c.el;
  if (c.following || typeof v.requestVideoFrameCallback !== 'function') return;
  c.following = true;
  const note = (/** @type {number} */ _now, /** @type {{ mediaTime: number }} */ meta) => {
    c.presented = meta.mediaTime;
    c.onPresented?.();
    v.requestVideoFrameCallback(note);
  };
  v.requestVideoFrameCallback(note);
}

/**
 * A still moment's frame made sure of on screen while the person stays there: a frame decoded may never be presented
 * (Chromium, see showVideoAt), and the picture keeps an older one, frames behind what an export draws at the same t.
 * Not on screen in a moment, it is sought again, half a millisecond on (the same frame), a few times. A scrub that
 * asks for another moment, or the film playing, leaves it; so does a video whose frames' length the host cannot say.
 */
async function onScreen(c, want) {
  const v = c.el;
  const frame = await frameOf(c);
  if (!frame || !c.following) return;
  /* the frame a seek to want lands in, as showVideoAt tells it */
  const right = () => c.presented != null && c.presented <= want + 0.002 && want + 0.001 - c.presented < frame * 1.25;
  const still = () => c.lastWant === want && v.paused && !v.seeking;
  for (let tries = 1; ; tries++) {
    if (right() || !still()) return;
    const shown = await new Promise((done) => {
      const timer = setTimeout(() => done(false), PRESENT_MS);
      c.onPresented = () => { if (right()) { clearTimeout(timer); done(true); } };
    });
    c.onPresented = undefined;
    if (shown || tries >= SEEK_TRIES || !still()) return;
    v.currentTime = want + tries * 0.0005;
    await sought(v);
  }
}
/**
 * A video whose clip starts `lead` film seconds from now, the film playing at `rate`: sought ahead (to PREROLL before
 * its first frame), started a moment before that point comes (play() takes a moment to get going), then kept in step
 * until its cut.
 */
function getReady(c, lead, rate) {
  const v = c.el;
  const first = sourceAt(c.span, 0, c.row);
  const speed = speedAt(c.span, 0);
  const cue = Math.max(0, first - PREROLL * speed);
  const rolling = (first - cue) / speed; // the lead at which the video is at `cue`
  if (lead < rolling) { roll(c, first - lead * speed, rate); return; }
  if (c.cued !== cue || c.lastWant !== cue) {
    if (!v.paused) v.pause();
    v.currentTime = cue;
    c.cued = c.lastWant = cue;
  }
  if (mediaPlays(speed * rate) && lead < rolling + START_LAG * rate && v.paused && !v.seeking && !c.held) {
    v.playbackRate = speed * rate;
    v.play().catch((e) => { if (e?.name === 'NotAllowedError') c.held = true; });
  }
}
function stopRolling() {
  for (const c of clips) {
    /* a sourced video plays its page's footage, not its <video>: there is nothing here to pause */
    if (c.kind !== 'video' || c.sourceFrame) continue;
    if (!c.el.paused) c.el.pause();
    c.steer = 0; c.off = 0;
  }
  stopPageFootage();
}

/*
 * A page's own footage while the film plays. A page draws a video by setting its currentTime to the frame it wants and
 * waiting for that frame (SPEC §4): exact, as an export needs, but while the film plays each of those seeks decodes
 * from the last key frame, and a page showing a few videos plays them at a few frames a second. So while the film
 * plays, a video whose wanted times move on at a steady pace is played instead, at that pace, and kept on them as the
 * film's own videos are (see roll); the page is told each seek landed at once (currentTime reads what it asked, and
 * nothing is seeking). A jump, a held frame or a reverse is sought as asked, and when the film stops each such video
 * is sought exactly where its page last asked, so a still frame is as exact as ever. The page changes nothing.
 */
/** the film playing (`rate`, `now` as in draw's `play`) at the frame being drawn (`t`), or null */
let footagePlay = null;
/** which frame a person watching is being drawn (counted), or 0 for an exact one (an export's) */
let footageFrame = 0;
let footageFrames = 0;
/** each page video asked for a time while a person watches: where, at which frame and film second it was asked last,
    its pace, whether it plays by itself */
const footage = new WeakMap();
/** the page videos playing by themselves now */
const footageRolling = new Set();
const FOOTAGE_IDLE = 0.6; // film s: a playing page video not asked for this long is stopped (its page went off)

/** A task soon (a seek's events come as tasks, after whatever the page does next in its own turn). */
const soon = (() => {
  const channel = new MessageChannel();
  const queue = [];
  channel.port1.onmessage = () => queue.shift()?.();
  return (fn) => { queue.push(fn); channel.port2.postMessage(0); };
})();
/** `seeked`s said for a seek not made, a frame: a page asking again for a frame it gave up on is not answered on and on */
const SAID_MOST = 2;

/** Take over the time a page's videos are asked for (once a page): see above. */
function steerFootage(win) {
  const proto = win.HTMLMediaElement?.prototype;
  if (!proto || Object.hasOwn(proto, '__filmFootage')) return;
  const own = Object.getOwnPropertyDescriptor(proto, 'currentTime');
  Object.defineProperty(proto, '__filmFootage', { value: true });
  Object.defineProperty(proto, 'currentTime', {
    configurable: true, enumerable: true,
    get() { const f = footage.get(this); return f?.rolling ? f.want : own.get.call(this); },
    set(value) {
      const how = footageAsked(this, Number(value), own, win);
      if (how === 'seek') { own.set.call(this, value); return; }
      if (how === 'drop') return;
      /* the page waits for its seek as for any (SPEC §4): it lands at once, said as a seek is */
      const f = footage.get(this);
      if (f.said.seq !== f.seq) f.said = { seq: f.seq, n: 0 };
      if (++f.said.n > SAID_MOST) return;
      soon(() => this.dispatchEvent(new win.Event('seeked')));
    },
  });
}

/**
 * A page asks for its video `v` at `want` (media seconds): 'seek' to seek as asked; 'play' when it plays on there by
 * itself (the page is told its seek landed); 'drop' for an ask of a frame given up on (see below), neither sought nor
 * answered. `own`: the page's own currentTime, before this one took it over.
 */
function footageAsked(v, want, own, win) {
  const play = footagePlay;
  const frame = footageFrame;
  const f = footage.get(v);
  if (!frame || !(v instanceof win.HTMLVideoElement) || !Number.isFinite(want)) { footageStop(v, false); return 'seek'; }
  if (!f) { footage.set(v, { own, want, t: play?.t ?? null, seq: frame, pace: null, rolling: false, steer: 0, off: 0, said: { seq: null, n: 0 } }); return 'seek'; }
  if (f.seq === frame) {
    /* asked again within the same frame for the same time: the page making sure */
    if (Math.abs(want - f.want) < 1e-6) return f.rolling ? 'play' : 'seek';
    /* for another time, once this frame asked: an earlier frame's wait, left when the host gave up on that frame
       (a slow seek while playing or scrubbing), asking for that frame's time when a seek of this one lands. Sought,
       it would undo this frame's, which would ask again, and so on: the first ask of a frame stands */
    return 'drop';
  }
  f.seq = frame;
  /* a later frame, still: sought as asked */
  if (!play) { f.want = want; f.t = null; f.pace = null; return 'seek'; }
  /* playing: how far on the film went since the last ask, and the video with it */
  const dt = f.t == null ? 0 : play.t - f.t;
  const pace = dt > 0 ? (want - f.want) / dt : 0;
  /* moving on at a pace a video can play at, the same as the frame before: it plays (or plays on) at that pace. A gap
     between asks is a jump, unless it went on playing meanwhile (under a render, see playRenders) */
  const steady = pace > 0.0625 && pace < 16 && (dt < 0.5 || f.rolling) && f.pace != null && Math.abs(pace - f.pace) <= 0.02 * f.pace;
  f.t = play.t;
  f.pace = pace;
  if (!steady || v.readyState < 2) { footageStop(v, false); f.want = want; return 'seek'; }
  f.want = want;
  /* where it should be this moment: the frame asked is the one on its way to the screen, a moment from now */
  const expected = Math.max(0, want - pace * (play.t - play.now));
  const drift = own.get.call(v) - expected;
  if (!f.rolling) {
    own.set.call(v, expected);
    f.rolling = true;
    f.steer = 0; f.off = 0;
    footageRolling.add(v);
  } else if (Math.abs(drift) > ROLL_SEEK || v.ended) {
    own.set.call(v, expected);
    f.steer = 0; f.off = 0;
  } else if (Math.abs(drift) > ROLL_STEER) { f.off += 1; if (f.off >= 2) f.steer = drift > 0 ? -1 : 1; }
  else { f.off = 0; if (Math.abs(drift) < ROLL_SETTLE) f.steer = 0; }
  const rate = pace * play.rate * (1 + f.steer * ROLL_NUDGE);
  if (Math.abs(v.playbackRate - rate) > 1e-4) v.playbackRate = rate;
  /* a page has no sound (SPEC: every sound is a clip): never heard */
  v.muted = true;
  if (v.paused) v.play().catch(() => footageStop(v));
  return 'play';
}

/**
 * A page video that played by itself stops, sought exactly to where its page last asked (not with `seek` false: the
 * page is seeking it itself now).
 */
function footageStop(v, seek = true) {
  const f = footage.get(v);
  if (!f?.rolling) return;
  f.rolling = false;
  f.pace = null;
  footageRolling.delete(v);
  if (!v.paused) v.pause();
  if (seek) f.own.set.call(v, f.want);
}

/** The film stopped: every page video playing by itself stops where it was asked last. */
function stopPageFootage() {
  footagePlay = null;
  for (const v of [...footageRolling]) footageStop(v);
}

/** While playing: a page video no frame asked for lately (its page went off, or stopped showing it) stops. */
function idleFootage(t) {
  for (const v of [...footageRolling]) if (t - footage.get(v).t > FOOTAGE_IDLE) footageStop(v);
}

/*
 * Renders: stretches of the film an editor had rendered into a video because they played late (Studio's preview
 * renders), given as `{ a, b, src }`. While the film plays through one, its video plays above everything, kept on the
 * film's clock as a video clip is; the clips under it are drawn only a few times a second, out of sight, and every
 * frame again just before it ends, so they are on screen as it ends. Stopped, the film is drawn as ever and the render
 * goes once that is on screen. A film exported or looked at has none.
 */
const renders = [];
const RENDER_HANDOVER = 0.5; // s: how long before a render ends the clips under it are drawn every frame again
const RENDER_WARM = 0.25;    // s: before that, they are drawn this often, out of sight (see draw)
/** the film second the clips under a render were last drawn at */
let warmAt = -Infinity;
/** the render playing now, or null */
let renderOn = null;

/** The renders the film has now (each a video clip of its own, kept while it is the same stretch of the same file). */
function setRenders(list) {
  const kept = new Map(renders.map((r) => [`${r.row.src}\0${r.at}\0${r.end}`, r]));
  const next = [];
  for (const { a, b, src } of list) {
    const key = `${src}\0${a}\0${b}`;
    const had = kept.get(key);
    if (had) { kept.delete(key); next.push(had); continue; }
    const el = document.createElement('video');
    el.muted = true; el.playsInline = true; el.preload = 'none';
    Object.assign(el.style, { position: 'absolute', left: '0', top: '0', margin: '0', objectFit: 'fill', visibility: 'hidden', pointerEvents: 'none' });
    document.body.append(el);
    next.push({ kind: 'video', id: `render ${a}-${b}`, el, at: a, end: b, span: { from: 0, to: b - a, speed: 1, length: b - a }, row: { src }, awake: null });
  }
  for (const r of kept.values()) { r.el.pause(); r.el.removeAttribute('src'); r.el.load(); r.el.remove(); if (renderOn === r) renderOn = null; }
  renders.splice(0, renders.length, ...next);
}

/**
 * While playing (`play`), at frame t: the render the film is in plays and shows, one coming up gets ready. True when
 * the clips are not to be drawn this frame (a render covers them, not near its end).
 */
function playRenders(t, play) {
  const on = play ? renders.find((r) => play.now >= r.at && play.now < r.end) ?? null : null;
  for (const r of renders) {
    Object.assign(r.el.style, { width: stage.w + 'px', height: stage.h + 'px', zIndex: String((doc.tracks.length + 1) * 10000) });
    if (r === on) continue;
    if (play && r.at > play.now && r.at - play.now < WAKE_AHEAD * play.rate) {
      if (!r.awake) { r.el.preload = 'auto'; r.el.src = r.row.src; r.awake = true; }
      if (r.at - play.now < CUE_AHEAD * play.rate) getReady(r, r.at - play.now, play.rate);
      continue;
    }
    if (!r.el.paused) r.el.pause();
    /* far from where the film plays: its file let go, as a video clip's (see near) */
    if (r.awake && play && (r.at - play.now > KEEP || play.now - r.end > KEEP)) { r.el.removeAttribute('src'); r.el.load(); r.awake = null; }
  }
  if (!on) { renderOn = null; return false; }
  if (!on.awake) { on.el.preload = 'auto'; on.el.src = on.row.src; on.awake = true; }
  roll(on, play.now - on.at, play.rate);
  if (on.el.readyState < 2) { renderOn = null; return false; }
  /* the clips under it are not drawn, but their videos play on, out of sight: paused, a page's many would be let go
     by the browser (it suspends paused players past a few), and at the render's end each is still in step */
  renderOn = on;
  on.el.style.visibility = 'visible';
  return t < on.end - RENDER_HANDOVER;
}
/** The renders but `keep` go from the screen (the film drawn under them is all there). */
function hideRenders(keep = null) {
  for (const r of renders) {
    if (r === keep) continue;
    if (r.el.style.visibility !== 'hidden') r.el.style.visibility = 'hidden';
    if (!r.el.paused) r.el.pause();
  }
}

/*
 * A video holds its file only near the playhead: a film of a hundred clips does not open a hundred files (a browser
 * loads a few at a time, and each one held keeps a decoder and its buffers). Every frame drawn wakes the videos on at
 * t, then the ones about to come on, nearest first; one far from t lets its file go. A frame waits for its own
 * videos to be loaded, so an export's frame is as exact as ever.
 */
const WAKE_AHEAD = 4;   // s: a video this close to coming on is given its file (more than CUE_AHEAD)
const WAKE_BEHIND = 1;  // s: and one that went off this recently keeps it (a scrub back)
const KEEP = 12;        // s: one further than this from t lets its file go
const AWAKE_MAX = 12;   // videos holding their files at once, besides those on at t
const LOAD_MS = 30_000; // how long an export's frame waits for a video's file before that is an error

/**
 * Give a video its file; for an exact frame, to start at its source second `from`. Resolves once its first frame is
 * there (or it failed: a frame of it then shows nothing). A page is opened (see wakePage).
 */
function wake(c, from = null) {
  if (c.awake) return c.awake;
  /* a clip of a page rendered into a file opens its source page: the file is still the sound's, but its picture is
     the page's, so it is a page here (see wakePage) too */
  if (c.kind === 'page' || c.sourceFrame) return wakePage(c);
  const v = c.el;
  v.preload = 'auto';
  /* without the fragment: which seconds play is the film's to keep (a browser would stop the video at its end) */
  v.src = url(c.row.src).href;
  /* an exact frame's video loads at that frame: one sought at once after loading can stay on its first frame
     (Chromium). Not while a person watches: a start set before loading stalls the whole picture for a moment */
  if (from > 0) v.currentTime = from;
  c.awake = new Promise((done) => {
    v.addEventListener('loadeddata', () => done(), { once: true });
    v.addEventListener('error', () => { if (v.error && v.error.code !== v.error.MEDIA_ERR_NETWORK) undecoded(c.row.src); done(); }, { once: true });
  });
  return c.awake;
}

/** The videos this browser could not play (each src once), told to an editor (see __filmEditor.undecoded). */
const notPlayed = new Set();
function undecoded(src) {
  if (notPlayed.has(src)) return;
  notPlayed.add(src);
  window.__filmEditor.undecoded?.(src);
}

/** Let a video's file go: its decoder and buffers are freed. A page is closed (see restPage). */
function rest(c) {
  if (c.kind === 'page' || c.sourceFrame) { restPage(c); return; }
  c.remapGeneration = (c.remapGeneration ?? 0) + 1;
  if (c.remapCanvas) c.remapCanvas.style.visibility = 'hidden';
  if (c.remapNext) {
    c.remapNext.el.pause();
    c.remapNext.el.removeAttribute('src');
    c.remapNext.el.load();
    c.remapNext.awake = null;
  }
  const v = c.el;
  if (!v.paused) v.pause();
  v.preload = 'none';
  if (v.hasAttribute('src')) { v.removeAttribute('src'); v.load(); }
  c.awake = null;
  c.lastWant = c.cued = undefined;
  c.held = false;
}

/*
 * A page is open only near the playhead too, once a film has more of them than PAGES_AWAKE: each open page keeps its
 * document, its libraries and its canvases, and a browser keeps only 16 WebGL contexts at once (more, and the oldest
 * page's 3D goes blank). A film of fewer pages keeps them all open, as loaded. A page opened again is the same page:
 * a frame is a function of t (SPEC §3), so it draws what it drew before.
 */
const PAGES_AWAKE = 8;
/* a source page that is not a film (no window.film.frame): give up sooner than an ordinary page, so the clip can
   fall back to its file without holding a frame for ten seconds */
const SOURCE_FRAME_MS = 3000;
/* pages opening at once: with PAGES_AWAKE open, no more WebGL contexts than a browser keeps */
const pageLimited = gate(4);
/** the pages open now (or opening) */
const pagesAwake = new Set();

/**
 * Give a page clip its edit facade (`win.film.edit`) and animation evaluator (`win.__resolveAnim`). The facade keeps
 * patches in memory on the page window; Studio writes them back into the clip's film.html overrides (guardedEditOps),
 * so the runtime never persists anything itself. A keyframe patch is mirrored into `win.__filmAnim` — the exact place
 * override() writes — so a page's frame(t), a thumbnail and an export all resolve the same patch through the same
 * evaluator. A page that brought its own facade (the sample's edit.js, marked `__hhai`) is left alone.
 */
function installEdit(win) {
  if (!win) return;
  if (win.film?.edit?.__hhai) {
    /* its own facade writes __filmAnim too: only make sure the shared evaluator is there when the page asks for one */
    win.__resolveAnim ??= (selector, channel, t) => resolveAnim(win, selector, channel, t);
    return;
  }
  const patches = (win.__filmEditPatches ??= new Map());
  const redraw = () => {
    try { win.parent?.__filmEditor?.redraw?.(); } catch { /* a page from another origin: no editor to ask */ }
    win.filmHost?.redraw?.();
  };
  installEditApi(win, {
    query: (selector) => { try { return win.document.querySelector(selector); } catch { return null; } },
    get: (selector) => patches.get(selector) ?? null,
    apply: (patch) => {
      if (!patch || patch.at == null) return;
      patches.set(patch.at, { ...patch });
      if (patch.anim && typeof patch.anim === 'object') {
        win.__filmAnim ??= Object.create(null);
        win.__filmAnim[patch.at] = { ...(win.__filmAnim[patch.at] ?? {}), ...patch.anim };
      }
    },
    restore: (selector) => {
      patches.delete(selector);
      if (win.__filmAnim) delete win.__filmAnim[selector];
    },
    list: () => {
      const out = [];
      for (const el of win.document.querySelectorAll('[data-eid], [id]')) {
        const eid = el.getAttribute('data-eid') || el.id;
        if (!eid || out.some((x) => x.eid === eid)) continue;
        out.push({ eid, selector: el.id ? `#${el.id}` : `[data-eid="${eid}"]`, kind: el.localName === 'img' || el.localName === 'video' ? 'image' : 'text', label: el.getAttribute('aria-label') || eid, editable: true });
      }
      return out;
    },
    notify: redraw,
  });
}

/**
 * Open a page clip's file and wait for its window.film to be ready. Rejects when the page is not a film; resolves
 * without opening when it was let go meanwhile (see restPage).
 */
function wakePage(c) {
  const mine = c.waking = {};
  c.awake = pageLimited(async () => {
    if (c.waking !== mine) return;
    const el = c.el;
    /* a film is a picture, never scrolled: a page a little larger than its frame shows no scrollbars (some browsers
       always draw them; exports draw none) */
    el.setAttribute('scrolling', 'no');
    /* still open (closed while it loaded, see restPage): taken up again as it is; else the document there now
       (blank) is not the page's, and its window.film, if any, is gone once the page commits */
    /* a sourced clip's picture is its data-source page; its row.src is only the file its sound comes from and is
       never written here (nor anywhere else in this module) */
    const href = url(c.source || c.row.src).href;
    const before = el.getAttribute('src') === href ? null : el.contentDocument;
    if (before) el.src = href;
    const t0 = performance.now();
    const film = () => (el.contentDocument !== before ? el.contentWindow?.film : null);
    while (!(film() && typeof film().frame === 'function')) {
      if (c.waking !== mine) return;
      if (performance.now() - t0 > (c.sourceFrame ? SOURCE_FRAME_MS : 10000)) throw new Error(`${c.source || c.row.src}: window.film with a frame() function did not appear`);
      await new Promise((r) => setTimeout(r, 20));
    }
    const win = el.contentWindow;
    await ready(win.film);
    if (c.waking !== mine) return;
    steerFootage(win);
    c.win = win;
    c.child = win.film;
    installEdit(win);
    c.touched = new Map();
    c.drawn = false;
    /* A paused preview may have drawn a canvas before its images arrived. Ask the editor to paint the same
       moment when they load, including lazy images that arrive after the document's load event. */
    const loadedImages = new Set();
    win.document.addEventListener('load', ({ target }) => {
      if (c.waking !== mine || !c.shown || target?.localName !== 'img') return;
      const src = target.currentSrc || target.src;
      if (!src || loadedImages.has(src)) return;
      loadedImages.add(src);
      window.__filmEditor.redraw?.();
    }, { capture: true });
    /* its own size, when it says one (else its clip's size, or the stage's: see settle) */
    if (c.child.width > 0 && c.child.height > 0) c.own = { w: c.child.width, h: c.child.height };
    /* opened for the first time after the film was up (see load): its own length and size, which the film had not
       waited for, placed by now (it shows only once drawn) and told to the editor */
    if (c.unread) {
      c.unread = false;
      const length = c.child.duration;
      c.native = Number.isFinite(length) && length > 0 ? length : undefined;
      if (c.own && (c.own.w !== c.nw || c.own.h !== c.nh)) { c.nw = c.own.w; c.nh = c.own.h; place(c, c.row.box); }
      window.__filmEditor.learned?.();
    }
    window.__filmEditor.stage.woke?.();
  });
  pagesAwake.add(c);
  /* one woken ahead and not waited for: its failure is said when a frame of it is drawn */
  c.awake.catch(() => {});
  return c.awake;
}

/**
 * Close a page clip's document: its length and size stay known, its tweaks are put on again when it opens. Closed once
 * its own files are in: a request cut short is a failed one, which a host reports.
 */
function restPage(c) {
  pagesAwake.delete(c);
  c.awake = c.waking = null;
  c.win = c.child = null;
  c.drawn = false;
  c.touched = new Map();
  c.animTouched = new Map();
  const el = c.el;
  const close = () => { if (!c.awake && el.isConnected) el.setAttribute('src', 'about:blank'); };
  if (!el.hasAttribute('src') || el.contentDocument?.readyState === 'complete') close();
  else el.addEventListener('load', close, { once: true });
}

const PAGE_LOAD_MS = 30_000; // how long an exact frame waits for a page's pictures and fonts before it is drawn without them
/** each page document's wait (see pageLoaded): a page opened again is a new document, waited for again */
const pageLoads = new WeakMap();
/**
 * For an exact frame, wait until a page's document has loaded: its pictures (its images, its CSS backgrounds) and its
 * fonts. Its film is ready before them unless its `ready` waits for them (SPEC §2), and a page without that showed its
 * pictures in a preview but lost them in an export. One loaded already is drawn at once; one still loading after
 * PAGE_LOAD_MS is drawn as it is, said once.
 */
function pageLoaded(c) {
  const doc = c.win.document;
  if (doc.readyState === 'complete' && doc.fonts.status === 'loaded') return null;
  if (!pageLoads.has(doc)) {
    let timer;
    const late = new Promise((done) => { timer = setTimeout(() => done(false), PAGE_LOAD_MS); });
    const loaded = Promise.all([
      doc.readyState === 'complete' ? null : new Promise((done) => c.win.addEventListener('load', done, { once: true })),
      doc.fonts.ready,
    ]).then(() => true);
    pageLoads.set(doc, Promise.race([loaded, late]).then((ok) => {
      clearTimeout(timer);
      if (!ok) console.error(`clip "${c.id}" (${c.src}): its page did not finish loading within ${PAGE_LOAD_MS / 1000} s (a picture or font): drawn without it`);
    }));
  }
  return pageLoads.get(doc);
}

/**
 * Wake the videos and pages near t (those on at t always), and let those far from it rest. `only`: wake only those on
 * at t, and let none rest unless far too many are awake (a scrub: the rest is done once it stops, see draw). `exact`:
 * for an exact frame (an export's), each video woken at the frame it is wanted at.
 */
function near(t, { only = false, exact = false } = {}) {
  nearOf('video', AWAKE_MAX, t, only, exact);
  nearOf('page', PAGES_AWAKE, t, only, exact);
}
function nearOf(kind, max, t, only, exact) {
  const off = (c) => (t < c.at ? c.at - t : t >= c.end ? t - c.end : 0);
  /* a sourced video is woken and rested as a page, and shares the pages' budget: a browser keeps only sixteen WebGL
     contexts, and a source page uses one as any other page does */
  const wanted = [], awake = [];
  let on = 0;
  for (const c of clips) {
    if (kind === 'page' ? c.kind !== 'page' && !c.sourceFrame : c.kind !== 'video' || c.sourceFrame) continue;
    if (c.awake) awake.push(c);
    if (c.hidden || c.disabled || c.missing) continue;
    const distance = off(c);
    if (distance === 0) on++;
    else if (only || distance > (t < c.at ? WAKE_AHEAD : WAKE_BEHIND)) continue;
    wanted.push(c);
  }
  wanted.sort((a,b) => off(a) - off(b));
  const keep = new Set(wanted.slice(0, Math.max(on, max)));
  for (const c of keep) wake(c, exact && kind === 'video' ? sourceAt(c.span, Math.min(Math.max(0, t - c.at), c.span.length), c.row) : null);
  /* the rest: videos far off rest, and the farthest while too many are awake (pages: only then, and never more than
     max, a scrub's included) */
  const most = only && kind === 'video' ? 2 * max : max;
  const idle = awake.filter(c => !keep.has(c));
  let over = keep.size + idle.length - most;
  if (over > 0) idle.sort((a,b) => off(b) - off(a));
  for (const c of idle) {
    /* one an edit is putting on screen (see cue) stays awake, wherever it is now */
    if (cueing.has(c)) continue;
    if ((kind === 'video' && !only && (c.hidden || c.disabled || off(c) > KEEP)) || over > 0) { rest(c); over--; }
  }
}
/** a scrub's last moment, its neighbors woken (and the far ones let go) once it stops */
let settleNear = 0;
/** the moment last drawn (or being drawn): what an edit puts on there is made ready before the edit shows */
let shownT = null;
/** clips being made ready for an edit (see cue): their files are not let go meanwhile */
const cueing = new Set();
/** how long an edit waits for what it puts on screen; then it shows anyway, the rest drawn as it comes */
const CUE_MS = 5000;

/** @type {Map<string, Promise<number | null>>} */
const frameLengths = new Map();
/**
 * How long a video clip's frames last, as the host that serves the film says (host.mjs, from ffprobe); null from a
 * server that cannot tell, or that does not answer within 10 s (the request or its body). Asked once a file: a null
 * stays, so a stalled lookup cannot hold this frame or the next one of the same file. The frame is drawn without it.
 */
function frameOf(c) {
  const src = url(c.row.src);
  /* a video from another site: not the host's to say */
  if (src.origin !== location.origin) return Promise.resolve(null);
  if (!frameLengths.has(src.pathname)) {
    frameLengths.set(src.pathname, fetch(new URL(`__film/frame-duration?of=${encodeURIComponent(src.pathname)}`, location.href), { signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.json() : null)).then((said) => (said?.seconds > 0 ? said.seconds : null)).catch(() => null));
  }
  return frameLengths.get(src.pathname);
}

/** @type {Map<string, Promise<readonly { frame: number, time: number, duration: number }[] | null>>} */
const remapFrameTables = new Map();
function remapFramesOf(c) {
  const src = url(c.row.src);
  if (src.origin !== location.origin) return Promise.resolve(null);
  if (!remapFrameTables.has(src.pathname)) {
    remapFrameTables.set(src.pathname, fetch(new URL(`__film/frame-table?of=${encodeURIComponent(src.pathname)}`, location.href), { signal: AbortSignal.timeout(20_000) })
      .then((response) => (response.ok ? response.json() : null))
      .then((table) => (Array.isArray(table?.frames) ? table.frames : null))
      .catch(() => null));
  }
  return remapFrameTables.get(src.pathname);
}

function remapSource(c, shown) {
  c.el.classList.toggle('film-remap-source', shown);
}

function remapCanvas(c, plan) {
  const canvas = c.remapCanvas;
  const look = getComputedStyle(c.el);
  for (const property of [
    'left', 'top', 'width', 'height', 'object-fit', 'object-position',
    'transform', 'transform-origin', 'translate', 'rotate', 'scale',
    'filter', 'backdrop-filter', 'clip-path', 'mix-blend-mode',
    'border-radius', 'mask-image', 'mask-size', 'mask-position',
  ]) canvas.style.setProperty(property, look.getPropertyValue(property));
  canvas.style.zIndex = look.zIndex || 'auto';
  canvas.style.visibility = 'hidden';
  canvas.style.opacity = look.getPropertyValue('opacity');
  canvas.dataset.timeRemapMode = plan.effectiveMode;
  canvas.dataset.timeRemapFps = String(c.remapFps);
  canvas.dataset.timeRemapFallback = plan.fallbackReason ?? '';
  return canvas;
}

function stopRemap(c) {
  remapSource(c, false);
  if (c.remapCanvas) c.remapCanvas.style.visibility = 'hidden';
  if (c.remapNext) {
    c.remapNext.el.pause();
    c.remapNext.el.removeAttribute('src');
    c.remapNext.el.load();
    c.remapNext.awake = null;
  }
  c.remapHeld = null;
}

async function drawRemap(c, outTime, live) {
  const generation = c.remapGeneration = (c.remapGeneration ?? 0) + 1;
  const frameTable = await remapFramesOf(c);
  if (c.remapGeneration !== generation || !c.shown) return true;
  if (!frameTable?.length) { stopRemap(c); return false; }
  const outputFps = globalThis.__filmOutputFps;
  const fps = Number.isFinite(outputFps) && outputFps > 0 ? outputFps : 30;
  c.remapFps = fps;
  const plan = planRemapFrame({
    ...c.span,
    sourceLength: c.span.to - c.span.from,
    remap: c.span.timeRemap,
  }, 0, fps, frameTable, {
    outTime: Math.max(0, outTime),
    sourceOffset: c.span.from,
    opticalAvailable: false,
  });
  if (c.remapGeneration !== generation || !c.shown) return true;
  const canvas = remapCanvas(c, plan);
  const heldKey = `${plan.nearest?.frame}:${plan.effectiveMode}:${plan.mix}`;
  if (plan.hold && c.remapHeld === heldKey && canvas.width > 0) {
    remapSource(c, true);
    canvas.style.visibility = 'visible';
    return true;
  }
  c.remapHeld = null;
  if (!c.el.paused) c.el.pause();
  await loaded(c);
  if (c.remapGeneration !== generation || !c.shown) return true;
  const seek = live
    ? (clip, want) => glance(clip, want)
    : (clip, want, duration) => showVideoAt(clip.el, want, duration);
  const shown = await seek(c, plan.nearest.time, plan.nearest.duration);
  if (c.remapGeneration !== generation || !c.shown) return true;
  if (!shown) { canvas.style.visibility = 'hidden'; return true; }
  await frames(1);
  if (c.remapGeneration !== generation || !c.shown) return true;
  const context = canvas.getContext('2d');
  if (!context || !c.el.videoWidth) { canvas.style.visibility = 'hidden'; return true; }
  if (canvas.width !== c.el.videoWidth || canvas.height !== c.el.videoHeight) {
    canvas.width = c.el.videoWidth;
    canvas.height = c.el.videoHeight;
  }
  remapSource(c, true);
  canvas.style.visibility = 'visible';
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  const buffer = c.remapBuffer;
  if (buffer.width !== canvas.width || buffer.height !== canvas.height) {
    buffer.width = canvas.width;
    buffer.height = canvas.height;
  }
  const bufferContext = buffer.getContext('2d');
  bufferContext.clearRect(0, 0, buffer.width, buffer.height);
  bufferContext.drawImage(c.el, 0, 0, buffer.width, buffer.height);
  context.drawImage(buffer, 0, 0, canvas.width, canvas.height);
  if (plan.effectiveMode === 'blend' && plan.mix > 0 && plan.prev !== plan.next) {
    const other = plan.nearest === plan.next ? plan.prev : plan.next;
    if (!c.remapNext) {
      const el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.preload = 'none';
      el.setAttribute('aria-hidden', 'true');
      Object.assign(el.style, { position: 'absolute', width: '1px', height: '1px', opacity: '0', pointerEvents: 'none' });
      document.body.append(el);
      c.remapNext = { el, row: c.row, src: c.src, awake: null, lastWant: undefined, cued: undefined };
    }
    const next = c.remapNext;
    await loaded(next);
    if (c.remapGeneration !== generation || !c.shown) return true;
    if (!next.el.paused) next.el.pause();
    const nextShown = await seek(next, other.time, other.duration);
    if (c.remapGeneration !== generation || !c.shown) return true;
    if (nextShown && next.el.videoWidth) {
      await frames(1);
      if (c.remapGeneration !== generation || !c.shown) return true;
      bufferContext.clearRect(0, 0, buffer.width, buffer.height);
      bufferContext.drawImage(next.el, 0, 0, buffer.width, buffer.height);
      context.globalAlpha = plan.mix;
      context.drawImage(buffer, 0, 0, canvas.width, canvas.height);
      context.globalAlpha = 1;
    }
  }
  c.remapHeld = heldKey;
  if (shown) videoSeen.shown++;
  else videoSeen.unshown++;
  return true;
}

/**
 * Wait for a video's file for an exact frame: too long, or a file this browser does not decode (one a render could
 * not copy, see seekable.mjs), is the film's error, said by the clip. Drawn, it would show nothing: a black frame.
 */
async function loaded(c) {
  let timer;
  const late = new Promise((_, fail) => {
    timer = setTimeout(() => fail(new Error(`clip "${c.id}" (${c.src}): its video did not load within ${LOAD_MS / 1000} s`)), LOAD_MS);
  });
  await Promise.race([wake(c), late]).finally(() => clearTimeout(timer));
  const error = c.el.error;
  if (error) throw new Error(`clip "${c.id}" (${c.src}): this browser can't play its video${error.message ? ` (${error.message})` : ''}`);
}

/**
 * Every clip of the film, as loaded: its element, its source's own length (`native`) and picture size, and what
 * film.html says of it now (`row`). A sound has no element. `sounds` is worked out from these, so an edit to a clip's
 * fields is applied by changing its record (see update).
 */
const clips = [];
const sounds = [];

/**
 * Paint a clip's page: its own entries, or — when the clip carries a scene (M5) — the order the scene says.
 *
 * The list the scene's `keep` items count in is the clip's `overrides` **as the document holds it** — the same list the
 * document's gate counts in — so a scene written against the document is painted as it was written. A preview's list
 * stands in for it only when it holds the clip's entries in the same places (`standsInFor`): then the entries the
 * scene keeps are the preview's, and the scene's layers are drawn either way. A list that does not stand in for it
 * cannot be painted by the scene's order, so the scene is painted as the document wrote it.
 *
 * @param {object} c the clip @param {boolean} [preview] whether a preview's list is shown in place of the clip's own
 */
function paintClip(c, preview = false) {
  const own = c.row?.overrides ?? c.overrides;
  if (preview && c.preview) return paintList(c, c.preview, standsInFor(c.preview, own) ? c.preview : own);
  return paintList(c, c.overrides, own);
}

/** A clip's timing, volume and placement from its film.html row (its source already loaded). */
function settle(c, row, track, ti) {
  const where = `clip "${row.id}" (${row.src})`;
  c.row = row;
  c.parked = false;
  /* the clip's own attributes (its `data-*`, `aria-*` …): its scene (M5) is one of them, and the runtime paints the
     clip by it (see paintClip) */
  c.attrs = row.attrs;
  c.ti = ti;
  c.track = ti;
  c.at = row.at ?? 0;
  /* a hidden track's clips are loaded (an editor shows them, grayed) but neither drawn nor heard */
  c.hidden = Boolean(track.hidden);
  c.disabled = Boolean(row.disabled);
  c.volume = track.muted || c.hidden || c.disabled || c.missing ? 0 : (row.volume ?? 1);
  try {
    /* a trim written past its file (an agent's write, a compound's copy) plays what the file has instead of
       failing the whole film: the clip keeps its place, its length ends where the media does */
    const loose = clipSpanLoose(row, c.native, where);
    c.span = loose.span;
    if (loose.clamped) c.clamped = true;
  } catch (error) {
    /* an editor's preview plays on past a clip that cannot be timed (SKIP_MISSING): a file gone, or a #t= past its
       end. A sound or a video plays what it has; anything else takes no time — the rest of the film still loads */
    if (!SKIP_MISSING) throw error;
    const native = isFinite(c.native) && c.native > 0 ? c.native : 0;
    c.span = native > 0 && (c.kind === 'sound' || c.kind === 'video')
      ? clipSpan({ ...row, time: undefined }, native, where)
      : { from: 0, to: 0, speed: 1, length: 0 };
  }
  c.end = c.at + c.span.length;
  /* 它自己写的淡化与曲线；同轨重叠的自动淡化由 crossfades() 叠上去（自动段的曲线恒为 [0, 0]） */
  c.ownFade = fittedFade(clipFade(row), c.span.length);
  c.ownCurve = clipFadeCurve(row);
  /* 哪一侧是作者自己设的（每个手柄各自判定）；老工程没写，作者写的淡化两侧都算作者的 */
  c.ownManual = clipFadeManual(row);
  c.fade = c.ownFade;
  c.fadeCurve = c.ownCurve;
  /* a page that sets no size of its own is laid out at its clip's size, else the stage's. A sourced video's picture
     is a page, so it takes the page's size (read when the source opened), not the file's frame's */
  if (c.kind === 'page' || c.sourceFrame) { const own = c.own ?? row.size ?? stage; c.nw = own.w; c.nh = own.h; }
  dress(c, row);
  ensureRemapCanvas(c);
  /* the tweaks of a page's elements (the clip's own entry, its fades, is not one): a sourced clip's elements are
     in its source page, so it keeps them as a page clip does */
  const tweaks = row.overrides?.filter((o) => o.at !== undefined);
  if ((c.kind === 'page' || c.sourceFrame) && JSON.stringify(c.overrides ?? []) !== JSON.stringify(tweaks ?? [])) {
    restore(c);
    c.overrides = tweaks?.length ? tweaks : undefined;
  }
}

/** A clip's page that is a film of its own: a folder's film.html. */
const nestedFilm = (src) => /(^|\/)film\.html$/.test(src.replace(/[#?].*$/, '')) && src.includes('/');

/**
 * 自动交叉淡化：同一条轨道上互相重叠、且都没写淡化（也不是位移转场）的素材，前一个在重叠段淡出、后一个淡入，
 * 重叠区就是交叉过渡。只改播放与导出时用的 `c.fade`，不写回 film.html；没有重叠的素材回到它自己写的淡化。
 * 在素材全部载入后、以及每次编辑改了时间之后重算。规则本身在 film-doc 的 `effectiveFades()`：预览、导出和
 * 时间线上画的交叉淡化同源。
 */
function crossfades() {
  const tracks = new Map();
  for (const c of clips) {
    if (!tracks.has(c.track)) tracks.set(c.track, []);
    tracks.get(c.track).push(c);
  }
  for (const list of tracks.values()) {
    const fades = effectiveFades(list.map((c) => {
      /* 位移类转场写在素材自己的 style/animation 里（motion-cut-in/out-<name>，见 clip-presets 的 withCutMove） */
      const look = `${c.el?.getAttribute('class') ?? ''} ${c.el?.getAttribute('style') ?? ''}`;
      return {
        at: c.at, end: c.end, fade: c.ownFade, curve: c.ownCurve, manual: c.ownManual, motion: /\bmotion-cut-(in|out)-/.test(look),
        hidden: c.hidden, disabled: c.disabled, missing: c.missing,
      };
    }));
    /* 隐藏、禁用、缺失的素材不参与，也不留下上一次算出的淡化（effectiveFades 给回它们自己写的淡化） */
    list.forEach((c, i) => {
      const one = fades[i];
      c.fade = one ? [one.in, one.out] : null;
      c.fadeCurve = one ? one.curve : null;
    });
  }
}

/**
 * A clip's channel treatment, as its sound entry carries it: each side's linear gain (the document's unit, see
 * film-doc), and the panner's setting. Only what the clip actually says travels; a missing side is left out, and the
 * player treats it as untouched. Values film-doc only checks for being finite are kept in range here.
 */
function channelOf(row) {
  const cv = row.channelVolume;
  const pn = row.panner;
  const gain = (v) => (isFinite(v) && v >= 0 ? Math.min(v, 5) : undefined);
  const left = cv ? gain(cv.left) : undefined;
  const right = cv ? gain(cv.right) : undefined;
  const balance = pn && isFinite(pn.balance) ? Math.max(-1, Math.min(1, pn.balance)) : undefined;
  const mode = pn?.mode === 'pan' ? 'pan' : pn?.mode === 'balance' ? 'balance' : undefined;
  const channelVolume = left === undefined && right === undefined ? null
    : { ...(left === undefined ? {} : { left }), ...(right === undefined ? {} : { right }) };
  const panner = balance === undefined && mode === undefined ? null
    : { ...(balance === undefined ? {} : { balance }), ...(mode === undefined ? {} : { mode }) };
  return { ...(channelVolume ? { channelVolume } : {}), ...(panner ? { panner } : {}) };
}

/**
 * The film's sound: each sound clip's and each video's own, placed where its clip sits (`clip`: whose), and a film's in
 * the film: each of its sounds, cut to the part of it the clip plays, where that part sits here, as loud as it is
 * there times the clip's volume; the clip's fades go on the ones at its edges.
 */
function hear() {
  sounds.length = 0;
  for (const c of clips) {
    if (c.inner && c.volume > 0) {
      const from = c.span.from, to = c.span.to;
      for (const s of c.inner) {
        const span = s.speedCurve?.length ? clipSpan(s, s.to) : null;
        const end = s.at + (span?.length ?? (s.to - s.from) / s.speed);
        const lo = Math.max(s.at, from), hi = Math.min(end, to);
        if (!(hi > lo)) continue;
        const parts = span ? speedCurvePlayback(span).flatMap((part) => {
          const start = Math.max(lo, s.at + part.at), stop = Math.min(hi, s.at + part.at + part.length);
          return start < stop ? [{ start, stop, speed: part.speed }] : [];
        }) : [{ start: lo, stop: hi, speed: s.speed }];
        for (const part of parts) {
          const partFrom = span ? sourceAt(span, part.start - s.at, { src: s.src }, s.to) : s.from + (part.start - s.at) * s.speed;
          const partTo = span ? sourceAt(span, part.stop - s.at, { src: s.src }, s.to) : s.from + (part.stop - s.at) * s.speed;
          const innerFade = s.fade ? [Math.max(0, s.fade[0] - (part.start - s.at)), Math.max(0, s.fade[1] - (end - part.stop))] : [0, 0];
          /* 每一侧取较大的那段淡化；形状跟着那一侧的曲线走（内层片段自己的，或外层片段的） */
          const innerCurve = Array.isArray(s.curve) && s.curve.length === 2 ? s.curve : [0, 0];
          const outerIn = c.fade && part.start === lo ? c.fade[0] : 0;
          const outerOut = c.fade && part.stop === hi ? c.fade[1] : 0;
          const fade = [Math.max(innerFade[0], outerIn), Math.max(innerFade[1], outerOut)];
          const curve = [
            outerIn >= innerFade[0] ? c.fadeCurve?.[0] ?? 0 : innerCurve[0],
            outerOut >= innerFade[1] ? c.fadeCurve?.[1] ?? 0 : innerCurve[1],
          ];
          /* 内层片段自己的曲线取代它自己的常量音量；外层（嵌套影片）片段的常量仍要乘上去，按 dB 平移就是相乘 */
          const volumeCurve = s.volumeCurve?.length
            ? s.volumeCurve.map((point) => ({ at: point.at, gainDb: point.gainDb + (c.volume === 1 ? 0 : 20 * Math.log10(c.volume)) }))
            : null;
          sounds.push({ clip: `${c.id}/${s.clip}`, src: s.src, at: c.at + (part.start - from), from: partFrom,
            to: partTo, volume: s.volume * c.volume, speed: (partTo - partFrom) / (part.stop - part.start), ...(fade[0] || fade[1] ? { fade } : {}),
            ...(fade[0] || fade[1] ? { curve } : {}), ...(volumeCurve ? { volumeCurve } : {}),
            ...(s.panCurve?.length ? { panCurve: s.panCurve } : {}),
            ...(s.audioFx?.length ? { audioFx: s.audioFx } : {}), ...channelOf(s) });
        }
      }
      continue;
    }
    if (c.volume <= 0 || (c.kind !== 'sound' && c.kind !== 'video')) continue;
    /* a music-edited sound is its chosen version's segments, each its own source part: the player and the export
       hear those, not the file from its start to its end */
    if (c.kind === 'sound' && c.row.musicEdit) {
      const parts = expandMusicEdit(c.row, { native: c.native });
      const outer = c.fade ?? [0, 0];
      for (const part of parts) {
        const fade = [
          Math.max(part.fade?.[0] ?? 0, part.index === 0 ? outer[0] : 0),
          Math.max(part.fade?.[1] ?? 0, part.index === parts.length - 1 ? outer[1] : 0),
        ];
        /* the clip's own fade curve shapes its edges only; a seam is linear */
        const curve = [
          part.index === 0 ? c.fadeCurve?.[0] ?? 0 : 0,
          part.index === parts.length - 1 ? c.fadeCurve?.[1] ?? 0 : 0,
        ];
        sounds.push({ clip: `${c.id}#${part.index}`, src: url(c.row.src).pathname, at: part.at, from: part.from, to: part.to,
          volume: c.volume, speed: 1,
          ...(fade[0] || fade[1] ? { fade } : {}),
          ...(fade[0] || fade[1] ? { curve } : {}),
          ...(c.row.volumeCurve?.length ? { volumeCurve: c.row.volumeCurve } : {}),
          ...(c.row.panCurve?.length ? { panCurve: c.row.panCurve } : {}),
          ...(c.row.audioFx?.length ? { audioFx: c.row.audioFx } : {}), ...channelOf(c.row) });
      }
      continue;
    }
    const followedRemap = c.row.timeRemap?.audioFollow === true;
    sounds.push({ clip: c.id, src: url(c.row.src).pathname, at: c.at, from: c.span.from, to: c.span.to, volume: c.volume, speed: c.span.speed,
      ...(followedRemap ? {
        timeRemap: c.span.timeRemap,
        timeRemapOffset: 0,
        timeRemapLength: c.span.length,
      } : {}),
      ...(c.span.speedCurve ? { speedCurve: c.span.speedCurve } : {}),
      ...(c.row.volumeCurve?.length ? { volumeCurve: c.row.volumeCurve } : {}),
      ...(c.row.panCurve?.length ? { panCurve: c.row.panCurve } : {}),
      ...(c.fade ? { fade: c.fade } : {}), ...(c.fadeCurve && (c.fadeCurve[0] || c.fadeCurve[1]) ? { curve: c.fadeCurve } : {}), ...(c.row.audioFx?.length ? { audioFx: c.row.audioFx } : {}), ...channelOf(c.row) });
  }
}

/**
 * A clip's file has to be there: a missing one is said at once, by its name (not as a page that never answered).
 * In an editor's preview (SKIP_MISSING) it is not an error: false, and the clip is played as missing.
 */
async function mustBeThere(src) {
  const res = await fetch(url(src), { method: 'HEAD' }).catch(() => null);
  if (!(res && res.status === 404)) return true;
  if (SKIP_MISSING) return false;
  throw new Error(`${src}: there is no such file`);
}

/**
 * The canvas a video's time remap draws into, made on the video's element once. A sourced clip's picture is a page,
 * not a video: it needs none, and one is made here if a source ever falls back to its file (see degrade).
 */
function ensureRemapCanvas(c) {
  if (c.kind !== 'video' || c.remapCanvas || !c.el?.parentNode) return;
  const canvas = document.createElement('canvas');
  canvas.dataset.timeRemapFrame = c.id;
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', margin: '0', visibility: 'hidden', pointerEvents: 'none' });
  c.el.parentNode.insertBefore(canvas, c.el);
  c.remapCanvas = canvas;
  c.remapBuffer = document.createElement('canvas');
}

/**
 * Give a source-bearing video its picture: an iframe of the source page beside the film's own <video>, which becomes
 * `c.el` — the element place(), dress(), draw(), pick() and a clip's look all read. The <video> stays in the document
 * (an edit keeps and mirrors it; `row.src` is still the file the sound is mixed from) but holds no file and cannot be
 * seen or picked. A source off the film's site, or one that is not there, is refused so the clip plays its file.
 * @returns {Promise<boolean>} whether the source page may be opened
 */
async function attachSource(c, source) {
  if (!sourceUrl(source)) return false;
  /* mustBeThere says a 404 as an error for the film's own files; a source is optional — the clip still has its file */
  let there = false;
  try { there = await mustBeThere(source); } catch { there = false; }
  if (!there) return false;
  const video = c.node;
  c.videoStyle = {
    visibility: video.style.getPropertyValue('visibility'),
    pointerEvents: video.style.getPropertyValue('pointer-events'),
  };
  video.style.visibility = 'hidden';
  video.style.pointerEvents = 'none';
  const frame = document.createElement('iframe');
  frame.setAttribute('data-film-source', source);
  frame.setAttribute('scrolling', 'no');
  frame.style.border = '0';
  frame.style.visibility = 'hidden';
  video.after(frame);
  /* c.node is the film's own element; c.el is the one on the stage */
  c.el = frame;
  c.sourceFrame = frame;
  return true;
}

/**
 * A source page that is missing, not a film, or failed to load: the clip plays its file as an ordinary video instead,
 * and the editor is warned once. Nothing is said to the sound — that was always read from `row.src`, never from the
 * page — so the mix is untouched. The clip stays on the timeline and the rest of the film still draws.
 */
function degrade(c, why) {
  const reason = `${c.id}: ${why?.message ?? why}`;
  /* kept on the page so a host (and a test) can tell a source fallback from a video that never had one */
  window.__filmFallback = [...(window.__filmFallback ?? []), reason];
  console.warn(`clip "${c.id}" (${c.src}): its source page${c.source ? ` "${c.source}"` : ''} could not be used (${why?.message ?? why}); playing its file instead`);
  c.sourceFrame?.remove();
  c.sourceFrame = null;
  c.source = null;
  c.el = c.node;
  const video = c.node;
  for (const [prop, before] of Object.entries(c.videoStyle ?? {})) {
    if (before) video.style.setProperty(prop, before); else video.style.removeProperty(prop);
  }
  c.win = c.child = null;
  c.awake = c.waking = null;
  pagesAwake.delete(c);
  c.touched = new Map();
  c.animTouched = new Map();
  c.found = [];
  c.drawn = false;
  c.nw = c.videoNw ?? stage.w;
  c.nh = c.videoNh ?? stage.h;
  /* wear the file's own look onto the element that now carries its picture */
  c.css = '';
  ensureRemapCanvas(c);
  if (c.row) dress(c, c.row);
}

/** Clips loaded so far: what a host waiting for `ready` sees moving (see host.mjs). */
let progress = 0;

/**
 * A clip's src as the page can actually read it: a file named by an absolute path on this computer whose imported
 * copy sits in `assets/` plays that copy. Pure with respect to the input row — `load` and `change`'s `kept` both call
 * this same function (cached per raw src + projectDir) so their comparison keys always agree.
 * `asset:` and ordinary relative addresses are returned unchanged.
 */
const timelineSrcCache = new Map();
function resolveTimelineSrc(src, projectDir = '') {
  const raw = typeof src === 'string' ? src : '';
  const key = `${projectDir}\0${raw}`;
  if (timelineSrcCache.has(key)) return timelineSrcCache.get(key);
  const pending = (async () => {
    if (!raw || raw.startsWith('asset:')) return raw;
    if (!/^(?:[a-zA-Z]:[\\/]|\\\\)/.test(raw)) return raw;
    const name = raw.split(/[\\/]/).pop();
    if (!name) return raw;
    const beside = projectDir ? `${projectDir.replace(/\/+$/, '')}/assets/${name}` : `assets/${name}`;
    const res = await fetch(url(beside), { method: 'HEAD' }).catch(() => null);
    return res?.ok ? beside : raw;
  })();
  timelineSrcCache.set(key, pending);
  return pending;
}

/**
 * Take over one clip's element (`el`, the file's own, or one an update made): read its source and make its record.
 * A video's file is read for its length and size only; it loads when the playhead comes near (see near).
 */
async function load(row, track, ti, el) {
  const kind = kindOf(row);
  /* a film that names a file by its own place on the computer (a sound imported from a library and written with the
     library's path) while the copy it brought into the project's assets/ is what a page can read: the copy is the
     same recording, and the only one that plays — and whose length can be read (a sound written that way had no
     length to trim against, and the film would not be ready). The runtime row is a copy: never mutate `row`. */
  const src = await resolveTimelineSrc(row.src);
  const runtimeRow = { ...row, src };
  /* the element's own style as the file wrote it, its place (left, top…) included: place() writes over that */
  const c = { kind, id: row.id, src, track: ti, el, node: el, touched: new Map(), found: [], drawn: false, shown: false, css: el.getAttribute('style') ?? '',
    /* a rendered page's source and the seconds of it the file holds (film-doc T0): a separate dimension from kind,
       which stays 'video' so the sound's volume, speed and separation are untouched. sourceFrame is set once the
       source page is actually carrying the picture; it is cleared if the source falls back to the file. */
    source: sourceOf(row), sourceRow: sourceOf(row), origin: originOf(row), sourceFrame: null };
  if (kind === 'sound') {
    /* a sound is heard in the mix (see hear), never by its element */
    el.pause?.();
    el.preload = 'none';
    c.el = null;
    const facts = await factsOf(src);
    if (!facts && !(await mustBeThere(src))) c.missing = true;
    c.native = facts?.duration ?? 0;
  } else if (kind === 'still') {
    /* its file as the film names it: a name written with a bare `?` or `%` asks the browser for another file */
    const href = url(src).href;
    el.__filmAnim?.decoder.close();
    el.__filmAnim = null;
    if (el.src.replace(/#.*$/, '') !== href) el.src = href;
    await el.decode().catch(() => {});
    if (!el.naturalWidth && !(await mustBeThere(src))) c.missing = true;
    c.nw = el.naturalWidth || stage.w; c.nh = el.naturalHeight || stage.h;
    /* a moving picture: drawn frame by frame at the film's t (see animate), never left to play by itself */
    if (!c.missing) {
      c.anim = el.__filmAnim = await animationOf(href);
      if (c.anim) await animate(c, c.at, true);
    }
  } else if (kind === 'video') {
    el.muted = true; el.playsInline = true;
    /* while c.el is still the file's <video>, let go of any file the browser started for it: the sound is mixed from
       row.src, not played here, and the picture will be the source page's */
    rest(c);
    const facts = await factsOf(src);
    if (!facts && !(await mustBeThere(src))) c.missing = true;
    c.native = facts?.duration ?? NaN;
    c.videoNw = facts?.w || stage.w; c.videoNh = facts?.h || stage.h;
    c.nw = c.videoNw; c.nh = c.videoNh;
    if (c.source && !c.missing) {
      c.row = runtimeRow;
      if (await attachSource(c, c.source)) {
        c.row = runtimeRow;
        try {
          await wakePage(c);
          /* the source page is one of the pages kept open: a film of many sources never holds more than PAGES_AWAKE
             WebGL contexts at once (see near) */
          if ([...pagesAwake].filter((p) => p.child).length > PAGES_AWAKE) restPage(c);
        } catch (error) {
          degrade(c, error);
        }
      } else degrade(c, new Error('the source page is not on this film\'s site, or is not there'));
    }
  } else if (!(await mustBeThere(src))) {
    /* a page that is not there: its clip keeps its time, at the stage's size */
    c.missing = true;
    c.nw = stage.w; c.nh = stage.h;
  } else if (nestedFilm(src)) {
    /* a film in the film (its own folder's film.html): opened now, as it is loaded, for its sound, heard in this one
       (see hear) wherever the playhead is */
    c.row = runtimeRow;
    await wakePage(c);
    const length = c.child.duration;
    c.native = Number.isFinite(length) && length > 0 ? length : undefined;
    c.inner = (c.win.__filmSounds?.() ?? []).map((s) => ({ ...s }));
    if ([...pagesAwake].filter((p) => p.child).length > PAGES_AWAKE) restPage(c);
  } else if (SKIP_MISSING && row.time?.length === 2) {
    /* an editor's preview: a page whose #t= is its length opens when the playhead comes near (see near), its own
       length and size learned then (see wakePage); the film is up without waiting for every page of a long film */
    c.row = runtimeRow;
    c.unread = true;
  } else {
    /* opened to read its length (the host serves it unopened, see holdPages; filmStart gives it the stage's size) */
    c.row = runtimeRow;
    await wakePage(c);
    /* a page without a duration has no end: its clip's #t= is its length, as a still's */
    const length = c.child.duration;
    c.native = Number.isFinite(length) && length > 0 ? length : undefined;
    /* more pages than are kept open: the ones read later close again until the playhead comes near (see near) */
    if ([...pagesAwake].filter((p) => p.child).length > PAGES_AWAKE) restPage(c);
  }
  settle(c, runtimeRow, track, ti);
  progress++;
  return c;
}

/**
 * Load clips side by side (a few files at a time, see limited) and give their records in file order; a clip that
 * fails is said, the first one in the file's order when several do.
 */
async function loadAll(list) {
  const settled = await Promise.allSettled(list.map(({ row, track, ti, el }) => load(row, track, ti, el)));
  const failed = settled.find((s) => s.status === 'rejected');
  if (failed) throw failed.reason;
  return settled.map((s) => s.value);
}

/* window.film is there at once and `ready` is the loading: a film of many pages (each with its own libraries and
   fonts from the network) takes longer to load than a host waits for the object to appear. Ready is every clip's
   length and place known and every page ready; a video's picture loads when a frame needs it. */
const loading = (async () => {
  const captionsRead = syncCaptions(doc);
  clips.push(...await loadAll(doc.tracks.flatMap((track, ti) => track.clips.map((row, ci) => ({ row, track, ti, el: elements[ti][ci] })))));
  await captionsRead;
  crossfades();
  hear();
})();
/* a film that cannot load (a clip with no length, a missing file) is the host's to report, once, when it awaits
   `ready`: until it does, that is not an error nobody handled */
loading.catch(() => {});

/** the latest frame drawn for a person watching: an earlier one that finishes after it does not change what shows */
let watched = 0;

/**
 * Draw the film at t. `live`: a person is watching (an editor, or the film opened as a page), so a scrub's frame does
 * not wait for its video to be on screen; otherwise the frame is exact (an export's, `look`'s). `play`: the film is
 * playing, `rate` film seconds a second, and is at film second `now` this moment (t is the frame on its way to the
 * screen, a moment later): videos play by themselves, kept on that clock; without it, every video stops.
 */
async function draw(t, live, play = null) {
  shownT = t;
  const playing = live && play != null;
  if (!playing) stopRolling();
  clearTimeout(settleNear);
  if (live && !playing) { near(t, { only: true }); settleNear = setTimeout(() => near(t), 250); } else near(t, { exact: !live });
  /* watched, a page coming on shows once its frame is drawn, and the pictures going off stay until then: shown first,
     it showed what it held before (its own first state, or the frame it drew the last time it was on) for as long as
     its frame took, a flash at the cut. An exact frame is taken when all of it is drawn, so it shows each at once. */
  const turn = live ? ++watched : 0;
  const coming = [], going = [];
  /* a render of this stretch plays instead of the clips (see setRenders). Under it they are drawn a few times a
     second, out of sight: what a page loads as it goes (its footage, its pictures) comes as it would, not all at once
     as the render ends, and its footage goes on playing in step */
  if (live && playRenders(t, playing ? play : null) && Math.abs(t - warmAt) < RENDER_WARM) return;
  warmAt = t;
  /* the pages' footage plays by itself while the film does (see steerFootage) */
  footageFrame = live ? ++footageFrames : 0;
  footagePlay = playing ? { rate: play.rate, now: play.now, t } : null;
  try {
    drawCaptions(t);
    // A settled offscreen clip needs no async task until its next cut or edit.
    // Animated clips still follow the clock, and warm videos still need preroll.
    const pending = [];
    for (const c of clips) {
      if (c.kind === 'sound') continue;
      if (c.parked && !c.shown && !c.moves && !c.coming && !(c.kind === 'video' && c.awake)
          && (t < c.at || t >= c.end || c.hidden || c.disabled || c.missing)) continue;
      pending.push(drawClip(c,t,live,playing ? play : null,turn,coming,going));
    }
    await Promise.all(pending);
    if (playing) idleFootage(t);
  } finally {
    /* the film drawn: a render not playing now goes */
    hideRenders(playing ? renderOn : null);
    for (const c of coming) if (c.coming === turn) c.coming = 0;
    if (live && turn === watched) {
      for (const c of going) if (!c.shown) c.el.style.visibility = 'hidden';
      let appeared = false;
      for (const c of coming) if (c.shown) { c.el.style.visibility = 'visible'; appeared = true; }
      /* a page that came on shows now: an editor that reads the picture (Studio's Layers panel) looks again */
      if (appeared) window.__filmEditor.appeared?.();
    }
  }
}

/** One clip's part of a frame (see draw): a page coming on while watched is put in `coming`, a picture going off in `going`. */
async function drawClip(c, t, live, play, turn, coming, going) {
  if (c.kind === 'sound') return;
  if (c.kind === 'video' && !c.sourceFrame) remapSource(c, false);
  const on = !c.hidden && !c.disabled && !c.missing && t >= c.at && t < c.end;
  c.shown = on;
  // A deferred hide can be superseded by another draw. Keep checking it until hidden.
  c.parked = !on && (!live || c.el.style.visibility !== 'visible');
  const appears = on && c.el.style.visibility !== 'visible';
  /* a sourced clip shows when its source page's frame is drawn, as a page does, not at its first state */
  if (live && appears && (c.kind === 'page' || c.sourceFrame)) { c.coming = turn; coming.push(c); }
  else if (live && !on && c.el.style.visibility === 'visible') going.push(c);
  else c.el.style.visibility = on ? 'visible' : 'hidden';
  hold(c, t);
  if (on) fadeAt(c, t);
  if (!on) {
    if (c.kind !== 'video' || c.sourceFrame) return;
    stopRemap(c);
    if (play && c.awake && c.at > t && c.at - play.now < CUE_AHEAD * play.rate) getReady(c, c.at - play.now, play.rate);
    else { if (!c.el.paused) c.el.pause(); c.lastWant = c.cued = undefined; }
    return;
  }
  if (c.kind === 'still') {
    if (c.anim) { if (live) animate(c, t, false); else await animate(c, t, true); }
    return;
  }
  if (c.kind === 'video' && !c.sourceFrame) {
    if (c.span.timeRemap?.enable) {
      const local = play
        ? Math.min(Math.max(0, play.now - c.at), c.span.length)
        : t - c.at;
      c.held = false;
      if (await drawRemap(c, local, live)) return;
    } else stopRemap(c);
    if (play) {
      /* where it should be this moment (not at the frame on its way): its own clock runs on to that frame */
      const playing = sourceAt(c.span, Math.min(Math.max(0, play.now - c.at), c.span.length), c.row);
      if (c.held) step(c, playing); else roll(c, playing, play.rate);
      return;
    }
    const want = sourceAt(c.span, t - c.at, c.row);
    c.held = false;
    if (live) { await glance(c, want); return; }
    if (!c.el.paused) c.el.pause();
    c.lastWant = want;
    await loaded(c);
    /* a video coming on: shown before it is sought. A frame made current in the moment it turns visible is said to
       be presented, yet the picture keeps the frame it had for a second or so (Chromium, its frames sent apart from
       the page's): the same t drew two pictures */
    if (appears) await frames(2);
    /* one without a picture (a sound in a video clip) has no frame to show */
    if (await showVideoAt(c.el, want, await frameOf(c))) videoSeen.shown++;
    else if (c.el.videoWidth > 0) videoSeen.unshown++;
    return;
  }
  /* a page closed while the playhead was far (see near): opened again, then drawn; one that will not open is the
     film's error in an exact frame, and shows nothing to a person watching */
  if (!c.child) {
    try { await wake(c); }
    catch (e) {
      /* a source that went away after the film loaded (a page closed by its budget, then rewritten): fall back to
         the file, as at load, and draw this clip again as the ordinary video it now is */
      if (c.sourceFrame) { degrade(c, e); return drawClip(c, t, live, play, turn, coming, going); }
      if (live) return;
      throw new Error(`clip "${c.id}" (${c.src}): ${e?.message ?? e}`);
    }
    if (!c.child || !c.shown) return;
  }
  /* an exact frame shows the page's pictures: it waits for them, as a video clip's frame waits for its file */
  if (!live) await pageLoaded(c);
  const local = sourceAt(c.span, t - c.at, c.row, c.native);
  c.win.filmHost?.time?.(local);
  if (c.child.frameReadsOverrides) paintClip(c, true);
  /* a page's error says which clip and which of its own seconds, not only the film's t */
  try { await c.child.frame(local); }
  catch (e) { throw new Error(`clip "${c.id}" (${c.src}) at its ${Number(local.toFixed(3))}s: ${e?.message ?? e}`); }
  c.win.filmHost?.settle?.(local);
  if (!live) await mediaShown(c.win.document);
  c.drawn = true;
  paintClip(c, true);
  held(c, local);
  /* drawn again once they are in: the page laid its frame out without them */
  if (!live && await overrideFonts(c)) {
    await c.child.frame(local);
    c.win.filmHost?.settle?.(local);
    held(c, local);
  }
}

/**
 * For an exact frame, wait for the fonts a page's overrides name (a font picked in Studio for a line of words): the page
 * has loaded before they were put on, and such a font starts loading only once it is named, so the frame would be drawn
 * without its words. Laid out first, so that what they name starts loading; given up after PAGE_LOAD_MS. Whether it
 * waited.
 */
async function overrideFonts(c) {
  const doc = c.win.document;
  void doc.body?.offsetWidth;
  if (doc.fonts.status === 'loaded') return false;
  let timer;
  await Promise.race([doc.fonts.ready, new Promise((done) => { timer = setTimeout(done, PAGE_LOAD_MS); })]);
  clearTimeout(timer);
  return true;
}

/**
 * A page's animations held at its own second `local` again, after its overrides were put on: an override that names
 * another animation (a line of words' way in) makes a new one, which would otherwise play on by itself while the film
 * stands still.
 */
function held(c, local) {
  c.local = local;
  c.win?.filmHost?.settle?.(local);
}

/* ── caption tracks (SPEC §1 Captions): a track's <track>, its WebVTT cues drawn over the tracks below it ── */


/** The caption tracks of `value`, each with its layer and its file read: those gone taken out. */
async function syncCaptions(value) {
  if (!captionBase && value.tracks.some((t) => t.captions)) {
    captionBase = document.createElement('style');
    captionBase.textContent = CAPTION_BASE_CSS;
    document.head.append(captionBase);
    /* the library text's fonts and motions: a caption's look can be any of its looks */
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '__film/caption-text.css' });
    captionText = new Promise((done) => { link.onload = done; link.onerror = done; });
    document.head.append(link);
  }
  const want = value.tracks.flatMap((track, ti) => (track.captions ? [{ ti, track }] : []));
  for (const layer of [...captionLayers]) {
    if (want.some((w) => w.ti === layer.ti && w.track.captions.src === layer.src)) continue;
    layer.el.remove();
    layer.css.remove();
    captionLayers.splice(captionLayers.indexOf(layer), 1);
  }
  await captionText;
  await Promise.all(want.map(async ({ ti, track }) => {
    let layer = captionLayers.find((l) => l.ti === ti);
    if (!layer) {
      const el = document.createElement('div');
      el.dataset.filmCaptions = String(ti);
      Object.assign(el.style, { width: stage.w + 'px', height: stage.h + 'px' });
      sectionOf(ti, track).append(el);
      const css = document.createElement('style');
      document.head.append(css);
      layer = { ti, src: track.captions.src, el, css, cues: [], regions: new Map(), on: new Map(), hidden: false, locked: false, read: null };
      captionLayers.push(layer);
    }
    layer.hidden = Boolean(track.hidden);
    layer.locked = Boolean(track.locked);
    /* track 0 on top; within its track a clip's layer stays over every clip of it (see dress's z-index) */
    layer.el.style.zIndex = String((value.tracks.length - ti) * 10000 + 9999);
    Object.assign(layer.el.style, { width: stage.w + 'px', height: stage.h + 'px' });
    layer.read ??= readCaptions(layer);
    await layer.read;
  }));
}

/** A caption track's file read into its layer: its cues, its regions, its STYLE as the page's CSS. */
async function readCaptions(layer) {
  const res = await fetch(url(layer.src), { cache: 'no-store' }).catch(() => null);
  if (!res?.ok) {
    if (!SKIP_MISSING) throw new Error(`caption track ${layer.ti + 1} (${layer.src}): its file is not there`);
    layer.cues = [];
    return;
  }
  const vtt = readVtt(await res.text());
  layer.cues = vtt.cues;
  layer.regions = new Map(vtt.regions.map((r) => regionBox(r)).map((r) => [r.id, r]));
  layer.css.textContent = cueCss(vtt.styles.join('\n'), `[data-film-captions="${layer.ti}"]`);
  /* the fonts it names, loaded before a frame is drawn with them (they are shown only once loaded) */
  const named = vtt.styles.join('\n');
  await Promise.all([...document.fonts].filter((f) => named.includes(f.family.replace(/^["']|["']$/g, ''))).map((f) => f.load().catch(() => null)));
  for (const el of layer.on.values()) el.remove();
  layer.on.clear();
  layer.el.replaceChildren();
}

/** A cue's text as elements: its spans as the tags WebVTT names (`<c>`, `<v voice>`…), a word after a timestamp marked by it. */
function cueContent(parent, nodes) {
  for (const n of nodes) {
    if (n.type === 'text') {
      if (n.t == null) { parent.append(n.text); continue; }
      const span = document.createElement('span');
      span.dataset.t = String(n.t);
      span.textContent = n.text;
      parent.append(span);
      continue;
    }
    const el = document.createElement(n.tag);
    if (n.classes.length) el.className = n.classes.join(' ');
    if (n.tag === 'v' && n.annotation) el.setAttribute('voice', n.annotation);
    if (n.tag === 'lang' && n.annotation) el.setAttribute('lang', n.annotation);
    if (n.t != null) el.dataset.t = String(n.t);
    cueContent(el, n.children);
    parent.append(el);
  }
}

/** A cue's element, placed as its settings say (an `auto` one stacked from the bottom, a region's in its region). */
function cueElement(layer, cue) {
  const box = document.createElement('div');
  box.className = 'cue';
  const text = document.createElement('span');
  text.className = 'cue-text';
  if (cue.id) text.dataset.cueId = cue.id;
  /* its words in a box of their own: what a fill paints and a motion moves (CAPTION_BASE_CSS) */
  const words = document.createElement('span');
  words.className = 'cue-words';
  cueContent(words, cueNodes(cue.text));
  text.append(words);
  box.append(text);
  box.style.setProperty('--clip-length', `${Math.max(0, cue.end - cue.start)}s`);
  const at = cueLayout(cue.settings, new Set(layer.regions.keys()));
  box.style.textAlign = at.align;
  let into = layer.el;
  if (at.mode === 'auto') {
    into = layer.el.querySelector(':scope > .cue-auto') ?? layer.el.appendChild(Object.assign(document.createElement('div'), { className: 'cue-auto' }));
    Object.assign(box.style, { width: at.width + '%', marginLeft: at.left + '%', alignSelf: 'flex-start' });
  } else if (at.mode === 'region') {
    const r = layer.regions.get(at.region);
    into = layer.el.querySelector(`:scope > .cue-region[data-region="${CSS.escape(at.region)}"]`) ?? layer.el.appendChild(Object.assign(document.createElement('div'), { className: 'cue-region' }));
    into.dataset.region = at.region;
    Object.assign(into.style, { left: r.left + '%', top: r.top + '%', width: r.width + '%', height: r.height + '%' });
  } else {
    Object.assign(box.style, { left: at.left + '%', width: at.width + '%', ...(at.top != null ? { top: at.top + '%' } : { bottom: at.bottom + '%' }), ...(at.shift ? { transform: `translateY(${at.shift}%)` } : {}) });
  }
  into.append(box);
  return box;
}

/** The caption tracks at film second t: the cues on now shown, their words past and future, their animations at their own time. */
function drawCaptions(t) {
  for (const layer of captionLayers) {
    layer.el.style.visibility = layer.hidden ? 'hidden' : 'visible';
    const now = new Set(layer.hidden ? [] : layer.cues.filter((c) => c.start <= t && t < c.end));
    for (const [cue, el] of layer.on) if (!now.has(cue)) { el.remove(); layer.on.delete(cue); }
    for (const cue of now) {
      const el = layer.on.get(cue) ?? cueElement(layer, cue);
      layer.on.set(cue, el);
      for (const w of el.querySelectorAll('[data-t]')) {
        const at = Number(w.dataset.t);
        w.classList.toggle('past', at < t);
        w.classList.toggle('future', at > t);
      }
      /* each animation on the cue's own time, from its start or from the timestamp before the element */
      for (const a of el.getAnimations({ subtree: true })) {
        const target = a.effect?.target;
        const from = target?.closest?.('[data-t]')?.dataset.t;
        if (a.playState !== 'paused') a.pause();
        a.currentTime = Math.max(0, t - (from != null ? Number(from) : cue.start)) * 1000;
      }
    }
    for (const box of layer.el.querySelectorAll(':scope > .cue-auto, :scope > .cue-region')) if (!box.childElementCount) box.remove();
  }
}

window.__filmVideos = () => ({ ...videoSeen });

window.film = {
  get duration() { return Math.max(0.001, ...clips.filter((c) => !c.hidden).map((c) => c.end)); },
  width: stage.w, height: stage.h,
  ready: loading,
  frame(t) { return draw(t, false); },
};

/**
 * E-13: an export's keyframed effects, as animations made on the clip elements. The editor computes them (the same
 * `valueAt` its preview reads); here they are paused at once, so `hold` keeps them on the film's clock with every other
 * animation and a frame at t shows the value its second asks for. A property the browser refuses is dropped alone.
 */
window.__filmFxAnimations = (animations) => {
  for (const item of animations ?? []) {
    const c = clips.find((one) => one.id === item?.clipId);
    if (!c?.el || !(item.duration > 0) || !item.stops?.length) continue;
    const frames = [];
    for (const stop of item.stops) {
      const frame = {};
      for (const [prop, value] of Object.entries(stop?.set ?? {})) {
        if (typeof value !== 'string' || /[;{}]/.test(value)) continue;
        if (!prop.startsWith('--') && !/^-?[a-zA-Z][\w-]*$/.test(prop)) continue;
        frame[prop.startsWith('--') ? prop : prop.replace(/^-/, '').replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = value;
      }
      if (!Object.keys(frame).length) continue;
      frame.offset = Math.max(0, Math.min(1, Number(stop.offset) || 0));
      frames.push(frame);
    }
    if (!frames.length) continue;
    frames.sort((a, b) => a.offset - b.offset);
    try {
      c.el.animate(frames, { duration: Math.max(1, item.duration * 1000), fill: 'both', easing: 'linear' }).pause();
      moving(c);
    } catch { /* an animation this browser will not take leaves the clip as the film has it */ }
  }
};

/* for every tool that plays the film's sound (render, look, Studio's preview and exports): what is heard, where, how
   loud; `src` is a path on the film's origin */
window.__filmSounds = () => sounds;
/* for a host waiting for `ready`: how many clips have loaded, so a long film still loading is told from a stuck one */
window.__filmProgress = () => progress;
/* for `look`: where each picture starts, to check the picture is there */
window.__filmCuts = () => clips.filter((c) => c.kind !== 'sound' && !c.hidden && !c.disabled).map((c) => ({ id: c.id, src: c.src, at: c.at, end: c.end }));
/* for an editor: where every clip sits on the film, sounds included, in seconds, its source's own length and picture
   size (a page's width × height, a video's frame, a still's pixels; none for a sound), whether it is a page that sets
   no size of its own (`reflows`: laid out at its clip's size, else the stage's), and how a picture looks */
window.__filmSpans = () => clips.map((c) => ({
  id: c.id, src: c.src, track: c.track, at: c.at, end: c.end, native: Number.isFinite(c.native) ? c.native : null,
  ...(c.kind !== 'sound' && c.nw > 0 && c.nh > 0 ? { w: c.nw, h: c.nh } : {}),
  ...((c.kind === 'page' || c.sourceFrame) && !c.own ? { reflows: true } : {}),
  ...(c.inner?.length ? { nestedAudio: true } : {}),
  ...(c.el ? { look: lookOf(c) } : {}),
}));
/**
 * How a picture looks as all of the film's CSS for it makes it (its classes and its own style): what an editor shows.
 * Its opacity is its own, not as a fade has it now.
 */
function lookOf(c) {
  const css = getComputedStyle(c.el);
  return {
    fit: css.objectFit, position: css.objectPosition, radius: css.borderTopLeftRadius, opacity: c.faded && c.base != null ? String(c.base) : css.opacity,
    blend: css.mixBlendMode, clip: css.clipPath, filter: css.filter,
  };
}
/* for `look`: the person's tweaks inside pages, whether each still finds its element in the frames drawn, and fades.
   What is said is the list that was painted: the clip's own entries, or — when the clip carries a scene (M5) — the
   scene's layers and the entries it keeps, in the order the scene says. Each `found` is about that list. */
window.__filmOverrides = () => clips.filter((c) => ((c.painted ?? c.overrides)?.length || c.fade) && !c.hidden).map((c) => {
  const painted = c.painted ?? c.overrides ?? [];
  /* the scene's own layers (M5): what is said about them is said about the scene, not about the clip's list */
  const layers = new Set((c.paintedScene?.layers ?? []).map((layer) => layer.picture));
  return {
    id: c.id, src: c.src, drawn: c.drawn,
    overrides: painted.map((o, i) => ({ ...o, found: Boolean(c.found[i]), ...(layers.has(o) ? { scene: true } : {}) }))
      .filter((o) => o.at !== undefined),
    ...(c.fade ? { fade: clipFade(c.row) } : {}),
  };
});

/* ── for an editor: change the film in place, find what is under a point, show a tweak before it is kept ── */

/** A clip's element as film.html holds it (film-doc's clipTag), for a clip an edit added; its file is not loaded yet. */
function element(row) {
  const shell = document.createElement('template');
  shell.innerHTML = clipTag(row);
  const el = document.importNode(shell.content.firstElementChild, true);
  if (el.localName === 'video' || el.localName === 'audio') el.preload = 'none';
  /* a page opens when it is loaded (see wakePage), a few at a time */
  if (el.localName === 'iframe') el.removeAttribute('src');
  /* out of sight until it is placed and drawn: a page loading would show at its own size in the corner */
  el.style.visibility = 'hidden';
  return el;
}

/**
 * The film's keyframes after an edit: all of them in a <style> of their own at the end of the head, so each one there
 * stands over the one of its name the film was loaded with (a running animation takes its keyframes' change).
 */
let keyframesStyle = null;
function keyframesNow(keyframes) {
  if (!keyframes) return;
  keyframesStyle ??= document.head.appendChild(document.createElement('style'));
  const text = Object.entries(keyframes).map(([name, body]) => `@keyframes ${name} { ${body} }`).join('\n');
  if (keyframesStyle.textContent !== text) keyframesStyle.textContent = text;
}

/** Track `ti`'s section; one more is made after the last for a track the film did not have when it loaded. */
function sectionOf(ti, track) {
  while (sections.length <= ti) {
    const s = document.createElement('section');
    for (const flag of ['hidden', 'muted', 'locked']) if (track[flag] && sections.length === ti) s.setAttribute(flag, '');
    s.style.display = 'contents';
    if (sections.length) sections.at(-1).after(s); else document.body.append(s);
    sections.push(s);
  }
  return sections[ti];
}

/**
 * The film after an edit, changed in place: clips kept (by id, with the same source) take their new fields, clips
 * added get elements and load (a video's file only once the playhead comes near), clips gone are taken out. False
 * when the film has to be loaded again: another head (its styles), or a clip that cannot load (that says why). Another
 * stage is changed in place too (reshape).
 */
/**
 * A kept clip's attributes the file keeps for it (`data-*`, `aria-*`, alt, title, lang, dir): the element mirrors the
 * file — the ones the file had (`before`, its last row) and has no longer go, the ones it has now are written. Nothing
 * else on the element is touched: the host's and the stage's own marks (`data-film-src`, a selection's) are not the
 * file's, and stay.
 */
function keepAttrs(el, before, row) {
  const wanted = row.attrs ?? {};
  for (const k of Object.keys(before?.attrs ?? {})) if (!(k in wanted)) el.removeAttribute(k);
  for (const k of Object.keys(wanted)) if (el.getAttribute(k) !== wanted[k]) el.setAttribute(k, wanted[k]);
}

async function change(value, look) {
  if (look != null && styleOf(look) !== head) return false;
  const next = parseFilm(value);
  keyframesNow(value.keyframes);
  const rows = next.tracks.flatMap((track, ti) => track.clips.map((row) => ({ row, track, ti })));
  /* Same resolution rule as load(): comparing a resolved c.src against raw row.src rebuilt every clip whose src was
     mapped to assets/, and settling a kept clip with raw row.src lost that resolved path again. */
  const sources = await Promise.all(rows.map(({ row }) => resolveTimelineSrc(row.src)));
  const byId = new Map(clips.map((c) => [c.id, c]));
  /* a clip whose data-source changed is a new clip: its page, not its file, is what is shown, so it opens again */
  const kept = (row, src) => { const c = byId.get(row.id); return c && c.src === src && c.kind === kindOf(row) && c.sourceRow === sourceOf(row) ? c : null; };
  /* each new element right after the one before it on its track, where that one is */
  const fresh = [];
  let before = null;
  rows.forEach(({ row, track, ti }, i) => {
    if (i === 0 || rows[i - 1].ti !== ti) before = null;
    const c = kept(row, sources[i]);
    /* a sourced clip's picture is an iframe made here; the film's own element, whose attributes the file keeps, is
       the <video> still held in c.node */
    if (c) { keepAttrs(c.sourceFrame ? c.node : c.el, c.row, row); if (c.node.parentElement === sections[ti]) before = c.node; return; }
    const el = element(row);
    if (before) before.after(el); else sectionOf(ti, track).prepend(el);
    before = el;
    fresh.push({ row, track, ti, el });
  });
  let made;
  try { made = new Map((await loadAll(fresh)).map((c) => [c.id, c])); }
  catch { for (const f of fresh) f.el.remove(); return false; }
  const records = rows.map(({ row }, i) => made.get(row.id) ?? kept(row, sources[i]));
  if (shownT != null) {
    const t = shownT;
    let timer;
    const late = new Promise((done) => { timer = setTimeout(done, CUE_MS); });
    const ready = Promise.all(rows.map(({ row, track }, i) => cue(records[i], { ...row, src: sources[i] }, track, t, made.has(row.id)).catch(() => {})));
    await Promise.race([ready, late]);
    clearTimeout(timer);
  }
  try { reshape(next.stage); doc = next; rows.forEach(({ row, track, ti }, i) => settle(records[i], { ...row, src: sources[i] }, track, ti)); await syncCaptions(next); }
  catch { return false; }
  if (shownT != null) drawCaptions(shownT);
  const now = new Set(records);
  for (const c of clips) {
    if (now.has(c)) continue;
    if (c.kind === 'video' || c.kind === 'page') rest(c);
    /* the iframe made for a source clip is not in film.html: it goes with the element that brought it */
    c.sourceFrame?.remove();
    c.node.remove();
  }
  clips.splice(0, clips.length, ...records);
  crossfades();
  /* what the change put on at the moment shown and made ready shows now, with the clips it took away going: the
     picture changes at once, not first without them until that moment is drawn again */
  if (shownT != null) {
    for (const c of records) {
      const on = c.el && !c.hidden && !c.disabled && !c.missing && shownT >= c.at && shownT < c.end;
      const ready = c.kind === 'still' || (c.kind === 'video' && !c.sourceFrame && c.el.readyState >= 2)
        || ((c.kind === 'page' || c.sourceFrame) && made.has(c.id) && c.drawn);
      if (on && !c.shown && ready) { c.shown = true; c.el.style.visibility = 'visible'; fadeAt(c, shownT); }
      /* 已经上屏的素材，淡化可能因这次编辑的重叠而变：按当前时刻重新上 */
      else if (on && c.shown) refade(c);
    }
  }
  hear();
  window.__filmEditor.stage.updated?.();
  return true;
}
/**
 * The stage at another size, in place: the body, the viewport and what the film says of its size. Every clip is
 * placed again after (settle): a picture without a box fills the new stage, a page without a size of its own is laid
 * out at it, a boxed one stays where its box says.
 */
function reshape(next) {
  if (next.w === stage.w && next.h === stage.h) return;
  stage.w = next.w; stage.h = next.h;
  Object.assign(document.body.style, { width: stage.w + 'px', height: stage.h + 'px' });
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', `width=${stage.w}, height=${stage.h}`);
  window.film.width = stage.w; window.film.height = stage.h;
}
/* edits are changed in the order they came, each once the one before is done */
let changing = Promise.resolve(true);

/**
 * Make ready, out of sight, what an edit puts on screen at `t` (`row` on `track`: the clip as the edit has it): a
 * video not showing now is given its file and sought to its frame there, a page just added is drawn there. Until
 * then the picture stays as it was: it does not go black while a file loads, and a page does not show its first
 * state before its frame. A video on screen already keeps its picture until its new frame is drawn.
 */
async function cue(c, row, track, t, fresh) {
  /* a sourced clip is cued as a page: its file is not what will be shown, its source page is */
  if (track.hidden || row.disabled || c.missing || (c.kind !== 'video' && !c.sourceFrame && !(fresh && c.kind === 'page'))) return;
  if (c.kind === 'video' && !c.sourceFrame && c.shown && c.el.readyState >= 2) return;
  let span;
  try { span = clipSpan(row, c.native, row.id); } catch { return; }
  const at = row.at ?? 0;
  if (t < at || t >= at + span.length) return;
  cueing.add(c);
  try {
    if (c.kind === 'video' && !c.sourceFrame) { await glance(c, sourceAt(span, t - at, row)); return; }
    await wake(c);
    if (!c.child) return;
    const local = sourceAt(span, t - at, row, c.native);
    c.win.filmHost?.time?.(local);
    if (c.child.frameReadsOverrides) paintClip(c);
    await c.child.frame(local);
    c.win.filmHost?.settle?.(local);
    c.drawn = true;
    paintClip(c);
    held(c, local);
  } finally { cueing.delete(c); }
}

/**
 * Where a clip's own pixel (x, y) is on the stage: its placement and its animation's translate, rotate and scale at
 * this moment, about its origin, as the browser applies them.
 */
function matrixOf(c) {
  const css = getComputedStyle(c.el);
  const [ox, oy] = css.transformOrigin.split(' ').map(parseFloat);
  const m = new DOMMatrix().translateSelf(ox, oy);
  if (css.translate && css.translate !== 'none') {
    const [x = '0', y = '0', z = '0'] = css.translate.split(' ');
    m.translateSelf(parseFloat(x), parseFloat(y), parseFloat(z));
  }
  if (css.rotate && css.rotate !== 'none') {
    const parts = css.rotate.split(' ');
    const deg = parseFloat(parts.pop());
    const axis = parts.length === 3 ? parts.map(Number) : parts[0] === 'x' ? [1, 0, 0] : parts[0] === 'y' ? [0, 1, 0] : [0, 0, 1];
    m.rotateAxisAngleSelf(axis[0], axis[1], axis[2], deg);
  }
  if (css.scale && css.scale !== 'none') {
    const [sx, sy = sx, sz = '1'] = css.scale.split(' ');
    m.scaleSelf(parseFloat(sx), parseFloat(sy), parseFloat(sz));
  }
  return m.multiplySelf(new DOMMatrix(css.transform)).translateSelf(-ox, -oy);
}
const toStage = (c, x, y) => { const p = matrixOf(c).transformPoint(new DOMPoint(x, y)); return [p.x, p.y]; };

/** A selector that finds this element in its page (a unique id or class, else its path), and which match it is. */
function selectorOf(el) {
  const page = el.ownerDocument;
  const unique = (s) => { try { return page.querySelectorAll(s).length === 1; } catch { return false; } };
  if (el.id && unique(`#${CSS.escape(el.id)}`)) return { at: `#${CSS.escape(el.id)}` };
  for (const cls of el.classList) if (unique(`${el.localName}.${CSS.escape(cls)}`)) return { at: `${el.localName}.${CSS.escape(cls)}` };
  const parts = [];
  for (let node = el; node && node !== page.body && node.nodeType === 1; node = node.parentElement) {
    if (node !== el && node.id) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
    const same = [...node.parentElement.children].filter((n) => n.localName === node.localName);
    parts.unshift(same.length > 1 ? `${node.localName}:nth-of-type(${same.indexOf(node) + 1})` : node.localName);
  }
  const at = parts.join(' > ');
  const all = [...page.querySelectorAll(at)];
  return all.length > 1 ? { at, n: all.indexOf(el) + 1 } : { at };
}

/** Whether a person sees the element: not hidden, and not faded out along the way up. */
function seen(win, el) {
  let opacity = 1;
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    opacity *= Number(style.opacity);
  }
  return opacity > 0.05;
}

const STYLE_KEYS = ['color', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'background-color', 'opacity', 'border-radius'];

/** What an editor shows of a target: its corners on the stage, its text when it holds text alone, its style. */
function describe(c, el) {
  const r = el ? el.getBoundingClientRect() : { left: 0, top: 0, right: c.w, bottom: c.h };
  const quad = [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]].map(([x, y]) => toStage(c, x, y));
  if (!el) return { clip: c.id, kind: c.kind, quad };
  const computed = c.win.getComputedStyle(el);
  return {
    clip: c.id, kind: 'element', quad, ...selectorOf(el), tag: el.localName,
    text: el.childElementCount === 0 && el.textContent.trim() ? el.textContent : null,
    style: Object.fromEntries(STYLE_KEYS.map((k) => [k, computed.getPropertyValue(k)])),
  };
}

window.__filmEditor = {
  /** Draw the film at t for a person watching it (see draw); `play` while it plays: `{ rate, now }`. */
  watch: (t, play = null) => draw(t, true, play),
  /**
   * For Studio's stage (studio/server/stage.js): the clips as loaded, a clip placed by a box not kept yet (null: by
   * its own again), `updated`, which the stage sets to hear of each update made in place, and `woke`, to hear of a page
   * opened again (see wakePage).
   */
  stage: {
    clips: () => clips,
    /* `size`: a page without a size of its own laid out at another while it is shown so (a line of words pulled wider:
       it lays itself out again as it goes); none, at its clip's own again */
    place(id, box, size) {
      const c = clips.find((x) => x.id === id);
      if (!c?.el || c.kind === 'sound') return;
      if ((c.kind === 'page' || c.sourceFrame) && !c.own) { const s = size ?? c.row.size ?? stage; c.nw = s.w; c.nh = s.h; }
      place(c, box ?? c.row.box);
    },
    /** Show a clip in CSS of its own not kept yet (null: its own again), as an inspector's value is dragged. */
    look(id, css) {
      const c = clips.find((x) => x.id === id);
      if (!c?.el) return;
      wear(c, css ?? c.row.style ?? '');
      place(c, c.row.box);
    },
    updated: null,
    woke: null,
    /** The caption cues on the picture now, each with its element (`.cue`, its text in `.cue-text`), top track first. */
    captions: () => captionLayers.filter((l) => !l.hidden).sort((a, b) => a.ti - b.ti)
      .flatMap((l) => [...l.on].map(([cue, el]) => ({ track: l.ti, src: l.src, id: cue.id, locked: l.locked, el }))),
  },
  /** Set by a host (Studio's bridge) to hear of a page's own length and size learned as it first opens (see load). */
  learned: null,
  /** Set by a host to hear of each video this browser could not play (its src): `unplayed()` lists those so far. */
  undecoded: null,
  /** The caption tracks' files read again (an editor wrote one, or the agent did), and the moment shown drawn again. */
  async captions() {
    for (const layer of captionLayers) layer.read = null;
    await syncCaptions(doc);
    if (shownT != null) drawCaptions(shownT);
  },
  unplayed: () => [...notPlayed],
  /** Set by a host to hear of a page that came on being shown (its first frame drawn, see draw): it is in the picture
      only then, and an editor that read the picture before (Studio's Layers panel) looks again. */
  appeared: null,
  /**
   * The film after an edit (`look`: its file's filmHead, when the edit came from the file; another one than this film
   * was loaded with needs the page loaded again): changed in place (see change), resolving to true, or to false when
   * the page has to be loaded again.
   */
  update(value, look) {
    changing = changing.then(() => change(value, look)).catch(() => false);
    return changing;
  },
  /** The stretches rendered for the preview, `{ a, b, src }` (see setRenders); [] none. */
  renders(list) { setRenders(Array.isArray(list) ? list.filter((r) => r && r.b > r.a && typeof r.src === 'string') : []); },
  /** Whether a render plays in the film's place now. */
  rendering: () => renderOn != null,
  /** Show `overrides` on a page clip instead of its own until called with null (a drag, a typed word). */
  preview(id, overrides) {
    /* a clip of a page rendered into a file has its tweaks in the source page too: a drag or a typed word must show
       on the canvas while it is being edited, exactly as on a page clip */
    const c = clips.find((x) => x.id === id && (x.kind === 'page' || x.sourceFrame));
    if (!c) return;
    restore(c);
    c.preview = overrides ?? undefined;
    if (!c.drawn) return;
    paintClip(c, true);
    if (c.local != null) held(c, c.local);
  },
  /** What is on top under the stage point (x, y) now: an element of a page, or a clip. */
  pick(x, y) {
    const shown = clips.filter((c) => c.el && c.el.style.visibility === 'visible').sort((a, b) => a.ti - b.ti);
    for (const c of shown) {
      const local = matrixOf(c).inverse().transformPoint(new DOMPoint(x, y));
      if (local.x < 0 || local.y < 0 || local.x > c.w || local.y > c.h) continue;
      /* what was under the point is decided by whether a page is behind it, not by the clip's kind: a sourced video
         carries a source page, so its elements are picked (and a video with no window still returns its clip) */
      if (!c.win) return describe(c, null);
      /* the topmost element a person can see there: one faded out or hidden (a line still to come) is passed over */
      const page = c.win.document;
      const el = page.elementsFromPoint(local.x, local.y).find((e) => e !== page.body && e !== page.documentElement && seen(c.win, e));
      return describe(c, el ?? null);
    }
    return null;
  },
};

if (!window.filmHost) {
  await loading;
  const t0 = performance.now();
  const loop = async () => {
    const t = ((performance.now() - t0) / 1000) % film.duration;
    await draw(t, true, { rate: 1, now: t });
    requestAnimationFrame(loop);
  };
  loop();
}
