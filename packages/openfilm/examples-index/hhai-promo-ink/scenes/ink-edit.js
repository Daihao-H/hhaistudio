/* HHAIStudio ink promo · editable copy layer
 * ------------------------------------------------------------------
 * Turns canvas-baked copy into real, addressable DOM nodes WITHOUT
 * touching ink.js / shots.js.  The scene still draws every frame of the
 * hand-drawn artwork on <canvas id="c"> exactly as before; only the copy
 * strings that a person may edit are lifted into this DOM layer.
 *
 * OpenFilm page contract (SPEC §2):
 *   window.film.frame(t)   -- still pure in t
 *   frameReadsOverrides    -- true: host applies overrides BEFORE frame,
 *                             so our frame must never write textContent /
 *                             font / size.  We touch opacity, transform (the
 *                             reveal) and the colour — the colour is written
 *                             without !important so a colour the person set
 *                             on this element in Studio still wins.
 *
 * Stable ids: every editable node carries the id emitted by the generator
 * (ink-<shot>-NNN).  Studio addresses them by selector, so a saved override
 * keeps applying after any re-render.
 */
(function inkEditable() {
  "use strict";

  var cfg = window.INK_EDIT || {};
  var shot = cfg.shot || window.SHOT || "sNN";
  var items = Array.isArray(cfg.items) ? cfg.items : [];
  var canvas = document.getElementById("c");
  var layer = document.getElementById("ink-layer");
  if (!canvas || !layer) return;

  var X = canvas.getContext("2d", { alpha: !!window.PAGE_ALPHA });
  var DUR = typeof cfg.duration === "number" ? cfg.duration : (window.SHOT_DUR || 3);

  // text -> node, for the draw-time suppression described below.
  /** @type {Map<string, Array<{el:HTMLElement, start:number, end:number, rise:number, anchor:string}>>} */
  var byText = new Map();

  function ease(u) { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); }

  function init() {
    for (var i = 0; i < items.length; i++) {
      var c = items[i];
      var el = document.getElementById(c.id);
      if (!el) continue;
      byText.set(String(c.text), (byText.get(String(c.text)) || []));
      byText.get(String(c.text)).push({
        el: el,
        start: typeof c.start === "number" ? c.start : 0,
        end: typeof c.end === "number" ? c.end : DUR,
        rise: typeof c.rise === "number" ? c.rise : 0,
        anchor: c.anchor === "left" ? "left" : c.anchor === "right" ? "right" : "center",
        glyphs: Array.isArray(c.glyphs) ? c.glyphs : null,
      });
    }
  }

  /* ------------------------------------------------------------------
   * Suppress the baked canvas copy.  shots.js calls ctx.fillText through
   * text()/hand()/chap()/stamp()/seal(); we patch the primitive so the
   * exact strings we lifted are skipped on the canvas and drawn only by
   * the DOM layer above it.  Everything else (numbers, seals we did not
   * lift, hand-drawn ink strokes) is untouched.
   * ------------------------------------------------------------------ */
  // Nodes indexed by exact glyph string too (handTitle()/seal() draw one char
  // per fillText; the generator stores each glyph with its sampled position).
  /** @type {Map<string, Array<any>>} */
  var byGlyph = new Map();
  for (var g = 0; g < items.length; g++) {
    var item = items[g];
    var glyphs = Array.isArray(item.glyphs) ? item.glyphs : null;
    if (!glyphs) continue;
    for (var q = 0; q < glyphs.length; q++) {
      var gl = glyphs[q];
      var k = String(gl.s).trim();
      if (!k) continue;
      var arr = byGlyph.get(k) || [];
      for (var z = 0; z < items.length; z++) {
        if (items[z].id === item.id) { arr.push({ node: items[z], gx: gl.x, gy: gl.y }); break; }
      }
      byGlyph.set(k, arr);
    }
  }

  var origFillText = X.fillText;
  X.fillText = function (s, x, y) {
    var m = this.getTransform ? this.getTransform() : null;
    var sx = m ? m.a * x + m.c * y + m.e : x;
    var sy = m ? m.b * x + m.d * y + m.f : y;
    var key = String(s);

    // 1) exact sentence match at a lifted position
    var bucket = byText.get(key);
    if (bucket && bucket.length) {
      var hit = null, best = 1e9;
      for (var i = 0; i < bucket.length; i++) {
        var el = bucket[i].el;
        var ex = parseFloat(el.dataset.x), ey = parseFloat(el.dataset.y);
        if (!isFinite(ex) || !isFinite(ey)) continue;
        var d = Math.hypot(ex - sx, ey - sy);
        if (d < best) { best = d; hit = bucket[i]; }
      }
      if (hit && best < 90) { active.push(hit); return; }
    }

    // 2) single-glyph match (handTitle / seal / typed runs)
    var gk = key.trim();
    var gb = byGlyph.get(gk);
    if (gb && gb.length) {
      var ghit = null, gbest = 1e9;
      for (var j = 0; j < gb.length; j++) {
        var d2 = Math.hypot(gb[j].gx - sx, gb[j].gy - sy);
        if (d2 < gbest) { gbest = d2; ghit = gb[j]; }
      }
      if (ghit && gbest < 40) {
        for (var n = 0; n < active.length; n++) if (active[n].el.id === ghit.node.id) return;
        var node = null;
        for (var k2 = 0; k2 < items.length; k2++) if (items[k2].id === ghit.node.id) node = byText.get(String(items[k2].text))?.[0];
        if (node) active.push(node);
        return;
      }
    }
    return origFillText.apply(this, arguments);
  };

  var active = [];

  /** Wrap the scene's own frame: it paints the artwork, we reveal the copy. */
  var baseFrame = window.film && window.film.frame;
  function frame(t) {
    if (!isFinite(t) || t < 0) t = 0;
    active = [];
    if (baseFrame) baseFrame(t);
    for (var i = 0; i < items.length; i++) {
      var c = items[i];
      var el = document.getElementById(c.id);
      if (!el) continue;
      var on = false;
      for (var j = 0; j < active.length; j++) if (active[j].el === el) { on = true; break; }
      var fadeIn = c.start > 0 ? ease(t / Math.max(0.001, c.start)) : 1;
      var fadeOut = c.end < DUR ? ease((DUR - t) / Math.max(0.001, DUR - c.end)) : 1;
      var op = on ? Math.max(0, Math.min(fadeIn, fadeOut)) : 0;
      el.style.opacity = String(op);
      /* The words take their colour from the same palette the artwork uses
       * (INK_PARAMS, fed by the :root variables in ink-vars.css), so changing
       * --ink-ink / --ink-nightp re-tints the copy as well.
       *
       * This write is also what keeps the copy layer honest: the browser
       * paints the layer on a frame of its own, and the host may capture the
       * picture before that paint has happened — then the captured frame shows
       * the copy as it was before (measured: the S12 node-card titles came
       * out dim instead of lit). Writing the colour every frame keeps the
       * layer dirty, so the capture always shows this frame's copy.
       * Written without !important on purpose: a colour the person set on
       * this element in Studio is an !important override and still wins. */
      if (c.token && typeof INK_PARAMS !== 'undefined') {
        var base = INK_PARAMS[c.token];
        if (base) {
          var col = (c.alpha != null && typeof rgba === 'function') ? rgba(base, c.alpha) : base;
          el.style.color = col;
        }
      }
    }
  }

  init();
  if (window.film) {
    window.film.frame = frame;
    window.film.frameReadsOverrides = true;
  }
})();
