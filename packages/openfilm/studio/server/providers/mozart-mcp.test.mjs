// @ts-check
/**
 * 登录一次、以后每次启动都还在：Mozart AI 的会话存在 Studio 的 home 里（mozart-mcp.json），
 * 下次打开软件时按文件恢复，不去动任何内存状态；过期了用 refresh token 静默续上，
 * 续不上（被吊销）才忘掉会话请人重新登录。`node --test` 跑它。
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accessToken, callTool, clearSession, readSession, sessionFile, writeSession } from './mozart-mcp.mjs';
import mozart from './mozartai.mjs';
import { providerKey } from '../keys.mjs';

/** 假的 Mozart：/oauth/token 换新令牌，/mcp 认令牌。`seen` 记下每次 /mcp 带来的令牌。 */
const seen = /** @type {string[]} */ ([]);
const tokens = { fresh: 'access-fresh', current: 'access-fresh' };
let tokenCalls = 0;
let url = '';

const server = createServer(async (req, res) => {
  const send = (/** @type {number} */ status, /** @type {unknown} */ body) => {
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };
  if (req.url === '/oauth/token') {
    tokenCalls += 1;
    const form = new URLSearchParams(await new Promise((done) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => done(raw));
    }));
    if (form.get('refresh_token') === 'denied') return send(400, { error: 'invalid_grant' });
    if (form.get('refresh_token') === 'flaky') return send(500, { error: 'server_error' });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access_token: tokens.fresh, refresh_token: 'good-2', expires_in: 3600 }));
    return;
  }
  if (req.url === '/mcp') {
    const raw = await new Promise((done) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => done(body));
    });
    const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    seen.push(token);
    if (token !== tokens.current) return send(401, { error: 'invalid_token' });
    const envelope = JSON.parse(raw || '{}');
    if (envelope.method === 'initialize') return send(200, { jsonrpc: '2.0', id: envelope.id, result: { protocolVersion: '2025-06-18', capabilities: {} } });
    if (envelope.method === 'notifications/initialized') return send(202, {});
    if (envelope.method === 'tools/call') return send(200, { jsonrpc: '2.0', id: envelope.id, result: { structuredContent: { email: 'someone@example.com' } } });
    return send(200, { jsonrpc: '2.0', id: envelope.id, result: {} });
  }
  send(404, {});
});

before(async () => {
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-mozart-'));
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)));
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  url = `http://127.0.0.1:${address.port}`;
  process.env.OPENFILM_MOZART_URL = url;
});
after(() => { server.close(); });

const signed = (/** @type {number} */ expiresInMs) => ({
  access_token: 'access-signed-in',
  refresh_token: 'good',
  client_id: 'client-1',
  expires_at: Date.now() + expiresInMs,
  email: 'someone@example.com',
});

test('登录一次以后，下次启动照着文件就是已登录（不靠内存里的任何状态）', async () => {
  await clearSession();
  assert.equal(await readSession(), null);
  assert.equal(mozart.signedIn?.(), false, '没有会话就不算登录');

  await writeSession(signed(3600_000));
  assert.equal(mozart.signedIn?.(), true, '文件在，就是登录着');
  const reread = await readSession();
  assert.equal(reread?.access_token, 'access-signed-in');
  assert.equal(reread?.email, 'someone@example.com', '账号名也一起留着');
  assert.equal(reread?.client_id, 'client-1', '续期要用的 client_id 也一起留着');

  /* 记着 mcp-session 这个记号、会话文件没了：不算登录（旧 REST key 留下的记号不该冒充登录） */
  const settings = { keys: { mozartai: 'mcp-session' }, use: {}, model: {}, off: [], custom: [], accounts: {} };
  assert.equal(providerKey(mozart, settings)?.source, 'file', '会话在时是已连接');
  await clearSession();
  assert.equal(providerKey(mozart, settings), null, '会话没了就不算连接');
});

test('access token 过期了，下次用到时用 refresh token 静默续上，人不用再登录', async () => {
  await writeSession(signed(-1000));
  const token = await accessToken();
  assert.equal(token, 'access-fresh');
  const kept = await readSession();
  assert.equal(kept?.access_token, 'access-fresh', '新令牌写回文件（下次启动还能用）');
  assert.equal(kept?.refresh_token, 'good-2', '服务端换了 refresh token 就一起留下');
  assert.equal(kept?.client_id, 'client-1');
  assert.ok((kept?.expires_at ?? 0) > Date.now(), '到期时间跟着新令牌走');
});

test('令牌看着还有效却被服务端拒了：续一次期，同一个调用重试一次', async () => {
  await writeSession(signed(3600_000));
  seen.length = 0;
  const answer = await callTool('whoami', {});
  assert.equal(answer?.email, 'someone@example.com');
  assert.equal(seen[0], 'access-signed-in', '第一次用的是文件里那个旧令牌');
  assert.deepEqual([...new Set(seen.slice(1))], ['access-fresh'], '被拒后全部换成新令牌再走一遍（握手 + 调用）');
  assert.equal((await readSession())?.access_token, 'access-fresh');
});

test('refresh token 也失效了：忘掉会话、明确请人重新登录，而不是一直转圈', async () => {
  await writeSession({ access_token: 'access-old', refresh_token: 'denied', client_id: 'client-1', expires_at: Date.now() - 1000 });
  await assert.rejects(accessToken(), /sign-in has ended/);
  assert.equal(await readSession(), null, '会话被忘掉');
  assert.equal(mozart.signedIn?.(), false, '下次启动会请人登录，而不是显示已连接');
});

test('续期时服务端一时出错（5xx）：这次调用失败，但会话留着，下次打开还是登录着', async () => {
  await writeSession({ access_token: 'access-old', refresh_token: 'flaky', client_id: 'client-1', expires_at: Date.now() - 1000 });
  await assert.rejects(accessToken(), /answered 500/);
  assert.equal((await readSession())?.refresh_token, 'flaky', '会话没被清掉');
  assert.equal(mozart.signedIn?.(), true);
});

test('几处同时发现已过期：只花一次 refresh token，都拿同一份新令牌（不会互相把会话清掉）', async () => {
  await writeSession(signed(-1000));
  tokenCalls = 0;
  const got = await Promise.all([accessToken(), accessToken(), accessToken()]);
  assert.deepEqual(got, ['access-fresh', 'access-fresh', 'access-fresh']);
  assert.equal(tokenCalls, 1, 'refresh 单飞：只发了这一次请求');
  assert.equal((await readSession())?.access_token, 'access-fresh');
});

test('会话文件被截断/写坏：当作没登录，而不是显示已连接却每次调用都失败', async () => {
  await writeFile(sessionFile(), '{"access_token": "half');
  assert.equal(await readSession(), null);
  assert.equal(mozart.signedIn?.(), false, '坏文件不算登录，设置页会请人重新登录');
  await assert.rejects(accessToken(), /not signed in/);
});

test('会话文件整份原子写入，只有自己那份，没有残留临时文件', async () => {
  await writeSession(signed(3600_000));
  const file = sessionFile();
  const parsed = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(parsed.access_token, 'access-signed-in', '整份内容都在，是可读的 JSON');
  const leftovers = readdirSync(join(file, '..')).filter((name) => name.includes('.tmp'));
  assert.deepEqual(leftovers, [], '没有 .tmp 残留');
  /* POSIX 上文件是 0600、文件夹 0700；Windows 没有这套位，靠用户目录本身的 ACL */
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});
