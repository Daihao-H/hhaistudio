/**
 * The graphic scene channel of the film document (M5).
 *
 * **What this is.** A page clip's layers — their look, their place, their words, their own attributes and their
 * animation — used to live in the clip's `overrides` list: a flat list of selector-addressed patches, each with a
 * handful of CSS properties. That list is a **lossy container** (a list of at most 200 entries, at most 24 style
 * properties each, each value at most 2000 characters, at most 32 attributes, words at most 2000 characters), it has
 * **no order of its own** (the runtime paints the entries in the order they stand in, so the later one wins), and it
 * cannot hold what a layer really is (the strokes and shadows as arrays, the text's own properties, the responsive
 * rules, the animation channels, the element's other attributes).
 *
 * Projecting a scene into that list loses things, and the losses are what the M4 QA rounds kept finding (see
 * `.trae/specs/pr-replica-m0-m5/m5-design.md` §0). So the document gets a **second channel**: the scene, whole.
 *
 * **What the channel holds.** For every layer:
 *
 *   - the **model** — everything the layer is: its address, its kind, its name, its transform, its look (the fill,
 *     the strokes, the shadows), its words and their properties, the CSS the model does not own, the named look it
 *     wears, its responsive rules, its template bindings, **its animation channels and the element's own
 *     attributes**;
 *   - the **picture** — what that layer is drawn as: the same shape as one entry of the old `overrides` list
 *     (`at`, `n`, `t`, `s`, `r`, `style`, `text`, `src`, `attrs`, `anim`), compiled by the editor's own compiler, so
 *     the picture in the document is the very CSS the preview draws and the export paints.
 *
 * The model is the truth; the picture is its rendering. Both are written in one go by one function, so they cannot
 * disagree.
 *
 * **This module is the channel's contract**: the version, the capacity, what a picture entry may hold, and what a
 * document that carries one may not. The gate (`src/film-doc.mjs`) checks the channel with these rules; the runtime
 * (`src/overrides.mjs` and the places that call it) paints the picture with them; the editor
 * (`studio/ui/src/lib/graphics/`) writes the model and compiles the picture.
 *
 * Plain JavaScript, no dependencies, nothing here touches the DOM — the editor, the engine and the gate all read
 * one truth.
 */

/** The version of the scene channel this code reads and writes. */
export const GRAPHIC_SCENE_VERSION = 2;

/** The attribute a page clip carries its scene by (the charts' `data-chart` is carried the same way). */
export const GRAPHIC_SCENE_ATTR = 'data-graphic-scene';

/**
 * The capacity of the scene channel — **the limits M5 lifts**.
 *
 * The old channel's limits are the ones the document gate has always had for an `overrides` entry: a style of at most
 * 24 properties, each value at most 2000 characters, words at most 2000 characters, at most 32 attributes. They are
 * too small for a layer to be written whole: a text mask is an SVG of the words as a data URL, and 2000 characters of
 * it is about 1500 characters of words — so a long title could not be masked at all, and the export silently drew a
 * different picture than the preview.
 *
 * The scene channel has its own, larger capacity. **The old channel's limits do not change**: an old project keeps
 * being read exactly as it was.
 */
export const GRAPHIC_SCENE_LIMITS = Object.freeze({
  /** The layers one clip's scene may hold. */
  layers: 256,
  /** The style properties one layer's picture may hold. */
  styleProps: 64,
  /** The characters one style value may be. */
  styleValue: 16384,
  /** The characters one layer's words may be. */
  text: 16384,
  /** The attributes one layer's picture may hold. */
  attrs: 64,
  /** The characters one attribute's value may be. */
  attrValue: 4096,
  /** The animation channels one layer's picture may hold. */
  animChannels: 8,
  /** The keys one animation channel may hold. */
  animKeys: 64,
  /** The bytes the whole scene may be, as it is written down. */
  bytes: 1048576,
});

/** The animation channels a picture entry may carry (the runtime's own list, `src/overrides.mjs`). */
export const GRAPHIC_SCENE_ANIM_CHANNELS = Object.freeze(['opacity', 'translate', 'scale', 'rotate']);

/** The easings a channel may name (the runtime's own list). */
export const GRAPHIC_SCENE_ANIM_EASINGS = Object.freeze(['linear', 'easeIn', 'easeOut', 'easeInOut']);

/** A key the document takes in a style: a CSS property in camelCase, or a custom property as CSS writes it. */
export const GRAPHIC_SCENE_STYLE_KEY = /^(?:[a-zA-Z]{1,40}|--[A-Za-z0-9_-]{1,60})$/;

/** An attribute the document lets an override write: the ones that describe the element and never address it. */
export const GRAPHIC_SCENE_ATTR_KEY = /^(?:data-[a-z0-9-]+|aria-[a-z]+|class|alt|title|role)$/;

/** data-eid addresses an element; data-source/data-origin and data-openfilm-* drive the editor itself. */
const RESERVED_ATTR = (k) => k === 'data-eid' || k === 'data-source' || k === 'data-origin' || k.startsWith('data-openfilm-');

