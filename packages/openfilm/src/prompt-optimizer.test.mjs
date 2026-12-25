/**
 * 提示词优化助手里不碰机器的那几件（纯函数）：挑哪个 Windows 包、模型回的那段话怎么剥、起子进程给什么参数。
 * 下载、起进程、请求都要真的机器和网，放在界面上验；这里只钉住「不用跑就能说清」的部分。
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import {
  buildOptimizeUserContent, cleanPromptOutput, DEFAULT_MODEL, mirrorPromptAssets, pickWindowsAsset, promptAssetsStatus, promptHomePointer,
  PROMPT_KINDS, instructionFor, promptInstall, promptRoot, promptRootInfo, promptState, setPromptHome, serverArgs, serverName,
  start, stop, studioHomeDir, systemPromptFor,
} from './prompt-optimizer.mjs';

test('用户消息拼装只有一份（服务端 prompt.mjs 共用）：中文点名简体中文、风格倾向附加、英文不强塞中文要求', () => {
  assert.equal(buildOptimizeUserContent('雨夜霓虹', '电影感'), '雨夜霓虹\n\n（风格倾向：电影感）\n\n（用简体中文输出）');
  assert.equal(buildOptimizeUserContent('rainy street', ''), 'rainy street');
  assert.equal(buildOptimizeUserContent('rainy street', ' nocturne '), 'rainy street\n\n（风格倾向：nocturne）');
  assert.doesNotMatch(buildOptimizeUserContent('cat on windowsill'), /简体中文/);
});

/** 环境变量按这一组换掉，跑完原样换回来（同一进程里别的用例还要用）。 */
function withEnv(/** @type {Record<string, string | undefined>} */ env, /** @type {() => Promise<void> | void} */ work) {
  const keys = ['OPENFILM_HOME', 'HHAI_HOME', 'HHAI_PROMPT_HOME', 'HHAI_PROMPT_MODEL', 'HHAI_PROMPT_MODEL_URL', 'HHAI_LLAMA_SERVER', 'PATH'];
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
  try {
    const out = work();
    return out && typeof out.then === 'function' ? out.then((value) => { back(); return value; }, (error) => { back(); throw error; }) : (back(), out);
  } catch (error) { back(); throw error; }
}

test('按生成类型给不同的专业提示词：音乐补配器/BPM，音效补声源/空间，图片补场景/光线，视频补运镜/机位', () => {
  assert.deepEqual([...PROMPT_KINDS], ['music', 'sfx', 'image', 'video', 'auto']);
  const expected = {
    music: ['风格', '配器', 'BPM', '不要写画面'],
    sfx: ['发声体', '材质', '混响', '不要写旋律'],
    image: ['场景环境', '构图', '光线', '不要写运镜'],
    video: ['运镜方式', '机位角度', '运动节奏', '写实电影感'],
  };
  for (const [kind, words] of Object.entries(expected)) {
    const system = systemPromptFor(kind);
    for (const word of words) assert.ok(system.includes(word), `${kind} 的系统提示词缺「${word}」`);
    assert.ok(system.includes('示例：'), `${kind} 没有带示例`);
    const instruction = instructionFor(kind);
    assert.ok(instruction.includes('只回答改写后的提示词本身'), `${kind} 的指令缺输出约束`);
  }
  assert.equal(systemPromptFor('unknown'), systemPromptFor('auto'), '未知类型退回 auto');
  assert.notEqual(instructionFor('music'), instructionFor('sfx'), '音乐与音效给不同的要求');
  assert.notEqual(instructionFor('image'), instructionFor('video'), '图片与视频给不同的要求');
});

const tmp = (/** @type {string} */ name) => mkdtempSync(join(tmpdir(), `${name}-`));
const clean = (/** @type {string} */ dir) => rmSync(dir, { recursive: true, force: true });

/** 造一份提示词资产目录（server 和/或 Qwen2.5-1.5B gguf），返回关键文件路径。 */
function makeAssets(dir, { server = true, model = true, rootLayout = false } = {}) {
  mkdirSync(dir, { recursive: true });
  const serverPath = rootLayout ? join(dir, serverName()) : join(dir, 'bin', serverName());
  const modelPath = rootLayout ? join(dir, DEFAULT_MODEL.file) : join(dir, 'models', DEFAULT_MODEL.file);
  if (server) { mkdirSync(dirname(serverPath), { recursive: true }); writeFileSync(serverPath, 'MZ-fake-server'); }
  if (model) { mkdirSync(dirname(modelPath), { recursive: true }); writeFileSync(modelPath, 'fake-gguf-bytes-1234'); }
  return { serverPath, modelPath };
}

