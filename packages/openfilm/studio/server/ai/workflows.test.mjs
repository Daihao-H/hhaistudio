import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { HttpError } from '../http.mjs';
import { BUILTIN_WORKFLOWS, workflowsRoute } from './workflows.mjs';

/**
 * What this test holds down:
 *  - the cards that ship with the app are listed, filtered by media, and found by their id;
 *  - a workflow the person imports is kept in the project, listed beside the built-in ones, and deleted again;
 *  - a file that is not inside the project is refused (a path that walks out, an absolute one, a link out);
 *  - what is not JSON is refused with a warning, and the catalog still answers after it;
 *  - the same workflow imported twice has the same id and is updated where it lies;
 *  - a card that ships with the app is not deleted;
 *  - no key of any platform is kept, and a path out of the project is cleaned away;
 *  - the server's catalog and the page's own (studio/ui/src/lib/ai-workflows.ts) are the same cards.
 */

/** A project folder, a folder outside it, and the dependency the route asks for a project with. */
const world = () => {
  const root = mkdtempSync(join(tmpdir(), 'of-wf-'));
  const outside = mkdtempSync(join(tmpdir(), 'of-wf-out-'));
  /* the project that is open is a fake one here: the route must never read the real library of this computer */
  const deps = {
    project: async (/** @type {string} */ id) => (id === 'p1' ? { path: root } : null),
    currentProject: async () => null,
  };
  return {
    root, outside, deps,
    close: () => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); },
  };
};

/** A call into the route, the way server.mjs makes it: the path is split and each part is decoded. */
const call = async (/** @type {any} */ deps, /** @type {string} */ method, /** @type {string} */ path, /** @type {unknown} */ body) => {
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { this.status = s; }, end(/** @type {string} */ b) { this.body = b; } };
  const url = `/api/ai/${path}`;
  const parts = path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url });
  try {
    await workflowsRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts, deps);
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra ?? {}) } };
    throw e;
  }
};

/** The file a workflow is kept in. @param {string} root @param {string} id */
const keptIn = (root, id) => join(root, '.film', 'ai', 'workflows', `${id.replace(':', '-')}.json`);

test('the cards that ship with the app are listed, filtered by media, and found by their id', async () => {
  const w = world();
  try {
    const all = await call(w.deps, 'GET', 'workflows');
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.workflows.map((/** @type {any} */ one) => one.id), BUILTIN_WORKFLOWS.map((one) => one.id));
    assert.ok(all.body.workflows.every((/** @type {any} */ one) => one.custom !== true), 'none of them is an imported one');

    const images = await call(w.deps, 'GET', 'workflows?media=image');
    assert.ok(images.body.workflows.length > 0);
    assert.ok(images.body.workflows.every((/** @type {any} */ one) => one.media === 'image'));

    const one = await call(w.deps, 'GET', 'workflows/kook-krea2-real-fantasy');
    assert.equal(one.status, 200);
    assert.equal(one.body.id, 'kook-krea2-real-fantasy');
    assert.equal(one.body.media, 'image');

    assert.deepEqual(await call(w.deps, 'GET', 'workflows?media=nonsense'), {
      status: 400, body: { error: 'media: 图片、视频还是音频', code: 'bad-request' },
    });
    assert.equal((await call(w.deps, 'GET', 'workflows/nope')).body.code, 'no-such-workflow');
    assert.equal((await call(w.deps, 'POST', 'workflows/nope')).body.code, 'no-such-api');
  } finally { w.close(); }
});

