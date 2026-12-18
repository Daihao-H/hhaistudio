/**
 * Build the app people install: `pnpm --filter @hhai-studio/desktop release` (`--arch=x64` for Intel Macs, default this
 * Mac's; `--unsigned` for a local try; `--platform=win --arch=x64|arm64` for the Windows installer, built here too;
 * `--official` is refused (the upstream build); `--preview` for "HHAIStudio Preview", an app of its own to try a build in).
 *
 * 更新：主程序自带的更新器（src/updates.mjs）不读打包期写死的地址——源是安装后配置的
 * （`%APPDATA%\HHAIStudio\update.json` 的 `feed`，或环境变量 `HHAI_UPDATE_FEED`）。因此打包仍然**不写** feed、
 * 不做 publish、`--feed` 仍然拒绝：产物里一个更新地址都不许有，谁要给谁在机器上配。
 * The product file (product.json) is still staged for its product metadata (links, name); it carries no update feed.
 *
 * This build is a Chinese-only one (R-LOCALE-01): the packaged UI carries the 简体中文 word table alone. The other
 * four are left out of the bundle by a build switch — `HHAI_LOCALE_ONLY=1` (the default here) or `--all-languages`
 * to build the full multi-language one. The word-table files themselves stay in the source: turning the switch off
 * brings them back, nothing is rewritten.
 *
 *   1. the window's page (shell/: Studio's editor with the chat beside it) and Studio's editor on its own (the
 *      `openfilm` package's UI) are built (the chat's `@hhai-studio/shared` is bundled into the page);
 *   2. a stage folder gets the app's own files and a plain npm install of what it needs at run time: the `openfilm`
 *      package as `npm pack` makes it (what npm would publish) and the agents' ACP adapters. Optional dependencies
 *      are left out: the adapters would bring the makers' own Claude Code and Codex programs (200–330 MB each), and
 *      the app uses the person's own installation instead (src/agents.mjs). The staged `openfilm` package gets the
 *      build's product.json;
 *   2b. the programs the app needs that are not node modules, for the platform and chip built for, in the app's
 *      resources (runtime/; src/main.mjs puts them to use): ffmpeg and ffprobe with their license (src/ffmpeg-runtime.mjs),
 *      and the headless browser Studio and `openfilm` draw pages in (Playwright's, the revision the staged
 *      playwright-core takes). People never download either: on a slow or blocked connection the first start used to
 *      fail there;
 *   3. electron-builder makes the .dmg (to download) and the .zip, signed with the Developer ID
 *      OPENFILM_SIGN_IDENTITY ("Name (TEAMID)") and notarized (APPLE_TEAM_ID, the `openfilm-notary` keychain profile or
 *      OPENFILM_NOTARY_PROFILE). No update feed is written in — this edition has no auto-update. Without
 *      OPENFILM_SIGN_IDENTITY and APPLE_TEAM_ID the build is unsigned, as with --unsigned.
 *
 *   4. the .dmg is signed and notarized too, so the download itself opens without a warning.
 *
 * Windows: an NSIS installer (HHAIStudio-v<version>-setup.exe, per user, no admin). No feed (latest.yml) is made.
 * The program's icon and version are written into HHAIStudio.exe with resedit (rcedit would need wine). Without a
 * certificate the build stays unsigned and SmartScreen asks once, "More info" → "Run anyway". With --sign=<file.pfx>
 * (and --sign-pass, or WIN_CSC_LINK / CSC_KEY_PASSWORD) the app exe, installer and uninstaller are signed, and the
 * build refuses to finish unless the expected certificate is present on both the installer and the app exe.
 *
 * Output: a fresh directory per build — --work-dir=<absolute new path> (outside the repo, or .release/builds/<name>)
 * or an atomically created unique .release/builds/build-XXXXXX when omitted; never an existing historical folder.
 * Nothing is uploaded: official builds are published by the project's release pipeline.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lockedOverrides, versionsOffLock } from './locked-versions.mjs';
import { prepareWorkDir } from './work-dir-guard.mjs';
import { assertPackClean, fingerprintOf } from './pack-audit.mjs';
import { auditDevPaths } from './check-dev-paths.mjs';
import { pruneForeignNative, assertNoForeignNative } from './prune-foreign-native.mjs';
import { verifyPrunedStage } from './verify-pruned-stage.mjs';
import { FLAVORS } from '../src/flavor.mjs';

const require = createRequire(import.meta.url);
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/* the `openfilm` package (Studio, the CLI), where node finds it */
const protocol = dirname(require.resolve('hhai-studio/package.json'));
const asked = process.argv.find((a) => a.startsWith('--arch='))?.slice('--arch='.length);
const arch = asked === 'x64' || asked === 'arm64' ? asked : process.arch === 'arm64' ? 'arm64' : 'x64';
const win = process.argv.includes('--platform=win');
/* --work-dir=<absolute path>: a brand-new directory for this build's stage, runtime and output. The guard refuses
   missing/empty/split/duplicate/non-absolute/traversal/existing/historical/redirected paths before any write; without
   --work-dir a unique new folder is created atomically under .release/builds. Existing historical folders are never
   cleared or reused. --check-work-dir validates and creates the directory, prints it as JSON and exits before any
   build step (used by tests and callers). */
const workPlan = prepareWorkDir(process.argv, { desktop, repoRoot: resolve(desktop, '..', '..'), home: homedir() });
if (process.argv.includes('--check-work-dir')) {
  console.log(JSON.stringify({ work: workPlan.work, explicit: workPlan.explicit }));
  process.exit(0);
}
const work = workPlan.work;
const stage = join(work, 'app');
const out = join(work, 'out');
/* the Developer ID ("Name (TEAMID)") and its team, from the environment (the release pipeline's secrets) */
const IDENTITY = process.env.OPENFILM_SIGN_IDENTITY?.trim() || '';
const TEAM_ID = process.env.APPLE_TEAM_ID?.trim() || '';
const unsigned = process.argv.includes('--unsigned') || (!win && (!IDENTITY || !TEAM_ID));
if (unsigned && !win && !process.argv.includes('--unsigned')) {
  console.warn('OPENFILM_SIGN_IDENTITY and APPLE_TEAM_ID are not set: building an unsigned app (not notarized). Official builds are signed by the release pipeline.');
}

/* --feed is still refused：更新源是**安装后**配置的（update.json / HHAI_UPDATE_FEED），不写进产物。拒绝得响亮点。 */
if (process.argv.some((a) => a === '--feed' || a.startsWith('--feed='))) {
  throw new Error('--feed 已移除：更新源在安装后配置（%APPDATA%\\HHAIStudio\\update.json 的 feed 或 HHAI_UPDATE_FEED），不写进安装包。');
}
/* this build's product: product.json is staged for metadata only — it carries no update feed */
const official = process.argv.includes('--official');
/* --preview: "HHAIStudio Preview", to try a build in apart from an installed upstream OpenFilm: its own name and bundle, data
   folder, Studio home, port and projects (src/flavor.mjs `preview`, from the package's `openfilmFlavor`); no updates */
const preview = process.argv.includes('--preview');
if (preview && official) throw new Error('--preview is never the official build');
/* the app this base builds (src/flavor.mjs): it brands itself its own way, so it is not the upstream OpenFilm app */
const APP = FLAVORS.release;
const isOurs = APP.productName !== 'OpenFilm' || !APP.bundleId.startsWith('dev.openfilm.');
/* An upstream address in staged config or a built artifact, as a URL literal, stops the build. The lookahead keeps a
   bare package name `openfilm` (口径③ identifier) and an unrelated host like openfilm.dev.evil.example harmless. */
