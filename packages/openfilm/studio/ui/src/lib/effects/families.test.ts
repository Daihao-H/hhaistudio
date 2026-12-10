/**
 * M5-6 — the effect families, their templates and the first batch, checked against the real registry and composer.
 *
 * The milestone's rule (`TR-M5-6.1`) asks for four things per delivered effect: a category, a preview, an export (or a
 * note) and a test. The tests here pin the first two at the source (the part builders and the composer), the third
 * through the registered `cssBaked` adapter, and the last by exercising every parameter's clamp and neutral endpoint.
 * The family plan itself is pinned too: a family cannot claim a shipped effect that is not registered, and a backlog
 * id cannot quietly become a registered card without this file going red.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { EFFECT_IDS } from './defaults.ts';
import { effectDefOf, effectRegistry } from './registry.ts';
import { composeFxCss } from './preview-css.ts';
import {
  FAMILY_BACKLOG, FAMILY_FILTER_IDS, FAMILY_IDS, FAMILY_TEMPLATES,
  duotonePart, grainPart, lightLeakPart, negatePart, posterizePart, ripplePart, scanlinesPart,
  type BacklogReason,
} from './families.ts';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';
import type { EffectParamValue } from './model.ts';

const SHIPPED = [
  EFFECT_IDS.ripple, EFFECT_IDS.grain, EFFECT_IDS.scanlines, EFFECT_IDS.lightLeak,
  EFFECT_IDS.posterize, EFFECT_IDS.duotone, EFFECT_IDS.negate,
];

const REASONS: readonly BacklogReason[] = [
  'needs-transform-channel', 'needs-frame-history', 'needs-radial-displacement-map',
  'duplicate-mechanism', 'deferred-visual-review',
];

const partText = (part: { name: string; args: string } | null): string => {
  assert.ok(part, 'a part is expected');
  return `${part.name}(${part.args})`;
};

const compose = (effectId: string, params: Record<string, EffectParamValue>): string | null =>
  composeFxCss(
    { effects: [{ id: 'family', effectId, params, enabled: true }] },
    { css: '', read: () => undefined, kind: 'video' },
  ).filter;

/* ── the plan: families, templates, shipped list and backlog ── */

test('every family has exactly one template, and its shipped effects match the registry', () => {
  assert.deepEqual(FAMILY_TEMPLATES.map((one) => one.family), [...FAMILY_IDS]);
  for (const template of FAMILY_TEMPLATES) {
    assert.ok(template.note.trim().length > 0, `${template.family} explains its template`);
    if (template.adapter === 'none') {
      assert.deepEqual(template.shipped, [], `${template.family} ships nothing without an adapter`);
      continue;
    }
    assert.ok(template.shipped.length > 0, `${template.family} ships at least one effect`);
    for (const id of template.shipped) {
      const def = effectDefOf(id);
      assert.ok(def, `${id} is registered`);
      assert.equal(def.category, template.family, `${id} sits in its own family`);
      assert.equal(def.export.supported, true, `${id} reaches the export`);
    }
  }
  /* the first batch is exactly the seven approved effects, no more */
  const shipped = FAMILY_TEMPLATES.flatMap((template) => [...template.shipped]).sort();
  assert.deepEqual(shipped, [...SHIPPED].sort());
});

test('the backlog names the rest, keeps its reasons, and never overlaps a shipped card', () => {
  const ids = FAMILY_BACKLOG.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, 'backlog ids are unique');
  for (const entry of FAMILY_BACKLOG) {
    assert.ok(FAMILY_IDS.includes(entry.family), `${entry.id} has a family`);
    assert.ok(REASONS.includes(entry.reason), `${entry.id} has a known reason`);
    assert.equal(effectDefOf(entry.id), undefined, `${entry.id} is not registered`);
    assert.equal(FAMILY_BACKLOG.some((other) => other.id === entry.id && other !== entry), false);
  }
  /* the two templates-only families are exactly the ones the milestone deferred */
  for (const family of ['perspective', 'temporal'] as const) {
    assert.deepEqual(FAMILY_TEMPLATES.find((one) => one.family === family)?.shipped, []);
    assert.ok(FAMILY_BACKLOG.some((entry) => entry.family === family), `${family} keeps a backlog`);
  }
});

/* ── the parts: neutral endpoints, clamps and determinism ── */

