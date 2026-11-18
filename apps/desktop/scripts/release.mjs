/**
 * Build the app people install: `pnpm --filter @openfilm/desktop release` (`--arch=x64` for Intel Macs, default this
 * Mac's; `--unsigned` for a local try; `--platform=win --arch=x64|arm64` for the Windows installer, built here too;
 * `--official` for the project's own build; `--preview` for "HHAIStudio Preview", an app of its own to try a build in).
 *
 * Which build it is comes from the `openfilm` package's product files: a build of this source uses product.json,
 * empty in the repository (no update feed: the app never looks for updates); `--official` uses product.official.json
 * (the update feed under its `desktop.updates`).
 *
 * This build is a Chinese-only one (R-LOCALE-01): the packaged UI carries the 简体中文 word table alone. The other
 * four are left out of the bundle by a build switch — `HHAI_LOCALE_ONLY=1` (the default here) or `--all-languages`
 * to build the full multi-language one. The word-table files themselves stay in the source: turning the switch off
 * brings them back, nothing is rewritten.
 *
 *   1. the window's page (shell/: Studio's editor with the chat beside it) and Studio's editor on its own (the
 *      `openfilm` package's UI) are built (the chat's `@openfilm/shared` is bundled into the page);
 *   2. a stage folder gets the app's own files and a plain npm install of what it needs at run time: the `openfilm`
 *      package as `npm pack` makes it (what npm would publish), the agents' ACP adapters
 *      and the updater. Optional dependencies are left out: the adapters would bring the makers' own Claude Code and
 *      Codex programs (200–330 MB each), and the app uses the person's own installation instead (src/agents.mjs).
 *      The staged `openfilm` package gets the build's product.json;
 *   2b. the programs the app needs that are not node modules, for the platform and chip built for, in the app's
 *      resources (runtime/; src/main.mjs puts them to use): ffmpeg and ffprobe with their license (src/ffmpeg-runtime.mjs),
 *      and the headless browser Studio and `openfilm` draw pages in (Playwright's, the revision the staged
 *      playwright-core takes). People never download either: on a slow or blocked connection the first start used to
 *      fail there;
 *   3. electron-builder makes the .dmg (to download) and the .zip (for updates), signed with the Developer ID
 *      OPENFILM_SIGN_IDENTITY ("Name (TEAMID)") and notarized (APPLE_TEAM_ID, the `openfilm-notary` keychain profile or
 *      OPENFILM_NOTARY_PROFILE), with the update feed written in (none without one). Without OPENFILM_SIGN_IDENTITY
 *      and APPLE_TEAM_ID the build is unsigned, as with --unsigned.
 *
 *   4. the .dmg is signed and notarized too, so the download itself opens without a warning.
 *
 * Windows: an NSIS installer (HHAIStudio-Setup-<version>-<arch>.exe, per user, no admin) and its feed (latest.yml). It is
 * built on this Mac: the program's icon and version are written into HHAIStudio.exe with resedit (rcedit would need
 * wine). Not code-signed yet (no Windows certificate): SmartScreen asks once, "More info" → "Run anyway". With a
 * certificate (--sign=<file.pfx> --sign-pass=<password>, or WIN_CSC_LINK / CSC_KEY_PASSWORD) this build signs the app's
 * exe and the installer itself (scripts\windows-signing.md says how, and what it signs).
 *
 * Output: .release/<arch>/out (git-ignored). Nothing is uploaded: official builds are published by the project's
 * release pipeline.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lockedOverrides, versionsOffLock } from './locked-versions.mjs';
import { assertPackClean, fingerprintOf } from './pack-audit.mjs';
import { FLAVORS } from '../src/flavor.mjs';

const require = createRequire(import.meta.url);
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/* the `openfilm` package (Studio, the CLI), where node finds it */
const protocol = dirname(require.resolve('openfilm/package.json'));
const asked = process.argv.find((a) => a.startsWith('--arch='))?.slice('--arch='.length);
const arch = asked === 'x64' || asked === 'arm64' ? asked : process.arch === 'arm64' ? 'arm64' : 'x64';
const win = process.argv.includes('--platform=win');
/* --work-dir=<path>: the build's own folder (the stage, the runtime and the output). It is .release\win-<arch> by
   default; a build that must not touch the released package (a try, a comparison) names another folder here, because
   the build wipes its own folder before it starts — the released package under out\ would go with it. */
