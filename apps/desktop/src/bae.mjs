/**
 * BAE（betterAfterEffects，Apache-2.0）在 HHAIStudio 里的那一页：**动效**。
 *
 * 它不是一个网页，是一个原生程序（Rust + wgpu/D3D12 的 AE 替代品），所以这一页是「进程外真内嵌」：
 *   1. 我们拉起 bae.exe（随包的 resources/bae，或开发者机器上已经解出来的那份）；
 *   2. bae-host（native/bae-host/baeHost.cs 编出来的十 KB 小程序）用 SetParent 把 BAE 的主窗口
 *      变成我们主窗口的子窗口，按页面里那一块占位区的矩形摆好 —— 于是它看起来就是页面里的一块；
 *   3. 页面缩放/窗口改变时，页面把新的矩形发过来，bae-host 跟着 MoveWindow（并保持它压在 Chromium 上面）；
 *   4. 离开这一页就 deactivate（焦点还给网页 + SW_HIDE），回来就 activate（摆回原位 + 提到顶 + 焦点给它）——
 *      两条都是 bae-host 里一次做完的原子命令，进程与挂接一直在，所以来回切和画布一样是瞬时的；
 *   5. 关掉这一页是 close（先还给桌面，再 WM_CLOSE 让 BAE 自己问保存；等够时间才兜底结束）。
 *
 * 第二件事是**引擎模式**：`bae render` 无窗口渲染（PNG/TIFF/EXR 序列、h264/hevc/mov、wav），
 * 带 --json 的输出里有逐阶段耗时与失败的素材；产物交给页面导进工程，落在时间轴上。
 *
 * 第三件事是 **MCP**：BAE 每次启动都在 %LOCALAPPDATA%\BAE\State\mcp-endpoint.json 里写一个本地端点
 * （127.0.0.1 + 每次换新的 Bearer 口令），217 个工具（stage_describe、command_batch、render_frame…），
 * 页面与外面的 AI 都通过它在那份工程里搭动效。
 *
 * 实测记下的三个坑（都写进了代码里）：
 *   - **stdout 不能提前关**：BAE 打印时管道断了会 panic（os error 232），所以它的 stdout/stderr 整场都
 *     重定向进日志文件，进程活着就一直开着；
 *   - **MCP 端点每次启动都换端口与口令**，只能每次重读 mcp-endpoint.json，不能写死；
 *   - **单实例**：BAE 自己有 bae-gui.pid 锁。已经有一个在跑的时候我们接管那一个（attach 它的 pid），
 *     而不是再起一个（再起一个只会立刻退出）。
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { replaceRenderedFile } from './replace-file.mjs';
export { replaceRenderedFile } from './replace-file.mjs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, dialog, screen } from 'electron';
import { compsOf, frameInPixels, locateBae, readEndpoint, runningPid } from './bae-paths.mjs';

/* BAE 的界面语言（它读 BAE_LANG）：软件说中文，动效引擎里也是中文；要临时换语言改这个环境变量即可 */
const baeLang = () => String(process.env.HHAI_BAE_LANG ?? 'zh').trim() || 'zh';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const localAppData = () => process.env.LOCALAPPDATA ?? join(app.getPath('home'), 'AppData', 'Local');

/** 一张图里能认的东西：渲染出来的成片与序列。 */
const RENDER_FILTERS = [
  { name: '动效成片与序列', extensions: ['mp4', 'mov', 'mkv', 'h264', 'hevc', 'png', 'tif', 'tiff', 'exr', 'jpg', 'jpeg', 'wav'] },
  { name: '所有文件', extensions: ['*'] },
];

/**
 * 动效页的服务。主进程只创建一个。
 * @param {{ dataDir: string, log: (line: string) => void, getWindow: () => Electron.BaseWindow | null }} opts
 */
