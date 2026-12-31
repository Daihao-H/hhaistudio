// @ts-check
/**
 * HHAIStudio Studio's server: one process for the whole editor. Two origins, so a web page can never reach the editor:
 *
 *   http://127.0.0.1:<port>      the editor's pages and its API. The API needs the launch key: as a cookie, set by
 *                                any page's address with ?key=… (/open?key=… too), or as `x-studio-key` (the CLI).
 *                                The key stays in the pages' address, so a copied address opens Studio anywhere on
 *                                this machine (another browser, an agent's preview). Writes from a browser must come
 *                                from this origin.
 *   http://localhost:<port + 1>  the film itself: project files, read only, for the preview (see pages.mjs).
 *
 * Both answer only requests addressed to 127.0.0.1, localhost or [::1] at their own port (ownHost): another site
 * whose name is pointed at this machine (DNS rebinding) gets nothing, not even /api/health.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream';
import { mkdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { EditError, drawnListOf, editProjectFilm, recoverTimeline, pageClipLook, readProjectFilm, settleProjectFilm } from './film.mjs';
import { compoundOuter, readPartFilm, writePartFilm } from './parts.mjs';
import { PARTS, compoundFolder, srcInto } from './compound.mjs';
import { readPage, writePage } from './page-text.mjs';
import { FileError, bringIn, collect, extractAudio, freezeFrame, importFile, inside, listFiles, makeFolder, moveCheck, moveFile, readable, relink, sweepImports, trashFile } from './files.mjs';
import { mediaReferences } from '../../src/media-links.mjs';
import { ExportError, createExports, draftApps, exportCapabilities, projectExportsFolder, projectSizes } from './exports.mjs';
import { MediaError, frame, loudness, mixedWaveform, poster, probe, sweepCache, waveform } from './derived.mjs';
import { HistoryError, checkoutVersion, copyVersion, deleteVersions, discardChanges, keepAside, log, recoverVersions, restoreFilm, saveVersion, status as historyStatus, versionFilesChanged } from './history.mjs';
import * as personEdits from './person-edits.mjs';
import { createAutoVersions } from './auto-versions.mjs';
import { createHistoryPreviews } from './history-previews.mjs';
import { ownHost, servable, startPages } from './pages.mjs';
import { HttpError, cookie, json, readJson } from './http.mjs';
import { acceptWebSocket } from './websocket.mjs';
import {
  ProjectError, createFolder, createProject, deleteFolder, deleteProject, duplicateProject, importProject, libraryRoot, listFolders, listProjects, locateProject, markOpened, moveFolder, moveLibrary,
  moveProjectToFolder, openProject, projectById, renameFolder, renameProject, studioHome, studioKey, TOOL_DIR,
} from './projects.mjs';
import { FetchError, createFetches, fetchFilm, parseRepoUrl } from './fetch-repo.mjs';
import { BrowseError, browseFolder, browsePlaces } from './browse.mjs';
import { exampleFile, exampleFolder, listExamples } from './examples.mjs';
import { pickFiles, pickFolder } from './folder-picker.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { ensureProxies, playChecks } from './proxies.mjs';
import { ensurePreviews, cancelPreviews, knownLate } from './preview-cache.mjs';
import { npmOpenfilm, olderThanThis } from '../client.mjs';
import { createWatchers } from './watch.mjs';
import { projectMissing } from './project-presence.mjs';
import { installedFonts } from './fonts.mjs';
import { addTextFont, isFontFile, projectFonts, resolveIn } from './project-fonts.mjs';
import { FILM_PAGE, PageFrameAborted, PageFrameError, closePageFrames, compoundSound, filmPoster, pageFacts, pageFrame, unwarmFilmPoster, warmFilmPoster } from './pageframes.mjs';
import { COVER_FRAME_W, CoverError, clearCover, readCover, readCoverBody, setCover, setCoverFromFile } from './cover.mjs';
import { BUILT_IN, fetchItem, libraryFavorites, libraryFileFetched, libraryIndex, libraryVoices, notHere, refreshCommunity, setLibraryFavorites } from './library.mjs';
import { SavedError, TEXT_COMPONENT, TEXT_OWN_FONTS, bundlePoster, libraryPath, libraryRel, libraryRoot as savedLibrary, listLibrary, bringClip, saveClip, saveFile, saveGroup, takeSaved } from './saved.mjs';
import { FILM_FILE, clipKind, isPage } from '../../src/film-doc.mjs';
import { listenLocal } from '../../src/host.mjs';
import { captionTrackRoutes } from './caption-tracks.mjs';
import { moveToTrash } from './trash.mjs';
import { coreSkills, keeps, listSkills, offeredSkills, removeSkill, setSkillCover, setSkillOn, skillOrigins, skillsOff, thisPlatform } from '../../src/skills.mjs';
import { catalogSkills, installSkill, installedStanding, readCatalog, readDiscover, seedCatalog, uninstallSkill } from './skill-catalog.mjs';
import { freshProviders, providersRoute } from './providers/index.mjs';
import { localModelsRoute } from './local-models.mjs';
import { dubScriptRoute } from './dub-script.mjs';
import { breezeRoute, dispose as disposeBreeze, releaseBreezeForLease } from './breeze.mjs';
import { seedvcRoute, dispose as disposeSeedvc } from './seedvc.mjs';
import { indexttsRoute, dispose as disposeIndextts } from './indextts.mjs';
import { aceMusicRoute, aceMusicHealth, releaseAceLease, resetAceAhead, resetAceLm, stopAceMusic, dispose as disposeAceMusic } from './ace-music.mjs';
import { setAceMusicProbe } from '../../src/local-engines.mjs';
import { mossRoute, videoRoute, dispose as disposeMoss, generateImage, generateVideo, upscaleImage, upscaleVideo, mossFound, mossReadyNow, videoReadyNow, mossRun, releaseIdleVram, startMoss } from './moss.mjs';
import { engineScanRoute } from './engine-scan.mjs';
import { disposeTela, releaseTelaForLease, telaRoute } from './tela.mjs';
import { createResourceBroker, globalResourceBroker, setGlobalResourceBroker } from '../../src/resource-broker.mjs';
import { defaultRun } from '../../src/hardware-probe.mjs';
import { vramGb } from '../../src/vram.mjs';
import { readCachedVramGb } from '../../src/hardware-cache.mjs';
import { bindEngineLease, disposeEngineLease, leaseHeld } from './gpu-lease.mjs';
import { model3dRoute } from './model3d.mjs';
/* 画布「程序化影片」：Bloodshot 影片程序的进程外调用（列表/参数/渲染/进度/取消） */
import { bloodshotRoute } from './bloodshot.mjs';
import { effectiveProxyHeight, performanceReport, performanceRoute } from './performance.mjs';
import { cutoutRoute } from './cutout.mjs';
import { trackProgressRoute, trackRoute } from './track.mjs';
import { shotsRoute } from './shots.mjs';
import { voicesRoute } from './local-voices.mjs';
import { sfxLibraryRoute, sfxLibraryStart } from './sfx-library.mjs';
import { separationRoute } from './separation.mjs';
import { musicEditRoute, musicEditBusy } from './music-edit.mjs';
import { inferenceGate } from '../../src/inference-gate.mjs';
import { sfxVideoRoute } from './sfx-video.mjs';
import { voiceTransformRoute } from './voice-transform.mjs';
import { sendMedia as sendFile } from './media.mjs';
import { captionRoutes, writeSubtitleStyle } from './captions.mjs';
import { projectSettingsRoute, readProjectSettings } from './project-settings.mjs';
import { markersRoute } from './markers.mjs';
import { multicamRoute } from './multicam-groups.mjs';
import { mixChainRoute } from './mix-chain.mjs';
import { SCOPE_RANGES, SCOPE_SPACES, scopesOf } from './scope-frame.mjs';
import { closeScopeRenderer } from './scope-render.mjs';
import { CANVAS_FILE, agentCanvasRoute, canvasRoute, canvasWriteRoute, readCanvas } from './canvas.mjs';
import { copyBoardInto, projectTemplatesRoute, templatesRoute } from './canvas-templates.mjs';
import { canvasMadeRoute } from './canvas-history.mjs';
import { createAI } from './ai/index.mjs';
import { createEngine } from './ai/engine.mjs';
import { workflowById } from './ai/workflows.mjs';
import { promptsRoute } from './prompts.mjs';
import { charactersRoute, projectCharactersRoute } from './canvas-characters.mjs';
import { transitionPageRoutes } from './transition-pages.mjs';
import { createAsks, getRoute, subtitleTranscriber, subtitleTranslator } from './get.mjs';
import { LOCATION_KEYS, chooseFolder, locations, usableFolder } from '../../src/locations.mjs';
import { relinkMissingMedia } from '../../src/media-relink.mjs';
import { planRootReassignPrefs, ensureLibraryMarker } from '../../src/library-locator.mjs';
import { libraryLocator } from './tela.mjs';
import { doctor } from '../../src/doctor.mjs';
import { recentProblems } from '../../src/problems.mjs';
import { exportDiagnostics } from './diagnostics.mjs';

/**
 * `createEngine` 的 moss 适配对象（单独导出以便单测直接校验装配，防止手写字面量漏传导致「没接上超分引擎」）。
 * 1.1.38 就因这里漏写 upscaleImage/upscaleVideo，图片与视频超分都报「本机没有接上超分引擎」。
 */
export function mossAiEngineAdapter() {
  return { generateImage, generateVideo, upscaleImage, upscaleVideo, mossFound, mossReadyNow, videoReadyNow, mossRun };
}

/** @typedef {import('./http.mjs').Req} Req @typedef {import('./http.mjs').Res} Res */

/* ACE Music V1 Flash's readiness is asked by the sidecar that owns it (ace-music.mjs); src/local-engines.mjs stays
   free of the server's imports and only holds the probe. No service is started here: it is a question, asked later. */
setAceMusicProbe(aceMusicHealth);

/* the session cookie's name carries the port: cookies are per host, not per port, so two Studios on 127.0.0.1 (an
   installed one and a checkout, say) would otherwise sign each other's pages out */
const cookieName = (/** @type {number} */ port) => `openfilm_studio_${port}`;
/* and its twin for a page shown inside another site's frame (an agent's preview pane): a SameSite=Strict cookie is
   neither kept nor sent there, so Studio would say "open it from the address…" however it was opened. This one is
   Partitioned (CHIPS): kept for that frame's top-level site only, so a page elsewhere never has it unless it framed the
   address with the key itself; and a write still has to come from the editor's own origin (authorize) */
const framedCookieName = (/** @type {number} */ port) => `${cookieName(port)}_framed`;
/** How long `/open` waits, after a restart, for the pages of the Studio before to come back (they retry every second). */
const PAGES_BACK_MS = 3000;
/** Where the desktop app's installers are (product.json `desktop.updates`): empty in a build from source. */
const DESKTOP_FILES = (() => { try { return String(JSON.parse(readFileSync(new URL('../../product.json', import.meta.url), 'utf8')).desktop?.updates ?? '').replace(/\/+$/, ''); } catch { return ''; } })();

/**
 * The desktop app's installer for a system and chip, as the release publishes it, or null: an unknown system or chip,
 * or a build that names no place for installers.
 * @param {unknown} os @param {unknown} arch @param {string} [base]
 */
export function desktopInstaller(os, arch, base = DESKTOP_FILES) {
  if (!base || (arch !== 'arm64' && arch !== 'x64')) return null;
  if (os === 'mac') return `${base}/mac/${arch}/HHAIStudio-${arch}.dmg`;
  if (os === 'win') return `${base}/win/${arch}/HHAIStudio-Setup-${arch}.exe`;
  return null;
}

/**
 * The computer this Studio runs on, as the installers are named: mac/win, arm64/x64. Studio is a local service
 * (127.0.0.1) and the page asking it is on the same computer, so this is what "this computer" means when the
 * caller names no system or chip; '' when this computer is neither (Linux), and no installer is published for it.
 */
export function thisComputer() {
  return {
    os: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : '',
    arch: process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : '',
  };
}

/**
 * Start Studio. `port` 0 picks a free one. `advertise`:
 * write where it listens to ~/.openfilm/run.json (removed on close), which is how the CLI finds this machine's Studio,
 * and open with the machine's key (see studioKey); otherwise the key is new each launch.
 * `onQuit`: what `POST /api/quit` does (by default, close); `stays`: it does nothing and says so (an app's Studio,
 * which its window needs). `editorDir`: the built editor to serve (by default studio/ui/dist); an app that builds
 * Studio's editor into a page of its own (its chat beside it) serves that one. `working`: the folders an app's agent
 * is working in right now (an app with a chat), which cannot be renamed or deleted meanwhile. `askAgent`: in an app with
 * a chat, one question answered by the person's agent's own model, for Studio's own work that needs a model
 * (translating subtitles); without it, that goes to a service connected for it. `release`: an app's own processes in
 * a project folder (its agent between turns) let go of it, before the folder is renamed. `desktopFiles`: where the desktop
 * app's installers are (product.json `desktop.updates`): empty in a build from source, and then the Desktop button has
 * nothing to offer. Resolves once both servers listen.
 * @param {{ port?: number, key?: string, openBrowser?: (url: string) => void, advertise?: boolean, onQuit?: () => void, stays?: boolean, editorDir?: string, working?: () => string[], askAgent?: import('./get.mjs').AskAgent, release?: (path: string) => Promise<void>, desktopFiles?: string, projectFiles?: { seed:(root:string)=>Promise<unknown>, freshCopy:(root:string)=>Promise<boolean> }, checkpoint?: (root:string)=>void }} [options]
 */