const workArg = (process.argv.find((a) => a.startsWith('--work-dir='))?.slice('--work-dir='.length) ?? '').trim();
const work = workArg ? resolve(workArg) : join(desktop, '.release', win ? `win-${arch}` : arch);
const stage = join(work, 'app');
const out = join(work, 'out');
/* the Developer ID ("Name (TEAMID)") and its team, from the environment (the release pipeline's secrets) */
const IDENTITY = process.env.OPENFILM_SIGN_IDENTITY?.trim() || '';
const TEAM_ID = process.env.APPLE_TEAM_ID?.trim() || '';
const unsigned = process.argv.includes('--unsigned') || (!win && (!IDENTITY || !TEAM_ID));
if (unsigned && !win && !process.argv.includes('--unsigned')) {
  console.warn('OPENFILM_SIGN_IDENTITY and APPLE_TEAM_ID are not set: building an unsigned app (not notarized). Official builds are signed by the release pipeline.');
}

/* this build's product: its update feed (see the header) */
const official = process.argv.includes('--official');
/* --preview: "HHAIStudio Preview", to try a build in apart from an installed upstream OpenFilm: its own name and bundle, data
   folder, Studio home, port and projects (src/flavor.mjs `preview`, from the package's `openfilmFlavor`); no updates */
const preview = process.argv.includes('--preview');
if (preview && official) throw new Error('--preview is never the official build');
/* the app this base builds (src/flavor.mjs): it brands itself its own way, so it is not the upstream OpenFilm app */
const APP = FLAVORS.release;
const isOurs = APP.productName !== 'OpenFilm' || !APP.bundleId.startsWith('dev.openfilm.');
/* the upstream's own addresses: our users must never be sent there for an update */
const UPSTREAM_HOST = /openfilm\.dev/i;
/* our own update channel: a build of ours names it explicitly (--feed=<url>), or names none at all */
const feedArg = (process.argv.find((a) => a.startsWith('--feed='))?.slice('--feed='.length) ?? '').trim();
if (official && isOurs) {
  throw new Error(
    "--official is the upstream OpenFilm build, not ours: it puts the upstream's update channel " +
      "(openfilm.dev/download/desktop) into the package, and our users would install OpenFilm's app over ours. " +
      "Build ours with --feed=<our own update address>, or with no feed at all (a build of this source never looks for updates)."
  );
}
if (official && feedArg) throw new Error('--official and --feed cannot be combined: --official is the upstream build.');
const NAME = preview ? 'HHAIStudio Preview' : 'HHAIStudio';
const productFile = join(protocol, official ? 'product.official.json' : 'product.json');
const product = JSON.parse(readFileSync(productFile, 'utf8'));
const updates = feedArg || (typeof product.desktop?.updates === 'string' ? product.desktop.updates.trim().replace(/\/+$/, '') : '');
if (isOurs && updates && UPSTREAM_HOST.test(updates)) {
  throw new Error(
    `This build would point our users at the upstream's updates (${updates}): they would install OpenFilm's app over ours. ` +
      "Name our own update address with --feed=<url>, or build with no feed at all."
  );
}
/** Where the packaged app looks for updates (the release's files are uploaded there), or null: it never looks. */
export const FEED = updates ? `${updates}/${win ? 'win' : 'mac'}/${arch}` : null;
const NOTARY_PROFILE = process.env.OPENFILM_NOTARY_PROFILE || 'openfilm-notary';

