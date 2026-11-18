/**
 * 词条覆盖体检（中文版出厂前 / 加了一组词条之后跑）：键在五个包里齐不齐、组件用到的键有没有缺的、
 * 动态拼出来的键（`settings.local.about.${id}` 这类）域里的每个值是不是都有词条。
 *
 *   node qa\locale\audit-keys.mjs        # 人看
 *   node qa\locale\audit-keys.mjs --json # 门禁看（verify-locale-only.ps1 的第 ⑤ 条）
 *
 * 退出码 0 = 全过。只读源码，不写任何东西。
 *
 * 为什么要它：中文-only 之后中文是**唯一**一份文案，没有第二种语言能替它发现漏加键。而缺键有两种表现，
 * 都不会报错：
 *   · 缺 **en** 键 —— en 是路径基准（`Words = Deep<typeof en>`），中文包里缺了中文、回退又回退不到东西
 *     → 界面直接显示 `settings.local.about.qwen3_tts` 这种路径串；
 *   · 缺 **zh-CN** 键 —— 回退到 en 的同名词条 → 中文版里冒出**英文原文**（更隐蔽，用户不会报错）。
 * 两种都是用户可见的缺陷，所以缺键即 FAIL，不是 WARN。
 *
 * 动态键的「域」不从文案里猜，从**产出这些值的地方**读：
 *   · `settings.local.about.<id>` —— id 来自 server\local-models.mjs 的 ABOUT 表；
 *   · `settings.local.kinds.<k>` / `.where.<k>` —— k 来自 src\lib\local-models.ts 的 LOCAL_KINDS。
 * 后端加一个模型、前端加一个 kind，这个脚本第二天就会报缺键。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const json = process.argv.includes('--json');
const say = (...parts) => { if (!json) console.log(...parts); };

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const i18n = join(repo, 'packages', 'openfilm', 'studio', 'ui', 'src', 'i18n');
const src = join(repo, 'packages', 'openfilm', 'studio', 'ui', 'src');

const PACKS = {
  en: { file: join(i18n, 'en.ts'), key: 'en' },
  es: { file: join(i18n, 'es.ts'), key: 'es' },
  ja: { file: join(i18n, 'ja.ts'), key: 'ja' },
  ko: { file: join(i18n, 'ko.ts'), key: 'ko' },
  'zh-CN': { file: join(i18n, 'zh-CN.ts'), key: 'zhCN' },
};

const problems = [];
const fail = (m) => problems.push(m);

/* ── 词包：叶子数、键集 ── */

const flatten = (table, prefix = '', out = new Map()) => {
  for (const [k, v] of Object.entries(table)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, path, out);
    else out.set(path, v);
  }
  return out;
};

const packs = {};
for (const [name, { file, key }] of Object.entries(PACKS)) {
  if (!existsSync(file)) { fail(`词包不见了：${name}（${file}）`); continue; }
  const mod = await import(pathToFileURL(file).href);
  packs[name] = flatten(mod[key]);
}

const counts = Object.fromEntries(Object.entries(packs).map(([n, m]) => [n, m.size]));
say('词条叶子数：', Object.entries(counts).map(([n, c]) => `${n}:${c}`).join('  '));
if (new Set(Object.values(counts)).size !== 1) fail(`五个词包叶子数不一致：${JSON.stringify(counts)}`);

/* 键集必须一致（只比叶子数会漏掉「A 少了 x、B 多了 y」） */
const reference = packs.en ?? new Map();
for (const [name, map] of Object.entries(packs)) {
  if (name === 'en') continue;
  const missing = [...reference.keys()].filter((k) => !map.has(k));
  const extra = [...map.keys()].filter((k) => !reference.has(k));
  if (missing.length) fail(`${name} 少 ${missing.length} 条：${missing.slice(0, 8).join(' ')}`);
  if (extra.length) fail(`${name} 多 ${extra.length} 条：${extra.slice(0, 8).join(' ')}`);
}

