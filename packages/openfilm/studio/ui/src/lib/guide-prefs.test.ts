/**
 * The guides over the picture (components/StageGuides) as a preference: on until the person says otherwise, and a
 * choice already kept is read back as it was stored — a guide turned off stays off, the new default never overrides it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

/* The set is kept on this machine; in Node there is no localStorage, so one is stood in for it. */
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, String(value)); },
  removeItem: (key: string) => { store.delete(key); },
  clear: () => { store.clear(); },
  key: (index: number) => [...store.keys()][index] ?? null,
  get length() { return store.size; },
} as Storage;

const KEY = 'openfilm.preview.guides.v1';

/* A page reads the set once and keeps it: each scenario below is a page of its own, opened fresh (the same module,
   imported under a different query, so its first read happens after this scenario's storage is in place). */
let page = 0;
async function fresh(): Promise<Record<string, any>> {
  return import(`./guide-prefs.ts?page=${++page}`);
}

test('a machine that never stored the guides opens with all of them on, and reading is not a choice stored', async () => {
  store.clear();
  const { readGuides, DEFAULT_GUIDES } = await fresh();
  assert.deepEqual({ ...DEFAULT_GUIDES }, { title: true, action: true, thirds: true }, 'the guides are on by default');
  assert.deepEqual({ ...readGuides() }, { title: true, action: true, thirds: true });
  assert.equal(readGuides(), readGuides(), 'the same set every read, so the viewer is not redrawn in a loop');
  assert.equal(store.get(KEY), undefined, 'the default is not written down: it is what "never chosen" means');
});

test('a set already kept is read as it is: a guide turned off is not turned back on by the default', async () => {
  store.clear();
  store.set(KEY, JSON.stringify({ title: false, action: false, thirds: false }));
  const { readGuides } = await fresh();
  assert.deepEqual({ ...readGuides() }, { title: false, action: false, thirds: false }, 'the person\'s false wins');
  assert.equal(store.get(KEY), JSON.stringify({ title: false, action: false, thirds: false }), 'and is left as it was');
});

test('a stored set fills in only what it does not have: a field that is missing takes the default', async () => {
  const { guidesFromStored } = await fresh();
  assert.deepEqual(guidesFromStored({ thirds: false }), { title: true, action: true, thirds: false });
  assert.deepEqual(guidesFromStored({ title: false, action: 'yes' }), { title: false, action: true, thirds: true }, 'a field that is not a boolean is no choice');
  assert.equal(guidesFromStored(null), null);
  assert.equal(guidesFromStored('1'), null);
  assert.equal(guidesFromStored([true, true, true]), null);
});

test('a change is kept under the guides\' own key and a page opened after it draws the same', async () => {
  store.clear();
  const { writeGuides, readGuides } = await fresh();
  writeGuides({ title: true, action: false, thirds: false });
  assert.equal(store.get(KEY), JSON.stringify({ title: true, action: false, thirds: false }));
  assert.deepEqual({ ...readGuides() }, { title: true, action: false, thirds: false });
  /* the next page, a restart or another window: it reads what was kept, not the default */
  const reopened = await fresh();
  assert.deepEqual({ ...reopened.readGuides() }, { title: true, action: false, thirds: false });
});
