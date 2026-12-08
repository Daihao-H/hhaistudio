import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { HttpError } from './http.mjs';
import { PROMPT_CONTENT_MAX, promptsRoute, readPrompts } from './prompts.mjs';

/** Studio's home for one test: prompts.json is written there, and nowhere else. */
const home = () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-prompts-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = dir;
  return { dir, close: () => { if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was; } };
};

const call = async (/** @type {string} */ method, /** @type {string} */ path, /** @type {unknown} */ body) => {
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { this.status = s; }, end(/** @type {string} */ b) { this.body = b; } };
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: `/api/prompts${path}` });
  try {
    await promptsRoute(/** @type {any} */ (req), /** @type {any} */ (res), path.split('?')[0].split('/').filter(Boolean));
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra ?? {}) } };
    throw e;
  }
};

test('a prompt is kept for every project: made, changed, found, removed, and written whole', async () => {
  const h = home();
  try {
    assert.deepEqual((await call('GET', '')).body, { prompts: [] }, 'none yet');
    const made = await call('POST', '', { title: '  Dawn  ', content: 'a fox at dawn', tags: ['fox', 'fox', ' ', 7] });
    assert.equal(made.status, 200);
    assert.match(made.body.id, /^p_[0-9a-f-]{12}$/);
    assert.deepEqual({ ...made.body, id: '', created: 0, updated: 0 }, { id: '', title: 'Dawn', content: 'a fox at dawn', tags: ['fox'], favorite: false, created: 0, updated: 0 });
    assert.equal(made.body.created, made.body.updated);

    const second = await call('POST', '', { content: 'a wolf at dusk', tags: ['wolf'] });
    const listed = await call('GET', '');
    assert.deepEqual(listed.body.prompts.map((/** @type {any} */ one) => one.content), ['a wolf at dusk', 'a fox at dawn'], 'newest first');

    const changed = await call('PUT', `/${made.body.id}`, { favorite: true, content: 'a fox at dawn, in the rain', title: '' });
    assert.deepEqual([changed.status, changed.body.content, changed.body.favorite, changed.body.title, changed.body.tags], [200, 'a fox at dawn, in the rain', true, undefined, ['fox']]);
    assert.ok(changed.body.updated >= made.body.updated);

    assert.deepEqual((await call('GET', '?favorite=1')).body.prompts.map((/** @type {any} */ one) => one.id), [made.body.id]);
    assert.deepEqual((await call('GET', '?tag=wolf')).body.prompts.map((/** @type {any} */ one) => one.id), [second.body.id]);
    assert.deepEqual((await call('GET', '?q=RAIN')).body.prompts.map((/** @type {any} */ one) => one.id), [made.body.id], 'the text, whatever its case');
    assert.deepEqual((await call('GET', '?q=dawn')).body.prompts.map((/** @type {any} */ one) => one.id), [made.body.id], 'a title too');
    assert.deepEqual((await call('GET', '?tag=nothing')).body.prompts, []);

    /* what is on disk is the list itself, newest first, in the one file of Studio's home */
    const written = JSON.parse(readFileSync(join(h.dir, 'prompts.json'), 'utf8'));
    assert.deepEqual(written.prompts.map((/** @type {any} */ one) => one.content), ['a wolf at dusk', 'a fox at dawn, in the rain']);
    assert.deepEqual((await readPrompts()).map((one) => one.id), written.prompts.map((/** @type {any} */ one) => one.id));

    assert.deepEqual(await call('DELETE', `/${made.body.id}`), { status: 200, body: { ok: true } });
    assert.deepEqual((await call('GET', '')).body.prompts.map((/** @type {any} */ one) => one.id), [second.body.id]);
    assert.equal((await call('DELETE', `/${made.body.id}`)).status, 404);
    assert.equal((await call('PUT', `/${made.body.id}`, { favorite: false })).status, 404);
    assert.equal((await call('PUT', `/${made.body.id}`, { favorite: false })).body.code, 'no-prompt');
  } finally { h.close(); }
});

test('a prompt without text, or with too much of it, is refused; nothing is written', async () => {
  const h = home();
  try {
    for (const body of [{ content: '' }, { content: '   ' }, { content: 7 }, {}, { content: 'x'.repeat(PROMPT_CONTENT_MAX + 1) }]) {
      const refused = await call('POST', '', body);
      assert.equal(refused.status, 400, JSON.stringify(body).slice(0, 40));
      assert.equal(refused.body.code, 'bad-request');
    }
    const kept = await call('POST', '', { content: 'x'.repeat(PROMPT_CONTENT_MAX) });
    assert.equal(kept.status, 200, 'the longest one is kept whole');
    assert.equal(kept.body.content.length, PROMPT_CONTENT_MAX);
    assert.equal((await call('PUT', `/${kept.body.id}`, { content: 'y'.repeat(PROMPT_CONTENT_MAX + 1) })).status, 400);
    assert.equal((await call('GET', '?q=yyy')).body.prompts.length, 0, 'the refused change was not written');
    assert.equal((await call('POST', '', { content: 'tags', tags: Array.from({ length: 40 }, (_, i) => `t${i}`) })).body.tags.length, 20, 'no more than twenty tags');
    assert.equal((await call('GET', '/nonsense')).body.code, 'no-such-api');
    assert.equal((await call('PATCH', '')).body.code, 'no-such-api');
  } finally { h.close(); }
});

test('two prompts saved together are both kept, and a file that is not a list of prompts reads as none', async () => {
  const h = home();
  try {
    const made = await Promise.all(Array.from({ length: 8 }, (_, i) => call('POST', '', { content: `prompt ${i}` })));
    assert.equal(new Set(made.map((one) => one.body.id)).size, 8);
    assert.equal((await readPrompts()).length, 8);
    writeFileSync(join(h.dir, 'prompts.json'), JSON.stringify({ prompts: [{ id: 'p_x', content: 'kept', created: 5 }, { id: 7 }, 'nope', null, { content: 'no id', created: 6 }] }));
    assert.deepEqual((await readPrompts()).map((one) => one.content), ['kept']);
    writeFileSync(join(h.dir, 'prompts.json'), 'not json at all');
    assert.deepEqual(await readPrompts(), []);
  } finally { h.close(); }
});
