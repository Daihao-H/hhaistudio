#!/usr/bin/env node
/**
 * `hhai-bae`：内置聊天里的 agent 用来驱动动效页（BAE）的那条命令。
 *
 * 它不经过我们的窗口，直接讲 BAE 自己的 MCP（Streamable HTTP + Bearer 口令），所以只做两件事：
 *
 *   hhai-bae tools                  列出 BAE 的工具（名字 + 说明第一行）
 *   hhai-bae call <tool> '<json>'   调一个工具，参数就是它 tools/list 里说的那些
 *   hhai-bae endpoint               打印现在的端点（诊断用；口令会显示出来，别写进回复里）
 *
 * 端点（端口 + 口令）BAE 每次启动都会换，所以每个命令都现读它自己写的
 * %LOCALAPPDATA%\BAE\State\mcp-endpoint.json —— CLI 跑的时候 BAE 可能已经重启过了。
 *
 * 由 bae.mjs 隔壁的 writeBaeCommand 放进聊天 agent 的 bin 目录（和 `openfilm` 一起），
 * 用 app 自己的 Node（Electron as Node）跑。
 */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nodeBinary } from './node-runtime.mjs';
import { readEndpoint } from './bae-paths.mjs';

const localAppData = () => process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');

async function connect(now) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${now.token}`,
  };
  const post = async (body, sid = '') => {
    const response = await fetch(now.url, {
      method: 'POST',
      headers: sid ? { ...headers, 'mcp-session-id': sid } : headers,
      body: JSON.stringify(body),
    });
    const keep = response.headers.get('mcp-session-id') ?? sid;
    const raw = await response.text();
    /* 可能是 SSE（data: {...}），也可能直接是 JSON */
    const line = raw.split('\n').reverse().find((one) => one.startsWith('data:')) ?? raw;
    const payload = line.replace(/^data:\s*/, '').trim();
    let value = null;
    if (payload) { try { value = JSON.parse(payload); } catch { value = null; } }
    if (!response.ok && !value) throw new Error(`BAE 的 MCP 回了 HTTP ${response.status}：${raw.slice(0, 200)}`);
    if (value?.error) throw new Error(value.error.message || `MCP 错误 ${value.error.code}`);
    return { sid: keep, value };
  };
  const init = await post({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'hhai-bae', version: '1' } },
  });
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, init.sid).catch(() => {});
  return { post, sid: init.sid };
}

const textOf = (value) => {
  const content = value?.result?.content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : JSON.stringify(part))).join('\n');
  }
  return JSON.stringify(value?.result ?? value, null, 2);
};

export async function run(argv, { localAppData: lad = localAppData() } = {}) {
  const [first, ...rest] = argv;
  if (!first || first === '-h' || first === '--help' || first === 'help') {
    return [
      'hhai-bae — drive the app\'s motion page (BAE) through BAE\'s own MCP server',
      '',
      '  hhai-bae tools                  list BAE\'s tools (name — what it does)',
      '  hhai-bae call <tool> \'<json>\'    call one of them, e.g. hhai-bae call comp.list \'{}\'',
      '  hhai-bae endpoint               print the current endpoint (diagnostics only)',
      '',
      'BAE must be running: the app starts it when the person opens 动效 (or warms it in the background).',
    ].join('\n');
  }
  const now = readEndpoint(lad);
  if (!now) throw new Error('动效（BAE）还没起来：让用户在软件里打开「动效」这一页，或等它的后台预热。');
  if (first === 'endpoint') return `${now.url} (pid ${now.pid ?? '?'})`;
  const session = await connect(now);
  if (first === 'tools') {
    const listed = await session.post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, session.sid);
    const tools = listed.value?.result?.tools ?? [];
    return tools.map((tool) => `${tool.name} — ${String(tool.description ?? '').split('\n')[0]}`).join('\n') || '(BAE 没有列出工具)';
  }
  if (first === 'call') {
    const name = rest[0];
    if (!name) throw new Error('用法：hhai-bae call <tool> \'<json 参数>\'');
    let args = {};
    if (rest[1]) { try { args = JSON.parse(rest[1]); } catch { throw new Error(`参数不是 JSON：${rest[1]}`); } }
    const answer = await session.post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }, session.sid);
    return textOf(answer.value);
  }
  throw new Error(`不认识的子命令：${first}（试试 hhai-bae help）`);
}

const own = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === own) {
  run(process.argv.slice(2)).then((text) => { process.stdout.write(`${text}\n`); }, (error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}

/**
 * 把 `hhai-bae` 写进聊天 agent 的 bin 目录（和 `openfilm` 并排，同一个 PATH）。
 * app 自己的 Node（Electron as Node）跑它，所以不依赖用户装没装 Node。返回那个目录。
 */
export function writeBaeCommand(binDir, { node = nodeBinary() } = {}) {
  mkdirSync(binDir, { recursive: true });
  const cli = fileURLToPath(new URL('./bae-cli.mjs', import.meta.url));
  /* cmd 里 set "K=V" 只有 % 需要转义；路径带空格靠双引号 */
  const esc = (value) => String(value).replace(/%/g, '%%');
  writeFileSync(join(binDir, 'hhai-bae.cmd'),
    `@echo off\r\nrem HHAIStudio's motion (BAE) command (written by the app; changes are lost)\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${esc(node)}" "${esc(cli)}" %*\r\n`);
  const sh = join(binDir, 'hhai-bae');
  writeFileSync(sh,
    `#!/bin/sh\n# HHAIStudio's motion (BAE) command (written by the app; changes are lost)\nELECTRON_RUN_AS_NODE=1 exec '${node}' '${cli}' "$@"\n`);
  try { chmodSync(sh, 0o755); } catch { /* Windows 上不需要 */ }
  return binDir;
}
