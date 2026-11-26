import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';
import { canAddEffectTo } from './catalog.ts';
import { fxPatchOf } from './export-css.ts';
import { exportCapabilityOf } from './export-map.ts';
import { effectDefOf } from './registry.ts';
import { chainToField } from './serialize.ts';
import { composeFxCss } from './preview-css.ts';
import { colorKeyFilter, colorKeyPart, keyedAlpha } from './color-key.ts';

const filter = (keyColor: string, tolerance = 20, softness = 10, spill = 50) => {
  const made = colorKeyFilter(keyColor, tolerance, softness, spill);
  assert.ok(made);
  return made;
};

test('key colors accept picker hex, CSS rgb and the common named key colors', () => {
  assert.deepEqual(filter('#0f8').key, [0, 1, 136 / 255]);
  assert.deepEqual(filter('rgb(255, 0, 0)').key, [1, 0, 0]);
  assert.deepEqual(filter('rgb(0 100% 50% / 0.5)').key, [0, 1, 0.5]);
  assert.deepEqual(filter('green').key, [0, 128 / 255, 0]);
  assert.equal(colorKeyFilter('not-a-color'), null);
});

test('key colors follow CSS channel clamping and reject malformed numbers and alpha', () => {
  assert.deepEqual(filter('rgb(300, -20, 0)').key, [1, 0, 0]);
  assert.deepEqual(filter('rgb(100% 50% 0% / 200%)').key, [1, 0.5, 0]);
  assert.deepEqual(filter('rgba(10, 20, 30, 0.5)').key, [10 / 255, 20 / 255, 30 / 255]);
  for (const value of [
    'rgb(10px 20 30)',
    'rgb(10 20)',
    'rgb(10 20 30 40)',
    'rgb(10 20 30 /)',
    'rgb(10 20 30 / nope)',
    'rgb(10 20 30 / 0.5 0.6)',
    'rgba(10, 20, 30, nope)',
  ]) assert.equal(colorKeyFilter(value), null, value);
});

test('key colors accept deterministic CSS Color 4 sRGB forms accepted by the color field', () => {
  assert.deepEqual(filter('hsl(120 100% 50%)').key, [0, 1, 0]);
  assert.deepEqual(filter('hsl(120 100 50)').key, [0, 1, 0]);
  assert.deepEqual(filter('hsl(120 20 30%)').key, [0.24, 0.36, 0.24]);
  assert.deepEqual(filter('hwb(120 50 0)').key, [0.5, 1, 0.5]);
  assert.deepEqual(filter('hsl(360deg, 100%, 50%)').key, [1, 0, 0]);
  assert.deepEqual(filter('hwb(120 0% 0%)').key, [0, 1, 0]);
  assert.deepEqual(filter('color(srgb 100% 50% 0)').key, [1, 0.5, 0]);
  assert.deepEqual(filter('rebeccapurple').key, [102 / 255, 51 / 255, 153 / 255]);
  assert.deepEqual(filter('transparent').key, [0, 0, 0]);
  assert.deepEqual(filter('#00000000').key, filter('transparent').key);
  assert.deepEqual(filter('#ff000080').key, filter('#ff0000').key);
  assert.equal(colorKeyFilter('color(display-p3 1 0 0)'), null, 'unsupported gamuts are rejected instead of painting no key');
  for (const value of ['hsl(nope 100% 50%)', 'hwb(120 nope 0%)', 'color(srgb 1 nope 0)', 'gray(50%)']) {
    assert.equal(colorKeyFilter(value), null, value);
  }
});

test('alpha and comma syntax follow the supported CSS color forms', () => {
  assert.deepEqual(filter('hsla(120, 100%, 50%, 0.5)').key, [0, 1, 0]);
  assert.deepEqual(filter('hsl(120, 100%, 50%, 0.5)').key, [0, 1, 0]);
  assert.deepEqual(filter('rgb(10, 20, 30, 0.5)').key, [10 / 255, 20 / 255, 30 / 255]);
  assert.deepEqual(filter('rgb(10 20 30 / 200%)').key, [10 / 255, 20 / 255, 30 / 255]);
  assert.deepEqual(filter('rgb(100% 20 30)').key, [1, 20 / 255, 30 / 255]);
  assert.deepEqual(filter('hsla(120 100% 50% / 50%)').key, [0, 1, 0]);
  assert.deepEqual(filter('hwb(120 0% 0% / 50%)').key, [0, 1, 0]);
  assert.deepEqual(filter('color(srgb 1 0 0 / 50%)').key, [1, 0, 0]);
  for (const value of [
    'hwb(120, 0%, 0%)',
    'rgb(255, 0%, 0)',
    'rgb(100%, 0, 0)',
    'hsl(120, 1, 0.5)',
    'color(srgb, 1, 0, 0)',
    'color(srgb 1 0 0, 0.5)',
    'hsla(120, 100%, 50%, nope)',
    'hwb(120 0% 0% / nope)',
    'color(srgb 1 0 0 / nope)',
  ]) assert.equal(colorKeyFilter(value), null, value);
});