const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const isFinite = (v) => typeof v === 'number' && Number.isFinite(v);
const isText = (v) => typeof v === 'string';
const isPositive = (v) => isFinite(v) && v > 0;
const isPair = (v, ok) => Array.isArray(v) && v.length === 2 && v.every(ok);
/* what the editor reads back (studio/ui/src/lib/graphics/upgrade.ts readLayer) */
const isBool = (v) => typeof v === 'boolean';
const isNonEmpty = (v) => isText(v) && v !== '';
const isOneOf = (...values) => (v) => values.includes(v);
const isNumberList = (v) => Array.isArray(v) && v.every(isFinite);
/** What a value is, said in a few words — a refusal's "how big it is now". */
const whatItIs = (v) => (Array.isArray(v) ? 'a list' : isText(v) ? (v ? 'a text' : 'an empty text') : typeof v);
/** A control character: never part of a path or of an attribute's value (a browser trims and resolves what it is given). */
const CONTROL = /[\u0000-\u001F\u007F]/;
/** A scheme at the start of an address (`javascript:`, `data:`, `https:` …). */
const ADDRESS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** A value that would run something when an element is given it. */
const FORBIDDEN_PROTOCOL = /^(?:javascript|data):/i;
/** A key's value, as the runtime reads it: opacity is one number 0..1; the others a number or a list of numbers. */
const validAnimValue = (channel, value) => channel === 'opacity'
  ? isFinite(value) && value >= 0 && value <= 1
  : isFinite(value) || (Array.isArray(value) && value.length > 0 && value.every(isFinite));

/**
 * One refusal: a thing that does not fit into the channel, said so that a person can act on it.
 *
 * `where` names the layer and the property (`layers[3].picture.style.maskImage`), `size` is what it measures now,
 * `limit` is what the channel takes, and `fix` says what to do about it. The export refuses with these, and the
 * editor refuses to write with them — a picture that cannot be written is not written half-way. `unit` is what the
 * two are counted in (characters, unless said).
 */
export function refusal(where, property, size, limit, fix, unit) {
  return { where, property, size, limit, fix, ...(unit ? { unit } : {}) };
}

/** What a refusal says, in one line: where it is, how big it is, what the limit is and what to do. */
export function refusalText(one) {
  const unit = one.unit ?? 'characters';
  const size = typeof one.size === 'number' ? `${one.size} ${unit}` : String(one.size);
  const limit = typeof one.limit === 'number' ? `${one.limit} ${unit}` : String(one.limit);
  return `${one.where}: ${one.property} is ${size}, the document takes ${limit} — ${one.fix}.`;
}

/**
 * A picture entry's own limits: what one layer's picture may hold.
 *
 * The picture is the runtime's shape, so these are the runtime's own rules with the channel's capacity: a style value
 * may be long (a mask is an SVG of the words), the number of properties may be larger than the old channel's 24, and
 * the words may be longer than the old channel's 2000.
 */