/* --sign: a Windows code-signing certificate for this build. The certificate is not bought yet, so a build without one
   stays unsigned, exactly as it is now (SmartScreen asks once). With one, this build signs BOTH the app's own exe and
   the NSIS installer:
     · the installer (and the uninstaller inside it) is signed by electron-builder itself: the NSIS target calls
       packager.signIf() on the installer, which signs it with win.signtoolOptions;
     · the app's exe is NOT signed by electron-builder while signAndEditExecutable is false — that switch switches off
       its resedit too, and this build writes the icon and the version resources itself (windowsResources below). So the
       app's exe is signed here, with the same signtool.exe electron-builder uses, right after those resources are written.
   The certificate comes from --sign=<file.pfx> (with --sign-pass=<password>), or from WIN_CSC_LINK / CSC_LINK
   (a .pfx path or a base64 blob) with WIN_CSC_KEY_PASSWORD / CSC_KEY_PASSWORD. See scripts\windows-signing.md. */
const signArg = (process.argv.find((a) => a.startsWith('--sign='))?.slice('--sign='.length) ?? '').trim();
const signPassArg = (process.argv.find((a) => a.startsWith('--sign-pass='))?.slice('--sign-pass='.length) ?? '').trim();
const signToolArg = (process.argv.find((a) => a.startsWith('--sign-tool='))?.slice('--sign-tool='.length) ?? '').trim();
const cscLink = (process.env.WIN_CSC_LINK ?? process.env.CSC_LINK ?? '').trim();
const cscPassword = (process.env.WIN_CSC_KEY_PASSWORD ?? process.env.CSC_KEY_PASSWORD ?? signPassArg).trim();
/* the timestamp server: the same one electron-builder uses by default (an RFC 3161 one, /tr) */
const TIMESTAMP_SERVER = (process.env.HHAI_TIMESTAMP_SERVER ?? 'http://timestamp.digicert.com').trim();
/* the app's exe is signed once per build (see signAppExe) */
let appExeSigned = false;

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const pkg = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));

/*
 * 只保留中文的构建开关（R-LOCALE-01）：这个桌面包是中文版，默认只带简体中文；
 * `--all-languages`（或 HHAI_LOCALE_ONLY=0）把它关掉，回到多语言。
 * 开关透传给下面两次 vite 构建：vite 的 define 让源码里只走中文的分支被常量折叠，
 * 其余四个词包不进模块图，产物里也就没有它们（源码词包一个都不删，改开关就能恢复）。
 */
const localeOnly = !process.argv.includes('--all-languages')
  && !/^(0|false|no|off)$/i.test((process.env.HHAI_LOCALE_ONLY ?? '').trim());
const buildEnv = { ...process.env, HHAI_LOCALE_ONLY: localeOnly ? '1' : '0' };
console.log(`Locale: ${localeOnly ? 'zh-CN only (HHAI_LOCALE_ONLY=1)' : 'all languages (HHAI_LOCALE_ONLY=0)'}`);

/* 1. the window's page, and Studio's editor for the package */
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
run(process.execPath, [vite, 'build', '--config', 'shell/vite.config.ts', '--logLevel', 'warn'], { cwd: desktop, env: buildEnv });
/* the old assets stay: a Studio already running from this checkout keeps loading the pages it has open */
run(process.execPath, [vite, 'build', '--config', 'studio/ui/vite.config.ts', '--emptyOutDir=false', '--logLevel', 'warn'], { cwd: protocol, env: buildEnv });

