// 抠图端到端实跑（走 dev 实例的真实 Studio API）
// 1) POST /api/local-models/birefnet-lite/install 触发取回；2) 造测试图；3) POST /api/get verb=cutout；4) 客观校验 alpha
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ORIGIN = 'http://127.0.0.1:4757';
const Q = 'D:/HHAiStudio/qa/ai-audio-cutout';
const LOG = join(Q, '.cutout-e2e.log');
writeFileSync(LOG, '');
const key = JSON.parse(readFileSync(join(homedir(), '.hhai-studio-dev', 'run.json'), 'utf8')).key;
const say = (s) => { appendFileSync(LOG, s + '\n'); console.log(s); };

const api = (path, init = {}) => fetch(`${ORIGIN}${path}`, {
  ...init,
  headers: { 'x-studio-key': key, 'content-type': 'application/json', ...(init.headers ?? {}) },
});

// ---- 1. 触发取回 ----
say('=== 1. POST /api/local-models/birefnet-lite/install ===');
const t0 = Date.now();
const ir = await api('/api/local-models/birefnet-lite/install', { method: 'POST' });
say(`  HTTP ${ir.status}  ${(await ir.text()).slice(0, 300)}`);

let bi = null;
let ready = false;
for (let i = 0; i < 90; i++) {
  const r = await api('/api/local-models');
  const b = await r.json();
  bi = (b.models ?? []).find((m) => m.id === 'birefnet-lite');
  if (bi?.installed) { ready = true; say(`  就绪：${((Date.now() - t0) / 1000).toFixed(1)}s  bytes=${bi.bytes}`); break; }
  if (i % 6 === 0) say(`  等待中 … installed=${bi?.installed} installing=${JSON.stringify(bi?.installing ?? null)} failed=${bi?.failed ?? false} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  await new Promise((r) => setTimeout(r, 5000));
}
say('  birefnet-lite 最终状态: ' + JSON.stringify(bi));
if (!ready) { say('  [FAIL] 模型未就绪'); process.exit(2); }

// ---- 2. 造测试图 ----
const HOME = join(homedir(), '.hhai-studio-dev');
const proj = join(HOME, 'projects', 'QA-cutout-probe');
const assets = join(proj, 'assets', 'image');
mkdirSync(join(proj, '.film'), { recursive: true });
mkdirSync(assets, { recursive: true });
writeFileSync(join(proj, '.film', 'id'), 'qa-cutout-probe');
// 项目判定 = 根目录有 film.html（src/film-doc.mjs: FILM_FILE='film.html'）
const template = join(homedir(), '.hhai-studio', 'projects', '部署验证示例', 'film.html');
if (existsSync(template)) { writeFileSync(join(proj, 'film.html'), readFileSync(template)); say('  film.html 已从模板复制（' + readFileSync(template).length + ' B）'); }
else { writeFileSync(join(proj, 'film.html'), '<!doctype html><html><head><meta name="viewport" content="width=1920,height=1080"></head><body></body></html>'); say('  film.html 用最小模板生成'); }
const srcPng = join(assets, 'qa-source.png');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x3366FF:s=640x480',
  '-vf', 'drawbox=x=180:y=140:w=280:h=200:color=0xFFCC00:t=fill', '-frames:v', '1', srcPng], { stdio: 'pipe' });
say('=== 2. 测试图已造 ===');
say('  ' + srcPng + '  ' + readFileSync(srcPng).length + ' B  (蓝底 + 橙色方块)');

// ---- 3. 调 cutout ----
say('=== 3. POST /api/get  verb=cutout ===');
const t1 = Date.now();
const res = await api('/api/get', {
  method: 'POST',
  body: JSON.stringify({ folder: proj, verb: 'cutout', args: { src: 'assets/image/qa-source.png', out: 'qa-cut' }, via: 'local', model: 'birefnet-lite', yes: true }),
});
const body = await res.json();
say(`  HTTP ${res.status}, 用时 ${((Date.now() - t1) / 1000).toFixed(1)}s`);
say('  响应: ' + JSON.stringify(body).slice(0, 1500));
if (!body.ok) { say('  [FAIL] cutout 未成功'); process.exit(3); }

// ---- 4. 校验 alpha ----
say('=== 4. 产物 alpha 校验 ===');
const outPng = join(proj, body.text?.src ?? body.src ?? 'assets/image/qa-cut.png');
say('  产物路径: ' + outPng + '  存在=' + existsSync(outPng));
if (!existsSync(outPng)) { say('  [FAIL] 产物不存在'); process.exit(4); }
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', outPng, '-vf', 'alphaextract', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
let min = 255, max = 0, sum = 0, opaque = 0, clear = 0;
for (const b of raw) { if (b < min) min = b; if (b > max) max = b; sum += b; if (b >= 250) opaque++; else if (b <= 5) clear++; }
const total = raw.length;
say(`  像素数=${total}  alpha min=${min} max=${max} mean=${(sum / total).toFixed(2)}`);
say(`  完全不透明=${opaque} (${(opaque / total * 100).toFixed(1)}%)  完全透明=${clear} (${(clear / total * 100).toFixed(1)}%)`);
const distinct = new Set(raw).size;
say(`  alpha 取值种数=${distinct}`);
say(`  判定: ${(distinct > 1 && clear > total * 0.05 && opaque > total * 0.05) ? 'PASS —— 背景真被抠掉（alpha 有明暗分层，非纯黑/纯白底）' : '需人工判读'}`);
const srcRaw = execFileSync('ffmpeg', ['-v', 'error', '-i', srcPng, '-vf', 'alphaextract', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
say(`  对照（原图 alpha 取值种数）= ${new Set(srcRaw).size}（PNG 本无 alpha 时为 1）`);
say('DONE');