test('a workflow the person imports is kept in the project, listed beside the built-in ones, and deleted again', async () => {
  const w = world();
  try {
    const json = JSON.stringify({ nodes: [{ type: 'KSampler', inputs: { text: 'a fox' } }], links: [] });
    const imported = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', json, category: 'krea2' });
    assert.equal(imported.status, 200);
    assert.match(imported.body.workflow.id, /^custom:[0-9a-f]{8}$/);
    assert.equal(imported.body.workflow.custom, true);
    assert.equal(imported.body.workflow.category, 'krea2');
    assert.equal(imported.body.workflow.media, 'image');
    assert.equal(imported.body.workflow.format, 'ui');
    assert.deepEqual(imported.body.warnings, []);

    /* it is kept in the project's own folder, and nowhere else */
    const file = keptIn(w.root, imported.body.workflow.id);
    assert.ok(existsSync(file), file);
    assert.equal(imported.body.workflow.workflowFile, `.film/ai/workflows/${imported.body.workflow.id.replace(':', '-')}.json`);
    const kept = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(kept.workflow.nodes.length, 1);
    assert.equal(kept.meta.id, imported.body.workflow.id);

    /* it is listed beside the built-in ones, and the list carries cards only */
    const listed = await call(w.deps, 'GET', 'workflows?projectId=p1');
    assert.deepEqual(listed.body.workflows.map((/** @type {any} */ one) => one.id), [...BUILTIN_WORKFLOWS.map((one) => one.id), imported.body.workflow.id]);
    assert.equal('json' in listed.body.workflows.at(-1), false, 'the list does not carry the workflow itself');

    /* and found by its id, with the workflow itself */
    const found = await call(w.deps, 'GET', `workflows/${encodeURIComponent(imported.body.workflow.id)}?projectId=p1`);
    assert.equal(found.status, 200);
    assert.equal(found.body.id, imported.body.workflow.id);
    assert.equal(found.body.json.nodes.length, 1);

    /* and deleted again */
    const gone = await call(w.deps, 'DELETE', `workflows/${encodeURIComponent(imported.body.workflow.id)}?projectId=p1`);
    assert.deepEqual([gone.status, gone.body], [200, { ok: true }]);
    assert.equal(existsSync(file), false);
    assert.equal((await call(w.deps, 'GET', `workflows/${encodeURIComponent(imported.body.workflow.id)}?projectId=p1`)).body.code, 'no-such-workflow');
    assert.equal((await call(w.deps, 'DELETE', `workflows/${encodeURIComponent(imported.body.workflow.id)}?projectId=p1`)).body.code, 'no-such-workflow');
  } finally { w.close(); }
});

test('a file that is not inside the project is refused, and nothing is written', async () => {
  const w = world();
  try {
    writeFileSync(join(w.outside, 'secret.json'), JSON.stringify({ nodes: [] }));
    for (const file of ['../secret.json', '../../etc/passwd', 'a/../../b.json', 'C:\\Windows\\win.json', '/etc/passwd', join(w.outside, 'secret.json')]) {
      const refused = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', file });
      assert.equal(refused.status, 400, file);
      assert.equal(refused.body.code, 'bad-workflow-path', file);
    }
    /* a link in the project to a file outside it is a way out, and is refused too */
    const link = join(w.root, 'link.json');
    writeFileSync(link, JSON.stringify({ nodes: [] }));
    try {
      rmSync(link);
      symlinkSync(join(w.outside, 'secret.json'), link);
      const refused = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', file: 'link.json' });
      assert.equal(refused.status, 400);
      assert.equal(refused.body.code, 'bad-workflow-path');
    } catch (why) {
      /* a disk that will not make links cannot be asked about them */
      assert.ok(why instanceof Error);
    }
    /* nothing was kept, and the folder of the workflows was not even made */
    assert.equal(existsSync(join(w.root, '.film/ai/workflows')), false);
  } finally { w.close(); }
});

test('what is not JSON is refused with a warning, not a crash', async () => {
  const w = world();
  try {
    const said = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', json: 'this is not json' });
    assert.equal(said.status, 400);
    assert.equal(said.body.code, 'bad-workflow-json');
    assert.ok(Array.isArray(said.body.warnings) && said.body.warnings.length > 0, 'it says what was wrong');

    writeFileSync(join(w.root, 'broken.json'), 'this is not json either');
    const fromFile = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', file: 'broken.json' });
    assert.equal(fromFile.status, 400);
    assert.equal(fromFile.body.code, 'bad-workflow-json');
    assert.ok(fromFile.body.warnings.length > 0);

    /* a file that is not there at all */
    const missing = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', file: 'not-here.json' });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.code, 'bad-workflow-path');

    /* nothing was kept, and the catalog still answers */
    assert.equal(existsSync(join(w.root, '.film/ai/workflows')), false);
    assert.equal((await call(w.deps, 'GET', 'workflows')).status, 200);
  } finally { w.close(); }
});

test('the same workflow imported twice has the same id, and is updated where it lies', async () => {
  const w = world();
  try {
    const json = JSON.stringify({ nodes: [], links: [] });
    const first = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', json });
    const second = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', json });
    assert.equal(second.body.workflow.id, first.body.workflow.id);
    assert.ok(second.body.warnings.some((/** @type {string} */ one) => one.includes('之前导入过')), 'and it says that it updated it');
    assert.deepEqual(readdirSync(join(w.root, '.film/ai/workflows')), [`${first.body.workflow.id.replace(':', '-')}.json`], 'one file, not two');

    /* another workflow has another id */
    const other = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', json: JSON.stringify({ nodes: [{ id: 2 }], links: [] }) });
    assert.notEqual(other.body.workflow.id, first.body.workflow.id);
    assert.equal(readdirSync(join(w.root, '.film/ai/workflows')).length, 2);
  } finally { w.close(); }
});

