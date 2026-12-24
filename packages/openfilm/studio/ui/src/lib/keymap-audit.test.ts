import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION_IDS, actionOf, BUILT_IN_SCHEMES, conflictOf, copyOf, customKeymap, DEFAULT_KEY_PREFS, editable, keymapOf, keyPrefsOf,
  platformCombo, restoreDefaults, schemeKeymap, schemeOwnKeys, withKey, withoutKeys, type ActionId, type KeyPrefs, type Keymap,
} from './keymap.ts';
import {
  AUDITED_ACTION_IDS, BUILT_IN_SCHEME_IDS, KEYMAP_AUDIT, UNMAPPED_REASONS, UNAUDITED_ACTION_IDS,
} from './keymap-audit.ts';
import { TOOLS, toolAction } from './timeline/tools.ts';
import type { KeyPress } from './timeline-keys.ts';

const press = (key: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods,
});
const MAC = true, WIN = false;

/** Every combination a keymap uses, and any used twice on that platform. */
function twice(keymap: Keymap, isMac: boolean): string[] {
  const seen = new Map<string, ActionId>();
  const doubled: string[] = [];
  for (const id of ACTION_IDS) for (const combo of keymap[id]) {
    const at = platformCombo(combo, isMac);
    if (seen.has(at)) doubled.push(`${at}: ${seen.get(at)} and ${id}`);
    seen.set(at, id);
  }
  return doubled;
}

test('the audit covers the four toolbar tools, the six retired ones, and both placement actions, each once', () => {
  assert.equal(new Set(AUDITED_ACTION_IDS).size, AUDITED_ACTION_IDS.length, 'no action twice');
  const tools = KEYMAP_AUDIT.filter((row) => row.group === 'tool').map((row) => row.id).sort();
  assert.deepEqual(tools, TOOLS.map((tool) => toolAction(tool.id)).sort(), 'every tool, and only tools, in the tool group');
  assert.deepEqual(
    KEYMAP_AUDIT.filter((row) => row.group === 'retired').map((row) => row.id).sort(),
    ['hand-mode', 'pen-mode', 'ripple-mode', 'select-mode', 'shape-mode', 'track-mode'],
    'the tools dropped from the toolbar keep their keys, audited as retired',
  );
  assert.deepEqual(
    KEYMAP_AUDIT.filter((row) => row.group === 'placement').map((row) => row.id).sort(),
    ['insert-source', 'overwrite-source'],
  );
  for (const id of AUDITED_ACTION_IDS) assert.ok(ACTION_IDS.includes(id), `${id} is a real action`);
  assert.deepEqual([...AUDITED_ACTION_IDS, ...UNAUDITED_ACTION_IDS].sort(), [...ACTION_IDS].sort(), 'every action is audited or deliberately outside');
});

test('every audited action has a decision for all three schemes, and it matches lib/keymap', () => {
  for (const row of KEYMAP_AUDIT) {
    assert.deepEqual(Object.keys(row.schemes).sort(), [...BUILT_IN_SCHEME_IDS].sort(), `${row.id}: three schemes`);
    for (const scheme of BUILT_IN_SCHEME_IDS) {
      const decision = row.schemes[scheme];
      for (const isMac of [MAC, WIN]) {
        const ownKeys = schemeOwnKeys(scheme, row.id, isMac);
        const keys = schemeKeymap(scheme, isMac)[row.id];
        const where = `${row.id} / ${scheme} / ${isMac ? 'mac' : 'win'}`;
        if (decision.coverage === 'own') {
          assert.ok(ownKeys, `${where}: the scheme names its keys`);
          assert.deepEqual(keys, ownKeys, `${where}: the scheme's own keys are what it gets`);
          assert.ok(keys.length > 0, `${where}: a key`);
        } else {
          assert.equal(ownKeys, undefined, `${where}: no key of the scheme's own`);
          if (decision.coverage === 'inherited') assert.ok(keys.length > 0, `${where}: inherits a key`);
          else {
            assert.equal(keys.length, 0, `${where}: no key`);
            assert.ok(decision.note?.trim(), `${where}: says why it has none`);
          }
        }
      }
      if (decision.coverage !== 'own') assert.ok(decision.note?.trim(), `${row.id} / ${scheme}: says why not native`);
    }
  }
});