export async function startStudio({ port = 4748, key, openBrowser = systemBrowser, advertise = false, onQuit, stays = false, editorDir = process.env.OPENFILM_TEST_EDITOR_DIR || EDITOR_DIR, working = () => [], askAgent, release, projectFiles, checkpoint, desktopFiles = DESKTOP_FILES } = {}) {
  console.log('[studio-boot] startStudio() entered');
  /** @param {Awaited<ReturnType<typeof createProject>>} project */
  async function seedProject(project) {
    if (!projectFiles || project.warning) return project;
    /* 打开/导入已有文件夹（示例、带 Project.hgc 的目录）时不覆盖、也不因 already exists 报错报警告 */
    if (existsSync(join(project.path, 'Project.hgc'))) return project;
    try {
      await projectFiles.seed(project.path);
      return project;
    } catch (error) {
      if (/already exists/i.test(error instanceof Error ? error.message : String(error))) return project;
      console.error('Project.hgc', error);
      return { ...project, warning: { reason:'hgc', message:'工程文件夹已保留，但 Project.hgc 首次保存失败。请检查磁盘空间和写入权限，再手动保存工程。' } };
    }
  }
  void refreshCommunity();
  /* 统一资源账本（方案 A P0）：把 inferenceGate 和 gpu-lease 接到同一本真实 MB 显存账上。
     卸载空闲暖模型走 gpu-lease 的 releaseEngine（串行队列，绝不强杀正在生成任务）。 */
  /* 账本起步容量：先信上次探测落盘的总显存，别把一台 48 GB 卡当成 12 GB（probe 回来后再校准） */
  const cachedTotalMb = (readCachedVramGb() ?? 12) * 1024;
  const resourceBroker = createResourceBroker({
    totalVramMb: cachedTotalMb,
    log: (line) => console.log(line),
    probeVram: async () => {
      const gb = await vramGb().catch(() => null);
      let freeMb = null;
      try {
        const out = await defaultRun('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeoutMs: 8000 });
        const m = String(out).match(/(\d+)/);
        if (m) freeMb = Number(m[1]);
      } catch { /* 空闲显存读不到不碍事，总量已经由 vramGb 兜底 */ }
      if (gb == null && freeMb == null) return null;
      return { totalMb: gb != null ? Math.round(gb * 1024) : 0, freeMb: freeMb ?? 0 };
    },
  });
  resourceBroker.registerEvictor('llama-prompt', () => import('../../src/prompt-optimizer.mjs').then((mod) => mod.stop()));
  setGlobalResourceBroker(resourceBroker);
  void resourceBroker.syncHardware();
  /* 一张卡只租给一个引擎（T1/T2，gpu-lease.mjs）：出图/视频在 ComfyUI 那边，出歌在 ACE 那边。
     'always' 时一次生成做完就卸载，另一侧不必等它腾显存；'idle' 按 mossIdleReleaseMs 空闲再卸；'never' 一直留着。 */
  bindEngineLease({
    unloadComfy: () => releaseIdleVram(),
    unloadAce: releaseAceLease,
    /* Tela 不常驻：只在空闲时交出租约（有渲染在跑时返回 busy，绝不强杀正在出片的 tela.exe） */
    unloadTela: () => releaseTelaForLease(),
    /* Breeze 配音常驻 ~7 GB 显存却不在原租约名单里：纳入互斥后，空闲 Breeze 在出图/出歌/出片前被真正停掉让卡 */
    unloadBreeze: releaseBreezeForLease,
    mode: () => readPrefs().releaseAfterJob,
    idleMs: () => readPrefs().mossIdleReleaseMs,
    log: (line) => console.log(line),
  });
  let COOKIE = cookieName(port);
  let FRAMED = framedCookieName(port);
  /** The key from either session cookie. */
  const cookieKey = (/** @type {Req} */ req) => (sameKey(cookie(req, COOKIE)) ? cookie(req, COOKIE) : cookie(req, FRAMED));
  key ??= advertise ? studioKey() : randomBytes(24).toString('hex');
  /* every change of an open project's folder: a version once it rests, when the person asked for that */
  const watchers = createWatchers({
    onChange(root,e) {
      if (e.type === 'film' || e.type === 'files') autoVersions.changed(root);
      if (e.type === 'film') checkpoint?.(root);
    },
    onDetach: checkpoint,
  });
  /** questions about spending for the person, in the pages showing a project (see get.mjs) */
  const asks = createAsks({ emit: (root, event) => watchers.emit(root, event), roots: watchers.roots });
  /** the AI page's runs (ai/index.mjs): a token to confirm with, the tasks it made, and what the engines tell of them */
  /** the engines behind them (ai/engine.mjs): the local ComfyUI, the local sounds. The cloud platforms are not in this
   * repository, and the engine says so rather than pretending. `engine` is read by the two arrows below, and they are
   * only called once a run is confirmed — long after it is filled in. */
  /** @type {ReturnType<typeof createEngine>} */
  let engine;
  const ai = createAI({
    emit: (root, event) => watchers.emit(root, event),
    project: (id) => projectById(id),
    workflow: (root, workflowId) => workflowById(root, workflowId),
    describe: (platform) => engine.describe(platform),
    submit: (run) => engine.submit(run),
    cancel: (taskId) => engine.cancel(taskId),
  });
  engine = createEngine({
    ai,
    project: (id) => projectById(id),
    moss: mossAiEngineAdapter(),
  });
  /** the editor pages open right now, and whether each is in sight: `/open` switches them to a project */
  /** @type {Map<(event: unknown) => void, { visible: boolean }>} */
  const editorPages = new Map();
  /** a page connected: what `/open` waits on after a restart, while the pages of the Studio before come back */
  let pageCame = () => {};
  /** media being made for an agent's `openfilm get` right now (it would be lost, and paid for, if Studio stopped) */
  let making = 0;
  /** the update run from the top bar: `{ status: 'updating' | 'failed', version, error? }` (see /api/update) */
  let updating = /** @type {{ status: 'updating' | 'failed', version: string, error?: string } | null} */ (null);
  /** whether an app's agent is working in the project at `path` now */
  const agentIn = (/** @type {string} */ path) => working().some((folder) => resolve(folder) === resolve(path));
  /* the person's edits kept over an agent's writes, the texts a merge read and wrote kept aside in the history */
  personEdits.configure({ keep: keepAside });
  /** The project at `root`'s history changed: its pages hear of it. `moved`: the folder's files changed with it. */
  const historyChanged = (/** @type {string} */ root, { moved = false } = {}) => watchers.emit(root, { type: 'history', ...(moved ? { moved: true } : {}) });
  /* versions saved on their own (auto-versions.mjs), while the person has Auto versions on */
  const autoVersions = createAutoVersions({
    on: () => readPrefs().autoVersions,
    working: agentIn,
    roots: () => watchers.roots(),
    save: async (root, kind) => { if (await saveVersion(root, { kind })) historyChanged(root); },
  });
  autoVersions.start();
  /*
   * 启动后台活儿：音频库遍历 + 半截导入清扫。
   *
   * **要等首屏出来之后再跑。** 2026-12-24 实测：装好 1.1.26 第一次启动，窗口一直是黑的，studio.log 只有一句
   * `page: could not prepare replacement (Page loading timed out)`。原因是这两件活儿一起在启动的同一个事件循环里
   * 起步，而音频库遍历要走进 `Z:\MX` 这种网络共享盘（一次几十秒到几分钟），`/open` 那个 302 和首页静态文件
   * 就排在它们后面 —— 15 秒的页面装载窗口过完了，页面还是没拿到。所以：页面连上（或最多等到 90 秒）之后才开工。
   */
  let bootJobsStarted = false;
  const startBootJobs = () => {
    if (bootJobsStarted) return;
    bootJobsStarted = true;
    setTimeout(() => {
      /* the person's own folders of sounds walked once as Studio opens, in the background: what they added since last
         time is in the list without their asking, each folder whose own mtime has not moved is skipped (sfx-library.mjs).
         首次扫描是同步 readdir/stat，放到首屏后 12s 且避开音乐分析，免得撞上打开工程与首轮媒体加载。 */
      const walkLater = () => {
        if (studioClosing || musicEditBusy()) {
          setTimeout(walkLater, 10_000).unref?.();
          return;
        }
        setImmediate(() => {
          try { sfxLibraryStart() } catch (e) { console.error('[sfx-library] startup walk failed', e) }
        });
      };
      setTimeout(walkLater, 10_500).unref?.();
      /* imports a run that was killed left half-written (files.mjs sweepImports): swept once as Studio opens, in the
         background — a leftover `.importing` folder can be tens of gigabytes the pane never shows. One project at a
         time, a turn of the event loop between them */
      setImmediate(() => {
        void listProjects()
          .then(async (projects) => {
            for (const project of projects) {
              if (project.missing) continue;
              await sweepImports(project.path).catch(() => []);
              await new Promise((done) => setTimeout(done, 0));
            }
          })
          .catch(() => {});
      });
    }, 1_500);
  };
  setTimeout(startBootJobs, 90_000).unref?.();
  /**
   * 预热本机生成服务：ComfyUI 冷启实测要 167 秒（Python + 显卡库 + 权重，见 moss.mjs），
   * 这几分钟最好发生在「人还在看项目列表」的时候，而不是点下「生成」之后干等。
   *
   * **不挂在 startBootJobs 里**：那条路要等页面连上（或 90 秒兜底）才开始，而拉 ComfyUI 只是 spawn 一个子进程，
   * 几乎不占事件循环，早拉没有任何代价。2026-12-24 实测：挂在 boot jobs 里时应用起来 270 秒都没见 8188，
   * 拆出来单独在服务起来 2 秒后跑，才稳定生效。
   * 设置里关掉常驻（mossKeepWarm=false）或显式 mossWarmOnLaunch=false 时不预热。
   * 预热不与正在跑的任务抢卡抢盘：显卡有租约持有者、推理准入有活动任务（导出/AI）或音乐分析正在跑时，
   * 每 20 秒再试一次（最多 15 次），空闲后再拉 ComfyUI。
   */
  let studioClosing = false;
  let warmRetries = 0;
  const nvidiaDriverOkForCuda = () => new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => { if (!settled) { settled = true; resolve(ok); } };
    let proc;
    try { proc = spawn('nvidia-smi', ['--query-gpu=driver_version', '--format=csv,noheader'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { finish(true); return; }
    let out = '';
    const timer = setTimeout(() => { try { proc.kill(); } catch { /* noop */ } finish(true); }, 4_000);
    timer.unref?.();
    proc.stdout?.on('data', (d) => { out += String(d); });
    proc.on('error', () => { clearTimeout(timer); finish(true); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      const version = parseFloat(String(out).trim().split(/\r?\n/)[0] ?? '');
      if (code === 0 && Number.isFinite(version) && version < 525) { finish(false); return; }
      finish(true);
    });
  });
  const warmEngines = () => {
    if (studioClosing) return;
    try {
      const prefs = readPrefs();
      if (prefs.mossWarmOnLaunch === false || prefs.mossKeepWarm === false) return;
      if (!mossFound()) return;
      /* cu128 PyTorch 运行时要求 NVIDIA 驱动 >= 525（驱动过旧时预热只会拉起 Python 跑 2 分多钟再报 driver too old） */
      nvidiaDriverOkForCuda().then((ok) => {
        if (!ok) {
          console.log('[moss] warm at launch skipped: NVIDIA driver < 525 cannot run the bundled cu128 runtime');
          return;
        }
        void warmEnginesBody();
      });
    } catch (e) { console.error('[moss] warm at launch failed', e) }
  };
  const warmEnginesBody = () => {
    if (studioClosing) return;
    try {
      const busy = musicEditBusy() || leaseHeld() || ((inferenceGate.snapshot?.().active ?? []).length > 0);
      if (busy) {
        if (++warmRetries <= 15) setTimeout(warmEngines, 20_000).unref?.();
        else console.log('[moss] warm at launch deferred: background inference busy');
        return;
      }
      /* 权重还没凑齐时也照样把运行时拉起来：下一步多半是「去下载权重」，那 167 秒的 Python 冷启
         最好也发生在这段时间里，下载完点生成就能直接用。 */
      void startMoss().catch((error) => {
        if (/权重/.test(String(error?.message ?? ''))) return startMoss({ needImageWeights: false });
        throw error;
      }).then(
        (result) => console.log(`[moss] warmed at launch (ready=${result?.ready === true})`),
        (error) => console.log(`[moss] warm at launch skipped: ${error?.message ?? error}`),
      );
    } catch (e) { console.error('[moss] warm at launch failed', e) }
  };
  const warmTimer = setTimeout(warmEngines, 5_000);
  warmTimer.unref?.();
  /** how many editor pages have connected since Studio started: whether one opened an address `/open` gave out */
  let pagesConnected = 0;
  /** @type {(event: unknown) => void} */
  const toPages = (event) => { for (const send of editorPages.keys()) send(event); };
  let origin = '';
  let filmOrigin = '';

  /** where each project's exports report their progress: the pages watching it */
  const exportRoots = new Map();
  const exports = createExports({ journal: join(studioHome(), "pending-exports"), onChange: (job) => { const root = exportRoots.get(job.project); if (root) watchers.emit(root, { type: 'export', job }); } });
  /** films fetched from GitHub into the library (fetch-repo.mjs), each opened as a project when it lands */
  const fetches = createFetches({ library: libraryRoot, open: (folder) => openProject(folder) });

  const sameKey = (/** @type {string | null | undefined} */ given) => {
    if (typeof given !== 'string') return false;
    const a = Buffer.from(given), b = Buffer.from(key);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  /** The caller holds the key; a browser write must also come from the editor's own origin. */
  function authorize(/** @type {Req} */ req) {
    if (sameKey(/** @type {string | undefined} */ (req.headers['x-studio-key']))) return;
    if (!sameKey(cookieKey(req))) throw new HttpError(401, 'open Studio from the address `openfilm open` prints');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== origin) throw new HttpError(403, 'not from Studio');
  }

  /*
   * The editor pages' streams of events, over WebSockets (websocket.mjs): `/api/events`, what the CLI's `open` sends
   * (and how many pages are open), and `/api/projects/:id/events`, a project's changes and the questions for the
   * person. Each returns how it stops.
   */
  /** @param {(event: unknown) => void} send @param {{ visible: boolean }} page */
  const editorStream = (send, page) => {
    editorPages.set(send, page);
    pagesConnected += 1;
    pageCame();
    /* 首屏连上了：这个时候才让音频库遍历、半截导入清扫去碰盘（理由见上面 startBootJobs） */
    startBootJobs();
    return () => { editorPages.delete(send); };
  };
  /** @param {Awaited<ReturnType<typeof projectById>>} project @param {(event: any) => void} send */
  const projectStream = (project, send) => {
    const stop = watchers.subscribe(project.path, send);
    /* A page reconnecting after a rename takes the current path even if it missed the live event. */
    send({ type: 'project', project });
    /* film.html missing as the page connects (or reconnects): said at once, not only when it goes */
    if (projectMissing(project.path) === 'film') send({ type: 'film-missing' });
    for (const ask of asks.pending(project.path)) send(ask);
    return () => {
      stop();
      /* the last page showing it went: what Studio was making for it in the background stops with it (renders, the
         first poster), and with no project open at all the drawing browser is closed rather than left painting */
      if (!watchers.roots().includes(project.path)) {
        cancelPreviews(project.path);
        unwarmFilmPoster(project.path);
        if (!watchers.roots().length) { void closePageFrames().catch(() => {}); void closeScopeRenderer().catch(() => {}); }
      }
    };
  };

  /** @param {Req} req @param {Res} res */
  async function route(req, res) {
    const url = new URL(req.url ?? '/', origin);
    const path = url.pathname;

    /* which Studio this is: the CLI replaces an older one, and finds its own home's when run.json is gone. Asked
       without the key, so it says nothing of the machine: its home only as a digest (homeTag), no process id */
    /* `app`: the desktop app's Studio, which updates with the app (`openfilm update` says so instead) */
    if (path === '/api/health') return json(res, 200, { product: 'openfilm-studio', version: VERSION, home: homeTag(), filmOrigin, ...(stays ? { app: true } : {}) });
    const signIn = [`${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Strict`, `${FRAMED}=${key}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`];
    /** A page's address with the key in it (the address bar is what a person copies). */
    const keyed = (/** @type {string} */ to) => {
      const at = new URL(to, origin);
      at.searchParams.set('key', String(key));
      return at.pathname + at.search;
    };
    if (path === '/open') {
      if (!sameKey(url.searchParams.get('key'))) throw new HttpError(403, 'this link is from another Studio launch; use the one `openfilm open` printed');
      const to = url.searchParams.get('to') ?? '/';
      res.writeHead(302, { location: keyed(/^\/(?!\/)[^\s\\]*$/.test(to) ? to : '/'), 'set-cookie': signIn, 'referrer-policy': 'no-referrer' });
      return res.end();
    }
    if (!path.startsWith('/api/')) {
      if (path.startsWith('/assets/')) return sendEditor(res, editorDir, path);
      /* a page with the key in its address signs this browser in; one signed in without it gets it in its address */
      if (sameKey(url.searchParams.get('key'))) return sendEditor(res, editorDir, path, { 'set-cookie': signIn });
      if (sameKey(cookieKey(req))) {
        res.writeHead(302, { location: keyed(path + url.search), 'referrer-policy': 'no-referrer' });
        return res.end();
      }
      return sendEditor(res, editorDir, path);
    }

    authorize(req);
    const parts = path.slice('/api/'.length).split('/').map(decodeURIComponent);

    /* stop: another app is taking over this machine's Studio, or `openfilm open` starts it afresh (`whenIdle`: not
       while an export runs or media is made — it would be lost). `pages`: how many were open, to come back */
    if (parts[0] === 'quit' && parts.length === 1 && req.method === 'POST') {
      const { whenIdle = false } = /** @type {{ whenIdle?: boolean }} */ ((await readJson(req).catch(() => null)) ?? {});
      if (whenIdle && exports.busy()) return json(res, 409, { error: 'an export is running' });
      if (whenIdle && making) return json(res, 409, { error: 'media is being made' });
      /* not busy, but kept (423, not 409: the app asks its own Studio whether it is busy this way) */
      if (stays) return json(res, 423, { error: 'it is the HHAIStudio app\'s, which keeps it' });
      json(res, 200, { pages: editorPages.size });
      setImmediate(() => (onQuit ?? (() => { void studio.close(); }))());
      return;
    }
    /* `openfilm open [folder]`: open it (no folder: the project opened last, else the Projects window) and show it.
       Every Studio page open already switches to it; when one is in sight (not a tab behind others, a window
       minimized, an agent's hidden browser), nothing more opens: one window is enough. Else in a browser: the
       agent's own when it opens the address within `fallback` seconds, else the person's (`now`: at once, for a
       person at a terminal, who has no other). `pages`: how many the Studio before this one had, waited for up to a
       few seconds while they come back (Studio was just started afresh) */
    if (parts[0] === 'open' && req.method === 'POST') {
      const { path: folder, fallback = 15, now = false, pages: before = 0 } = /** @type {{ path?: string, fallback?: number, now?: boolean, pages?: number }} */ (await readJson(req));
      if (folder != null && (typeof folder !== 'string' || !folder)) throw new HttpError(400, 'which folder?');
      /* a relative path would be read from Studio's own folder, not the caller's */
      if (folder != null && !isAbsolute(folder)) throw new HttpError(400, 'the folder\'s full path, please');
      /* the last one still there as a project: a folder whose film.html was taken away is not made one again */
      const last = folder == null ? (await listProjects()).find((p) => !p.missing && existsSync(join(p.path, FILM_FILE))) : null;
      const project = folder != null ? await openProject(folder) : last ? await openProject(last.path) : null;
      const to = project ? `/projects/${encodeURIComponent(project.id)}` : '/';
      const address = `${origin}/open?key=${key}&to=${encodeURIComponent(to)}`;
      for (const end = Date.now() + PAGES_BACK_MS; editorPages.size < before && Date.now() < end;) {
        await new Promise((done) => { pageCame = () => done(undefined); setTimeout(done, end - Date.now()).unref(); });
      }
      pageCame = () => {};
      const open = [...editorPages.values()].filter((page) => page.visible).length;
      toPages({ type: 'open', to });
      if (!open) {
        const before = pagesConnected;
        if (now) openBrowser(address);
        else if (fallback > 0) setTimeout(() => { if (pagesConnected === before) openBrowser(address); }, fallback * 1000).unref();
      }
      return json(res, 200, { project, url: address, pages: open });
    }

    /* this Studio's version, and the latest on npm (Settings → General; `?check=1` asks npm now) */
    if (parts[0] === 'version' && parts.length === 1 && req.method === 'GET') {
      const now = url.searchParams.get('check') === '1';
      const { latest, checkedAt } = await npmOpenfilm({ force: now, waitMs: 4000 });
      const shownVersion = process.env.OPENFILM_DESKTOP_VERSION?.trim() || VERSION;
      return json(res, 200, { version: shownVersion, latest, newer: Boolean(latest && olderThanThis(shownVersion, latest)), checkedAt, checking: !process.env.OPENFILM_NO_UPDATE_CHECK && !FROM_SOURCE, source: FROM_SOURCE,
        ...(updating ? { update: updating } : {}) });
    }
    /* Settings → Developer's diagnostic report: `openfilm doctor` (src/doctor.mjs), as this Studio sees the computer */
    if (parts[0] === 'doctor' && parts.length === 1 && req.method === 'GET') {
      const report = await doctor({ studio: { origin, version: VERSION, ...(stays ? { app: true } : {}) } });
      return json(res, 200, { ok: report.ok, text: report.text });
    }
    /* Settings → Developer: the problems of the last two weeks (src/problems.mjs), newest first */
    if (parts[0] === 'diagnostics' && parts[1] === 'problems' && parts.length === 2 && req.method === 'GET') {
      return json(res, 200, { problems: recentProblems().reverse() });
    }
    /* Settings → Developer's diagnostic file (diagnostics.mjs): the report the page made, and the rest, as a zip in the
       exports folder, shown in the file manager */
    if (parts[0] === 'diagnostics' && parts[1] === 'export' && parts.length === 2 && req.method === 'POST') {
      const { report, conversations } = /** @type {{ report?: unknown, conversations?: unknown }} */ ((await readJson(req).catch(() => null)) ?? {});
      const text = typeof report === 'string' && report.trim() ? report
        : (await doctor({ studio: { origin, version: VERSION, ...(stays ? { app: true } : {}) } })).text;
      const made = await exportDiagnostics({ report: text, conversations: conversations === true });
      reveal(made.path);
      return json(res, 200, made);
    }
    /* the top bar's Update (Studio run with npm, not the app's nor a checkout): the newest openfilm run in the
       background as `openfilm update` (client.mjs updateOpenfilm), which starts Studio again on it; the pages come back
       on the new version and reload. Not while an export runs or media is made. `/api/version` says how it goes */
    if (parts[0] === 'update' && parts.length === 1 && req.method === 'POST') {
      if (stays || FROM_SOURCE) return json(res, 409, { error: 'this Studio does not update itself', code: stays ? 'app' : 'source' });
      if (exports.busy()) return json(res, 409, { error: 'an export is running', code: 'exporting' });
      if (making) return json(res, 409, { error: 'media is being made', code: 'making' });
      if (updating?.status === 'updating') return json(res, 202, { update: updating });
      const { latest } = await npmOpenfilm({ waitMs: 4000 });
      if (!latest || !olderThanThis(VERSION, latest)) return json(res, 409, { error: 'this is the newest openfilm', code: 'newest' });
      updating = runUpdate(latest, (next) => { updating = next; });
      return json(res, 202, { update: updating });
    }
    /* the fonts installed here (what a web page can draw with, in the preview and the export alike) */
    if (parts[0] === 'fonts' && parts.length === 1 && req.method === 'GET') return json(res, 200, { fonts: await installedFonts() });

    /* the top bar's Desktop button: the installer for this computer ({ os, arch }) opened in the person's browser.
       A build from source names no place for installers: then there is nothing to open and nothing to say — the
       upstream's website is not ours to send the person to, and never a page that could offer them the upstream's
       installer. GET says whether there is one, for the page to ask before it offers the button.
       The pair asked for wins when both a system and a chip are named; otherwise this computer's own is meant. */
    if (parts[0] === 'desktop' && parts.length === 1 && (req.method === 'GET' || req.method === 'POST')) {
      const wanted = req.method === 'GET'
        ? { os: url.searchParams.get('os') ?? '', arch: url.searchParams.get('arch') ?? '' }
        : /** @type {{ os?: unknown, arch?: unknown }} */ (await readJson(req));
      const asked = { os: String(wanted.os ?? ''), arch: String(wanted.arch ?? '') };
      const pair = asked.os && asked.arch ? asked : thisComputer();
      const to = desktopInstaller(pair.os, pair.arch, desktopFiles);
      if (req.method === 'POST' && to) openBrowser(to);
      return json(res, 200, to ? { available: true, url: to } : { available: false });
    }
    /* ── own keys and who makes each kind of media (Settings → Services): never a key back; see providers/index.mjs ── */
    if (parts[0] === 'providers') return providersRoute(req, res, parts.slice(1), { openBrowser });
    /* the AI page's runs and tasks (ai/index.mjs): prepared, confirmed, watched, settled; no engine is wired yet */
    if (parts[0] === 'ai') return ai.route(req, res, parts.slice(1));
    /* AI 功能页的 3D 建模（model3d.mjs）：引擎探测/启动、图片生 3D、自动绑骨、进度、产物下载 */
    if (parts[0] === 'model3d') return model3dRoute(req, res, parts.slice(1), url);
    /* 画布的程序化影片节点（bloodshot.mjs）：列片、--params 问参数、NVENC 渲染、进度、取消。
       运行时找法按「设置里指的目录 → 库根 runtime/bloodshot → 随包 resources」：库根跟着 MX 换盘符走。 */
    if (parts[0] === 'bloodshot') {
      const prefs = readPrefs();
      const library = typeof prefs.libraryRoot === 'string' && prefs.libraryRoot ? prefs.libraryRoot : '';
      return bloodshotRoute(req, res, parts.slice(1), {
        dataDir: studioHome(),
        log: () => {},
        extra: [prefs.bloodshotDir, library ? join(library, 'runtime', 'bloodshot') : ''].filter((one) => Boolean(one)).map((one) => String(one))
      });
    }
    /* the prompts the person keeps, the same for every project (prompts.mjs) */
    if (parts[0] === 'prompts') return promptsRoute(req, res, parts.slice(1));
    /* the models that run on this computer (Settings → Services → Local services; local-models.mjs) */
    if (parts[0] === 'local-models') return localModelsRoute(req, res, parts.slice(1));
    /* a song's four stems on this computer (separation.mjs; src/stem-separation.mjs) */
    if (parts[0] === 'separation') return separationRoute(req, res, parts.slice(1));
    /* AI music editor: target length, four versions, placed on bar lines (music-edit.mjs; src/music-edit) */
    if (parts[0] === 'music-edit') return musicEditRoute(req, res, parts.slice(1));
    /* a stretch of the timeline read as sound: Seed Audio 1.5 makes the effects for it (sfx-video.mjs) */
    if (parts[0] === 'sfx-video') return sfxVideoRoute(req, res, parts.slice(1));
    /* a voice turned into another: separated, leveled, denoised, shifted, or spoken in another voice
       (voice-transform.mjs; src/voice-transform.mjs) */
    if (parts[0] === 'voice-transform') return voiceTransformRoute(req, res, parts.slice(1));
    /* Breeze TTS 2's VoiceLab service beside Studio (breeze.mjs): its state, started and stopped, its voices */
    if (parts[0] === 'breeze') return breezeRoute(req, res, parts.slice(1));
    /* Seed-VC v2's own service beside Studio (seedvc.mjs): its state, started and stopped, its folder */
    if (parts[0] === 'seedvc') return seedvcRoute(req, res, parts.slice(1));
    /* IndexTTS 2's own service beside Studio (indextts.mjs): its state, started and stopped, its folder */
    if (parts[0] === 'local-indextts') return indexttsRoute(req, res, parts.slice(1));
    /* ACE Music V1 Flash's service beside Studio (ace-music.mjs): its state, started and stopped, its folder */
    if (parts[0] === 'ace-music') return aceMusicRoute(req, res, parts.slice(1));
    /* MOSS-Image's ComfyUI beside Studio (moss.mjs): its state, started and stopped, a picture made */
    if (parts[0] === 'local-image') return mossRoute(req, res, parts.slice(1));
    /* Tela's H3 renderer beside Studio (tela.mjs): installed or not, its folder, doctor. No start/stop —
       one process per render, so the only state worth showing is "能出片 or 缺什么". */
    if (parts[0] === 'local-tela') return telaRoute(req, res, parts.slice(1));
    /* 这台电脑上引擎装在哪个文件夹（engine-scan.mjs）：四个引擎共用一次扫描，只读，不改 prefs */
    if (parts[0] === 'local-engines' && parts[1] === 'scan') return engineScanRoute(req, res);
    /* Sulphur-3 H3 视频：复用 MOSS 的同一个 ComfyUI 实例（studio/server/moss.mjs 的 videoRoute） */
    if (parts[0] === 'local-video') return videoRoute(req, res, parts.slice(1));
    /* 这台电脑的 GPU/内存/CPU 与自动性能档位（performance.mjs）：设置页与本地引擎共用 */
    if (parts[0] === 'performance') return performanceRoute(req, res, parts.slice(1));
    /* a video clip's cutout, by the local model (cutout.mjs): one frame, its background out, kept as the clip's mask */
    if (parts[0] === 'cutout') return cutoutRoute(req, res, parts.slice(1));
    /* a video feature followed as clip-local translate keys, or that analysis's progress */
    if (parts[0] === 'track') return trackRoute(req, res, parts.slice(1));
    if (parts[0] === 'track-progress') return trackProgressRoute(req, res, parts.slice(1));
    /* where a video's shots change, so a tracking run resets its memory across a cut (shots.mjs; src/shot-detect.mjs) */
    if (parts[0] === 'shots') return shotsRoute(req, res, parts.slice(1));
    /* the person's own voices, made on this computer (the voice library; local-voices.mjs) */
    if (parts[0] === 'voices') return voicesRoute(req, res, parts.slice(1));
    /* 多段/多人本地克隆配音脚本批处理与字幕导出（dub-script.mjs） */
    if (parts[0] === 'dub-script') return dubScriptRoute(req, res, parts.slice(1));
    /* the person's own folders of sounds: an index of them, apart from OpenFilm's library (sfx-library.mjs) */
    if (parts[0] === 'sfx-library') return sfxLibraryRoute(req, res, parts.slice(1));
    /* the person's own local music: the same panel and scan code, its own folders and index (sfx-library.mjs) */
    if (parts[0] === 'music-library') return sfxLibraryRoute(req, res, parts.slice(1), 'music');
    /* what the person changed in a project while an agent worked, kept over its writes: the note for the agent named
       `agent`, which its `openfilm` command prints, answered at once ({ id, line }, line null when nothing); it counts
       as told once the command says it printed it (POST kept/said { id }; person-edits.mjs) */
    if (parts[0] === 'kept' && parts.length === 1 && req.method === 'GET') {
      const folder = url.searchParams.get('folder');
      if (!folder || !isAbsolute(folder)) return json(res, 200, { line: null });
      /* as projects are named: by the folder's real path */
      let root = resolve(folder);
      try { root = realpathSync(root); } catch { /* as given */ }
      return json(res, 200, personEdits.noteFor(root, (url.searchParams.get('agent') || 'pid:unknown').slice(0, 200)) ?? { line: null });
    }
    if (parts[0] === 'kept' && parts[1] === 'said' && parts.length === 2 && req.method === 'POST') {
      const { id } = /** @type {{ id?: unknown }} */ (await readJson(req));
      return json(res, 200, { ok: typeof id === 'string' && personEdits.noteSaid(id) });
    }
    /* ── `openfilm get`: media from a provider, landed in the project; spending is asked here first (see get.mjs) ── */
    if (parts[0] === 'get') {
      making += req.method === 'POST' ? 1 : 0;
      try { return await getRoute(req, res, parts.slice(1), asks); } finally { making -= req.method === 'POST' ? 1 : 0; }
    }

    /* ── `openfilm canvas`: an agent's steps on a project's canvas, shown on the board at once (canvas.mjs) ── */
    if (parts[0] === 'canvas' && parts.length === 1) return agentCanvasRoute(req, res, (root) => watchers.emit(root, { type: 'canvas' }));
    /* the person's canvas templates, the same for every project (canvas-templates.mjs) */
    if (parts[0] === 'canvas-templates') return templatesRoute(req, res, parts.slice(1));
    /* the person's characters, the same for every project (canvas-characters.mjs) */
    if (parts[0] === 'canvas-characters') return charactersRoute(req, res, parts.slice(1));

    /* the system's folder dialog, opened here for a page in a browser (folder-picker.mjs): { path } (null: cancelled);
       501 when this system has none Studio can open */
    if (parts[0] === 'pick-folder' && parts.length === 1 && req.method === 'POST') {
      const { title, at } = /** @type {{ title?: unknown, at?: unknown }} */ (await readJson(req).catch(() => ({})) ?? {});
      try {
        const path = await pickFolder({ title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose a folder', at: typeof at === 'string' ? at : null });
        return json(res, 200, { path });
      } catch (e) {
        throw new HttpError(501, /** @type {Error} */ (e).message);
      }
    }
    /* Saved, the person's own library for every project (saved.mjs): its files and folders as a project's media are
       (files.mjs), by their `saved/` paths; a file's bytes, a bundle's picture, and what Studio works out from a file */
    if (parts[0] === 'saved') {
      const sub = parts.slice(1).join('/');
      const lib = await savedLibrary();
      const rel = (/** @type {unknown} */ path) => { try { return libraryRel(path); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); } };
      const at = url.searchParams.get('path') ?? '';
      if (sub === 'files') {
        /* `folder`: the library as the film's origin serves it, so a saved page plays in the media pane's viewer as a
           project's does */
        if (req.method === 'GET') return json(res, 200, { ...await listLibrary(), folder: pages.folderUrl({ id: SAVED_ORIGIN_ID, path: lib }) });
        if (req.method === 'PUT') return json(res, 200, { path: libraryPath((await importFile(lib, rel(at), req)).path) });
        if (req.method === 'PATCH') {
          const { from, to } = /** @type {{ from?: unknown, to?: unknown }} */ (await readJson(req) ?? {});
          return json(res, 200, { path: libraryPath((await moveFile(lib, rel(from), rel(to))).path) });
        }
        if (req.method === 'DELETE') { await trashFile(lib, rel(at)); return json(res, 200, {}); }
      }
      /* 拖出到资源管理器要的绝对路径：只给 saved/ 里真实存在的文件（POST { paths } → { files: { path: abs | null } }） */
      if (sub === 'files/abs' && req.method === 'POST') {
        const { paths } = /** @type {{ paths?: unknown }} */ (await readJson(req) ?? {});
        if (!Array.isArray(paths)) throw new HttpError(400, 'paths');
        /** @type {Record<string, string | null>} */
        const files = {};
        for (const one of paths.slice(0, 2000)) {
          const key = String(one);
          const real = join(lib, rel(key));
          files[key] = existsSync(real) ? real : null;
        }
        return json(res, 200, { files });
      }
      if (sub === 'folders' && req.method === 'POST') {
        const { path: folder } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
        return json(res, 200, { path: libraryPath(await makeFolder(lib, rel(folder))) });
      }
      /* files or folders of this computer copied in: the paths given, else the person's pick. { landed } */
      if (sub === 'files/bring' && req.method === 'POST') {
        const { into, paths, folder, title } = /** @type {{ into?: unknown, paths?: unknown, folder?: unknown, title?: unknown }} */ (await readJson(req) ?? {});
        const ask = { title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose', at: null };
        const picked = Array.isArray(paths) ? paths.map(String)
          : await (folder === true ? pickFolder(ask).then((p) => (p ? [p] : [])) : pickFiles(ask)).catch((e) => { throw new HttpError(501, String(e?.message ?? e)); });
        return json(res, 200, { landed: (await bringIn(lib, rel(into ?? 'saved'), picked, 'copy', { anywhere: true })).map(libraryPath) });
      }
      if (sub === 'reveal' && req.method === 'POST') {
        const { path: shown } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
        const where = rel(shown ?? 'saved');
        if (where) reveal(inside(lib, where)); else openFile(lib);
        return json(res, 200, {});
      }
      if (sub === 'file' && req.method === 'GET') return sendMedia(req, res, inside(lib, rel(at)));
      if (sub === 'poster' && req.method === 'GET') return sendMedia(req, res, await savedCall(() => bundlePoster(at)));
      if (sub === 'media' && req.method === 'GET') {
        const what = url.searchParams.get('what');
        const file = rel(at);
        if (what === 'probe') return json(res, 200, isPage(file) ? {} : await probe(lib, file));
        if (what === 'wave') return json(res, 200, await waveform(lib, file));
        const jpeg = what === 'poster' && !isPage(file) ? await poster(lib, file)
          : what === 'frame' && !isPage(file) ? await frame(lib, file, Number(url.searchParams.get('ms')), Number(url.searchParams.get('w')))
          : null;
        if (!jpeg) throw new HttpError(400, 'what: probe, poster, frame or wave, of a media file');
        res.writeHead(200, { 'content-type': pictureType(jpeg), 'cache-control': 'private, max-age=86400', 'content-length': jpeg.length });
        return res.end(jpeg);
      }
    }
    /* HHAIStudio's library (library.mjs): what is in it, its voices, its files (a poster, a preview, a page, a sound, a waveform, a voice's sample), and
       the things the person starred */
    if (parts[0] === 'library') {
      if (parts.length === 1 && req.method === 'GET') {
        await refreshCommunity();
        return json(res, 200, libraryIndex());
      }
      if (parts[1] === 'voices' && parts.length === 2 && req.method === 'GET') return json(res, 200, libraryVoices());
      if (parts[1] === 'file' && parts.length === 2 && req.method === 'GET') return sendMedia(req, res, await libraryFileFetched(url.searchParams.get('path')), { check: true });
      /* which of these things still need fetching before they go in (a sound, an emoji, a template's music): { ids } */
      if (parts[1] === 'missing' && parts.length === 2 && req.method === 'POST') return json(res, 200, { ids: notHere((/** @type {{ ids?: unknown }} */ (await readJson(req) ?? {})).ids) });
      /* an asset or a template example fetched now: { ok } */
      if (parts[1] === 'fetch' && parts.length === 2 && req.method === 'POST') return json(res, 200, { ok: await fetchItem((/** @type {{ id?: unknown }} */ (await readJson(req) ?? {})).id) });
      /* a page of it, as a page: what a click tries over the viewer's picture */
      if (parts[1] === 'pages' && parts.length > 2 && req.method === 'GET') {
        /* a page of it, as a page, and what it loads beside it by its own place (its fonts, its pictures): what a click
           tries over the viewer's picture */
        const file = await libraryFileFetched(parts.slice(2).join('/'));
        if (!file) throw new HttpError(404, 'no such file');
        const type = /** @type {Record<string, string>} */ ({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf' })[extname(file).toLowerCase()];
        if (!type) return sendMedia(req, res, file, { check: true });
        res.writeHead(200, { 'content-type': type, 'cache-control': 'private, no-cache' });
        return res.end(readFileSync(file));
      }
      if (parts[1] === 'favorites' && parts.length === 2) {
        if (req.method === 'GET') return json(res, 200, { ids: libraryFavorites() });
        if (req.method === 'PUT') return json(res, 200, { ids: setLibraryFavorites((/** @type {{ ids?: unknown }} */ (await readJson(req) ?? {})).ids) });
      }
    }
    /* Studio's own preferences, the same for every project (prefs.mjs) */
    if (parts[0] === 'prefs' && parts.length === 1) {
      if (req.method === 'GET') return json(res, 200, readPrefs());
      if (req.method === 'PATCH') {
        /* a folder chosen for new projects is checked, and made, before it is kept */
        const patch = /** @type {Record<string, unknown>} */ (await readJson(req) ?? {});
        for (const key of Object.values(LOCATION_KEYS)) {
          if (patch[key] == null) continue;
          try { patch[key] = usableFolder(patch[key]); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
        }
        /* 库根换位置时，把仍指向旧库子目录的 Tela / ComfyUI / TTS 目录偏好一起平移，并把旧根→新根教给 LibraryLocator（盘符漂移也能认） */
        let merged = patch;
        try {
          const before = /** @type {Record<string, any>} */ (readPrefs());
          const rootPairs = [];
          for (const key of ['libraryRoot', 'modelRoot']) {
            const oldV = before[key], newV = patch[key];
            if (typeof oldV === 'string' && oldV && typeof newV === 'string' && newV && oldV !== newV) {
              rootPairs.push([oldV, newV]);
              libraryLocator().learn(oldV, newV);
              ensureLibraryMarker(newV);
            }
          }
          for (const [oldR, newR] of rootPairs) {
            const moved = planRootReassignPrefs(before, oldR, newR);
            for (const [k, v] of Object.entries(moved)) if (!(k in patch)) patch[k] = v;
          }
          merged = patch;
        } catch { merged = patch; }
        const before = readPrefs();
        const saved = writePrefs(merged);
        /* 语言模型位宽换了：上一次问到的 Triton/位宽结论作废，正在跑的服务停掉，下次「准备模型」按新位宽起
           （INT8 ↔ INT4 只在加载时生效，换个档不重启就等于没换） */
        if (saved.aceBits !== before.aceBits) {
          resetAceLm();
          /* 「120 秒内不重复热」也要忘掉：否则换完档点「准备模型」只会回 recent，什么也不做 */
          resetAceAhead();
          void stopAceMusic().catch(() => { /* 没在跑就是没在跑 */ });
        }
        return json(res, 200, saved);
      }
    }
    /* where new projects go (src/locations.mjs): the folder, its default, and its disk's free space; a POST opens it
       in the system's file manager */
    if (parts[0] === 'locations' && parts.length === 1 && req.method === 'GET') return json(res, 200, locations());
    /* the library moved (projects.mjs moveLibrary): { path } (null: the default), and with `move` its projects go too */
    if (parts[0] === 'locations' && parts[1] === 'projects' && parts.length === 2 && req.method === 'PUT') {
      const { path: asked, move } = /** @type {{ path?: unknown, move?: unknown }} */ (await readJson(req) ?? {});
      let to = null;
      if (asked != null) {
        try { to = usableFolder(asked); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
      }
      const done = await moveLibrary(to, { move: move === true, choose: (folder) => chooseFolder('projectsFolder', folder) });
      return json(res, 200, { ...done, locations: locations() });
    }
    if (parts[0] === 'locations' && parts[1] === 'projects' && parts.length === 2 && req.method === 'POST') {
      const folder = locations()[parts[1]].path;
      mkdirSync(folder, { recursive: true });
      openFile(folder);
      return json(res, 200, { ok: true });
    }
    /* the system's file dialog (folder-picker.mjs pickFiles), several at once: { paths } (none: cancelled); 501 when
       this system has none */
    if (parts[0] === 'pick-files' && parts.length === 1 && req.method === 'POST') {
      const { title } = /** @type {{ title?: unknown }} */ (await readJson(req).catch(() => ({})) ?? {});
      try {
        return json(res, 200, { paths: await pickFiles({ title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose files', at: null }) });
      } catch (e) {
        throw new HttpError(501, /** @type {Error} */ (e).message);
      }
    }
    /* the web editor's folder browser (browse.mjs): `path`'s folders, only under the home folder, and where to start */
    if (parts[0] === 'browse' && parts.length === 1 && req.method === 'GET') {
      const listing = await browseFolder(url.searchParams.get('path'));
      const places = await browsePlaces({ library: libraryRoot(), recent: (await listProjects()).filter((p) => !p.missing).map((p) => p.path) });
      return json(res, 200, { ...listing, ...places });
    }
    /* the example films (examples.mjs): none when the index cannot be read */
    if (parts[0] === 'examples' && parts.length === 1 && req.method === 'GET') return json(res, 200, { examples: await listExamples() });
    /* a poster or preview beside an index read from this computer (examples.mjs exampleFile) */
    if (parts[0] === 'examples' && parts[1] === 'file' && parts.length > 2 && req.method === 'GET') {
      return sendMedia(req, res, exampleFile(parts.slice(2).map(decodeURIComponent).join('/')), { keep: true });
    }
    /* an example's folder on this computer, to point an agent at (examples.mjs exampleFolder) */
    if (parts[0] === 'examples' && parts.length === 3 && parts[2] === 'folder' && req.method === 'POST') {
      return json(res, 200, { folder: await exampleFolderHere(decodeURIComponent(parts[1])) });
    }
    /* an example that comes with this copy of HHAIStudio, started as a project of its own: its folder copied into the
       library (projects.mjs importProject). One read from a repository is downloaded by the app's own GitHub flow */
    if (parts[0] === 'examples' && parts.length === 3 && parts[2] === 'start' && req.method === 'POST') {
      const id = decodeURIComponent(parts[1]);
      const example = (await listExamples()).find((e) => e.id === id);
      if (!example) throw new HttpError(404, 'There is no such example.');
      if (!example.local) throw new HttpError(409, 'This example comes from its repository: start it from there.', { code: 'remote' });
      return json(res, 200, { project: await seedProject(await importProject(await exampleFolderHere(id), example.title)) });
    }
    /* an example's canvas, when it has one (null: none), and the files it shows: looked at, not changed */
    if (parts[0] === 'examples' && parts.length === 3 && parts[2] === 'canvas' && req.method === 'GET') {
      const folder = await exampleFolderHere(decodeURIComponent(parts[1]));
      return json(res, 200, { canvas: existsSync(join(folder, CANVAS_FILE)) ? await readCanvas(folder) : null });
    }
    if (parts[0] === 'examples' && parts[2] === 'files' && parts.length > 3 && req.method === 'GET') {
      const folder = await exampleFolderHere(decodeURIComponent(parts[1]));
      return sendMedia(req, res, inside(folder, parts.slice(3).map(decodeURIComponent).join('/')), { keep: true });
    }
    /* the skills a project can be made with (../../src/skills.mjs): HHAIStudio's own first (`core`, which can only be
       turned off), then the project's, the person's, those installed, then Discover's not installed (skill-catalog.mjs,
       `installed: false`). Each is told by its uid (owner/name) here and in every route below, so two of the same name
       are both there; `as` is the name agents are given it by. An installed one says when Discover has a newer commit
       of it (`update`) or no longer has it (`retired`); `catalog`: when Discover's index was last read */
    if (parts[0] === 'skills' && parts.length === 1 && req.method === 'GET') {
      await seedCatalog().catch(() => null);
      const id = url.searchParams.get('project');
      const project = id ? (await listProjects()).find((p) => p.id === id && !p.missing) : null;
      const skills = listSkills({ project: project?.path ?? null });
      const catalog = readCatalog();
      const standing = installedStanding(catalog);
      const had = new Set(skills.map((k) => k.uid));
      const offered = catalogSkills(catalog).filter((k) => !had.has(k.uid));
      const origins = skillOrigins();
      const off = new Set(skillsOff());
      const agentsCall = new Map(offeredSkills({ project: project?.path ?? null }).named.map((k) => [k.uid, k.as]));
      const media = (/** @type {string} */ uid, /** @type {'cover' | 'preview'} */ which) => `/api/skills/${encodeURIComponent(uid)}/${which}${id ? `?project=${encodeURIComponent(id)}` : ''}`;
      const all = [...coreSkills().map((k) => ({ ...k, core: true, installed: true })), ...skills.map((k) => ({ ...k, core: false, installed: true })),
        ...offered.map((k) => ({ ...k, core: false, installed: false }))];
      return json(res, 200, {
        catalog: catalog ? { read: catalog.read } : null,
        skills: all.map((k) => ({
          ...(k.core ? { core: true } : {}), uid: k.uid, name: k.name, description: k.description, source: k.source, scripts: k.scripts.length,
          ...(agentsCall.has(k.uid) ? { as: agentsCall.get(k.uid) } : {}),
          ...(k.shown ? { shown: k.shown } : {}), ...(k.version ? { version: k.version } : {}), ...(k.kind ? { kind: k.kind } : {}),
          ...(k.order != null ? { order: k.order } : {}), ...(k.icon ? { icon: k.icon } : {}), ...(k.repository ? { repository: k.repository } : {}),
          /* what it needs beyond HHAIStudio, the computers it runs on, and whether this one is not among them */
          ...(k.needs ? { needs: k.needs } : {}), ...(k.platforms ? { platforms: k.platforms, ...(k.platforms.includes(thisPlatform()) ? {} : { elsewhere: true }) } : {}),
          ...(k.cover ? { cover: `${media(k.uid, 'cover')}${id ? '&' : '?'}v=${encodeURIComponent(k.cover)}` } : {}), ...(k.preview ? { preview: media(k.uid, 'preview') } : {}),
          /* the person's own: where it came from (none kept: made where it is) */
          ...(k.source === 'mine' ? { origin: origins[basename(k.folder)] ?? { from: 'made' } } : {}),
          /* in Discover only, installed to be used; the person's own and a project's are theirs already */
          installed: k.installed,
          ...(k.installed && k.source === 'official' && !k.core ? standing.get(k.uid) ?? {} : {}),
          /* turned off: offered to no agent until it is turned on again */
          ...(k.installed && keeps(off, k) ? { off: true } : {}),
        })),
      });
    }
    /* Discover's index read again (POST { fresh? }: unless read less than `fresh` ms ago), the skills it names fetched
       at their commits: → { catalog }, or 502 saying why, what was read before staying */
    if (parts[0] === 'skills' && parts.length === 2 && parts[1] === 'catalog' && req.method === 'POST') {
      const fresh = Number((await readJson(req).catch(() => ({})))?.fresh) || 0;
      try {
        const catalog = await readDiscover({ fresh });
        return json(res, 200, { catalog: { read: catalog.read, incomplete: catalog.incomplete?.length ?? 0 } });
      } catch (e) {
        throw new HttpError(502, `Discover could not be read now: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    /* a skill of the project shown (`?project=`), or the library's, by its uid; HHAIStudio's own with `core` */
    const skillAt = async (/** @type {string} */ uid, { core = false } = {}) => {
      const id = url.searchParams.get('project');
      const project = id ? (await listProjects()).find((p) => p.id === id && !p.missing) : null;
      return [...(core ? coreSkills() : []), ...listSkills({ project: project?.path ?? null })].find((k) => k.uid === uid)
        ?? (core ? catalogSkills().find((k) => k.uid === uid) ?? null : null);
    };
    /* one of Discover's installed, at the commit it shows, or uninstalled to the trash (PUT { installed }); updated to
       Discover's commit (POST `update`), the old one to the trash */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'installed' && req.method === 'PUT') {
      const installed = (await readJson(req))?.installed;
      if (typeof installed !== 'boolean') throw new HttpError(400, 'installed: true or false');
      const uid = decodeURIComponent(parts[1]);
      if (installed) {
        try { await installSkill(uid); } catch (e) { throw new HttpError(/** @type {any} */ (e).status ?? 500, e instanceof Error ? e.message : String(e)); }
      } else if (!(await uninstallSkill(uid))) throw new HttpError(404, 'no such installed skill');
      return json(res, 200, { installed });
    }
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'update' && req.method === 'POST') {
      const uid = decodeURIComponent(parts[1]);
      if (!installedStanding().get(uid)?.update) throw new HttpError(404, 'no newer commit of that skill in Discover');
      const skill = await installSkill(uid);
      return json(res, 200, { version: skill.version ?? null });
    }
    /* one of the person's own skills, or a project's, moved to the trash (an official one is uninstalled instead) */
    if (parts[0] === 'skills' && parts.length === 2 && req.method === 'DELETE') {
      const skill = await skillAt(decodeURIComponent(parts[1]));
      if (!skill) throw new HttpError(404, 'no such skill');
      if (skill.source === 'official') throw new HttpError(400, 'An official skill is uninstalled, not removed.');
      if (skill.source === 'mine') await removeSkill(skill.uid);
      else await moveToTrash(skill.folder);
      return json(res, 200, {});
    }
    /* a skill turned on or off, by uid, for every project (PUT { on }) */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'on' && req.method === 'PUT') {
      const on = (await readJson(req))?.on;
      if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      if (!skill) throw new HttpError(404, 'no such skill');
      setSkillOn(skill.uid, on);
      return json(res, 200, { on });
    }
    /* Only the person's own skill can be changed; a project override must not edit a hidden personal skill. */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'cover' && (req.method === 'PUT' || req.method === 'DELETE')) {
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      if (!skill) throw new HttpError(404, 'no such skill');
      if (skill.source !== 'mine') throw new HttpError(403, 'Only your own skills can have their cover changed.');
      const cover = req.method === 'DELETE' ? null : (await readJson(req, 7 << 20))?.cover;
      try {
        const updated = setSkillCover(skill.uid, cover);
        return json(res, 200, { cover: updated?.cover ? `/api/skills/${encodeURIComponent(skill.uid)}/cover?v=${encodeURIComponent(updated.cover)}` : null });
      } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : String(e)); }
    }
    /* a skill's cover picture or preview video (its openfilm.json's `cover`, `preview`) */
    if (parts[0] === 'skills' && parts.length === 3 && (parts[2] === 'cover' || parts[2] === 'preview') && req.method === 'GET') {
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      const file = skill?.[parts[2]];
      return sendMedia(req, res, skill && file ? join(skill.folder, file) : null, { keep: true });
    }

    if (parts[0] !== 'projects') throw new HttpError(404, 'no such API');
    if (parts.length === 1) {
      if (req.method === 'GET') return json(res, 200, await projectsPayload());
      /* `create` false: only a folder holding a film opens (the editor asks before starting one in a folder) */
      if (req.method === 'POST') {
        const body = /** @type {{ path?: string, name?: string, create?: boolean, subtitleStyle?: unknown }} */ (await readJson(req));
        if (body.path) {
          const project = await openProject(body.path, { create: body.create !== false });
          /* the project's derived cache keeps to its 2 GB budget, after the answer: opening never waits on a disk tidy */
          setImmediate(() => { void sweepCache(project.path).catch(() => { /* next open tries again */ }); });
          return json(res, 200, { project: await seedProject(project) });
        }
        const project = await createProject(body.name);
        /* a new film starts in the subtitle look this person used last (Studio remembers it): written before its first
           version, so the project, its exports and Studio agree. An opened project keeps its own, or the default (#286). */
        if (body.subtitleStyle && typeof body.subtitleStyle === 'object') {
          await writeSubtitleStyle(project.path, body.subtitleStyle).catch(() => { /* the film still opens, in the default look */ });
        }
        return json(res, 200, { project: await seedProject(project) });
      }
    }
    /* a film from GitHub (fetch-repo.mjs): POST { url } `projects/fetch` starts it → { job }; GET `projects/fetch/:id`
       says how it goes (`project` once it is opened); DELETE stops it */
    if (parts[1] === 'fetch') {
      if (parts.length === 2 && req.method === 'POST') return json(res, 200, { job: fetches.start(/** @type {{ url?: string }} */ (await readJson(req)).url) });
      if (parts.length === 3 && req.method === 'GET') return json(res, 200, { job: fetches.get(parts[2]) });
      if (parts.length === 3 && req.method === 'DELETE') { fetches.cancel(parts[2]); return json(res, 200, {}); }
    }
    /* the Projects list's folders (projects.mjs): GET / POST { name, parentId? } `projects/folders`, PATCH { name } /
       DELETE `projects/folders/:id` (with the folders inside it; answers the ids of the projects that were in them), PUT { folderId }
       `projects/:id/folder` (null: no folder) */
    if (parts[1] === 'folders' && parts.length <= 3) {
      if (parts.length === 2 && req.method === 'GET') return json(res, 200, { folders: await listFolders() });
      if (parts.length === 2 && req.method === 'POST') {
        const { name, parentId } = /** @type {{ name?: string, parentId?: string | null }} */ (await readJson(req));
        return json(res, 200, { folder: await createFolder(name, parentId) });
      }
      if (parts.length === 3 && req.method === 'PATCH') {
        const body = /** @type {{ name?: string, parentId?: string | null }} */ (await readJson(req));
        /* { parentId }: moved into another folder (null: the top level); else { name }: renamed */
        if (Object.hasOwn(body ?? {}, 'parentId')) return json(res, 200, { folder: await moveFolder(parts[2], body.parentId || null) });
        return json(res, 200, { folder: await renameFolder(parts[2], body.name) });
      }
      if (parts.length === 3 && req.method === 'DELETE') return json(res, 200, { projects: await deleteFolder(parts[2]) });
    }
    if (parts.length === 3 && parts[2] === 'folder' && req.method === 'PUT') {
      const { folderId = null } = /** @type {{ folderId?: string | null }} */ (await readJson(req));
      return json(res, 200, { project: await moveProjectToFolder(parts[1], folderId || null) });
    }
    /* a project whose folder was moved: the folder it is in now (projects.mjs locateProject) */
    if (parts.length === 3 && parts[2] === 'locate' && req.method === 'POST') {
      const { path: folder } = /** @type {{ path?: string }} */ (await readJson(req));
      if (typeof folder !== 'string' || !isAbsolute(folder)) throw new HttpError(400, 'the folder\'s full path, please');
      return json(res, 200, { project: await locateProject(parts[1], folder) });
    }
    if (parts.length === 3 && parts[2] === 'duplicate' && req.method === 'POST') {
      const { name } = /** @type {{ name?: string }} */ (await readJson(req));
      const copy = await duplicateProject(parts[1], name, projectFiles?.freshCopy);
      return json(res, 200, { project: await seedProject(copy) });
    }
    const project = await projectById(parts[1]);
    const rest = parts.slice(2).join('/');
    if(rest==='timeline-recovery' && req.method==='GET') return json(res,200,{snapshot:await recoverTimeline(project.path)});
    if(rest==='timeline-recovery' && req.method==='POST'){
      const body=/** @type {any} */(await readJson(req));
      if(!body?.rev || !body?.saved || !(await recoverTimeline(project.path,body)))throw new HttpError(409,'Recovery point changed');
      watchers.emit(project.path,{type:'files'});
      return json(res,200,{ok:true});
    }
    /** A reference changes .film metadata, which the project file watcher skips. @template T @param {() => Promise<T>} work */
    const notifyReferences = async (work) => {
      const before = mediaReferences(project.path);
      try { return await work(); }
      finally { if (before !== mediaReferences(project.path)) watchers.emit(project.path, { type: 'files' }); }
    };
    if (rest === 'media-relink' && req.method === 'POST') {
      const body = /** @type {Record<string, any>} */ ((await readJson(req) ?? {}));
      const searchRoots = Array.isArray(body.searchRoots)
        ? body.searchRoots.filter((p) => typeof p === 'string' && isAbsolute(p) && existsSync(p)).map(String)
        : [];
      if (!searchRoots.length) throw new HttpError(400, '请提供至少一个素材现在所在的新文件夹（searchRoots），再自动重定位。', { code: 'bad-request' });
      const choices = body.choices && typeof body.choices === 'object' && !Array.isArray(body.choices) ? body.choices : {};
      return notifyReferences(() => relinkMissingMedia({ root: project.path, searchRoots, choices }));
    }
    /* Never enter or write into a project removed outside Studio, even if cache writers left its folder behind.
       `film`: false where film.html alone missing is no reason to refuse (the project itself, as its page opens) */
    const requireProject = ({ film = true } = {}) => {
      const missing = projectMissing(project.path);
      if (missing === 'folder' || (missing && film)) throw new HttpError(410, missing === 'film' ? 'This project’s film.html is missing.'
        : 'This project’s folder is not there any more: it was moved, renamed or deleted.', { code: missing === 'film' ? 'missing-film' : 'missing' });
    };
    /* film.html missing from a folder still there (an agent writing it again, or it lost): the project stays open, and
       says so; its version history is there to bring film.html back from; what writes the film waits for it */
    const filmOptional = (!rest && req.method === 'GET') || rest === 'opened' || parts[2] === 'history';
    if (!(!rest && req.method === 'DELETE')) {
      requireProject({ film: !filmOptional });
    }
    if (checkpoint && req.method !== 'GET' && /^(?:markers|mix|multicam|settings|subtitles|canvas|canvases|canvas-write)(?:\/|$)/.test(rest)) {
      const root = project.path;
      res.once('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) checkpoint(root);
      });
    }
    /* ── subtitles: the film's lines, the person's subtitle style, translation (see captions.mjs) ── */
    if (await captionRoutes(req, res, project.path, rest, { translate: (root) => subtitleTranslator(root, { askAgent }), transcribe: await subtitleTranscriber() })) return;
    /* caption tracks: a track's WebVTT file, read and written whole (caption-tracks.mjs) */
    if (await captionTrackRoutes(req, res, project.path, rest, url, { translate: (root) => subtitleTranslator(root, { askAgent }) })) return;
    /* ── end subtitles ── */
    /* the editor's settings of the project: its frame rate, its tracks' names (see project-settings.mjs) */
    if (await projectSettingsRoute(req, res, project.path, rest)) return;
    /* its markers (markers.mjs): Studio's own, beside film.html */
    if (await markersRoute(req, res, project.path, rest)) return;
    /* its multicam groups (multicam-groups.mjs): angles, sync and cuts, beside film.html */
    if (await multicamRoute(req, res, project.path, rest)) return;
    /* its mix chain (mix-chain.mjs): tracks, buses, master beside film.html */
    if (await mixChainRoute(req, res, project.path, rest)) return;
    /* its canvas (canvas.mjs): Studio's own board beside the edit */
    if (await canvasRoute(req, res, project.path, rest)) return;
    if (await canvasWriteRoute(req, res, rest, askAgent, project.path)) return;
    if (await canvasMadeRoute(req, res, project.path, rest, url)) return;
    if (await projectCharactersRoute(req, res, project.path, rest)) return;
    if (await projectTemplatesRoute(req, res, project.path, rest)) return;
    /* an example's canvas laid down on this one: its files copied into assets/examples/<id>/ (canvas-templates.mjs) */
    if (rest.startsWith('example-canvas/') && req.method === 'POST') {
      const id = decodeURIComponent(rest.slice('example-canvas/'.length));
      const folder = await exampleFolderHere(id);
      if (!existsSync(join(folder, CANVAS_FILE))) throw new HttpError(404, 'This example has no canvas.');
      return json(res, 200, await copyBoardInto(project.path, folder, await readCanvas(folder), `assets/examples/${id}`));
    }
    /* the page under a dip to white, kept once (transition-pages.mjs) */
    if (await transitionPageRoutes(req, res, project.path, rest)) return;
    if (!rest) {
      /* `folder`: the project's files on the film's origin, where the preview loads them */
      if (req.method === 'GET') {
        const film = await settleProjectFilm(project.path);
        requireProject({ film: false });
        /* opened: its card in the projects list gets a picture before the list first shows it */
        if (film.doc?.tracks.some((t) => t.clips.length)) warmFilmPoster(project.path, pages.folderUrl(project));
        /* `filmMissing`: read as an empty film, and said to be missing (see watch.mjs `film-missing`) */
        /* `outer`: a compound clip's film is in this project, which its editor goes back to (parts.mjs) */
        const outer = await outerProject(project.path);
        return json(res, 200, { project, folder: pages.folderUrl(project), ...film, ...(projectMissing(project.path) === 'film' ? { filmMissing: true } : {}), ...(outer ? { outer } : {}) });
      }
      if (req.method === 'PATCH') {
        const { name } = /** @type {{ name?: string }} */ (await readJson(req));
        if (agentIn(project.path)) throw new HttpError(409, 'An agent is running in this project: stop it first, then rename the project.', { code: 'agent-running' });
        if (exports.list(project.id).some((job) => job.status === 'waiting' || job.status === 'running')) {
          throw new HttpError(409, 'An export is queued or running in this project: wait for it to finish or stop it first, then rename the project.', { code: 'export-running' });
        }
        /* the app's agent between turns works in the folder, and Windows will not rename it under that: let go first */
        const renamed = await renameProject(project.id, String(name ?? ''), { release });
        if (renamed.path !== project.path || renamed.name !== project.name) {
          watchers.move(project.path, renamed.path);
          exportRoots.set(project.id, renamed.path);
          /* its address stays: the preview open on it keeps loading from the folder by its new name */
          pages.folderUrl(renamed);
          /* the pages showing it (renamed from another tab, or the projects list) take the new name */
          watchers.emit(renamed.path, { type: 'project', project: renamed });
          /* Reload changes waiting to settle when the old watcher closed. A blank revision also refreshes
             an unchanged film, but only for this project after an actual rename. */
          watchers.emit(renamed.path, { type: 'film', rev: '' });
          watchers.emit(renamed.path, { type: 'files' });
          watchers.emit(renamed.path, { type: 'history' });
        }
        return json(res, 200, { project: renamed });
      }
      /* the project is deleted: its folder goes to the Trash (pages showing it go back to the list) */
      if (req.method === 'DELETE') {
        /* its files are being written, and its chat is mid-turn: stopped first, by the person */
        if (agentIn(project.path)) throw new HttpError(409, 'An agent is running in this project: stop it first, then delete the project.', { code: 'agent-running' });
        await deleteProject(project.id);
        /* every page showing it leaves it (with tabs, its tab closes) */
        watchers.emit(project.path, { type: 'gone' });
        return json(res, 200, {});
      }
    }
    /* an editor page shows it: the person opened it, so it is the one `openfilm open` alone comes back to */
    if (rest === 'opened' && req.method === 'POST') return json(res, 200, { project: await markOpened(project.id) });
    /* the fonts its pages declare with @font-face, and with `page` (a project path) the families that page can draw with
       and names (project-fonts.mjs): the font menu's "In this project" */
    if (rest === 'fonts' && req.method === 'GET') {
      const page = url.searchParams.get('page');
      return json(res, 200, await projectFonts(project.path, page ? resolveIn('', page) : null));
    }
    /* a font file the person adds for the lines of words (`?name=` its file's name, the body the file): put in the text
       component's folder in the project (brought in first when it is not there), declared in its fonts/own.css, which
       its page loads; so it goes with the project. → { family, path } */
    if (rest === 'fonts' && req.method === 'POST') {
      const name = basename(url.searchParams.get('name') ?? '');
      if (!isFontFile(name)) throw new HttpError(400, 'a font file, please (.ttf, .otf, .woff or .woff2)');
      const taken = /** @type {{ path?: string, clip?: { src: string } }} */ (await takeSaved(project.path, `${BUILT_IN}/${TEXT_COMPONENT}`));
      const folder = dirname(taken.clip?.src ?? taken.path ?? '');
      const { path } = await importFile(project.path, `${folder}/fonts/${name}`, req);
      const family = await addTextFont(project.path, `${folder}/${TEXT_OWN_FONTS}`, path);
      return json(res, 200, { family, path });
    }
    /* ── version history (history.mjs) ──
         GET    history[?limit=n]                → { status, versions, more }: the version checked out and the changes
                                                   against it, and the versions, newest first, with their parents
         GET    history/versions/:commit         → { files }: what that version changed
         GET    history/versions/:commit/preview → { folder, doc, missing }: a read-only copy on the film origin
         POST   history/save      { message? }   commit the changes as a version
         POST   history/discard                  the folder as the version checked out holds it
         POST   history/checkout  { commit, discard? }   check out a version (no version is made)
         POST   history/film      { commit }     film.html missing: only film.html put back as that version has it
         POST   history/copy      { commit, name } a new project holding that version → { project, missing }
       Every change tells the project's pages ({ type: 'history' }; `moved`: the folder's files changed, so Studio's
       state of the film is read again). While one runs, they hear how far it is ({ type: 'history-progress', op,
       phase, done, total }). */
    if (parts[2] === 'history') {
      const history = parts.slice(3);
      /** @param {string} op */
      const onProgress = (op) => (/** @type {{ phase: string, done: number, total: number }} */ p) => watchers.emit(project.path, { type: 'history-progress', op, ...p });
      if (!history.length && req.method === 'GET') {
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 1000);
        const [state, { versions, more, deletedCount }] = await Promise.all([historyStatus(project.path, { onProgress: onProgress('load') }), log(project.path, { limit, deleted: url.searchParams.get('deleted') === '1', includeDeletedCount: true })]);
        return json(res, 200, { status: state, versions, more, deletedCount });
      }
      if (history[0] === 'versions' && history.length === 2 && req.method === 'GET') return json(res, 200, { files: await versionFilesChanged(project.path, history[1]) });
      if (history[0] === 'versions' && history.length === 3 && history[2] === 'preview' && req.method === 'GET') {
        const snapshot = await historyPreviews.get(project.path, history[1]);
        const film = await readProjectFilm(snapshot.path);
        return json(res, 200, {
          folder: pages.folderUrl({ id: `${project.id}/history/${history[1]}`, path: snapshot.path }),
          doc: film.doc, missing: snapshot.missing,
        });
      }
      if (history[0] === 'save' && req.method === 'POST') {
        const { message } = /** @type {{ message?: string }} */ (await readJson(req));
        /* a write of the agent's not merged yet is merged first, so the version has the person's edits */
        await settleProjectFilm(project.path);
        await personEdits.settleFiles(project.path);
        const sha = await saveVersion(project.path, { message: String(message ?? ''), onProgress: onProgress('save') });
        historyChanged(project.path);
        return json(res, 200, { commit: sha });
      }
      if ((history[0] === 'delete' || history[0] === 'recover') && history.length === 1 && req.method === 'POST') {
        const { commits } = /** @type {{ commits?: unknown }} */ (await readJson(req));
        const done = history[0] === 'delete' ? await deleteVersions(project.path, commits) : await recoverVersions(project.path, commits);
        if (history[0] === 'delete') await historyPreviews.invalidate(project.path, done.commits);
        historyChanged(project.path);
        return json(res, 200, done);
      }
      if (history[0] === 'discard' && req.method === 'POST') {
        /* the folder goes back as a version had it: the person's edits before are not kept over it */
        personEdits.filmReplaced(project.path);
        const done = await discardChanges(project.path, { onProgress: onProgress('discard') });
        historyChanged(project.path, { moved: true });
        return json(res, 200, { ...done, ...(await readProjectFilm(project.path)) });
      }
      if (history[0] === 'checkout' && req.method === 'POST') {
        const { commit: target, discard } = /** @type {{ commit?: string, discard?: boolean }} */ (await readJson(req));
        personEdits.filmReplaced(project.path);
        const done = await checkoutVersion(project.path, String(target ?? ''), { discard: discard === true, onProgress: onProgress('checkout') });
        historyChanged(project.path, { moved: true });
        /* `missing`: media of that version history no longer has (left as it is in the folder); `kept`: files the
           trash would not take (left where they are, the version checked out around them) */
        return json(res, 200, { ...done, ...(await readProjectFilm(project.path)) });
      }
      if (history[0] === 'film' && history.length === 1 && req.method === 'POST') {
        const { commit: target } = /** @type {{ commit?: string }} */ (await readJson(req));
        personEdits.filmReplaced(project.path);
        const done = await restoreFilm(project.path, String(target ?? ''), { onProgress: onProgress('restore') });
        historyChanged(project.path, { moved: true });
        return json(res, 200, { ...done, ...(await readProjectFilm(project.path)) });
      }
      if (history[0] === 'put-back' && req.method === 'POST' && (history.length === 1 || (history.length === 2 && history[1] === 'done'))) {
        /* The desktop app restores a turn's files: before, nothing of the person's is merged over them; after,
           every open board reads its restored document, including when the turn changed no film.html. */
        if (history.length === 1) personEdits.filmReplaced(project.path);
        else watchers.emit(project.path, { type: 'canvas', reset: true });
        return json(res, 200, {});
      }
      if (history[0] === 'copy' && req.method === 'POST') {
        const { commit: target, name } = /** @type {{ commit?: string, name?: string }} */ (await readJson(req));
        const copy = await createProject(String(name ?? '').trim() || `${project.name} copy`);
        const { missing } = await copyVersion(project.path, String(target ?? ''), copy.path, { onProgress: onProgress('copy') });
        return json(res, 200, { project: await seedProject(copy), missing });
      }
      throw new HttpError(404, 'no such history action');
    }
    /* the chat's next message: the note for its agent (`agent`: app:<conversation>), as `GET /api/kept` gives one */
    if (rest === 'kept' && req.method === 'GET') {
      return json(res, 200, personEdits.noteFor(project.path, (url.searchParams.get('agent') || 'app:unknown').slice(0, 200)) ?? { line: null });
    }
    if (rest === 'edit' && req.method === 'POST') {
      const { base = null, ops, undo, strictBase } = /** @type {{ base?: string | null, ops?: import('./film.mjs').Op[], undo?: boolean, strictBase?: boolean }} */ (await readJson(req));
      try {
        return json(res, 200, await editProjectFilm(project.path, base, ops ?? [], { undo: undo === true, strictBase: strictBase === true }));
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        /* the person's view is out of date or the edit cannot be: send the film as it is now with the reason */
        const now = await readProjectFilm(project.path);
        throw new HttpError(e.kind === 'conflict' ? 409 : 422, e.message, { rev: now.rev, doc: now.doc });
      }
    }
    /* a compound clip's film: written in a folder of its own under parts/ as it is made, read as it is taken apart
       (parts.mjs, compound.mjs); the film itself changes by an edit, as any */
    if (rest === 'films' && req.method === 'POST') {
      const { name, film } = /** @type {{ name?: string, film?: import('./ops.mjs').FilmValue }} */ (await readJson(req));
      if (!film || !Array.isArray(film.tracks)) throw new HttpError(400, 'a film is needed');
      try {
        return json(res, 200, { folder: await writePartFilm(project.path, String(name ?? 'compound'), film) });
      } catch (e) {
        throw new HttpError(422, e instanceof Error ? e.message : String(e));
      }
    }
    /* a compound clip's film opened to edit: a project of its own, served from this one's folder (pages.mjs) */
    if (rest === 'films/open' && req.method === 'POST') {
      const { folder } = /** @type {{ folder?: string }} */ (await readJson(req));
      try { await readPartFilm(project.path, String(folder ?? '')); } catch (e) { throw new HttpError(404, e instanceof Error ? e.message : String(e)); }
      return json(res, 200, { project: await openProject(join(project.path, String(folder)), { create: false }) });
    }
    if (rest === 'films' && req.method === 'GET') {
      try {
        return json(res, 200, { film: await readPartFilm(project.path, url.searchParams.get('folder') ?? '') });
      } catch (e) {
        throw new HttpError(404, e instanceof Error ? e.message : String(e));
      }
    }
    /* a video's sound, made a file of its own beside it (files.mjs extractAudio) */
    if (rest === 'files/audio' && req.method === 'POST') {
      const { path: from } = /** @type {{ path?: string }} */ (await readJson(req));
      return json(res, 200, { path: await extractAudio(project.path, String(from ?? '')) });
    }
    /* files or folders of this computer copied in (cloned where the disk can) or linked (files.mjs bringIn): the paths
       given (the desktop app knows a dropped file's), else the person's pick in the system's dialog. { landed } */
    if (rest === 'files/bring' && req.method === 'POST') {
      const { into, mode, paths, folder, title } = /** @type {{ into?: unknown, mode?: unknown, paths?: unknown, folder?: unknown, title?: unknown }} */ (await readJson(req));
      const how = mode === 'link' ? 'link' : 'copy';
      const ask = { title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose', at: null };
      const picked = Array.isArray(paths) ? paths.map(String)
        : await (folder === true ? pickFolder(ask).then((p) => (p ? [p] : [])) : pickFiles(ask)).catch((e) => { throw new HttpError(501, String(e?.message ?? e)); });
      return json(res, 200, { landed: await notifyReferences(() => bringIn(project.path, String(into ?? 'assets'), picked, how)) });
    }
    /* a link pointed somewhere else (files.mjs relink): the path given, else the person's pick. { path } (null: cancelled) */
    if (rest === 'files/relink' && req.method === 'POST') {
      const { path: rel, to, folder, title } = /** @type {{ path?: unknown, to?: unknown, folder?: unknown, title?: unknown }} */ (await readJson(req));
      const ask = { title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose', at: null };
      const where = typeof to === 'string' ? to
        : await (folder === true ? pickFolder(ask) : pickFiles(ask).then((p) => p[0] ?? null)).catch((e) => { throw new HttpError(501, String(e?.message ?? e)); });
      return json(res, 200, { path: where ? await notifyReferences(() => relink(project.path, String(rel ?? ''), where)) : null });
    }
    /* the proxies the preview plays heavy footage from (proxies.mjs), asked for when not made yet: each heavy video's
       state (off: none), and each one's the editor's browser does not decode (`undecoded`, which it tells by `checks`)
       on or off */
    if (rest === 'proxies' && req.method === 'POST') {
      const { proxies } = readPrefs();
      const { undecoded } = /** @type {{ undecoded?: unknown }} */ (await readJson(req));
      const videos = (await listFiles(project.path)).files.filter((f) => f.kind === 'video').map((f) => f.path);
      const told = Array.isArray(undecoded) ? undecoded.filter((rel) => typeof rel === 'string' && videos.includes(rel)) : [];
      /* the preview's budget decides the proxy height (src/preview-budget.mjs): tight, it is the lighter 540p one */
      const { preview } = await performanceReport();
      const height = preview.plan?.proxiesHeight ?? proxies.height;
      const states = await ensureProxies(project.path, videos, height, { on: proxies.on, undecoded: told });
      return json(res, 200, { on: proxies.on, height, degraded: Boolean(preview.plan), states, checks: await playChecks(project.path, videos) });
    }
    /* renders of the stretches the preview played late (preview-cache.mjs), asked for when not made yet: each one's
       name and state, at the proxies' size */
    if (rest === 'preview-cache' && (req.method === 'POST' || req.method === 'GET')) {
      /* GET: the stretches known to play late (from an earlier session) and theirs */
      const { ranges, fps } = /** @type {{ ranges?: unknown, fps?: unknown }} */ (req.method === 'GET'
        ? { ranges: knownLate(project.path), fps: url.searchParams.get('fps') }
        : await readJson(req));
      const rate = Number(fps);
      const list = Array.isArray(ranges) ? ranges.filter((r) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite) && r[1] > r[0] && r[0] >= 0).slice(0, 50) : [];
      if (!(rate > 0 && rate <= 240)) throw new HttpError(400, 'fps: a frame rate');
      const { proxies } = readPrefs();
      /* the same height the proxies are made at (a tight budget: 540p), so a rendered stretch matches the proxy it stands in for */
      const height = effectiveProxyHeight(proxies);
      return json(res, 200, { late: list, ranges: list.length ? ensurePreviews(project.path, /** @type {[number, number][]} */ (list), rate, height) : [] });
    }
    /* what a link leads to copied into the project in its place (files.mjs collect) */
    if (rest === 'files/collect' && req.method === 'POST') {
      const { path: rel } = /** @type {{ path?: unknown }} */ (await readJson(req));
      return json(res, 200, { path: await notifyReferences(() => collect(project.path, String(rel ?? ''))) });
    }
    /* a video's frame made a still beside it (files.mjs freezeFrame): the timeline's freeze frame */
    if (rest === 'files/still' && req.method === 'POST') {
      const { path: from, ms } = /** @type {{ path?: string, ms?: number }} */ (await readJson(req));
      return json(res, 200, { path: await freezeFrame(project.path, String(from ?? ''), Number(ms)) });
    }
    if (rest === 'files') {
      const at = url.searchParams.get('path') ?? '';
      if (req.method === 'GET') {
        /* a compound clip's film uses the media of the project it is in: that one's, named from its folder */
        const outer = compoundOuter(project.path);
        if (outer === resolve(project.path)) return json(res, 200, await listFiles(project.path));
        return json(res, 200, filesFrom(await listFiles(outer), relative(outer, resolve(project.path)).split(sep).join('/')));
      }
      /* the body is the file itself, streamed to disk: an import of any size */
      if (req.method === 'PUT') {
        const { path: landed } = await importFile(project.path, at, req);
        /* a picture, video or sound that cannot be read (a broken or mislabelled file) is kept, and said: it would
           only fail later, as a blank tile or a clip that never plays. Read as the kind its ending says: a picture
           or a video with no picture in it (a size of 0), a sound with no sound */
        const kind = isPage(landed) ? null : clipKind(landed);
        const unreadable = kind
          ? await probe(project.path, landed).then(
            (/** @type {{ width?: number, height?: number, audio?: boolean }} */ facts) => (kind === 'sound'
              ? (facts.audio ? null : 'there is no sound in it')
              : (Number(facts.width) > 0 && Number(facts.height) > 0 ? null : 'there is no picture in it')),
            (e) => (e instanceof MediaError && e.status !== 501 ? e.message : null))
          : null;
        return json(res, 200, { path: landed, ...(unreadable ? { unreadable } : {}) });
      }
      if (req.method === 'PATCH') {
        const { from, to, check } = /** @type {{ from?: string, to?: string, check?: boolean }} */ (await readJson(req));
        /* `check`: what the move could not keep true (paths a page makes while it runs), nothing moved */
        if (check === true) return json(res, 200, { unseen: await moveCheck(project.path, String(from ?? ''), String(to ?? '')) });
        return json(res, 200, await notifyReferences(() => moveFile(project.path, String(from ?? ''), String(to ?? ''))));
      }
      if (req.method === 'DELETE') {
        await notifyReferences(() => trashFile(project.path, at));
        return json(res, 200, {});
      }
    }
    /* clips, groups of clips and files of this project put in Saved (saved.mjs), each bundle with its picture; and a
       thing of Saved taken into this project (a file imported, a bundle's files copied in) */
    if (rest === 'saved' && req.method === 'POST') {
      const body = /** @type {{ clips?: unknown, groups?: unknown, files?: unknown, into?: unknown }} */ (await readJson(req) ?? {});
      const asked = (/** @type {unknown} */ list) => (Array.isArray(list) ? list.filter((x) => x && typeof x === 'object').slice(0, 50) : []);
      const into = typeof body.into === 'string' ? body.into : undefined;
      const base = pages.folderUrl(project);
      const paths = await savedCall(async () => {
        const out = [];
        for (const c of /** @type {{ id?: unknown, name?: string, durationMs?: number, w?: number, h?: number }[]} */ (asked(body.clips))) {
          const ms = typeof c.durationMs === 'number' && c.durationMs > 0 ? c.durationMs : 0;
          out.push(await saveClip(project.path, String(c.id ?? ''), { ...c, into, poster: (clip) => clipPoster(project.path, base, clip, ms) }));
        }
        for (const g of /** @type {{ ids?: unknown, name?: string, durationMs?: number, w?: number, h?: number }[]} */ (asked(body.groups))) {
          const ids = Array.isArray(g.ids) ? g.ids.filter((id) => typeof id === 'string').slice(0, 200) : [];
          out.push(await saveGroup(project.path, ids, { ...g, into, poster: (clip) => clipPoster(project.path, base, clip, 0) }));
        }
        for (const f of /** @type {{ path?: unknown, name?: string, durationMs?: number, w?: number, h?: number }[]} */ (asked(body.files))) {
          const file = String(f.path ?? '');
          out.push(await saveFile(project.path, file, { ...f, into, poster: () => clipPoster(project.path, base, { src: file }, typeof f.durationMs === 'number' ? f.durationMs : 0) }));
        }
        return out;
      });
      return json(res, 200, { paths });
    }
    if (rest === 'saved/take' && req.method === 'POST') {
      const { path: from } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
      return json(res, 200, await savedCall(() => takeSaved(project.path, from)));
    }
    /* a page as text, read and written by what Studio writes into a page (layers pasted, page-text.mjs) */
    if (rest === 'page' && req.method === 'GET') return json(res, 200, await readPage(project.path, url.searchParams.get('path')));
    if (rest === 'page' && req.method === 'PUT') {
      const { path: at, text, expect, undo } = /** @type {{ path?: unknown, text?: unknown, expect?: unknown, undo?: unknown }} */ (await readJson(req) ?? {});
      if (text !== null && typeof text !== 'string') throw new HttpError(400, 'the page\'s text, please');
      return json(res, 200, await writePage(project.path, at, text, typeof expect === 'string' ? expect : null, { undo: undo === true }));
    }
    /* a clip of another project brought into this one, with the files it needs (layers pasted from there) */
    if (rest === 'bring' && req.method === 'POST') {
      const { from, clip } = /** @type {{ from?: unknown, clip?: any }} */ (await readJson(req) ?? {});
      const source = typeof from === 'string' ? await projectById(from).catch(() => null) : null;
      if (!source || source.missing) throw new HttpError(404, 'The project it was copied from is not there any more.');
      return json(res, 200, await savedCall(() => bringClip(project.path, source.path, clip, source.name)));
    }
    /* what Studio works out from a media file: its length and size, a poster, a frame, a waveform (see derived.mjs) */
    if (rest === 'media' && req.method === 'GET') {
      const at = url.searchParams.get('path') ?? '';
      const what = url.searchParams.get('what');
      /* the page asking goes away (its tab closed, or the timeline moved past this picture): what is drawn for it is
         let go rather than holding the frame queue behind a page nobody shows any more */
      const gone = new AbortController();
      res.on('close', () => { if (!res.writableEnded) gone.abort(); });
      /* a web page says its own length and size (none: it has no end) */
      if (what === 'probe' && isPage(at)) {
        return json(res, 200, await pageFacts(project.path, pages.folderUrl(project), at).catch((e) => {
          throw new HttpError(e instanceof PageFrameError ? 404 : 422, String(e?.message ?? e));
        }));
      }
      if (what === 'probe') return json(res, 200, await probe(project.path, at));
      if (what === 'wave' && compoundFolder(at)) {
        const base = pages.folderUrl(project);
        const root = compoundOuter(project.path);
        const outer = new URL(pages.folderUrl({ id: project.id, path: root }));
        const { duration, sounds } = await compoundSound(project.path, base, at, url.searchParams.get('v') ?? '').catch((e) => {
          throw new HttpError(e instanceof PageFrameError ? 404 : 422, String(e?.message ?? e));
        });
        if (duration == null) return json(res, 200, { duration: 0, peaks: [] });
        // The preview names sounds on its own origin. Resolve only files that origin serves for this project.
        const local = sounds.flatMap((sound) => {
          const source = new URL(sound.src, base);
          if (source.origin !== outer.origin || !source.pathname.startsWith(outer.pathname)) return [];
          const path = source.pathname.slice(outer.pathname.length);
          return path && servable(root, decodeURIComponent(path)) ? [{ ...sound, src: `/${path}` }] : [];
        });
        return json(res, 200, await mixedWaveform(root, local, duration));
      }
      if (what === 'wave') return json(res, 200, await waveform(project.path, at));
      /* 示波器：只读一帧的 RGBA，按 Rec.709/HLG/PQ 与 full/video 分析；片段的 CSS 调色由浏览器按同一份 CSS 画进这一帧 */
      if (what === 'scopes') {
        if (isPage(at)) throw new HttpError(422, 'scopes: a media file, not a page');
        /** @param {string} key @param {number} fallback @param {number} lo @param {number} hi */
        const num = (key, fallback, lo, hi) => {
          const raw = url.searchParams.get(key);
          if (raw == null || raw === '') return fallback;
          const n = Number(raw);
          return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
        };
        const space = url.searchParams.get('colorSpace');
        const range = url.searchParams.get('range');
        return json(res, 200, await scopesOf(project.path, at, {
          ms: num('ms', 0, 0, 86_400_000),
          width: num('w', 480, 96, 640),
          colorSpace: space && SCOPE_SPACES.includes(space) ? space : 'rec709',
          inputRange: range && SCOPE_RANGES.includes(range) ? range : 'full',
          playing: url.searchParams.get('playing') === '1',
          style: url.searchParams.get('style'),
        }));
      }
      /* the loudness of a part of its sound (`from`, `to`: its own seconds): what "Normalize loudness" sets volumes by */
      if (what === 'loudness') {
        const to = url.searchParams.get('to');
        return json(res, 200, await loudness(project.path, at, Number(url.searchParams.get('from') ?? 0), to == null ? undefined : Number(to)));
      }
      /* a web page has no file to cut a frame from: it is drawn, as an export draws it (pageframes.mjs); a page clip's
         frame (`clip`, its id) with the person's changes in it, as the film shows them */
      const clipId = what === 'frame' ? url.searchParams.get('clip') : null;
      const look = clipId && isPage(at) ? await pageClipLook(project.path, clipId) : null;
      /* a page's poster is drawn clear (what it leaves unpainted transparent), a frame on the timeline on black */
      const page = isPage(at) && (what === 'poster' || what === 'frame')
        ? () => pageFrame(project.path, pages.folderUrl(project), at, what === 'poster' ? -1 : Number(url.searchParams.get('ms')), what === 'poster' ? 480 : Number(url.searchParams.get('w')), look?.overrides ?? null, look?.size ?? null, what === 'poster', { signal: gone.signal }).catch((e) => {
          if (e instanceof PageFrameAborted) throw e;
          throw new HttpError(e instanceof PageFrameError ? 404 : 422, String(e?.message ?? e));
        })
        : null;
      const jpeg = page ? await page()
        : what === 'poster' ? await poster(project.path, at)
        : what === 'frame' ? await frame(project.path, at, Number(url.searchParams.get('ms')), Number(url.searchParams.get('w')))
        : null;
      if (!jpeg) throw new HttpError(400, 'what: probe, poster, frame, wave or loudness');
      /* a media file's frame: the address names the file's version (the page adds its mtime), so the browser keeps
         it. A page's: it changes with any file the page loads, which the address cannot say, so it is asked again
         each time, an unchanged one answered in a word (304) */
      if (page) {
        const tag = `"${createHash('sha1').update(jpeg).digest('hex').slice(0, 16)}"`;
        if (req.headers['if-none-match'] === tag) { res.writeHead(304, { etag: tag, 'cache-control': 'private, no-cache' }); return res.end(); }
        res.writeHead(200, { 'content-type': pictureType(jpeg), 'cache-control': 'private, no-cache', etag: tag, 'content-length': jpeg.length });
        return res.end(jpeg);
      }
      res.writeHead(200, { 'content-type': pictureType(jpeg), 'cache-control': 'private, max-age=86400', 'content-length': jpeg.length });
      return res.end(jpeg);
    }
    /* exports (what one asks: see exports.mjs). GET also says where they go by default, what this machine encodes and
       how many subtitle cues the film has (the subtitle choices need some), and how big the project and its parts are */
    if (rest === 'exports') {
      if (req.method === 'GET') {
        return json(res, 200, { exports: exports.list(project.id), folder: projectExportsFolder(project.path), can: await exportCapabilities(), drafts: draftApps(), subtitles: await exports.subtitles(project.path), captionTracks: await exports.captionTracks(project.path), project: await projectSizes(project.path) });
      }
      if (req.method === 'POST') {
        exportRoots.set(project.id, project.path);
        const body = /** @type {any} */ (await readJson(req));
        if (typeof body?.retryId === 'string') return json(res,200,{export:exports.retry(project,body.retryId)});
        if (typeof body?.pauseWaiting === 'boolean') return json(res,200,{exports:exports.holdQueue(project,body.pauseWaiting)});
        if (typeof body?.pauseRender === 'string') return json(res,200,{exports:exports.pauseRender(project,body.pauseRender)});
        if (Array.isArray(body?.retryInterrupted)) return json(res,200,{exports:exports.retryInterrupted(project,body.retryInterrupted)});
        const blur = (await readProjectSettings(project.path)).motionBlur;
        const withSampling = (/** @type {any} */ ask) => blur?.enabled && ask?.kind === 'video' && !ask.clip && ask.samples === undefined
          ? { ...ask, samples: blur.samples, shutter: ask.shutter ?? blur.shutter }
          : ask;
        /* several at once: `{ jobs: [ask…], folder? }` → `{ exports }`; one: the ask itself → `{ export }` */
        if (body && typeof body === 'object' && 'jobs' in body) {
          const request = Array.isArray(body.jobs) ? { ...body, jobs: body.jobs.map(withSampling) } : body;
          return json(res, 200, { exports: exports.startAll(project, request) });
        }
        return json(res, 200, { export: exports.start(project, withSampling(body)) });
      }
    }
    if (parts[2] === 'exports' && parts[3] && req.method === 'DELETE') {
      if (exports.list(project.id).some((j) => j.id === parts[3])) exports.cancel(parts[3]);
      return json(res, 200, {});
    }
    /* a finished export, shown where it is on the person's computer, or opened in its app */
    if (parts[2] === 'exports' && parts[3] && (parts[4] === 'reveal' || parts[4] === 'open') && req.method === 'POST') {
      const job = exports.list(project.id).find((j) => j.id === parts[3]);
      const file = job?.outputs[0];
      if (!file || !existsSync(file)) throw new HttpError(404, 'that export is not there any more');
      if (parts[4] === 'reveal') reveal(file);
      else openFile(file);
      return json(res, 200, {});
    }
    /* the project's own cover (cover.mjs): PUT a picture's bytes; POST `{ path }`, a picture of the project, or `{ ms }`,
       the film at that moment; DELETE, none of its own (the film's poster again). Answers when it was set (null: none) */
    if (rest === 'cover') {
      const set = (/** @type {{ at: number } | null} */ cover) => json(res, 200, { cover: cover?.at ?? null });
      try {
        if (req.method === 'PUT') return set(await setCover(project.path, await readCoverBody(req)));
        if (req.method === 'POST') {
          const { path: rel, ms } = /** @type {{ path?: unknown, ms?: unknown }} */ (await readJson(req));
          if (typeof rel === 'string' && rel) return set(await setCoverFromFile(project.path, readable(project.path, rel)));
          if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) {
            const jpeg = await pageFrame(project.path, pages.folderUrl(project), FILM_PAGE, ms, COVER_FRAME_W).catch((e) => {
              throw new HttpError(e instanceof PageFrameError ? 404 : 422, String(e?.message ?? e));
            });
            if (!jpeg) throw new HttpError(422, 'the film\'s frame could not be drawn');
            return set(await setCover(project.path, jpeg));
          }
          throw new HttpError(400, 'a picture of the project (path) or a moment of the film (ms)');
        }
        if (req.method === 'DELETE') {
          await clearCover(project.path);
          return set(null);
        }
      } catch (e) {
        if (e instanceof CoverError) throw new HttpError(e.status, e.message);
        throw e;
      }
    }
    /* the project's card in the projects list: its own cover, else the film's middle frame */
    if (rest === 'poster' && req.method === 'GET') {
      const cover = await readCover(project.path);
      if (cover) {
        const picture = await readFile(cover.path);
        res.writeHead(200, { 'content-type': cover.type, 'cache-control': 'private, max-age=60', 'content-length': picture.length });
        return res.end(picture);
      }
      /* a film with nothing in it yet has no picture to show, and never will while it stays empty: 204 (no content)
         rather than 404 — the card shows its own face, and a browser writes a red "Failed to load resource" into the
         console for every 404 an `<img>` or a fetch gets, one per card on each load of the list (42 here) */
      const { doc } = await readProjectFilm(project.path);
      if (!doc?.tracks.some((t) => t.clips.length)) {
        res.writeHead(204, { 'cache-control': 'private, max-age=600' });
        return res.end();
      }
      /* a card (`warm=0`) reads a poster drawn already and draws nothing: the list asks for every project at once,
         and drawing a film holds the editor's own requests behind it */
      const jpeg = await filmPoster(project.path, pages.folderUrl(project), { draw: url.searchParams.get('warm') !== '0' }).catch((e) => {
        throw new HttpError(e instanceof PageFrameError ? 404 : 422, String(e?.message ?? e));
      });
      if (!jpeg) {
        /* a card: nothing drawn yet and nothing being drawn here; the film's first poster comes after it is opened.
           202 (accepted, not here yet) rather than 404: the card does ask again, and a 404 would put a red line in the
           console for every project the list shows before it was ever opened */
        if (url.searchParams.get('warm') === '0') {
          res.writeHead(202, { 'cache-control': 'no-store', 'content-type': 'application/json' });
          return res.end(JSON.stringify({ error: 'the film\'s poster has not been drawn yet', code: 'not-drawn' }));
        }
        /* its first one is still being drawn: the card asks again in a while, rather than hold a connection meanwhile */
        res.writeHead(503, { 'retry-after': '5', 'cache-control': 'no-store', 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'the film\'s poster is being drawn; ask again in a few seconds', code: 'drawing' }));
      }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=60', 'content-length': jpeg.length });
      return res.end(jpeg);
    }
    /* a file or folder of the project, shown where it is on the person's computer */
    if (rest === 'reveal' && req.method === 'POST') {
      const { path: rel, original } = /** @type {{ path?: string, original?: boolean }} */ (await readJson(req));
      /* no path: the project's own folder; `original`: where a linked file is kept */
      const abs = !rel ? project.path : original === true ? realpathSync(readable(project.path, String(rel))) : readable(project.path, String(rel));
      if (!existsSync(abs)) throw new HttpError(404, 'that is not there any more');
      reveal(abs);
      return json(res, 200, {});
    }
    if (rest === 'folders' && req.method === 'POST') {
      const { path: folder } = /** @type {{ path?: string }} */ (await readJson(req));
      return json(res, 200, { path: await makeFolder(project.path, String(folder ?? '')) });
    }
    throw new HttpError(404, 'no such API');
  }

  const editor = createServer((req, res) => {
    if (!ownHost(req, /** @type {import('node:net').AddressInfo} */ (editor.address()).port)) { json(res, 403, { error: 'not this address' }); return; }
    route(req, res).catch((/** @type {unknown} */ e) => {
      /* the page that asked went away (its tab closed, or scrolled on): nothing to answer, and nothing wrong */
      if (e instanceof PageFrameAborted) { if (!res.headersSent) res.end(); return; }
      const status = e instanceof HttpError || e instanceof ProjectError || e instanceof FileError || e instanceof HistoryError || e instanceof MediaError || e instanceof ExportError
        || e instanceof FetchError || e instanceof BrowseError ? e.status : 500;
      if (status === 500) console.error(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: e instanceof Error ? e.message : String(e), ...(e instanceof HttpError ? e.extra : {}),
        ...((e instanceof ProjectError || e instanceof FetchError || e instanceof BrowseError) && e.code ? { code: e.code } : {}),
        /* why the disk refused, where, and what can be done (E1: the Projects dialog says each in the person's language) */
        ...(e instanceof ProjectError && e.reason ? { reason: e.reason, ...(e.path ? { path: e.path } : {}), ...(e.hint ? { hint: e.hint } : {}) } : {}),
        ...(e instanceof HistoryError && e.code ? { code: e.code } : {}) });
    });
  });
  /* the streams: the key, as for the API, and only from the editor's own origin (another site's page could otherwise
     listen with the person's cookie) */
  /** the streams' sockets: not the server's connections once upgraded, so closing Studio ends them itself */
  /** @type {Set<import('node:stream').Duplex>} */
  const streamSockets = new Set();
  editor.on('upgrade', (req, socket) => {
    streamSockets.add(socket);
    socket.once('close', () => streamSockets.delete(socket));
    /* an upgraded socket is no longer the server's to watch: a page gone mid-request (a reset, a write after it left)
       would otherwise be an error no one hears, which ends Studio. That connection only is dropped */
    socket.on('error', () => socket.destroy());
    const refuse = (/** @type {string} */ status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (!ownHost(req, /** @type {import('node:net').AddressInfo} */ (editor.address()).port)) return refuse('403 Forbidden');
    void (async () => {
      const path = new URL(req.url ?? '/', origin).pathname;
      const keyed = sameKey(/** @type {string | undefined} */ (req.headers['x-studio-key'])) || (sameKey(cookieKey(req)) && req.headers.origin === origin);
      if (!keyed) return refuse('401 Unauthorized');
      const parts = path.split('/').slice(1).map(decodeURIComponent);
      /** @type {() => void} */
      let stop = () => {};
      if (path === '/api/events') {
        /* in sight or not, as the page says when it connects and whenever that changes */
        const page = { visible: new URL(req.url ?? '/', origin).searchParams.get('visible') !== '0' };
        const send = acceptWebSocket(req, socket, () => stop(), (text) => {
          try { const said = JSON.parse(text); if (typeof said?.visible === 'boolean') page.visible = said.visible; } catch { /* not ours */ }
        });
        if (send) stop = editorStream(send, page);
        return;
      }
      if (parts.length === 4 && parts[0] === 'api' && parts[1] === 'projects' && parts[3] === 'events') {
        const project = await projectById(parts[2]).catch(() => null);
        if (!project || (project.missing && project.missingReason !== 'film')) return refuse('404 Not Found');
        const send = acceptWebSocket(req, socket, () => stop());
        if (send) stop = projectStream(project, send);
        return;
      }
      refuse('404 Not Found');
    })().catch(() => refuse('500 Internal Server Error'));
  });
  console.log('[studio-boot] before listenLocal');
  await listenLocal(editor, port);
  console.log(`[studio-boot] listenLocal done on ${port}`);
  /* the examples index is asked for as Studio starts, so the Examples tab has GitHub's newest when it opens */
  void listExamples().catch(() => {});
  /* the preview's budget is worked out once as Studio starts, so the film's origin knows from the first page whether the
     preview should take the lighter 540p proxies (src/preview-budget.mjs); the result is kept for the synchronous swap */
  void performanceReport().catch(() => {});
  /* and what each service offers (HHAIStudio's models are its service's to say), so Settings → Services opens with them */
  void freshProviders().catch(() => {});
  const address = /** @type {import('node:net').AddressInfo} */ (editor.address());
  origin = `http://127.0.0.1:${address.port}`;
  COOKIE = cookieName(address.port);
  FRAMED = framedCookieName(address.port);
  /* the film's port is the next one: when it is not free, the editor's is let go again, so a caller can try others */
  const historyPreviews = createHistoryPreviews();
  const pages = await startPages({ port: port ? address.port + 1 : 0, editorOrigin: () => origin, secret: key, projects: listProjects }).catch(async (e) => {
    watchers.closeAll();
    await new Promise((done) => editor.close(() => done(undefined)));
    throw e;
  });
  filmOrigin = pages.origin;
  if (advertise) {
    /* 不在这里自动刷新 Discover：技能索引只在用户打开/刷新 Discover 时才去远端；随包快照由 seedCatalog 在读取时落地 */
    mkdirSync(studioHome(), { recursive: true });
    /* `supervisor`: the process that starts this one again if it ends unexpectedly (main.mjs), stopped with it */
    const supervisor = Number(process.env.OPENFILM_STUDIO_SUPERVISOR) || undefined;
    writeFileSync(runFile(), `${JSON.stringify({ pid: process.pid, ...(supervisor ? { supervisor } : {}), origin, filmOrigin: pages.origin, key })}\n`, { mode: 0o600 });
  }

  /** HTTP /api/projects 与 parentPort RPC 共用同一份载荷构造，保证返回完全一致。 */
  const projectsPayload = async () => ({ projects: (await listProjects()).map((p) => (agentIn(p.path) ? { ...p, working: true } : p)) });
  /** 主进程 ↔ Studio 的内存 RPC 表（只放高频纯读，绕开本机 HTTP 往返；返回值过一遍 JSON 确保可结构化克隆）。 */
  const rpcTable = /** @type {Record<string, (params: any) => any>} */ ({
    'projects:list': () => projectsPayload(),
    'prefs:get': () => readPrefs(),
  });
  /** @type {Promise<void> | null} */
  let closing = null;
  const studio = {
    origin,
    filmOrigin: pages.origin,
    port: address.port,
    key,
    /** @param {{ keepEngines?: boolean }} [options] */
    close(options = {}) { return closing ??= shutDown(Boolean(options.keepEngines)); },
    /** @param {string} method @param {any} [params] */
    async handleRpc(method, params = {}) {
      if (!Object.prototype.hasOwnProperty.call(rpcTable, method)) throw Object.assign(new Error(`Unknown Studio RPC method: ${method}`), { code: 'METHOD_NOT_FOUND' });
      return JSON.parse(JSON.stringify(await rpcTable[method](params)));
    },
  };
  /** @param {boolean} [keepEngines] keepEngines=true（Studio 重启）：保留常驻推理引擎（新 Studio 按端口直接复用），llama-server 走 detach 供接管；Tela 与导出因 HTTP 请求方消失仍停。 @param {boolean} keepEngines */
  async function shutDown(keepEngines = false) {
    studioClosing = true;
    clearTimeout(warmTimer);
    /* the file is ours unless a later Studio has written its own (with the same key: it is the machine's) */
    if (advertise && advertised()?.pid === process.pid) rmSync(runFile(), { force: true });
    /* a running export stops, and cleans up after itself while the rest closes: its half-made files go before Studio */
    const exporting = exports.stopAll();
    fetches.stopAll();
    autoVersions.stop();
    if (!keepEngines) {
      /* 真退出（app quit）：本 Studio 起的常驻引擎与 llama-server 全部停掉，释放显存 */
      disposeBreeze();
      disposeSeedvc();
      disposeIndextts();
      disposeAceMusic();
      disposeMoss();
      await import('../../src/prompt-optimizer.mjs').then((mod) => mod.stop()).catch(() => undefined);
    } else {
      /* 重启：常驻引擎保留运行，llama-server 脱离退出钩子由新 Studio adopt */
      await import('../../src/prompt-optimizer.mjs').then((mod) => mod.detach()).catch(() => undefined);
    }
    /* Tela 渲染子进程不随父进程退出：关 Studio 时必须等它杀干净，否则会残留进程占着 ~10 GB 显存 */
    await disposeTela().catch(() => undefined);
    /* 两个引擎都走了：把租约与它的空闲计时一起清掉 */
    disposeEngineLease();
    if (globalResourceBroker() === resourceBroker) setGlobalResourceBroker(null);
    await closePageFrames();
    await closeScopeRenderer();
    watchers.closeAll();
    await pages.close();
    editor.closeAllConnections();
    for (const socket of streamSockets) socket.destroy();
    await new Promise((done) => editor.close(() => done(undefined)));
    await exporting;
    await historyPreviews.close();
  }
  return studio;
}

/** Run from a checkout of the repository (the editor's source is beside its build), not from an installed package. */
const FROM_SOURCE = existsSync(new URL('../ui/src', import.meta.url));

/**
 * A project's files as a compound clip's film in `folder` names them (`assets/a.mp4` → `../../assets/a.mp4`), the
 * films of compound clips left out.
 * @param {Awaited<ReturnType<typeof listFiles>>} listing @param {string} folder
 */
function filesFrom(listing, folder) {
  const keep = (/** @type {string} */ path) => !path.startsWith(`${PARTS}/`);
  const named = (/** @type {string} */ path) => srcInto(path, folder);
  return {
    ...listing,
    files: listing.files.filter((f) => keep(f.path)).map((f) => ({ ...f, path: named(f.path) })),
    pages: listing.pages.filter((p) => keep(p.path)).map((p) => ({ ...p, path: named(p.path) })),
    folders: listing.folders.filter(keep).map(named),
    made: listing.made.filter(keep).map(named),
    ...(listing.links ? { links: Object.fromEntries(Object.entries(listing.links).filter(([path]) => keep(path)).map(([path, link]) => [named(path), link])) } : {}),
  };
}

/**
 * The project a compound clip's film (its folder `path`) is in, the one right around it: what its editor goes back
 * to. Null for a project that is none's.
 * @param {string} path
 */
async function outerProject(path) {
  if (compoundOuter(path) === resolve(path)) return null;
  const around = dirname(dirname(resolve(path)));
  const found = await openProject(around, { create: false }).catch(() => null);
  return found ? { id: found.id, name: found.name ?? basename(around), folder: basename(resolve(path)) } : null;
}

/**
 * `npx -y openfilm@<version> update` in the background (its words in logs/update.log), as the person would run it: the
 * newest stops this Studio and starts itself in its place. `then` hears it failed later, with its last words, if this
 * Studio is still here to hear it; one that cannot start is said at once.
 * @param {string} version @param {(state: { status: 'failed', version: string, error: string }) => void} then
 * @returns {{ status: 'updating' | 'failed', version: string, error?: string }}
 */
function runUpdate(version, then) {
  const logs = join(studioHome(), 'logs');
  mkdirSync(logs, { recursive: true });
  const file = join(logs, 'update.log');
  writeFileSync(file, '');
  const failed = (/** @type {string} */ error) => then({ status: 'failed', version, error });
  try {
    const out = openSync(file, 'a');
    const child = spawn('npx', ['-y', `hhai-studio@${version}`, 'update'], {
      detached: true, stdio: ['ignore', out, out], windowsHide: true, shell: process.platform === 'win32', env: { ...process.env, OPENFILM_NO_BROWSER: '1' },
    });
    child.once('error', (e) => failed(`npx did not start (it comes with Node.js): ${e.message}`));
    child.once('exit', (code) => {
      if (code === 0) return;
      const said = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).pop() ?? '';
      failed(said || `npx stopped (${code})`);
    });
    child.unref();
  } catch (e) { return { status: 'failed', version, error: e instanceof Error ? e.message : String(e) }; }
  return { status: 'updating', version };
}

/** This package's version: the CLI replaces a Studio older than itself. */
export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

/**
 * Studio's home as /api/health says it: its SHA-256 (hex), so the CLI can tell its own home's Studio without anyone
 * asking learning where the home is (and with it the person's name).
 */
export const homeTag = () => createHash('sha256').update(studioHome()).digest('hex');

/** Where the Studio running on this machine says it listens (see `advertise`). */
export const runFile = () => join(studioHome(), 'run.json');

/** @returns {{ pid: number, origin: string, filmOrigin: string, key: string } | null} */
function advertised() {
  try { return JSON.parse(readFileSync(runFile(), 'utf8')); } catch { return null; }
}

/* the editor, built (`npm run build:ui`) into studio/ui/dist and shipped with the package */
const EDITOR_DIR = fileURLToPath(new URL('../ui/dist/', import.meta.url));
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

/** The editor's files: its assets as they are (named by their content, so kept for good), any other path its page. */
function sendEditor(/** @type {Res} */ res, /** @type {string} */ dir, /** @type {string} */ path, /** @type {Record<string, string | string[]>} */ headers = {}) {
  const root = dir.endsWith(sep) ? dir : dir + sep;
  if (path.startsWith('/assets/')) {
    const file = normalize(join(root, path));
    if (file.startsWith(root + 'assets' + sep) && existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, { 'content-type': TYPES[/** @type {keyof typeof TYPES} */ (extname(file))] ?? 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' });
      return res.end(readFileSync(file));
    }
    res.writeHead(404).end();
    return;
  }
  const page = join(root, 'index.html');
  /* no referrer: the page's address holds the key, and a link it opens must not carry it to another site */
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...headers });
  res.end(existsSync(page) ? readFileSync(page) : '<!doctype html><meta charset="utf-8"><title>HHAIStudio Studio</title><p>The editor is not built: run <code>npm run build:ui</code>.</p>');
}

/** A file in the system's file manager, selected. */
function reveal(/** @type {string} */ file) {
  /* Explorer takes `/select,"<path>"` as one argument, quoted inside: Node's own quoting of a path with spaces it
     does not read (export names always have spaces) */
  if (process.platform === 'win32') {
    try { spawn('explorer.exe', [`/select,"${file}"`], { stdio: 'ignore', detached: true, windowsVerbatimArguments: true }).on('error', () => {}).unref(); } catch { /* no file manager */ }
    return;
  }
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', '-R', file] : ['xdg-open', join(file, '..')];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* no file manager */ }
}

/**
 * The command that opens a file in its app, or an address in the person's browser. Never through a shell: on Windows
 * `cmd /c start` would read `&`, `|` or `^` in a file's name, or in an address's query, as commands of its own.
 * @param {string} target @param {NodeJS.Platform} [platform]
 */
export function opener(target, platform = process.platform) {
  if (platform === 'win32') return /^https?:\/\//i.test(target) ? ['rundll32', 'url.dll,FileProtocolHandler', target] : ['explorer.exe', target];
  return platform === 'darwin' ? ['open', target] : ['xdg-open', target];
}

/** What Saved is served by on the film's origin (pages.mjs): no project's id has a NUL in it. */
const SAVED_ORIGIN_ID = '\0saved';

/**
 * What saved.mjs answers, its refusals as the HTTP errors they are.
 * @template T @param {() => Promise<T>} fn @returns {Promise<T>}
 */
async function savedCall(fn) {
  try { return await fn(); } catch (e) {
    if (e instanceof SavedError) throw new HttpError(/** @type {number} */ (e.status), e.message);
    throw e;
  }
}

/**
 * A saved clip's picture, from the middle of what it shows: a page drawn with the changes made in it, a video's frame,
 * a still's own; a sound has none.
 * @param {string} root @param {string} base the project's folder as the pages are served (pageframes.mjs)
 * @param {{ src: string, time?: unknown, overrides?: unknown, attrs?: unknown, size?: unknown }} clip @param {number} durationMs
 * @returns {Promise<Buffer | null>}
 */
async function clipPoster(root, base, clip, durationMs) {
  const kind = clipKind(clip.src);
  const from = Array.isArray(clip.time) && typeof clip.time[0] === 'number' ? clip.time[0] * 1000 : 0;
  const ms = durationMs > 0 ? from + durationMs / 2 : -1;
  /* laid out at the clip's size, as the film lays it out (a page without one of its own is the clip's `size`) */
  const size = /** @type {{ w?: number, h?: number } | undefined} */ (clip.size);
  /* a page is drawn with the list the runtime paints it with: its own entries, or its scene's order (film.mjs) */
  if (kind === 'page') return pageFrame(root, base, clip.src, ms, 480, drawnListOf(/** @type {{ overrides?: object[], attrs?: Record<string, unknown> }} */ (clip)), size?.w && size?.h ? { w: size.w, h: size.h } : null);
  if (kind === 'video') return frame(root, clip.src, Math.max(0, ms), 480);
  if (kind === 'still') return poster(root, clip.src);
  return null;
}

/** A file in the app the system opens it with. */
function openFile(/** @type {string} */ file) {
  const [cmd, ...args] = opener(file);
  /* never `windowsHide`: Explorer opens the folder's window, or the file's app, hidden as it was asked to start */
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* nothing opens it */ }
}

/** The person's browser, at `url`. */
function systemBrowser(/** @type {string} */ url) {
  const [cmd, ...args] = opener(url);
  try { spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => {}).unref(); } catch { /* no browser to open */ }
}


/**
 * An example's folder on this computer, fetched when it is not (examples.mjs exampleFolder); what went wrong, as an
 * HTTP error, when it cannot be. @param {string} id
 */
async function exampleFolderHere(id) {
  try {
    return await exampleFolder(id, { home: studioHome(), fetchFolder: (address, into) => fetchFilm(parseRepoUrl(address), { library: into }) });
  } catch (e) {
    throw new HttpError(e instanceof FetchError ? e.status : 404, e instanceof Error ? e.message : String(e));
  }
}

/** A poster's or frame's type by its first bytes: a page's poster drawn clear is a WebP, a clear picture's a PNG. */
function pictureType(/** @type {Buffer} */ bytes) {
  const head = bytes.subarray(0, 4).toString('latin1');
  return head === 'RIFF' ? 'image/webp' : head === '\x89PNG' ? 'image/png' : 'image/jpeg';
}

/**
 * A picture or a video from this computer, a range answered as one (a preview is seeked in); none: 404.
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string | null | undefined} file
 */
function sendMedia(req, res, file, { keep = false, check = false } = {}) {
  return sendFile(req, res, file, { keep, check });
}