test('context-dependent and unresolved CSS colors are never used as a deterministic key', () => {
  for (const value of [
    'currentColor', 'var(--key)', 'rgb(var(--red) 0 0)', 'inherit', 'initial', 'unset', 'revert',
  ]) assert.equal(colorKeyFilter(value), null, value);
});

test('the exact key is transparent and the opposite primary color stays opaque', () => {
  for (const [key, opposite] of [
    ['#ff0000', [0, 1, 1]],
    ['#00ff00', [1, 0, 1]],
    ['#0000ff', [1, 1, 0]],
  ] as const) {
    const made = filter(key);
    assert.equal(keyedAlpha(made, made.key), 0, key);
    assert.equal(keyedAlpha(made, opposite), 1, key);
  }
});

test('tolerance widens the transparent color plane without changing the edge slope', () => {
  const pixel = [1, 0.65, 0] as const;
  assert.equal(keyedAlpha(filter('#00ff00', 20, 10), pixel), 1);
  assert.equal(keyedAlpha(filter('#00ff00', 40, 10), pixel), 0);
  const loose = filter('#00ff00', 20, 10).matrix;
  const tight = filter('#00ff00', 40, 10).matrix;
  assert.deepEqual(loose.slice(15, 18), tight.slice(15, 18));
  assert.ok(tight[19]! > loose[19]!);
});

test('softness produces a clamped linear edge and zero is a hard cut', () => {
  const near = [1, 0.75, 0] as const;
  const soft = filter('#00ff00', 20, 10);
  assert.ok(Math.abs(keyedAlpha(soft, near) - 0.5) < 1e-4);
  assert.equal(keyedAlpha(soft, [1, 0.6, 0]), 1);
  assert.equal(keyedAlpha(soft, [1, 0.9, 0]), 0);
  const hard = filter('#00ff00', 20, 0);
  assert.equal(keyedAlpha(hard, [1, 0.81, 0]), 0);
  assert.equal(keyedAlpha(hard, [1, 0.79, 0]), 1);
  const exact = filter('#00ff00', 0, 0);
  assert.equal(keyedAlpha(exact, exact.key), 0);
  assert.equal(keyedAlpha(exact, [0, 0.999, 0]), 1);
});

test('maximum tolerance removes the key without removing unrelated foreground colors', () => {
  for (const softness of [0, 10]) {
    const made = filter('#00ff00', 100, softness);
    assert.equal(keyedAlpha(made, made.key), 0);
    assert.equal(keyedAlpha(made, [0, 0, 1]), 1);
    assert.equal(keyedAlpha(made, [1, 0, 0]), 1);
  }
});

test('spill suppresses only the key color components and never changes alpha', () => {
  const plain = filter('#00ff00', 20, 10, 0);
  const spilled = filter('#00ff00', 20, 10, 50);
  assert.deepEqual(spilled.matrix.slice(0, 4), [1, 0, 0, 0]);
  assert.deepEqual(spilled.matrix.slice(5, 9), [0, 0.5, 0, 0]);
  assert.deepEqual(spilled.matrix.slice(10, 14), [0, 0, 1, 0]);
  assert.deepEqual(spilled.matrix.slice(15), plain.matrix.slice(15));
  assert.equal(keyedAlpha(spilled, [0.8, 1, 0]), keyedAlpha(plain, [0.8, 1, 0]));
});

test('the SVG part carries the matrix, inverse alpha curve and normalized key color', () => {
  const part = colorKeyPart('#00ff00', 20, 10, 50);
  assert.ok(part);
  assert.equal(part.name, 'url');
  const match = /^"data:image\/svg\+xml,([\s\S]*)#openfilm-fx-color-key"$/.exec(part.args);
  assert.ok(match);
  const svg = decodeURIComponent(match[1]!);
  assert.match(svg, /data-key-color='#00ff00'/);
  assert.match(svg, /<feColorMatrix[^>]*type='matrix'/);
  assert.match(svg, /<feFuncA type='table' tableValues='1 0'\/>/);
  assert.match(svg, /<feComposite in='SourceGraphic' in2='mask' operator='in'/);
});

test('the color key registers under keying with four bounded parameters and CSS-baked export', () => {
  const def = effectDefOf('keying.color');
  assert.ok(def);
  assert.equal(def.category, 'keying');
  assert.deepEqual(def.params.map((param) => [param.key, param.kind, param.default]), [
    ['keyColor', 'color', '#00ff00'],
    ['tolerance', 'percent', 40],
    ['softness', 'percent', 10],
    ['spill', 'percent', 50],
  ]);
  for (const param of def.params.slice(1)) {
    assert.equal(param.min, 0);
    assert.equal(param.max, 100);
    assert.equal(param.step, 1);
    assert.equal(param.animatable, false, `${param.key} cannot interpolate a data-URL SVG filter`);
  }
  const keySpec = def.params[0] as typeof def.params[0] & { validateColor?: (value: string) => boolean };
  assert.equal(keySpec.validateColor?.('hsl(120 100% 50%)'), true);
  assert.equal(keySpec.validateColor?.('color(display-p3 1 0 0)'), false);
  assert.equal(keySpec.validateColor?.('rgb(10 20 30 / nope)'), false);
  assert.equal(canAddEffectTo('keying.color', 'video'), true);
  assert.equal(canAddEffectTo('keying.color', 'image'), true);
  assert.equal(canAddEffectTo('keying.color', 'mg'), true);
  assert.equal(canAddEffectTo('keying.color', 'audio'), false);
  assert.equal(exportCapabilityOf('keying.color'), 'supported');
  const field = chainToField({ effects: [{ id: 'e1', effectId: 'keying.color', enabled: true, params: {} }] });
  assert.deepEqual(field?.effects[0]?.params, {});
});

