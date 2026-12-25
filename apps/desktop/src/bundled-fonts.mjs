/**
 * 安装包带的免费字体，装进这台机器的当前用户。
 *
 * 为什么是"装进系统"而不是"塞进页面"：Studio 的字体菜单来自 Studio 进程扫描系统字体目录
 * （packages/openfilm/studio/server/fonts.mjs 的 FOLDERS），而预览与导出都是这台机器上的浏览器在
 * 画字。字体只有真的装进这台机器（当前用户即可，不需要管理员），菜单、画布、成片才会是同一份。
 * 因此这里只做一件事：把 <resources>/fonts 下的字体复制到当前用户的字体目录，并登记到
 * HKCU\Software\Microsoft\Windows NT\CurrentVersion\Fonts（macOS 是 ~/Library/Fonts，Linux 是
 * ~/.local/share/fonts + fc-cache）。
 *
 * 幂等：以 assets/fonts/manifest.json 的 sha256 为准，装过的跳过；升级只补新的与换掉的，不动别的。
 * 装完的字体重启一次系统也不必——下一次扫描就读到了。调用方在窗口显示后异步执行它。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** 本文件所在目录（src/）：开发时字体在 ../assets/fonts，装好的包里在 <resources>/fonts。 */
const HERE = import.meta.dirname ?? dirname(fileURLToPath(import.meta.url));

/** manifest.json 里一条字体的样子（scripts/fetch-fonts.mjs 生成）。 */
/* @typedef {{ file: string, sha256: string, bytes: number, family: string, familyZh?: string, style?: string, styleZh?: string, full?: string | null, variable?: boolean, faces?: number, license?: string }} BundledFont */

/** Windows 注册表里那一项的名字：`微软雅黑 (TrueType)` 这样的写法，和系统自己装的字体一致。 */
export function registryName(font) {
  const kind = extname(font.file).toLowerCase() === '.otf' ? 'OpenType' : 'TrueType';
  return `${font.full || font.family} (${kind})`;
}

/**
 * 该做什么，不碰磁盘：`installed` 是上一次装完记下的（文件名 → { sha256 }），`exists` 问文件还在不在。
 * 记着装过、文件也还在、哈希还是这一版 → 跳过；否则重装这一条（升级只换换掉的那几个）。
 */
export function planFontInstall({ fonts, destDir, installed = {}, exists = existsSync }) {
  const copies = [];
  const kept = [];
  for (const font of fonts) {
    const at = join(destDir, font.file);
    const before = installed[font.file];
    if (before && before.sha256 === font.sha256 && exists(at)) { kept.push(font.file); continue; }
    copies.push({ font, from: font.file, to: at, registry: registryName(font) });
  }
  return { copies, kept };
}

/** 字体装到哪：Windows 与 macOS 都不需要管理员；Linux 放用户字体目录。 */
export function fontDestDir(platform = process.platform) {
  if (platform === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Microsoft', 'Windows', 'Fonts');
  if (platform === 'darwin') return join(homedir(), 'Library', 'Fonts');
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'fonts');
}

/**
 * Windows：登记到当前用户（HKCU，免管理员）。写的值名是字体的全名，值是装好的文件的完整路径——
 * 这正是 Windows「仅为当前用户安装」做的事，DirectWrite 与 Chromium 都按它枚举。
 */
function registerWindows(entries, { run = execFileSync } = {}) {
  const KEY = 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts';
  for (const { registry, to } of entries) {
    run('reg.exe', ['add', KEY, '/v', registry, '/t', 'REG_SZ', '/d', to, '/f'], { stdio: 'ignore', windowsHide: true });
  }
}

function registerOne(font, to, platform) {
  if (platform === 'win32') registerWindows([{ registry: registryName(font), to }]);
}

/** macOS / Linux：把字体目录告诉系统（macOS 的字体目录本来就自动被读，Linux 需要刷一次缓存）。 */
function refreshFontCache(platform, dir, { run = execFileSync } = {}) {
  if (platform !== 'linux') return;
  try { run('fc-cache', ['-f', dir], { stdio: 'ignore' }); } catch { /* 没有 fontconfig 的桌面也能用 */ }
}

/**
 * 装（或补齐）随包带的字体。返回一份小结，写进日志；任何一步失败都不影响软件启动——
 * 字体装不上最坏是按原来的系统字体用，不该让人打不开软件。
 *
 * @param {{ resources?: string | null, dataDir: string, log?: (line: string) => void, platform?: string, manifest?: any }} options
 *   `resources` 是 electron 的 process.resourcesPath（开发时给 null，读仓库里的 assets/fonts）。
 */