async function until(fn, label = 'condition') {
  const end = Date.now() + 5000;
  for (;;) {
    const got = await fn();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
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

  await withEnv({ OPENFILM_HOME: home, HHAI_HOME: undefined, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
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

  await withEnv({ OPENFILM_HOME: home, HHAI_HOME: undefined, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
    const state = await promptState();
    assert.equal(state.model, null, '外来权重不顶上');
    assert.equal(state.ready, false, '缺 1.5B 就报没就绪，好让上层去下');
  });
});

test('没有指针：仍回到用户目录那一份（模型库不在时不说自己有模型）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'hhai-prompt-home-'));
  await withEnv({ OPENFILM_HOME: undefined, HHAI_HOME: home, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
    const info = promptRootInfo();
    assert.equal(info.folder, join(home, 'prompt'));
    assert.equal(info.source, 'home');
    const state = await promptState();
    assert.equal(state.ready, false);
    assert.equal(state.model, null);
  });
});

test('home 目录统一：OPENFILM_HOME 压过 HHAI_HOME，指针文件坏掉/写失败都不抛', async () => {
  const openHome = tmp('of-home-open');
  const hhaiHome = tmp('of-home-hhai');
  try {
    await withEnv({ OPENFILM_HOME: openHome, HHAI_HOME: hhaiHome, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined }, async () => {
      assert.equal(studioHomeDir(), openHome);
      assert.equal(promptRoot(), join(openHome, 'prompt'), '无指针时默认在 OPENFILM_HOME/prompt，不用 HHAI_HOME');
      writeFileSync(join(openHome, 'prompt-home.json'), '{ not json');
      assert.equal(promptHomePointer(), '');
      assert.equal(promptRootInfo().source, 'home');

      /* 指针目标是个已存在目录就认（哪怕没有 bin/models 子目录），不是目录就当没写 */
      const rootOnly = tmp('of-root-layout');
      try {
        writeFileSync(join(openHome, 'prompt-home.json'), JSON.stringify({ folder: rootOnly }));
        assert.equal(promptHomePointer(), rootOnly);
        assert.equal(setPromptHome(null), true);
        assert.equal(promptHomePointer(), '');
        /* 让 prompt-home.json 这个路径变成一个目录：写文件必失败，setPromptHome 仍只返回 false 不抛异常 */
        mkdirSync(join(openHome, 'prompt-home.json'));
        assert.equal(setPromptHome(rootOnly), false);
      } finally { clean(rootOnly); }
    });
    await withEnv({ OPENFILM_HOME: undefined, HHAI_HOME: hhaiHome, HHAI_PROMPT_HOME: undefined }, () => {
      assert.equal(studioHomeDir(), hhaiHome, '没设 OPENFILM_HOME 时兼容 HHAI_HOME');
    });
  } finally { clean(openHome); clean(hhaiHome); }
});

test('promptAssetsStatus 区分齐活/只有模型/空目录；本机盘库绝不触发镜像', async () => {
  const home = tmp('of-local-mirror-home');
  const lib = tmp('of-local-lib');
  const srcForMirror = tmp('of-mirror-src');
  try {
    const { modelPath } = makeAssets(lib, { server: false, model: true });
    assert.deepEqual(promptAssetsStatus(lib), { hasServer: false, hasModel: true, ready: false }, '有 1.5B 权重没 server 不算 ready');
    assert.deepEqual(promptAssetsStatus(join(home, 'missing')), { hasServer: false, hasModel: false, ready: false });
    makeAssets(lib, { server: true, model: false });
    writeFileSync(join(lib, 'models', 'other-big.gguf'), 'other');
    assert.deepEqual(promptAssetsStatus(lib), { hasServer: true, hasModel: true, ready: true });
    assert.equal(modelPath && existsSync(modelPath), true);

    await withEnv({ OPENFILM_HOME: home, HHAI_HOME: undefined, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
      assert.equal(setPromptHome(lib), true);
      assert.equal(promptRoot(), lib, '本机盘库目录直接用库目录');
      assert.equal(existsSync(join(home, 'prompt')), false, 'promptRoot 没往本地 home 抄库');
      const mirrored = await mirrorPromptAssets(lib, join(home, 'prompt'));
      assert.equal(mirrored, '', '本机盘 mirrorPromptAssets 直接跳过');
      assert.equal(existsSync(join(home, 'prompt')), false, '没有往 C/home 盘复制任何 models');
      assert.equal(setPromptHome(''), true, '空字符串/清掉指针');
    });
  } finally { clean(home); clean(lib); clean(srcForMirror); }
});

test('网络盘（UNC）库：本地镜像就绪就用本地镜像；镜像属于别的源目录时不误用', async () => {
  const home = tmp('of-unc-home');
  const uncA = '\\\\hhai-test:invalid\\MX\\llm';
  const uncB = '\\\\hhai-other:invalid\\MX\\llm';
  try {
    await withEnv({ OPENFILM_HOME: home, HHAI_HOME: undefined, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
      const mirrorHome = join(home, 'prompt');
      const { serverPath, modelPath } = makeAssets(mirrorHome);
      writeFileSync(join(mirrorHome, 'mirror-manifest.json'), JSON.stringify({
        version: 1,
        source: uncA,
        server: { rel: relative(mirrorHome, serverPath), size: statSync(serverPath).size, mtimeMs: 1 },
        model: { rel: relative(mirrorHome, modelPath), size: statSync(modelPath).size, mtimeMs: 2 },
      }));

      setPromptHome(uncA);
      assert.equal(promptRoot(), mirrorHome, 'UNC 库的本地镜像就绪时用 homeRoot 镜像');
      const state = await promptState();
      assert.equal(state.ready, true);
      assert.equal(state.server, serverPath);
      assert.equal(state.model, modelPath);

      /* 源换成另一个 UNC：旧镜像的 manifest.source 对不上，promptRoot 回退到新源目录，不偷用旧镜像 */
      setPromptHome(uncB);
      assert.equal(promptRoot(), uncB, '源换了目录时旧镜像不误用');
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(promptHomePointer(), uncB, '源离线抄不成时指针仍指源，不乱指');
    });
  } finally { clean(home); }
});

test('网络来源的后台镜像只复制 bin 与需要的 1.5B gguf、写清单并切指针到本地', { skip: process.platform !== 'win32' && 'Windows mirror layout' }, async () => {
  const home = tmp('of-mirror-dest-home');
  const src = tmp('of-mirror-fake-net-src');
  try {
    makeAssets(src, { server: true, model: true });
    writeFileSync(join(src, 'bin', 'ggml-base.dll'), 'dll');
    writeFileSync(join(src, 'models', 'other-70b.gguf'), 'huge-unrelated-model');
    mkdirSync(join(src, 'tmp'), { recursive: true });
    writeFileSync(join(src, 'tmp', 'junk.bin'), 'junk');

    await withEnv({ OPENFILM_HOME: home, HHAI_HOME: undefined, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
      assert.equal(setPromptHome(null), true, '开始时无指针');
      const out = await mirrorPromptAssets(src, join(home, 'prompt'), { network: true });
      assert.equal(out, join(home, 'prompt'));
      assert.equal(existsSync(join(out, 'bin', serverName())), true);
      assert.equal(existsSync(join(out, 'bin', 'ggml-base.dll')), true);
      assert.deepEqual(readdirSync(join(out, 'models')), [DEFAULT_MODEL.file], '无关的大 gguf 没被镜像');
      assert.equal(existsSync(join(out, 'tmp')), false, 'tmp 没被镜像');
      assert.equal(promptHomePointer(), out, '无指针且源是网络来源：镜像完成后指针更新到本地镜像');
      assert.equal(promptRoot(), out);
    });
  } finally { clean(home); clean(src); }
});

test('promptInstall：非 Windows 直接给 failed 中文提示且不联网；HHAI_LLAMA_SERVER 不存在时被忽略', async () => {
  const home = tmp('of-install-nonwin-home');
  const lib = makeAssets(tmp('of-install-nonwin-lib'));
  try {
    let fetches = 0;
    const oldFetch = globalThis.fetch;
    globalThis.fetch = /** @type {typeof fetch} */ (/** @type {any} */ (async () => { fetches += 1; throw new Error('network must not be called'); }));
    const desc = Object.getOwnPropertyDescriptor(process, 'platform');
    try {
      await withEnv({ OPENFILM_HOME: home, HHAI_HOME: undefined, HHAI_PROMPT_HOME: lib.modelPath ? dirname(dirname(lib.serverPath)) : undefined, HHAI_LLAMA_SERVER: join(home, 'missing-llama.exe'), PATH: home }, async () => {
        assert.equal(promptHomePointer(), '');
        const badDir = join(home, 'dir-named-like-server.exe');
        mkdirSync(badDir, { recursive: true });
        process.env.HHAI_LLAMA_SERVER = badDir;
        Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
        const withBadEnv = await promptState();
        assert.notEqual(withBadEnv.server, badDir, 'HHAI_LLAMA_SERVER 指到目录也不算');
        assert.equal(withBadEnv.server, lib.serverPath, '回到目录里的 server');
        process.env.HHAI_LLAMA_SERVER = join(home, 'missing-llama.exe');
        assert.equal((await promptState()).server, lib.serverPath, 'HHAI_LLAMA_SERVER 不存在时忽略，继续找目录里的');

        Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
        const st = await promptInstall();
        assert.equal(st.phase, 'failed');
        assert.match(st.error, /仅支持 Windows/);
        assert.equal(fetches, 0, '非 win32 没有去下 Windows zip');
      });
    } finally {
      globalThis.fetch = oldFetch;
      if (desc) Object.defineProperty(process, 'platform', desc);
    }
  } finally { clean(home); clean(dirname(dirname(lib.serverPath))); }
});

test('promptInstall：本地源已齐直接 done；库只有 gguf 缺 server 时补到本地 home，绝不写库', async () => {
  const home = tmp('of-install-home');
  const fullLib = tmp('of-full-lib');
  const partialLib = tmp('of-partial-lib');
  const binDir = tmp('of-path-bin');
  try {
    makeAssets(fullLib);
    makeAssets(partialLib, { server: false, model: true });
    const fakeBin = join(binDir, serverName());
    writeFileSync(fakeBin, 'MZ-fake-standalone');

    await withEnv({ OPENFILM_HOME: home, HHAI_HOME: undefined, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: binDir }, async () => {
      let fetches = 0;
      const oldFetch = globalThis.fetch;
      globalThis.fetch = /** @type {typeof fetch} */ (/** @type {any} */ (async () => { fetches += 1; throw new Error('unexpected download'); }));
      try {
        /* ① 本地源 server+模型齐全：0 下载指到源目录 */
        setPromptHome(fullLib);
        await promptInstall();
        const done1 = await until(async () => (await promptState()).phase === 'done' ? promptState() : null, 'ready source install');
        assert.equal(done1.ready, true);
        assert.equal(done1.server, join(fullLib, 'bin', serverName()));
        assert.equal(done1.folder, fullLib);
        assert.equal(existsSync(join(home, 'prompt')), false, '源已齐时不往本地 home 复制');
        assert.equal(existsSync(join(fullLib, 'tmp')), false);
        assert.equal(fetches, 0);

        /* 清掉已完成态与指针，模拟库里只有 gguf、缺 server 二进制 */
        rmSync(join(home, 'prompt-home.json'), { force: true });
        stop();
        setPromptHome(partialLib);
        process.env.HHAI_LLAMA_SERVER = fakeBin;
        await promptInstall();
        const done2 = await until(async () => (await promptState()).phase === 'done' ? promptState() : null, 'partial source install');
        const targetHome = join(home, 'prompt');
        assert.equal(done2.folder, targetHome, '运行根切到本地安装目录 homeRoot');
        assert.equal(done2.server, fakeBin);
        assert.ok(String(done2.model).startsWith(targetHome), `model 在本地安装目录：${done2.model}`);
        assert.equal(existsSync(join(partialLib, 'bin')), false, '没有往模型库里写 bin');
        assert.equal(existsSync(join(partialLib, 'tmp')), false, '没有往模型库里写 tmp');
        assert.equal(existsSync(join(partialLib, 'models', DEFAULT_MODEL.file)), true, '库内原 gguf 还在');
        assert.equal(fetches, 0, '已有 gguf 没重新下载');
      } finally { globalThis.fetch = oldFetch; }
    });
  } finally { clean(home); clean(fullLib); clean(partialLib); clean(binDir); }
});

test('promptInstall：mkdir 抛错变成 failed、无未处理拒绝、失败后能重试到 done', { skip: process.platform !== 'win32' && 'Windows install target' }, async () => {
  const home = tmp('of-install-fail-home');
  const partialLib = tmp('of-install-fail-lib');
  const unhandled = [];
  const uncaught = [];
  const onUnhandled = (e) => unhandled.push(e);
  const onUncaught = (e) => uncaught.push(e);
  process.on('unhandledRejection', onUnhandled);
  process.on('uncaughtException', onUncaught);
  try {
    makeAssets(partialLib, { server: false, model: true });
    /* 用一个同名普通文件挡住 homeRoot（.../prompt）：mkdir(.../prompt/bin, recursive) 必抛 ENOTDIR，管理员权限也拦得住 */
    writeFileSync(join(home, 'prompt'), 'blocker-file');

    await withEnv({ OPENFILM_HOME: home, HHAI_HOME: undefined, HHAI_PROMPT_HOME: undefined, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
      let fetches = 0;
      const oldFetch = globalThis.fetch;
      globalThis.fetch = /** @type {typeof fetch} */ (/** @type {any} */ (async () => { fetches += 1; throw new Error('must fail before download'); }));
      try {
        setPromptHome(partialLib);
        await promptInstall();
        const failed = await until(async () => { const s = await promptState(); return s.phase === 'failed' ? s : null; }, 'failed phase');
        assert.ok(failed.error, '失败原因写进 state.error');
        assert.equal(fetches, 0, 'mkdir 失败在去下载之前就拦住了');

        /* 解除阻挡，并给源目录补上 server 让它就绪（重试不再碰网络） */
        rmSync(join(home, 'prompt'), { force: true });
        makeAssets(partialLib, { server: true, model: false });
        await promptInstall();
        const done = await until(async () => { const s = await promptState(); return s.phase === 'done' ? s : null; }, 'retry done');
        assert.equal(done.phase, 'done');
        assert.equal(done.ready, true);
        assert.equal(done.error, '');
      } finally { globalThis.fetch = oldFetch; }
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(unhandled, [], '没有任何 unhandledRejection 逃逸');
    assert.deepEqual(uncaught, [], '没有任何 uncaughtException 逃逸');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    process.off('uncaughtException', onUncaught);
    clean(home); clean(partialLib);
  }
});

test('start：并发调用单飞只 spawn 一个进程，单个请求取消不杀掉共享启动', async () => {
  const home = tmp('of-start-home');
  const assets = tmp('of-start-assets');
  makeAssets(assets);
  try {
    await withEnv({ OPENFILM_HOME: home, HHAI_PROMPT_HOME: assets, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
      stop();
      /** @type {any[]} */
      const children = [];
      let spawns = 0;
      let healthy = true;
      const fakeSpawn = () => {
        spawns += 1;
        const child = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          killed: false,
          kill() { this.killed = true; },
        });
        children.push(child);
        return child;
      };
      const fakeFetch = /** @type {typeof fetch} */ (/** @type {any} */ (async () => ({ ok: healthy, json: async () => ({ status: 'ok' }) })));
      const deps = { spawn: /** @type {any} */ (fakeSpawn), fetch: fakeFetch, freePort: async () => 18991, pollMs: 5, timeoutMs: 2000 };

      const a = start({ deps });
      const b = start({ deps });
      const [ea, eb] = await Promise.all([a, b]);
      assert.equal(ea, eb, '并发 start 拿到同一个 entry');
      assert.equal(spawns, 1, '只 spawn 一次 llama-server');
      assert.equal(ea.port, 18991);

      /* 已经在跑的：再 warm 一次也复用同一个，不多开 */
      assert.equal(await start({ deps }), ea);
      assert.equal(spawns, 1);
      stop();
      assert.equal(children[0].killed, true, 'stop 关掉了子进程');
      children.length = 0;

      /* 启动途中 A 的 signal 取消：只取消 A 的等待；B 继续等到共享启动完成 */
      healthy = false;
      const ac = new AbortController();
      const pa = start({ signal: ac.signal, deps });
      const pb = start({ deps });
      await new Promise((resolve) => setTimeout(resolve, 20));
      ac.abort(new Error('caller left'));
      await assert.rejects(pa, /caller left/);
      assert.equal(spawns, 2, 'A 取消后 B 没有重新 spawn，仍然共享第一次启动');
      assert.equal(children[0].killed, false, '共享子进程没有被 A 的取消杀掉');
      healthy = true;
      const eb2 = await pb;
      assert.equal(eb2.port, 18991);
      assert.equal((await promptState()).running, true);
      stop();
    });
  } finally { stop(); clean(home); clean(assets); }
});

test('start：spawn 触发异步 error（ENOENT）时 reject 就绪 Promise、清 running、不抛 uncaughtException，且可重试', async () => {
  const home = tmp('of-spawn-err-home');
  const assets = tmp('of-spawn-err-assets');
  makeAssets(assets);
  const uncaught = [];
  const unhandled = [];
  const onUncaught = (e) => uncaught.push(e);
  const onUnhandled = (e) => unhandled.push(e);
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onUnhandled);
  try {
    await withEnv({ OPENFILM_HOME: home, HHAI_PROMPT_HOME: assets, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
      stop();
      let spawns = 0;
      const fakeSpawn = () => {
        spawns += 1;
        const child = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          killed: false,
          kill() { this.killed = true; },
        });
        if (spawns === 1) queueMicrotask(() => child.emit('error', Object.assign(new Error('spawn llama-server.exe ENOENT'), { code: 'ENOENT' })));
        return child;
      };
      const fakeFetch = /** @type {typeof fetch} */ (/** @type {any} */ (async () => ({ ok: true, json: async () => ({ status: 'ok' }) })));
      const deps = { spawn: /** @type {any} */ (fakeSpawn), fetch: fakeFetch, freePort: async () => 18992, pollMs: 5, timeoutMs: 2000 };

      await assert.rejects(start({ deps }), /ENOENT|启动失败/);
      assert.equal((await promptState()).running, false, 'spawn 失败后 running 已清空');
      await new Promise((resolve) => setTimeout(resolve, 30));

      /* 第二次能重新启动成功，证明 starting / running 都没卡死 */
      const entry = await start({ deps });
      assert.equal(entry.port, 18992);
      assert.equal(spawns, 2);
      stop();
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(uncaught, [], '没有 uncaughtException');
    assert.deepEqual(unhandled, [], '没有 unhandledRejection');
  } finally {
    stop();
    process.off('uncaughtException', onUncaught);
    process.off('unhandledRejection', onUnhandled);
    clean(home); clean(assets);
  }
});

