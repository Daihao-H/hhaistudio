import { test } from 'node:test';
import assert from 'node:assert/strict';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { zhCN } from '../i18n/zh-CN.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';

const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();

/**
 * `Words` is a `Deep` (all-optional) shape, so the compiled type does not promise any leaf exists. Pin the few leaves
 * these checks read with a local, required slice — that is what the English source actually defines.
 */
type Slice = {
  exportCenter: { nleHintDraft: string };
  scopes: { compare: { open: string; label: string; before: string; after: string; beforeNote: string } };
  effects: {
    color: {
      whiteBalance: { pick: string; note: string; unsupported: string };
      autoFix: { disabled: string };
      mappingNote: string;
      curves: {
        title: string; description: string; icon: string; approxNote: string;
        channel: { rgb: string; r: string; g: string; b: string };
        points: string; linear: string;
      };
      hsl: {
        title: string; description: string; mappingNote: string;
        pickAdd: string; pickSubtract: string; pickNote: string; pickUnsupported: string;
        maskLabel: string; maskNote: string; denoisePreviewNote: string;
      };
      hslSecondaryMappingNote: string;
      lookMappingNote: string;
    };
    look: {
      creative: {
        title: string; description: string; icon: string; vibranceNote: string;
        presetLabel: string; noPreset: string;
      };
    };
    perspective: {
      vignette: { note: string };
      vignetteMappingNote: string;
    };
    param: {
      master: string; red: string; green: string; blue: string;
      hueCenter: string; hueWidth: string; hueSoft: string;
      satMin: string; satMax: string; satSoft: string;
      shiftHue: string; shiftSat: string;
      lMin: string; lMax: string; lSoft: string;
      denoiseLuma: string; denoiseChroma: string;
      lookVibrance: string; lookFade: string; lookShadowTint: string; lookHighlightTint: string;
      feather: string; centerX: string; centerY: string; roundness: string; centerHighlight: string;
    };
  };
};
const slice = (words: unknown): Slice => words as Slice;

test('the Spanish editing-export hint names the app as often as the English one', () => {
  assert.deepEqual(placeholders(slice(es).exportCenter.nleHintDraft), placeholders(slice(en).exportCenter.nleHintDraft));
});

/**
 * M3-1's new strings are plain sentences with no interpolation. Every locale must translate them with the same
 * (empty) set of placeholders, so a later contributor cannot silently add a token one language forgets.
 */
test('M3-1 white-balance and auto-colour strings carry no placeholders in any locale', () => {
  const locales = { en, es, zhCN, ja, ko };
  const keys = ['pick', 'note', 'unsupported'] as const;
  for (const words of Object.values(locales)) {
    const s = slice(words);
    /* every locale has translated the new group, and none of the sentences interpolates a value */
    for (const key of keys) {
      const text = s.effects.color.whiteBalance[key];
      assert.equal(typeof text, 'string', `${key} translated`);
      assert.deepEqual(placeholders(text), [], `${key} has no placeholders`);
    }
    assert.deepEqual(placeholders(s.effects.color.autoFix.disabled), []);
    assert.deepEqual(placeholders(s.effects.color.mappingNote), []);
  }
});

/**
 * M3-3's curve strings are prose except `points`, which interpolates a control-point count. Each of the five locales
 * must have translated every leaf, and only `points` may (and must) carry the single `{count}` token.
 */
test('M3-3 curve strings are translated in every locale, with only points interpolating a count', () => {
  const locales = { en, es, zhCN, ja, ko };
  for (const words of Object.values(locales)) {
    const s = slice(words);
    const curves = s.effects.color.curves;
    for (const key of ['title', 'description', 'icon', 'approxNote', 'linear'] as const) {
      assert.equal(typeof curves[key], 'string', `curves.${key} translated`);
      assert.deepEqual(placeholders(curves[key]), [], `curves.${key} has no placeholders`);
    }
    for (const ch of ['rgb', 'r', 'g', 'b'] as const) {
      assert.equal(typeof curves.channel[ch], 'string', `curves.channel.${ch} translated`);
    }
    assert.deepEqual(placeholders(curves.points), ['{count}'], 'points names the count');
    /* the caveat says the preview is approximate and the export bakes the same CSS, in every locale */
    assert.match(curves.approxNote, /CSS/i, 'approxNote mentions the CSS');
    for (const key of ['master', 'red', 'green', 'blue'] as const) {
      assert.equal(typeof s.effects.param[key], 'string', `param.${key} translated`);
    }
  }
});

/**
 * M3-4's HSL strings are plain sentences. Every locale must carry the effect group and all eight new parameter names,
 * and the caveat must name both the six ffmpeg buckets and the HSL hue convention in every language.
 */
test('M3-4 HSL strings are translated in every locale, with no placeholders', () => {
  const locales = { en, es, zhCN, ja, ko };
  for (const words of Object.values(locales)) {
    const s = slice(words);
    const hsl = s.effects.color.hsl;
    for (const key of ['title', 'description', 'mappingNote'] as const) {
      assert.equal(typeof hsl[key], 'string', `hsl.${key} translated`);
      assert.deepEqual(placeholders(hsl[key]), [], `hsl.${key} has no placeholders`);
    }
    /* the caveat is honest about both approximations and names the colour space */
    assert.match(hsl.mappingNote, /6|six|seis|六|6つ|여섯/i, 'names the six ffmpeg buckets');
    assert.match(hsl.mappingNote, /HSL hue/i, 'names the HSL hue colour space');
    assert.match(hsl.mappingNote, /CSS/i, 'says the export bakes the same CSS');
    for (const key of ['hueCenter', 'hueWidth', 'hueSoft', 'satMin', 'satMax', 'satSoft', 'shiftHue', 'shiftSat'] as const) {
      assert.equal(typeof s.effects.param[key], 'string', `param.${key} translated`);
      assert.deepEqual(placeholders(s.effects.param[key]), [], `param.${key} has no placeholders`);
    }
  }
});

