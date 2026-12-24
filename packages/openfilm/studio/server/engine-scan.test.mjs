/**
 * engine-scan.mjs is the one scan behind four rows in Settings (Tela / ACE / VoiceLab / IndexTTS). These tests pin the
 * part that is only this module's: which kinds are accepted, that a bad request is a 400 with a reason rather than a
 * 500, and that a Tela hit still carries its weight inventory (the other three engines' own tests cover the "is this
 * me?" half, and discover.test covers the walking).
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { engineScanRoute } from './engine-scan.mjs';

/** Calls the route the way the HTTP layer does: a request body, and whatever it answers. */
async function scan(body) {
  const req = /** @type {any} */ ({
    method: 'POST',
    [Symbol.asyncIterator]: async function* () { yield Buffer.from(JSON.stringify(body)); },
  });
  const res = /** @type {any} */ ({ statusCode: 0, headersSent: false, writeHead(code) { this.statusCode = code; }, end(text) { this.body = text; } });
  try {
    await engineScanRoute(req, res);
  } catch (e) {
    return { status: /** @type {any} */ (e).status, message: /** @type {any} */ (e).message };
  }
  return { status: res.statusCode, body: JSON.parse(res.body ?? '{}') };
}

/** A model root shaped the way one really is: an engine three levels down, plus an unrelated branch. */
function tree() {
  const root = mkdtempSync(join(tmpdir(), 'engine-scan-'));
  mkdirSync(join(root, 'other', 'deep'), { recursive: true });
  mkdirSync(join(root, 'HMXK', 'tela', 'app', 'bin'), { recursive: true });
  writeFileSync(join(root, 'HMXK', 'tela', 'app', 'bin', 'tela.exe'), '');
  return root;
}

test('an unknown engine kind is refused with a reason', async () => {
  const root = tree();
  try {
    const said = await scan({ kind: 'moss', root });
    assert.equal(said.status, 400);
    assert.match(String(said.message), /未知的引擎类型/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a scan without a root, or of a folder that is not there, is a 400 — not an empty answer', async () => {
  const root = tree();
  try {
    assert.equal((await scan({ kind: 'tela' })).status, 400);
    const missing = await scan({ kind: 'tela', root: join(root, 'nope') });
    assert.equal(missing.status, 400);
    assert.match(String(missing.message), /不存在/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a Tela hit carries the weight inventory the settings row shows', async () => {
  const root = tree();
  try {
    const said = await scan({ kind: 'tela', root });
    assert.equal(said.status, 200);
    assert.equal(said.body.kind, 'tela');
    assert.equal(said.body.found.length, 1);
    assert.equal(said.body.found[0].folder, join(root, 'HMXK', 'tela'));
    /* an empty folder has no weights: 0 of the 5 the lite bundle wants, and no base it can drive */
    assert.equal(said.body.found[0].weights, 0);
    assert.equal(said.body.found[0].of, 5);
    assert.deepEqual(said.body.found[0].bases, []);
    assert.equal(said.body.truncated, false);
    /* the unrelated branch was walked, the install's own tree was not (a hit is not descended into) */
    assert.ok(said.body.visited >= 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a folder with no Tela in it answers an empty list rather than an error', async () => {
  const root = mkdtempSync(join(tmpdir(), 'engine-scan-none-'));
  try {
    mkdirSync(join(root, 'a', 'b'), { recursive: true });
    const said = await scan({ kind: 'tela', root });
    assert.equal(said.status, 200);
    assert.deepEqual(said.body.found, []);
    assert.equal(said.body.visited, 3);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