test('no action is left without a key unless a reason is recorded, and no reason is stale', () => {
  for (const scheme of BUILT_IN_SCHEMES) for (const isMac of [MAC, WIN]) {
    const keymap = schemeKeymap(scheme, isMac);
    const reasons = UNMAPPED_REASONS[scheme] ?? {};
    for (const id of ACTION_IDS) {
      const empty = keymap[id].length === 0;
      const reason = reasons[id];
      assert.equal(empty, Boolean(reason), `${scheme} / ${isMac ? 'mac' : 'win'} / ${id}: empty key without a reason, or a reason for a mapped action`);
      if (reason) assert.ok(reason.trim().length > 0, `${scheme} / ${id}: the reason is words`);
    }
  }
});

test('no scheme uses one key for two actions, on either platform', () => {
  for (const scheme of BUILT_IN_SCHEMES) for (const isMac of [MAC, WIN]) {
    assert.deepEqual(twice(schemeKeymap(scheme, isMac), isMac), [], `${scheme}, ${isMac ? 'mac' : 'windows'}`);
  }
});

test('OpenFilm\'s default keys for the new actions are the ones Studio had', () => {
  const map = schemeKeymap('openfilm', WIN);
  const key = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), map, WIN);
  /* the four tools Studio had */
  assert.equal(key('a'), 'select-mode');
  assert.equal(key('v'), 'select-mode');
  assert.equal(key('b'), 'split-mode');
  assert.equal(key('u'), 'pen-mode');
  assert.equal(key('r'), 'brush-mode');
  /* the six added with the shared tool table */
  assert.equal(key('a', { shiftKey: true }), 'track-mode');
  assert.equal(key('b', { shiftKey: true }), 'ripple-mode');
  assert.equal(key('y'), 'slip-mode');
  assert.equal(key('h'), 'hand-mode');
  assert.equal(key('t'), 'text-mode');
  assert.equal(key('r', { shiftKey: true }), 'shape-mode');
  /* source placement */
  assert.equal(key(','), 'insert-source');
  assert.equal(key('.'), 'overwrite-source');
});

test('Premiere gets its own Pen key, and the magnet keeps Studio\'s second key', () => {
  const premiere = schemeKeymap('premiere', WIN);
  const key = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), premiere, WIN);
  assert.equal(key('p'), 'pen-mode');
  assert.deepEqual(schemeKeymap('premiere', WIN)['toggle-magnet'], ['shift+n']);
  assert.equal(key('n', { shiftKey: true }), 'toggle-magnet');
  assert.equal(key('c'), 'split-mode', 'the razor stays C');
  assert.equal(key('v'), 'select-mode', 'select stays V');
});

test('Final Cut Pro keeps the pen and brush reachable through OpenFilm\'s keys', () => {
  const fcp = schemeKeymap('fcp', WIN);
  const key = (k: string, mods: Partial<KeyPress> = {}) => actionOf(press(k, mods), fcp, WIN);
  assert.equal(key('u'), 'pen-mode');
  assert.equal(key('r'), 'brush-mode');
  assert.equal(key('b'), 'split-mode', 'the blade stays B');
  assert.equal(key('a'), 'select-mode', 'select stays A');
  assert.equal(key('t'), 'ripple-mode');
  assert.equal(key('t', { shiftKey: true }), 'text-mode');
  assert.equal(key('w'), 'insert-source');
  assert.equal(key('d'), 'overwrite-source');
});

