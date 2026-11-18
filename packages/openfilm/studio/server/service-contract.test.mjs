// @ts-check
/**
 * The service contract as the code speaks it now (phase 2, service decoupling — reference only, not scheduled).
 *
 * The decoupling plan (docs/PHASE2-SERVICE-DECOUPLING.md §2.2) and the brand scope (docs/brand-scope/BRANDING-SCOPE.md
 * §4.2) fix the boundary as C1–C10: six HTTP endpoints, one authorization page, three address variables. This file
 * pins that boundary against the running code — what is asked, where, with which key and which body — so that a
 * change in any of them shows up here first, and so whoever builds the gateway later has the exact request shapes.
 *
 * Nothing here talks to the upstream: a mock service on 127.0.0.1 answers every call, and the requests are kept.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* the Studio home of this test: its own settings, never the person's */
const HOME = mkdtempSync(join(tmpdir(), 'hhai-contract-home-'));
process.env.OPENFILM_HOME = HOME;
process.env.OPENFILM_SHARED_HOME = HOME;

/** A mock service: every request is kept, and `reply` answers each. */
const seen = [];
/** the paths the service base was asked for: the upstream calls the code makes */
const inventory = new Set();
/** @type {(call: { method: string, path: string, url: URL, headers: Record<string, string>, body: string }) => any} */
let reply = () => ({ status: 404, body: { message: 'no answer' } });