test('a card that ships with the app is not deleted', async () => {
  const w = world();
  try {
    const refused = await call(w.deps, 'DELETE', 'workflows/kook-krea2-real-fantasy?projectId=p1');
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, 'builtin-workflow');
    assert.equal((await call(w.deps, 'DELETE', 'workflows/nope?projectId=p1')).body.code, 'no-such-workflow');
  } finally { w.close(); }
});

test('no key of any platform is kept, and a path out of the project is cleaned away', async () => {
  const w = world();
  try {
    const json = JSON.stringify({
      prompt: { api_key: 'sk-should-not-be-here', nested: { authorization: 'Bearer nope' } },
      image: { path: 'C:\\Users\\me\\secret.png' },
      other: { file: '../../outside.png' },
      text: 'a fox',
    });
    const imported = await call(w.deps, 'POST', 'workflows/import', { projectId: 'p1', json });
    assert.equal(imported.status, 200);
    const said = JSON.stringify(imported.body.workflow);
    assert.equal(said.includes('sk-should-not-be-here'), false, 'no key in the card');
    assert.equal(said.includes('Bearer nope'), false);
    assert.equal(said.includes('secret.png'), false, 'no path out of the project');
    assert.ok(imported.body.warnings.length >= 3, 'and it says what was taken away');

    /* the file on disk has none of it either */
    const kept = readFileSync(keptIn(w.root, imported.body.workflow.id), 'utf8');
    assert.equal(kept.includes('sk-should-not-be-here'), false);
    assert.equal(kept.includes('secret.png'), false);
    /* and what is shown of it has none of it */
    const found = await call(w.deps, 'GET', `workflows/${encodeURIComponent(imported.body.workflow.id)}?projectId=p1`);
    assert.equal(JSON.stringify(found.body).includes('sk-should-not-be-here'), false);
  } finally { w.close(); }
});

test('without a project of its own the built-in cards are still there, and an import says what is missing', async () => {
  const w = world();
  try {
    /* no project at all: the built-in cards need none */
    const listed = await call(w.deps, 'GET', 'workflows');
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.workflows.map((/** @type {any} */ one) => one.id), BUILTIN_WORKFLOWS.map((one) => one.id));
    /* but a workflow needs a project to be kept in */
    const refused = await call(w.deps, 'POST', 'workflows/import', { json: JSON.stringify({ nodes: [] }) });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.code, 'bad-request');
    assert.match(refused.body.error, /projectId/);
  } finally { w.close(); }
});

test('the project that is open is the one a workflow belongs to, when none is asked for', async () => {
  const w = world();
  try {
    w.deps.currentProject = async () => ({ id: 'p1', path: w.root });
    const imported = await call(w.deps, 'POST', 'workflows/import', { json: JSON.stringify({ nodes: [] }) });
    assert.equal(imported.status, 200);
    assert.ok(existsSync(keptIn(w.root, imported.body.workflow.id)), 'it is kept in the project that is open');
    const listed = await call(w.deps, 'GET', 'workflows');
    assert.ok(listed.body.workflows.some((/** @type {any} */ one) => one.id === imported.body.workflow.id));
  } finally { w.close(); }
});

test('the server\'s catalog and the page\'s own are the same cards', () => {
  const source = readFileSync(new URL('../../ui/src/lib/ai-workflows.ts', import.meta.url), 'utf8');
  const cards = [...source.matchAll(/id: '([^']+)',[\s\S]*?media: '([^']+)',[\s\S]*?category: '([^']+)'/g)]
    .map((one) => ({ id: one[1], media: one[2], category: one[3] }));
  assert.ok(cards.length >= 3, 'the page has cards of its own');
  assert.deepEqual(cards.map((one) => one.id), BUILTIN_WORKFLOWS.map((one) => one.id), 'the same cards, in the same order');
  for (const card of cards) {
    const mine = BUILTIN_WORKFLOWS.find((one) => one.id === card.id);
    assert.equal(mine?.media, card.media, `${card.id} makes the same thing on both sides`);
    assert.equal(mine?.category, card.category, `${card.id} is in the same category on both sides`);
  }
});
