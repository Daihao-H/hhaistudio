/**
 * 只保留中文（R-LOCALE-01）的门禁探针：两件事一起查，输出一段 JSON，退出码 0 = 全过。
 *
 *   node qa\locale\probe-locale-only.mjs [--product <产物目录>]
 *
 * 一、源码与运行时（不带 --product 也查）：
 *   · 五个词包源文件一个都没删、词条一样多（没被掏空，恢复多语言随时能回得来）、0 品牌残留；
 *   · 运行时确定行为：语言集合只含 zh-CN、任何系统标签都映射到 zh-CN、localStorage 里的旧值不生效。
 *     探针把构建开关（__HHAI_LOCALE_ONLY__）按产物里的样子打开，导入 i18n 源码来看这些行为。
 *
 * 二、产物（给了 --product 才查）：扫目录里的文本文件与 .asar 里的文件，找词包独有的串、
 *   语言表项（语言切换入口）与导出渠道的分支。
 *
 * .asar 是自己读的（仓库里没有 @electron/asar）：头部就是一段 JSON，里面每个文件记着自己的偏移与大小。
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const studioI18n = join(repo, 'packages', 'openfilm', 'studio', 'ui', 'src', 'i18n');
const chatI18n = join(repo, 'apps', 'desktop', 'chat', 'src', 'i18n', 'locales');

const argProduct = process.argv.indexOf('--product');
const productDir = argProduct >= 0 ? resolve(process.argv[argProduct + 1] ?? '') : '';

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); };

/* ── 一、源码词包体检 ── */
const packFiles = {
  en: join(studioI18n, 'en.ts'), es: join(studioI18n, 'es.ts'), ja: join(studioI18n, 'ja.ts'),
  ko: join(studioI18n, 'ko.ts'), 'zh-CN': join(studioI18n, 'zh-CN.ts'),
};
const chatPackFiles = {
  en: join(chatI18n, 'en-US.ts'), es: join(chatI18n, 'es.ts'), ja: join(chatI18n, 'ja.ts'),
  ko: join(chatI18n, 'ko.ts'), 'zh-CN': join(chatI18n, 'zh-CN.ts'),
};
const allPacks = { ...packFiles, ...chatPackFiles };

check('源码词包一个都没删（Studio 五个 + 聊天五个 + 两个 words.ts）',
  [...Object.values(allPacks), join(studioI18n, 'words.ts'), join(chatI18n, 'words.ts')]
    .every((f) => existsSync(f)),
  Object.values(allPacks).map((p) => p.split(sep).pop()).join(' '));

const brand = {};
for (const [name, file] of Object.entries(allPacks)) brand[name] = (readFileSync(file, 'utf8').match(/OpenFilm/g) ?? []).length;
check('源码词包 0 品牌残留（上游产品名 OpenFilm）',
  Object.values(brand).every((n) => n === 0),
  Object.entries(brand).map(([n, c]) => `${n}:${c}`).join(' '));

const leaves = (table) => {
  let n = 0;
  for (const v of Object.values(table)) n += (v && typeof v === 'object') ? leaves(v) : 1;
  return n;
};
const studio = {
  en: (await import(pathToFileURL(packFiles.en).href)).en,
  es: (await import(pathToFileURL(packFiles.es).href)).es,
  ja: (await import(pathToFileURL(packFiles.ja).href)).ja,
  ko: (await import(pathToFileURL(packFiles.ko).href)).ko,
  'zh-CN': (await import(pathToFileURL(packFiles['zh-CN']).href)).zhCN,
};
const counts = Object.fromEntries(Object.entries(studio).map(([n, t]) => [n, leaves(t)]));
check('五个词包词条一样多（没被掏空，随时能恢复多语言）',
  new Set(Object.values(counts)).size === 1,
  Object.entries(counts).map(([n, c]) => `${n}:${c}`).join(' '));