const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const call = { method: req.method ?? 'GET', path: url.pathname, url, headers: req.headers, body: Buffer.concat(chunks).toString() };
  seen.push(call);
  if (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/api/')) inventory.add(`${call.method} ${url.pathname}`);
  const answer = await reply(call);
  res.writeHead(answer.status ?? 200, { 'content-type': 'application/json' }).end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
/* the one address every service call goes to — set before the modules are read: a provider fixes its base when it is
   first read (providers/openfilm.mjs SITE), so an address set later would be ignored and the upstream called */
process.env.OPENFILM_API_URL = origin;

after(() => {
  server.close();
  rmSync(HOME, { recursive: true, force: true });
});

/* the modules, read after the address is set: what a provider publishes is fixed when it is first read */
const provider = (await import('./providers/openfilm.mjs')).default;
const account = await import('./account.mjs');
const keys = await import('./keys.mjs');
const signIn = await import('./sign-in.mjs');
const semantic = await import('../../src/library-semantic.mjs');
const community = await import('./community-library.mjs');

/** The last request to a path. */
const last = (path) => [...seen].reverse().find((c) => c.path === path);

/** The body of a request, as JSON. */
const bodyOf = (call) => JSON.parse(call.body);

test('C1/C10: the pages and endpoints the provider publishes all come from one base', async () => {
  assert.equal(provider.id, 'openfilm', 'the provider id is an internal identifier and stays');
  assert.equal(provider.env, 'OPENFILM_API_KEY');
  assert.equal(provider.keysUrl, `${origin}/account`, 'C10: the page the key is seen at');
  assert.equal(provider.billingUrl, `${origin}/account`, 'C10: the page the balance is topped up at');
  assert.equal(provider.signIn.page, `${origin}/account/connect`, 'C1: the authorization page');
  assert.equal(provider.signIn.token, `${origin}/api/connect/token`, 'C2: where the code is traded for the key');
  assert.equal(provider.signIn.revoke, `${origin}/api/connect/revoke`, 'C3: where the key is given back');
  /* the token shape is a contract of its own: the client refuses anything else */
  assert.throws(() => provider.checkKey('sk-not-an-openfilm-key'), /ofk_/);
  assert.doesNotThrow(() => provider.checkKey('ofk_contract'));
});

test('C1/C2/C3: signing in trades the code for the key at the token endpoint, and gives it back on the way out', async () => {
  seen.length = 0;
  let challenge = '';
  reply = (call) => {
    if (call.path !== '/api/connect/token') return { status: 404, body: {} };
    /* the service checks the verifier against the challenge the browser carried */
    const body = bodyOf(call);
    const ok = body.code === 'the-code' && createHash('sha256').update(body.verifier).digest('base64url') === challenge;
    return { status: ok ? 200 : 400, body: ok ? { token: 'ofk_contract', email: 'a@example.com' } : { message: 'The sign-in expired.' } };
  };
  let opened = '';
  let got = null;
  await signIn.startSignIn(provider, { openBrowser: (url) => { opened = url; }, done: async (have) => { got = have; } });
  const page = new URL(opened);
  challenge = page.searchParams.get('challenge') ?? '';
  assert.equal(page.pathname, '/account/connect', 'C1: the authorization page');
  assert.deepEqual([...page.searchParams.keys()].sort(), ['challenge', 'device', 'port', 'state'], 'C1: the four parameters it carries');
  assert.equal(page.searchParams.has('verifier'), false, 'the verifier never leaves this computer');

  const back = await fetch(`http://127.0.0.1:${page.searchParams.get('port')}/callback?state=${page.searchParams.get('state')}&code=the-code`, { redirect: 'manual' });
  assert.equal(back.status, 302);
  assert.equal(back.headers.get('location'), `${origin}/account/connect?result=connected`);
  assert.deepEqual(got, { key: 'ofk_contract', email: 'a@example.com' });

  const traded = last('/api/connect/token');
  assert.equal(traded?.method, 'POST', 'C2: the code is traded by posting it');
  assert.equal(traded?.headers.authorization, undefined, 'C2: no key yet, so none is sent');
  assert.deepEqual(Object.keys(bodyOf(traded)).sort(), ['code', 'verifier'], 'C2: the code and the verifier, nothing else');
  assert.equal(typeof bodyOf(traded).verifier, 'string');

  await signIn.signOut(provider, 'ofk_contract');
  const revoked = last('/api/connect/revoke');
  assert.equal(revoked?.method, 'POST', 'C3: the key is given back by posting');
  assert.equal(revoked?.headers.authorization, 'Bearer ofk_contract');
});

test('C4: the model catalogue is asked for at /v1/agent/models, with the key, and a refusal says so', async () => {
  seen.length = 0;
  const catalogue = { default: 'deepseek/deepseek-v4.1-flash-1017', data: [{ id: 'deepseek/deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash' }] };
  reply = (call) => (call.path === '/v1/agent/models'
    ? { status: 200, body: catalogue }
    : { status: 404, body: {} });

  await keys.changeSettings((s) => { s.keys.openfilm = 'ofk_contract'; s.accounts.openfilm = 'a@example.com'; });
  const state = await account.desktopAccount({ fresh: true });
  assert.equal(state.baseUrl, `${origin}/v1/agent`, 'the catalogue is under /v1/agent');
  assert.equal(state.key, 'ofk_contract');
  assert.equal(state.email, 'a@example.com');
  assert.equal(state.connection?.status, 200);

  const asked = last('/v1/agent/models');
  assert.equal(asked?.method, 'GET', 'C4: the catalogue is read');
  assert.equal(asked?.headers.authorization, 'Bearer ofk_contract', 'C4: with the key');
  assert.equal(asked?.headers.redirect, undefined, 'the key is never redirected elsewhere');

  reply = (call) => (call.path === '/v1/agent/models' ? { status: 401, body: { message: 'Invalid key' } } : { status: 404, body: {} });
  const refused = await account.desktopAccount({ fresh: true });
  assert.equal(refused.connection?.status, 401);
  assert.equal(refused.connection?.error, 'Invalid key');
  assert.equal(refused.connection?.catalog, null, 'nothing is taken for an answer it did not get');
});

test('E1: the service address comes from the environment alone; without it, the upstream is the one called', async () => {
  await keys.changeSettings((s) => { delete s.keys.openfilm; delete s.accounts.openfilm; });
  const before = process.env.OPENFILM_API_URL;
  process.env.OPENFILM_API_URL = '';
  try {
    const state = await account.desktopAccount();
    assert.equal(state.baseUrl, 'https://openfilm.dev/v1/agent', 'E1: no address in the environment, the upstream answers');
  } finally {
    process.env.OPENFILM_API_URL = before;
  }
});

test('C6/C7: the media catalogue and the media task are asked for at the media endpoints', async () => {
  seen.length = 0;
  reply = (call) => {
    if (call.path === '/v1/media/models') return { status: 200, body: { models: { tts: [{ id: 'elevenlabs/eleven_v4', name: 'ElevenLabs v4' }] } } };
    if (call.path === '/v1/media/run' && call.method === 'POST') return { status: 202, body: { status: 'running' } };
    if (call.path === '/v1/media/run') return { status: 200, body: { files: [{ path: 'assets/video/a.mp4', base64: Buffer.from('mp4').toString('base64') }], index: [], receipt: {} } };
    return { status: 404, body: {} };
  };
  await provider.refresh({ force: true });
  const catalogue = last('/v1/media/models');
  assert.equal(catalogue?.method, 'GET', 'C6: the media catalogue is read');
  assert.equal(catalogue?.headers.authorization, undefined, 'C6: without a key');

  const ctx = { key: 'ofk_contract', root: '/project', signal: new AbortController().signal, say: () => {}, read: async () => { throw new Error('no file'); } };
  const result = await provider.run('video', { prompt: 'a cat on a mat' }, ctx);
  assert.equal(Buffer.from(result.files[0].bytes).toString(), 'mp4');

  const posted = seen.find((c) => c.path === '/v1/media/run' && c.method === 'POST');
  assert.equal(posted?.headers.authorization, 'Bearer ofk_contract', 'C7: the task is run with the key');
  assert.equal(posted?.headers.prefer, 'respond-async', 'C7: the service answers later');
  assert.match(posted?.headers['idempotency-key'] ?? '', /^[0-9a-f-]{36}$/, 'C7: the task carries an idempotency key');
  const body = bodyOf(posted);
  assert.equal(body.verb, 'video');
  assert.deepEqual(body.inputs, [], 'C7: the files it names are sent with it');
  assert.deepEqual(body.args, { prompt: 'a cat on a mat' });

  const asked = last('/v1/media/run');
  assert.equal(asked?.method, 'GET', 'C7: the answer is asked for again');
  assert.equal(asked?.url.searchParams.get('key'), posted?.headers['idempotency-key'], 'C7: asked for by the idempotency key');
  assert.equal(asked?.headers.authorization, 'Bearer ofk_contract');
});

test('C8: the library search is asked for at /v1/library/search, without a key, and only for what was asked', async () => {
  seen.length = 0;
  reply = (call) => (call.path === '/v1/library/search'
    ? { status: 200, body: { found: [['sounds/a', 0.9], ['sounds/c', 0.7]] } }
    : { status: 404, body: {} });

  /* C8: by default the search words do not leave this computer at all */
  writeFileSync(join(HOME, 'providers.json'), JSON.stringify({}), { mode: 0o600 });
  assert.equal(await semantic.nearest('a quiet bell', 'sound', 20), null, 'C8: nothing is asked until the person says so');
  assert.equal(seen.filter((c) => c.path === '/v1/library/search').length, 0, 'C8: the service was not asked');

  /* C8: the person says so */
  writeFileSync(join(HOME, 'providers.json'), JSON.stringify({ librarySemanticRemote: true }), { mode: 0o600 });
  const found = await semantic.nearest('a bright bell', 'sound', 20);
  assert.deepEqual(found, [['sounds/a', 0.9], ['sounds/c', 0.7]]);
  const asked = last('/v1/library/search');
  assert.equal(asked?.method, 'POST', 'C8: the search is posted');
  assert.equal(asked?.headers.authorization, undefined, 'C8: without a key');
  assert.deepEqual(bodyOf(asked), { text: 'a bright bell', cat: 'sound', limit: 20 }, 'C8: the words and the category alone');
  assert.equal(semantic.SEARCH_TIMEOUT_MS, 2500, 'C8: a service that does not answer in time is passed over');
});

test('C9: the community library is asked for at its own endpoint; the community address wins over the library one', async (t) => {
  const asked = [];
  const realFetch = globalThis.fetch;
  const testContext = process.env.NODE_TEST_CONTEXT;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  /* the guard that keeps a test off the network is lifted here on purpose: the address itself is what is asserted */
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => {
    if (testContext !== undefined) process.env.NODE_TEST_CONTEXT = testContext;
    globalThis.fetch = realFetch;
    delete process.env.OPENFILM_LIBRARY_URL;
    delete process.env.OPENFILM_COMMUNITY_LIBRARY_URL;
  });

  /* the address as it is when nothing says otherwise */
  globalThis.fetch = async (url) => { asked.push(String(url)); return new Response('{"version":1,"items":[]}', { status: 200 }); };
  await community.refreshCommunity();
  assert.equal(asked.at(-1), 'https://openfilm.dev/library/community/v1/catalog.json', 'C9: the library address, with the community path under it');

  /* the library address says where the community library is */
  process.env.OPENFILM_LIBRARY_URL = `${origin}/library`;
  now += 61_000;
  globalThis.fetch = realFetch;
  await community.refreshCommunity();
  assert.equal(new URL(seen.at(-1)?.url ?? '').pathname, '/library/community/v1/catalog.json');

  /* the community address says it more directly, and wins */
  process.env.OPENFILM_COMMUNITY_LIBRARY_URL = `${origin}/community`;
  now += 61_000;
  await community.refreshCommunity();
  assert.equal(new URL(seen.at(-1)?.url ?? '').pathname, '/community/catalog.json', 'C9: the community address wins over the library one');
});

