/**
 * M4-5: the words of a layer — its type, its spacing, its direction, and how it is set.
 *
 * What this file pins (TR-M4-5.1):
 *   - the text properties are **read and written** both ways;
 *   - **the old text's defaults are not lost**: what the page says stays, and what it does not say is not invented;
 *   - the **wrapping** (as points, as a paragraph) and the **vertical text** are laid out by what the model says.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXT_DEFAULTS, textCss, textPropsOf, textStyle, upgradeText, withTextDefaults } from './typography.ts';

test('the text properties are read from the CSS the layer holds', () => {
  const props = textPropsOf({
    fontFamily: 'Inter',
    fontSize: '64px',
    fontWeight: '700',
    letterSpacing: '2px',
    lineHeight: '1.4',
    verticalAlign: '8px',
    textAlign: 'center',
    whiteSpace: 'pre',
    writingMode: 'vertical-rl',
    color: '#ffffff',
  }, 'Hello');
  assert.equal(props.content, 'Hello');
  assert.equal(props.fontFamily, 'Inter');
  assert.equal(props.fontSize, 64);
  assert.equal(props.fontWeight, 700);
  assert.equal(props.letterSpacing, 2);
  assert.equal(props.lineHeight, 1.4);
  assert.equal(props.baselineShift, 8);
  assert.equal(props.align, 'center');
  assert.equal(props.wrap, 'point');
  assert.equal(props.vertical, true);
  assert.equal(props.color, '#ffffff');
});

test('the text properties are written back as the CSS the runtime paints', () => {
  const css = textCss({
    content: 'Hello',
    fontSize: 64,
    letterSpacing: 2,
    lineHeight: 1.4,
    baselineShift: 8,
    align: 'center',
    wrap: 'paragraph',
    vertical: true,
    color: '#ffffff',
  });
  const byProp = Object.fromEntries(css.map((d) => [d.prop, d.value]));
  assert.equal(byProp.fontSize, '64px');
  assert.equal(byProp.letterSpacing, '2px');
  assert.equal(byProp.lineHeight, '1.4');
  assert.equal(byProp.verticalAlign, '8px');
  assert.equal(byProp.textAlign, 'center');
  assert.equal(byProp.whiteSpace, 'pre-wrap', 'a paragraph reflows');
  assert.equal(byProp.writingMode, 'vertical-rl');
  assert.deepEqual(textStyle({ content: 'x', align: 'left' }), { textAlign: 'left' });
});

test('the text properties survive the way there and back', () => {
  const style = { fontSize: '32px', letterSpacing: '1px', textAlign: 'right', whiteSpace: 'pre' };
  const props = textPropsOf(style, 'Words');
  const back = textStyle(props);
  assert.equal(back.fontSize, '32px');
  assert.equal(back.letterSpacing, '1px');
  assert.equal(back.textAlign, 'right');
  assert.equal(back.whiteSpace, 'pre');
});

test('the old text’s defaults are not lost: what the page said stays, and what it did not say is not invented', () => {
  /* a layer whose CSS said nothing about its spacing: nothing is said about it now either */
  const plain = upgradeText({ text: 'Hello' });
  assert.equal(plain?.content, 'Hello');
  assert.equal(plain?.letterSpacing, undefined, 'nothing is invented');
  assert.equal(plain?.align, undefined);
  assert.equal(plain?.wrap, undefined);

  /* the defaults are there for whoever asks for them */
  const filled = withTextDefaults(plain!);
  assert.equal(filled.align, TEXT_DEFAULTS.align);
  assert.equal(filled.wrap, TEXT_DEFAULTS.wrap);
  assert.equal(filled.vertical, TEXT_DEFAULTS.vertical);
  assert.equal(filled.content, 'Hello', 'the words are not lost');

  /* a layer that said something keeps it, even when the defaults are filled in */
  const own = withTextDefaults(textPropsOf({ textAlign: 'center' }, 'Hi'));
  assert.equal(own.align, 'center', 'what the layer said wins');
  assert.equal(own.wrap, TEXT_DEFAULTS.wrap, 'what it did not say takes the default');
});

test('the words are set as points or as a paragraph, and vertically or not', () => {
  const point = textCss({ content: 'a\nb', wrap: 'point' });
  assert.equal(point.find((d) => d.prop === 'whiteSpace')?.value, 'pre', 'points: every line stays where it is');
  const paragraph = textCss({ content: 'a long text', wrap: 'paragraph' });
  assert.equal(paragraph.find((d) => d.prop === 'whiteSpace')?.value, 'pre-wrap', 'a paragraph reflows');
  const vertical = textCss({ content: 'a', vertical: true });
  assert.equal(vertical.find((d) => d.prop === 'writingMode')?.value, 'vertical-rl');
  const flat = textCss({ content: 'a', vertical: false });
  assert.equal(flat.find((d) => d.prop === 'writingMode'), undefined, 'not vertical: nothing is said about it');
});