test('the effect description states the solid-background and edge limitations in all five languages', () => {
  const descriptions = [en, zhCN, ja, ko, es].map((words) => words.effects?.keying?.color?.description);
  for (const description of descriptions) assert.ok(description, 'every language ships its own limitation text');
  const [english, chinese, japanese, korean, spanish] = descriptions;
  assert.match(english!, /solid-color backgrounds?/i);
  assert.match(english!, /anti-aliased/i);
  assert.match(english!, /semi-transparent/i);
  assert.match(english!, /not modeled/i);
  assert.doesNotMatch(english!, /not preserved/i);
  assert.match(chinese!, /纯色背景/);
  assert.match(chinese!, /抗锯齿/);
  assert.match(chinese!, /半透明/);
  assert.match(chinese!, /不处理/);
  assert.doesNotMatch(chinese!, /不保留/);
  assert.match(japanese!, /単色/);
  assert.match(japanese!, /半透明/);
  assert.match(korean!, /단색/);
  assert.match(korean!, /반투명/);
  assert.match(spanish!, /fondos? (?:de color )?s[oó]lidos?/i);
  assert.match(spanish!, /semitransparent/i);
});

test('preview and export bake the identical color-key SVG, while disabled and invalid keys paint nothing', () => {
  const style = 'filter: blur(1px)';
  const fx = { effects: [{ id: 'k', effectId: 'keying.color', enabled: true, params: {} }] };
  const preview = composeFxCss(fx, { css: style, read: () => undefined, kind: 'video' });
  const exported = fxPatchOf({ id: 'c', src: 'a.png', style, fx }, 'video');
  assert.ok(preview.changed);
  assert.ok(preview.filter?.includes('openfilm-fx-color-key'));
  assert.equal(exported?.set.filter, preview.filter);
  assert.equal(fxPatchOf({
    id: 'c', src: 'a.png', style,
    fx: { effects: [{ ...fx.effects[0]!, enabled: false }] },
  }, 'video'), null);
  const invalid = composeFxCss({
    effects: [{ ...fx.effects[0]!, params: { keyColor: 'not-a-color' } }],
  }, { css: style, read: () => undefined, kind: 'video' });
  assert.deepEqual(invalid, { css: null, filter: null, changed: false });
});

test('a black key uses luminance instead of an undefined color-plane normal', () => {
  const black = filter('#000000', 20, 10);
  assert.deepEqual(black.alphaTable, [0, 1]);
  assert.equal(keyedAlpha(black, [0, 0, 0]), 0);
  assert.equal(keyedAlpha(black, [0.1, 0.1, 0.1]), 0);
  assert.equal(keyedAlpha(black, [0.3, 0.3, 0.3]), 1);
  assert.equal(keyedAlpha(black, [1, 1, 1]), 1);
  assert.ok(keyedAlpha(black, [1, 0, 0]) > keyedAlpha(black, [0, 0, 1]), 'red contributes more luminance than blue');
});

test('maximum black tolerance keeps the white endpoint opaque at every softness', () => {
  for (const softness of [0, 10, 100]) {
    const black = filter('#000000', 100, softness);
    assert.equal(keyedAlpha(black, [0, 0, 0]), 0, `softness ${softness}: exact black is transparent`);
    assert.equal(keyedAlpha(black, [1, 1, 1]), 1, `softness ${softness}: white remains opaque`);
    if (softness === 100) assert.equal(keyedAlpha(black, [0.5, 0.5, 0.5]), 0.5);
  }
});

test('black-key tolerance saturates continuously at the luminance endpoint', () => {
  const mixed = filter('#000000', 80, 30);
  assert.equal(keyedAlpha(mixed, [0.7, 0.7, 0.7]), 0, 'the effective edge starts where tolerance plus softness reaches white');
  assert.ok(Math.abs(keyedAlpha(mixed, [0.85, 0.85, 0.85]) - 0.5) < 1e-9);
  assert.equal(keyedAlpha(mixed, [1, 1, 1]), 1);
  for (const tolerance of [99, 100]) {
    const black = filter('#000000', tolerance, 100);
    assert.equal(keyedAlpha(black, [0, 0, 0]), 0);
    assert.equal(keyedAlpha(black, [0.5, 0.5, 0.5]), 0.5, `tolerance ${tolerance}: full softness stays continuous`);
    assert.equal(keyedAlpha(black, [1, 1, 1]), 1);
  }
});