const UPSTREAM_HOST = /openfil(?:m|ng)\.dev(?=[\/:\s"'<>\)\],;]|$)/i;
if (official && isOurs) {
  throw new Error(
    "--official is the upstream OpenFilm build, not ours: it packages the upstream's product file and update feed. " +
      'This edition never carries an update channel.'
  );
}
const NAME = preview ? 'HHAIStudio Preview' : 'HHAIStudio';
const productFile = join(protocol, 'product.json');
const NOTARY_PROFILE = process.env.OPENFILM_NOTARY_PROFILE || 'openfilm-notary';

/* --sign: a Windows code-signing certificate for this build. Without one the build stays unsigned, exactly as
   before. With one, electron-builder signs the installer and uninstaller, while the app exe is signed by this build
   in artifactBuildStarted: electron-builder writes fuses and asar integrity after afterPack, so signing in
   afterPack would invalidate the signature. Passwords are read from the environment where possible and are never
   written to the build plan or logs. */
const signArg = (process.argv.find((a) => a.startsWith('--sign='))?.slice('--sign='.length) ?? '').trim();
const signPassArg = (process.argv.find((a) => a.startsWith('--sign-pass='))?.slice('--sign-pass='.length) ?? '').trim();
const signToolArg = (process.argv.find((a) => a.startsWith('--sign-tool='))?.slice('--sign-tool='.length) ?? '').trim();
const cscLink = (process.env.WIN_CSC_LINK ?? process.env.CSC_LINK ?? '').trim();
const cscPassword = (process.env.WIN_CSC_KEY_PASSWORD ?? process.env.CSC_KEY_PASSWORD ?? signPassArg).trim();
const TIMESTAMP_SERVER = (process.env.HHAI_TIMESTAMP_SERVER ?? 'http://timestamp.digicert.com').trim();
let appExeSigned = false;

/* --locales=en-US,zh-CN,...: keep only these of Electron's own language packs (all 55 are about 48 MiB). The app's
   own translations live in the package and are not affected by this. Without the switch, every one of them is kept. */
const localesArg = (process.argv.find((a) => a.startsWith('--locales='))?.slice('--locales='.length) ?? '').trim();
/* --engine-base-dir=<path>: the CPU/Vulkan build of the audiocpp engine to ship (0.5.0: the installer no longer
   carries CUDA; runtime/cuda.mjs downloads the card's architecture on first run). Defaults to this build machine's
   vulkan folder, whose exe links only the system Vulkan loader — the cuda12.4 folder's exe statically imports
   cudart64_12/cufft64_11 and cannot start without them, so it is the on-demand package's source, never the base. */
const engineBaseDirArg = (process.argv.find((a) => a.startsWith('--engine-base-dir='))?.slice('--engine-base-dir='.length) ?? '').trim();
const engineBaseDir = engineBaseDirArg || 'F:\\HHAiAudio\\deps\\audio.cpp\\vulkan';
/* --ffmpeg-from=<dir>: a folder with a verified ffmpeg/ffprobe pair (a released build's runtime\ffmpeg). The pinned
   gyan.dev 9.0.2 download 404s now (build-041 hit the same); with this the build copies the shipped pair instead
   of downloading, so the build needs no network for ffmpeg. */
const ffmpegFromArg = (process.argv.find((a) => a.startsWith('--ffmpeg-from='))?.slice('--ffmpeg-from='.length) ?? '').trim();
/* --electron-dist=<zip|dir>: pack with a local Electron distribution instead of downloading one. This build
   machine's egress to github.com stalls (electron's release downloads sit on got's 600s timeout; a mirror serves
   the zip but the checksum fetch still falls back to github). The zip passed here must be verified against
   SHASUMS256.txt before the build — the gate is the caller's, the bytes are the pack's. */
const electronDistArg = (process.argv.find((a) => a.startsWith('--electron-dist='))?.slice('--electron-dist='.length) ?? '').trim();

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
/* build-041 坑 1 的正式修法（041 用 PATH shim + NODE_OPTIONS 绕过，这是临时补丁；本轮入脚本）：Windows 下
   execFileSync('npm' / 'pnpm') 不查 PATHEXT，而 PATH 上只有 .cmd/.ps1 没有 .exe → ENOENT。直接以 node 跑真实的
   cli（npm-cli.js / pnpm.cjs）；cli 不在预期位置时（mac 构建机）退回原来的裸命令，行为与原来一致。 */
const NPM_CLI = join('C:\\Program Files\\nodejs', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const PNPM_CLI = join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
const npmCli = existsSync(NPM_CLI) ? NPM_CLI : null;
const pnpmCli = existsSync(PNPM_CLI) ? PNPM_CLI : null;
/** execFileSync('npm', args) 的 Windows 安全形态。@param {string[]} args @param {import('node:child_process').ExecFileSyncOptionsWithStringEncoding} opts */
const npmSync = (args, opts) => execFileSync(npmCli ? process.execPath : 'npm', npmCli ? [npmCli, ...args] : args, opts);
const pnpmSync = (args, opts) => execFileSync(pnpmCli ? process.execPath : 'pnpm', pnpmCli ? [pnpmCli, ...args] : args, opts);
/** run('npm', args) 的 Windows 安全形态。@param {string[]} args @param {import('node:child_process').ExecFileSyncOptionsWithStringEncoding} [opts] */
const runNpm = (args, opts) => run(npmCli ? process.execPath : 'npm', npmCli ? [npmCli, ...args] : args, opts);
const pkg = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));

/*
 * 只保留中文的构建开关（R-LOCALE-01）：这个桌面包是中文版，默认只带简体中文；
 * `--all-languages`（或 HHAI_LOCALE_ONLY=0）把它关掉，回到多语言。
 * 开关透传给下面两次 vite 构建：vite 的 define 让源码里只走中文的分支被常量折叠，
 * 其余四个词包不进模块图，产物里也就没有它们（源码词包一个都不删，改开关就能恢复）。
 */
const localeOnly = !process.argv.includes('--all-languages')
  && !/^(0|false|no|off)$/i.test((process.env.HHAI_LOCALE_ONLY ?? '').trim());
/*
 * 打包时隐藏素材库的影片模板（默认开）：UI 的分类入口由 __HHAI_HIDE_TEMPLATES__ 常量折叠掉，包里的
 * catalogs/templates.json 与 library/templates/ 也删掉，安装后既看不到入口也没有素材；源码与发布源一个都不删，
 * HHAI_HIDE_TEMPLATES=0 重建即恢复。
 */
const hideTemplates = !/^(0|false|no|off)$/i.test((process.env.HHAI_HIDE_TEMPLATES ?? '1').trim());
const buildEnv = { ...process.env, HHAI_LOCALE_ONLY: localeOnly ? '1' : '0', HHAI_HIDE_TEMPLATES: hideTemplates ? '1' : '0' };
console.log(`Locale: ${localeOnly ? 'zh-CN only (HHAI_LOCALE_ONLY=1)' : 'all languages (HHAI_LOCALE_ONLY=0)'}`);
console.log(`Templates: ${hideTemplates ? 'hidden (HHAI_HIDE_TEMPLATES=1)' : 'shown (HHAI_HIDE_TEMPLATES=0)'}`);

/* One generation of assets: `index-<hash>.js` twice means two builds' chunks sit in the same folder. The older ones are
   dead weight in the installer, and a word that has been fixed in the source still sits in them — which is what kept
   the locale gate red on a leak that was already gone from the source. The build stops here rather than shipping it. */
function assertOneAssetGeneration(dir, label) {
  const assets = join(dir, 'assets');
  if (!existsSync(assets)) return;
  const seen = new Map();
  for (const name of readdirSync(assets)) {
    const m = /^(.*)-[A-Za-z0-9_-]{8}\.([A-Za-z0-9]+)$/.exec(name);
    if (!m) continue;
    const key = `${m[1]}.${m[2]}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const doubled = [...seen.entries()].filter(([, n]) => n > 1).map(([key]) => key);
  if (doubled.length) {
    throw new Error(
      `${label} holds more than one generation of assets (${doubled.join(', ')}): the older build's files would go into ` +
      'the installer as dead weight, and a word already fixed in the source would still sit in them. Empty the folder ' +
      'before the build.'
    );
  }
}

/* 1. the window's page, and Studio's editor for the package */
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
run(process.execPath, [vite, 'build', '--config', 'shell/vite.config.ts', '--logLevel', 'warn'], { cwd: desktop, env: buildEnv });
/* Studio's editor is built into the source tree's studio/ui/dist, and `npm pack --ignore-scripts` (2.) takes that
   folder as it is — so every file left in it goes into the installer. The build therefore empties the folder first:
   one generation of assets only.
   It used to keep the old files (`--emptyOutDir=false`) so that a Studio already running from this checkout would
   not lose the pages it has open. The price was paid by every person who installed the app: each earlier build's
   chunks went into the installer as dead weight (about 3 MB in 1.0.11), and a word that had been fixed in the
   source still sat in the older chunk — which kept the locale gate (1.10.1) red for no reason. */
run(process.execPath, [vite, 'build', '--config', 'studio/ui/vite.config.ts', '--logLevel', 'warn'], { cwd: protocol, env: buildEnv });
assertOneAssetGeneration(join(protocol, 'studio/ui/dist'), 'studio/ui/dist');
assertOneAssetGeneration(join(desktop, 'shell/dist'), 'shell/dist');

