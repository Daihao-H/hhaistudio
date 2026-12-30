/**
 * Built-in Pi agent's native tools for controlling BAE (the 动效 page) directly, without bash / MCP config files.
 *
 * Talks Streamable HTTP MCP (JSON or SSE answer, Bearer token, mcp-session-id) straight to the BAE that is running.
 * The endpoint (port + random token) is re-read from BAE's own `mcp-endpoint.json` on every fresh session and once
 * again whenever a call fails — so if BAE restarts mid-conversation, the next tool call reconnects on its own.
 *
 * Only two tool schemas are given to the model instead of all 217 BAE tool schemas:
 *   - bae_tools: list / search tools and fetch inputSchema for chosen names (also returns stage_describe / command_batch schemas by default)
 *   - bae_call:  call any BAE MCP tool by name with arguments object
 *
 * Pure Node (no electron import), so node --test can exercise it against a fake HTTP MCP server.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CORE_TOOLS = ['stage_describe', 'command_batch'];
const MAX_TEXT = 50_000;

export function baeEndpointFile(localAppData = process.env.LOCALAPPDATA) {
  return join(localAppData || '', 'BAE', 'State', 'mcp-endpoint.json');
}

export function createBaeMcpClient({ endpointFile = baeEndpointFile(), initial = null, fetchImpl = (...args) => globalThis.fetch(...args) } = {}) {
  let cached = null; // { key, url, token, sid, post }
  let nextId = 100;

  const readDiskEndpoint = () => {
    try {
      const raw = JSON.parse(readFileSync(endpointFile, 'utf8'));
      if (typeof raw?.url === 'string' && typeof raw?.token === 'string') return { url: raw.url, token: raw.token };
    } catch { /* BAE not running / file not written yet */ }
    return null;
  };

  const makeSession = async (ep) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${ep.token}` };
    const post = async (body, sessionId) => {
      const response = await fetchImpl(ep.url, {
        method: 'POST',
        headers: sessionId ? { ...headers, 'mcp-session-id': sessionId } : headers,
        body: JSON.stringify(body),
      });
      const sid = response.headers.get('mcp-session-id') ?? sessionId ?? '';
      const raw = await response.text();
      if (!response.ok) throw new Error(`BAE MCP HTTP ${response.status}: ${raw.slice(0, 400)}`);
      const line = raw.split('\n').reverse().find((one) => one.startsWith('data:')) ?? raw;
      const payload = line.replace(/^data:\s*/, '').trim();
      if (!payload) return { sid, value: null };
      try { return { sid, value: JSON.parse(payload) }; } catch { return { sid, value: null, raw: payload }; }
    };
    const init = await post({
      jsonrpc: '2.0', id: nextId++, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'hhaistudio-pi', version: '1.1.0' } },
    }, '');
    const session = { key: `${ep.url}|${ep.token}`, url: ep.url, token: ep.token, sid: init.sid, post };
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, init.sid).catch(() => {});
    return session;
  };

  async function run(fn) {
    const ep = readDiskEndpoint() ?? (initial?.url && initial?.token ? initial : null);
    if (!ep) throw new Error('BAE 当前未运行（没有 MCP 端点）：请先在 HHAIStudio 打开「动效」页让 BAE 启动，再调用动效工具。');
    const key = `${ep.url}|${ep.token}`;
    if (!cached || cached.key !== key) {
      try { cached = await makeSession(ep); }
      catch (e) {
        cached = null;
        throw new Error(`连不上 BAE 的 MCP（BAE 可能正在启动或已退出）：${e?.message ?? e}`);
      }
    }
    try {
      return await fn(cached);
    } catch (firstError) {
      // One reconnect against whatever endpoint is on disk right now (BAE may have restarted).
      cached = null;
      const fresh = readDiskEndpoint() ?? ep;
      try {
        cached = await makeSession(fresh);
        return await fn(cached);
      } catch (secondError) {
        cached = null;
        throw new Error(`BAE 调用失败（已尝试重连）：${secondError?.message ?? secondError?.code ?? firstError?.message ?? firstError}`);
      }
    }
  }

  async function listTools() {
    return run(async (session) => {
      const answer = await session.post({ jsonrpc: '2.0', id: nextId++, method: 'tools/list', params: {} }, session.sid);
      if (answer.value?.error) throw new Error(String(answer.value.error.message ?? 'BAE tools/list 报错'));
      const tools = answer.value?.result?.tools;
      if (!Array.isArray(tools)) throw new Error('BAE tools/list 未返回工具列表');
      return tools.map((t) => ({ name: String(t.name), description: String(t.description ?? ''), inputSchema: t.inputSchema ?? t.input_schema ?? null }));
    });
  }

  async function callTool(name, args = {}) {
    return run(async (session) => {
      const answer = await session.post({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args ?? {} } }, session.sid);
      if (answer.value?.error) throw new Error(String(answer.value.error.message ?? 'BAE 工具报错'));
      const result = answer.value?.result;
      if (result && typeof result === 'object' && Array.isArray(result.content)) {
        const text = result.content.map((b) => (typeof b?.text === 'string' ? b.text : b?.type === 'image' ? '[image returned by BAE]' : '')).filter(Boolean).join('\n');
        return { text: text || '(done)', isError: Boolean(result.isError) };
      }
      return { text: typeof answer.raw === 'string' ? answer.raw : JSON.stringify(result ?? answer.value ?? null), isError: false };
    });
  }

  return { listTools, callTool };
}

const clipText = (text) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n\n…（结果过长已截断，共 ${text.length} 字；可缩小查询范围或用 stage_describe(detail:"brief")）` : text);

