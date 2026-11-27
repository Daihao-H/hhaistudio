// P1D integration: the edit facade and the anim evaluator reach all three channels (timeline, thumbnails, export)
// through the same host route and the same `__filmAnim` -> `__resolveAnim` source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from './host.mjs';
import { open } from './shared.mjs';
import { filmHtml } from './film-doc.mjs';
import { evaluateAnim, resolveAnim } from './edit-api.mjs';
import { override, restore } from './overrides.mjs';
import { pageFrame } from '../studio/server/pageframes.mjs';

const clean = (dir) => { for (let i = 0; ; i++) { try { rmSync(dir, { recursive: true, force: true }); return; } catch (e) { if (e.code !== 'EPERM' || i === 9) throw e; } } };

/** A page clip with no edit facade of its own, so the runtime's install has to provide one. */
const page = (flag) => `<!doctype html><html><body style="margin:0">
<div id="x" data-eid="x" data-note="hi" aria-label="X" data-openfilm-copy="yes">Original</div>
<script>
window.film = {
  duration: 2, width: 160, height: 90, frameReadsOverrides: ${flag},
  frame(t) {
    const d = document.documentElement.dataset;
    d.t = String(t);
    const v = window.__resolveAnim?.('#x', 'opacity', t);
    d.anim = v == null ? 'none' : String(v);
    d.textAtFrame = document.querySelector('#x').textContent;
    /* make the resolved value visible to a thumbnail: black at 0, white at 1 */
    document.body.style.background = 'rgb(' + Math.round(255 * Math.max(0, Math.min(1, Number(v) || 0))) + ',0,0)';
  },
};
</script></body></html>`;

/* same keys as edit-api.test.mjs' easing assertion: easeIn at its half is 0.125 */
const KEYS = [[0, 0], [1, 1]];
const EASING = 'easeIn';

test('both window resets clear animTouched with touched (source check + the real restPage body)', () => {
  const source = readFileSync(new URL('./timeline.mjs', import.meta.url), 'utf8');
  /* restPage and the source-frame degrade reset a window; the first open (wakePage) has no old window to forget */
  const pairs = [...source.matchAll(/c\.touched = new Map\(\);\r?\n[ \t]*c\.animTouched = new Map\(\);/g)];
  assert.equal(pairs.length, 2, 'the two window resets clear both rollback maps');

  /* timeline.mjs needs a browser at import time, so lift the real restPage body and run it with stubs */
  const body = /function restPage\(c\) \{[\s\S]*?\n\}/.exec(source)?.[0];
  assert.ok(body, 'restPage source found');
  const restPage = new Function('c', 'pagesAwake', `return (${body})(c)`); // eslint-disable-line no-new-func
  /** @type {any} */
  const win = { __filmAnim: { '#x': { opacity: { keys: KEYS, easing: EASING } } } };
  const c = {
    win, child: {}, awake: {}, waking: {}, drawn: true,
    touched: new Map([['el', {}]]),
    animTouched: new Map([['#x', { win, had: false, value: undefined }]]),
    el: { isConnected: true, hasAttribute: () => true, getAttribute: () => 'x', setAttribute() {}, addEventListener() {}, contentDocument: { readyState: 'complete' } },
  };
  const pagesAwake = new Set([c]);
  restPage(c, pagesAwake);
  assert.equal(c.win, null);
  assert.equal(pagesAwake.has(c), false);
  assert.equal(c.touched.size, 0);
  assert.equal(c.animTouched.size, 0, 'the old window is no longer held by the anim rollback map');
});

test('a window reopened after a reset does not inherit the old anim patch', () => {
  /** @type {any} */
  const fresh = () => ({ document: { querySelectorAll: () => [] } });
  const c = { win: fresh(), touched: new Map(), found: [], animTouched: new Map() };
  const win1 = c.win;
  override(c, [{ at: '#x', anim: { opacity: { keys: KEYS, easing: EASING } } }]);
  assert.equal(c.animTouched.get('#x').win, win1);
  assert.ok(win1.__filmAnim['#x'], 'the first window got the patch');

  /* what restPage / degrade now do when the window goes away */
  c.win = null;
  c.touched = new Map();
  c.animTouched = new Map();

  c.win = fresh();
  const win2 = c.win;
  override(c, [{ at: '#x', anim: { opacity: { keys: KEYS, easing: EASING } } }]);
  assert.equal(c.animTouched.get('#x').win, win2, 'rollback points at the new window');
  assert.notEqual(c.animTouched.get('#x').win, win1, 'no reference to the old window');
  restore(c);
  assert.equal(win2.__filmAnim['#x'], undefined, 'the new window\'s patch was rolled back');
  assert.equal(c.animTouched.size, 0);
});

test('the host serves edit-api.mjs as a no-store JS module, byte-for-byte', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-edit-route-'));
  const site = await serve(root);
  try {
    for (const path of ['/__film/edit-api.mjs', '/sub/__film/edit-api.mjs']) {
      const res = await fetch(`${site.url}${path}`);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get('content-type') ?? '', /javascript/, path);
      assert.match(res.headers.get('cache-control') ?? '', /no-store/, path);
      assert.equal(await res.text(), readFileSync(new URL('./edit-api.mjs', import.meta.url), 'utf8'), path);
    }
  } finally { await site.close(); clean(root); }
});