/* ── 组件里用到的键（字面量）── */

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) { walk(full, out); continue; }
    /* 备份文件与测试不算：备份是改前的旧文案，会带出已经不在用的键 */
    if (!/\.(ts|tsx)$/.test(entry.name) || entry.name.includes('.bak-') || entry.name.includes('.test.')) continue;
    out.push(full);
  }
  return out;
};

const literals = new Set();
for (const file of walk(src)) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/['"`]((?:audioWork|aiAudio|settings\.local)\.[A-Za-z0-9_.]+)['"`]/g)) literals.add(m[1]);
}
const zh = packs['zh-CN'] ?? new Map();
const missingLiterals = [...literals].filter((k) => !zh.has(k)).sort();
say(`组件字面引用的键：${literals.size} 个，缺 ${missingLiterals.length} 个`);
for (const k of missingLiterals) fail(`组件用到但词包里没有：${k}`);

/* ── 动态拼出来的键：域从「产出这些值的地方」读 ── */

const aboutSource = readFileSync(join(repo, 'packages', 'openfilm', 'studio', 'server', 'local-models.mjs'), 'utf8');
/* 模型 id 里有连字符（`whisper-small`）、下划线（`qwen3_tts`）、还有点（`ace-step-1.5-turbo`） */
const aboutIds = [...aboutSource.matchAll(/^\s*'([a-z0-9_.-]+)':\s*\{\s*kind:\s*'(?:asr|cutout|music|sfx|tts|clon)'/gm)].map((m) => m[1]);
say(`ABOUT 表里的模型：${aboutIds.length} 个（${aboutIds.join(' ')}）`);
const missingAbout = aboutIds.filter((id) => !zh.has(`settings.local.about.${id}`));
for (const id of missingAbout) fail(`设置页会显示路径串：settings.local.about.${id}`);

const kindsSource = readFileSync(join(src, 'lib', 'local-models.ts'), 'utf8');
const kindsLine = /export const LOCAL_KINDS: LocalKind\[\] = \[([^\]]+)\]/.exec(kindsSource);
const kinds = kindsLine ? kindsLine[1].split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean) : [];
say(`LOCAL_KINDS：${kinds.length} 个（${kinds.join(' ')}）`);
const missingKinds = [];
for (const kind of kinds) {
  for (const path of [`settings.local.kinds.${kind}`, `settings.local.where.${kind}`]) {
    if (!zh.has(path)) { missingKinds.push(path); fail(`设置页会显示路径串：${path}`); }
  }
}

/* ── 音频域自己的数（供 #22 对账）── */

const leavesOf = (segment) => [...zh.keys()].filter((k) => k.startsWith(`${segment}.`));
const audioWork = leavesOf('audioWork');
const aiAudio = leavesOf('aiAudio');
const reasons = audioWork.filter((k) => k.includes('.reason.'));
say(`audioWork：${audioWork.length} 条叶子（其中 .reason.* ${reasons.length} 条）；aiAudio：${aiAudio.length} 条`);
const unused = audioWork.filter((k) => !literals.has(k));
say(`audioWork 里没被字面引用的：${unused.length} 条（大概率是动态拼接或预留，别当冗余清掉）`);

/* ── 结论 ── */

const ok = problems.length === 0;
if (json) {
  process.stdout.write(`${JSON.stringify({
    ok,
    problems,
    counts,
    literals: { used: literals.size, missing: missingLiterals },
    about: { ids: aboutIds, missing: missingAbout },
    kinds: { list: kinds, missing: missingKinds },
    audio: { audioWork: audioWork.length, aiAudio: aiAudio.length, reasons: reasons.length, unused: unused.length },
  })}\n`);
} else if (!ok) {
  say(`\n结论：不过（${problems.length} 条）`);
  for (const p of problems) say(`  · ${p}`);
} else {
  say('\n结论：全过');
}
process.exit(ok ? 0 : 1);
