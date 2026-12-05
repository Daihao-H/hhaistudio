import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

test('Timeline keeps Shift+L live for the mouse chord and resets it on release or blur', () => {
  assert.match(source, /sfxKeyHeldRef/);
  assert.match(source, /event\.code === 'KeyL'/);
  assert.match(source, /window\.addEventListener\('keydown', down\)/);
  assert.match(source, /window\.addEventListener\('keyup', up\)/);
  assert.match(source, /window\.addEventListener\('blur', reset\)/);
  assert.match(source, /emptySpaceIntent\(gestureModsOf\(e, MAC\), Boolean\(onSfxMarquee\), sfxKeyHeldRef\.current\)/);
});

test('only Ctrl or an additive modifier drag selects; a plain empty-space drag does nothing', () => {
  assert.match(source, /if \(intent === 'marquee' \|\| additive\)/);
  assert.match(source, /if \(intent === 'marquee'\) \{\s*onScrubCommit\(fromMs\);/);
  assert.match(source, /if \(!boxMode\) return;/);
  assert.match(source, /selectOne\(null\);/);
});