/* 2. the stage */
rmSync(work, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(join(desktop, 'src'), join(stage, 'src'), { recursive: true, filter: (from) => !from.endsWith('.test.mjs') });
cpSync(join(desktop, 'shell/dist'), join(stage, 'shell/dist'), { recursive: true });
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
const pack = (dir) => execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', work, '--silent'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').pop();
const dependencies = { ...pkg.dependencies, openfilm: `file:../${pack(protocol)}` };
/* npm takes the versions pnpm's lockfile has (locked-versions.mjs): what the tests ran with, not the latest */
const lockedTree = JSON.parse(execFileSync('pnpm', ['list', '--prod', '--depth', 'Infinity', '--json'], { cwd: desktop, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))[0];
writeFileSync(join(stage, 'package.json'), `${JSON.stringify({
  name: 'openfilm-desktop',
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
run('npm', ['install', '--omit=dev', '--omit=optional', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error'], { cwd: stage });
const offLock = versionsOffLock(lockedTree, join(stage, 'node_modules'));
if (offLock.length) {
  throw new Error(`The installer's packages are not the lockfile's:\n${offLock.map((p) => `  ${p.name} ${p.version} (locked: ${p.locked.join(', ')})`).join('\n')}`);
}
/* the build's product file */
cpSync(productFile, join(stage, 'node_modules/openfilm/product.json'));
if (feedArg) {
  /* ours names the feed we were given: Studio's own "download the desktop app" link (studio/server/server.mjs reads
     this file) then points at our installers, not at the upstream's */
  const staged = JSON.parse(readFileSync(join(stage, 'node_modules/openfilm/product.json'), 'utf8'));
  staged.desktop = { ...(staged.desktop ?? {}), updates: feedArg };
  writeFileSync(join(stage, 'node_modules/openfilm/product.json'), `${JSON.stringify(staged, null, 2)}\n`);
}
/* 2e. the cutout model, with the app: BiRefNet Lite and the onnxruntime it runs on (library/models/).
   npm leaves library/models/ out of the package (it is fetched from the library's host on first use instead),
   so the files are put into the staged package here, where the app looks for them
   (src/local-models.mjs: builtInRoot → node_modules/openfilm/library). The bytes are checked against the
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
  const to = join(stage, 'node_modules', 'openfilm', 'library', ...parts);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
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
if (ffmpegDownloadable(platform, arch)) await fetchFfmpeg(join(runtime, 'ffmpeg'), { platform, arch, license: true });
else console.warn(`No ffmpeg build for ${platform}-${arch}: this app downloads none either; people install their own.`);
run(process.execPath, [join(stage, 'node_modules/playwright-core/cli.js'), 'install', 'chromium-headless-shell'], {
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(runtime, 'ms-playwright'), PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: win ? 'win64' : arch === 'arm64' ? 'mac15-arm64' : 'mac15' },
});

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

/* 3. the app */
/* the certificate for this build (null when there is none: the build stays unsigned, as it is now) */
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
    afterPack: win ? (context) => windowsResources(context) : undefined,
    /* the app's exe is signed here, not in afterPack: electron-builder writes the Electron fuses and the asar
       integrity into the exe AFTER afterPack, and that breaks a signature made before it. This hook runs after all
       of that and before the app's files go into the installer. */
    artifactBuildStarted: win && certificate ? () => signAppExe(certificate) : undefined,
    /* unsigned on a Mac: signed ad hoc, whole, before the .dmg and .zip are made. Electron's fuses are written into
       its framework after the linker signed it, and an Apple chip kills a program whose pages no longer match its
       signature ("Code Signature Invalid") the moment it starts */
    afterSign: !win && unsigned ? (context) => adHocSign(context) : undefined,
    win: {
      icon: join(desktop, 'build/icon.ico'),
      /* resedit writes the icon and version (afterPack); rcedit would need wine on this Mac */
      signAndEditExecutable: false,
      artifactName: `${NAME.replace(' ', '-')}-Setup-\${arch}.\${ext}`,
      /* the certificate electron-builder signs the installer and the uninstaller with (win.signtoolOptions is the only
         place electron-builder 26.15.3 reads it from; nsis.signtoolOptions is in its schema but no code reads it) */
      ...(certificate
        ? {
          signtoolOptions: {
            certificateFile: certificate.file,
            ...(certificate.password ? { certificatePassword: certificate.password } : {}),
            timeStampServer: TIMESTAMP_SERVER,
            rfc3161TimeStampServer: TIMESTAMP_SERVER,
            ...(process.env.HHAI_PUBLISHER_NAME ? { publisherName: process.env.HHAI_PUBLISHER_NAME.trim() } : {}),
          },
        }
        : {}),
    },
    nsis: {
      /* electron-builder leaves these out of its archive and adds them back apart, skipping node_modules: the
         library's previews (node_modules/openfilm/library/.../preview.mp4) would never reach the computer */
      preCompressedFileExtensions: null,
      /* the installer asks where to put the app (the person's own folder by default), so it need not live on C: */
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      perMachine: false,
      installerIcon: join(desktop, 'build/icon.ico'),
      uninstallerIcon: join(desktop, 'build/icon.ico'),
      shortcutName: NAME,
      /* G-2: an old upstream install (OpenFilm) must not survive this one. The installer looks for its
         uninstall entry, removes it silently before a single new file is written, and waits until the
         entry is gone: no two entries in the start menu, no half-upgraded machine. The person's data is
         never touched (scripts\installer.nsh) */
      include: join(desktop, 'scripts', 'installer.nsh'),
      deleteAppDataOnUninstall: false,
      artifactName: `${NAME.replace(' ', '-')}-Setup-\${arch}.\${ext}`,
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
    asarUnpack: ['node_modules/openfilm/**', 'node_modules/@agentclientprotocol/**', 'node_modules/playwright-core/**'],
    files: ['src/**/*', 'shell/dist/**/*', 'package.json', 'node_modules/**/*'],
    /* ffmpeg and the headless browser (2b), as files of their own beside the archive: they run as programs */
    extraResources: [
      { from: runtime, to: 'runtime' },
      /* the macOS build carries the script that takes an old upstream OpenFilm .app out of the way (G-2, macOS side:
         a .dmg has no install-time hook, so the app runs it at its first start). Windows has its own way: the installer
         itself (scripts\installer.nsh) removes the old install before it writes a single new file. */
      ...(win ? [] : [{ from: join(desktop, 'scripts', 'remove-old-openfilm-app.sh'), to: 'scripts' }]),
    ],
    /* the migration tool (2c) and the diagnostics export (2d), beside the app: the person runs them from the installed folder */
    extraFiles: [
      { from: join(stage, 'tools', 'migrate'), to: 'tools/migrate' },
      { from: join(stage, 'tools', 'diagnostics'), to: 'tools/diagnostics' },
    ],
    directories: { output: out, buildResources: join(desktop, 'build') },
    electronFuses: {
      runAsNode: true,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    },
    /* one feed folder for both channels: the app reads latest(-mac).yml, or beta(-mac).yml when Beta Updates is on
       (src/update-channel.mjs); publishing puts this build's feed under either name */
    publish: FEED ? [{ provider: 'generic', url: FEED, channel: 'latest' }] : null,
    mac: {
      category: 'public.app-category.video',
      icon: join(desktop, 'build/icon.icns'),
      minimumSystemVersion: '13.0',
      /* the .zip the updater downloads; the .dmg has its own name (dmg.artifactName) */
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

if (!unsigned && !win && FEED) {
  const app = join(out, arch === 'arm64' ? 'mac-arm64' : 'mac', `${NAME}.app`);
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  run('/usr/bin/xcrun', ['stapler', 'validate', app]);
  /* 4. the download */
  const dmg = join(out, `${NAME.replace(' ', '-')}-${arch}.dmg`);
  run('/usr/bin/codesign', ['--sign', `Developer ID Application: ${IDENTITY}`, '--timestamp', dmg]);
  run('/usr/bin/xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', NOTARY_PROFILE, '--wait']);
  run('/usr/bin/xcrun', ['stapler', 'staple', dmg]);
  run('/usr/sbin/spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-v', dmg]);
  /* signing and stapling changed the .dmg: the feed lists it as it is now (the updater itself takes the .zip) */
  const bytes = readFileSync(dmg);
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const feed = join(out, 'latest-mac.yml');
  const name = basename(dmg);
  writeFileSync(feed, readFileSync(feed, 'utf8').replace(new RegExp(`(- url: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n\\s+sha512: )\\S+(\\n\\s+size: )\\d+`), `$1${sha512}$2${bytes.length}`));
  if (!readFileSync(feed, 'utf8').includes(sha512)) throw new Error('the feed does not list the signed .dmg');
}
/* what the build actually produced: the upstream's update channel must not be in it, however it got there */
if (isOurs) assertNoUpstreamFeed(stage, out);
/* the signatures (when this build was given a certificate): the installer and the app's exe must both carry one */
if (certificate) verifyWindowsSignatures(out, certificate);
/* what was signed, and how: the build's own note of it, in the build's folder */
writeFileSync(join(work, 'signing-plan.json'), `${JSON.stringify({
  platform: win ? 'win' : 'mac',
  arch,
  version: pkg.version,
  builtAt: new Date().toISOString(),
  signed: Boolean(certificate),
  certificate: certificate ? { source: certificate.source, file: certificate.file, password: '(never written down)' } : null,
  timestampServer: TIMESTAMP_SERVER,
  appExe: certificate
    ? 'signed by this build (signtool.exe), right after the icon and the version resources were written'
    : 'not signed',
  installer: certificate
    ? 'signed by electron-builder (win.signtoolOptions), together with the uninstaller inside it'
    : 'not signed',
  electronBuilder: JSON.parse(readFileSync(join(dirname(require.resolve('electron-builder')), '..', 'package.json'), 'utf8')).version,
}, null, 2)}\n`);
console.log(`\n${readdirSync(out).filter((f) => /\.(dmg|zip|exe|yml)$/.test(f)).map((f) => join(out, f)).join('\n')}`);
console.log(`feed: ${FEED ?? 'none (a build of this source: it never looks for updates)'}`);
if (FEED && !existsSync(join(out, win ? 'latest.yml' : 'latest-mac.yml'))) process.exitCode = 1;

/** An unsigned Mac app signed ad hoc (no identity), all of it, so it starts. @param {{ appOutDir: string }} context */
function adHocSign(context) {
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', join(context.appOutDir, `${NAME}.app`)], { stdio: 'inherit' });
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
  writeFileSync(file, Buffer.from(exe.generate()));
}

/** The app's exe, signed with this build's certificate (once). @param {{ file: string, password: string }} certificate */
function signAppExe(certificate) {
  if (appExeSigned) return;
  const file = join(out, 'win-unpacked', `${NAME}.exe`);
  if (!existsSync(file)) throw new Error(`There is no app exe to sign at ${file}`);
  signWindowsFile(file, certificate);
  appExeSigned = true;
}

/**
 * The certificate for this build, or null when there is none.
 * @returns {{ file: string, password: string, source: string } | null}
 */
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
  /* a base64 blob (what a CI secret usually holds): it becomes a .pfx in the build's own folder */
  const dir = join(work, 'sign');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'code-signing.pfx');
  writeFileSync(file, Buffer.from(cscLink, 'base64'));
  return { file, password: cscPassword, source: 'WIN_CSC_LINK (base64)' };
}

/**
 * signtool.exe: the one electron-builder uses (its winCodeSign toolset), the one of the Windows SDK, or the one the
 * build was told about (--sign-tool / WIN_SIGNTOOL_PATH).
 * @returns {string}
 */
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
    const versions = readdirSync(sdk).sort().reverse();
    for (const version of versions) {
      const tool = join(sdk, version, 'x64', 'signtool.exe');
      if (existsSync(tool)) return tool;
    }
  }
  throw new Error(
    'No signtool.exe found. Put one in place (the Windows SDK, or electron-builder\'s winCodeSign toolset), or name it: --sign-tool=<path> / WIN_SIGNTOOL_PATH.'
  );
}

/**
 * Sign a Windows file with the certificate of this build. The same call electron-builder makes (signtool sign /fd
 * sha256 /tr <timestamp> /f <pfx> /p <password> <file>), so both files carry the same kind of signature.
 * @param {string} file @param {{ file: string, password: string }} certificate
 */
function signWindowsFile(file, certificate) {
  const tool = findSignTool();
  const args = ['sign', '/fd', 'sha256', '/tr', TIMESTAMP_SERVER, '/td', 'sha256', '/f', certificate.file];
  if (certificate.password) args.push('/p', certificate.password);
  args.push(file);
  console.log(`signing: ${file}`);
  execFileSync(tool, args, { stdio: 'inherit' });
}

/**
 * The signature of a file, as Windows reads it: its status ("Valid", "NotSigned", ...) and the thumbprint of the
 * certificate that signed it.
 * @param {string} file @returns {{ Status: string, Thumbprint: string }}
 */
function authenticodeInfo(file) {
  const path = file.replace(/'/g, "''");
  const script = `$s = Get-AuthenticodeSignature -LiteralPath '${path}'; ` +
    `[pscustomobject]@{ Status = "$($s.Status)"; Thumbprint = "$($s.SignerCertificate.Thumbprint)" } | ConvertTo-Json -Compress`;
  return JSON.parse(String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' })));
}

/**
 * The thumbprint of the certificate this build signs with (its password goes through the environment, not the
 * command line).
 * @param {{ file: string, password: string }} certificate @returns {string}
 */
function certificateThumbprint(certificate) {
  const script = `$c = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($env:HHAI_PFX_FILE, $env:HHAI_PFX_PASSWORD); $c.Thumbprint`;
  const out = String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    env: { ...process.env, HHAI_PFX_PASSWORD: certificate.password ?? '', HHAI_PFX_FILE: certificate.file },
  }));
  return out.trim().toUpperCase();
}

/**
 * The signatures of this build: the installer and the app's exe must both carry this build's certificate.
 * electron-builder's signing of the installer does not fail the build by itself (its signing queue only warns), so
 * this is the gate that keeps an unsigned package out of a "signed" build. What it checks is the certificate itself,
 * not the trust chain: a test certificate (self-signed) counts, a missing or a wrong signature does not.
 * @param {string} outDir @param {{ file: string, password: string }} certificate
 */
function verifyWindowsSignatures(outDir, certificate) {
  const installer = join(outDir, `${NAME.replace(' ', '-')}-Setup-${arch}.exe`);
  const appExe = join(outDir, 'win-unpacked', `${NAME}.exe`);
  const files = [installer, appExe].filter((file) => existsSync(file));
  if (!files.length) throw new Error('The build made no installer: there is nothing to check the signature of.');
  const expected = certificateThumbprint(certificate);
  for (const file of files) {
    const info = authenticodeInfo(file);
    if (info.Status === 'NotSigned') throw new Error(`The build is not signed: ${file} (NotSigned)`);
    if (info.Status === 'HashMismatch') throw new Error(`The signature does not match the file any more: ${file} (HashMismatch)`);
    if (!expected) throw new Error(`The certificate's thumbprint could not be read: ${certificate.file}`);
    if (info.Thumbprint.toUpperCase() !== expected) {
      throw new Error(`The build carries another signature: ${file} (${info.Status}, ${info.Thumbprint}, expected ${expected})`);
    }
    console.log(`signed: ${file} (${info.Status}, certificate ${info.Thumbprint})`);
  }
}

