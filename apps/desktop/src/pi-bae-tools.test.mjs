import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createBaeMcpClient, baeToolDefinitions, baeEndpointFile } from './pi-bae-tools.mjs';

function startFakeBae(token, tools) {
  return new Promise((resolve) => {
    const calls = [];
    const server = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = body ? JSON.parse(body) : {};
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad token' }));
        return;
      }
      if (payload.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-' + token });
        res.end('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake-bae' } } }) + '\n\n');
        return;
      }
      if (payload.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end('');
        return;
      }
      if (payload.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: { tools } }));
        return;
      }
      if (payload.method === 'tools/call') {
        calls.push({ name: payload.params.name, args: payload.params.arguments });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const text = payload.params.name === 'boom' ? 'bad param value' : JSON.stringify({ echoed: payload.params.arguments });
        res.end('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: { content: [{ type: 'text', text }], isError: payload.params.name === 'boom' } }) + '\n\n');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: payload.id ?? 0, result: {} }));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/mcp`, calls }));
  });
}

const FAKE_TOOLS = [
  { name: 'stage_describe', description: 'Read the current stage structure', inputSchema: { type: 'object', properties: { detail: { type: 'string' } } } },
  { name: 'command_batch', description: 'Run a batch of stage commands', inputSchema: { type: 'object', required: ['label', 'commands'], properties: { label: { type: 'string' }, commands: { type: 'array' } } } },
  { name: 'comp_create', description: 'Create a composition', inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } },
  { name: 'layer_create', description: 'Create a layer', inputSchema: { type: 'object', properties: { comp: { type: 'string' } } } },
];

test('built-in agent native bae_tools / bae_call list, search, call BAE directly and survive BAE restart', async () => {
  const base = await mkdtemp(join(tmpdir(), 'pi-bae-'));
  let a = await startFakeBae('token-one', FAKE_TOOLS);
  let b = null;
  try {
    const endpointFile = baeEndpointFile(base);
    await mkdir(dirname(endpointFile), { recursive: true });
    await writeFile(endpointFile, JSON.stringify({ url: a.url, token: 'token-one' }));
    const client = createBaeMcpClient({ endpointFile });
    const tools = baeToolDefinitions(client);
    assert.deepEqual(tools.map((t) => t.name), ['bae_tools', 'bae_call']);

    // bae_tools with no args: grouped names + core schemas
    const overview = JSON.parse((await tools[0].execute('c1', {})).content[0].text);
    assert.equal(overview.totalTools, 4);
    assert.deepEqual(overview.groups.layer, ['layer_create']);
    assert.deepEqual(overview.tools.map((t) => t.name), ['stage_describe', 'command_batch']);

    // bae_tools by names & unknown name reporting
    const byNames = JSON.parse((await tools[0].execute('c2', { names: ['comp_create', 'nope'] })).content[0].text);
    assert.deepEqual(byNames.unknownNames, ['nope']);
    assert.equal(byNames.tools[0].inputSchema.required[0], 'name');

    // bae_tools by query
    const byQuery = JSON.parse((await tools[0].execute('c3', { query: 'layer' })).content[0].text);
    assert.equal(byQuery.totalMatches, 1);
    assert.equal(byQuery.tools[0].name, 'layer_create');

    // bae_call happy path + SSE answer parse
    const callRes = await tools[1].execute('c4', { name: 'comp_create', arguments: { name: 'SH_test' } });
    assert.deepEqual(JSON.parse(callRes.content[0].text), { echoed: { name: 'SH_test' } });
    assert.deepEqual(a.calls.at(-1), { name: 'comp_create', args: { name: 'SH_test' } });

    // BAE tool error -> throws Error so Pi marks tool call failed
    await assert.rejects(tools[1].execute('c5', { name: 'boom' }), /bad param value/);

    // Simulate BAE restart: new port, new token, endpoint file rewritten on disk -> next call reconnects by itself
    b = await startFakeBae('token-two', FAKE_TOOLS);
    await writeFile(endpointFile, JSON.stringify({ url: b.url, token: 'token-two' }));
    a.server.close();
    const afterRestart = await tools[1].execute('c6', { name: 'stage_describe', arguments: { detail: 'brief' } });
    assert.ok(afterRestart.content[0].text.includes('detail'));
    assert.equal(b.calls.at(-1).name, 'stage_describe');

    // Stale `initial` fallback still works if file temporarily unreadable? File deleted -> clear offline message
    await rm(endpointFile);
    const noEndpointClient = createBaeMcpClient({ endpointFile });
    const freshTools = baeToolDefinitions(noEndpointClient);
    await assert.rejects(freshTools[1].execute('c7', { name: 'stage_describe' }), /「动效」页/);
  } finally {
    a.server.close();
    b?.server.close();
    await rm(base, { recursive: true, force: true });
  }
});
