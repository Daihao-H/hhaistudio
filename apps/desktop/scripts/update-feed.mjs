/**
 * 生成更新源的 `latest.yml`（把安装包放到任意静态服务器上，旁边放这一份就行）。
 *
 * 用法（任意目录）：
 *   node apps/desktop/scripts/update-feed.mjs --exe apps/desktop/.release/builds/build-XXXX/out/HHAIStudio-v1.1.2-setup.exe
 *   → 在安装包同目录写 latest.yml（version 取 apps/desktop/package.json，sha512 是整包的 base64）
 *
 * 然后把这个目录（或只这两份文件）挂到 HTTP 上，在装了 HHAIStudio 的机器上写：
 *   %APPDATA%\HHAIStudio\update.json → {"feed":"https://你的地址/hhai/"}
 * 或在启动前设 HHAI_UPDATE_FEED。程序开窗 20 秒后自己查，设置 → 关于 里也能立刻查。
 *
 * 为什么不 electron-builder 的 publish：发布链刻意不带 publish（见 release.mjs 头部），安装包人工分发；
 * 这份脚本只是把「人工分发」变成「人工放两个文件」。
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** `latest.yml` 的内容（electron-builder 的字段子集，我们的更新器只读这几个）。 */
export function latestYml({ version, file, size, sha512, date = new Date().toISOString() }) {
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${file}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${file}`,
    `sha512: ${sha512}`,
    `releaseDate: '${date}'`,
    '',
  ].join('\n');
}

/** 一个文件的 base64 sha512（electron-builder 写的就是这个）。 */
export function sha512OfFile(path) {
  return createHash('sha512').update(readFileSync(path)).digest('base64');
}

/** @param {string[]} argv */
export function updateFeedArgs(argv) {
  const at = argv.indexOf('--exe');
  const exe = at >= 0 ? argv[at + 1] : null;
  if (!exe) throw new Error('用法：node apps/desktop/scripts/update-feed.mjs --exe <安装包路径>');
  return { exe: resolve(exe) };
}

/** `--exe` 的那一次运行：写 latest.yml 并打印。 @param {string} exe */
export function writeFeedFor(exe) {
  const version = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8')).version;
  const file = basename(exe);
  const yml = latestYml({ version, file, size: statSync(exe).size, sha512: sha512OfFile(exe) });
  const out = join(dirname(exe), 'latest.yml');
  writeFileSync(out, yml);
  return { out, yml };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { exe } = updateFeedArgs(process.argv.slice(2));
  const { out, yml } = writeFeedFor(exe);
  console.log(out);
  console.log(yml);
}
