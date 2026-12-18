import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { libraryCategoriesOf, prefsOf, readPrefs, writePrefs } from './prefs.mjs';

test('the version whose notes were last shown: a version, else none', () => {
  assert.equal(prefsOf(null).seenVersion, null, 'a new install has none');
  assert.equal(prefsOf({ seenVersion: '0.1.6' }).seenVersion, '0.1.6');
  assert.equal(prefsOf({ seenVersion: '1.0.0-beta.2' }).seenVersion, '1.0.0-beta.2');
  assert.equal(prefsOf({ seenVersion: '../../etc' }).seenVersion, null);
  assert.equal(prefsOf({ seenVersion: 7 }).seenVersion, null);
  assert.deepEqual(prefsOf({ seenVersion: '0.1.6' }).proxies, { on: true, height: 720 }, 'the rest as before');
});

test('what a newer OpenFilm keeps in prefs.json stays when this one writes it', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    writeFileSync(join(home, 'prefs.json'), JSON.stringify({ proxies: { on: true, height: 720, codec: 'h265' }, seenVersion: null, theme: 'dark' }));
    writePrefs({ proxies: { on: false } });
    const written = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8'));
    assert.equal(written.theme, 'dark');
    assert.equal(written.proxies.codec, 'h265');
    assert.equal(written.proxies.on, false);
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test('the keyboard shortcuts are kept as given, in shape only; none is null', () => {
  assert.equal(prefsOf(null).keys, null);
  assert.equal(prefsOf({ keys: 'premiere' }).keys, null);
  assert.equal(prefsOf({ keys: { scheme: '../x' } }).keys, null);
  const keys = { scheme: 'custom1', custom: { custom1: { base: 'premiere', keys: { split: ['mod+e'], refer: [] } } } };
  assert.deepEqual(prefsOf({ keys }).keys, keys);
  const odd = prefsOf({ keys: { scheme: 'fcp', custom: { custom1: { base: 'fcp', keys: { split: ['mod+e', 7, 'x'.repeat(41)] } }, custom7: { base: 'fcp', keys: {} }, custom2: { keys: {} } } } }).keys;
  assert.deepEqual(odd, { scheme: 'fcp', custom: { custom1: { base: 'fcp', keys: { split: ['mod+e'] } } } });
  /* the commands the person added are kept in shape too: the action is just a word here (the page checks it against
     its table), an id twice is kept once, and a broken entry is taken down to shape */
  const extra = { scheme: 'custom1', custom: { custom1: { base: 'openfilm', keys: {}, extra: [
    { key: 'e1', action: 'clip-subtitle', name: '我的字幕', keys: ['mod+q'] },
    { key: 'e2', action: 'no-such-action', keys: [] },
    { key: 'e1', action: 'clip-export', keys: [] },
    { key: 'e3', action: 'clip-trim', keys: [7, 'x'.repeat(41)], name: '   ' },
  ] } } };
  assert.deepEqual(prefsOf({ keys: extra }).keys, { scheme: 'custom1', custom: { custom1: { base: 'openfilm', keys: {}, extra: [
    { key: 'e1', action: 'clip-subtitle', name: '我的字幕', keys: ['mod+q'] },
    { key: 'e2', action: 'no-such-action', keys: [] },
    { key: 'e3', action: 'clip-trim', keys: [] },
  ] } } });
  /* an old prefs.json without `extra` reads as it always did (the field is simply not there) */
  assert.equal('extra' in prefsOf({ keys }).keys.custom.custom1, false);
});

test('the keyboard shortcuts written are read back, and the rest of prefs.json stays', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    writePrefs({ proxies: { on: false } });
    const keys = { scheme: 'custom2', custom: { custom2: { base: 'fcp', keys: { loop: ['shift+l'] } } } };
    assert.deepEqual(writePrefs({ keys }).keys, keys);
    const written = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8'));
    assert.deepEqual(written.keys, keys);
    assert.equal(written.proxies.on, false);
    assert.deepEqual(writePrefs({ seenVersion: '0.2.3' }).keys, keys, 'another change leaves them');
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test('auto versions are off, and not listed, unless the person turned them on', () => {
  assert.equal(prefsOf(null).autoVersions, false);
  assert.equal(prefsOf(null).showAutoVersions, false);
  assert.equal(prefsOf({ showAutoVersions: true }).showAutoVersions, true);
  assert.equal(prefsOf({ autoVersions: 'yes' }).autoVersions, false);
  assert.equal(prefsOf({ autoVersions: true }).autoVersions, true);
});

test('the library\'s categories are kept in shape: names once each, nothing else', () => {
  assert.equal(prefsOf({}).libraryCategories, null);
  assert.deepEqual(libraryCategoriesOf({ order: ['text', 'text', 'Bad Name', 3, 'sticker'], off: 'skill' }), { order: ['text', 'sticker'], off: [] });
  assert.equal(libraryCategoriesOf(['text']), null);
});

test('a generation releases its VRAM by default, and the idle release is kept in range: 0 means never', () => {
  /* 12 GB 卡上出图与出歌要能轮流用：默认先留着模型（同类型连续生成不必重付加载），
     另一侧引擎 claim 时由 gpu-lease 先把它卸掉，所以不会两边同时占显存 */
  assert.equal(prefsOf(null).releaseAfterJob, 'idle');
  assert.equal(prefsOf({ releaseAfterJob: 'always' }).releaseAfterJob, 'always');
  assert.equal(prefsOf({ releaseAfterJob: 'idle' }).releaseAfterJob, 'idle');
  assert.equal(prefsOf({ releaseAfterJob: 'never' }).releaseAfterJob, 'never');
  assert.equal(prefsOf({ releaseAfterJob: 'sometimes' }).releaseAfterJob, 'idle', 'a bad value falls back');
  assert.equal(prefsOf(null).mossKeepWarm, true);
  assert.equal(prefsOf({ mossKeepWarm: false }).mossKeepWarm, false);
  assert.equal(prefsOf({ mossKeepWarm: true }).mossKeepWarm, true);
  assert.equal(prefsOf(null).mossIdleReleaseMs, 15 * 60 * 1000);
  assert.equal(prefsOf({ mossIdleReleaseMs: 0 }).mossIdleReleaseMs, 0, 'never');
  assert.equal(prefsOf({ mossIdleReleaseMs: 1000 }).mossIdleReleaseMs, 60_000, 'no shorter than a minute');
  assert.equal(prefsOf({ mossIdleReleaseMs: 30 * 60 * 60 * 1000 }).mossIdleReleaseMs, 24 * 60 * 60 * 1000, 'no longer than a day');
  assert.equal(prefsOf({ mossIdleReleaseMs: 'soon' }).mossIdleReleaseMs, 15 * 60 * 1000, 'a bad value falls back');
});

test('the performance tier keeps known modes and whitelisted manual values only', () => {
  assert.equal(prefsOf(null).perfMode, 'auto');
  assert.equal(prefsOf({ perfMode: 'turbo' }).perfMode, 'auto');
  assert.equal(prefsOf({ perfMode: 'quality' }).perfMode, 'quality');
  assert.deepEqual(
    prefsOf({ perfManual: { steps: 30, lowMemory: true, vramMode: 'low', bogus: 1, width: 'wide' } }).perfManual,
    { steps: 30, lowMemory: true, vramMode: 'low' },
  );
  assert.equal(prefsOf({ perfManual: { bogus: 1 } }).perfManual, null);
});

test("the AI page's own preferences are kept in shape; unset ones are not in the answer at all, as before the AI page", () => {
  assert.deepEqual(
    [prefsOf(null).aiWorkspace, prefsOf(null).ai, prefsOf(null).promptAssistant, prefsOf(null).optimizeSkill],
    [undefined, undefined, undefined, undefined],
    'a prefs.json without them reads, and answers, as it did before',
  );
  assert.equal(Object.keys(prefsOf(null)).some((key) => key.startsWith('ai') || key === 'promptAssistant' || key === 'optimizeSkill'), false);
  assert.deepEqual(prefsOf({ aiWorkspace: { open: true, lastPage: 'image' } }).aiWorkspace, { open: true, lastPage: 'image' });
  assert.equal(prefsOf({ aiWorkspace: { open: 'yes' } }).aiWorkspace, undefined, 'open must be a boolean');
  assert.deepEqual(prefsOf({ aiWorkspace: { open: false, lastPage: 7 } }).aiWorkspace, { open: false });

  assert.deepEqual(
    prefsOf({ ai: { netdiskUrl: 'https://pan.quark.cn/s/437e01bca2c9', thumbnailCache: { maxEntries: 300.7 }, workflowIndexSources: ['https://a/x', ' ', 3, 'https://b/y'] } }).ai,
    { netdiskUrl: 'https://pan.quark.cn/s/437e01bca2c9', thumbnailCache: { maxEntries: 300 }, workflowIndexSources: ['https://a/x', 'https://b/y'] },
  );
  assert.deepEqual(prefsOf({ ai: { netdiskUrl: 'javascript:alert(1)', thumbnailCache: { maxEntries: -1 }, workflowIndexSources: 'https://a' } }).ai, { workflowIndexSources: [] });
  assert.deepEqual(prefsOf({ ai: { workflowIndexSources: Array.from({ length: 30 }, (_, i) => `https://s${i}`) } }).ai?.workflowIndexSources.length, 20, 'no more than twenty sources');
  assert.equal(prefsOf({ ai: 'offline' }).ai, undefined);

  assert.deepEqual(prefsOf({ promptAssistant: { optimize: 'agent:fast', translate: '  ', vision: 7 } }).promptAssistant, { optimize: 'agent:fast' });
  assert.equal(prefsOf({ promptAssistant: { optimize: '' } }).promptAssistant, undefined);
  assert.deepEqual(prefsOf({ optimizeSkill: { image: 'auto', music: 'default', video: 'uid-1', other: 'x' } }).optimizeSkill, { image: 'auto', music: 'default', video: 'uid-1' });
  assert.equal(prefsOf({ optimizeSkill: ['auto'] }).optimizeSkill, undefined);
  /* only the kinds one was set for: the page's type (ui/src/api.ts StudioPrefs['optimizeSkill']) must say so too */
  assert.deepEqual(prefsOf({ optimizeSkill: { image: 'auto' } }).optimizeSkill, { image: 'auto' });
  assert.deepEqual(Object.keys(prefsOf({ optimizeSkill: { video: 'uid-2' } }).optimizeSkill ?? {}), ['video']);
  assert.deepEqual(prefsOf({ optimizeSkill: { image: '', music: 7 } }).optimizeSkill, undefined, 'none of them is a skill: not in the answer at all');
});

test('what a newer OpenFilm keeps inside the AI page\'s own preferences stays when this one writes them', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-ai-inside-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    writeFileSync(join(home, 'prefs.json'), JSON.stringify({
      ai: { netdiskUrl: 'https://pan.quark.cn/s/x', workflowIndexSources: ['https://a/x'], futureThing: { on: true } },
      promptAssistant: { optimize: 'agent:fast', futureModel: 'x' },
    }));
    const written = writePrefs({ ai: { thumbnailCache: { maxEntries: 300 } } });
    const file = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8'));
    assert.deepEqual(file.ai, {
      netdiskUrl: 'https://pan.quark.cn/s/x', workflowIndexSources: ['https://a/x'], futureThing: { on: true }, thumbnailCache: { maxEntries: 300 },
    }, 'its own key changed, the one this version does not know stayed');
    assert.deepEqual(file.promptAssistant, { optimize: 'agent:fast', futureModel: 'x' }, 'and a field not written this time is untouched');
    assert.deepEqual(written.ai, { netdiskUrl: 'https://pan.quark.cn/s/x', workflowIndexSources: ['https://a/x'], thumbnailCache: { maxEntries: 300 } }, 'the answer is the same as before: only what this one knows');
    /* a key this one does know is this one's to write: one the page cleared, or one this one refused, does not come back */
    writePrefs({ optimizeSkill: { image: 'auto', music: 'default' } });
    writePrefs({ optimizeSkill: { image: '' } });
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).optimizeSkill, { music: 'default' }, 'the cleared skill is gone, not kept from the file');
    writePrefs({ ai: { netdiskUrl: 'javascript:alert(1)' } });
    assert.equal('netdiskUrl' in JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).ai, false, 'and a refused link does not leave the old one behind');
    /* an unknown key inside a key this one knows stays too (ai.thumbnailCache), and its own value is this one's */
    writeFileSync(join(home, 'prefs.json'), JSON.stringify({ ai: { thumbnailCache: { maxEntries: 10, format: 'webp' } } }));
    writePrefs({ ai: { thumbnailCache: { maxEntries: 20 } } });
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).ai.thumbnailCache, { format: 'webp', maxEntries: 20 });
    /* a cleared one is still null, not brought back by what was kept */
    writePrefs({ ai: null });
    assert.equal(JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).ai, null);
    assert.equal(readPrefs().ai, undefined);
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test("the AI page's preferences are written one key at a time, read back, and null clears one for good", () => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-ai-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    assert.equal('aiWorkspace' in writePrefs({ proxies: { on: false } }), false, 'nothing of the AI page is in the answer until it is set');
    writePrefs({ aiWorkspace: { open: true, lastPage: 'video' } });
    writePrefs({ promptAssistant: { optimize: 'agent:fast' } });
    const both = writePrefs({ promptAssistant: { translate: 'comfy:qwen' } });
    assert.deepEqual(both.promptAssistant, { optimize: 'agent:fast', translate: 'comfy:qwen' }, 'the other key stayed');
    assert.deepEqual(both.aiWorkspace, { open: true, lastPage: 'video' });
    const written = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8'));
    assert.deepEqual(written.promptAssistant, { optimize: 'agent:fast', translate: 'comfy:qwen' });
    const cleared = writePrefs({ promptAssistant: null });
    assert.equal(cleared.promptAssistant, undefined);
    assert.deepEqual(cleared.aiWorkspace, { open: true, lastPage: 'video' }, 'clearing one leaves the others');
    assert.equal(JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).promptAssistant, null, 'and what was kept in the file does not bring it back');
    assert.equal(readPrefs().promptAssistant, undefined);
    assert.deepEqual(readPrefs().aiWorkspace, { open: true, lastPage: 'video' });
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test('a newer OpenFilm’s own keys inside a container this one refuses to write are not lost', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-ai-container-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    /* this version refuses `maxEntries` (it is not a number), so it does not write the container — but the keys of it
     * a newer OpenFilm put there are that version's, and they used to go with the container on any write */
    writeFileSync(join(home, 'prefs.json'), JSON.stringify({
      ai: { thumbnailCache: { maxEntries: 'many', futureFormat: 'webp' } },
    }));
    writePrefs({ optimizeSkill: { image: 'auto' } });
    const file = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8'));
    assert.equal(file.ai.thumbnailCache.futureFormat, 'webp', 'the key this one does not know stayed');
    assert.equal(file.ai.thumbnailCache.maxEntries, undefined, 'and the value this one refused did not come back');
    /* a container this one does write keeps both: its own value and the key it does not know */
    writeFileSync(join(home, 'prefs.json'), JSON.stringify({
      ai: { thumbnailCache: { maxEntries: 10, futureFormat: 'webp' } },
    }));
    writePrefs({ ai: { thumbnailCache: { maxEntries: 20 } } });
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).ai.thumbnailCache, { futureFormat: 'webp', maxEntries: 20 });
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test('a key called `__proto__` is kept as a key of its own, and does not become the prototype of anything', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-proto-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    /* the key is written as text: in a source literal `__proto__:` would set the prototype instead of being a key */
    writeFileSync(join(home, 'prefs.json'), '{"ai":{"__proto__":{"kept":true}}}');
    writePrefs({ optimizeSkill: { image: 'auto' } });
    const ai = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).ai;
    assert.ok(Object.hasOwn(ai, '__proto__'), 'the key is still a key of its own');
    assert.equal(ai['__proto__'].kept, true, 'and what was in it stayed');
    assert.equal({}.kept, undefined, 'and nothing was put on the prototype of an object');
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});