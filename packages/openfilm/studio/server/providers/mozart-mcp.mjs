// @ts-check
/**
 * Mozart AI's music MCP server (https://api.mozartai.com/mcp), as the person's Mozart account is signed into it.
 *
 * The REST API needs a paid plan (a key alone cannot make a song); the MCP server signs in with the account itself
 * and spends the plan's credits. So the music comes from here, and the person authorizes this app once, in their
 * browser, with PKCE (RFC 7636) against a client registered on the spot (RFC 7591).
 *
 *   talking   JSON-RPC 2.0 over HTTP (MCP's "streamable HTTP"): `initialize`, then `tools/call`. Every tool's answer
 *             comes back in `structuredContent`; the text beside it only says the call is done.
 *
 * The tools this uses: `create_song` (a job; two songs come back), `get_job` (waits up to 25 s), `get_download_link`
 * (the file's address), `list_models`, `estimate_cost` (the price, without spending), `whoami`.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { studioHome } from '../projects.mjs';
import { replaceFile } from '../atomic.mjs';

/** Where the server is (a test server, a proxy: `OPENFILM_MOZART_URL`). */
export const base = () => (process.env.OPENFILM_MOZART_URL?.trim() || 'https://api.mozartai.com').replace(/\/+$/, '');
/** The MCP endpoint itself. */
export const endpoint = () => `${base()}/mcp`;
/** What the session is written to: the Studio home, this user's only. */
export const sessionFile = () => `${studioHome()}/mozart-mcp.json`;

/** The scopes the music server asks for: to make music, to see what it made, and to take it back. */
export const SCOPES = 'account:read library:read library:write generate credits:spend download';
/** What the server is asked for, by name: the MCP endpoint itself. */
export const RESOURCE = () => endpoint();

/** The key this app keeps for Mozart once it is signed in: not a secret, only a sign that it is (the session is in its own file). */
export const MARKER = 'mcp-session';

/**
 * @typedef {{ access_token: string, refresh_token?: string, expires_at: number, client_id?: string, email?: string | null }} Session
 */

/** The session as it is now (null when there is none). */
export async function readSession() {
  try {
    const raw = JSON.parse(await readFile(sessionFile(), 'utf8'));
    if (!raw || typeof raw.access_token !== 'string') return null;
    return /** @type {Session} */ (raw);
  } catch { return null; }
}

/** The session, written whole and atomically (readable by this user only). @param {Session} session */
export async function writeSession(session) {
  const file = sessionFile();
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(tmp, `${JSON.stringify(session, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  await replaceFile(tmp, file);
}

/** The session forgotten (the person signed out). */
export async function clearSession() {
  await rm(sessionFile(), { force: true });
}

/** A client of ours, registered on the spot (dynamic client registration: the server's own document names it).
 * @param {string} redirectUri @returns {Promise<string>} */
export async function registerClient(redirectUri) {
  const answer = await fetch(`${base()}/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'HHAIStudio',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: SCOPES,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = /** @type {{ client_id?: string, error_description?: string }} */ (await answer.json().catch(() => ({})));
  if (!answer.ok || typeof body.client_id !== 'string') {
    throw new Error(`Mozart AI did not register this app (${answer.status})${body.error_description ? `: ${body.error_description}` : ''}.`);
  }
  return body.client_id;
}

/** A challenge and the secret it answers for (PKCE). */
export const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

/** The address the person signs in at: Mozart's own authorization page, with the challenge this app answers.
 * @param {{ client_id: string, redirect_uri: string, challenge: string, state: string }} p */
export const authorizeUrl = ({ client_id, redirect_uri, challenge, state }) => {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: SCOPES,
    state,
    resource: RESOURCE(),
  });
  return `${base()}/oauth/authorize?${query}`;
};

/**
 * The code the person gave, traded for a token.
 *
 * The token endpoint takes a form body (a JSON body is refused with "grant_type is not supported").
 * @param {{ code: string, verifier: string, client_id: string, redirect_uri: string }} p
 */