/* 2. the stage — the guard created work as a brand-new directory; never wipe a pre-existing path here */
mkdirSync(stage, { recursive: true });
cpSync(join(desktop, 'src'), join(stage, 'src'), { recursive: true, filter: (from) => !from.endsWith('.test.mjs') });
cpSync(join(desktop, 'shell/dist'), join(stage, 'shell/dist'), { recursive: true });
/* the window's icon: src/main.mjs reads it from resources/icons (the extraResources below), falling back to
   build/ inside the archive. The exe's own icon is written by windowsResources (afterPack) from build/icon.ico; all
   three are the same R1 mark (black plate, white waveform), so the desktop, the taskbar and the installer agree. */
mkdirSync(join(stage, 'build'), { recursive: true });
cpSync(join(desktop, 'build', 'icon.png'), join(stage, 'build', 'icon.png'));
cpSync(join(desktop, 'build', 'icon.ico'), join(stage, 'build', 'icon.ico'));
/* 2c. the migration tool: the one-time import of the upstream's data, shipped beside the app so the person can
   run it from the installed folder (tools\migrate\迁移上游数据.cmd). It needs no runtime of its own: the app's own
   program runs as Node (electronFuses.runAsNode), and the two migration scripts go with it. */
const migrateTool = join(stage, 'tools', 'migrate');
mkdirSync(migrateTool, { recursive: true });
cpSync(join(desktop, 'migrate'), migrateTool, { recursive: true });
cpSync(join(desktop, 'scripts', 'migrate-openfilm-data.mjs'), join(migrateTool, 'migrate-openfilm-data.mjs'));
cpSync(join(desktop, '..', '..', 'scripts', 'migrate-library.mjs'), join(migrateTool, 'migrate-library.mjs'));
/* 2d. the diagnostics export: the one-click bundle the person sends to support when something is wrong
   (tools\diagnostics\导出诊断信息.cmd). Same shape as the migration tool: it runs on the app's own program
   as Node (electronFuses.runAsNode), so it needs no runtime of its own, and it never writes to the app's data. */