test('ripple displaces, clamps its amount and is deterministic for one seed', () => {
  assert.equal(ripplePart({ amount: 0 }), null, 'zero is the untouched picture');
  const part = ripplePart({ amount: 10, wavelength: 24, seed: 7 });
  const text = partText(part);
  assert.match(text, /feDisplacementMap/, 'a displacement map is the mechanism');
  assert.match(text, /baseFrequency='0\.0417'/, 'the wavelength becomes a frequency');
  assert.match(text, /seed='7'/, 'the seed is carried');
  assert.equal(partText(ripplePart({ amount: 10, wavelength: 24, seed: 7 })), text, 'same numbers, same part');
  assert.notEqual(partText(ripplePart({ amount: 10, wavelength: 24, seed: 8 })), text, 'a new seed repaints');
  assert.match(partText(ripplePart({ amount: 999 })), /scale='40'/, 'the amount clamps to its maximum');
});

test('grain paints seeded noise and fades out at zero', () => {
  assert.equal(grainPart({ amount: 0 }), null);
  const text = partText(grainPart({ amount: 35, size: 1, seed: 3 }));
  assert.match(text, /fractalNoise/);
  assert.match(text, /feBlend[^/]*mode='overlay'/);
  assert.match(partText(grainPart({ amount: 35, size: 0.5 })), /baseFrequency='1\.8'/, 'a smaller grain is a higher frequency');
  assert.match(partText(grainPart({ amount: 35, size: 99 })), /baseFrequency='0\.225'/, 'the size clamps to 4 px');
});

test('scanlines tile one line per spacing, horizontally or vertically', () => {
  assert.equal(scanlinesPart({ opacity: 0 }), null);
  const horizontal = partText(scanlinesPart({ spacing: 6, opacity: 40, direction: 'horizontal' }));
  assert.match(horizontal, /feTile/);
  assert.match(horizontal, /height='6'/, 'the tile is one spacing tall');
  assert.match(horizontal, /fill-opacity='0\.4'/);
  const vertical = partText(scanlinesPart({ spacing: 6, opacity: 40, direction: 'vertical' }));
  assert.match(vertical, /width='6'/, 'the tile is one spacing wide');
  assert.match(partText(scanlinesPart({ spacing: 999 })), /height='24'/, 'the spacing clamps');
});