export async function exchangeCode({ code, verifier, client_id, redirect_uri }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id,
    redirect_uri,
  });
  const answer = await fetch(`${base()}/oauth/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body,
    signal: AbortSignal.timeout(30_000),
  });
  const json = /** @type {{ access_token?: string, refresh_token?: string, expires_in?: number, error?: string, error_description?: string }} */ (await answer.json().catch(() => ({})));
  if (!answer.ok || typeof json.access_token !== 'string') {
    throw new Error(`Mozart AI did not give a token (${answer.status})${json.error_description ? `: ${json.error_description}` : json.error ? `: ${json.error}` : ''}.`);
  }
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
}

/** A new token for the same person, from the refresh token (the old one has ended).
 * @param {{ refresh_token?: string, client_id?: string }} p */
export async function refreshToken({ refresh_token, client_id }) {
  if (!refresh_token) return null;
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token, ...(client_id ? { client_id } : {}) });
  const answer = await fetch(`${base()}/oauth/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body,
    signal: AbortSignal.timeout(30_000),
  });
  const json = /** @type {{ access_token?: string, refresh_token?: string, expires_in?: number }} */ (await answer.json().catch(() => ({})));
  if (!answer.ok) {
    /* 4xx（invalid_grant 之类）：这份 refresh token 真的不能用了，交给调用方清掉会话请人重登；
       5xx/429：服务端一时的问题，抛出去让这次调用失败，会话留着——下次打开还在 */
    if (answer.status >= 400 && answer.status < 500) return null;
    throw new Error(`Mozart AI answered ${answer.status} when refreshing the sign-in. Try again in a moment.`);
  }
  if (typeof json.access_token !== 'string') return null;
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? refresh_token,
    expires_at: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
}

/** The token taken back at Mozart (the person signed out). Best effort: it is forgotten here either way.
 * @param {string | null | undefined} token */
export async function revokeToken(token) {
  if (!token) return;
  await fetch(`${base()}/oauth/revoke`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000),
  }).catch(() => {});
}

/**
 * A token to talk with, a new one asked for when the old one has ended.
 *
 * 续期是单飞的：两次并发调用拿着同一个 refresh token 去换，服务端会认第一次、拒第二次，
 * 第二次那道路径就会把刚写好的会话清掉——表现就是“重启后又要登录”。所以同一时刻只有一个续期在跑，
 * 后来的一起等它；被拒时也先看看会话是不是已经被别人换好了，换了就跟着用，不清。
 * @returns {Promise<string>}
 */
export async function accessToken() {
  const session = await readSession();
  if (!session) throw new Error('Mozart AI is not signed in. Sign in in Studio (Settings → Services).');
  if (session.expires_at - Date.now() > 60_000) return session.access_token;
  const next = await refreshSession(session);
  if (!next) {
    /* 续期被拒：会话仍是这一份（没人换过）才算真的结束，才清掉请人重新登录 */
    const latest = await readSession();
    if (latest && latest.access_token !== session.access_token && latest.expires_at - Date.now() > 60_000) return latest.access_token;
    console.warn('[mozart] 续期被拒（refresh token 已失效）：会话已清除，需要在设置里重新登录一次');
    await clearSession();
    throw new Error('Mozart AI\'s sign-in has ended. Sign in again in Studio (Settings → Services).');
  }
  return next.access_token;
}

/** The refresh going on now: one at a time, whoever else asks shares it. */
let refreshing = /** @type {Promise<Session | null> | null} */ (null);

/**
 * 用 refresh token 换一份新的会话并落盘；同一时刻只跑一个。
 * @param {Session} session @returns {Promise<Session | null>} null: 被服务端拒了
 */
function refreshSession(session) {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const fresh = await refreshToken({ refresh_token: session.refresh_token, client_id: session.client_id });
        if (!fresh) return null;
        const latest = await readSession();
        /* 并发的另一次已经换好了：用它写的，别再花一次 refresh token 覆盖掉 */
        if (latest && latest.access_token !== session.access_token && latest.expires_at - Date.now() > 60_000) return latest;
        const next = { ...session, ...fresh };
        await writeSession(next);
        return next;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

/* ── talking to the server ─────────────────────────────────────────────────── */

/** The session id the server gave this run, and the numbers of the calls. */
const SESSION = { value: /** @type {string | null} */ (null) };
const NEXT = { id: 1 };
/** Whether the handshake has been made with the token in hand. */
const READY = { token: /** @type {string | null} */ (null) };

/**
 * Say hello to the server before the first call (its own handshake).
 * @param {string} token
 */
export async function hello(token) {
  await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'HHAIStudio', version: '1.0.0' },
  }, token);
  await notify('notifications/initialized', token);
  READY.token = token;
  return true;
}