const diagnosticsTool = join(stage, 'tools', 'diagnostics');
mkdirSync(diagnosticsTool, { recursive: true });
cpSync(join(desktop, 'diagnostics'), diagnosticsTool, { recursive: true });
  const pack = (dir) => npmSync(['pack', '--ignore-scripts', '--pack-destination', work, '--silent'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').pop();
const dependencies = { ...pkg.dependencies, 'hhai-studio': `file:../${pack(protocol)}` };
/* npm takes the versions pnpm's lockfile has (locked-versions.mjs): what the tests ran with, not the latest */
const lockedTree = JSON.parse(pnpmSync(['list', '--prod', '--depth', 'Infinity', '--json'], { cwd: desktop, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))[0];
writeFileSync(join(stage, 'package.json'), `${JSON.stringify({
  name: 'hhai-studio-desktop',
  productName: NAME,
  ...(preview ? { openfilmFlavor: 'preview' } : {}),
  version: pkg.version,
  description: pkg.description,
  author: 'HHAIStudio',
  license: 'UNLICENSED',
  private: true,
  type: 'module',
  main: 'src/main.mjs',
  dependencies,
  overrides: lockedOverrides(lockedTree, pkg.dependencies),
}, null, 2)}\n`);
runNpm(['install', '--omit=dev', '--omit=optional', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error'], { cwd: stage });
const offLock = versionsOffLock(lockedTree, join(stage, 'node_modules'));
if (offLock.length) {
  throw new Error(`The installer's packages are not the lockfile's:\n${offLock.map((p) => `  ${p.name} ${p.version} (locked: ${p.locked.join(', ')})`).join('\n')}`);
}
/* what actually ships: the staged openfilm package carries the UI that `npm pack` took from the source tree, and the
   window's page is copied from shell/dist. One generation of assets in both — see assertOneAssetGeneration. */
assertOneAssetGeneration(join(stage, 'node_modules', 'hhai-studio', 'studio', 'ui', 'dist'), 'the staged openfilm package');
assertOneAssetGeneration(join(stage, 'shell', 'dist'), 'the staged shell');
/* the build's product file (no update feed is written into it — this edition has no auto-update) */
cpSync(productFile, join(stage, 'node_modules/hhai-studio/product.json'));
/* 2e. the cutout model, with the app: BiRefNet Lite and the onnxruntime it runs on (library/models/).
   npm leaves library/models/ out of the package (it is fetched from the library's host on first use instead),
   so the files are put into the staged package here, where the app looks for them
   (src/local-models.mjs: builtInRoot → node_modules/hhai-studio/library). The bytes are checked against the
   contract (library/local-models.json) first: the app trusts what is in the package (modelBuiltIn checks no
   hash of its own), so a wrong or half-written file here would reach every person. */
const cutoutModel = JSON.parse(readFileSync(join(protocol, 'library', 'local-models.json'), 'utf8')).models?.find((m) => m.id === 'birefnet-lite');
if (!cutoutModel) throw new Error('library/local-models.json does not list birefnet-lite: the cutout model cannot be shipped.');
for (const file of cutoutModel.files) {
  const parts = file.path.split('/');
  const from = join(protocol, 'library', ...parts);
  if (!existsSync(from)) throw new Error(`${file.path} is not in the source tree: the cutout model cannot be shipped.`);
  const bytes = readFileSync(from);
  if (bytes.length !== file.bytes) throw new Error(`${file.path} is ${bytes.length} bytes, not ${file.bytes}: the cutout model cannot be shipped.`);
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`${file.path} does not check against its list: the cutout model cannot be shipped.`);
  const to = join(stage, 'node_modules', 'hhai-studio', 'library', ...parts);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
}
/* 2e5. the speech model, with the app: Whisper Small and the transformers.js runtime it loads in the page
   (library/local-models.json, the whisper-small entry). packages/openfilm/.gitignore keeps library/models/ out of
   `npm pack`, so without this the installer would ship no transcript model and subtitles would wait for a download.
   Copied like the models above, bytes + sha256 checked against the contract first: a wrong or half-written file must
   fail the build, not reach a person. */
const asrModel = JSON.parse(readFileSync(join(protocol, 'library', 'local-models.json'), 'utf8')).models?.find((m) => m.id === 'whisper-small');
if (!asrModel) throw new Error('library/local-models.json does not list whisper-small: the speech model cannot be shipped.');
for (const file of asrModel.files) {
  const parts = file.path.split('/');
  const from = join(protocol, 'library', ...parts);
  if (!existsSync(from)) throw new Error(`${file.path} is not in the source tree: the speech model cannot be shipped.`);
  const bytes = readFileSync(from);
  if (bytes.length !== file.bytes) throw new Error(`${file.path} is ${bytes.length} bytes, not ${file.bytes}: the speech model cannot be shipped.`);
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`${file.path} does not check against its list: the speech model cannot be shipped.`);
  const to = join(stage, 'node_modules', 'hhai-studio', 'library', ...parts);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
}
/* 2e2. the semantic search model, with the app: multilingual-e5-small and the onnxruntime-web it runs on
   (library/models/). packages/openfilm/.gitignore keeps library/models/ out of `npm pack`, so without this the
   installer would ship only models.json and semantic search would degrade to keywords. Copied like birefnet above,
   bytes + sha256 checked against the contract (library/models.json) first: these become the model the app trusts,
   so a wrong or half-written file must fail the build, not reach a person. */
const e5 = JSON.parse(readFileSync(join(protocol, 'library', 'models.json'), 'utf8'));
if (!e5.files?.length) throw new Error('library/models.json lists no files: the semantic model cannot be shipped.');
for (const file of e5.files) {
  const parts = file.path.split('/');
  const from = join(protocol, 'library', ...parts);
  if (!existsSync(from)) throw new Error(`${file.path} is not in the source tree: the semantic model cannot be shipped.`);
  const bytes = readFileSync(from);
  if (bytes.length !== file.bytes) throw new Error(`${file.path} is ${bytes.length} bytes, not ${file.bytes}: the semantic model cannot be shipped.`);
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`${file.path} does not check against its list: the semantic model cannot be shipped.`);
  const to = join(stage, 'node_modules', 'hhai-studio', 'library', ...parts);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
}

/* 2e3. the TTS / voice-clone weights, with the app: MOSS-TTS-Nano (library/models.json models[]). Same story as the
   cutout and e5 models above: npm leaves library/models/ out of the package, and the business side promised
   text-to-speech and voice cloning for this release ("works once installed, nothing to put in by hand"), so the
   weights ship in the installer — with bytes + sha256 checked against the contract first. The app finds them
   through local-weights.mjs: weightRoots() adds <resources>/app.asar.unpacked/node_modules/hhai-studio/library/models
   as the last root, so folders the person names still win. */
const ttsPack = JSON.parse(readFileSync(join(protocol, 'library', 'models.json'), 'utf8')).models ?? [];
if (!ttsPack.length) throw new Error('library/models.json lists no tts weights: the TTS weights cannot be shipped.');
for (const model of ttsPack) {
  const parts = model.path.split('/');
  const from = join(protocol, 'library', ...parts);
  if (!existsSync(from)) throw new Error(`${model.path} is not in the source tree: the TTS weights cannot be shipped.`);
  const bytes = readFileSync(from);
  if (bytes.length !== model.bytes) throw new Error(`${model.path} is ${bytes.length} bytes, not ${model.bytes}: the TTS weights cannot be shipped.`);
  if (createHash('sha256').update(bytes).digest('hex') !== model.sha256) throw new Error(`${model.path} does not check against its list: the TTS weights cannot be shipped.`);
  const to = join(stage, 'node_modules', 'hhai-studio', 'library', ...parts);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
}

/* 2e4. 表情贴纸随包：library/stickers.json 里的每个表情一份 bundle（library/stickers/emoji/<名字>/：
   saved.json、files/emoji.html、files/emoji.png）。packages/openfilm/.gitignore 与 npm pack 都不带
   library/stickers/emoji/（默认由素材源现下），别的机器因此在素材库里会缺一批表情；这里把源码树里生成好的
   bundle 拷进安装包，装完即全量离线可用。生成方式：scripts/library-stickers.mjs（Fluent Emoji 的 3D 图）。
   逐个先验三件套在不在、png 是否非空：缺一个就让构建失败，不带残缺素材出门。 */
const emojiItems = (JSON.parse(readFileSync(join(protocol, 'library', 'stickers.json'), 'utf8')).items ?? [])
  .filter((item) => String(item.id).startsWith('stickers/emoji/'));
if (!emojiItems.length) throw new Error('library/stickers.json lists no emoji stickers: the emoji stickers cannot be shipped.');
for (const item of emojiItems) {
  const dir = join(protocol, 'library', ...item.id.split('/'));
  for (const file of ['saved.json', 'files/emoji.html']) {
    if (!existsSync(join(dir, ...file.split('/')))) throw new Error(`${item.id}/${file} is not in the source tree: the emoji stickers cannot be shipped.`);
  }
  const png = join(dir, 'files', 'emoji.png');
  if (!existsSync(png) || readFileSync(png).length === 0) throw new Error(`${item.id}/files/emoji.png is missing or empty: the emoji stickers cannot be shipped.`);
}
cpSync(join(protocol, 'library', 'stickers', 'emoji'), join(stage, 'node_modules', 'hhai-studio', 'library', 'stickers', 'emoji'), { recursive: true });

/* 2f. 影片模板不随包（打包时隐藏）：目录（catalogs/templates.json）与素材（library/templates/）都删掉，
   界面上的分类入口由构建时的 __HHAI_HIDE_TEMPLATES__ 常量一并去掉；源码与发布源保留，
   HHAI_HIDE_TEMPLATES=0 重建即恢复。 */
if (hideTemplates) {
  rmSync(join(stage, 'node_modules', 'hhai-studio', 'library', 'templates'), { recursive: true, force: true });
  rmSync(join(stage, 'node_modules', 'hhai-studio', 'library', 'catalogs', 'templates.json'), { force: true });
}

/* 2b. ffmpeg and the headless browser, for the platform and chip built for */
const runtime = join(work, 'runtime');
/* a machine that cannot reach the Playwright CDN brings its own copy of the headless browser (OPENFILM_PLAYWRIGHT_CACHE
   is a folder with the layout PLAYWRIGHT_BROWSERS_PATH has): it is copied into this build's own runtime, so the
   installer still ships the browser and the build downloads nothing. */
const playwrightCache = (process.env.OPENFILM_PLAYWRIGHT_CACHE ?? '').trim();
if (playwrightCache) copyBrowsers(playwrightCache, join(runtime, 'ms-playwright'));
const { ffmpegDownloadable, fetchFfmpeg } = await import(pathToFileURL(join(desktop, 'src/ffmpeg-runtime.mjs')).href);
const platform = win ? 'win32' : 'darwin';
if (ffmpegFromArg) copyFfmpegFrom(ffmpegFromArg, join(runtime, 'ffmpeg'));
else if (ffmpegDownloadable(platform, arch)) await fetchFfmpeg(join(runtime, 'ffmpeg'), { platform, arch, license: true });
else console.warn(`No ffmpeg build for ${platform}-${arch}: this app downloads none either; people install their own.`);
/* 2b1. 本机搜索的 es.exe（Everything 的命令行接口，MIT，见同目录 License.txt）：只 Windows 有。
   素材面板的放大镜问它搜这台电脑上的图片 / 音频 / 视频；没带上就在界面里如实说「需要 Everything」，
   不是假装没有结果（src/computer-search.mjs、src/main.mjs 的 searchComputer）。 */
if (win) {
  const esFrom = join(desktop, 'runtime', 'es');
  if (existsSync(join(esFrom, 'es.exe'))) cpSync(esFrom, join(runtime, 'es'), { recursive: true });
  else console.warn('runtime/es/es.exe is missing: the media pane cannot search this computer.');
}
run(process.execPath, [join(stage, 'node_modules/playwright-core/cli.js'), 'install', 'chromium-headless-shell'], {
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(runtime, 'ms-playwright'), PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: win ? 'win64' : arch === 'arm64' ? 'mac15-arm64' : 'mac15' },
});

/* 2b2. P0-5 → 0.5.0: the audiocpp engine's CPU/Vulkan part only. CUDA is fetched on demand (runtime/cuda.mjs,
   requirement D-06/D-07): the installer must carry no cudart/cuDNN/cuBLAS and no ggml-cuda.dll. The engine is placed
   in runtime/audiocpp -> resources/runtime/audiocpp, which local-weights.mjs already lists as a candidate; a CUDA
   runtime downloaded later is pointed at with HHAI_AUDIOCPP_DIR. */
if (win) copyAudioEngine(join(runtime, 'audiocpp'));

/* 2b3. 非本平台的原生库不进包：几个 npm 包把所有平台的二进制装在同一个包里（onnxruntime-node 的
   bin/napi-v6/<平台>/<CPU>/ 约 307 MB、7zip-bin、@earendil-works/pi-tui），npm 不按目标平台筛选，
   原样打进安装包就是几百 MB 在任何机器上都跑不起来的 macOS/Linux 库。
   这里按各包自己的加载规则定点剔除（scripts/prune-foreign-native.mjs：onnxruntime-node 的
   lib/binding.js 只 require ${process.platform}/${process.arch} 那一份、7zip-bin 的 index.js 只取
   <平台>/${process.arch}/7za、pi-tui 的 native/<平台> 同理），剔完按文件头复扫一遍 stage 与 runtime，
   还有别的平台的原生库就停构建。源码树一个字节不动（下次 npm install 会重新装齐），可回滚。 */
const pruned = pruneForeignNative({ stage, roots: [runtime], platform, arch });
console.log(pruned.report);
assertNoForeignNative({ stage, roots: [runtime], platform, arch });
/* 剔得刚好才叫剔：剩下那一份原生库必须真能加载（原生绑定、7za、WASM 扩展），否则抠图和 7-Zip 在用户机器上
   才坏（scripts/verify-pruned-stage.mjs）。这里就加载一遍，坏在构建时，别坏在装机后。 */
const prunedChecks = verifyPrunedStage({ stage, platform, arch });
for (const one of prunedChecks) console.log(`${one.ok ? 'OK  ' : 'FAIL'}  ${one.name} —— ${one.detail}`);
const prunedBroken = prunedChecks.filter((one) => !one.ok);
if (prunedBroken.length) {
  throw new Error(
    `剔掉别的平台的原生库之后，剩下那一份不能用（${prunedBroken.map((one) => one.name).join('、')}）：\n` +
      `${prunedBroken.map((one) => `  ${one.name} —— ${one.detail}`).join('\n')}\n` +
      'The build stops here: a native library that is missing or broken would only fail on a person\'s machine.'
  );
}

/* 2f. what would go into the installer, checked before it is made (scripts/pack-audit.mjs).
   A `.bak-<timestamp>` file is a copy of an older implementation, not part of this one: `npm pack` would take it
   along unless the package's "files" field says otherwise, and those copies carried the upstream's own addresses
   (openfilm.dev) and older wording. One of them reaching a user's machine is the reason this check exists, and it
   stops the build the same way `--official` does. The report (what is in the stage, how big, the ten biggest files)
   is written beside the released package, named after the fingerprint of the build it belongs to. */
const packAudit = assertPackClean({
  stage,
  source: protocol,
  extra: [runtime],
  version: pkg.version,
});
console.log(packAudit.report);
/* the audit's own note of what it looked at, beside the released package: the fingerprint names the exact content
   that was weighed (the same eight hex characters the released package's name carries) */
const packFingerprint = fingerprintOf(packAudit.audit);
const packAuditFile = join(desktop, '.release', 'artifacts', `${packFingerprint}-pack-audit.txt`);
mkdirSync(dirname(packAuditFile), { recursive: true });
writeFileSync(packAuditFile, packAudit.report);
console.log(`pack audit: ${packAuditFile}`);
/* what was taken out of the package, beside the released package too: the names and sizes of the removed
   native libraries, named after the same fingerprint (so the report matches the build it belongs to) */
const pruneReportFile = join(desktop, '.release', 'artifacts', `${packFingerprint}-prune-foreign-native.txt`);
writeFileSync(pruneReportFile, pruned.report);
console.log(`prune report: ${pruneReportFile}`);

/* 3. the app */
const certificate = win ? resolveCertificate() : null;
if (certificate) console.log(`code signing: ${certificate.source} -> ${certificate.file}`);
else if (win) console.log('code signing: none (no certificate given: the build stays unsigned)');
const builder = require('electron-builder');
const electronVersion = require('electron/package.json').version;
const env = unsigned || win ? { CSC_IDENTITY_AUTO_DISCOVERY: 'false' } : { APPLE_KEYCHAIN_PROFILE: NOTARY_PROFILE, APPLE_TEAM_ID: TEAM_ID };
Object.assign(process.env, env);
await builder.build({
  projectDir: stage,
  publish: 'never',
  ...(win ? { win: ['nsis'] } : { mac: ['dmg', 'zip'] }),
  [arch]: true,
    config: {
      ...(electronDistArg ? { electronDist: electronDistArg } : {}),
      afterPack: win ? (context) => windowsResources(context) : undefined,
    /* The app exe is signed here, after electron-builder has written fuses and asar integrity into it and before
       the files go into the installer. Signing in afterPack would be invalidated by those later writes. */
    artifactBuildStarted: win && certificate ? () => signAppExe(certificate) : undefined,
    /* unsigned on a Mac: signed ad hoc, whole, before the .dmg and .zip are made. Electron's fuses are written into
       its framework after the linker signed it, and an Apple chip kills a program whose pages no longer match its
       signature ("Code Signature Invalid") the moment it starts */
    afterSign: !win && unsigned ? (context) => adHocSign(context) : undefined,
    win: {
      icon: join(desktop, 'build/icon.ico'),
      /* Without a certificate signExecutable:false keeps the old no-signing path. With one it must be true: this
         switch now gates installer/uninstaller signing too. signAndEditExecutable stays false because our own
         windowsResources (afterPack) writes the icon and version with resedit. */
      signExecutable: Boolean(certificate),
      signAndEditExecutable: false,
      /* 2026-12-18：安装包文件名刻意写成 HHAI-Studio-…（不是 HHAIStudio-…）。NSIS 自带的
         "应用是否在运行" 检测按镜像名做包含式匹配，安装包自己叫 HHAIStudio-…-setup.exe 时
         会命中自己，于是弹「HHAIStudio 无法关闭」并死循环。带连字符的写法实测可正常进向导，
         也让老版本（1.1.1～1.1.7）的卸载器不再把新安装包误认成正在运行的应用。 */
      artifactName: `HHAI-Studio-v\${version}-setup.\${ext}`,
      ...(certificate
        ? {
          signtoolOptions: {
            certificateFile: certificate.file,
            ...(certificate.password ? { certificatePassword: certificate.password } : {}),
            timeStampServer: TIMESTAMP_SERVER,
            rfc3161TimeStampServer: TIMESTAMP_SERVER,
          },
        }
        : {}),
    },
    nsis: {
      /* electron-builder leaves these out of its archive and adds them back apart, skipping node_modules: the
         library's previews (node_modules/hhai-studio/library/.../preview.mp4) would never reach the computer */
      preCompressedFileExtensions: null,
      /* the installer asks where to put the app (the person's own folder by default), so it need not live on C: */
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      perMachine: false,
      installerIcon: join(desktop, 'build/icon.ico'),
      uninstallerIcon: join(desktop, 'build/icon.ico'),
      shortcutName: NAME,
      /* 2026-11-18 定位变更（P0-2）：installer.nsh 不再检测/清理上游 OpenFilm；双应用并存为已接受场景。
         本产品只保留自己的卸载项标识与 electron-builder 既有安装行为（脚本接线保持不变）。 */
      include: join(desktop, 'scripts', 'installer.nsh'),
      deleteAppDataOnUninstall: false,
      /* 2026-12-18：安装包文件名刻意写成 HHAI-Studio-…（不是 HHAIStudio-…）。NSIS 自带的
         "应用是否在运行" 检测按镜像名做包含式匹配，安装包自己叫 HHAIStudio-…-setup.exe 时
         会命中自己，于是弹「HHAIStudio 无法关闭」并死循环。带连字符的写法实测可正常进向导，
         也让老版本（1.1.1～1.1.7）的卸载器不再把新安装包误认成正在运行的应用。 */
      artifactName: `HHAI-Studio-v\${version}-setup.\${ext}`,
    },
    /* the installer's identity: the app's own bundle id (src/flavor.mjs), so the installer's registry key, the
       Windows notification identity (src/main.mjs) and the macOS bundle identifier are one and the same, and never
       the upstream OpenFilm's */
    appId: (preview ? FLAVORS.preview : APP).bundleId,
    productName: NAME,
    copyright: 'Copyright © 2026 HHAIStudio',
    electronVersion,
    asar: true,
    /* run by Electron as Node from outside the archive: the CLI the agents run, the agents' adapters */
    asarUnpack: ['node_modules/hhai-studio/**', 'node_modules/@agentclientprotocol/**', 'node_modules/playwright-core/**',
      /* 7-Zip runs as a program (7za.exe): a spawn into the archive cannot start it, the unpacked copy can */
      'node_modules/7zip-min/**', 'node_modules/7zip-bin/**'],
    files: ['src/**/*', 'shell/dist/**/*', 'build/icon.png', 'build/icon.ico', 'package.json', 'node_modules/**/*'],
    /* ffmpeg and the headless browser (2b), as files of their own beside the archive: they run as programs */
    extraResources: [
      { from: runtime, to: 'runtime' },
      /* the window/taskbar icon, beside the archive: src/main.mjs reads <resources>/icons/icon.ico */
      { from: join(desktop, 'build', 'icon.ico'), to: 'icons/icon.ico' },
      { from: join(desktop, 'build', 'icon.png'), to: 'icons/icon.png' },
      /* the GPL recording worker (Tools3000 v1.6.42 fork): a program of its own beside the archive, never in it */
      { from: join(desktop, 'runtime', 'tools3000-worker'), to: 'tools3000-worker' },
      /* macOS 侧保留独立的 remove-old-openfilm-app.sh 供需要时手动使用；自 P0-2 起首次启动不再自动调用，
         双应用并存为已接受场景（业务方 2026-11-18 拍板）。Windows 侧 installer.nsh 同样不再清理上游。 */
      ...(win ? [] : [{ from: join(desktop, 'scripts', 'remove-old-openfilm-app.sh'), to: 'scripts' }]),
    ],
    /* the migration tool (2c) and the diagnostics export (2d), beside the app: the person runs them from the installed folder */
    extraFiles: [
      { from: join(stage, 'tools', 'migrate'), to: 'tools/migrate' },
      { from: join(stage, 'tools', 'diagnostics'), to: 'tools/diagnostics' },
    ],
    directories: { output: out, buildResources: join(desktop, 'build') },
    /* Electron's own language packs (the app's own translations are in the package): only the ones named, if any */
    ...(localesArg ? { electronLanguages: localesArg.split(',').map((one) => one.trim()).filter(Boolean) } : {}),
    electronFuses: {
      runAsNode: true,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    },
    /* no publish config: this edition has no update channel and electron-builder writes no feed metadata */
    mac: {
      category: 'public.app-category.video',
      icon: join(desktop, 'build/icon.icns'),
      minimumSystemVersion: '13.0',
      /* the .zip beside the .dmg (macOS keeps a zip of the app); the .dmg has its own name (dmg.artifactName) */
      artifactName: `${NAME.replace(' ', '-')}-\${version}-\${arch}-mac.\${ext}`,
      hardenedRuntime: true,
      gatekeeperAssess: false,
      entitlements: join(desktop, 'build/entitlements.mac.plist'),
      entitlementsInherit: join(desktop, 'build/entitlements.mac.plist'),
      /* what macOS says when Studio's record button first asks for the microphone (the entitlement above lets it) */
      extendInfo: { NSMicrophoneUsageDescription: 'HHAIStudio records sound from the microphone when you press Record.' },
      ...(unsigned ? { identity: null } : { identity: IDENTITY, notarize: true }),
    },
    /* the downloads keep one name from version to version: the website links the latest release's by it */
    dmg: { title: NAME, artifactName: `${NAME.replace(' ', '-')}-\${arch}.\${ext}` },
  },
});

/* what the build actually produced: the upstream's update channel must not be in it, however it got there */
if (isOurs) assertNoUpstreamFeed(stage, out);
/* 本版有更新器（src/updates.mjs），但产物里**不能有**任何写死的地址：没有 feed 元数据、没有 provider/url、
   没有 electron-updater 依赖；源只来自安装后的 update.json / HHAI_UPDATE_FEED（assertNoUpdateChannel 的读法不变） */
if (isOurs) assertNoUpdateChannel(stage, out);
/* BUG-001: the packaged app must not carry a relative import to a file it does not ship (server imported ui/src, which
   is not packaged). Runs after electron-builder wrote the asar: read the asar and its .unpacked, and fail the build on
   any unresolvable relative import — otherwise it only crashes on a person's machine after install. */
const asarFiles = readdirSync(out, { recursive: true }).map(String).filter((f) => f.endsWith('app.asar'));
if (!asarFiles.length) throw new Error(`No app.asar under ${out}: the packaged app's imports cannot be checked.`);
for (const rel of asarFiles) run(process.execPath, ['--experimental-vm-modules', join(desktop, 'scripts', 'check-asar-imports.mjs'), join(out, rel)]);
/* E3-f: a weight folder that only exists on this computer must not be shipped. Every text file of the staged package and
   of what the build unpacked is read; the registered fallbacks are the only Windows paths allowed (scripts/check-dev-paths.mjs). */
assertNoDevPaths(stage, out);
/* DEF-01/DEF-06（build-041 事故门禁）：打包态子进程冒烟。四处 spawn（providers/local.mjs、server/local-models.mjs、
   server/local-voices.mjs 的 runLocal 与 src/local-models.mjs 的 startFetch）必须带 ELECTRON_RUN_AS_NODE；本包 exe
   必须能以 Node 身份跑 asar 里的 local-run.mjs；随包引擎可运行且后端档自洽。041 批次缺这个门禁，三路生成带病出厂。 */
if (win) run(process.execPath, [join(desktop, 'scripts', 'smoke-packaged-node.mjs'), join(out, 'win-unpacked')]);
/* electron-builder's signing queue can warn without failing the build; when a certificate was supplied, make a
   missing, broken or wrong signature a hard failure on both the installer and the app exe. Trust is not required:
   a self-signed test certificate counts, and Get-AuthenticodeSignature reports UnknownError for its chain. */
if (certificate) verifyWindowsSignatures(out, certificate);
writeFileSync(join(work, 'signing-plan.json'), `${JSON.stringify({
  platform: process.platform,
  arch,
  version: require(join(protocol, 'package.json')).version,
  signed: Boolean(certificate),
  certificate: certificate ? { source: certificate.source, file: certificate.file, password: '(never written down)' } : null,
  timestampServer: certificate ? TIMESTAMP_SERVER : null,
  appExe: certificate ? 'signed after fuses/asar-integrity writes (artifactBuildStarted)' : 'not signed',
  installer: certificate ? 'signed by electron-builder; uninstaller inside it is signed too' : 'not signed',
}, null, 2)}\n`);
console.log(`\n${readdirSync(out).filter((f) => /\.(dmg|zip|exe|yml)$/.test(f)).map((f) => join(out, f)).join('\n')}`);
console.log('更新：安装包不含任何更新地址；装了之后在 %APPDATA%\\HHAIStudio\\update.json 填 feed（或设 HHAI_UPDATE_FEED）就自动检查');

/** An unsigned Mac app signed ad hoc (no identity), all of it, so it starts. @param {{ appOutDir: string }} context */
function adHocSign(context) {
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', join(context.appOutDir, `${NAME}.app`)], { stdio: 'inherit' });
}

/** The app exe, signed once after electron-builder's fuses/asar-integrity writes. */
function signAppExe(certificate) {
  if (appExeSigned) return;
  const file = join(out, 'win-unpacked', `${NAME}.exe`);
  if (!existsSync(file)) throw new Error(`There is no app exe to sign at ${file}`);
  signWindowsFile(file, certificate);
  appExeSigned = true;
}

/** Resolve --sign / WIN_CSC_LINK / CSC_LINK. A base64 blob becomes a temporary PFX in the build folder. */
function resolveCertificate() {
  if (signArg) {
    const file = resolve(signArg);
    if (!existsSync(file)) throw new Error(`--sign: there is no certificate file at ${file}`);
    return { file, password: cscPassword, source: '--sign' };
  }
  if (!cscLink) return null;
  if (cscLink.startsWith('file://')) {
    const file = resolve(cscLink.slice('file://'.length));
    if (!existsSync(file)) throw new Error(`WIN_CSC_LINK: there is no certificate file at ${file}`);
    return { file, password: cscPassword, source: 'WIN_CSC_LINK (file://)' };
  }
  const asPath = resolve(cscLink);
  if (existsSync(asPath)) return { file: asPath, password: cscPassword, source: 'WIN_CSC_LINK (a path)' };
  const dir = join(work, 'sign');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'code-signing.pfx');
  writeFileSync(file, Buffer.from(cscLink, 'base64'));
  return { file, password: cscPassword, source: 'WIN_CSC_LINK (base64)' };
}