/**
 * The build's own artifacts, checked for the upstream's update channel: the staged package (the desktop installers
 * Studio offers) and the update metadata electron-builder wrote (app-update.yml, latest.yml). Fails the build when
 * one of them carries it, so a package that would send our users to OpenFilm's app never leaves the machine.
 * @param {string} stageDir @param {string} outDir
 */
function assertNoUpstreamFeed(stageDir, outDir) {
  const offenders = [];
  const staged = join(stageDir, 'node_modules', 'openfilm', 'product.json');
  if (existsSync(staged)) {
    const feed = String(JSON.parse(readFileSync(staged, 'utf8'))?.desktop?.updates ?? '');
    if (UPSTREAM_HOST.test(feed)) offenders.push(`${staged}: desktop.updates = ${feed}`);
  }
  for (const file of filesUnder(outDir)) {
    if (!/\.(yml|yaml)$/i.test(file) && basename(file) !== 'product.json') continue;
    if (UPSTREAM_HOST.test(readFileSync(file, 'utf8'))) offenders.push(file);
  }
  if (offenders.length) {
    throw new Error(
      `This build carries the upstream's update channel:\n${offenders.map((f) => `  ${f}`).join('\n')}\n` +
        "Our users would install OpenFilm's app over ours. Build with --feed=<our own update address>, or with no feed at all."
    );
  }
}

/** Every file under a folder (the build's output). @param {string} dir */
function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(full));
    else found.push(full);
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
    if (!entry.isDirectory() || !entry.name.startsWith('chromium_headless_shell-')) continue;
    copyTree(join(from, entry.name), join(to, entry.name));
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