test('timeline: a page clip gets film.edit and __resolveAnim, and an anim patch resolves exactly as edit-api does', { timeout: 90_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-edit-timeline-'));
  try {
    writeFileSync(join(root, 'p.html'), page(true));
    writeFileSync(join(root, 'film.html'), filmHtml({
      stage: { w: 160, h: 90 },
      tracks: [{ clips: [{ id: 'c1', src: 'p.html', time: [0, 2] }] }],
    }));
    const s = await open(root);
    try {
      await s.film.seek(0.5);
      const installed = await s.film.page.evaluate(() => {
        const w = window.__filmEditor.stage.clips()[0].win;
        return {
          editType: typeof w?.film?.edit,
          resolveType: typeof w?.__resolveAnim,
          methods: w?.film?.edit ? Object.keys(w.film.edit).sort() : [],
          list: w?.film?.edit?.listElements?.() ?? [],
          metadata: w?.film?.edit?.listMetadata?.() ?? [],
          t: w?.document?.documentElement?.dataset?.t,
          animBefore: w?.document?.documentElement?.dataset?.anim,
        };
      });
      assert.equal(installed.editType, 'object');
      assert.equal(installed.resolveType, 'function');
      for (const m of ['setKeyframes', 'setText', 'getPatch', 'listElements', 'onDirty', 'revert', 'applyPatch', 'setAttrs', 'getAttrs', 'listMetadata']) {
        assert.ok(installed.methods.includes(m), `film.${m}`);
      }
      assert.deepEqual(installed.list.map((x) => [x.eid, x.selector]), [['x', '#x']]);
      assert.deepEqual(installed.metadata, [{ eid: 'x', selector: '#x', attrs: { 'data-note': 'hi', 'aria-label': 'X' } }], 'the live page’s editable metadata is readable through the facade');
      assert.equal(installed.t, '0.5');
      assert.equal(installed.animBefore, 'none', 'no keyframes yet');

      /* the facade writes the patch into __filmAnim, the source __resolveAnim reads */
      const patched = await s.film.page.evaluate(({ keys, easing }) => {
        const w = window.__filmEditor.stage.clips()[0].win;
        w.film.edit.setKeyframes('x', 'opacity', keys, easing);
        return {
          patch: w.film.edit.getPatch('x'),
          anim: w.__filmAnim['#x'].opacity,
          viaHost: w.__resolveAnim('#x', 'opacity', 0.5),
        };
      }, { keys: KEYS, easing: EASING });
      assert.deepEqual(patched.anim, { keys: KEYS, easing: EASING });
      assert.equal(patched.viaHost, evaluateAnim(KEYS, 0.5, EASING));
      assert.equal(patched.viaHost, 0.125);
      /* the very same value the pure module gives when handed the same window state */
      assert.equal(resolveAnim({ __filmAnim: { '#x': { opacity: patched.anim } } }, '#x', 'opacity', 0.5), patched.viaHost);

      /* the page's own frame(t), which reads __resolveAnim, now sees the patch too */
      await s.film.seek(0.5);
      const seen = await s.film.page.evaluate(() => window.__filmEditor.stage.clips()[0].win.document.documentElement.dataset.anim);
      assert.equal(seen, '0.125');
    } finally { await s.close(); }
  } finally { clean(root); }
});

test('overrides timing is untouched: frameReadsOverrides true reads the patch in frame(), false does not', { timeout: 90_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-edit-timing-'));
  try {
    writeFileSync(join(root, 'early.html'), page(true));
    writeFileSync(join(root, 'late.html'), page(false));
    const tweak = [{ at: '#x', text: 'CHANGED' }];
    writeFileSync(join(root, 'film.html'), filmHtml({
      stage: { w: 160, h: 90 },
      tracks: [
        { clips: [{ id: 'early', src: 'early.html', time: [0, 2], overrides: tweak }] },
        { clips: [{ id: 'late', src: 'late.html', time: [0, 2], overrides: tweak }] },
      ],
    }));
    const s = await open(root);
    try {
      await s.film.seek(0.5);
      const seen = await s.film.page.evaluate(() => Object.fromEntries(
        window.__filmEditor.stage.clips().map((c) => [c.id, c.win.document.documentElement.dataset.textAtFrame])));
      assert.equal(seen.early, 'CHANGED', 'true: override was on before frame()');
      assert.equal(seen.late, 'Original', 'false: override only went on after frame()');
    } finally { await s.close(); }
  } finally { clean(root); }
});

test('thumbnails: an anim override reaches frame() through the same evaluator', { timeout: 90_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-edit-thumb-'));
  const site = await serve(root);
  try {
    writeFileSync(join(root, 'p.html'), page(true));
    const withAnim = await pageFrame(root, site.url, 'p.html', 500, 160, [
      { at: '#x', anim: { opacity: { keys: KEYS, easing: EASING } } },
    ]);
    const plain = await pageFrame(root, site.url, 'p.html', 500, 160, null);
    assert.deepEqual([...withAnim.subarray(0, 2)], [0xff, 0xd8], 'a JPEG was drawn');
    assert.ok(!withAnim.equals(plain), 'the anim patch changed the frame the page drew');
  } finally { await site.close(); clean(root); }
});