/** signtool from WIN_SIGNTOOL_PATH, electron-builder's winCodeSign cache, or the Windows SDK. */
function findSignTool() {
  const told = (signToolArg || process.env.WIN_SIGNTOOL_PATH || '').trim();
  if (told) {
    if (!existsSync(told)) throw new Error(`There is no signtool.exe at ${told}`);
    return resolve(told);
  }
  const local = process.env.LOCALAPPDATA ?? '';
  const cache = local ? join(local, 'electron-builder', 'Cache', 'winCodeSign') : '';
  if (cache && existsSync(cache)) {
    const tools = filesUnder(cache).filter((file) => file.endsWith('signtool.exe'));
    const best = tools.find((file) => file.includes(join('windows-10', 'x64'))) ?? tools[0];
    if (best) return best;
  }
  const sdk = join('C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  if (existsSync(sdk)) {
    for (const version of readdirSync(sdk).sort().reverse()) {
      const tool = join(sdk, version, 'x64', 'signtool.exe');
      if (existsSync(tool)) return tool;
    }
  }
  throw new Error('No signtool.exe found. Use --sign-tool=<path> or WIN_SIGNTOOL_PATH.');
}

function signWindowsFile(file, certificate) {
  const args = ['sign', '/fd', 'sha256', '/tr', TIMESTAMP_SERVER, '/td', 'sha256', '/f', certificate.file];
  if (certificate.password) args.push('/p', certificate.password);
  args.push(file);
  console.log(`signing: ${file}`);
  execFileSync(findSignTool(), args, { stdio: 'inherit' });
}

