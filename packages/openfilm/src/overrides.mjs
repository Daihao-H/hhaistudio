// Overrides (SPEC §1): a person's tweaks of elements inside a page clip, applied after the page draws a frame. The
// film's timeline applies them to each page clip it plays (timeline.mjs); Studio's thumbnails of a page clip apply them
// too (studio/server/pageframes.mjs), so the timeline's pictures of a clip show what was changed in it. `c` is the
// clip as the timeline keeps it: its page's window (`win`), what its tweaks changed (`touched`), which ones found an
// element (`found`).
import { graphicSceneList, readGraphicSceneAttr } from './graphic-scene.mjs';

/**
 * Overrides: a person's tweak of one element inside a page, applied after the page draws each frame. `found` keeps,
 * per tweak, whether its selector ever found an element (a page rewritten since may have lost it). What a tweak
 * changes is remembered as it was before (`touched`), so a tweak taken away, or changed, leaves nothing behind.
 */
export function override(c, list = []) {
  const win = c.win;
  if (!win) return;
  const savedOf = (el) => {
    let saved = c.touched.get(el);
    if (!saved) { saved = { props: new Map(), texts: null }; c.touched.set(el, saved); }
    return saved;
  };
  const touch = (el, prop) => {
    const saved = savedOf(el);
    if (!saved.props.has(prop)) saved.props.set(prop, [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
  };
  const set = (el, prop, value, priority = '') => { touch(el, prop); el.style.setProperty(prop, value, priority); };
  /* an image's/video's `src` is an attribute, not a CSS property: remember the attribute so restore can put it back */
  const touchAttr = (el, name) => {
    const saved = savedOf(el);
    saved.attrs ??= new Map();
    if (!saved.attrs.has(name)) saved.attrs.set(name, el.getAttribute(name));
  };
  /* animations are keyed by the tweak's selector on the page's window, read later by the animation evaluator */
  const touchAnim = (at, anim) => {
    win.__filmAnim ??= Object.create(null);
    c.animTouched ??= new Map();
    if (!c.animTouched.has(at)) c.animTouched.set(at, { win, had: at in win.__filmAnim, value: win.__filmAnim[at] });
    win.__filmAnim[at] = { ...anim };
  };
  for (const [i, o] of list.entries()) {
    if (o.at === undefined) continue; // the clip's own entry (its fades): not an element's
    if (o.anim != null) touchAnim(o.at, o.anim);
    let nodes = [];
    try { nodes = [...win.document.querySelectorAll(o.at)]; } catch { continue; }
    if (o.n) nodes = nodes.slice(o.n - 1, o.n);
    if (nodes.length) c.found[i] = true;
    for (const el of nodes) {
      if (o.t) set(el, 'translate', `${o.t[0]}px ${o.t[1]}px`);
      if (o.s != null) set(el, 'scale', Array.isArray(o.s) ? `${o.s[0]} ${o.s[1]}` : String(o.s));
      if (o.r != null) set(el, 'rotate', `${o.r}deg`);
      for (const [k, v] of Object.entries(o.style ?? {})) {
        /* a custom property (`--accent`) is set as it is named, its value as it is: what a number means is the page's */
        if (k.startsWith('--')) { set(el, k, String(v), 'important'); continue; }
        const prop = k.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
        set(el, prop, typeof v === 'number' && !/opacity|z-index|font-weight|line-height|flex/.test(prop) ? v + 'px' : String(v), 'important');
      }
      if (o.src != null) {
        /* an image/video takes a real `src` attribute; any other element carries it as a custom property */
        if (el.localName === 'img' || el.localName === 'video') {
          touchAttr(el, 'src');
          el.setAttribute('src', o.src);
        } else {
          set(el, '--hhai-src', String(o.src), 'important');
        }
      }
      for (const [k, v] of Object.entries(o.attrs ?? {})) {
        if (RESERVED_ATTR(k) || !OVERRIDE_ATTR_KEY.test(k) || !safeAttrValue(v)) continue;
        touchAttr(el, k);
        if (v === null) el.removeAttribute(k); else el.setAttribute(k, v);
      }
      if (o.text != null) {
        const saved = (touch(el, 'translate'), c.touched.get(el));
        if ([...el.children].every((ch) => ch.localName === 'br')) {
          /* words alone, or lines between <br>s: all of them change, a <br> at each line break (SPEC §1) */
          saved.nodes ??= [...el.childNodes];
          if (linesOf(el) !== o.text) {
            const doc = el.ownerDocument;
            el.replaceChildren(...o.text.split('\n').flatMap((line, k) => (k ? [doc.createElement('br'), doc.createTextNode(line)] : [doc.createTextNode(line)])));
          }
        } else {
          const parts = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim());
          saved.texts ??= parts.map((n) => [n, n.data]);
          /* a heading with other inline parts (`Quiet<br><em>you</em>`): its own words change, the parts stay */
          parts.forEach((n, k) => { n.data = k ? '' : o.text; });
        }
      }
    }
  }
}

/**
 * Paint a clip's page: the clip's own entries, or — when the clip carries a scene (M5) — the order the scene says.
 *
 * **A clip without a scene is painted exactly as it was**: the list it holds, untouched, in the order it holds it.
 * A clip with a scene is painted in the scene's order: the pictures of its layers and the clip's own entries, in the
 * order the scene's `paint` lists them (the later one wins on an element two of them name — `src/graphic-scene.mjs`).
 *
 * The list the scene counts in is the clip's `overrides` **as the document holds it** — the same list the document's
 * gate counts in (film-doc.mjs) — so a scene written against the document is painted as it was written. It is `own`
 * here, and it is not always the list that is painted: a clip's own entry (its fades) is not an element's, so the
 * runtime's list of elements leaves it out.
 *
 * The list that was painted is kept on the clip (`painted`), and the scene it came from (`paintedScene`), so that what
 * is said about a clip (what `look` says) is about what was drawn, and each entry's `found` (whether its selector
 * found an element) is about that list.
 *
 * @param {{ win?: object, touched: Map<any, any>, found: any[], attrs?: Record<string, unknown>, row?: { attrs?: Record<string, unknown> } }} c
 *   the clip: its page's window, what it changed, what it found, and its attributes (where the scene is)
 * @param {unknown[]} [list] the entries to paint: the clip's own, or a preview's
 * @param {unknown[]} [own] the list the scene's `keep` items count in: the clip's `overrides` as the document holds it
 * @returns {unknown[]} the list that was painted
 */
export function paintList(c, list = c?.overrides ?? [], own = list) {
  const scene = readGraphicSceneAttr(c?.attrs ?? c?.row?.attrs).scene;
  const painted = scene ? graphicSceneList(scene, own) : list;
  override(c, painted);
  if (scene) {
    c.painted = painted;
    c.paintedScene = scene;
  }
  return painted;
}

/**
 * Whether a list stands in for a clip's own list entry by entry: the same number of entries, each one naming the same
 * element. A scene's `keep` items count in the clip's own list, so they count the same in a list that stands in for
 * it — and in no other.
 *
 * @param {unknown} list the list offered in place of the clip's own (a preview's)
 * @param {unknown} own the clip's own list, as the document holds it
 */
export function standsInFor(list, own) {
  return Array.isArray(list) && Array.isArray(own) && list.length === own.length
    && list.every((entry, at) => /** @type {{ at?: unknown }} */ (entry)?.at === /** @type {{ at?: unknown }} */ (own[at])?.at);
}

/**
 * An element override's `attrs`: the same field the film document checks. The runtime repeats the small guard so a
 * patch written straight onto the page (Studio's live facade, before it is saved through the document gate) can
 * never touch an addressing attribute or smuggle a script into the page. Only attributes that describe the element
 * are written; `id`, `src`, `style` and event handlers are left exactly as the page drew them.
 */
const OVERRIDE_ATTR_KEY = /^(?:data-[a-z0-9-]+|aria-[a-z]+|class|alt|title|role)$/;
/** data-eid addresses an element; data-source/data-origin and data-openfilm-* drive the editor itself. */
const RESERVED_ATTR = (k) => k === 'data-eid' || k === 'data-source' || k === 'data-origin' || k.startsWith('data-openfilm-');
const OVERRIDE_ATTR_MAX = 4096;
const OVERRIDE_ATTR_PROTOCOL = /^(?:javascript|data):/i;
const safeAttrValue = (v) => v === null || (typeof v === 'string'
  && v === v.trim() && !/[\u0000-\u001F\u007F]/.test(v)
  && v.length <= OVERRIDE_ATTR_MAX && !OVERRIDE_ATTR_PROTOCOL.test(v));

/** An element's words with a line break for each <br>, as a `text` override writes them. */
export function linesOf(el) {
  return [...el.childNodes].map((n) => (n.nodeType === 3 ? n.data : n.localName === 'br' ? '\n' : '')).join('');
}

/** Put back what a clip's tweaks changed (before a changed list is applied, or when it is taken away). */
export function restore(c) {
  for (const [el, saved] of c.touched) {
    for (const [prop, [value, priority]] of saved.props) {
      if (value) el.style.setProperty(prop, value, priority); else el.style.removeProperty(prop);
    }
    for (const [name, value] of saved.attrs ?? []) {
      if (value === null) el.removeAttribute(name); else el.setAttribute(name, value);
    }
    if (saved.nodes) el.replaceChildren(...saved.nodes);
    else if (saved.texts) for (const [node, data] of saved.texts) node.data = data;
  }
  if (c.animTouched) {
    for (const [at, { win: w, had, value }] of c.animTouched) {
      if (w.__filmAnim) {
        if (had) w.__filmAnim[at] = value; else delete w.__filmAnim[at];
      }
    }
    c.animTouched = new Map();
  }
  c.touched = new Map();
  c.found = [];
}
