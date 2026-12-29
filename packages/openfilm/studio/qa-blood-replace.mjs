/*
 * QA（2026-12-29）：录屏里那处「两个素材重叠出现交叉」的真机验收。
 *
 * 验两条（都是这一轮加的）：
 *   A · 手上对着一条生成器片段按「按这些参数重渲」→ 替换这一条的成片：时间轴不多片段、id 不变、src 换新、
 *       链接的那条音频也一起换、旧 mp4 被服务端 discard 删掉、生成器索引只剩一条。
 *   B · 没有可替换的片段时，渲染落到播放头处要避开已有片段（lib/blood-drop），不成重叠、不成交叉淡化。
 *
 * 用法：node qa-blood-replace.mjs（起临时 home/lib，不碰真实库；跑完即删）
 */
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const TMP = 'D:\\hhai-tmp\\qa-replace';
const SHOTS = 'D:\\HHAiStudio\\docs\\images\\bloodshot-user';
const CHROME = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe';

rmSync(TMP, { recursive: true, force: true });
const home = path.join(TMP, 'home');
const lib = path.join(TMP, 'lib');
mkdirSync(home, { recursive: true });
mkdirSync(lib, { recursive: true });
mkdirSync(SHOTS, { recursive: true });
writeFileSync(path.join(home, 'prefs.json'), JSON.stringify({ bloodshotDir: 'Z:\\MX\\runtime\\bloodshot' }));
process.env.OPENFILM_HOME = home;
process.env.OPENFILM_LIBRARY = lib;

const { startStudio } = await import('./server/server.mjs');
const { createProject } = await import('./server/projects.mjs');

const fail = [];
const ok = (name, detail) => console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
const bad = (name, detail) => { fail.push(`${name}${detail ? `: ${detail}` : ''}`); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); };