/** @returns {{ Status: string, Thumbprint: string }} */
function authenticodeInfo(file) {
  const path = file.replace(/'/g, "''");
  const script = `$s = Get-AuthenticodeSignature -LiteralPath '${path}' -ErrorAction Stop; ` +
    `[pscustomobject]@{ Status = "$($s.Status)"; Thumbprint = "$($s.SignerCertificate.Thumbprint)" } | ConvertTo-Json -Compress`;
  /* 这台机器只装了 Windows PowerShell（没有 pwsh），所以两个都试；HHAI_PS_SHELL 可以指定。 */
  const shells = [process.env.HHAI_PS_SHELL, 'pwsh.exe', 'powershell.exe'].filter(Boolean);
  let last = null;
  for (const shell of shells) {
    try {
      return JSON.parse(String(execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' })));
    } catch (error) {
      last = error;
      if (String(error?.code ?? '') !== 'ENOENT') throw error;
    }
  }
  throw last ?? new Error('No PowerShell to check Authenticode signatures with');
}

function certificateThumbprint(certificate) {
  const script = `$c = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($env:HHAI_PFX_FILE, $env:HHAI_PFX_PASSWORD); $c.Thumbprint`;
  const out = String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    env: { ...process.env, HHAI_PFX_PASSWORD: certificate.password ?? '', HHAI_PFX_FILE: certificate.file },
  }));
  return out.trim().toUpperCase();
}

