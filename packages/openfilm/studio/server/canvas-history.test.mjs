import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { writeCanvas } from './canvas.mjs';
import { MADE_FILE, addMade, canvasMadeRoute, noteMade, readMade } from './canvas-history.mjs';

test("what a board's making nodes were given is noted, and stays noted when the node is gone", async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-made-'));
  try {
    mkdirSync(join(root, 'assets/image'), { recursive: true });
    writeFileSync(join(root, 'assets/image/a.png'), 'a');
    writeFileSync(join(root, 'assets/image/b.png'), 'b');
    const node = { id: 'm', x: 0, y: 0, make: 'image', prompt: 'a fox at dawn', via: 'openfilm', model: 'gpt-image', versions: ['assets/image/a.png'] };
    await writeCanvas(root, { nodes: [node], edges: [] });
    await writeCanvas(root, { nodes: [{ ...node, versions: ['assets/image/a.png', 'assets/image/b.png', 'assets/image/gone.png'] }], edges: [] });
    await writeCanvas(root, { nodes: [], edges: [] });
    const made = await readMade(root);
    assert.deepEqual(made.map((m) => [m.path, m.make, m.prompt, m.model]), [
      ['assets/image/a.png', 'image', 'a fox at dawn', 'gpt-image'],
      ['assets/image/b.png', 'image', 'a fox at dawn', 'gpt-image'],
      ['assets/image/gone.png', 'image', 'a fox at dawn', 'gpt-image'],
    ]);
    /* shown newest first, only what is still in the project */
    const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
    const req = Object.assign(Readable.from([]), { method: 'GET' });
    assert.equal(await canvasMadeRoute(/** @type {any} */ (req), /** @type {any} */ (res), root, 'canvas-made', new URL('http://x/canvas-made')), true);
    assert.deepEqual(JSON.parse(res.body).made.map((m) => m.path), ['assets/image/b.png', 'assets/image/a.png']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a thing made without a board is noted as a board's is, tts among the kinds, and only once", async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-addmade-'));
  try {
    const before = Date.now();
    const first = await addMade(root, { path: 'assets/audio/dawn.mp3', make: 'tts', prompt: '  a fox at dawn  ', via: 'ai:krea2', model: 'moss-tts' });
    assert.equal(first.added, true);
    assert.deepEqual({ ...first.made, at: 0 }, { path: 'assets/audio/dawn.mp3', make: 'tts', prompt: 'a fox at dawn', via: 'ai:krea2', model: 'moss-tts', at: 0 });
    assert.ok(first.made.at >= before && first.made.at <= Date.now(), 'at is now when it is not given');

    /* the same path again is left as it was, whatever else is asked */
    const again = await addMade(root, { path: 'assets/audio/dawn.mp3', make: 'image', prompt: 'something else', at: 5 });
    assert.equal(again.added, false);
    assert.deepEqual(again.made, first.made);
    assert.deepEqual(await readMade(root), [first.made]);

    /* a prompt longer than the record keeps is cut, as a board's is */
    const long = await addMade(root, { path: 'assets/image/b.png', make: 'image', prompt: 'x'.repeat(600), at: 7 });
    assert.equal(long.made.prompt?.length, 400);
    assert.equal(long.made.at, 7);

    /* a board noting the same path afterwards does not note it twice (one file, one rule) */
    await writeCanvas(root, { nodes: [{ id: 'm', x: 0, y: 0, make: 'image', versions: ['assets/image/b.png'] }], edges: [] });
    assert.deepEqual((await readMade(root)).map((m) => m.path), ['assets/audio/dawn.mp3', 'assets/image/b.png']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('addMade refuses a path out of the project, a kind it does not note and a wrong time, and writes nothing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-addmade-bad-'));
  try {
    for (const path of ['/abs/x.png', 'C:\\x.png', 'assets\\x.png', '../x.png', 'assets/../x.png', 'assets//x.png', '.film/x.png', 'assets/.film/x.png', '', 'x'.repeat(1025), undefined, 42]) {
      await assert.rejects(() => addMade(root, { path, make: 'image' }), (e) => e.status === 400 && e.extra?.code === 'bad-made-path', `path ${String(path)}`);
    }
    for (const make of ['audio', 'IMAGE', '', undefined, null, 3]) {
      await assert.rejects(() => addMade(root, { path: 'assets/image/x.png', make }), (e) => e.status === 400 && e.extra?.code === 'bad-made-kind', `kind ${String(make)}`);
    }
    for (const at of ['12', null, Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      await assert.rejects(() => addMade(root, { path: 'assets/image/x.png', make: 'image', at }), (e) => e.status === 400 && e.extra?.code === 'bad-made-at', `at ${String(at)}`);
    }
    assert.deepEqual(await readMade(root), []);
    assert.throws(() => readFileSync(join(root, MADE_FILE)), 'nothing was written');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the record keeps 5000 at most, the oldest going, and a project without Studio's folder gets one", async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-addmade-max-'));
  try {
    /* a project that never had a board: no .film yet */
    const first = await addMade(root, { path: 'assets/image/first.png', make: 'image', at: 1 });
    assert.equal(first.added, true);
    const seeded = Array.from({ length: 5000 }, (_, i) => ({ path: `assets/image/n${i}.png`, make: 'image', at: i + 2 }));
    writeFileSync(join(root, MADE_FILE), JSON.stringify({ made: seeded }));
    const last = await addMade(root, { path: 'assets/image/last.png', make: 'video', at: 9999 });
    assert.equal(last.added, true);
    const made = await readMade(root);
    assert.equal(made.length, 5000);
    assert.equal(made[0].path, 'assets/image/n1.png', 'the oldest went');
    assert.equal(made.at(-1)?.path, 'assets/image/last.png', 'the newest is last');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('things landing together are all noted: each write reads what the one before it wrote', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-addmade-race-'));
  try {
    const landed = await Promise.all(Array.from({ length: 12 }, (_, i) => addMade(root, { path: `assets/image/r${i}.png`, make: 'image', at: i })));
    assert.deepEqual(landed.map((one) => one.added), Array.from({ length: 12 }, () => true));
    assert.deepEqual((await readMade(root)).map((m) => m.path).sort(), Array.from({ length: 12 }, (_, i) => `assets/image/r${i}.png`).sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('what this one does not note in the file is left as it is when it writes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-made-odd-'));
  try {
    mkdirSync(join(root, '.film'), { recursive: true });
    const good = { path: 'assets/image/good.png', make: 'image', at: 2 };
    const odd = { path: 'assets/image/odd.png', make: 'audio', at: 1 };
    const late = { path: 'assets/image/late.png', make: 'image', at: 'yesterday' };
    writeFileSync(join(root, MADE_FILE), JSON.stringify({ made: [good, odd, late] }));
    assert.deepEqual((await readMade(root)).map((m) => m.path), ['assets/image/good.png'], 'read through the filter');

    await addMade(root, { path: 'assets/image/new.png', make: 'image', at: 3 });
    await noteMade(root, { nodes: [{ id: 'm', x: 0, y: 0, make: 'image', versions: ['assets/image/board.png'] }] });
    const file = JSON.parse(readFileSync(join(root, MADE_FILE), 'utf8')).made;
    assert.deepEqual(file.map((m) => m.path), ['assets/image/good.png', 'assets/image/odd.png', 'assets/image/late.png', 'assets/image/new.png', 'assets/image/board.png'],
      'neither writer erased what it could not read');
    assert.deepEqual((await readMade(root)).map((m) => m.path), ['assets/image/good.png', 'assets/image/new.png', 'assets/image/board.png'], 'and the answers are the same as before');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a board saved while an AI result lands keeps both: every writer of the file waits for the one before it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-made-race-'));
  try {
    const node = (path) => ({ id: 'm', x: 0, y: 0, make: 'image', versions: [path] });
    /* no .film yet: the board's own write makes Studio's folder, as addMade does */
    for (let round = 0; round < 6; round++) {
      await Promise.all([
        noteMade(root, { nodes: [node(`assets/image/board${round}.png`)] }),
        addMade(root, { path: `assets/image/ai${round}.png`, make: 'image', at: round }),
      ]);
    }
    const want = Array.from({ length: 6 }, (_, r) => [`assets/image/board${r}.png`, `assets/image/ai${r}.png`]).flat().sort();
    assert.deepEqual((await readMade(root)).map((m) => m.path).sort(), want, 'neither the board nor the AI result was lost');
    /* and a board with nothing new to note still writes nothing */
    const before = readFileSync(join(root, MADE_FILE), 'utf8');
    await noteMade(root, { nodes: [node('assets/image/board0.png')] });
    await noteMade(root, { nodes: [] });
    assert.equal(readFileSync(join(root, MADE_FILE), 'utf8'), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});