export function baeToolDefinitions(client) {
  return [
    {
      name: 'bae_tools',
      label: 'BAE tools',
      description: 'List or search the tools of BAE (HHAIStudio 动效页 motion engine) and get their exact input schemas. '
        + 'Pass `names` (e.g. ["comp_create","layer_create","key_set"]) or `query` to get inputSchema; with neither it returns all tool names grouped by prefix plus core schemas.',
      parameters: {
        type: 'object',
        properties: {
          names: { type: 'array', maxItems: 20, items: { type: 'string' }, description: 'Exact BAE tool names to return full inputSchema for.' },
          query: { type: 'string', description: 'Case-insensitive keyword matched against tool name and description (e.g. "particle", "text", "comp").' },
          limit: { type: 'number', minimum: 1, maximum: 40, description: 'Max schema results for query (default 20).' },
        },
      },
      async execute(_toolCallId, params = {}) {
        const all = await client.listTools();
        const byName = new Map(all.map((t) => [t.name, t]));
        let selected = [];
        let extra = {};
        if (Array.isArray(params.names) && params.names.length) {
          selected = params.names.map((n) => byName.get(String(n))).filter(Boolean);
          const missing = params.names.filter((n) => !byName.has(String(n)));
          if (missing.length) extra.unknownNames = missing;
        } else if (typeof params.query === 'string' && params.query.trim()) {
          const q = params.query.trim().toLowerCase();
          const matched = all.filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q));
          const limit = Math.min(40, Math.max(1, Number(params.limit) || 20));
          selected = matched.slice(0, limit);
          extra = { totalMatches: matched.length, totalTools: all.length, ...(matched.length > limit ? { note: 'Matches exceed limit; refine query or request specific names.' } : {}) };
        } else {
          const groups = {};
          for (const t of all) {
            const prefix = t.name.includes('_') ? t.name.split('_')[0] : t.name;
            (groups[prefix] ??= []).push(t.name);
          }
          selected = CORE_TOOLS.map((n) => byName.get(n)).filter(Boolean);
          extra = { totalTools: all.length, groups, tip: 'Use bae_call { name, arguments } to call any listed tool. Use bae_tools { names: [...] } before calling tools you do not know the schema of.' };
        }
        return { content: [{ type: 'text', text: clipText(JSON.stringify({ ...extra, tools: selected }, null, 1)) }], details: {} };
      },
    },
    {
      name: 'bae_call',
      label: 'BAE call',
      description: 'Call one BAE (HHAIStudio 动效页) MCP tool directly by name with its arguments object. '
        + 'Good starting points: stage_describe { detail: "brief" } to read what is open; command_batch { label, commands: [{ command, params }] } to batch create comps/layers and keyframes; '
        + 'script_run { source } to run BAE ExtendScript-style automation (app.project.save()). If unsure of a tool\'s parameters, call bae_tools first.',
      parameters: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', description: 'Exact BAE tool name, e.g. "stage_describe", "command_batch", "script_run", "comp_create".' },
          arguments: { type: 'object', description: 'Arguments object matching that tool\'s inputSchema.' },
        },
      },
      async execute(_toolCallId, params = {}) {
        const name = String(params.name ?? '').trim();
        if (!name) throw new Error('bae_call 需要工具名 name');
        const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const out = await client.callTool(name, args);
        if (out.isError) throw new Error(out.text);
        return { content: [{ type: 'text', text: clipText(out.text) }], details: {} };
      },
    },
  ];
}