test('P1-4 下载完整性：固定不可变 revision 与真实 SHA-256 常量；精确大小与哈希不过绝不落盘改名', async () => {
  const { createHash } = await import('node:crypto');
  const mod = await import('./prompt-optimizer.mjs');
  assert.match(DEFAULT_MODEL.sha256, /^[0-9a-f]{64}$/);
  assert.equal(DEFAULT_MODEL.bytes, 986048768);
  assert.ok(DEFAULT_MODEL.urls.every((u) => u.includes(`resolve/${DEFAULT_MODEL.revision}/`) && !u.includes('/resolve/main/')));
  assert.equal(mod.LLAMA_SERVER_RELEASE.tag, 'b13708');
  assert.match(mod.LLAMA_SERVER_RELEASE.sha256, /^[0-9a-f]{64}$/);
  assert.ok(mod.LLAMA_SERVER_RELEASE.bytes > 30_000_000);

  const dir = tmp('of-dl-verify');
  const dest = join(dir, 'model.gguf');
  const good = Buffer.from('GGUF-pinned-payload-for-test');
  const goodSha = createHash('sha256').update(good).digest('hex');
  const expected = { bytes: good.length, sha256: goodSha };
  const oldFetch = globalThis.fetch;
  let calls = 0;
  try {
    /* 正常下载：写 dest、清掉 .part */
    globalThis.fetch = /** @type {any} */ (async () => { calls += 1; return new Response(good, { status: 200 }); });
    await mod.downloadVerified(['https://mirror.example/model.gguf'], dest, expected);
    assert.ok(existsSync(dest) && !existsSync(`${dest}.part`));
    assert.equal(readFileSync(dest).toString(), good.toString());

    /* SHA-256 不符（大小一致、内容被篡改）：报错并清掉半成品 .part，绝不留下可用 dest */
    clean(dest);
    const tampered = Buffer.from(good); tampered[0] ^= 0xff;
    globalThis.fetch = /** @type {any} */ (async () => new Response(tampered, { status: 200 }));
    await assert.rejects(mod.downloadVerified(['https://mirror.example/model.gguf'], dest, expected), /SHA-256/);
    assert.ok(!existsSync(dest) && !existsSync(`${dest}.part`), '哈希不符不留 dest 与 .part');

    /* 截断（大小不符）：报错并清理 */
    globalThis.fetch = /** @type {any} */ (async () => new Response(good.subarray(0, 10), { status: 200 }));
    await assert.rejects(mod.downloadVerified(['https://mirror.example/model.gguf'], dest, expected), /大小不符/);
    assert.ok(!existsSync(dest) && !existsSync(`${dest}.part`));

    /* 上次已下满 .part 断在写盘前：416 直接对已有全量文件算哈希，通过后原子改名 */
    writeFileSync(`${dest}.part`, good);
    globalThis.fetch = /** @type {any} */ (async (_url, init) => {
      assert.equal(init.headers.Range, `bytes=${good.length}-`);
      return new Response(null, { status: 416 });
    });
    await mod.downloadVerified(['https://mirror.example/model.gguf'], dest, expected);
    assert.equal(readFileSync(dest).toString(), good.toString());
  } finally { globalThis.fetch = oldFetch; clean(dir); }
});