export async function installBundledFonts({ resources = null, dataDir, log = () => {}, platform = process.platform, manifest = null }) {
  const dir = resources ? join(resources, 'fonts') : join(HERE, '..', 'assets', 'fonts');
  const started = Date.now();
  try {
    const read = manifest ?? (existsSync(join(dir, 'manifest.json')) ? JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) : null);
    if (!read || !Array.isArray(read.fonts) || !read.fonts.length) return { state: 'absent', dir };
    const markerPath = join(dataDir, 'fonts-installed.json');
    const marker = existsSync(markerPath) ? JSON.parse(readFileSync(markerPath, 'utf8')) : { files: {} };
    /* 只对这一次要装的字体做判断：文件大小对不对是最便宜的完整性检查，sha256 在清单里已经对过一遍 */
    const intact = (at, font) => existsSync(at) && statSync(at).size === font.bytes;
    const destDir = fontDestDir(platform);
    const plan = planFontInstall({ fonts: read.fonts, destDir, installed: marker.files ?? {}, exists: (at) => {
      const font = read.fonts.find((one) => join(destDir, one.file) === at);
      return font ? intact(at, font) : existsSync(at);
    } });

    if (!plan.copies.length) return { state: 'ready', kept: plan.kept.length, dir: destDir, ms: Date.now() - started };

    mkdirSync(destDir, { recursive: true });
    const done = [];
    const failed = [];
    /* 先落到本进程唯一的 .part 再改名：多开不互踩，半截文件也不会被当成装好了。
       Windows 上目标已被系统字体缓存占用时 renameSync 覆盖会 EPERM：目标大小一致就复用，
       不一致再退回直接覆盖写；单个失败只跳过这一条，不拖垮其余字体与 marker。 */
    let seq = 0;
    for (const { font, to } of plan.copies) {
      const part = `${to}.${process.pid}.${++seq}.part`;
      try {
        const from = join(dir, font.file);
        if (!existsSync(from)) throw new Error(`字体不在包里: ${font.file}`);
        copyFileSync(from, part);
        try {
          renameSync(part, to);
        } catch (e) {
          const code = /** @type {NodeJS.ErrnoException} */ (e)?.code;
          if (intact(to, font)) {
            /* 同版本字体已经在位（如 Windows 字体缓存占用），直接复用并补登记 */
          } else if (code === 'EPERM' || code === 'EEXIST' || code === 'EBUSY') {
            copyFileSync(part, to);
          } else {
            throw e;
          }
        }
        marker.files = { ...(marker.files ?? {}), [font.file]: { sha256: font.sha256, bytes: font.bytes, at: to } };
        done.push({ font, to });
      } catch (e) {
        failed.push(`${font.file}: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        try { rmSync(part, { force: true }); } catch { /* 清理失败无妨 */ }
      }
    }
    for (const { font, to } of done) {
      try { registerOne(font, to, platform); } catch (e) {
        log(`fonts: register failed (${font.file}): ${e instanceof Error ? e.message : String(e)}\n`);
      }
    }
    refreshFontCache(platform, destDir);

    marker.version = read.version ?? 1;
    marker.updated = new Date().toISOString();
    try {
      const text = `${JSON.stringify(marker, null, 2)}\n`;
      const tmp = `${markerPath}.${process.pid}.part`;
      writeFileSync(tmp, text);
      try { renameSync(tmp, markerPath); } catch { writeFileSync(markerPath, text); rmSync(tmp, { force: true }); }
    } catch (e) {
      log(`fonts: marker not written (${e instanceof Error ? e.message : String(e)})\n`);
    }
    if (failed.length && !done.length) {
      log(`fonts: not installed (${failed.join('; ')})\n`);
      return { state: 'failed', message: failed.join('; '), dir: destDir, copied: 0 };
    }
    if (failed.length) log(`fonts: ${failed.length} font(s) skipped (${failed.join('; ')})\n`);
    const families = [...new Set(done.map(({ font }) => font.family))];
    log(`fonts: installed ${done.length} file(s) (${families.join(', ')}), ${plan.kept.length} already there, ${Date.now() - started} ms\n`);
    return { state: 'installed', copied: done.length, failed: failed.length, kept: plan.kept.length, families, dir: destDir, ms: Date.now() - started };
  } catch (error) {
    log(`fonts: not installed (${error.message})\n`);
    return { state: 'failed', message: String(error.message ?? error), dir };
  }
}