/** Fail when the installer or app exe lacks this build's signature. Trust-chain status is not the criterion. */
function verifyWindowsSignatures(outDir, certificate) {
  const version = require(join(protocol, 'package.json')).version;
  const installer = join(outDir, `${NAME.replace(' ', '-')}-v${version}-setup.exe`);
  const appExe = join(outDir, 'win-unpacked', `${NAME}.exe`);
  const files = [installer, appExe].filter((file) => existsSync(file));
  if (!files.length) throw new Error('The build made no installer: there is nothing to check the signature of.');
  const expected = certificateThumbprint(certificate);
  for (const file of files) {
    let info = authenticodeInfo(file);
    /* electron-builder 在 NSIS 收尾时还会往安装包里写东西，它自己签的那一下因此常常对不上（HashMismatch，
       1.1.11 实测）。装包已经定型，就地重签一次再验，比从头再构建十分钟划算。 */
    if (info.Status === 'HashMismatch') {
      console.log(`重新签名（electron-builder 签完又改过文件）：${file}`);
      signWindowsFile(file, certificate);
      info = authenticodeInfo(file);
    }
    if (info.Status === 'NotSigned') throw new Error(`The build is not signed: ${file} (NotSigned)`);
    if (info.Status === 'HashMismatch') throw new Error(`The signature does not match the file any more: ${file} (HashMismatch)`);
    if (!expected) throw new Error(`The certificate's thumbprint could not be read: ${certificate.file}`);
    if (info.Thumbprint.toUpperCase() !== expected) {
      throw new Error(`The build carries another signature: ${file} (${info.Status}, ${info.Thumbprint}, expected ${expected})`);
    }
    console.log(`signed: ${file} (${info.Status}, certificate ${info.Thumbprint})`);
  }
}

/** HHAIStudio.exe's icon and version, as rcedit would write them. @param {{ appOutDir: string }} context */
async function windowsResources(context) {
  const ResEdit = await import('resedit');
  const PE = await import('pe-library');
  const file = join(context.appOutDir, `${NAME}.exe`);
  const exe = PE.NtExecutable.from(readFileSync(file), { ignoreCert: true });
  const res = PE.NtExecutableResource.from(exe);
  const icon = ResEdit.Data.IconFile.from(readFileSync(join(desktop, 'build/icon.ico')));
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icon.icons.map((item) => item.data));
  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] ?? ResEdit.Resource.VersionInfo.createEmpty();
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  info.setFileVersion(major, minor, patch, 0, 1033);
  info.setProductVersion(major, minor, patch, 0, 1033);
  info.setStringValues({ lang: 1033, codepage: 1200 }, {
    ProductName: 'HHAIStudio', FileDescription: 'HHAIStudio', CompanyName: 'HHAIStudio', OriginalFilename: 'HHAIStudio.exe',
    InternalName: 'HHAIStudio', LegalCopyright: 'Copyright © 2026 HHAIStudio', FileVersion: pkg.version, ProductVersion: pkg.version,
  });
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileWithRetry(file, Buffer.from(exe.generate()));
}

/**
 * 写 exe 时的重试：Windows 上杀软会扫刚解出来的新 exe，那一两秒里文件被占着，writeFileSync 报 UNKNOWN/EBUSY/EPERM，
 * 构建就死在这一步（1.1.11 连挂三次）。这不是我们的错，等它扫完再写就行。
 * @param {string} file @param {Buffer} bytes @param {number} [tries]
 */
function writeFileWithRetry(file, bytes, tries = 20) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      writeFileSync(file, bytes);
      return;
    } catch (error) {
      const code = String(error?.code ?? '');
      if (!['UNKNOWN', 'EBUSY', 'EPERM', 'EACCES'].includes(code) || attempt >= tries - 1) throw error;
      console.warn(`写 ${basename(file)} 被占用（${code}），等一下重试 ${attempt + 1}/${tries}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

/**
 * The build's own artifacts, checked for the upstream's update channel at build time (staged config) and in what
 * actually ships (product config + feed metadata). Fails the build when a URL names openfilm.dev / openfilng.dev,
 * so nothing that would send our users to OpenFilm's app leaves the machine. Only URL-bearing config is read:
 * package.json is skipped on purpose — its `homepage` legitimately names openfilm.dev and is not an update address.
 * @param {string} stageDir @param {string} outDir
 */
function assertNoUpstreamFeed(stageDir, outDir) {
  const offenders = [];
  for (const dir of [stageDir, outDir]) {
    for (const file of filesUnder(dir)) {
      if (!/\.(yml|yaml)$/i.test(file) && basename(file) !== 'product.json') continue;
      if (UPSTREAM_HOST.test(readFileSync(file, 'utf8'))) offenders.push(file);
    }
  }
  if (offenders.length) {
    throw new Error(
      `This build carries the upstream's update channel:\n${offenders.map((f) => `  ${f}`).join('\n')}\n` +
        "Our users would install OpenFilm's app over ours. This edition has no update channel."
    );
  }
}

/**
 * G-2/P0-3 的自检：产物与暂存配置里不许有"写死的更新地址"——上游的不行，我们自己写死的也不行
 * （更新器 src/updates.mjs 的源来自安装后的 update.json / HHAI_UPDATE_FEED，不来自安装包）。
 * 判定四类：
 *   1. feed 元数据文件名（app-update.yml / latest*.yml / *.blockmap）：electron-builder/electron-updater 的更新通道产物；
 *   2. yml 里的 `provider:` + `url:` 组合：electron-updater 的 generic provider 配置（更新地址）；
 *   3. product.json 里非空的 `desktop.updates`：Studio 的"下载桌面端"链接（更新地址）；
 *   4. 暂存区 package.json 依赖 electron-updater：自动更新模块本身。
 * 逐字节读文本，不解析 YAML：顶层 `provider:` + 非空 `url:`，或顶层 `updates:` 下两空格缩进的
 * `url` / `provider` 才算更新配置。Dependabot 的列表项（`updates:\n  - …`）与 `registries.url`
 * 不是下载通道，不能误伤；深层嵌套也不会被当成 electron-updater 配置。
 * 注意排除 `.blockmap` 之外的误伤面：electron-builder 对每个 NSIS 安装包都会写 .blockmap（差分下载用），
 * 与 publish 无关，因此**不**把 .blockmap 算作更新通道产物——它在 publish:'never' 下同样会生成。
 * @param {string} stageDir @param {string} outDir
 */
function assertNoUpdateChannel(stageDir, outDir) {
  const offenders = [];
  for (const dir of [stageDir, outDir]) {
    for (const file of filesUnder(dir)) {
      const name = basename(file);
      /* 1. feed 元数据：electron-updater 读 app-update.yml，electron-builder 写 latest*.yml */
      if (/^(app-update|dev-app-update|latest.*)\.ya?ml$/i.test(name)) {
        offenders.push(`${file} (an update feed's metadata file)`);
        continue;
      }
      /* 2. yml 里的更新通道配置（generic provider 的 provider + url） */
      if (/\.(yml|yaml)$/i.test(name)) {
        const text = readFileSync(file, 'utf8');
        if (/^provider\s*:/mi.test(text) && /^url\s*:\s*\S/mi.test(text)) {
          offenders.push(`${file} (an update provider and an address to fetch updates from)`);
          continue;
        }
        if (/^updates\s*:/mi.test(text) && /^ {2}(url|provider)\s*:\s*\S/mi.test(text)) {
          offenders.push(`${file} (an update channel)`);
          continue;
        }
      }
      /* 3. product.json 里的更新地址（desktop.updates） */
      if (name === 'product.json') {
        const text = readFileSync(file, 'utf8');
        const updates = /"updates"\s*:\s*"([^"]*)"/i.exec(text);
        if (updates && updates[1].trim()) {
          offenders.push(`${file} (desktop.updates points at ${updates[1].trim()})`);
          continue;
        }
      }
      /* 4. 自动更新模块本身（暂存区的依赖清单） */
      if (name === 'package.json') {
        const text = readFileSync(file, 'utf8');
        if (/"electron-updater"\s*:/.test(text)) {
          offenders.push(`${file} (depends on electron-updater)`);
          continue;
        }
      }
    }
  }
  if (offenders.length) {
    throw new Error(
      `This build carries an update channel:\n${offenders.map((f) => `  ${f}`).join('\n')}\n` +
        'This edition has no auto-update: updates are distributed by hand. Nothing in the build may point at one.'
    );
  }
}

