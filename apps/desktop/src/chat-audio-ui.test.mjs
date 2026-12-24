import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, truncateSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from 'hhai-studio/studio';
import shellConfig from '../shell/vite.config.ts';
import { enUS } from '../chat/src/i18n/locales/en-US.ts';
import { zhCN } from '../chat/src/i18n/locales/zh-CN.ts';

/*
 * The chat's words follow the same build switch the app does: a Chinese-only build
 * (HHAI_LOCALE_ONLY on, the default) shows the Chinese table whatever the language tag is,
 * a multi-language one shows English. The page is built from the same switch, so the test
 * reads the words of the build it is running in instead of assuming one language.
 */
const localeOnly = !/^(0|false|no|off)$/i.test((process.env.HHAI_LOCALE_ONLY ?? '').trim());
const words = (localeOnly ? zhCN : enUS).assets;

const DESKTOP = fileURLToPath(new URL('..', import.meta.url));

function wav(size) {
  const bytes = Buffer.alloc(44, 0);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(size + 36, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000, 28);
  bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34); bytes.write('data', 36); bytes.writeUInt32LE(size, 40);
  return bytes;
}

/*
 * 这一页**构建**出来、交给 Studio 自己托管，不经过 vite 的 dev 服务器：dev 模式下按需转译聊天那一大片模块
 * 在本机要一百秒上下（B-15：`net::ERR_ABORTED`、`window.audioFolder` 一直是 null），而 Studio 与 dev 服务器
 * 同进程，转译把事件循环占满，工程读取那 4 s 的预算根本轮不到（实测 Studio 单起时 3 ms，同进程时 54 s）。
 * 打包后的应用本来就是「Studio 托管构建产物」，这里照它来：构建约 5 s，页面 load 59 ms，folder 94 ms 到位。
 */