test('P2-2 promptChat 推理请求合并调用方 signal：HTTP 断连取消会中止 chat/completions fetch 并返回 reason=cancelled', async () => {
  const { promptChat, combineSignals } = await import('./prompt-optimizer.mjs');
  const home = tmp('of-chat-home');
  const assets = tmp('of-chat-assets');
  makeAssets(assets);
  try {
    await withEnv({ OPENFILM_HOME: home, HHAI_PROMPT_HOME: assets, HHAI_PROMPT_MODEL: undefined, HHAI_LLAMA_SERVER: undefined, PATH: home }, async () => {
      await stop();
      const fakeSpawn = () => Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(), stderr: new EventEmitter(), killed: false,
        kill() { this.killed = true; },
      });
      const fakeFetch = /** @type {typeof fetch} */ (/** @type {any} */ (async () => ({ ok: true, json: async () => ({ status: 'ok' }) })));
      await start({ deps: { spawn: /** @type {any} */ (fakeSpawn), fetch: fakeFetch, freePort: async () => 18993, pollMs: 5, timeoutMs: 2000 } });

      const oldFetch = globalThis.fetch;
      let capturedSignal = null;
      try {
        /* 1. 调用方中途取消：fetch 的 signal 必须随之 abort，promptChat 返回 cancelled 而不是 failed */
        globalThis.fetch = /** @type {typeof fetch} */ (/** @type {any} */ (async (_url, init) => {
          capturedSignal = init.signal;
          return new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('aborted by caller')), { once: true });
          });
        }));
        const ac = new AbortController();
        const pending = promptChat({ messages: [{ role: 'user', content: 'hi' }], signal: ac.signal });
        await new Promise((r) => setTimeout(r, 10));
        ac.abort();
        const out = await pending;
        assert.equal(out.reason, 'cancelled', JSON.stringify(out));
        assert.equal(capturedSignal?.aborted, true, '传给 llama-server 的 fetch signal 已被调用方取消联动触发');

        /* 2. 不取消时正常解析回答 */
        globalThis.fetch = /** @type {typeof fetch} */ (/** @type {any} */ (async (_url, init) => {
          assert.ok(init.signal && !init.signal.aborted);
          return new Response(JSON.stringify({ choices: [{ message: { content: '雨夜霓虹街头' } }] }), { status: 200 });
        }));
        const okOut = await promptChat({ messages: [{ role: 'user', content: 'hi' }] });
        assert.equal(okOut.ok, true);
        assert.equal(okOut.text, '雨夜霓虹街头');
      } finally { globalThis.fetch = oldFetch; }

      /* combineSignals 纯函数：任一触发即触发 */
      const a = new AbortController();
      const b = new AbortController();
      const merged = combineSignals([a.signal, b.signal]);
      assert.equal(merged.aborted, false);
      b.abort();
      assert.equal(merged.aborted, true);
    });
  } finally { await stop(); clean(home); clean(assets); }
});