/* ── 一、运行时确定行为（把构建开关打开，导入 i18n 源码） ── */
const probe = mkdtempSync(join(studioI18n, '.locale-probe-'));
try {
  writeFileSync(join(probe, 'locale-only.ts'), readFileSync(join(studioI18n, 'locale-only.ts'), 'utf8')
    .replace('declare const __HHAI_LOCALE_ONLY__: boolean | undefined;', 'const __HHAI_LOCALE_ONLY__: boolean | undefined = true;'), 'utf8');
  /* 探针目录里没有别的词包：从上一级取 */
  writeFileSync(join(probe, 'index.ts'), readFileSync(join(studioI18n, 'index.ts'), 'utf8')
    .replace(/from '\.\/(en|es|ja|ko|zh-CN|words)\.ts'/g, "from '../$1.ts'"), 'utf8');

  const i18n = await import(pathToFileURL(join(probe, 'index.ts')).href);
  check('运行时语言集合只含 zh-CN',
    i18n.LANGUAGES.length === 1 && i18n.LANGUAGES[0].code === 'zh-CN',
    i18n.LANGUAGES.map((l) => l.code).join(','));
  const tags = ['en-US', 'ja-JP', 'ko-KR', 'es-MX', 'zh-Hant-TW', 'de-DE'];
  check('languageFor() 任何系统标签都映射到 zh-CN',
    tags.every((t) => i18n.languageFor([t]) === 'zh-CN') && i18n.languageFor([]) === 'zh-CN',
    tags.map((t) => `${t}->${i18n.languageFor([t])}`).join(' '));
  const zh = i18n.lookup('nav.projects');
  check('current() 恒返回 zh-CN（lookup 默认走当前语言，取到的是中文词条）',
    typeof zh === 'string' && /[\u4e00-\u9fff]/.test(zh) && zh !== studio.en.nav.projects,
    `lookup('nav.projects')=${zh}`);
  i18n.setLanguageChoice('en');
  check('localStorage 里残留的旧值不生效（键名 openfilm.language 不变）',
    i18n.lookup('nav.projects') === zh, `setLanguageChoice('en') 之后仍是 ${i18n.lookup('nav.projects')}`);
  const phrases = i18n.phrasesUnder('settings.appearance');
  check('检索词表里没有英文（回退词表就是中文那份）',
    phrases.length > 0 && phrases.every((p) => /[\u4e00-\u9fff]/.test(p)), `${phrases.length} 条`);
} finally {
  rmSync(probe, { recursive: true, force: true });
}

/* ── 二、产物扫描 ── */
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.html', '.css', '.json', '.txt', '.map']);
const MAX_BYTES = 40 * 1024 * 1024;

/* 发版说明的串从源文件里取：换版本时自动跟上，不再硬编码上一版的文案（0.4.0 换掉 0.3.2 的发版说明时，
   旧的硬编码串在源码与产物里都不存在了，会把「产物里有中文发版说明」误判成失败）。 */