test('chat audio uses Studio file URLs: playback, ranges, large files and project boundaries', { timeout: 240_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-markdown-audio-'));
  const names = ['OPENFILM_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_TRASH_DIR', 'OPENFILM_SHARED_HOME'];
  const env = new Map(names.map(name => [name, process.env[name]]));
  process.env.OPENFILM_HOME = join(dir, 'home');
  process.env.OPENFILM_LIBRARY = join(dir, 'library');
  process.env.OPENFILM_TRASH_DIR = join(dir, 'trash');
  delete process.env.OPENFILM_SHARED_HOME;
  let studio, browser;
  try {
    /* 夹具页：入口是 bench/markdown-audio.html，产物移成 editorDir/index.html（Studio 对任何非 /assets
       路径都回它的 index.html），资源路径用 `/assets/…` 绝对写法，移过去也照样能取。 */
    const editorDir = join(dir, 'editor');
    await build({
      ...shellConfig, configFile: false, root: DESKTOP, base: '/', logLevel: 'error',
      build: { outDir: editorDir, emptyOutDir: true, rollupOptions: { input: join(DESKTOP, 'bench', 'markdown-audio.html') } },
    });
    copyFileSync(join(editorDir, 'bench', 'markdown-audio.html'), join(editorDir, 'index.html'));

    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir });
    const response = await fetch(`${studio.origin}/api/projects`, {
      method: 'POST', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Audio' }),
    });
    assert.equal(response.status, 200);
    const { project } = await response.json();
    const assets = join(project.path, 'assets'); mkdirSync(assets, { recursive: true });
    const voice = Buffer.concat([wav(8000), Buffer.alloc(8000, 128)]);
    writeFileSync(join(assets, '声音 A.wav'), voice);
    writeFileSync(join(dir, 'outside.wav'), voice);
    const largeSize = 36 * 1024 * 1024;
    writeFileSync(join(assets, 'large.wav'), wav(largeSize));
    truncateSync(join(assets, 'large.wav'), largeSize + 44);
    let linked = true;
    try { symlinkSync(join(dir, 'outside.wav'), join(assets, 'link.wav')); }
    /* Windows 上没开 SeCreateSymbolicLinkPrivilege 时，Node 建符号链接除了 EPERM/EACCES 还会报 EBADF（本机 2060 实测），
       这属于宿主环境缺权限，不是被测逻辑的问题：此时把该子测试标成 skip，其余断言照跑。 */
    catch (error) { if (process.platform === 'win32' && ['EPERM', 'EACCES', 'EBADF', 'ENOSYS'].includes(error.code)) linked = false; else throw error; }
    const metadata = await (await fetch(`${studio.origin}/api/projects/${project.id}`, { headers: { 'x-studio-key': studio.key } })).json();
    const folder = metadata.folder;
    assert.ok(folder && new URL(folder).pathname.startsWith('/p/'));

    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage(); page.setDefaultTimeout(8000);
    await page.addInitScript(project => {
      window.audioProject = project; window.audioCalls = [];
      window.openfilmDesktop = { chat: { audio: async (_project, href) => { window.audioCalls.push(href); throw new Error('Audio must use Studio, never a native file-reading IPC'); } } };
    }, project);
    let popups = 0;
    const errors = [], mediaRequests = [];
    page.on('popup', () => { popups++; }); page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => { if (new URL(req.url()).pathname.endsWith('.wav')) mediaRequests.push(req.url()); });
    /* `?key=` 换到 Studio 的登录 cookie，之后页面自己的 `/api` 就带上它——和打包后的应用拿到的一样 */
    await page.goto(`${studio.origin}/?key=${encodeURIComponent(studio.key)}`, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => window.audioFolder, undefined, { timeout: 15_000 });
    assert.equal(await page.evaluate(() => window.audioFolder), folder, 'the real project API supplies the folder');
    await page.getByRole('button', { name: 'Voice A', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '声音 A.wav' });
    await dialog.waitFor();
    const audio = dialog.locator('audio');
    assert.equal(await audio.getAttribute('src'), new URL('assets/%E5%A3%B0%E9%9F%B3%20A.wav', folder).href, 'stream directly from the project folder, never native bytes or a blob');
    await audio.evaluate(async el => { await el.play(); });
    assert.equal(await audio.evaluate(el => el.paused), false);
    await dialog.getByRole('button', { name: words.close, exact: true }).click();
    assert.equal(await page.evaluate(() => document.querySelectorAll('audio').length), 0, 'closing unmounts the player');
    await t.test('range requests and files larger than the removed IPC limit', async () => {
      const response = await fetch(new URL('assets/large.wav', folder), { headers: { Range: 'bytes=0-43' } });
      assert.equal(response.status, 206); assert.equal((await response.arrayBuffer()).byteLength, 44);
      assert.equal(response.headers.get('content-range'), `bytes 0-43/${largeSize + 44}`);
      await page.getByRole('button', { name: 'Large', exact: true }).click();
      const large = page.getByRole('dialog', { name: 'large.wav' });
      await large.waitFor();
      await large.locator('audio').evaluate(el => new Promise((done, fail) => { if (el.readyState >= 1) return done(); el.addEventListener('loadedmetadata', done, { once: true }); el.addEventListener('error', fail, { once: true }); }));
      assert.equal(await large.locator('audio').evaluate(el => el.duration), largeSize / 8000);
      await large.getByRole('button', { name: words.close, exact: true }).click();
    });
    await t.test('parent and encoded-parent links never request another project or the Studio shell', async () => {
      for (const name of ['Parent', 'Encoded parent']) {
        const before = mediaRequests.length;
        await page.getByRole('button', { name, exact: true }).click();
        await page.getByRole('alert').last().waitFor();
        assert.equal(mediaRequests.length, before);
        assert.equal(await page.getByRole('dialog').count(), 0);
      }
    });
    const failedPreview = async (label, name) => {
      await page.getByRole('button', { name: label, exact: true }).click();
      const dialog = page.getByRole('dialog', { name }); await dialog.waitFor();
      await dialog.getByText(words.previewFailed, { exact: true }).waitFor();
      await dialog.getByRole('button', { name: words.close, exact: true }).click();
    };
    await t.test('missing audio shows the existing player error', () => failedPreview('Missing', 'missing.wav'));
    await t.test('unapproved symlinks cannot disclose bytes outside the project', { skip: !linked && 'Windows requires symlink permission' }, async () => {
      const response = await fetch(new URL('assets/link.wav', folder)); assert.equal(response.status, 404);
      assert.notDeepEqual(Buffer.from(await response.arrayBuffer()), voice);
      await failedPreview('Link', 'link.wav');
    });
    assert.deepEqual(await page.evaluate(() => window.audioCalls), [], 'no audio-reading IPC is called');
    assert.equal(popups, 0); assert.deepEqual(errors, []);
    assert.ok(mediaRequests.every(url => url.startsWith(folder)), 'every audio request stays under this project token');
    assert.equal(await page.getByRole('link', { name: 'Website', exact: true }).getAttribute('href'), 'https://example.com/');
  } finally {
    await browser?.close(); await studio?.close();
    for (const [name, value] of env) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    rmSync(dir, { recursive: true, force: true });
  }
});
