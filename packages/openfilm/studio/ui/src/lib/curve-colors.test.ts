import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURVE_COLOR_FALLBACK, CURVE_COLOR_KEYS, curveColorOf, curveColorsChanged, DEFAULT_CURVE_COLORS, readCurveColors,
  resetCurveColors, writeCurveColor,
} from './curve-colors.ts';

/* Settings › General › Curve colours (2026-12-21): a clip's keyframe curve draws in the person's colour, stored like the
   timeline's other display choices. Node has no localStorage, so these runs exercise the session fallback — the same path
   a private window takes. */

test('every channel the clip menu offers has a shipped colour, and they are distinct', () => {
  for (const key of ['opacity', 'gainDb', 'balance', 'timeRemap', 'translate.x', 'translate.y', 'scale', 'rotate'] as const) {
    assert.match(DEFAULT_CURVE_COLORS[key], /^#[0-9a-f]{6}$/i, `${key}: a hex colour`);
    assert.ok(CURVE_COLOR_KEYS.includes(key), `${key}: in the settings list`);
  }
  assert.equal(new Set(Object.values(DEFAULT_CURVE_COLORS)).size, CURVE_COLOR_KEYS.length, 'no two channels share a colour');
});

test('a chosen colour is read back, and only a hex colour is accepted', () => {
  resetCurveColors();
  assert.deepEqual(readCurveColors(), DEFAULT_CURVE_COLORS);
  assert.equal(curveColorsChanged(), false);

  writeCurveColor('opacity', '#FF0000');
  assert.equal(readCurveColors().opacity, '#ff0000', 'stored lower-case');
  assert.equal(curveColorsChanged(), true);
  assert.equal(curveColorOf(readCurveColors(), 'opacity'), '#ff0000');

  /* a value that is not a #rrggbb colour falls back to the shipped one instead of writing junk into the store */
  writeCurveColor('opacity', 'red');
  assert.equal(readCurveColors().opacity, DEFAULT_CURVE_COLORS.opacity);
  writeCurveColor('opacity', '#12345');
  assert.equal(readCurveColors().opacity, DEFAULT_CURVE_COLORS.opacity);
});

test('reset puts every channel back and reports itself as unchanged', () => {
  writeCurveColor('gainDb', '#00ff00');
  writeCurveColor('scale', '#0000ff');
  resetCurveColors();
  assert.deepEqual(readCurveColors(), DEFAULT_CURVE_COLORS);
  assert.equal(curveColorsChanged(), false);
});

test('a channel outside the settings list draws in the theme accent', () => {
  assert.equal(curveColorOf(DEFAULT_CURVE_COLORS, 'something.else'), CURVE_COLOR_FALLBACK);
  assert.equal(curveColorOf(DEFAULT_CURVE_COLORS, 'timeRemap'), DEFAULT_CURVE_COLORS.timeRemap);
});