/* 片段在 film.html 里的样子：`src` 尾上的 `#t=起,止` 就是它在文件里取的那一段（秒） */
const span = (src) => {
  const m = /#t=([\d.]+),([\d.]+)/.exec(src);
  return m ? Number(m[2]) - Number(m[1]) : 0;
};
const clips = (projectPath) => {
  const text = readFileSync(path.join(projectPath, 'film.html'), 'utf8');
  const found = [];
  for (const m of text.matchAll(/<(video|img|audio)\b([^>]*)>/g)) {
    const attr = Object.fromEntries([...m[2].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
    const at = Number(attr.at ?? 0);
    found.push({ tag: m[1], id: attr.id ?? '', src: attr.src ?? '', link: attr['data-link'] ?? '', at, dur: span(attr.src ?? '') });
  }
  return found;
};
const pictures = (projectPath) => clips(projectPath).filter((one) => one.tag === 'video');
const renders = (projectPath) => {
  try {
    return readdirSync(path.join(projectPath, 'assets', 'blood')).filter((one) => one.endsWith('.mp4')).sort();
  } catch {
    return [];
  }
};
const generators = (projectPath) => {
  try {
    return JSON.parse(readFileSync(path.join(projectPath, 'assets', 'blood', '.generators.json'), 'utf8')).items ?? [];
  } catch {
    return [];
  }
};
const overlaps = (list) => {
  const out = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    if (!a.dur || !b.dur) continue;
    if (a.at < b.at + b.dur - 0.001 && b.at < a.at + a.dur - 0.001) out.push(`${a.id}@${a.at}+${a.dur} ∩ ${b.id}@${b.at}+${b.dur}`);
  }
  return out;
};

const studio = await startStudio({ port: 4799 });
const project = await createProject('blood-replace-qa');
console.log('project:', project.path);

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto(`${studio.origin}/open?key=${studio.key}&to=/projects/${project.id}`);
await page.waitForSelector('text=还没有媒体', { timeout: 30000 });
await page.waitForTimeout(1000);
/* headless 里没有屏幕录制能力，那条提示压着检查器，隐掉再截图 */
await page.evaluate(() => {
  for (const el of document.querySelectorAll('*')) if (el.children.length === 0 && /屏幕录制不可用/.test(el.textContent ?? '')) (el.closest('[role="status"]') ?? el.parentElement ?? el).remove();
});

await page.locator('[role="tab"]', { hasText: '生成' }).first().click();
const panel = page.locator('[role="tabpanel"]').first();
await page.waitForSelector('text=渲染并加入时间轴', { timeout: 15000 });

/* 换成「数据动效」（copper_relay）：本机草稿档约 2 s，青瓷要 50 s 以上，QA 用快的那个 */
await panel.locator('button', { hasText: '青瓷手作' }).first().click();
await page.waitForTimeout(300);
await page.getByText('数据动效', { exact: true }).first().click();
await page.waitForTimeout(600);

const label = async () => (await panel.locator('button').filter({ hasText: /渲染并加入时间轴|按这些参数重渲/ }).last().innerText().catch(() => '')).trim();
const run = async (ms = 240000) => {
  await panel.locator('button').filter({ hasText: /渲染并加入时间轴|按这些参数重渲/ }).last().click();
  const started = Date.now();
  await page.waitForTimeout(1200);
  while (Date.now() - started < ms) {
    const text = await label();
    if (/渲染并加入时间轴|按这些参数重渲/.test(text)) return { text, secs: (Date.now() - started) / 1000 };
    await page.waitForTimeout(400);
  }
  console.log('  panel at timeout:', (await panel.innerText()).slice(0, 500).replace(/\n/g, ' | '));
  throw new Error('render did not come back');
};

/* ---- 第一次：没有选中片段，作为新素材落进时间轴 ---- */
console.log('step 1 · 首次渲染（落时间轴）');
const one = await run();
await page.waitForTimeout(1200); /* 渲完 80 ms 才切检查器分类、400 ms 才补一次选中，等它落定 */
console.log(`  render #1 ${one.secs.toFixed(1)} s, button: ${await label()}`);
const shot1 = pictures(project.path);
console.log('  video clips:', JSON.stringify(shot1.map((c) => ({ id: c.id, at: c.at, dur: c.dur }))), 'renders:', renders(project.path), 'gens:', generators(project.path).length);
(await label()) === '按这些参数重渲' ? ok('渲完自动选中，按钮变「按这些参数重渲」') : bad('渲完按钮文本', await label());
shot1.length === 1 ? ok('时间轴一条画面片段') : bad('画面片段数', String(shot1.length));
generators(project.path).length === 1 ? ok('生成器索引一条') : bad('生成器索引', String(generators(project.path).length));

/* ---- 第二次：手上正对着它，按「按这些参数重渲」 ---- */
console.log('step 2 · 按这些参数重渲 → 应当替换这一条（不是又落一条）');
const oldId = shot1[0]?.id ?? '';
const oldSrc = shot1[0]?.src ?? '';
const oldAt = shot1[0]?.at ?? 0;
const two = await run();
await page.waitForTimeout(1200);
const after = clips(project.path);
const pics = after.filter((one) => one.tag === 'video');
const linked = after.filter((one) => one.tag === 'audio' && one.link === oldId);
console.log(`  render #2 ${two.secs.toFixed(1)} s, button: ${await label()}`);
console.log('  video clips:', JSON.stringify(pics.map((c) => ({ id: c.id, at: c.at, dur: c.dur, src: c.src.split('/').pop() }))));
console.log('  linked audio:', JSON.stringify(linked.map((c) => ({ id: c.id, src: c.src.split('/').pop() }))));
console.log('  renders:', renders(project.path), 'gens:', generators(project.path).length);

pics.length === shot1.length ? ok('画面片段数没变（不是又落一条）', String(pics.length)) : bad('画面片段数', `${shot1.length} → ${pics.length}`);
pics[0]?.id === oldId ? ok('还是那一条片段（id 未变）') : bad('片段 id', `${oldId} → ${pics[0]?.id}`);
pics[0]?.src.split('#')[0] !== oldSrc.split('#')[0] ? ok('成片换成了新文件', pics[0]?.src.split('/').pop()) : bad('src 没换', oldSrc);
pics[0]?.at === oldAt ? ok('位置没动', `${pics[0]?.at}s`) : bad('位置', `${oldAt} → ${pics[0]?.at}`);
linked.length && linked.every((one) => one.src.split('#')[0] === pics[0]?.src.split('#')[0])
  ? ok('链接的那条音频也换成了同一份新成片')
  : bad('音频片段仍指旧文件', JSON.stringify(linked.map((c) => c.src.split('/').pop())));
renders(project.path).length === 1 ? ok('旧 mp4 被删（assets/blood 只剩一份）', renders(project.path)[0]) : bad('assets/blood 里的 mp4', renders(project.path).join(', '));
generators(project.path).length === 1 ? ok('生成器索引只剩一条') : bad('生成器索引', String(generators(project.path).length));
const clash2 = overlaps(pics);
clash2.length ? bad('片段重叠', clash2.join('; ')) : ok('没有重叠（不会自动交叉淡化）');
await page.screenshot({ path: path.join(SHOTS, 'replace-qa-done.png') });

/* ---- 第三次：手上没有生成器片段时，落点要避开已有片段 ---- */
console.log('step 3 · 取消选中后再渲 → 落点避开已有片段');
await page.keyboard.press('Escape');
await page.waitForTimeout(600);
/* 没有可回填的片段时面板回到默认模板（青瓷手作，1080p 草稿要一分钟以上）：换回数据动效再渲 */
const filmPick = panel.locator('button').filter({ hasText: /青瓷手作|数据动效/ }).first();
if (/青瓷手作/.test(await filmPick.innerText().catch(() => ''))) {
  await filmPick.click();
  await page.waitForTimeout(300);
  await page.getByText('数据动效', { exact: true }).first().click();
  await page.waitForTimeout(500);
}
const idle = await label();
console.log('  button after Escape:', idle);
if (/渲染并加入时间轴/.test(idle)) {
  const before3 = pictures(project.path);
  const three = await run();
  await page.waitForTimeout(1200);
  const pics3 = pictures(project.path);
  console.log(`  render #3 ${three.secs.toFixed(1)} s`);
  console.log('  video clips:', JSON.stringify(pics3.map((c) => ({ id: c.id, at: c.at, dur: c.dur }))));
  pics3.length === before3.length + 1 ? ok('新片段落上去了', `${before3.length} → ${pics3.length}`) : bad('画面片段数', `${before3.length} → ${pics3.length}`);
  const clash3 = overlaps(pics3);
  clash3.length ? bad('落点仍与已有片段重叠', clash3.join('; ')) : ok('落点避开了已有片段，无交叉');
  await page.screenshot({ path: path.join(SHOTS, 'replace-qa-drop.png') });
} else {
  console.log('  （Escape 没清掉选中，跳过 B 的真机环节；避让由 blood-drop 单测覆盖）');
}

await browser.close();
await studio.close();
console.log(fail.length ? `\nFAILED ${fail.length}:\n- ${fail.join('\n- ')}` : '\nALL PASS');
setTimeout(() => process.exit(fail.length ? 1 : 0), 300);