function pictureRefusals(entry, where, out) {
  if (!isObject(entry)) {
    out.push(refusal(where, 'picture', 'not an object', 'an object', 'write the layer as a picture entry'));
    return;
  }
  /* a picture addresses an element: an entry without `at` is the clip's own (its fades), and a layer is not that */
  if (!isText(entry.at) || !entry.at || entry.at.length > 512) {
    out.push(refusal(where, 'picture.at', isText(entry.at) ? entry.at.length : typeof entry.at, 512,
      'the layer needs a CSS selector of at most 512 characters'));
  }
  if (entry.n !== undefined && !(Number.isInteger(entry.n) && entry.n > 0)) {
    out.push(refusal(where, 'picture.n', String(entry.n), 'a whole number from 1', 'the layer needs to say which match of the selector it is'));
  }
  if (entry.t !== undefined && !isPair(entry.t, isFinite)) {
    out.push(refusal(where, 'picture.t', typeof entry.t, '[x, y] in px', 'the layer\'s offset has to be two numbers'));
  }
  if (entry.s !== undefined && !isPositive(entry.s) && !isPair(entry.s, isPositive)) {
    out.push(refusal(where, 'picture.s', typeof entry.s, 'a multiplier above 0, or [x, y]', 'the layer\'s scale has to be above zero'));
  }
  if (entry.r !== undefined && !isFinite(entry.r)) {
    out.push(refusal(where, 'picture.r', typeof entry.r, 'a number of degrees', 'the layer\'s turn has to be a number'));
  }
  if (entry.lock !== undefined && typeof entry.lock !== 'boolean') {
    out.push(refusal(where, 'picture.lock', typeof entry.lock, 'true or false', 'the editor\'s lock is a switch'));
  }
  if (entry.style !== undefined) {
    if (!isObject(entry.style)) {
      out.push(refusal(where, 'picture.style', 'not an object', 'an object', 'the layer\'s CSS has to be a name → value map'));
    } else {
      const keys = Object.keys(entry.style);
      if (keys.length > GRAPHIC_SCENE_LIMITS.styleProps) {
        out.push(refusal(where, 'picture.style', keys.length, GRAPHIC_SCENE_LIMITS.styleProps,
          'the layer has more CSS properties than the document takes — take some of them off the layer'));
      }
      for (const key of keys) {
        const value = entry.style[key];
        if (!GRAPHIC_SCENE_STYLE_KEY.test(key)) {
          out.push(refusal(`${where}.style.${key}`, 'property name', key.length, 40,
            'a CSS property is written in camelCase (or as a custom property, --name)'));
          continue;
        }
        if (isText(value)) {
          if (value.length > GRAPHIC_SCENE_LIMITS.styleValue) {
            out.push(refusal(`${where}.style.${key}`, 'value', value.length, GRAPHIC_SCENE_LIMITS.styleValue,
              'this value is too long to be written — shorten the words it is drawn from, or use fewer rings'));
          }
        } else if (!isFinite(value)) {
          out.push(refusal(`${where}.style.${key}`, 'value', typeof value, 'text or a number', 'write the value as text or as a number'));
        }
      }
    }
  }
  if (entry.text !== undefined) {
    if (!isText(entry.text)) {
      out.push(refusal(where, 'picture.text', typeof entry.text, 'text', 'the layer\'s words have to be text'));
    } else if (entry.text.length > GRAPHIC_SCENE_LIMITS.text) {
      out.push(refusal(where, 'picture.text', entry.text.length, GRAPHIC_SCENE_LIMITS.text,
        'the layer\'s words are too long to be written — shorten them'));
    }
  }
  if (entry.src !== undefined) {
    /* the document gate's own rule for an override's `src` (film-doc.mjs `checkOverrideSrc`): a path inside the
       project or an https address, no edge space (a browser trims before it resolves) and no control character */
    const v = entry.src;
    const ok = isText(v) && v === v.trim() && !CONTROL.test(v)
      && v.length > 0 && v.length <= 512
      && (/^https:\/\//i.test(v) || (!ADDRESS_SCHEME.test(v) && !v.startsWith('/')));
    if (!ok) {
      out.push(refusal(where, 'picture.src', isText(v) ? v.length : typeof v, 512,
        'the layer\'s picture has to be a path inside the project or an https:// address'));
    }
  }
  if (entry.attrs !== undefined) {
    if (!isObject(entry.attrs)) {
      out.push(refusal(where, 'picture.attrs', 'not an object', 'an object', 'the layer\'s attributes have to be a name → value map'));
    } else {
      const keys = Object.keys(entry.attrs);
      if (keys.length > GRAPHIC_SCENE_LIMITS.attrs) {
        out.push(refusal(where, 'picture.attrs', keys.length, GRAPHIC_SCENE_LIMITS.attrs,
          'the layer has more attributes than the document takes'));
      }
      for (const key of keys) {
        const value = entry.attrs[key];
        if (RESERVED_ATTR(key) || !GRAPHIC_SCENE_ATTR_KEY.test(key)) {
          out.push(refusal(`${where}.attrs.${key}`, 'attribute name', key.length, 40,
            'only data-*, aria-*, class, alt, title and role may be written on an element'));
          continue;
        }
        if (value === null) continue;
        if (!isText(value)) {
          out.push(refusal(`${where}.attrs.${key}`, 'attribute value', typeof value, 'text or null', 'write the attribute as text, or null to take it off'));
        } else if (value !== value.trim() || CONTROL.test(value)) {
          out.push(refusal(`${where}.attrs.${key}`, 'attribute value', 'edge space or a control character', 'text with neither',
            'the attribute\'s text is written without a leading or trailing space and without control characters'));
        } else if (value.length > GRAPHIC_SCENE_LIMITS.attrValue) {
          out.push(refusal(`${where}.attrs.${key}`, 'attribute value', value.length, GRAPHIC_SCENE_LIMITS.attrValue,
            'the attribute\'s text is too long to be written — shorten it'));
        } else if (FORBIDDEN_PROTOCOL.test(value)) {
          out.push(refusal(`${where}.attrs.${key}`, 'attribute value', 'a script or data address', 'text that names nothing that runs',
            'javascript: and data: values are not written on an element'));
        }
      }
    }
  }
  if (entry.anim !== undefined) {
    if (!isObject(entry.anim)) {
      out.push(refusal(where, 'picture.anim', 'not an object', 'an object', 'the layer\'s animation has to be a map of channels'));
    } else {
      const channels = Object.keys(entry.anim);
      if (channels.length > GRAPHIC_SCENE_LIMITS.animChannels) {
        out.push(refusal(where, 'picture.anim', channels.length, GRAPHIC_SCENE_LIMITS.animChannels,
          'the layer has more animation channels than the document takes'));
      }
      for (const channel of channels) {
        const at = `${where}.anim.${channel}`;
        if (!GRAPHIC_SCENE_ANIM_CHANNELS.includes(channel)) {
          out.push(refusal(at, 'channel', channel.length, 20, 'use opacity, translate, scale or rotate'));
          continue;
        }
        const data = entry.anim[channel];
        if (!isObject(data)) {
          out.push(refusal(at, 'channel', typeof data, '{ keys: [[t, value], …], easing? }', 'the channel needs its key points'));
          continue;
        }
        const extra = Object.keys(data).filter((k) => k !== 'keys' && k !== 'easing');
        if (extra.length) {
          out.push(refusal(at, 'fields', extra.join(' · '), 'keys and easing', 'a channel takes its key points and the easing between them'));
        }
        if (data.easing !== undefined && !GRAPHIC_SCENE_ANIM_EASINGS.includes(data.easing)) {
          out.push(refusal(at, 'easing', String(data.easing), GRAPHIC_SCENE_ANIM_EASINGS.join(', '), 'use one of the four easings'));
        }
        if (!Array.isArray(data.keys)) {
          out.push(refusal(`${at}.keys`, 'keys', 'not a list', `2 to ${GRAPHIC_SCENE_LIMITS.animKeys} points`,
            'a channel needs its key points: [[t, value], …]'));
          continue;
        }
        if (data.keys.length > GRAPHIC_SCENE_LIMITS.animKeys) {
          out.push(refusal(`${at}.keys`, 'keys', data.keys.length, GRAPHIC_SCENE_LIMITS.animKeys,
            'the channel has more key points than the document takes'));
          continue;
        }
        if (data.keys.length < 2) {
          out.push(refusal(`${at}.keys`, 'keys', data.keys.length, '2 or more', 'a channel needs at least two key points'));
          continue;
        }
        let previous = -1;
        data.keys.forEach((key, index) => {
          const kt = `${at}.keys[${index}]`;
          if (!Array.isArray(key) || key.length !== 2) {
            out.push(refusal(kt, 'key', typeof key, '[t, value]', 'a key point is a time and a value'));
            return;
          }
          if (!isFinite(key[0]) || key[0] < 0) {
            out.push(refusal(kt, 't', typeof key[0], 'seconds, 0 or more', 'a key point\'s time is seconds from the clip\'s start'));
          } else if (key[0] < previous) {
            out.push(refusal(kt, 't', key[0], `at least ${previous}`, 'the key points go in non-decreasing order'));
          }
          if (isFinite(key[0])) previous = key[0];
          if (!validAnimValue(channel, key[1])) {
            out.push(refusal(kt, 'value', typeof key[1], channel === 'opacity' ? 'a number from 0 to 1' : 'a number or a list of numbers',
              channel === 'opacity' ? 'opacity is one number from 0 to 1' : 'this channel\'s value is a number, or a list of numbers'));
          }
        });
      }
    }
  }
}

/**
 * The scene read from its text: `{ version, layers, problems, refusals }`.
 *
 * **Only what the runtime needs is read here**: the version, and each layer's **picture** (the entries it paints).
 * The model — the look, the words, the responsive rules — is the editor's business and is read by
 * `studio/ui/src/lib/graphics/upgrade.ts`; the gate checks the channel's capacity, not the model's sense. What the
 * editor **would drop or rewrite** is refused here, though: a layer without an id, an address it cannot read, an
 * attribute or a CSS value of a kind it drops, a fill without a colour, words without content, a section whose own
 * `templateId` / `modelVersion` it could not read back, a field it does not hold — a section the gate takes is a
 * section the editor reads back whole.
 *
 * **Nothing is thrown**: a scene that does not read comes back as no scene, with what was wrong said. A document that
 * carries a broken scene is still a document that opens — the scene is simply not painted, and the gate has already
 * said what is wrong with it.
 *
 * `problems` says what is wrong in words (the gate's language); `refusals` says the same in parts (what the export
 * refuses with, and what the editor refuses to write). Each layer read keeps the place it has in the scene (`index`);
 * `whole` says that every layer of the scene was read.
 *
 * @param {string} text the scene's text, as it is written in the document
 */
export function readGraphicScene(text) {
  /** @type {{ version: number, layers: { id: string, index: number, picture: object }[], paint: object[] | null, whole: boolean, problems: string[], refusals: SceneRefusal[] }} */
  const out = { version: GRAPHIC_SCENE_VERSION, layers: [], paint: null, whole: false, problems: [], refusals: [] };
  if (!isText(text) || !text.trim()) return out;
  /* the scene as it is written down: bytes, not characters — words that are not ASCII take more than one byte each */
  const size = new TextEncoder().encode(text).length;
  if (size > GRAPHIC_SCENE_LIMITS.bytes) {
    out.problems.push(`the scene is ${size} bytes, the document takes ${GRAPHIC_SCENE_LIMITS.bytes}.`);
    out.refusals.push(refusal('the scene', 'size', size, GRAPHIC_SCENE_LIMITS.bytes,
      'the scene is too big to be written — fewer layers, or shorter words', 'bytes'));
    return out;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    out.problems.push('the scene does not read as JSON.');
    out.refusals.push(refusal('the scene', 'document', 'not JSON', 'a scene the document takes',
      'the scene has to be written by the editor that made it'));
    return out;
  }
  if (!isObject(raw)) {
    out.problems.push('the scene has to be an object: { "version": 2, "layers": [ … ] }.');
    out.refusals.push(refusal('the scene', 'document', 'not an object', 'a scene the document takes',
      'the scene has to be written by the editor that made it'));
    return out;
  }
  if (raw.version !== undefined && raw.version !== GRAPHIC_SCENE_VERSION) {
    out.problems.push(`the scene is version ${raw.version}, this document reads version ${GRAPHIC_SCENE_VERSION}.`);
    out.refusals.push(refusal('the scene', 'version', raw.version, GRAPHIC_SCENE_VERSION,
      'write the scene in the version this document reads'));
    return out;
  }
  /* the section's own fields, which the editor reads back as the scene it carries (`readSceneSection`): a field written
     that the editor would drop or rewrite is not taken — a section the gate takes is a section the editor reads back
     whole. `version` and `paint` are the channel's own (the editor does not read them, and the channel checks them
     itself); `modelVersion` and `templateId` are the editor's. A field that is not written (absent) is not a field;
     one written as `null` is written all the same, and comes back as something else — a `templateId` of `null` as no
     template id at all, a `modelVersion` of `null` as the current version — so it is not taken either. */
  const unknown = Object.keys(raw).filter((key) => !SECTION_KEYS.includes(key));
  if (unknown.length) {
    out.problems.push(`the scene: ${unknown.join(', ')} ${unknown.length > 1 ? 'are' : 'is'} not a field of a scene.`);
    out.refusals.push(refusal('the scene', unknown.join(' · '), 'not a field of a scene', SECTION_KEYS.join(', '), MODEL_FIX));
  }
  if (raw.modelVersion !== undefined && !isFinite(raw.modelVersion)) {
    refuseField(out, 'the scene', 'modelVersion', raw.modelVersion, 'a number');
  }
  if (raw.templateId !== undefined && !isNonEmpty(raw.templateId)) {
    refuseField(out, 'the scene', 'templateId', raw.templateId, 'a text that is not empty');
  }
  if (!Array.isArray(raw.layers)) refuseField(out, 'the scene', 'layers', raw.layers, 'a list of layers');
  const layers = Array.isArray(raw.layers) ? raw.layers : [];
  if (layers.length > GRAPHIC_SCENE_LIMITS.layers) {
    out.problems.push(`the scene has ${layers.length} layers, the document takes ${GRAPHIC_SCENE_LIMITS.layers}.`);
    out.refusals.push(refusal('the scene', 'layers', layers.length, GRAPHIC_SCENE_LIMITS.layers,
      'the scene has more layers than the document takes — take some of them off'));
    return out;
  }
  /* the order the clip's entries are painted in, as written (null: the scene does not say; the gate refuses that) */
  if (Array.isArray(raw.paint)) out.paint = raw.paint;
  layers.forEach((layer, index) => {
    const where = `layers[${index}]`;
    if (!isObject(layer)) {
      out.problems.push(`${where}: a layer has to be an object.`);
      out.refusals.push(refusal(where, 'layer', 'not an object', 'an object', 'write the layer as an object'));
      return;
    }
    /* the model's own identity, and what the editor reads back: a field written that the editor would drop or rewrite
       (a layer without an id as no layer, an attribute that is not text as no attribute, a fill without a colour as no
       fill) is not taken either — a section the gate takes is a section the editor reads back whole. The model's sense
       (what a look means, what the words say) is the editor's to read, and is not checked here. */
    const id = isText(layer.id) ? layer.id : where;
    if (!isText(layer.id) || !layer.id) {
      out.problems.push(`${where}: a layer needs an id, a text that is not empty.`);
      out.refusals.push(refusal(where, 'id', isText(layer.id) ? 'empty' : typeof layer.id, 'a text that is not empty',
        'every layer is named by its id'));
    }
    modelRefusals(layer, where, out);
    const held = [['attrs', (v) => isText(v) || v === null], ['extra', (v) => isText(v) || isFinite(v)]];
    for (const [field, holds] of held) {
      const value = layer[field];
      if (value === undefined || value === null) continue;
      if (!isObject(value)) {
        out.problems.push(`${where}.${field}: a name → value map.`);
        out.refusals.push(refusal(`${where}.${field}`, field, 'not an object', 'a name → value map',
          `the layer's ${field} are written as a name → value map`));
        continue;
      }
      const lost = Object.keys(value).filter((key) => !holds(value[key]));
      if (lost.length) {
        out.problems.push(`${where}.${field}: ${lost.join(', ')} ${lost.length > 1 ? 'are' : 'is'} not what the editor holds.`);
        out.refusals.push(refusal(`${where}.${field}`, lost.join(' · '), 'not what the editor holds',
          field === 'attrs' ? 'text, or null to take the attribute off' : 'text or a number',
          `the layer's ${field} are held as they are written`));
      }
    }
    const picture = layer.picture;
    if (picture === undefined) {
      out.problems.push(`${where}: the layer has no picture — nothing would be drawn for it.`);
      out.refusals.push(refusal(where, 'picture', 'nothing', 'a picture', 'the layer needs its picture, or it is not written'));
      return;
    }
    out.layers.push({ id, index, picture });
  });
  /* every layer of the scene was read: the paint order counts in the layers as they are written */
  out.whole = out.layers.length === layers.length;
  return out;
}

/* ── the model: what the editor reads back (studio/ui/src/lib/graphics/upgrade.ts readLayer) ──────────────
   A field written that the editor would drop or rewrite is refused here, so that **a section the gate takes is a
   section the editor reads back whole**. A field that is not written (absent, or null) is not a field: the editor
   writes the fields a layer has, and nothing for the ones it has not. What the model means is still the editor's to
   read — only what it cannot read back is refused. */
const LAYER_KEYS = ['id', 'target', 'type', 'name', 'visible', 'locked', 'transform', 'appearance', 'text', 'resource',
  'extra', 'styleRef', 'responsive', 'templateBindings', 'anim', 'attrs', 'picture'];
/* the section's own fields: `version` and `paint` are the channel's, `modelVersion` and `templateId` the editor's */
const SECTION_KEYS = ['version', 'modelVersion', 'templateId', 'layers', 'paint'];
const TARGET_FIELDS = {
  at: [isNonEmpty, 'a CSS selector'],
  n: [(v) => Number.isInteger(v) && v > 0, 'a whole number from 1'],
};
const APPEARANCE_FIELDS = {
  fill: [isObject, 'an object'],
  strokes: [Array.isArray, 'a list'],
  shadows: [Array.isArray, 'a list'],
  background: [isObject, 'an object'],
  textMask: [(v) => v === true, 'true'],
};
const FILL_FIELDS = {
  color: [isNonEmpty, 'a text that is not empty'],
  opacity: [isFinite, 'a number'],
};
const TEXT_FIELDS = {
  content: [isText, 'the words'],
  fontFamily: [isText, 'a text'],
  fontSize: [isFinite, 'a number'],
  fontWeight: [isFinite, 'a number'],
  letterSpacing: [isFinite, 'a number'],
  lineHeight: [isFinite, 'a number'],
  baselineShift: [isFinite, 'a number'],
  align: [isOneOf('left', 'center', 'right'), 'left, center or right'],
  vertical: [isBool, 'true or false'],
  wrap: [isOneOf('point', 'paragraph'), 'point or paragraph'],
  color: [isText, 'a text'],
};
const RESPONSIVE_FIELDS = {
  pinToLayerId: [isText, 'a text'],
  pinEdges: [(v) => Array.isArray(v) && v.every(isOneOf('top', 'right', 'bottom', 'left', 'center')), 'a list of top, right, bottom, left, center'],
  pinToClipTime: [isBool, 'true or false'],
  clipTimeMs: [isFinite, 'a number'],
};
const BINDING_FIELDS = {
  param: [isText, 'a text'],
  value: [(v) => isText(v) || isFinite(v) || isBool(v) || isNumberList(v), 'text, a number, true or false, or a list of numbers'],
};
const MODEL_FIX = 'write the model as the editor reads it back';

/** One field that is not what the editor reads it as: said in the gate's words and as a refusal. */
function refuseField(out, where, property, one, takes) {
  const now = one === undefined ? 'nothing' : one === null ? 'null' : whatItIs(one);
  out.problems.push(`${where}: ${property} is ${now}, the document takes ${takes}.`);
  out.refusals.push(refusal(where, property, now, takes, MODEL_FIX));
}

/**
 * One value of the model, field by field: every key written is a field the editor reads back, and is what the editor
 * reads it as. `required` names the keys a value of this kind cannot do without.
 * @param {{ problems: string[], refusals: SceneRefusal[] }} out
 * @param {string} where
 * @param {Record<string, unknown>} value
 * @param {Record<string, [(v: unknown) => boolean, string]>} fields
 * @param {string[]} required
 */
function modelFields(out, where, value, fields, required) {
  const unknown = Object.keys(value).filter((key) => !(key in fields));
  if (unknown.length) {
    out.problems.push(`${where}: ${unknown.join(', ')} ${unknown.length > 1 ? 'are' : 'is'} not a field the editor reads back.`);
    out.refusals.push(refusal(where, unknown.join(' · '), 'not a field the editor reads back', Object.keys(fields).join(', '), MODEL_FIX));
  }
  for (const [key, [holds, takes]] of Object.entries(fields)) {
    const one = value[key];
    if (one === undefined || one === null) {
      if (required.includes(key)) refuseField(out, where, key, one, takes);
      continue;
    }
    if (!holds(one)) refuseField(out, where, key, one, takes);
  }
}

/**
 * The model of one layer, field by field: what the editor reads back.
 * @param {Record<string, unknown>} layer
 * @param {string} where
 * @param {{ problems: string[], refusals: SceneRefusal[] }} out
 */
function modelRefusals(layer, where, out) {
  const unknown = Object.keys(layer).filter((key) => !LAYER_KEYS.includes(key));
  if (unknown.length) {
    out.problems.push(`${where}: ${unknown.join(', ')} ${unknown.length > 1 ? 'are' : 'is'} not a field the editor reads back.`);
    out.refusals.push(refusal(where, unknown.join(' · '), 'not a field the editor reads back', LAYER_KEYS.join(', '), MODEL_FIX));
  }
  for (const [key, holds, takes] of [
    ['type', isOneOf('text', 'shape', 'image', 'group'), 'text, shape, image or group'],
    ['name', isNonEmpty, 'a text that is not empty'],
    ['visible', isBool, 'true or false'],
    ['locked', isBool, 'true or false'],
    ['transform', isObject, 'an object'],
    ['anim', isObject, 'an object'],
    ['resource', isNonEmpty, 'a text that is not empty'],
    ['styleRef', isNonEmpty, 'a text that is not empty'],
  ]) {
    const one = layer[key];
    if (one === undefined || one === null) continue;
    if (!holds(one)) refuseField(out, where, key, one, takes);
  }
  for (const key of ['target', 'appearance', 'text', 'responsive']) {
    const one = layer[key];
    if (one === undefined || one === null) continue;
    if (!isObject(one)) { refuseField(out, `${where}.${key}`, key, one, 'an object'); continue; }
    if (key === 'target') modelFields(out, `${where}.target`, one, TARGET_FIELDS, ['at']);
    if (key === 'text') modelFields(out, `${where}.text`, one, TEXT_FIELDS, ['content']);
    if (key === 'responsive') modelFields(out, `${where}.responsive`, one, RESPONSIVE_FIELDS, []);
    if (key === 'appearance') {
      modelFields(out, `${where}.appearance`, one, APPEARANCE_FIELDS, []);
      for (const part of ['fill', 'background']) {
        const value = one[part];
        if (isObject(value)) modelFields(out, `${where}.appearance.${part}`, value, FILL_FIELDS, ['color']);
      }
      for (const part of ['strokes', 'shadows']) {
        const list = one[part];
        if (!Array.isArray(list)) continue;
        list.forEach((entry, at) => {
          if (!isObject(entry)) refuseField(out, `${where}.appearance.${part}[${at}]`, part, entry, 'an object');
        });
      }
    }
  }
  const bindings = layer.templateBindings;
  if (bindings === undefined || bindings === null) return;
  if (!Array.isArray(bindings)) { refuseField(out, `${where}.templateBindings`, 'templateBindings', bindings, 'a list'); return; }
  bindings.forEach((entry, at) => {
    if (!isObject(entry)) { refuseField(out, `${where}.templateBindings[${at}]`, 'binding', entry, 'an object'); return; }
    modelFields(out, `${where}.templateBindings[${at}]`, entry, BINDING_FIELDS, ['param']);
  });
}

/**
 * The picture of a scene, as the runtime paints it: one entry per layer, in the scene's order.
 *
 * **The order is the scene's** — the panel's order is the one way a person says which layer lies on top, and the
 * runtime paints the entries in the order they stand in (the later one wins on an element two of them name).
 *
 * @param {{ layers: { id: string, picture: object }[] }} scene
 */
export function graphicScenePicture(scene) {
  if (!scene || !Array.isArray(scene?.layers)) return [];
  return scene.layers.map((layer) => layer.picture).filter((picture) => picture != null);
}

/**
 * Everything in a scene that does not fit into the channel, said so that a person can act on it.
 *
 * **This is the export's refusal and the editor's refusal**: a scene that cannot be written whole is not written
 * half-way (the old channel's way — "the first 200 layers are written, the rest are not, here is a note" — is what
 * the M4 QA rounds kept calling a silent loss).
 *
 * **Everything that does not fit is said at once**: what is wrong with one picture is said even when another layer
 * is wrong, and the paint order is checked when the layers were all read. A person is met by one list to act on, not
 * by the next thing after fixing the first.
 *
 * `own` is the clip's own `overrides` list, when the caller has it (the gate does): the paint order is then checked
 * against it too — every entry of the list that names an element has to be painted, once.
 *
 * @param {string} text the scene's text
 * @param {unknown[] | undefined} [own] the clip's own `overrides` list
 */
export function sceneRefusals(text, own) {
  const read = readGraphicScene(text);
  const out = [...read.refusals];
  /* everything that does not fit is said at once — a person changes one thing, writes again, and is not met by the
     next: what is wrong with a picture is said even when another layer is wrong */
  read.layers.forEach((layer) => {
    pictureRefusals(layer.picture, `layers[${layer.index}] (${layer.id})`, out);
  });
  /* the paint order counts in the layers as they are written: it is checked when every one of them was read */
  if (read.whole) paintRefusals(read, Array.isArray(own) ? own : null, out);
  return out;
}

/**
 * What the scene's `paint` has to say, checked against the scene's layers and — when the caller gives it — against
 * the clip's own list.
 *
 * **The order is part of the channel.** The runtime paints the entries in the order they stand in (the later one wins
 * on an element two of them name), so a scene that did not say where its layers stand among the clip's other entries
 * would be painted in an order nobody chose. The old channel's answer to two entries naming one element was "the last
 * one wins, and nobody is told" — that is the M4 defect this closes: here every layer is painted once, every element
 * entry of the clip's list is painted once, and anything else is refused.
 */
function paintRefusals(read, own, out) {
  const paint = read.paint;
  if (!paint) {
    out.push(refusal('the scene', 'paint', 'nothing', 'a list of { "layer": i } and { "keep": k } items',
      'the scene has to say in which order its layers and the clip\'s own entries are painted'));
    return;
  }
  const paintedLayers = new Set();
  const paintedKept = new Set();
  paint.forEach((item, index) => {
    const where = `paint[${index}]`;
    if (!isObject(item)) {
      out.push(refusal(where, 'item', typeof item, '{ "layer": i } or { "keep": k }',
        'an item of the paint order names one layer, or one entry of the clip\'s list'));
      return;
    }
    const keys = Object.keys(item);
    if (keys.length !== 1 || (keys[0] !== 'layer' && keys[0] !== 'keep')) {
      out.push(refusal(where, 'item', keys.join(' · ') || 'nothing', '{ "layer": i } or { "keep": k }',
        'an item of the paint order is one of the two, and nothing else'));
      return;
    }
    const value = item[keys[0]];
    if (!Number.isInteger(value) || value < 0) {
      out.push(refusal(where, keys[0], String(value), 'a whole number from 0', 'the paint order counts from 0'));
      return;
    }
    if (keys[0] === 'layer') {
      if (value >= read.layers.length) {
        out.push(refusal(where, 'layer', value, `0 to ${Math.max(0, read.layers.length - 1)}`, 'the scene has no layer at that place'));
        return;
      }
      if (paintedLayers.has(value)) {
        out.push(refusal(where, 'layer', value, 'painted once', 'a layer is painted once'));
        return;
      }
      paintedLayers.add(value);
      return;
    }
    if (!own) return;
    if (value >= own.length) {
      out.push(refusal(where, 'keep', value, `0 to ${Math.max(0, own.length - 1)}`, 'the clip\'s list has no entry at that place'));
      return;
    }
    if (paintedKept.has(value)) {
      out.push(refusal(where, 'keep', value, 'painted once', 'an entry of the clip\'s list is painted once'));
      return;
    }
    paintedKept.add(value);
  });
  read.layers.forEach((layer, index) => {
    if (!paintedLayers.has(index)) {
      out.push(refusal(`layers[${index}] (${layer.id})`, 'paint', 'not painted', 'painted once',
        'every layer of the scene is in the paint order'));
    }
  });
  if (!own) return;
  own.forEach((entry, index) => {
    /* the clip's own entry (its fades) paints nothing: it may stand in the order or not */
    if (isObject(entry) && entry.at !== undefined && !paintedKept.has(index)) {
      out.push(refusal(`the clip's overrides[${index}]`, 'paint', 'not painted', 'painted once',
        'every entry of the clip\'s list that names an element is in the scene\'s paint order'));
    }
  });
}

/**
 * The list the runtime paints: the clip's own entries and the scene's pictures, in the order the scene says.
 *
 * **One function builds the order**, for the engine, the thumbnails and the editor's own tests, so the three cannot
 * drift. An item is `{ layer: i }` (the picture of the scene's layer i) or `{ keep: k }` (the k-th entry of the clip's
 * own `overrides` list, as the document holds it).
 *
 * A clip without a scene is painted exactly as it was: the list it holds, untouched. A scene that does not say its
 * order (which the gate refuses) is painted after the clip's own entries; a `keep` that points at an entry the list
 * does not have is left out — the gate has already refused such a document, so this only keeps the runtime safe.
 *
 * @param {{ layers: { id: string, picture: object }[], paint?: object[] | null } | null | undefined} scene
 * @param {unknown[]} [own] the clip's own `overrides` list
 */
export function graphicSceneList(scene, own = []) {
  const list = Array.isArray(own) ? own : [];
  if (!scene || !Array.isArray(scene.layers) || !scene.layers.length) return [...list];
  const paint = Array.isArray(scene.paint) ? scene.paint : null;
  if (!paint) return [...list, ...graphicScenePicture(scene)];
  const out = [];
  for (const item of paint) {
    if (!isObject(item)) continue;
    if (Number.isInteger(item.layer)) {
      const layer = scene.layers[item.layer];
      if (layer && layer.picture != null) out.push(layer.picture);
      continue;
    }
    if (Number.isInteger(item.keep) && item.keep >= 0 && item.keep < list.length) out.push(list[item.keep]);
  }
  return out;
}

/**
 * The scene of a clip, from the clip's attributes: `{ scene, problems }`.
 *
 * The scene is null when the clip carries none — **an old document carries none, and is read exactly as it was**.
 *
 * @param {Record<string, unknown> | undefined} attrs the clip's attributes
 */
export function readGraphicSceneAttr(attrs) {
  const raw = attrs ? attrs[GRAPHIC_SCENE_ATTR] : undefined;
  if (raw === undefined) return { scene: null, problems: [] };
  if (!isText(raw)) return { scene: null, problems: ['the scene attribute is not text.'] };
  const read = readGraphicScene(raw);
  return { scene: read.layers.length ? read : null, problems: read.problems };
}

/**
 * The attributes a clip carries its scene by: the scene's text, under its own name.
 *
 * @param {string} text the scene's text
 */
export function graphicSceneAttr(text) {
  return { [GRAPHIC_SCENE_ATTR]: text };
}