test('posterize writes one discrete table per channel, clamped to 2–32 levels', () => {
  const text = partText(posterizePart({ levels: 4 }));
  assert.equal((text.match(/type='discrete'/g) ?? []).length, 3, 'one table per channel');
  assert.match(text, /tableValues='0 0\.3333 0\.6667 1'/);
  assert.match(partText(posterizePart({ levels: 1 })), /tableValues='0 1'/, 'below range becomes 2 levels');
  const many = partText(posterizePart({ levels: 99 }));
  assert.equal((many.match(/0\.\d+/g) ?? []).length >= 3, true);
  assert.match(many, /tableValues='0 0\.0323/, 'above range becomes 32 levels');
});

test('duotone maps luminance between the two colours and mixes by amount', () => {
  assert.equal(duotonePart({ amount: 0 }), null);
  const text = partText(duotonePart({ shadowColor: '#000000', highlightColor: '#ffffff', amount: 100 }));
  assert.match(text, /feColorMatrix[^/]*0\.2126 0\.7152 0\.0722/);
  assert.match(text, /k2='1' k3='0'/, 'full strength keeps the mapping');
  const half = partText(duotonePart({ shadowColor: '#000000', highlightColor: '#ffffff', amount: 50 }));
  assert.match(half, /k2='0\.5' k3='0\.5'/, 'half strength mixes it back');
  assert.match(partText(duotonePart({ amount: 100, shadowColor: 'not-a-colour' })), /intercept='0\.1059'/, 'an invalid colour falls back');
});

test('light leak screens a radial glow that fills the clip box', () => {
  assert.equal(lightLeakPart({ amount: 0 }), null);
  const text = partText(lightLeakPart({ x: 85, y: 15, size: 60, amount: 45, color: '#ff8a3d' }));
  assert.match(text, /radialGradient/);
  assert.match(text, /xlink:href='%23lr'|xlink:href='#lr'/, 'the gradient is an element reference');
  assert.match(text, /primitiveUnits='objectBoundingBox'/, 'the glow stretches to any size');
  assert.match(text, /mode='screen'/);
  assert.match(text, /stop-opacity='0\.45'/);
  assert.match(partText(lightLeakPart({ x: -5, y: 200, size: 500 })), /cx='0%25' cy='100%25' r='150%25'/, 'position and size clamp');
});

test('negate is the one CSS filter function, clamped to 0–1', () => {
  assert.equal(negatePart({ amount: 0 }), null);
  assert.deepEqual(negatePart({ amount: 100 }), { name: 'invert', args: '1' });
  assert.equal(partText(negatePart({ amount: 50 })), 'invert(0.5)');
  assert.equal(partText(negatePart({ amount: 500 })), 'invert(1)');
});

/* ── the pipeline: each card reaches the composed CSS an export bakes ── */

test('every shipped effect paints at its defaults, and a disabled card paints nothing', () => {
  const marker: Record<string, RegExp> = {
    [EFFECT_IDS.ripple]: /data:image\/svg\+xml/,
    [EFFECT_IDS.grain]: /data:image\/svg\+xml/,
    [EFFECT_IDS.scanlines]: /data:image\/svg\+xml/,
    [EFFECT_IDS.lightLeak]: /data:image\/svg\+xml/,
    [EFFECT_IDS.posterize]: /data:image\/svg\+xml/,
    [EFFECT_IDS.duotone]: /data:image\/svg\+xml/,
    [EFFECT_IDS.negate]: /invert\(1\)/,
  };
  for (const id of SHIPPED) {
    const def = effectDefOf(id);
    assert.ok(def, `${id} is registered`);
    const filter = compose(id, {});
    assert.ok(filter, `${id} paints at its defaults`);
    assert.match(filter, marker[id]!);
    const disabled = composeFxCss(
      { effects: [{ id: 'family', effectId: id, params: {}, enabled: false }] },
      { css: '', read: () => undefined, kind: 'video' },
    );
    assert.equal(disabled.changed, false, `${id} paints nothing when disabled`);
  }
});

test('the catalogue reports the new families and their counts', () => {
  const counts: Record<string, number> = {};
  for (const def of effectRegistry.values()) {
    if (def.fixed) continue;
    counts[def.category] = (counts[def.category] ?? 0) + 1;
  }
  assert.deepEqual(
    ['distort', 'generate', 'stylize', 'temporal'].map((family) => counts[family] ?? 0),
    [1, 3, 3, 0],
    'the first batch lands in three families and leaves temporal empty',
  );
});

/* ── the words: five locales, no placeholders ── */

/**
 * The other four tables are partial overrides (the app merges them over English), so this test reads the raw tables and
 * asks only for the words M5-6 itself adds. Each of the five must carry them: a missing translation cannot hide behind
 * the English fallback.
 */
const LOCALES: Record<string, unknown>[] = [
  en as unknown as Record<string, unknown>, zhCN as unknown as Record<string, unknown>,
  ja as unknown as Record<string, unknown>, ko as unknown as Record<string, unknown>,
  es as unknown as Record<string, unknown>,
];

const resolve = (dict: Record<string, unknown>, key: string): unknown =>
  key.split('.').reduce<unknown>((node, part) =>
    node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined, dict);

const placeholders = (text: string): string[] => [...text.matchAll(/\{\w+\}/g)].map((match) => match[0]);

test('every shipped effect and family is translated in all five locales, with no placeholders', () => {
  const keys: string[] = [];
  for (const id of SHIPPED) {
    keys.push(`effects.${id}.title`, `effects.${id}.description`);
  }
  for (const family of ['distort', 'stylize', 'temporal'] as const) keys.push(`effects.category.${family}`);
  for (const key of ['wavelength', 'seed', 'spacing', 'direction', 'levels', 'shadowColor', 'highlightColor']) {
    keys.push(`effects.param.${key}`);
  }
  keys.push('effects.direction.horizontal', 'effects.direction.vertical');
  for (const dict of LOCALES) {
    for (const key of keys) {
      const value = resolve(dict, key);
      assert.equal(typeof value, 'string', `${key} resolves`);
      const text = String(value).trim();
      assert.ok(text.length > 0, `${key} is not empty`);
      assert.deepEqual(placeholders(text), [], `${key} has no placeholder`);
    }
  }
});