test('the whole surface the service base is asked for, as it is now', () => {
  assert.deepEqual([...inventory].sort(), [
    'GET /v1/agent/models',
    'GET /v1/media/models',
    'GET /v1/media/run',
    'POST /api/connect/revoke',
    'POST /api/connect/token',
    'POST /v1/library/search',
    'POST /v1/media/run',
  ], 'every path the service base is asked for, and nothing else');
});

test('H2: "no balance left" is a set of words and statuses, and a plan that does not include it is not one', async () => {
  const { outOfBalance, noBalance } = await import('./providers/common.mjs');
  /* every way a service says its account has no balance left */
  assert.ok(outOfBalance(402, ''), '402 is one, whatever the words');
  assert.ok(outOfBalance(432, ''), 'a plan limit is one');
  assert.ok(outOfBalance(433, ''), 'a pay-as-you-go limit is one');
  assert.ok(outOfBalance(429, '{"error":{"message":"You exceeded your current quota.","type":"insufficient_quota"}}'), 'insufficient_quota');
  assert.ok(outOfBalance(401, '{"detail":{"status":"quota_exceeded"}}'), 'quota_exceeded');
  assert.ok(outOfBalance(403, '{"detail":"User is locked. Reason: Exhausted balance."}'), 'exhausted balance');
  assert.ok(outOfBalance(429, '{"error":{"message":"Your prepayment credits are depleted."}}'), 'credits are depleted');
  assert.ok(outOfBalance(402, 'insufficient_credits'), 'insufficient_credits');
  assert.ok(outOfBalance(402, 'insufficient balance'), 'insufficient balance');
  assert.ok(outOfBalance(402, 'credit balance is too low'), 'credit balance is too low');
  /* what is not one: a plain rate limit, a wrong key, a plan that does not include the feature */
  assert.ok(!outOfBalance(429, '{"error":{"message":"Rate limit reached","type":"rate_limit_exceeded"}}'));
  assert.ok(!outOfBalance(429, '{"error":{"message":"Resource has been exhausted"}}'));
  assert.ok(!outOfBalance(401, '{