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

test('a plain empty-space drag boxes a selection again, and Ctrl asks for sound search', () => {
  /* plain drag and the additive ⇧/⌘ drag both select; Ctrl is the SFX box (a click of it opens the free search) */
  assert.match(source, /const sfxMode = intent === 'sfx-marquee'/);
  assert.match(source, /const boxMode = sfxMode \|\| intent === 'marquee' \|\| intent === 'add-marquee'/);
  assert.match(source, /if \(intent === 'marquee' \|\| additive\)/);
  assert.match(source, /if \(intent === 'marquee'\) \{\s*onScrubCommit\(fromMs\);/);
  assert.match(source, /if \(!boxMode\) return;/);
  assert.match(source, /selectOne\(null\);/);
});