/**
 * One tool, called. Its answer is what the tool made (`structuredContent`), with the text beside it when the tool
 * has none.
 *
 * A write (a song, a cover) takes an idempotency key: the same key replays the first answer instead of making a
 * second song, so a retry of the same request reuses the key it was given.
 * @param {string} name @param {Record<string, unknown>} args @param {{ token?: string, idempotencyKey?: string }} [options]
 */
export async function callTool(name, args, options = {}) {
  const token = options.token ?? await accessToken();
  const once = async (/** @type {string} */ withToken) => {
    if (READY.token !== withToken) await hello(withToken);
    const answer = await rpc('tools/call', { name, arguments: args }, withToken, options.idempotencyKey);
    if (answer?.isError) throw new Error(saidOf(answer) || `Mozart AI's ${name} did not answer.`);
    return answer?.structuredContent ?? saidOf(answer);
  };
  try {
    return await once(token);
  } catch (e) {
    /* the token was refused though it looked current: a new one, once, and the same call (its key replays a write) */
    if (!(e instanceof Error) || !/did not accept the sign-in/.test(e.message)) throw e;
    const session = await readSession();
    /* 并发的另一路已经换好了：直接用它的，不再花一次 refresh token；没人换过才自己去换（单飞） */
    let next = session ? (session.access_token !== token ? session : await refreshSession(session)) : null;
    if (!next) {
      /* 这个进程之外（另一个 Studio 窗口）刚换过：跟着用新的，别因为自己这次被拒就说登录没了 */
      const latest = await readSession();
      next = latest && latest.access_token !== token ? latest : null;
    }
    if (!next) throw e;
    READY.token = null;
    return once(next.access_token);
  }
}

/** The tools the server has, each with what it takes. @param {string} token */
export async function listTools(token) {
  if (READY.token !== token) await hello(token);
  const answer = await rpc('tools/list', {}, token);
  return Array.isArray(answer?.tools) ? answer.tools : [];
}

/** The words of an answer that has no structure of its own. */
const saidOf = (/** @type {any} */ answer) => {
  const blocks = Array.isArray(answer?.content) ? answer.content : [];
  return blocks.map((/** @type {any} */ b) => (typeof b?.text === 'string' ? b.text : '')).filter(Boolean).join('\n');
};

/** One JSON-RPC call to the server (the session's own id travels with it, as the server expects).
 * @param {string} method @param {Record<string, unknown>} params @param {string} token @param {string} [idempotencyKey] */
async function rpc(method, params, token, idempotencyKey) {
  const answer = await fetch(endpoint(), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      ...(SESSION.value ? { 'mcp-session-id': SESSION.value } : {}),
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: NEXT.id++, method, params }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!answer.ok) {
    const body = await answer.text().catch(() => '');
    if (answer.status === 401) throw new Error('Mozart AI did not accept the sign-in. Sign in again in Studio (Settings → Services).');
    if (answer.status === 402) throw new Error(`Mozart AI's account cannot pay for this (${answer.status})${body ? `: ${body.slice(0, 200)}` : ''}`);
    throw new Error(`Mozart AI answered ${answer.status}${body ? `: ${body.slice(0, 300)}` : ''}`);
  }
  SESSION.value = answer.headers.get('mcp-session-id') ?? SESSION.value;
  /* the answer is a JSON-RPC envelope: the tool's own answer is its `result` (the stream's last event is one too) */
  const envelope = parse(await answer.text(), answer.headers.get('content-type') ?? '');
  if (envelope?.error) {
    throw new Error(`Mozart AI's ${method} failed: ${envelope.error.message ?? JSON.stringify(envelope.error)}`);
  }
  return envelope?.result ?? envelope;
}

/** A note to the server (it answers nothing). @param {string} method @param {string} token */
async function notify(method, token) {
  await fetch(endpoint(), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      ...(SESSION.value ? { 'mcp-session-id': SESSION.value } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', method }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {});
}

/** The answer of a call: JSON, or the last event of a stream.
 * @param {string} body @param {string} contentType @returns {any} */
function parse(body, contentType) {
  if (contentType.includes('text/event-stream')) {
    const events = body.split(/\r?\n\r?\n/)
      .map((chunk) => chunk.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join(''))
      .filter(Boolean);
    const last = events.at(-1);
    try { return last ? JSON.parse(last) : {}; } catch { return {}; }
  }
  try { return JSON.parse(body); } catch { return {}; }
}

/** A key of its own for a write: the same one for the same request, a new one for a new request. */
export const newIdempotencyKey = () => randomUUID();
