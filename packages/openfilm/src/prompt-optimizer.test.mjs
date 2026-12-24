/**
 * 提示词优化助手里不碰机器的那几件（纯函数）：挑哪个 Windows 包、模型回的那段话怎么剥、起子进程给什么参数。
 * 下载、起进程、请求都要真的机器和网，放在界面上验；这里只钉住「不用跑就能说清」的部分。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanPromptOutput, pickWindowsAsset, promptRoot, promptRootInfo, promptState, serverArgs, serverName } from './prompt-optimizer.mjs';

/** 环境变量按这一组换掉，跑完原样换回来（同一进程里别的用例还要用）。 */
function withEnv(/** @type {Record<string, string | undefined>} */ env, /** @type {() => Promise<void> | void} */ work) {
  const keys = ['HHAI_HOME', 'HHAI_PROMPT_HOME', 'HHAI_PROMPT_MODEL', 'HHAI_LLAMA_SERVER'];
  const was = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) {
    const next = env[key];
    if (next === undefined) delete process.env[key];
    else process.env[key] = next;
  }
  const back = () => {
    for (const key of keys) {
      const old = was[key];
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    }
  };
  const out = work();
  return out && typeof out.then === 'function' ? out.then((value) => { back(); return value; }, (error) => { back(); throw error; }) : (back(), out);
}

test('挑包：最新的那个带 bin-win-vulkan-x64 的 release，别的资产不认', () => {
  const releases = [
    { tag_name: 'v1.2.0', assets: [{ name: 'nightly-tag.txt', browser_download_url: 'x' }] },
    {
      tag_name: 'b13559',
      assets: [
        { name: 'llama-b13559-bin-win-cuda-12.4-x64.zip', browser_download_url: 'cuda' },
        { name: 'llama-b13559-bin-win-vulkan-x64.zip', browser_download_url: 'vulkan' },
      ],
    },
  ];
  assert.deepEqual(pickWindowsAsset(releases), { tag: 'b13559', name: 'llama-b13559-bin-win-vulkan-x64.zip', url: 'vulkan' });
  assert.equal(pickWindowsAsset(releases, 'cpu'), null);
  assert.equal(pickWindowsAsset([]), null);
  assert.equal(pickWindowsAsset(null), null);
});

test('剥掉模型爱加的东西：思考块、代码围栏、开头那句「好的」、外层引号', () => {
  assert.equal(cleanPromptOutput('<think>想一想</think>一只猫在窗台上晒太阳'), '一只猫在窗台上晒太阳');
  assert.equal(cleanPromptOutput('好的\n```\n一只猫在窗台上晒太阳\n```'), '一只猫在窗台上晒太阳');
  assert.equal(cleanPromptOutput('优化后的提示词：一只猫在窗台上晒太阳'), '一只猫在窗台上晒太阳');
  assert.equal(cleanPromptOutput('“一只猫在窗台上晒太阳”'), '一只猫在窗台上晒太阳');
  assert.equal(cleanPromptOutput(''), '');
});

test('起子进程的参数：模型、本地端口、上下文、显存全给', () => {
  const args = serverArgs('C:/m/model.gguf', 8188);
  assert.equal(args[0], '-m');
  assert.equal(args[1], 'C:/m/model.gguf');
  assert.ok(args.includes('--port') && args.includes('8188'));
  assert.ok(args.includes('-ngl') && args.includes('99'));
});

test('目录与文件名：默认在自己的 prompt/ 下，也跟着 HHAI_PROMPT_HOME 走', () => {
  const was = process.env.HHAI_PROMPT_HOME;
  process.env.HHAI_PROMPT_HOME = 'C:/tmp/prompt';
  assert.equal(promptRoot(), 'C:/tmp/prompt');
  if (was === undefined) delete process.env.HHAI_PROMPT_HOME;
  else process.env.HHAI_PROMPT_HOME = was;
  assert.match(serverName(), /^llama-server(\.exe)?$/);
});

test('模型库里那一份：指针指向 llm 目录时，二进制与权重都从那儿认（层级不固定也认）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'hhai-prompt-home-'));
  const library = mkdtempSync(join(tmpdir(), 'hhai-mx-llm-'));
  /* llama.cpp 的 zip 解出来常多一层；权重也可能按型号分了子目录 —— 两种都该认 */
  mkdirSync(join(library, 'bin', 'windows'), { recursive: true });
  writeFileSync(join(library, 'bin', 'windows', serverName()), '');
  mkdirSync(join(library, 'models', 'Qwen2.5-1.5B-Instruct'), { recursive: true });
  writeFileSync(join(library, 'models', 'Qwen2.5-1.5B-Instruct', 'Qwen2.5-1.5B-Instruct-Q4_K_M.gguf'), '');
  writeFileSync(join(home, 'prompt-home.json'), `${JSON.stringify({ folder: library })}\n`);

  await withEnv({ HHAI_HOME: home, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined }, async () => {
    const info = promptRootInfo();
    assert.equal(info.folder, library);
    assert.equal(info.source, 'library');
    const state = await promptState();
    assert.equal(state.folder, library);
    assert.equal(state.source, 'library');
    assert.equal(state.ready, true);
    assert.equal(state.server, join(library, 'bin', 'windows', serverName()));
    assert.equal(state.model, join(library, 'models', 'Qwen2.5-1.5B-Instruct', 'Qwen2.5-1.5B-Instruct-Q4_K_M.gguf'));
  });
});

test('库里放的是别的 .gguf：不认（宁可重下 1.5B，也不静默降级到小模型）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'hhai-prompt-home-'));
  const library = mkdtempSync(join(tmpdir(), 'hhai-mx-llm-'));
  mkdirSync(join(library, 'bin'), { recursive: true });
  writeFileSync(join(library, 'bin', serverName()), '');
  mkdirSync(join(library, 'models'), { recursive: true });
  writeFileSync(join(library, 'models', 'Qwen3-0.6B-Q4_K_M.gguf'), '');
  writeFileSync(join(home, 'prompt-home.json'), `${JSON.stringify({ folder: library })}\n`);

  await withEnv({ HHAI_HOME: home, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined }, async () => {
    const state = await promptState();
    assert.equal(state.model, null, '外来权重不顶上');
    assert.equal(state.ready, false, '缺 1.5B 就报没就绪，好让上层去下');
  });
});

test('没有指针：仍回到用户目录那一份（模型库不在时不说自己有模型）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'hhai-prompt-home-'));
  await withEnv({ HHAI_HOME: home, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined }, async () => {
    const info = promptRootInfo();
    assert.equal(info.folder, join(home, 'prompt'));
    assert.equal(info.source, 'home');
    const state = await promptState();
    assert.equal(state.ready, false);
    assert.equal(state.model, null);
  });
});