test('a key another action has is reported before it replaces it, and replacing leaves no duplicate', () => {
  const openfilm = schemeKeymap('openfilm', WIN);
  assert.equal(conflictOf(openfilm, 'pen-mode', 'p', WIN), 'toggle-magnet');
  const premiere = schemeKeymap('premiere', WIN);
  assert.equal(conflictOf(premiere, 'split', 'p', WIN), 'pen-mode');
  assert.equal(conflictOf(premiere, 'pen-mode', 'p', WIN), null, 'its own key');
  assert.equal(conflictOf(openfilm, 'pen-mode', 'p', WIN), 'toggle-magnet');
  /* assigning P to the razor adds it there and takes it from the pen; both keep a key, neither uses P twice */
  const next = withKey(editable({ scheme: 'premiere', custom: {} }, WIN)!.prefs, 'custom1', 'split', 'p', WIN);
  const map = keymapOf(next, WIN);
  assert.deepEqual(map.split, ['mod+k', 'p']);
  assert.deepEqual(map['pen-mode'], []);
  assert.deepEqual(twice(map, WIN), []);
});

test('a custom scheme saves through JSON and resets to the scheme it came from', () => {
  const premiere = schemeKeymap('premiere', WIN);
  const ready = editable({ scheme: 'premiere', custom: {} }, WIN)!;
  assert.equal(ready.copiedTo, 'custom1');
  assert.equal(ready.prefs.scheme, 'custom1');
  assert.deepEqual(customKeymap(ready.prefs.custom.custom1!, WIN), premiere, 'the copy starts as the scheme');

  const changed = withKey(ready.prefs, 'custom1', 'pen-mode', 'mod+1', WIN);
  assert.deepEqual(keymapOf(changed, WIN)['pen-mode'], ['p', 'mod+1'], 'a key is added to the action\'s own');
  assert.deepEqual(schemeKeymap('premiere', WIN)['pen-mode'], ['p'], 'the built-in scheme is untouched');

  /* kept: a round trip through JSON reads back the same scheme and keys */
  const back = keyPrefsOf(JSON.parse(JSON.stringify(changed)));
  assert.deepEqual(back, changed);
  assert.deepEqual(keymapOf(back, WIN)['pen-mode'], ['p', 'mod+1']);

  /* reset: the custom scheme's keys are the scheme it was copied from once more */
  const reset = restoreDefaults(changed, 'custom1', WIN);
  assert.deepEqual(keymapOf(reset, WIN), premiere);
  assert.deepEqual(keymapOf(reset, WIN)['pen-mode'], ['p']);

  /* one combination at a time is taken away without touching the rest */
  const cleared = withoutKeys(changed, 'custom1', 'pen-mode', 'p', WIN);
  assert.deepEqual(keymapOf(cleared, WIN)['pen-mode'], ['mod+1']);
  assert.equal(actionOf(press('p'), keymapOf(cleared, WIN), WIN), null);
  const bare = withoutKeys(cleared, 'custom1', 'pen-mode', 'mod+1', WIN);
  assert.deepEqual(keymapOf(bare, WIN)['pen-mode'], []);
  assert.deepEqual(keymapOf(bare, WIN).split, premiere.split, 'the other actions stay');

  /* an empty custom slot is OpenFilm's, and an unknown scheme reads as OpenFilm's */
  assert.deepEqual(keymapOf({ ...DEFAULT_KEY_PREFS, scheme: 'custom3' }, WIN), schemeKeymap('openfilm', WIN));
  assert.deepEqual(keyPrefsOf({ scheme: 'nope' }), DEFAULT_KEY_PREFS);
  /* copying a custom scheme keeps its base, and editing it needs no second slot */
  assert.equal(editable(changed, WIN)?.copiedTo, null);
  assert.equal(copyOf(changed, 'custom1', WIN).base, 'premiere');
});

test('the scheme in use reads its custom keys, and a scheme added later fills in from its base', () => {
  const prefs: KeyPrefs = { scheme: 'custom2', custom: { custom2: { base: 'fcp', keys: { 'pen-mode': ['mod+2'] } } } };
  assert.deepEqual(keymapOf(prefs, WIN)['pen-mode'], ['mod+2']);
  assert.deepEqual(keymapOf(prefs, WIN)['overwrite-source'], ['d'], 'the rest from FCP');
  const keys = Object.fromEntries(ACTION_IDS.map((id) => [id, [...keymapOf(prefs, WIN)[id]]]));
  assert.deepEqual(customKeymap({ base: 'fcp', keys }, WIN), keymapOf(prefs, WIN));
});