const whatsNewFile = join(repo, 'packages', 'openfilm', 'studio', 'ui', 'src', 'lib', 'whats-new.ts');
const whatsNewSrc = existsSync(whatsNewFile) ? readFileSync(whatsNewFile, 'utf8') : '';
/** 某语言发版说明的第一条 text；读不到给空串（下面会显式判失败，不静默放过）。 */
const firstNote = (lang) => {
  const at = whatsNewSrc.indexOf(`"${lang}":`);
  if (at < 0) return '';
  const m = whatsNewSrc.slice(at, at + 4000).match(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  return m ? m[1].replace(/\\"/g, '"') : '';
};
const noteZh = firstNote('zh-CN');
const noteJa = firstNote('ja');
const noteEs = firstNote('es');
const escNote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* 词包独有的串：它们只在自己的词包里出现过（整个仓库的源码里也只有那一处，产物里没有别的来处） */
const MARKERS = [
  { id: 'en', label: '英文词包（Studio「Could not open the project folder.」/ 聊天「Studio did not start」）', must: 'absent', re: /Could not open the project folder\.|Studio did not start: \{error\}/ },
  { id: 'es', label: '西文词包（Studio「No se pudo abrir la carpeta del proyecto.」/ 聊天「Studio no se inició」）', must: 'absent', re: /No se pudo abrir la carpeta del proyecto\.|Studio no se inició: \{error\}/ },
  { id: 'ja', label: '日文词包（Studio「プロジェクトフォルダーを開けませんでした。」/ 聊天「Studio を起動できませんでした」）', must: 'absent', re: /プロジェクトフォルダーを開けませんでした。|Studio を起動できませんでした：\{error\}/ },
  { id: 'ko', label: '韩文词包（Studio「프로젝트 폴더를 열 수 없습니다.」/ 聊天「Studio를 시작하지 못했습니다」）', must: 'absent', re: /프로젝트 폴더를 열 수 없습니다\.|Studio를 시작하지 못했습니다: \{error\}/ },
  { id: 'zh', label: '中文词包（Studio「请先切换到此标签页，再将当前帧设为封面。」/ 聊天「Studio 没有启动」）', must: 'present', re: /请先切换到此标签页，再将当前帧设为封面。|Studio 没有启动：\{error\}/ },
  { id: 'zh-files', label: '中文词包（文件资源管理器）', must: 'present', re: /文件资源管理器/ },
  { id: 'lang-list', label: '语言表项（语言切换入口：English / 日本語 / 한국어 / Español）', must: 'absent', re: /name:\s*["'](English|日本語|한국어|Español)["']/ },
  { id: 'zh-name', label: '语言表里剩下的那项（简体中文）', must: 'present', re: /name:\s*["']简体中文["']/ },
  { id: 'export-bilibili', label: '导出渠道按语言分支（zh-CN → bilibili）', must: 'present', re: /===\s*["']zh-CN["']\s*\?\s*["']bilibili["']\s*:\s*["']youtube["']/ },
  { id: 'export-jianying', label: '导出渠道按语言分支（zh-CN → jianying）', must: 'present', re: /===\s*["']zh-CN["']\s*\?\s*["']jianying["']\s*:\s*["']capcut["']/ },
  /* 发版说明：串从 whats-new.ts 的第一条取（见上）。取不到时用一条永不命中的正则占位，
     由紧随其后的 check 显式判失败 —— 不静默放过，也不让空正则匹配一切。 */
  { id: 'notes-zh', label: '中文发版说明', must: 'present', re: noteZh ? new RegExp(escNote(noteZh)) : /(?!)/ },
  { id: 'notes-ja', label: '日文发版说明', must: 'absent', re: noteJa ? new RegExp(escNote(noteJa)) : /(?!)/ },
  { id: 'notes-es', label: '西文发版说明', must: 'absent', re: noteEs ? new RegExp(escNote(noteEs)) : /(?!)/ },
];

/* 解析失败要显式红：否则「中文发版说明」用占位正则永远判 present 失败、「日/西文」永远判 absent 通过，都失真。 */
check('发版说明串可从 whats-new.ts 解析（zh-CN / ja / es）', Boolean(noteZh && noteJa && noteEs),
  `zh=${noteZh.slice(0, 16)}… ja=${noteJa.slice(0, 16)}… es=${noteEs.slice(0, 16)}…`);

const hits = Object.fromEntries(MARKERS.map((m) => [m.id, []]));

/* ⑤ 中文键齐全：中文-only 下用户只看中文，中文包里的字必须都在产物里。
   键与值从 zh-CN 词包对象里取（不硬编码：加词条不用改这个门禁），逐个查产物里
   key:"value" 的相邻形态 —— 键值相邻才查，短值（如「生成」）才不会误命中。 */
const ZH_KEY_PREFIXES = ['audioWork.', 'settings.local.about.', 'settings.local.kinds.', 'settings.local.where.', 'aiAudio.'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const zhKeyPairs = (() => {
  const out = [];
  const walk = (o, p = '') => {
    for (const [k, v] of Object.entries(o)) {
      const key = p ? `${p}.${k}` : k;
      if (v && typeof v === 'object') walk(v, key);
      else if (ZH_KEY_PREFIXES.some((pre) => key.startsWith(pre)) && typeof v === 'string' && v.trim()) {
        out.push([key, v]);
      }
    }
  };
  walk(studio['zh-CN']);
  return out;
})();
/* 只看值的前 12 字：够区分，又不会让正则长到不可读。
   键名允许带引号：模型 id 里有连字符和点（whisper-small、ace-step-1.5-turbo），
   那些键在产物里是带引号的 "whisper-small":"…"，不带引号就查不到。

   ⚠️ 比对的两侧形态不一样，必须先归一化（这是以前的缺陷）：
     词包里取到的是**运行时值**（源码里写 '例如 D:\\Sounds'，运行时是 例如 D:\Sounds）；
     产物里存的是**源码文本**（打包后是 "例如 D:\\Sounds"，两个反斜杠）。
   以前直接拿运行时值去正则匹配源码文本，反斜杠这类字符必然对不上 → 误判「中文键不齐」。
   现在：先用宽松的正则抓出产物里的 "键":"值"（值保留源码里的转义形态），
   再把抓到的值按字符串字面量规则**还原**，最后与词包的运行时值比对 —— 两侧形态一致了。 */

/** 源码里的字符串字面量 → 运行时值（把转义还原）。 */
const unescapeLiteral = (raw) => raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, seq) => {
  if (seq[0] === 'u') {
    return seq[1] === '{'
      ? String.fromCodePoint(parseInt(seq.slice(2, -1), 16))
      : String.fromCharCode(parseInt(seq.slice(1), 16));
  }
  if (seq[0] === 'x') return String.fromCharCode(parseInt(seq.slice(1), 16));
  switch (seq) {
    case 'n': return '\n';
    case 't': return '\t';
    case 'r': return '\r';
    case 'b': return '\b';
    case 'f': return '\f';
    case 'v': return '\v';
    case '0': return '\0';
    default: return seq;   // \\ \" \' \/ ` 等
  }
});

const zhKeyPatterns = zhKeyPairs.map(([key, value]) => ({
  key,
  value: value.slice(0, 12),
  fullValue: value,
  /* 值可以是普通字符串，也可以是带 ${TRASH} 等运行时表达式的模板字符串。两种字面量都要抓；
     只抓双引号会把 deleteHint / binUnavailable 这类合法词条误报成“产物缺键”。 */
  re: new RegExp(`"?${esc(key.split('.').pop())}"?\\s*:\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|` + '`((?:[^`\\\\]|\\\\.)*)`)', 'g'),
}));
/** 模板字面量里的 ${expr} 在产物中已被压缩成变量名；表达式通配，静态文案仍逐字匹配。 */
const templateMatches = (raw, runtimeValue) => {
  const parts = raw.split(/(\$\{[^}]*\})/);
  const pattern = parts.map((part) => part.startsWith('${') && part.endsWith('}')
    ? '[\\s\\S]*?'
    : esc(unescapeLiteral(part))).join('');
  return new RegExp(`^${pattern}$`).test(runtimeValue);
};
const zhKeyFound = new Set();

const scanText = (text, where) => {
  for (const m of MARKERS) if (m.re.test(text)) hits[m.id].push(where);
  for (const p of zhKeyPatterns) {
    if (zhKeyFound.has(p.key)) continue;
    p.re.lastIndex = 0;
    let mm;
    while ((mm = p.re.exec(text))) {
      if (mm[1] !== undefined) {
        /* 普通字符串：还原转义后与词包运行时值的前 12 字比较。 */
        if (unescapeLiteral(mm[1]).startsWith(p.value)) { zhKeyFound.add(p.key); break; }
      } else if (mm[2] !== undefined) {
        /* 模板字符串：表达式不能按运行时值直接还原；静态片段必须与完整词条一致。 */
        if (templateMatches(mm[2], p.fullValue)) { zhKeyFound.add(p.key); break; }
      }
      if (mm.index === p.re.lastIndex) p.re.lastIndex++;
    }
  }
};

/* 目录里的文本文件 */
const walk = (dir, out) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (TEXT_EXT.has(entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase())) {
      const size = statSync(full).size;
      if (size <= MAX_BYTES) out.push(full);
    }
  }
};

/* .asar：头部是一段 JSON，每个文件记着自己的偏移与大小（数据从 8 + 头部长开始） */
const scanAsar = (file) => {
  const buf = readFileSync(file);
  const headerSize = buf.readUInt32LE(4);
  const jsonSize = buf.readUInt32LE(12);
  const header = JSON.parse(buf.toString('utf8', 16, 16 + jsonSize));
  const dataStart = 8 + headerSize;
  const walkAsar = (node, prefix) => {
    for (const [name, entry] of Object.entries(node.files ?? {})) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (entry.files) { walkAsar(entry, p); continue; }
      if (!entry.size || entry.files) continue;
      const ext = p.slice(p.lastIndexOf('.')).toLowerCase();
      if (!TEXT_EXT.has(ext)) continue;
      const offset = Number(entry.offset);
      if (!Number.isFinite(offset)) continue;
      const text = buf.toString('utf8', dataStart + offset, dataStart + offset + entry.size);
      scanText(text, `${file}!${p}`);
    }
  };
  walkAsar(header, '');
};

let scanned = 0;
let asars = 0;
if (productDir) {
  if (!existsSync(productDir)) {
    check('产物目录存在', false, productDir);
  } else {
    const files = [];
    const walkAll = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkAll(full);
        else if (entry.name.endsWith('.asar')) { scanAsar(full); asars += 1; }
        else if (TEXT_EXT.has(entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase())) {
          const size = statSync(full).size;
          if (size <= MAX_BYTES) files.push(full);
        }
      }
    };
    walkAll(productDir);
    for (const file of files) { scanText(readFileSync(file, 'utf8'), relative(productDir, file)); scanned += 1; }
    check('产物扫过了（有东西可查）', scanned > 0 || asars > 0, `${scanned} 个文件，${asars} 个 asar：${productDir}`);
    for (const m of MARKERS) {
      check(`产物${m.must === 'absent' ? '里没有' : '里有'}${m.label}`,
        m.must === 'absent' ? hits[m.id].length === 0 : hits[m.id].length > 0,
        hits[m.id].slice(0, 3).join(' | ') || '（没有命中）');
    }
    const zhMissing = zhKeyPairs.map(([key]) => key).filter((key) => !zhKeyFound.has(key));
    check(`产物里中文键齐全（音频域 ${zhKeyPairs.length} 条，中文-only 下用户只看中文）`,
      zhMissing.length === 0,
      zhMissing.length === 0
        ? `${zhKeyPairs.length}/${zhKeyPairs.length} 齐全`
        : `缺 ${zhMissing.length} 条：${zhMissing.slice(0, 5).join(' | ')}${zhMissing.length > 5 ? ' …' : ''}`);
  }
}

const ok = checks.every((c) => c.ok);
process.stdout.write(`${JSON.stringify({ ok, productDir, counts, hits, checks }, null, 2)}\n`);
process.exit(ok ? 0 : 1);
