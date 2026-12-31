/**
 * The window's page: Studio's editor with the chat beside it, one page (shell/). What happens between them happens in
 * the page (shell/bridge.ts); this is only what the app itself does for it: the agents (its own and the person's),
 * a file on the disk, the window. Every call goes through the main process, which checks it comes from this
 * page's own frame. The runtime channel (CUDA on demand and updates, runtime/) is its own block at the end: the
 * status card reads it, Studio's host does not.
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** A listener for one of the main process's messages; returns how to stop listening. */
const on = (channel) => (listener) => {
  if (typeof listener !== 'function') return () => {};
  const handler = (_event, value) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};
const invoke = (channel) => (opts) => ipcRenderer.invoke(channel, opts);

contextBridge.exposeInMainWorld('openfilmNative', {
  platform: process.platform,
  /* the app: its flavour and version, the layout it kept, and ffmpeg as it is */
  hello: () => ipcRenderer.invoke('desktop:hello'),
  retryStudio: () => ipcRenderer.invoke('desktop:studio:retry-start'),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  revealPath: (path) => ipcRenderer.invoke('desktop:reveal', String(path)),
  /* 把库里的真实文件拖到资源管理器 / 别的软件：在 dragstart 里调用（同步发出，主进程接住后开始系统拖放） */
  startDrag: (paths, icon) => ipcRenderer.send('desktop:start-drag', { paths: Array.isArray(paths) ? paths.map(String) : [], icon: typeof icon === 'string' ? icon : null }),
  /* 多选拖出的降级：挑个文件夹，把选中的文件各复制一份（重名加 (2)） */
  exportFiles: (paths, title) => ipcRenderer.invoke('desktop:export-files', { paths: Array.isArray(paths) ? paths.map(String) : [], title }),
  /* a folder the person picks (Studio's "Open…" on its Projects list, the export's "Save to"): its path, or null */
  pickFolder: (options) => ipcRenderer.invoke('desktop:pick-folder', options ?? null),
  /* 文件 › 保存 / 另存为（工程的文档格式是 .hgc，src/hgc.mjs）：保存立刻记一版 Project.hgc；
     另存为问一下存到哪儿，写一份自带素材的便携 .hgc（可以整体拷走）。 */
  document: {
    save: () => ipcRenderer.invoke('desktop:hgc:save'),
    saveAs: (name) => ipcRenderer.invoke('desktop:hgc:save-as', { name: typeof name === 'string' ? name : '' }),
    /* 打开 .hgc：便携工程要先选一个工作副本的位置再解出来（走的是原来那个「打开 HGC 工程」的路） */
    open: () => ipcRenderer.invoke('desktop:hgc:open'),
  },
  /* 动效工程：存在当前工程的 .film/motion 里、跟着 Project.hgc 存；BAE 只跟隐藏的工作副本打交道 */
  motion: {
    list: () => ipcRenderer.invoke('desktop:motion:list'),
    create: (projectId) => ipcRenderer.invoke('desktop:motion:create', { projectId }),
    open: (id, projectId, opts) => ipcRenderer.invoke('desktop:motion:open', { id: typeof id === 'string' ? id : '', projectId, overwrite: opts?.overwrite === true }),
    store: (id, projectId, opts) => ipcRenderer.invoke('desktop:motion:store', { id: typeof id === 'string' ? id : '', projectId, expectedBaseSha: typeof opts?.expectedBaseSha === 'string' ? opts.expectedBaseSha : undefined, force: opts?.force === true }),
    discard: (id, projectId) => ipcRenderer.invoke('desktop:motion:discard', { id: typeof id === 'string' ? id : '', projectId }),
    remove: (id, projectId) => ipcRenderer.invoke('desktop:motion:remove', { id: typeof id === 'string' ? id : '', projectId }),
    render: (opts) => ipcRenderer.invoke('desktop:motion:render', opts ?? null),
  },
  /* part of the window as a JPEG (base64), for a reference's picture: null when it could not be taken */
  capture: (rect) => ipcRenderer.invoke('desktop:capture', rect),

  /* the recording helper (OpenScreen wgc-capture, MIT, a process of its own): the internal verification entry */
  record: {
    start: (opts) => ipcRenderer.invoke('desktop:record:start', opts ?? null),
    stop: () => ipcRenderer.invoke('desktop:record:stop'),
    /* 暂停/继续：不传参就是翻面（页面只有一个键，不用自己记是停着还是在录） */
    pause: (next) => ipcRenderer.invoke('desktop:record:pause', typeof next === 'boolean' ? next : undefined),
    status: () => ipcRenderer.invoke('desktop:record:status'),
    /* the recorder's own panel: the screens, a picture of one to draw an area on, and the windows that could be recorded */
    displays: () => ipcRenderer.invoke('desktop:record:displays'),
    shot: (displayId) => ipcRenderer.invoke('desktop:record:shot', String(displayId ?? '')),
    windows: () => ipcRenderer.invoke('desktop:record:windows'),
    /* 摄像头（画中画）：由我们自己的 ffmpeg 枚举，没有就回空表 */
    cameras: () => ipcRenderer.invoke('desktop:record:cameras'),
    /* 直接在桌面上拖框（双屏一次拖完）：返回录制程序要的物理像素矩形，或取消的原因 */
    pickRegion: () => ipcRenderer.invoke('desktop:record:pick-region'),
    /* 最近一次录制的元数据（光标、缩放段、点击），页面读不了文件 */
    screencast: () => ipcRenderer.invoke('desktop:record:screencast'),
    /* 录制由主进程开始（F9 从桌面按下去）或结束（F9 再按、悬浮条停）：页面据此把「开着的面板」和录完的那条
       素材接上，否则面板会一直显示空闲 */
    onState: on('desktop:record:state'),
  },

  /* 本机搜索（放大镜）：问随包的 es.exe（Everything 的命令行），只回图片 / 音频 / 视频 */
  search: {
    computer: (text, limit) => ipcRenderer.invoke('desktop:search:computer', { text: String(text ?? ''), limit: Number(limit) || 0 }),
    state: () => ipcRenderer.invoke('desktop:search:state'),
    setup: (action) => ipcRenderer.invoke('desktop:search:setup', { action: String(action ?? '') }),
  },

  /* 提示词优化助手（src/prompt-optimizer.mjs）：本机的小模型（Qwen2.5-1.5B）把一句话改写成更好的提示词；
     没装时先 install() 下二进制和权重，进度看 state() */
  prompt: {
    state: () => ipcRenderer.invoke('desktop:prompt:state'),
    install: () => ipcRenderer.invoke('desktop:prompt:install'),
    stop: () => ipcRenderer.invoke('desktop:prompt:stop'),
  },

  /* 自动更新（src/updates.mjs）：设置 → 关于 的「检查更新」与顶栏那颗「重启」，跟的就是这几条 */
  update: {
    state: () => ipcRenderer.invoke('desktop:update:state'),
    check: () => ipcRenderer.invoke('desktop:update:check'),
    restart: () => ipcRenderer.invoke('desktop:update:restart'),
    onState: on('desktop:update:state'),
  },

  /* the window's tabs (tabs.mjs), drawn by the page in Studio's top bar */
  tabs: {
    list: () => ipcRenderer.invoke('desktop:tabs:list'),
    onChange: on('desktop:tabs'),
    show: (id) => ipcRenderer.invoke('desktop:tabs:show', { id }),
    close: (id) => ipcRenderer.invoke('desktop:tabs:close', { id }),
    open: (projectId) => ipcRenderer.invoke('desktop:tabs:new', { projectId }),
    move: (id, index) => ipcRenderer.invoke('desktop:tabs:move', { id, index }),
    report: (state) => ipcRenderer.invoke('desktop:tabs:report', state ?? {}),
    gone: (projectIds) => ipcRenderer.invoke('desktop:tabs:gone', { projectIds }),
    retitle: (id, title) => ipcRenderer.invoke('desktop:tabs:retitle', { id, title }),
    openRequest: (to) => ipcRenderer.invoke('desktop:tabs:open', { to }),
    onPick: on('desktop:tabs:pick'),
    onCovered: on('desktop:tabs:covered'),
  },

  /* the stage window (W2): the picture alone on a second screen, following this page's player */
  stage: {
    open: (projectId, bounds) => ipcRenderer.invoke('desktop:stage:open', { projectId, bounds: bounds ?? null }),
    close: () => ipcRenderer.invoke('desktop:stage:close'),
    minimize: () => ipcRenderer.send('desktop:stage:minimize'),
    status: () => ipcRenderer.invoke('desktop:stage:status'),
    onChange: on('desktop:stage:state'),
    /* where the film is on this page's player: sent to the stage window, which seeks when it drifts */
    playhead: (state) => ipcRenderer.send('desktop:stage:playhead', state ?? null),
    onPlayhead: on('desktop:stage:playhead'),
    dockTarget: (rect) => ipcRenderer.send('desktop:stage:dock:target', rect ?? null),
    dragStart: () => ipcRenderer.send('desktop:stage:drag:start'),
    dragMove: () => ipcRenderer.send('desktop:stage:drag:move'),
    dragEnd: () => ipcRenderer.send('desktop:stage:drag:end'),
    dragCancel: () => ipcRenderer.send('desktop:stage:drag:cancel'),
    onDock: on('desktop:stage:dock'),
  },

  /* the satellite windows (P3): the mixer, the scopes or the library in a window of its own */
  satellite: {
    open: (projectId, panel) => ipcRenderer.invoke('desktop:satellite:open', { projectId, panel }),
    close: (projectId, panel) => ipcRenderer.invoke('desktop:satellite:close', { projectId, panel }),
    status: () => ipcRenderer.invoke('desktop:satellite:status'),
    onChange: on('desktop:satellite:state'),
    audio: (value) => ipcRenderer.send('desktop:satellite:audio', value),
    onAudio: on('desktop:satellite:audio'),
    /* V3.5 C2: a material dragged in the window of its own, dropped on the main window's timeline */
    drag: (value) => ipcRenderer.send('desktop:satellite:drag', value),
    onDrag: on('desktop:satellite:drag'),
  },

  /* 窗口自己的四条边（A 方案：thickFrame:false 之后没有系统的拖边缩放了，页里的边条自己拖） */
  frame: {
    resizeBegin: (dir) => ipcRenderer.invoke('desktop:frame:resize-begin', String(dir ?? '')),
    resize: (point) => ipcRenderer.send('desktop:frame:resize', point ?? null),
    resizeEnd: () => ipcRenderer.send('desktop:frame:resize-end'),
    maximized: () => ipcRenderer.invoke('desktop:frame:maximized'),
  },

  /* 动效页（BAE，src/bae.mjs）：一个原生程序（Rust + D3D12 的 AE 替代品）挂在我们主窗口的一块里，
     所以这里只有「打开/收起/告诉它那块在哪」；引擎渲染（bae render）与 MCP（AI 搭动效）也走这几条 */
  bae: {
    state: () => ipcRenderer.invoke('desktop:bae:state'),
    open: () => ipcRenderer.invoke('desktop:bae:open'),
    prewarm: () => ipcRenderer.invoke('desktop:bae:prewarm'),
    frame: (rect) => ipcRenderer.invoke('desktop:bae:frame', rect ?? null),
    show: () => ipcRenderer.invoke('desktop:bae:show'),
    hide: () => ipcRenderer.invoke('desktop:bae:hide'),
    close: () => ipcRenderer.invoke('desktop:bae:close'),
    pick: () => ipcRenderer.invoke('desktop:bae:pick'),
    pickProject: () => ipcRenderer.invoke('desktop:bae:pick-project'),
    render: (opts) => ipcRenderer.invoke('desktop:bae:render', opts ?? null),
    active: () => ipcRenderer.invoke('desktop:bae:active'),
    stamp: (project) => ipcRenderer.invoke('desktop:bae:stamp', { project }),
    sync: (opts) => ipcRenderer.invoke('desktop:bae:sync', opts ?? null),
    tools: () => ipcRenderer.invoke('desktop:bae:mcp-tools'),
    mcp: (tool, args) => ipcRenderer.invoke('desktop:bae:mcp', { tool, args: args ?? {} }),
    config: () => ipcRenderer.invoke('desktop:bae:mcp-config'),
    /* 无窗口帧流：BAE 不开窗口，画面由页面 canvas 贴、输入回注；菜单/AI 下命令走 streamCommand */
    streamOpen: (opts) => ipcRenderer.invoke('desktop:bae:stream-open', opts ?? {}),
    streamState: () => ipcRenderer.invoke('desktop:bae:stream-state'),
    streamInput: (events) => ipcRenderer.invoke('desktop:bae:stream-input', events ?? []),
    streamResize: (asked) => ipcRenderer.invoke('desktop:bae:stream-resize', asked ?? {}),
    streamCommand: (id, params) => ipcRenderer.invoke('desktop:bae:stream-command', { id, params: params ?? {} }),
    streamMenu: () => ipcRenderer.invoke('desktop:bae:stream-menu'),
    streamClose: () => ipcRenderer.invoke('desktop:bae:stream-close'),
    onChange: on('desktop:bae'),
  },

  /* the CUDA runtime (runtime/): the page's status card — it is installed by its own installer, never downloaded */
  runtime: {
    state: () => ipcRenderer.invoke('desktop:runtime:state'),
    probe: () => ipcRenderer.invoke('desktop:runtime:probe'),
    chooseArch: (arch) => ipcRenderer.invoke('desktop:runtime:choose-arch', String(arch ?? '')),
    setCudaDir: (dir) => ipcRenderer.invoke('desktop:runtime:set-cuda-dir', String(dir ?? '')),
    exportDiagnostics: () => ipcRenderer.invoke('desktop:runtime:export-diagnostics'),
    openFolder: (which) => ipcRenderer.invoke('desktop:runtime:open-folder', String(which ?? 'cache')),
    onChange: on('desktop:runtime:changed'),
  },

  /* the roster (agent-roster.mjs): Settings → Agents and the chat's menu */
  agents: {
    list: () => ipcRenderer.invoke('desktop:agents:list'),
    refresh: () => ipcRenderer.invoke('desktop:agents:refresh'),
    connect: (id) => ipcRenderer.invoke('desktop:agents:connect', { id }),
    cancelSignIn: (id) => ipcRenderer.invoke('desktop:agents:cancel-sign-in', { id }),
    disconnect: (id) => ipcRenderer.invoke('desktop:agents:disconnect', { id }),
    /* signed out with its own command, then its sign-in opened (agent-roster.mjs switchAccount) */
    switchAccount: (id) => ipcRenderer.invoke('desktop:agents:switch-account', { id }),
    usage: (id, fresh) => ipcRenderer.invoke('desktop:agents:usage', { id, fresh: fresh === true }),
    setShown: (id, shown) => ipcRenderer.invoke('desktop:agents:shown', { id, shown: shown === true }),
    saveOpenFilmModels: (config) => ipcRenderer.invoke('desktop:agents:openfilm-models', { config }),
    locate: (id, words) => ipcRenderer.invoke('desktop:agents:locate', { id, words }),
    useAutomatic: (id) => ipcRenderer.invoke('desktop:agents:automatic', { id }),
    install: (id) => ipcRenderer.invoke('desktop:agents:install', { id }),
    diagnose: (id) => ipcRenderer.invoke('desktop:agents:diagnose', { id }),
    openSetup: (id) => ipcRenderer.invoke('desktop:agents:setup', { id }),
    report: () => ipcRenderer.invoke('desktop:agents:report'),
    /* the whole diagnostic report on the clipboard (main.mjs): the chat's, by a turn that failed */
    copyReport: () => ipcRenderer.invoke('desktop:diagnostics:copy'),
    saveOwnModel: (config) => ipcRenderer.invoke('desktop:agents:own-model', { config }),
    removeOwnModel: (id) => ipcRenderer.invoke('desktop:agents:own-model-remove', { id }),
    /* the MCP servers the person added to it themselves, each let into OpenFilm or not (skills-ipc.mjs) */
    mcp: (id) => ipcRenderer.invoke('desktop:agents:mcp', { id }),
    /* the skills the person installed in it themselves, each let into OpenFilm or not */
    skills: (id) => ipcRenderer.invoke('desktop:agents:skills', { id }),
    allowSkill: (id, name, allowed) => ipcRenderer.invoke('desktop:skills:allow', { agent: id, name, allowed: allowed === true }),
    allowMcp: (id, name, allowed) => ipcRenderer.invoke('desktop:agents:mcp-allow', { id, name, allowed: allowed === true }),
    onChange: on('desktop:agents'),
  },
  /* the agents' turns (local-agents-ipc.mjs) */
  localAgents: {
    list: () => ipcRenderer.invoke('desktop:local-agents:list'),
    signIn: (agent) => invoke('desktop:local-agents:sign-in')({ agent }),
    disconnect: (agent) => invoke('desktop:local-agents:disconnect')({ agent }),
    probe: (agent, model) => invoke('desktop:local-agents:probe')({ agent, model }),
    start: (agent, cwd, resume, meta) => invoke('desktop:local-agents:start')({ agent, cwd, resume, meta }),
    prompt: (key, text, meta, images) => invoke('desktop:local-agents:prompt')({ key, text, meta, images }),
    running: () => ipcRenderer.invoke('desktop:local-agents:running'),
    ack: (key, turnId) => invoke('desktop:local-agents:ack')({ key, turnId }),
    steer: (key, text, images) => invoke('desktop:local-agents:steer')({ key, text, images }),
    adopt: (key, turnId, meta) => invoke('desktop:local-agents:adopt')({ key, turnId, meta }),
    cancel: (key) => invoke('desktop:local-agents:cancel')({ key }),
    setOption: (key, configId, value) => invoke('desktop:local-agents:set-option')({ key, configId, value }),
    answerPermission: (key, requestId, optionId) => invoke('desktop:local-agents:permission')({ key, requestId, optionId }),
    answerQuestion: (key, requestId, answers) => invoke('desktop:local-agents:answer')({ key, requestId, answers }),
    close: (key) => invoke('desktop:local-agents:close')({ key }),
    onEvent: on('desktop:local-agents:event'),
  },

  /* the chat's record of a project (chat-store.mjs): conversations, finished turns (.film/chat), each turn's log (.film/logs) */
  chat: {
    load: (project) => ipcRenderer.invoke('desktop:chat:load', { project }),
    saveSessions: (project, sessions, last) => ipcRenderer.invoke('desktop:chat:sessions', { project, sessions, last }),
    saveTurn: (project, turn, items) => ipcRenderer.invoke('desktop:chat:turn', { project, turn, items }),
    log: (project, turnId, since) => ipcRenderer.invoke('desktop:chat:log', { project, turnId, since }),
    reveal: (project, turnId) => ipcRenderer.invoke('desktop:chat:reveal', { project, turnId }),
    saveRefImage: (project, turnId, n, bytes) => ipcRenderer.invoke('desktop:chat:ref-image', { project, turnId, n, bytes }),
    saveAttachment: (project, name, bytes) => ipcRenderer.invoke('desktop:chat:attachment', { project, name, bytes }),
    describePaths: (paths) => ipcRenderer.invoke('desktop:chat:paths', { paths }),
    unsaved: (project, except) => ipcRenderer.invoke('desktop:chat:unsaved', { project, except }),
    snapshot: (project, turnId) => ipcRenderer.invoke('desktop:chat:snapshot', { project, turnId }),
    changes: (project, turnId) => ipcRenderer.invoke('desktop:chat:changes', { project, turnId }),
    undo: (project, turnId) => ipcRenderer.invoke('desktop:chat:undo', { project, turnId }),
  },
  /* the composer's Skills button (skills-ipc.mjs) */
  skills: {
    list: (project, agent) => ipcRenderer.invoke('desktop:skills:list', { project, agent }),
    texts: (project, agent, names) => ipcRenderer.invoke('desktop:skills:texts', { project, agent, names }),
    allow: (agent, name, allowed) => ipcRenderer.invoke('desktop:skills:allow', { agent, name, allowed }),
    /* one of OpenFilm's skills turned on or off: the agents' sessions take it up */
    changed: () => ipcRenderer.invoke('desktop:skills:changed'),
    preview: (url) => ipcRenderer.invoke('desktop:skills:preview', { url }),
    /* a folder dropped (its path), or null: one picked in the system's dialog, with the page's words { title, button } */
    previewFolder: (path, words) => ipcRenderer.invoke('desktop:skills:preview', { folder: typeof path === 'string' ? path : null, words }),
    commit: (id, covers) => ipcRenderer.invoke('desktop:skills:commit', { id, covers }),
    discard: (id) => ipcRenderer.invoke('desktop:skills:discard', { id }),
    reveal: () => ipcRenderer.invoke('desktop:skills:reveal'),
  },
  /* the app's own preferences (Settings → Developer) */
  prefs: {
    get: () => ipcRenderer.invoke('desktop:prefs'),
    set: (next) => ipcRenderer.invoke('desktop:prefs:set', next),
    onChange: on('desktop:prefs'),
  },
  /* the chat's column as the person left it, kept for the next launch */
  saveLayout: (layout) => ipcRenderer.send('desktop:layout', { chatOpen: layout?.chatOpen === true, chatWidth: Number(layout?.chatWidth) }),
  /* the page's theme, for the window behind it and the system's menus and dialogs */
  setTheme: (theme) => ipcRenderer.send('desktop:theme', theme === 'dark' ? 'dark' : 'light'),
  /* the page's language, for what the app shows before a page is up */
  setLanguage: (language) => ipcRenderer.send('desktop:language', String(language)),
  onFullScreen: on('desktop:full-screen'),
  /* View → Chat in the app's menu */
  onToggleChat: on('desktop:toggle-chat'),
  /* Native Settings menu and Cmd/Ctrl+,; no renderer can invoke a privileged action here. */
  onOpenSettings: on('desktop:open-settings'),
  onStudioBrowser: on('desktop:studio-browser'),
  onFfmpeg: on('desktop:ffmpeg'),
});