/**
 * M3-5 adds the L-band and denoise parameter names, the picker/mask UI words and a second export note. Every locale
 * must carry all of them; the notes must stay honest about the CSS-baked preview and name the two export limits.
 */
test('M3-5 secondary-selection strings are translated in every locale, with no placeholders', () => {
  const locales = { en, es, zhCN, ja, ko };
  for (const words of Object.values(locales)) {
    const s = slice(words);
    const hsl = s.effects.color.hsl;
    for (const key of [
      'pickAdd', 'pickSubtract', 'pickNote', 'pickUnsupported', 'maskLabel', 'maskNote', 'denoisePreviewNote',
    ] as const) {
      assert.equal(typeof hsl[key], 'string', `hsl.${key} translated`);
      assert.deepEqual(placeholders(hsl[key]), [], `hsl.${key} has no placeholders`);
    }
    assert.match(hsl.denoisePreviewNote, /CSS/i, 'the denoise note names the CSS-baked preview');
    assert.match(s.effects.color.hslSecondaryMappingNote, /CSS/i, 'the export note names the CSS bake');
    for (const key of ['lMin', 'lMax', 'lSoft', 'denoiseLuma', 'denoiseChroma'] as const) {
      assert.equal(typeof s.effects.param[key], 'string', `param.${key} translated`);
      assert.deepEqual(placeholders(s.effects.param[key]), [], `param.${key} has no placeholders`);
    }
  }
});

/**
 * M3-6 adds the creative look: its own group of strings, four new parameter names and a second export note. Every
 * locale must carry all of them, the caveat must stay honest about the approximation, and none of the sentences may
 * interpolate a value.
 */
test('M3-6 creative-look strings are translated in every locale, with no placeholders', () => {
  const locales = { en, es, zhCN, ja, ko };
  for (const words of Object.values(locales)) {
    const s = slice(words);
    const creative = s.effects.look.creative;
    for (const key of ['title', 'description', 'icon', 'vibranceNote', 'presetLabel', 'noPreset'] as const) {
      assert.equal(typeof creative[key], 'string', `look.creative.${key} translated`);
      assert.deepEqual(placeholders(creative[key]), [], `look.creative.${key} has no placeholders`);
    }
    /* the caveat says the vibrance is an approximation, and the export note names the CSS bake */
    assert.match(creative.vibranceNote, /SVG/i, 'the vibrance caveat names the SVG limit');
    assert.match(s.effects.color.lookMappingNote, /CSS/i, 'the export note names the CSS bake');
    for (const key of ['lookVibrance', 'lookFade', 'lookShadowTint', 'lookHighlightTint'] as const) {
      assert.equal(typeof s.effects.param[key], 'string', `param.${key} translated`);
      assert.deepEqual(placeholders(s.effects.param[key]), [], `param.${key} has no placeholders`);
    }
  }
});

/**
 * M3-7 adds the parametric vignette's own strings: the four new parameter names (the fifth, the feather, already
 * existed in en/zh-CN for the cut-out and is new in es/ja/ko), the card's note about the two channels the parameters
 * ride on, and the export plan's note about the two values ffmpeg cannot express. Every locale must carry all of them,
 * and both notes must stay honest about the CSS-baked export.
 */
test('M3-7 vignette strings are translated in every locale, with no placeholders', () => {
  const locales = { en, es, zhCN, ja, ko };
  for (const words of Object.values(locales)) {
    const s = slice(words);
    for (const key of ['centerX', 'centerY', 'roundness', 'centerHighlight', 'feather'] as const) {
      assert.equal(typeof s.effects.param[key], 'string', `param.${key} translated`);
      assert.deepEqual(placeholders(s.effects.param[key]), [], `param.${key} has no placeholders`);
    }
    /* the card says out loud which channel each parameter rides on */
    assert.equal(typeof s.effects.perspective.vignette.note, 'string', 'the vignette note is translated');
    assert.deepEqual(placeholders(s.effects.perspective.vignette.note), [], 'the vignette note has no placeholders');
    assert.match(s.effects.perspective.vignette.note, /CSS/i, 'the card note names the CSS filter');
    /* and the export plan says what its string cannot carry */
    assert.equal(typeof s.effects.perspective.vignetteMappingNote, 'string', 'the export note is translated');
    assert.deepEqual(placeholders(s.effects.perspective.vignetteMappingNote), [], 'the export note has no placeholders');
    assert.match(s.effects.perspective.vignetteMappingNote, /CSS/i, 'the export note names the CSS bake');
  }
});

/**
 * M3-8 adds the before/after comparison's own words. Every locale must carry all five leaves with no interpolation, and
 * the note must say out loud that the "before" side writes nothing.
 */
test('M3-8 comparison strings are translated in every locale, with no placeholders', () => {
  const locales = { en, es, zhCN, ja, ko };
  for (const words of Object.values(locales)) {
    const compare = slice(words).scopes.compare;
    for (const key of ['open', 'label', 'before', 'after', 'beforeNote'] as const) {
      assert.equal(typeof compare[key], 'string', `scopes.compare.${key} translated`);
      assert.deepEqual(placeholders(compare[key]), [], `scopes.compare.${key} has no placeholders`);
    }
    assert.notEqual(compare.before, compare.after, 'the two sides are named apart');
    assert.match(compare.beforeNote, /nothing|no|nada|不|なし|ません|않/i, 'the note says the before side writes nothing');
  }
});