export function createBaeService({ dataDir, log, getWindow }) {
  const lad = localAppData();
  const found = locateBae({
    resourcesPath: process.resourcesPath,
    dataDir,
    env: process.env,
    /* 开发者机器上已经解出来的那份（--depth 的参考包） */
    extra: [here('../runtime/bae'), 'C:\\hhai-build\\ref\\bae-release\\extracted'],
  });
  const helperDirs = [process.resourcesPath ? join(process.resourcesPath, 'bae-host') : '', here('../runtime/bae-host')].filter(Boolean);
  const helperExe = helperDirs.map((one) => join(one, 'baeHost.exe')).find((one) => existsSync(one)) ?? '';
  const ready = Boolean(found.exe) && Boolean(helperExe);

  const logsDir = join(dataDir, 'logs');
  mkdirSync(logsDir, { recursive: true });
  const sessionLog = join(logsDir, 'bae.log');

  /** 我们拉起的那一个：{ child|null, pid, stream }；接管别人跑的那一个时 child 为 null */
  let current = null;
  let helper = null;
  let helperQueue = [];
  let attached = false;
  let visible = false;
  let lastFrame = null;
  let endpoint = null;
  let endpointTimer = null;
  let topTimer = null;
  let notify = () => {};
  const mcpSessions = new Map();

  /* ── 打过补丁的 BAE 原生工具条回调：BAE 在工具条上点按钮，往这里发一个本地 HTTP POST ── */
  const bridgeToken = randomUUID();
  const bridgeFile = join(dataDir, 'bae-bridge.json');
  const toolbarActions = new Set(['create', 'import', 'render', 'sync', 'ai', 'start']);
  let bridgeServer = null;
  let bridgeUrl = '';
  let bridgeEnvActive = false;

  async function ensureBridge() {
    if (bridgeServer?.listening && bridgeUrl) return;
    bridgeServer = createServer((req, res) => {
      const reply = (code, ok) => {
        res.writeHead(code, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ ok }));
      };
      try {
        if (req.method !== 'POST' || !String(req.url ?? '').startsWith('/toolbar')) { reply(404, false); return; }
        if (req.headers['x-hhai-token'] !== bridgeToken) { reply(403, false); return; }
        let raw = '';
        req.on('data', (chunk) => { raw += chunk; if (raw.length > 8192) req.destroy(); });
        req.on('end', () => {
          try {
            const action = String(JSON.parse(raw || '{}')?.action ?? '');
            if (!toolbarActions.has(action)) { reply(400, false); return; }
            broadcast({ type: 'toolbar', action });
            reply(200, true);
          } catch { reply(400, false); }
        });
        req.on('error', () => {});
      } catch { reply(500, false); }
    });
    bridgeServer.unref?.();
    await new Promise((resolve, reject) => {
      bridgeServer.once('error', reject);
      bridgeServer.listen(0, '127.0.0.1', () => resolve());
    });
    const port = bridgeServer.address()?.port;
    bridgeUrl = `http://127.0.0.1:${port}/toolbar`;
    try { writeFileSync(bridgeFile, JSON.stringify({ url: bridgeUrl, token: bridgeToken }), 'utf8'); } catch { /* env 仍然可用 */ }
  }

  const say = (line) => log(`bae: ${line}\n`);

  /* ── bae-host：一行一条命令，一条命令回一行 ── */
  function helperStart() {
    if (helper) return helper;
    if (!helperExe) return null;
    helper = spawn(helperExe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buffer = '';
    helper.stdout.setEncoding('utf8');
    helper.stdout.on('data', (chunk) => {
      buffer += chunk;
      let cut;
      while ((cut = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, cut).trim();
        buffer = buffer.slice(cut + 1);
        if (!line) continue;
        /* `# ...` 是 helper 的旁路日志（环境/诊断），不算命令回话（实测一条多余的启动行会把回话整体错位） */
        if (line.startsWith('#')) { say(`host ${line}`); continue; }
        const wait = helperQueue.shift();
        if (wait) wait(line);
      }
    });
    helper.stderr.setEncoding('utf8');
    helper.stderr.on('data', (chunk) => say(`host: ${String(chunk).trim()}`));
    helper.on('exit', (code) => { say(`host exited ${code}`); helper = null; helperQueue = []; attached = false; });
    return helper;
  }

  function helperSay(command, timeoutMs = 30000) {
    const proc = helperStart();
    if (!proc) return Promise.resolve('err no-host');
    return new Promise((done) => {
      let settled = false;
      const finish = (line) => { if (settled) return; settled = true; clearTimeout(timer); done(line); };
      const timer = setTimeout(() => finish('err timeout'), timeoutMs);
      helperQueue.push(finish);
      try { proc.stdin.write(`${command}\n`); } catch (error) { finish(`err ${error.message}`); }
    });
  }

  function hostHandle() {
    const win = getWindow();
    if (!win || win.isDestroyed?.()) return '';
    try {
      const buffer = win.getNativeWindowHandle();
      const value = buffer.length >= 8 ? buffer.readBigUInt64LE(0) : BigInt(buffer.readUInt32LE(0));
      return `0x${value.toString(16)}`;
    } catch { return ''; }
  }

  function scaleFactor() {
    const win = getWindow();
    try { return screen.getDisplayMatching(win.getBounds()).scaleFactor || 1; } catch { return 1; }
  }

  function broadcast(event) { try { notify(event); } catch { /* 页面可能已经关了 */ } }

  /* BAE 启动后会写 mcp-endpoint.json：读到它就是「AI 可以接管了」 */
  function watchEndpoint(pid) {
    clearInterval(endpointTimer);
    const tick = () => {
      const now = readEndpoint(lad);
      if (!now) return;
      if (pid && now.pid && now.pid !== pid) return;
      endpoint = now;
      clearInterval(endpointTimer);
      endpointTimer = null;
      say(`mcp at ${now.url}`);
      broadcast({ type: 'ready', port: now.port ?? null });
    };
    tick();
    endpointTimer = setInterval(tick, 400);
    endpointTimer.unref?.();
  }

  function pidNow() {
    if (streamRun && !streamRun.child.killed) return streamRun.child.pid;
    return current?.pid ?? runningPid(lad) ?? null;
  }

  function pidAlive(pid) {
    if (!pid || typeof pid !== 'number') return false;
    try { process.kill(pid, 0); return true; } catch { return false; }
  }

  function killProcessTree(pid) {
    if (!pidAlive(pid)) return;
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
      else process.kill(pid, 'SIGKILL');
    } catch { /* 已经退出 */ }
  }

  function state() {
    return {
      ready,
      dir: found.dir,
      exe: found.exe,
      helper: helperExe,
      running: Boolean(pidNow()),
      pid: pidNow(),
      attached: Boolean(attached),
      visible: Boolean(visible),
      frame: lastFrame,
      mcp: endpoint ? { url: endpoint.url, port: endpoint.port ?? null } : null,
      log: sessionLog,
      nativeTools: existsSync(join(found.dir, '.hhai-native-toolbar')) && (!current || bridgeEnvActive),
    };
  }

  /** 拉起（或接管已经在跑的）BAE。 */
  async function open() {
    /* 默认绝不开独立窗口版 BAE：open 统一走无窗口帧流（调试窗口版须显式设 HHAI_BAE_ALLOW_WINDOW=1） */
    if (process.env.HHAI_BAE_ALLOW_WINDOW !== '1') {
      await streamOpen();
      return state();
    }
    if (!ready) return { ...state(), error: found.exe ? 'no-helper' : 'no-bae' };
    if (current?.child && !current.child.killed) return state();
    const running = runningPid(lad);
    if (running) {
      /* 已经有一个在跑：接管它。BAE 的单实例锁不允许第二个，硬起也只会立刻退出。
         接管的进程不是本轮用桥环境变量拉起的，原生工具条可能未挂桥，state.nativeTools 会如实反映。 */
      bridgeEnvActive = false;
      current = { child: null, pid: running, stream: null };
      say(`adopted running pid ${running}`);
      watchEndpoint(running);
      return state();
    }
    try { await ensureBridge(); } catch (error) { say(`toolbar bridge failed ${error?.message ?? error}`); }
    /* stdout/stderr 整场重定向进日志：管道被提前关掉 BAE 会 panic（实测 os error 232） */
    const stream = createWriteStream(sessionLog, { flags: 'a' });
    stream.write(`\n=== bae ${new Date().toISOString()} ===\n`);
    const child = spawn(found.exe, [], {
      cwd: dirname(found.exe),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
      env: {
        ...process.env,
        BAE_LANG: baeLang(),
        ...(bridgeUrl ? { HHAI_MOTION_BRIDGE_URL: bridgeUrl, HHAI_MOTION_BRIDGE_TOKEN: bridgeToken, HHAI_MOTION_BRIDGE_FILE: bridgeFile } : {}),
      },
    });
    bridgeEnvActive = Boolean(bridgeUrl);
    child.stdout.pipe(stream, { end: false });
    child.stderr.pipe(stream, { end: false });
    child.on('error', (error) => say(`spawn error ${error.message}`));
    child.on('exit', (code) => {
      say(`exited ${code}`);
      if (current?.child === child) current = null;
      bridgeEnvActive = false;
      attached = false;
      visible = false;
      stopTop();
      broadcast({ type: 'closed', code });
    });
    current = { child, pid: child.pid, stream };
    say(`spawned pid ${child.pid} from ${found.exe}`);
    watchEndpoint(child.pid);
    return state();
  }

  /**
   * 页面里那一块的位置变了（或者刚打开这一页）：把 BAE 挂上/挪过去。
   * @param {{left:number,top:number,width:number,height:number}|null} rect CSS 像素，相对窗口内容左上角
   */
  async function frame(rect) {
    if (streamRun || process.env.HHAI_BAE_ALLOW_WINDOW !== '1') return state();
    const target = frameInPixels(rect, scaleFactor());
    if (!target) return state();
    lastFrame = target;
    const pid = pidNow();
    if (!pid) return state();
    const host = hostHandle();
    if (!host) { say('no host handle'); return state(); }
    if (!attached) {
      const answer = await helperSay(`attach ${pid} ${host} ${target.x} ${target.y} ${target.width} ${target.height} 25000`, 30000);
      attached = answer.startsWith('ok');
      visible = attached;
      say(`attach ${answer}`);
      if (!attached) return state();
      watchTop();
    } else {
      /* move 在 bae-host 里会顺手把它重新提到 Chromium 上面（实测 Chromium 会自己跑上来） */
      const answer = await helperSay(`move ${target.x} ${target.y} ${target.width} ${target.height}`, 5000);
      if (!answer.startsWith('ok')) { attached = false; say(`move ${answer}`); }
    }
    broadcast({ type: 'frame', attached });
    return state();
  }

  /**
   * Chromium 的渲染子窗口会在运行中跑到 BAE 上面（窗口重建/最大化/焦点切换），BAE 就再也收不到鼠标。
   * 显示期间每 800ms 轻量提一次顶（一条 SetWindowPos，不激活、不动位置），一毫秒级，看不出闪。
   */
  function watchTop() {
    if (topTimer) return;
    topTimer = setInterval(() => {
      if (!visible || !attached) return;
      void helperSay('top', 3000).then((answer) => { if (!answer.startsWith('ok')) attached = false; });
    }, 800);
    topTimer.unref?.();
  }

  function stopTop() { if (topTimer) { clearInterval(topTimer); topTimer = null; } }

  /** 进这一页：一次做完「摆回原位 + 提到顶 + 显示 + 焦点给它」（bae-host 的原子命令）。 */
  async function show() {
    if (streamRun || process.env.HHAI_BAE_ALLOW_WINDOW !== '1') return state();
    if (!attached) return state();
    const spot = lastFrame;
    const answer = spot
      ? await helperSay(`activate ${spot.x} ${spot.y} ${spot.width} ${spot.height}`, 5000)
      : await helperSay('show', 5000);
    visible = answer.startsWith('ok');
    if (visible) watchTop();
    say(`activate ${answer}`);
    return state();
  }

  /** 离开这一页：焦点先还给网页再藏起来（否则回主界面敲快捷键会失灵）。 */
  async function hide() {
    if (!attached) { visible = false; stopTop(); return state(); }
    const answer = await helperSay('deactivate', 5000);
    visible = false;
    stopTop();
    say(`deactivate ${answer}`);
    return state();
  }

  /** 预热：只把进程拉起来（不挂、不显示），回来点「动效」时省掉那 2~4 秒启动。 */
  async function prewarm() {
    /* 空闲预热不再拉起无参窗口版 BAE（那是桌面弹出独立 BAE 窗口的根源） */
    return state();
  }

  /** 关掉动效页：先把它还回桌面（免得卡在我们的窗口里），再让 BAE 自己收尾。 */
  async function close() {
    stopTop();
    if (attached) { await helperSay('deactivate', 3000); await helperSay('detach', 5000); attached = false; visible = false; }
    const pid = pidNow();
    const child = current?.child;
    if (pid) {
      await helperSay('close', 3000);
      /* 让它自己问「要不要保存」：等最多 12 秒（4 秒不够，它弹保存框时会被硬杀，下次启动就弹崩溃恢复） */
      for (let i = 0; i < 60; i++) {
        await new Promise((done) => setTimeout(done, 200));
        if (!runningPid(lad)) break;
      }
    }
    try { if (child && !child.killed) child.kill(); } catch { /* 已经没了 */ }
    current = null;
    attached = false;
    visible = false;
    endpoint = null;
    clearInterval(endpointTimer);
    endpointTimer = null;
    mcpSessions.clear();
    broadcast({ type: 'closed', code: null });
    return state();
  }

  /** 选一张 BAE 渲染出来的东西（页面把它导进工程，落到时间轴）。 */
  async function pickRenders() {
    const win = getWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: '选择 BAE 渲染出来的成片或序列',
      properties: ['openFile', 'multiSelections'],
      filters: RENDER_FILTERS,
    }).catch(() => ({ canceled: true, filePaths: [] }));
    return result.canceled ? [] : result.filePaths.filter((one) => typeof one === 'string');
  }

  /** 选一份 .bae 工程（引擎模式：不开界面，直接渲出来）。 */
  async function pickProject() {
    const win = getWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      title: '选择 BAE 工程',
      properties: ['openFile'],
      filters: [{ name: 'BAE 工程', extensions: ['bae', 'baez'] }, { name: '所有文件', extensions: ['*'] }],
    }).catch(() => ({ canceled: true, filePaths: [] }));
    return result.canceled ? null : (result.filePaths[0] ?? null);
  }

  /**
   * 一份工程里有哪些合成。
   *
   * `bae render` 必须要 `--comp`（实测 1.1.43：不给就报「required arguments were not provided: --comp」），
   * 而工程界面上「引擎渲染」只让用户选了 .bae。所以先跑一次 `bae export-json`（不开窗口、不占 GPU，
   * 一份工程几十毫秒）把合成名读出来：结构是 prims → 「合成」文件夹 → 每个合成一个 prim，其下有 layers。
   * @returns {Promise<{ path: string, name: string }[]>}
   */
  function listComps(project) {
    return new Promise((done, fail) => {
      const child = spawn(found.exe, ['export-json', project], { cwd: dirname(found.exe), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let text = '';
      let errors = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { text += chunk; });
      child.stderr.on('data', (chunk) => { errors += chunk; });
      child.on('error', fail);
      child.on('exit', (code) => {
        if (code !== 0) { fail(new Error((errors.trim() || `读不出工程（退出码 ${code}）`).slice(0, 300))); return; }
        let doc = null;
        try { doc = JSON.parse(text.slice(text.indexOf('{'))); } catch { fail(new Error('工程不是 BAE 的 JSON 导出')); return; }
        done(compsOf(doc));
      });
    });
  }

  /**
   * 引擎模式：无窗口渲染一份 .bae 工程。
   * `bae render <project> --comp <名> -o <out> --json`：输出里带各阶段耗时与失败的素材，失败退出码 2。
   * 不给 comp 时用工程里的第一个合成（单合成工程就是它本身），并把用到的名字回给页面。
   * @param {{ project: string, out: string, comp?: string, format?: string, resolution?: string, range?: string }} opts
   */
  async function render(opts = {}) {
    const project = String(opts.project ?? '');
    const out = String(opts.out ?? '');
    if (!existsSync(project)) throw new Error('工程不存在');
    if (!out) throw new Error('没有给出输出路径');
    if (!found.exe) throw new Error('这台电脑上没有 BAE');
    let comp = String(opts.comp ?? '').trim();
    if (!comp) {
      const comps = await listComps(project);
      if (!comps.length) throw new Error('这份工程里没有合成（先在 BAE 里建一个合成再渲）');
      comp = comps[0].name;
      if (comps.length > 1) say(`render: ${comps.length} comps, using ${comp}`);
    }
    const args = ['render', project, '--comp', comp, '-o', out, '--json', '--log', 'warn'];
    if (opts.resolution) args.push('--resolution', String(opts.resolution));
    /* 实测：不给 --frames 只渲第 0 帧（frames 数组里只有一个 frame:0），所以默认整段。 */
    args.push('--frames', opts.range ? String(opts.range) : 'all');
    if (opts.format) args.push('-f', String(opts.format));
    const report = await new Promise((done, fail) => {
      const child = spawn(found.exe, args, { cwd: dirname(found.exe), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let text = '';
      let errors = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      /* 整场读完再判：中途关管道会让它 panic */
      child.stdout.on('data', (chunk) => { text += chunk; });
      child.stderr.on('data', (chunk) => { errors += chunk; });
      child.on('error', (error) => fail(error));
      child.on('exit', (code) => {
        say(`render exit ${code}`);
        let parsed = null;
        const start = text.indexOf('{');
        if (start >= 0) { try { parsed = JSON.parse(text.slice(start)); } catch { parsed = null; } }
        if (code === 0) done({ report: parsed, log: errors });
        else fail(new Error((errors.trim() || `渲染失败（退出码 ${code}）`).slice(0, 400)));
      });
    });
    return { out, comp, report: report.report, log: report.log };
  }

  /**
   * BAE 界面里现在开的是哪一份工程。
   * 它自己把最近打开的写在 %LOCALAPPDATA%\BAE\State\recent-projects.json（[{ path, opened }]，秒级时间戳），
   * 取 opened 最大且文件还在的那一份；读不到就 null。
   * @returns {string | null}
   */
  function activeProject() {
    try {
      const state = join(lad, 'BAE', 'State', 'recent-projects.json');
      if (!existsSync(state)) return null;
      const list = JSON.parse(readFileSync(state, 'utf8'));
      if (!Array.isArray(list)) return null;
      const live = list
        .filter((one) => one && typeof one.path === 'string' && existsSync(one.path))
        .sort((a, b) => Number(b.opened ?? 0) - Number(a.opened ?? 0));
      return live[0]?.path ?? null;
    } catch { return null; }
  }

  /** 一份工程「有没有变」的记号：改过就换（页面拿它判断要不要重渲）。 */
  function stamp(project) {
    try {
      const info = statSync(project);
      return `${Math.round(info.mtimeMs)}|${info.size}`;
    } catch { return ''; }
  }

  /**
   * 同步渲染（B：动效 → 主界面素材，PR/AE 的 Dynamic Link 那一路）。
   * 渲到<b>固定的那个文件名</b>上：同一份工程的同一个合成，每次都写回同一个 `.mp4`。
   * 于是时间轴上那条素材（link 进工程的那一条）内容被替换、剪辑点不动 —— 回主界面按一下播放就是新的动效，
   * 不需要「再导一遍」，也不会在素材箱里攒出一堆带时间戳的同名文件。
   * 先渲到临时名、成功后再改名过去：渲染中途失败不会把上一次能用的那份毁掉。
   * @param {{ project: string, comp?: string, ext?: string, resolution?: string }} opts
   */
  async function sync(opts = {}) {
    const project = String(opts.project ?? '');
    if (!project) throw new Error('没有正在编辑的工程');
    if (!existsSync(project)) throw new Error('工程文件不在了');
    const ext = String(opts.ext ?? 'mp4').replace(/[^\w]/g, '') || 'mp4';
    const folder = join(dataDir, 'bae-renders', 'sync');
    mkdirSync(folder, { recursive: true });
    const slug = (text) => String(text).replace(/\.(bae|baez)$/i, '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(-64);
    const stem = slug(project.replace(/\.(bae|baez)$/i, '').split(/[\\/]/).pop() ?? 'project');
    const started = Date.now();
    const temp = join(folder, `.${stem}-${started}.tmp.${ext}`);
    const done = await render({ project, out: temp, comp: opts.comp, resolution: opts.resolution });
    /* 合成名这时候才知道（不给 comp 时 render 用工程里的第一个），所以固定名里带上它 */
    const out = join(folder, `${stem}-${slug(done.comp || 'comp')}.${ext}`);
    replaceRenderedFile(temp, out);
    say(`sync ${out} (${Date.now() - started} ms)`);
    return { out, comp: done.comp, ms: Date.now() - started, report: done.report };
  }

  /**
   * 动效片段：把一条动效工程渲到<b>工程自己的素材位</b>上（`assets/motion/<id>.mp4`），文件名固定。
   * 时间轴上那条素材的剪辑点不动，回主界面按播放就是新的动效；先渲临时名、成功再改名，
   * 渲染中途失败不会把上一次能看的那份毁掉。
   * @param {{ project: string, out: string, comp?: string, resolution?: string, format?: string }} opts
   */
  async function syncTo(opts = {}) {
    const project = String(opts.project ?? '');
    const out = String(opts.out ?? '');
    if (!project) throw new Error('没有正在编辑的动效工程');
    if (!out) throw new Error('没有给出落盘位置');
    if (!existsSync(project)) throw new Error('动效工程文件不在了');
    mkdirSync(dirname(out), { recursive: true });
    const started = Date.now();
    const temp = `${out}.${started}.partial${extname(out)}`;
    let done;
    try {
      done = await render({ project, out: temp, comp: opts.comp, resolution: opts.resolution, format: opts.format });
    } catch (error) {
      try { rmSync(temp, { force: true }); } catch { /* 清理失败不盖住渲染错误 */ }
      throw error;
    }
    replaceRenderedFile(temp, out);
    say(`syncTo ${out} (${Date.now() - started} ms)`);
    return { out, comp: done.comp, ms: Date.now() - started, report: done.report };
  }

  /* ── MCP：BAE 的本地端点（Streamable HTTP，Bearer 口令） ── */
  async function mcpSession() {
    const fileNow = readEndpoint(lad);
    const now = endpoint ?? (fileNow && (!fileNow.pid || pidAlive(fileNow.pid)) ? fileNow : null);
    if (!now) throw new Error('BAE 还没起来（没有 mcp-endpoint.json）');
    endpoint = now;
    const cached = mcpSessions.get(`${now.url}|${now.token}`);
    if (cached) return cached;
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${now.token}` };
    const post = async (body, sessionId) => {
      const response = await fetch(now.url, {
        method: 'POST',
        headers: sessionId ? { ...headers, 'mcp-session-id': sessionId } : headers,
        body: JSON.stringify(body),
      });
      const sid = response.headers.get('mcp-session-id') ?? sessionId ?? '';
      const raw = await response.text();
      /* 可能是 SSE（event: message / data: {...}），也可能直接是 JSON */
      const line = raw.split('\n').reverse().find((one) => one.startsWith('data:')) ?? raw;
      const payload = line.replace(/^data:\s*/, '').trim();
      if (!payload) return { sid, value: null };
      try { return { sid, value: JSON.parse(payload) }; } catch { return { sid, value: null, raw: payload }; }
    };
    const init = await post({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'hhaistudio', version: app.getVersion() } },
    }, '');
    const session = { url: now.url, sid: init.sid, post };
    mcpSessions.set(`${now.url}|${now.token}`, session);
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, init.sid).catch(() => {});
    return session;
  }

  /** 调一个 BAE 的 MCP 工具（名字与参数就是它 tools/list 里的那些）。 */
  async function mcp(tool, args = {}) {
    const name = String(tool ?? '');
    if (!name) throw new Error('没有给出工具名');
    const session = await mcpSession();
    const answer = await session.post({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args ?? {} } }, session.sid);
    if (answer.value?.error) throw new Error(String(answer.value.error.message ?? 'BAE 报错'));
    const result = answer.value?.result;
    /* MCP 的 content 是一串块：文本块拼起来就是它说的话 */
    if (Array.isArray(result?.content)) return result.content.map((one) => (typeof one?.text === 'string' ? one.text : '')).join('\n');
    return result ?? answer.raw ?? null;
  }

  async function mcpTools() {
    const session = await mcpSession();
    const answer = await session.post({ jsonrpc: '2.0', id: Date.now(), method: 'tools/list' }, session.sid);
    return (answer.value?.result?.tools ?? []).map((one) => ({ name: one.name, description: one.description ?? '' }));
  }

  /** 「怎么让外面的 AI 接上这一份 BAE」：口令每次启动都换，所以每次现写。 */
  function mcpConfig() {
    const now = endpoint ?? readEndpoint(lad);
    if (!now) return null;
    return { mcpServers: { bae: { type: 'http', url: now.url, headers: { Authorization: `Bearer ${now.token}` } } } };
  }

  /**
   * 内置聊天那一侧用：BAE 现在的端点（url + 口令）。每次都被重新读一遍 —— 端口与口令是 BAE 启动时随机换的，
   * 会话建立的那一刻拿到的是那次启动的，BAE 不重启就一直有效。
   */
  function mcpEndpoint() {
    const now = endpoint ?? readEndpoint(lad);
    if (!now) return null;
    if (now.pid && !pidAlive(now.pid)) return null;
    return { url: now.url, token: now.token, pid: now.pid ?? null };
  }

  function writeMcpConfig(file) {
    const config = mcpConfig();
    if (!config) return null;
    const target = file || join(dataDir, 'bae-mcp.json');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    return target;
  }

  /* ── 无窗口帧流（--ui-stream）：BAE 不再开原生窗口，画面与输入走本机 HTTP，由页面里的 canvas 接住 ── */
  let streamRun = null;

  function streamNow() {
    return streamRun ? { url: streamRun.url, width: streamRun.width, height: streamRun.height, running: !streamRun.child.killed } : null;
  }

  /**
   * 起一个「没有窗口」的 BAE：进程照跑，界面离屏画好交给我们。
   * @param {{ width?: number, height?: number, fps?: number }} opts 画面按物理像素给
   */
  async function streamOpen(opts = {}) {
    if (!ready) return { ok: false, error: found.exe ? 'no-helper' : 'no-bae' };
    if (streamRun && !streamRun.child.killed) {
      return { ok: true, ...streamNow() };
    }
    const width = Math.max(320, Math.round(Number(opts.width) || 1600));
    const height = Math.max(240, Math.round(Number(opts.height) || 1000));
    const fps = Math.max(1, Math.round(Number(opts.fps) || 30));
    /* 起帧流前先清掉残留的窗口版 BAE：否则独立窗口留在桌面，还占着状态目录与 mcp-endpoint.json */
    if (current?.child && !current.child.killed) {
      try { current.child.kill(); } catch { /* noop */ }
      current = null;
    }
    const staleGui = runningPid(lad);
    if (staleGui) {
      say(`closing leftover windowed BAE pid ${staleGui} before stream`);
      killProcessTree(staleGui);
      await new Promise((r) => setTimeout(r, 800));
    }
    const stream = createWriteStream(sessionLog, { flags: 'a' });
    stream.write(`\n=== bae --ui-stream ${new Date().toISOString()} ===\n`);
    const args = ['--ui-stream=0', '--ui-size', `${width}x${height}`, '--ui-fps', String(fps)];
    // 工作副本工程路径作为裸尾参：后端 options_from_args 解析成 project，启动即打开。
    if (opts.project) args.push(String(opts.project));
    const child = spawn(found.exe, args, {
      cwd: dirname(found.exe),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, BAE_LANG: baeLang() },
    });
    let url = '';
    let buffered = '';
    const readyUrl = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('BAE 帧流没起来（30 秒没给地址）')), 30000);
      child.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        buffered += text;
        const match = /ui-stream: (http:\/\/\S+)/.exec(buffered);
        if (match && !url) {
          url = match[1].trim();
          clearTimeout(timer);
          resolve(url);
        }
      });
      child.stderr.on('data', (chunk) => stream.write(chunk));
      child.on('error', (error) => { clearTimeout(timer); reject(error); });
      child.on('exit', (code) => { clearTimeout(timer); if (!url) reject(new Error(`BAE 帧流退出 ${code}`)); });
    });
    child.stdout.pipe(stream, { end: false });
    streamRun = { child, stream, url: '', width, height, fps };
    try {
      streamRun.url = await readyUrl;
    } catch (error) {
      try { child.kill(); } catch { /* noop */ }
      streamRun = null;
      say(`stream failed ${error?.message ?? error}`);
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    /* 帧流 BAE 自己也起 MCP 并写 mcp-endpoint.json：盯住这个 pid，内置 AI 直接操作内嵌的这份 */
    endpoint = null;
    watchEndpoint(child.pid);
    child.on('exit', (code) => {
      say(`stream exited ${code}`);
      if (streamRun?.child === child) streamRun = null;
      if (endpoint && (endpoint.pid === child.pid || !pidAlive(endpoint.pid))) endpoint = null;
      broadcast({ type: 'stream-closed', code });
    });
    say(`stream up ${streamRun.url} ${width}x${height}@${fps}`);
    return { ok: true, ...streamNow() };
  }

  /** 事件数组（物理像素坐标）→ /ui/input。 */
  async function streamInput(events) {
    if (!streamRun?.url || !Array.isArray(events) || events.length === 0) return { ok: false };
    try {
      const answer = await fetch(`${streamRun.url}/ui/input`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(events),
      });
      return { ok: answer.ok };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  }

  async function streamResize(width, height, scale) {
    if (!streamRun?.url) return { ok: false };
    streamRun.width = Math.max(320, Math.round(Number(width) || streamRun.width));
    streamRun.height = Math.max(240, Math.round(Number(height) || streamRun.height));
    try {
      const answer = await fetch(`${streamRun.url}/ui/resize`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ width: streamRun.width, height: streamRun.height, scale: Number(scale) || 1 }),
      });
      return { ok: answer.ok };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  }

  /** 宿主菜单、AI 面板下命令：{ id, params } —— 和 BAE 自己的菜单走同一条 Invocation。 */
  async function streamCommand(id, params) {
    if (!streamRun?.url) return { ok: false, error: '帧流不在' };
    const body = Array.isArray(id) ? id : [{ id: String(id ?? ''), params: params ?? {} }];
    try {
      const answer = await fetch(`${streamRun.url}/ui/command`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { ok: answer.ok };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  }

  /** BAE 自己注册的菜单树（真内嵌时没有系统菜单栏）：{ menus: [...] }，交给软件自己的菜单栏画。 */
  async function streamMenu() {
    if (!streamRun?.url) return { ok: false, error: '帧流不在' };
    try {
      const answer = await fetch(`${streamRun.url}/ui/menu`, { cache: 'no-store' });
      if (!answer.ok) return { ok: false, error: String(answer.status) };
      return { ok: true, ...(await answer.json()) };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  }

  function streamClose() {
    if (!streamRun) return state();
    const { child } = streamRun;
    void fetch(`${streamRun.url}/ui/quit`, { method: 'POST' }).catch(() => {});
    setTimeout(() => { try { child.kill(); } catch { /* noop */ } }, 1500).unref?.();
    streamRun = null;
    attached = false;
    visible = false;
    return state();
  }

  /** 页面订阅状态（主进程广播用）。 */
  function subscribe(listener) { notify = typeof listener === 'function' ? listener : () => {}; }

  function dispose() {
    stopTop();
    if (streamRun?.child) { try { streamRun.child.kill(); } catch { /* noop */ } streamRun = null; }
    try { bridgeServer?.close(); } catch { /* noop */ }
    try { rmSync(bridgeFile, { force: true }); } catch { /* noop */ }
    clearInterval(endpointTimer);
    endpointTimer = null;
    /* 退出时让它自己收尾（会问保存），再还回桌面：直接 kill 会留下崩溃标记，下次启动先弹「崩溃修复」 */
    if (attached) { try { helper?.stdin.write('deactivate\n'); } catch { /* noop */ } }
    if (pidNow()) { try { helper?.stdin.write('close\n'); } catch { /* noop */ } }
    if (attached) { try { helper?.stdin.write('detach\n'); } catch { /* noop */ } }
    try { helper?.stdin.end(); } catch { /* noop */ }
    try { helper?.kill(); } catch { /* noop */ }
    helper = null;
    attached = false;
  }

  return { state, open, prewarm, frame, show, hide, close, pickRenders, pickProject, listComps, render, syncTo, activeProject, stamp, sync, mcp, mcpTools, mcpConfig, mcpEndpoint, writeMcpConfig, subscribe, dispose, ready, logPath: sessionLog, streamOpen, streamState: streamNow, streamInput, streamResize, streamCommand, streamMenu, streamClose };
}