/**
 * E3-f: no development computer's folder may ship. The staged `openfilm` package and the copy electron-builder unpacked
 * from its asar are read; a path not registered in scripts/check-dev-paths.mjs fails the build (weights are found by
 * root, never by a `F:\` address — §3.3).
 * @param {string} stageDir @param {string} outDir
 */
function assertNoDevPaths(stageDir, outDir) {
  const roots = [join(stageDir, 'node_modules', 'hhai-studio')];
  for (const rel of readdirSync(outDir, { recursive: true }).map(String)) {
    if (basename(rel) !== 'app.asar.unpacked') continue;
    const one = join(join(outDir, rel), 'node_modules', 'hhai-studio');
    if (existsSync(one)) roots.push(one);
  }
  const problems = auditDevPaths(roots);
  if (problems.length) {
    throw new Error(
      `This build carries a development computer's path:\n${problems.map((one) => `  ${one.file}: ${one.path}`).join('\n')}\n` +
        'Weights are found by model root; register a real fallback or remove the path (scripts/check-dev-paths.mjs).'
    );
  }
}

/** Every file under a folder (the build's output). node_modules' own .github trees (third-party dependabot yml
    carrying an `updates:` key) are skipped: they are not this build's update channel — build-041's gate
    false-positived on fast-uri's, and the 041 workaround was a temporary patch; this is the permanent form.
    @param {string} dir */
function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (/node_modules[\\/][^\\/]+[\\/]\.github$/.test(full)) continue;
      found.push(...filesUnder(full));
    } else found.push(full);
  }
  return found;
}

/**
 * Copy the headless browser out of a cache folder into the build's runtime (file by file: Node's own cpSync crashes
 * on Windows with non-ASCII paths). The marker Playwright writes is copied too, so it sees the browser as installed.
 * @param {string} from @param {string} to
 */
function copyBrowsers(from, to) {
  if (!existsSync(from)) throw new Error(`No browser cache at ${from}.`);
  let copied = 0;
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (!entry.name.startsWith('chromium_headless_shell-')) continue;
    /* Playwright's cache keeps a second revision as a junction onto the real one (its `.links`), and a Dirent calls
       that a symlink: ask the file system whether this is a folder, or the revision the build wants is left behind */
    const source = join(from, entry.name);
    if (!statSync(source).isDirectory()) continue;
    copyTree(source, join(to, entry.name));
    copied++;
  }
  if (!copied) throw new Error(`No headless browser in ${from} (a folder named chromium_headless_shell-<revision>).`);
  console.log(`headless browser: copied from ${from}`);
}

/** One folder's files into another, folder by folder. @param {string} from @param {string} to */
function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, target);
    else copyFileSync(source, target);
  }
}

/**
 * --ffmpeg-from: copy a verified ffmpeg/ffprobe pair (a released build's runtime\ffmpeg) into this build's runtime,
 * file by file like copyBrowsers (Node's own cpSync crashes on Windows with non-ASCII paths). Both programs must be
 * there; the license/readme/source notes come along when the source folder carries them.
 * @param {string} from @param {string} to
 */
function copyFfmpegFrom(from, to) {
  if (!existsSync(from)) throw new Error(`--ffmpeg-from: no folder at ${from}`);
  const exe = (n) => (win ? `${n}.exe` : n);
  for (const name of [exe('ffmpeg'), exe('ffprobe')]) {
    if (!existsSync(join(from, name))) throw new Error(`--ffmpeg-from: ${name} is not in ${from}`);
  }
  mkdirSync(to, { recursive: true });
  let bytes = 0;
  for (const name of [exe('ffmpeg'), exe('ffprobe'), 'LICENSE', 'README', 'SOURCE']) {
    const file = join(from, name);
    if (!existsSync(file)) continue;
    copyFileSync(file, join(to, name));
    bytes += statSync(file).size;
  }
  console.log(`ffmpeg: copied from ${from} (${(bytes / 1024 / 1024).toFixed(1)} MiB)`);
}

/**
 * P0-5: stage the audiocpp engine beside the app. A whitelist, because the source folder also holds programs and
 * folders the installer must not carry (audiocpp_server / audiocpp_gguf / model_specs / tools / out). Missing files
 * fail the build rather than shipping a TTS button that cannot start.
 * 0.5.0: the base engine is the CPU/Vulkan build (its ggml is statically linked, so it has no ggml*.dll at all); the
 * architecture's CUDA runtime — the cuda12.4 build, whose exe imports cudart64_12/cufft64_11 — is downloaded on first
 * run by runtime/cuda.mjs and loaded by HHAI_AUDIOCPP_DIR. --engine-base-dir overrides the source folder.
 * @param {string} to the runtime/audiocpp folder (packaged as resources/runtime/audiocpp)
 */
function copyAudioEngine(to) {
  const from = engineBaseDir;
  if (!existsSync(from)) throw new Error(`audiocpp engine source is missing: ${from} (--engine-base-dir)`);
  /* the base engine the installer carries: it must start without any CUDA file present */
  const names = [
    'audiocpp_cli.exe',
    'msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll', 'msvcp140_atomic_wait.dll', 'msvcp140_codecvt_ids.dll',
    'vcomp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcruntime140_threads.dll', 'LICENSE',
  ];
  /* a build that keeps ggml as separate DLLs ships them; the Vulkan build links them in and has none */
  for (const optional of [
    'ggml.dll', 'ggml-base.dll',
    'ggml-cpu-alderlake.dll', 'ggml-cpu-cannonlake.dll', 'ggml-cpu-cascadelake.dll', 'ggml-cpu-haswell.dll',
    'ggml-cpu-icelake.dll', 'ggml-cpu-sandybridge.dll', 'ggml-cpu-skylakex.dll', 'ggml-cpu-sse42.dll',
    'ggml-cpu-x64.dll', 'ggml-vulkan.dll', 'ggml-dml.dll',
  ]) {
    if (existsSync(join(from, optional))) names.push(optional);
  }
  mkdirSync(to, { recursive: true });
  let bytes = 0;
  for (const name of names) {
    const file = join(from, name);
    if (!existsSync(file)) throw new Error(`audiocpp engine file is missing: ${file} (--engine-base-dir)`);
    copyFileSync(file, join(to, name));
    bytes += statSync(file).size;
  }
  const forbidden = ['ggml-cuda.dll', 'cudart64_12.dll', 'cublas64_12.dll', 'cublasLt64_12.dll', 'cufft64_11.dll'];
  const leaked = forbidden.filter((name) => existsSync(join(to, name)));
  if (leaked.length) throw new Error(`the base package must not carry CUDA: ${leaked.join(', ')}`);
  /* the Vulkan build imports vulkan-1.dll; a machine whose driver does not install the loader would otherwise lose
     the CPU tier as well (the image is loaded before any backend is chosen). Ship the loader beside the engine. */
  const loader = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'vulkan-1.dll');
  if (existsSync(loader)) {
    copyFileSync(loader, join(to, 'vulkan-1.dll'));
    bytes += statSync(loader).size;
  }
  /* the engine the installer ships must start on its own: a cuda-linked build fails here with STATUS_DLL_NOT_FOUND */
  let said = '';
  try {
    said = execFileSync(join(to, 'audiocpp_cli.exe'), ['--version'], { encoding: 'utf8' });
  } catch (error) {
    throw new Error(`the base audiocpp engine does not start (${error.message}); --engine-base-dir must point at a CPU/Vulkan build`);
  }
  const backends = /backends:\s*(.+)/.exec(said)?.[1]?.trim() ?? '';
  if (!/\b(cpu|vulkan)\b/.test(backends)) throw new Error(`the base audiocpp engine has no CPU/Vulkan backend: ${said.trim()}`);
  console.log(`audiocpp engine (CPU/Vulkan build, CUDA on demand): ${names.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MiB, backends: ${backends} -> ${to}`);
}
